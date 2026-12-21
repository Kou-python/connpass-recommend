'use strict';

let allEvents = [];
let activeCategory = 'all';
let trendChipTerms = [];   // top-N terms displayed as chips
let topNChips = 8;         // override from config if available
let currentSort = 'popular';

let appliedFromApi = new Set();    // applied_ids.json から読み込み
let appliedOverride = new Set();   // localStorage で手動追加
let removedOverride = new Set();   // localStorage で手動解除（APIがtrueでも解除可能）

const LS_APPLIED_ADD = 'connpass_applied_add';
const LS_APPLIED_REMOVE = 'connpass_applied_remove';

async function loadJson(path) {
  try {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    return await response.json();
  } catch (err) {
    console.error(`Failed to load ${path}`, err);
    return null;
  }
}

function loadOverrides() {
  try {
    const addRaw = localStorage.getItem(LS_APPLIED_ADD);
    appliedOverride = new Set(addRaw ? JSON.parse(addRaw) : []);
  } catch (err) {
    appliedOverride = new Set();
  }
  try {
    const removeRaw = localStorage.getItem(LS_APPLIED_REMOVE);
    removedOverride = new Set(removeRaw ? JSON.parse(removeRaw) : []);
  } catch (err) {
    removedOverride = new Set();
  }
}

function persistOverrides() {
  localStorage.setItem(LS_APPLIED_ADD, JSON.stringify([...appliedOverride]));
  localStorage.setItem(LS_APPLIED_REMOVE, JSON.stringify([...removedOverride]));
}

function isApplied(eventId) {
  if (removedOverride.has(eventId)) return false;
  return appliedFromApi.has(eventId) || appliedOverride.has(eventId);
}

function toggleApplied(eventId) {
  if (isApplied(eventId)) {
    removedOverride.add(eventId);
    appliedOverride.delete(eventId);
  } else {
    appliedOverride.add(eventId);
    removedOverride.delete(eventId);
  }
  persistOverrides();
  renderEvents();
}

function formatDate(isoString) {
  if (!isoString) return '';
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return isoString;
  const month = d.getMonth() + 1;
  const day = d.getDate();
  const hour = String(d.getHours()).padStart(2, '0');
  const minute = String(d.getMinutes()).padStart(2, '0');
  const weekday = ['日', '月', '火', '水', '木', '金', '土'][d.getDay()];
  return `${month}/${day}(${weekday}) ${hour}:${minute}`;
}

function renderUpdatedAt(isoString) {
  const el = document.getElementById('updated-at');
  if (!isoString) {
    el.textContent = '不明';
    return;
  }
  const d = new Date(isoString);
  el.textContent = d.toLocaleString('ja-JP', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit',
  });
}

function renderFilters(trendTerms) {
  const container = document.getElementById('filters');
  container.innerHTML = '';

  const allBtn = document.createElement('button');
  allBtn.className = 'filter-chip' + (activeCategory === 'all' ? ' active' : '');
  allBtn.textContent = 'すべて';
  allBtn.dataset.category = 'all';
  allBtn.addEventListener('click', () => selectFilter('all'));
  container.appendChild(allBtn);

  for (const term of trendTerms) {
    const button = document.createElement('button');
    button.className = 'filter-chip trend' + (term === activeCategory ? ' active' : '');
    button.textContent = `#${term}`;
    button.dataset.category = term;
    button.addEventListener('click', () => selectFilter(term));
    container.appendChild(button);
  }
}

function selectFilter(key) {
  activeCategory = key;
  document.querySelectorAll('.filter-chip').forEach((b) => {
    b.classList.toggle('active', b.dataset.category === key);
  });
  syncUrlTag(key);
  renderEvents();
}

function syncUrlTag(key) {
  const url = new URL(window.location.href);
  if (key === 'all') {
    url.searchParams.delete('tag');
  } else {
    url.searchParams.set('tag', key);
  }
  window.history.replaceState({}, '', url);
}

