'use strict';

(function () {
  const LS_COLLAPSED = 'connpass_spotlight_collapsed';
  const STEP_ACCENTS = ['#6366f1', '#ec4899', '#0ea5e9', '#10b981'];

  const marqueeEl = document.getElementById('trend-marquee');
  const marqueeTrack = document.getElementById('marquee-track');
  const sectionEl = document.getElementById('spotlight-section');
  const layoutEl = document.getElementById('spotlight-layout');
  const toggleBtn = document.getElementById('spotlight-toggle');
  const stageEl = document.getElementById('spotlight-stage');
  const canvasEl = document.getElementById('spotlight-canvas');
  const previewEl = document.getElementById('spotlight-preview');
  const stepsEl = document.getElementById('spotlight-steps');

  if (!sectionEl || !previewEl || !stepsEl) return;

  const prefersReducedMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  let picks = [];
  let activeIndex = 0;
  let scrollProgress = 0;
  let stageVisible = false;
  let canvasRaf = 0;
  let orbitalTime = 0;
  let lastFrameTs = 0;
  let stepObserver = null;
  let stageObserver = null;

  function esc(s) {
    return typeof escapeHtml === 'function' ? escapeHtml(s) : String(s);
  }

  function fmtDate(iso) {
    return typeof formatDate === 'function' ? formatDate(iso) : (iso || '');
  }

  function checkApplied(id) {
    return typeof isApplied === 'function' ? isApplied(id) : false;
  }

  function syncMarqueeActive(category) {
    if (!marqueeTrack) return;
    marqueeTrack.querySelectorAll('.marquee-pill').forEach((pill) => {
      pill.classList.toggle('active', pill.dataset.term === category);
    });
  }

  function buildMarquee(trends) {
    if (!marqueeEl || !marqueeTrack || !trends || trends.length === 0) return;

    const items = trends.slice(0, 12);
    const repeatCount = items.length < 10 ? Math.ceil(10 / items.length) : 1;
    marqueeTrack.innerHTML = '';

    function createGroup(isDuplicate) {
      const group = document.createElement('div');
      group.className = 'marquee-group';
      if (isDuplicate) group.setAttribute('aria-hidden', 'true');

      for (let rep = 0; rep < repeatCount; rep++) {
        for (const item of items) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'marquee-pill';
          btn.dataset.term = item.term;
          if (isDuplicate || rep > 0) {
            btn.tabIndex = -1;
            if (!isDuplicate) btn.setAttribute('aria-hidden', 'true');
          }
          btn.innerHTML = `<span class="marquee-hash">#${esc(item.term)}</span><span class="marquee-count">${item.count}</span>`;
          btn.addEventListener('click', () => {
            if (typeof selectFilter === 'function') {
              selectFilter(item.term);
            }
            const grid = document.getElementById('event-grid');
            if (grid && typeof grid.scrollIntoView === 'function') {
              grid.scrollIntoView({
                behavior: prefersReducedMotion.matches ? 'auto' : 'smooth',
                block: 'start',
              });
            }
          });
          group.appendChild(btn);
        }
      }
      return group;
    }

    marqueeTrack.appendChild(createGroup(false));
    marqueeTrack.appendChild(createGroup(true));
    marqueeEl.hidden = false;
    if (typeof activeCategory === 'string') {
      syncMarqueeActive(activeCategory);
    }
  }

  function pickSpotlightEvents(events) {
    if (!events || events.length === 0) return [];
    const unapplied = events.filter((e) => !checkApplied(e.event_id));
    const pool = unapplied.length >= 4 ? unapplied : events;
    const chosen = [];
    const usedIds = new Set();

    function addPick(event, badgeLabel, reason) {
      if (!event || usedIds.has(event.event_id)) return false;
      usedIds.add(event.event_id);
      chosen.push({ event, badgeLabel, reason });
      return true;
    }

    // 1. 最注目（参加者数トップ）
    const byAccepted = pool.slice().sort((a, b) => (b.accepted || 0) - (a.accepted || 0));
    if (byAccepted[0]) {
      addPick(
        byAccepted[0],
        '🔥 最注目トップ',
        `参加者 ${byAccepted[0].accepted} 名突破の注目イベント`
      );
    }

    // 2. 新着ピックアップ
    const newPick = byAccepted.find((e) => e.is_new === true && !usedIds.has(e.event_id));
    if (newPick) {
      addPick(newPick, '🆕 新着ピック', '最近公開されたばかりのフレッシュな勉強会');
    }

    // 3. 残席わずか（充填率 70% 以上）
    const scarce = pool
      .filter((e) => !usedIds.has(e.event_id) && e.limit != null && e.limit > 0 && e.accepted / e.limit >= 0.7)
      .sort((a, b) => (b.accepted / b.limit) - (a.accepted / a.limit))[0];
    if (scarce) {
      const pct = Math.min(100, Math.round((scarce.accepted / scarce.limit) * 100));
      addPick(scarce, '⚡ 残席わずか', `定員の ${pct}% が埋まっています`);
    }

    // 4. カテゴリ多様性枠
    const usedCategories = new Set(
      chosen.map((c) => (c.event.matched_categories && c.event.matched_categories[0]) || '')
    );
    const diverse = byAccepted.find((e) => {
      if (usedIds.has(e.event_id)) return false;
      const cat = (e.matched_categories && e.matched_categories[0]) || '';
      return cat && !usedCategories.has(cat);
    });
    if (diverse) {
      const cat = diverse.matched_categories[0];
      addPick(diverse, `🎯 ${cat}枠`, `${cat}分野での人気セッション`);
    }

    // 4件に満たなければ人気順で補充
    for (const e of byAccepted) {
      if (chosen.length >= 4) break;
      addPick(e, '✨ おすすめ', `コミュニティで注目の勉強会（${e.accepted}名参加）`);
    }

    return chosen.slice(0, 4);
  }

  function renderPreview(animateWipe) {
    if (picks.length === 0) return;

    let restoreFocusSelector = null;
    const activeEl = document.activeElement;
    if (activeEl && previewEl.contains(activeEl)) {
      if (activeEl.dataset && activeEl.dataset.dir) {
        restoreFocusSelector = `.spotlight-arrow[data-dir="${activeEl.dataset.dir}"]`;
      } else if (activeEl.dataset && activeEl.dataset.stepIndex !== undefined) {
        restoreFocusSelector = `.spotlight-dot[data-step-index="${activeEl.dataset.stepIndex}"]`;
      } else if (activeEl.classList && activeEl.classList.contains('spotlight-apply-btn')) {
        restoreFocusSelector = '.spotlight-apply-btn';
      }
    }

    const item = picks[activeIndex] || picks[0];
    const event = item.event;
    const accent = STEP_ACCENTS[activeIndex % STEP_ACCENTS.length];
    if (stageEl) {
      stageEl.style.setProperty('--stage-accent', accent);
    }

    const limit = event.limit == null ? null : event.limit;
    const fillPct = limit && limit > 0
      ? Math.min(100, Math.round((event.accepted / limit) * 100))
      : null;
    const fillLabel = fillPct !== null
      ? `定員充足率 ${fillPct}%（${event.accepted} / ${limit}名）`
      : `参加者 ${event.accepted}名（定員なし）`;
    const initial = esc((event.title || '?').trim().charAt(0) || '?');
    const thumbMarkup = event.image_url
      ? `<img src="${esc(event.image_url)}" alt="" loading="lazy"
              onerror="const s=document.createElement('span');s.textContent=this.dataset.initial;this.replaceWith(s)"
              data-initial="${initial}" />`
      : `<span>${initial}</span>`;
    const appliedNow = checkApplied(event.event_id);
    const catchHtml = event.catch
      ? `<p class="spotlight-catch">${esc(event.catch)}</p>`
      : '';

    const dotsHtml = picks
      .map((_, i) => `
        <button type="button"
                class="spotlight-dot${i === activeIndex ? ' active' : ''}"
                data-step-index="${i}"
                aria-label="ピックアップ ${i + 1} へ移動"
                aria-current="${i === activeIndex ? 'true' : 'false'}"></button>
      `)
      .join('');

    previewEl.innerHTML = `
      <div class="spotlight-preview-top">
        <span class="spotlight-step-counter">0${activeIndex + 1} / 0${picks.length}</span>
        <span class="spotlight-badge">${esc(item.badgeLabel)}</span>
      </div>
      <div class="spotlight-thumb${animateWipe ? ' wipe-in' : ''}">
        ${thumbMarkup}
      </div>
      <div class="spotlight-preview-body">
        <h3 class="spotlight-title">
          <a href="${esc(event.url)}" target="_blank" rel="noopener">${esc(event.title)}</a>
        </h3>
        ${catchHtml}
        <p class="event-meta">
          <span>${fmtDate(event.started_at)}</span>
          <span>${esc(event.place || 'オンライン')}</span>
        </p>
        <div class="spotlight-gauge">
          <div class="spotlight-gauge-label">
            <span>${esc(fillLabel)}</span>
          </div>
          <div class="spotlight-gauge-track">
            <span class="spotlight-gauge-fill" style="width: ${fillPct !== null ? fillPct : 65}%"></span>
          </div>
        </div>
        <div class="spotlight-actions">
          <button type="button" class="btn-primary spotlight-apply-btn">
            ${appliedNow ? '✓ 応募済み（取消）' : '申込む →'}
          </button>
          <a class="btn-secondary spotlight-detail-btn" href="${esc(event.url)}" target="_blank" rel="noopener">
            詳細を見る
          </a>
        </div>
        <div class="spotlight-nav">
          <button type="button" class="spotlight-arrow" data-dir="-1" aria-label="前のピックアップ">‹</button>
          <div class="spotlight-dots">${dotsHtml}</div>
          <button type="button" class="spotlight-arrow" data-dir="1" aria-label="次のピックアップ">›</button>
        </div>
      </div>
    `;

    const applyBtn = previewEl.querySelector('.spotlight-apply-btn');
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        if (!checkApplied(event.event_id) && event.join_url) {
          window.open(event.join_url, '_blank', 'noopener,noreferrer');
        }
        if (typeof toggleApplied === 'function') {
          toggleApplied(event.event_id);
        }
      });
    }

    previewEl.querySelectorAll('.spotlight-dot').forEach((dot) => {
      dot.addEventListener('click', () => {
        const idx = Number(dot.dataset.stepIndex);
        setActiveIndex(idx, true);
      });
    });

    previewEl.querySelectorAll('.spotlight-arrow').forEach((arrow) => {
      arrow.addEventListener('click', () => {
        const dir = Number(arrow.dataset.dir);
        const next = (activeIndex + dir + picks.length) % picks.length;
        setActiveIndex(next, true);
      });
    });

    if (restoreFocusSelector) {
      const target = previewEl.querySelector(restoreFocusSelector);
      if (target && typeof target.focus === 'function') {
        target.focus();
      }
    }
  }

  function renderSteps() {
    stepsEl.innerHTML = '';
    picks.forEach((item, index) => {
      const event = item.event;
      const accent = STEP_ACCENTS[index % STEP_ACCENTS.length];
      const step = document.createElement('article');
      step.className = 'spotlight-step' + (index === activeIndex ? ' active' : '');
      step.dataset.stepIndex = String(index);
      step.style.setProperty('--step-accent', accent);
      step.tabIndex = 0;

      const tags = (event.matched_keywords || [])
        .slice(0, 4)
        .map((k) => `<span class="event-tag">#${esc(k)}</span>`)
        .join('');

      step.innerHTML = `
        <div class="spotlight-step-head">
          <span class="spotlight-step-num">0${index + 1}</span>
          <span class="spotlight-badge">${esc(item.badgeLabel)}</span>
        </div>
        <h3 class="spotlight-step-title">${esc(event.title)}</h3>
        <p class="spotlight-step-reason">${esc(item.reason)}</p>
        <p class="event-meta">
          <span>${fmtDate(event.started_at)}</span>
          <span>👥 ${event.accepted}${event.limit != null ? `/${event.limit}` : ''}</span>
        </p>
        <div class="event-tags">${tags}</div>
      `;

      step.addEventListener('click', () => setActiveIndex(index, true));
      step.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          setActiveIndex(index, true);
        }
      });

      stepsEl.appendChild(step);
    });
  }

  function setActiveIndex(nextIndex, animateWipe) {
    if (picks.length === 0) return;
    const clamped = Math.max(0, Math.min(picks.length - 1, nextIndex));
    const changed = clamped !== activeIndex;
    activeIndex = clamped;

    stepsEl.querySelectorAll('.spotlight-step').forEach((el, idx) => {
      el.classList.toggle('active', idx === activeIndex);
    });

    if (changed || !previewEl.innerHTML) {
      renderPreview(animateWipe && !prefersReducedMotion.matches);
    }
  }

  // Canvas 2D Pseudo-3D Orbital Backdrop
  function drawOrbitalFrame(ts) {
    if (!canvasEl || !stageVisible || document.hidden || layoutEl.hidden) {
      canvasRaf = 0;
      lastFrameTs = 0;
      return;
    }

    if (!lastFrameTs) lastFrameTs = ts;
    const dt = Math.min(0.05, (ts - lastFrameTs) / 1000);
    lastFrameTs = ts;
    if (!prefersReducedMotion.matches) {
      orbitalTime += dt * 0.7;
    }

    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;

    const rect = canvasEl.getBoundingClientRect();
    const w = rect.width || 460;
    const h = rect.height || 420;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.round(w * dpr);
    const targetH = Math.round(h * dpr);
    if (canvasEl.width !== targetW || canvasEl.height !== targetH) {
      canvasEl.width = targetW;
      canvasEl.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const cx = w * 0.5;
    const cy = h * 0.68;
    const baseR = Math.min(w, h) * 0.48;
    const accent = STEP_ACCENTS[activeIndex % STEP_ACCENTS.length];
    const tiltX = 0.55 + scrollProgress * 0.65;
    const tiltY = orbitalTime * 0.55 + activeIndex * 0.7;

    // 3本の疑似3D軌道リングを描画
    const rings = [
      { r: baseR * 0.96, phase: 0, speed: 1, alpha: 0.34 },
      { r: baseR * 0.74, phase: 1.1, speed: -1.35, alpha: 0.26 },
      { r: baseR * 1.14, phase: 2.2, speed: 0.65, alpha: 0.2 },
    ];

    for (const ring of rings) {
      ctx.beginPath();
      const steps = 48;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const x0 = Math.cos(a) * ring.r;
        const y0 = Math.sin(a) * ring.r;
        // 3D回転（X軸チルト + Z/Y回転）
        const y1 = y0 * Math.cos(tiltX + ring.phase * 0.35);
        const z1 = y0 * Math.sin(tiltX + ring.phase * 0.35);
        const angleY = tiltY * ring.speed + ring.phase;
        const x2 = x0 * Math.cos(angleY) - z1 * Math.sin(angleY);
        const z2 = x0 * Math.sin(angleY) + z1 * Math.cos(angleY);
        const persp = 320 / (320 + z2 * 0.45);
        const sx = cx + x2 * persp;
        const sy = cy + y1 * persp;
        if (i === 0) ctx.moveTo(sx, sy);
        else ctx.lineTo(sx, sy);
      }
      ctx.strokeStyle = accent;
      ctx.globalAlpha = ring.alpha;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      // 軌道上の光点ノード
      const nodeAngle = orbitalTime * ring.speed + ring.phase;
      const nx0 = Math.cos(nodeAngle) * ring.r;
      const ny0 = Math.sin(nodeAngle) * ring.r;
      const ny1 = ny0 * Math.cos(tiltX + ring.phase * 0.35);
      const nz1 = ny0 * Math.sin(tiltX + ring.phase * 0.35);
      const angleY = tiltY * ring.speed + ring.phase;
      const nx2 = nx0 * Math.cos(angleY) - nz1 * Math.sin(angleY);
      const nz2 = nx0 * Math.sin(angleY) + nz1 * Math.cos(angleY);
      const persp = 320 / (320 + nz2 * 0.45);
      const nodeX = cx + nx2 * persp;
      const nodeY = cy + ny1 * persp;
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(nodeX, nodeY, 8 * persp, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 0.85;
      ctx.beginPath();
      ctx.arc(nodeX, nodeY, 3.8 * persp, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
    if (!prefersReducedMotion.matches) {
      canvasRaf = requestAnimationFrame(drawOrbitalFrame);
    } else {
      canvasRaf = 0;
    }
  }

  function ensureCanvasLoop() {
    if (!canvasEl || !stageVisible || document.hidden || layoutEl.hidden) return;
    if (prefersReducedMotion.matches) {
      drawOrbitalFrame(performance.now());
      return;
    }
    if (!canvasRaf) {
      canvasRaf = requestAnimationFrame(drawOrbitalFrame);
    }
  }

  function stopCanvasLoop() {
    if (canvasRaf) {
      cancelAnimationFrame(canvasRaf);
      canvasRaf = 0;
    }
    lastFrameTs = 0;
  }

  function setupObservers() {
    if (stepObserver) stepObserver.disconnect();
    if (stageObserver) stageObserver.disconnect();

    if (typeof IntersectionObserver !== 'function') {
      stageVisible = true;
      ensureCanvasLoop();
      return;
    }

    stageObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          stageVisible = entry.isIntersecting;
          if (stageVisible) ensureCanvasLoop();
          else stopCanvasLoop();
        }
      },
      { threshold: 0.05 }
    );
    stageObserver.observe(stageEl);

    stepObserver = new IntersectionObserver(
      (entries) => {
        if (layoutEl.hidden) return;
        const intersecting = entries.filter((e) => e.isIntersecting);
        if (intersecting.length === 0) return;
        const focusY = window.innerHeight * 0.38;
        intersecting.sort((a, b) => {
          const ac = a.boundingClientRect.top + a.boundingClientRect.height * 0.5;
          const bc = b.boundingClientRect.top + b.boundingClientRect.height * 0.5;
          return Math.abs(ac - focusY) - Math.abs(bc - focusY);
        });
        const idx = Number(intersecting[0].target.dataset.stepIndex);
        if (!Number.isNaN(idx) && idx !== activeIndex) {
          setActiveIndex(idx, true);
        }
      },
      { rootMargin: '-18% 0px -28% 0px', threshold: 0.15 }
    );

    stepsEl.querySelectorAll('.spotlight-step').forEach((step) => {
      stepObserver.observe(step);
    });
  }

  function updateScrollProgress() {
    if (layoutEl.hidden || !sectionEl) return;
    const rect = sectionEl.getBoundingClientRect();
    const total = Math.max(1, rect.height - window.innerHeight * 0.65);
    const passed = Math.max(0, -rect.top + window.innerHeight * 0.2);
    scrollProgress = Math.min(1, Math.max(0, passed / total));
  }

  let scrollTicking = false;
  window.addEventListener('scroll', () => {
    if (scrollTicking) return;
    scrollTicking = true;
    requestAnimationFrame(() => {
      scrollTicking = false;
      updateScrollProgress();
    });
  }, { passive: true });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopCanvasLoop();
    else ensureCanvasLoop();
  });

  function applyCollapsed(collapsed) {
    layoutEl.hidden = collapsed;
    sectionEl.classList.toggle('collapsed', collapsed);
    if (toggleBtn) {
      toggleBtn.setAttribute('aria-expanded', String(!collapsed));
      toggleBtn.textContent = collapsed ? '注目ピックアップを開く' : '折りたたむ';
    }
    if (collapsed) {
      stopCanvasLoop();
    } else {
      ensureCanvasLoop();
    }
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const next = !layoutEl.hidden;
      try {
        localStorage.setItem(LS_COLLAPSED, next ? '1' : '0');
      } catch (err) {
        // ignore storage errors
      }
      applyCollapsed(next);
    });
  }

  function initFromData(detail) {
    if (!detail) return;
    buildMarquee(detail.trends || []);
    picks = pickSpotlightEvents(detail.events || []);

    if (picks.length === 0) {
      sectionEl.hidden = true;
      return;
    }

    activeIndex = 0;
    sectionEl.hidden = false;
    renderSteps();
    renderPreview(false);

    let collapsed = false;
    try {
      collapsed = localStorage.getItem(LS_COLLAPSED) === '1';
    } catch (err) {
      collapsed = false;
    }
    applyCollapsed(collapsed);
    setupObservers();
    updateScrollProgress();
  }

  window.addEventListener('connpass:loaded', (e) => {
    initFromData(e.detail);
  });

  window.addEventListener('connpass:applied-changed', () => {
    if (picks.length > 0) {
      renderPreview(false);
    }
  });

  window.addEventListener('connpass:filter-changed', (e) => {
    syncMarqueeActive(e && e.detail ? e.detail.category : '');
  });

  if (window.__connpassLoadedDetail) {
    initFromData(window.__connpassLoadedDetail);
  }
})();