function sortEvents(events) {
  const copy = events.slice();
  if (currentSort === 'new') {
    copy.sort((a, b) => {
      const da = a.started_at ? new Date(a.started_at).getTime() : Infinity;
      const db = b.started_at ? new Date(b.started_at).getTime() : Infinity;
      return da - db;
    });
  } else {
    copy.sort((a, b) => b.accepted - a.accepted);
  }
  return copy;
}

function getVisibleEvents() {
  if (activeCategory === 'all') {
    return allEvents;
  }
  const needle = activeCategory.toLowerCase();
  return allEvents.filter((e) => {
    const hay = ((e.title || '') + ' ' + (e.catch || '')).toLowerCase();
    return hay.includes(needle);
  });
}

function renderEvents() {
  const grid = document.getElementById('event-grid');
  const visible = getVisibleEvents();
  const sorted = sortEvents(visible);

  if (sorted.length === 0) {
    grid.innerHTML = '<p class="status">条件に合うイベントがありません。</p>';
    return;
  }

  const pending = sorted.filter(e => !isApplied(e.event_id));
  const applied = sorted.filter(e => isApplied(e.event_id));

  grid.innerHTML = '';
  let cardIndex = 0;
  for (const event of pending) {
    grid.appendChild(buildCard(event, cardIndex++));
  }

  if (applied.length > 0) {
    const divider = document.createElement('div');
    divider.className = 'applied-divider';
    divider.textContent = '── 応募済み ──';
    grid.appendChild(divider);
    for (const event of applied) {
      grid.appendChild(buildCard(event, cardIndex++));
    }
  }
}

const prefersFineHover = window.matchMedia
  ? window.matchMedia('(hover: hover) and (pointer: fine)')
  : { matches: false };
const prefersReducedMotion = window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false };

function attachCardTilt(card) {
  if (!prefersFineHover.matches) return;
  let rafId = 0;
  let lastEvent = null;

  card.addEventListener('pointermove', (e) => {
    if (prefersReducedMotion.matches || card.classList.contains('applied')) return;
    lastEvent = e;
    if (rafId) return;
    rafId = requestAnimationFrame(() => {
      rafId = 0;
      if (!lastEvent) return;
      const rect = card.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const px = Math.min(1, Math.max(0, (lastEvent.clientX - rect.left) / rect.width));
      const py = Math.min(1, Math.max(0, (lastEvent.clientY - rect.top) / rect.height));
      const rx = ((0.5 - py) * 9).toFixed(2);
      const ry = ((px - 0.5) * 11).toFixed(2);
      card.style.setProperty('--rx', `${rx}deg`);
      card.style.setProperty('--ry', `${ry}deg`);
      card.style.setProperty('--gx', `${(px * 100).toFixed(1)}%`);
      card.style.setProperty('--gy', `${(py * 100).toFixed(1)}%`);
    });
  });

  card.addEventListener('pointerleave', () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastEvent = null;
    card.style.setProperty('--rx', '0deg');
    card.style.setProperty('--ry', '0deg');
    card.style.setProperty('--gx', '50%');
    card.style.setProperty('--gy', '50%');
  });
}

function buildThumbMarkup(event) {
  const initial = escapeHtml((event.title || '?').trim().charAt(0) || '?');
  if (event.image_url) {
    return `<img src="${escapeAttr(event.image_url)}" alt="" loading="lazy"
                 onerror="const s=document.createElement('span');s.textContent=this.dataset.initial;this.replaceWith(s)"
                 data-initial="${initial}" />`;
  }
  return `<span>${initial}</span>`;
}

function buildCard(event, index = 0) {
  const card = document.createElement('article');
  card.className = 'event-card';
  card.style.setProperty('--card-index', String(index));

  const limit = event.limit == null ? '∞' : event.limit;
  const place = event.place || 'オンライン';
  const tags = (event.matched_keywords || [])
    .slice(0, 5)
    .map((k) => `<span class="event-tag">#${escapeHtml(k)}</span>`)
    .join('');

  const thumb = buildThumbMarkup(event);

  const newBadge = event.is_new === true ? '<span class="badge-new">NEW</span>' : '';
  const appliedNow = isApplied(event.event_id);
  const applyBtnText = appliedNow ? '✓ 応募済み（取消）' : '申込む →';

  if (appliedNow) {
    card.classList.add('applied');
  }

  card.innerHTML = `
    <a class="event-thumb" href="${escapeAttr(event.url)}"
       target="_blank" rel="noopener" aria-hidden="true">
      ${thumb}
    </a>
    <div class="event-card-body">
      <h2>
        <a href="${escapeAttr(event.url)}" target="_blank" rel="noopener">
          ${escapeHtml(event.title)}
        </a>${newBadge}
      </h2>
      <p class="event-meta">
        <span>${formatDate(event.started_at)}</span>
        <span>${escapeHtml(place)}</span>
        <span>👥 ${event.accepted}/${escapeHtml(String(limit))}</span>
      </p>
      <div class="event-tags">${tags}</div>
      <button class="apply-button" data-event-id="${escapeAttr(String(event.event_id))}">
        ${escapeHtml(applyBtnText)}
      </button>
    </div>
  `;

  const applyBtn = card.querySelector('.apply-button');
  applyBtn.addEventListener('click', () => {
    if (!isApplied(event.event_id)) {
      window.open(event.join_url, '_blank', 'noopener,noreferrer');
    }
    toggleApplied(event.event_id);
  });

  attachCardTilt(card);

  return card;
}

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(s) {
  return escapeHtml(s);
}

function initGacha() {
  const trigger = document.getElementById('gacha-trigger');
  const modal = document.getElementById('gacha-modal');
  const closeBtn = document.getElementById('gacha-close');
  const reelEl = document.getElementById('gacha-reel');
  const reelTitleEl = document.getElementById('gacha-reel-title');
  const resultEl = document.getElementById('gacha-result');
  const confettiCanvas = document.getElementById('gacha-confetti');
  const rerollBtn = document.getElementById('gacha-reroll');
  const detailLink = document.getElementById('gacha-detail-link');
  const applyBtn = document.getElementById('gacha-apply');

  if (!trigger || !modal) return;

  let currentEvent = null;
  let lastEventId = null;
  let spinTimer = null;
  let confettiRaf = 0;
  let pendingFocusReroll = false;

  function stopConfetti() {
    if (confettiRaf) {
      cancelAnimationFrame(confettiRaf);
      confettiRaf = 0;
    }
    if (confettiCanvas) {
      const ctx = confettiCanvas.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, confettiCanvas.width, confettiCanvas.height);
      }
    }
  }

  function launchConfetti() {
    if (!confettiCanvas || prefersReducedMotion.matches) return;
    const ctx = confettiCanvas.getContext('2d');
    if (!ctx) return;

    stopConfetti();

    const rect = confettiCanvas.getBoundingClientRect();
    const w = confettiCanvas.offsetWidth || rect.width || 460;
    const h = confettiCanvas.offsetHeight || rect.height || 300;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    confettiCanvas.width = Math.round(w * dpr);
    confettiCanvas.height = Math.round(h * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colors = ['#6366f1', '#ec4899', '#f59e0b', '#10b981', '#38bdf8', '#a855f7'];
    const pieces = Array.from({ length: 48 }, (_, i) => {
      const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.5;
      const speed = 3.5 + Math.random() * 5.5;
      return {
        x: w * (0.2 + 0.6 * (i / 48)),
        y: h * 0.35 + (Math.random() - 0.5) * 30,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.5,
        w: 6 + Math.random() * 5,
        h: 4 + Math.random() * 4,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 0.28,
        color: colors[i % colors.length],
        life: 1,
      };
    });

    function tick() {
      ctx.clearRect(0, 0, w, h);
      let alive = 0;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.22;
        p.vx *= 0.985;
        p.rot += p.vRot;
        p.life -= 0.013;
        if (p.life > 0 && p.y < h + 20) {
          alive++;
          ctx.save();
          ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
          ctx.translate(p.x, p.y);
          ctx.rotate(p.rot);
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
          ctx.restore();
        }
      }
      if (alive > 0 && !modal.hidden) {
        confettiRaf = requestAnimationFrame(tick);
      } else {
        confettiRaf = 0;
        ctx.clearRect(0, 0, w, h);
      }
    }

    confettiRaf = requestAnimationFrame(tick);
  }

  function setFooterEnabled(enabled) {
    rerollBtn.disabled = !enabled;
    applyBtn.disabled = !enabled;
    if (enabled && currentEvent) {
      detailLink.href = currentEvent.url || '#';
      detailLink.removeAttribute('aria-disabled');
    } else {
      detailLink.href = '#';
      detailLink.setAttribute('aria-disabled', 'true');
    }
  }

  function updateApplyButton() {
    if (!currentEvent) return;
    const appliedNow = isApplied(currentEvent.event_id);
    applyBtn.textContent = appliedNow ? '✓ 応募済み（取消）' : '申込む →';
  }

  function renderResult(event, usedAppliedFallback) {
    currentEvent = event;
    lastEventId = event.event_id;
    reelEl.hidden = true;
    resultEl.hidden = false;

    const limit = event.limit == null ? '∞' : event.limit;
    const place = event.place || 'オンライン';
    const tags = (event.matched_keywords || [])
      .slice(0, 5)
      .map((k) => `<span class="event-tag">#${escapeHtml(k)}</span>`)
      .join('');

    const badges = ['<span class="gacha-badge">🎲 本日の運命の1件</span>'];
    if (event.is_new === true) {
      badges.push('<span class="badge-new">NEW</span>');
    }
    if (event.accepted >= 300) {
      badges.push('<span class="gacha-badge hot">🔥 大人気</span>');
    } else if (event.limit != null && event.limit > 0 && event.accepted / event.limit >= 0.85) {
      badges.push('<span class="gacha-badge hot">⚡ 残席わずか</span>');
    }

    const fallbackNote = usedAppliedFallback
      ? '<p class="gacha-note">※ 表示中の未応募イベントがないため、応募済みからピックアップしました</p>'
      : '';

    const catchHtml = event.catch
      ? `<p class="gacha-result-catch">${escapeHtml(event.catch)}</p>`
      : '';

    resultEl.innerHTML = `
      <div class="gacha-badge-row">${badges.join('')}</div>
      ${fallbackNote}
      <div class="gacha-result-thumb">${buildThumbMarkup(event)}</div>
      <h3 class="gacha-result-title">${escapeHtml(event.title)}</h3>
      ${catchHtml}
      <p class="event-meta">
        <span>${formatDate(event.started_at)}</span>
        <span>${escapeHtml(place)}</span>
        <span>👥 ${event.accepted}/${escapeHtml(String(limit))}</span>
      </p>
      <div class="event-tags">${tags}</div>
    `;

    updateApplyButton();
    setFooterEnabled(true);
    if (pendingFocusReroll) {
      pendingFocusReroll = false;
      if (document.activeElement === closeBtn || !modal.contains(document.activeElement)) {
        rerollBtn.focus();
      }
    }
    launchConfetti();
  }

  function spinGacha() {
    clearTimeout(spinTimer);
    stopConfetti();

    const wasRerollFocused = document.activeElement === rerollBtn;
    const visible = getVisibleEvents();
    if (visible.length === 0) {
      pendingFocusReroll = false;
      currentEvent = null;
      reelEl.hidden = true;
      resultEl.hidden = false;
      resultEl.innerHTML =
        '<p class="gacha-empty">条件に合うイベントがありません。フィルタを変更して再度お試しください。</p>';
      setFooterEnabled(false);
      if (wasRerollFocused) closeBtn.focus();
      return;
    }

    const unapplied = visible.filter((e) => !isApplied(e.event_id));
    const pool = unapplied.length > 0 ? unapplied : visible;
    const usedAppliedFallback = unapplied.length === 0;

    const candidates = pool.length > 1 && lastEventId != null
      ? pool.filter((e) => e.event_id !== lastEventId)
      : pool;
    const chosen = candidates[Math.floor(Math.random() * candidates.length)];

    if (prefersReducedMotion.matches || pool.length === 1) {
      pendingFocusReroll = wasRerollFocused;
      renderResult(chosen, usedAppliedFallback);
      return;
    }

    pendingFocusReroll = wasRerollFocused;
    currentEvent = null;
    resultEl.hidden = true;
    reelEl.hidden = false;
    if (wasRerollFocused) {
      closeBtn.focus();
    }
    setFooterEnabled(false);

    const delays = [55, 65, 75, 85, 100, 120, 145, 175, 210];
    let step = 0;

    function nextTick() {
      if (modal.hidden) return;
      if (step < delays.length) {
        const preview = pool[Math.floor(Math.random() * pool.length)];
        reelTitleEl.textContent = preview.title;
        const delay = delays[step++];
        spinTimer = setTimeout(nextTick, delay);
      } else {
        renderResult(chosen, usedAppliedFallback);
      }
    }

    nextTick();
  }

  function openModal() {
    modal.hidden = false;
    closeBtn.focus();
    spinGacha();
  }

  function closeModal() {
    clearTimeout(spinTimer);
    stopConfetti();
    modal.hidden = true;
    trigger.focus();
  }

  trigger.addEventListener('click', openModal);
  closeBtn.addEventListener('click', closeModal);
  rerollBtn.addEventListener('click', spinGacha);

  applyBtn.addEventListener('click', () => {
    if (!currentEvent) return;
    if (!isApplied(currentEvent.event_id)) {
      window.open(currentEvent.join_url, '_blank', 'noopener,noreferrer');
    }
    toggleApplied(currentEvent.event_id);
    updateApplyButton();
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) closeModal();
  });

  document.addEventListener('keydown', (e) => {
    if (modal.hidden) return;
    if (e.key === 'Escape') {
      closeModal();
      return;
    }
    if (e.key !== 'Tab') return;
    const focusable = [...modal.querySelectorAll(
      'button:not(:disabled), a[href]:not([aria-disabled="true"])'
    )].filter((el) => el.offsetParent !== null);
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (!modal.contains(document.activeElement)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    } else if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  });
}

async function init() {
  const [eventData, trendData, appliedData] = await Promise.all([
    loadJson('data/events.json'),
    loadJson('data/trends.json'),
    loadJson('data/applied_ids.json'),
  ]);

  if (!eventData) {
    document.getElementById('event-grid').innerHTML =
      '<p class="status">データを取得できませんでした。</p>';
    return;
  }

  if (appliedData && Array.isArray(appliedData.applied_ids)) {
    appliedFromApi = new Set(appliedData.applied_ids);
  }

  loadOverrides();

  allEvents = eventData.events || [];
  renderUpdatedAt(eventData.updated_at);

  const trends = (trendData && trendData.trends) || [];
  trendChipTerms = trends.slice(0, topNChips).map((t) => t.term);

  const params = new URLSearchParams(window.location.search);
  const tag = params.get('tag');
  if (tag) {
    activeCategory = tag;
    if (!trendChipTerms.includes(tag)) {
      trendChipTerms = [tag, ...trendChipTerms];
    }
  }

  const sortSelect = document.getElementById('sort-select');
  if (sortSelect) {
    sortSelect.addEventListener('change', () => {
      currentSort = sortSelect.value;
      renderEvents();
    });
  }

  renderFilters(trendChipTerms);
  renderEvents();
  initGacha();
}

init();
