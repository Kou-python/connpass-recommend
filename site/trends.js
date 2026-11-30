'use strict';

async function loadJson(path) {
  try {
    const response = await fetch(path, { cache: 'no-cache' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    return await response.json();
  } catch (err) {
    console.error(`Failed to load ${path}`, err);
    return null;
  }
}

function renderUpdatedAt(isoString) {
  const el = document.getElementById('updated-at');
  if (!el) return;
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

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildCooccurrence(events, trends) {
  const termSet = new Set(trends.map((t) => t.term));
  const lowerToTerm = new Map(trends.map((t) => [t.term.toLowerCase(), t.term]));
  const map = new Map();

  function addEdge(a, b) {
    if (a === b) return;
    if (!map.has(a)) map.set(a, new Map());
    if (!map.has(b)) map.set(b, new Map());
    map.get(a).set(b, (map.get(a).get(b) || 0) + 1);
    map.get(b).set(a, (map.get(b).get(a) || 0) + 1);
  }

  for (const ev of events || []) {
    const present = new Set();
    for (const kw of ev.matched_keywords || []) {
      const canonical = termSet.has(kw) ? kw : lowerToTerm.get(String(kw).toLowerCase());
      if (canonical) present.add(canonical);
    }
    const hay = ((ev.title || '') + ' ' + (ev.catch || '')).toLowerCase();
    for (const t of trends) {
      if (hay.includes(t.term.toLowerCase())) present.add(t.term);
    }
    const list = [...present];
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        addEdge(list[i], list[j]);
      }
    }
  }
  return map;
}

function getRelatedTerms(coocMap, term, limit = 3) {
  const neighbors = coocMap.get(term);
  if (!neighbors) return [];
  return [...neighbors.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name]) => name);
}

function renderTrends(trends, coocMap, query = '', animate = true) {
  const list = document.getElementById('trends-list');
  if (!list) return;

  if (!trends || trends.length === 0) {
    list.innerHTML = '<p class="status">トレンドデータがありません。</p>';
    return;
  }

  const max = trends[0].count || 1;
  const q = query.trim().toLowerCase();
  const filtered = trends
    .map((t, i) => ({ ...t, rank: i + 1 }))
    .filter((t) => !q || t.term.toLowerCase().includes(q));

  if (filtered.length === 0) {
    list.innerHTML = '<p class="status">一致するトレンドワードがありません。</p>';
    return;
  }

  list.innerHTML = '';
  const medals = { 1: '🥇', 2: '🥈', 3: '🥉' };

  filtered.forEach((t, idx) => {
    const a = document.createElement('a');
    a.className = animate ? 'trend-row trend-row-animated' : 'trend-row';
    if (animate) {
      a.style.setProperty('--row-index', String(idx));
    }
    a.href = `index.html?tag=${encodeURIComponent(t.term)}`;
    const pct = Math.max(3, Math.round((t.count / max) * 100));
    const rankLabel = medals[t.rank] || `${t.rank}.`;
    const related = getRelatedTerms(coocMap, t.term, 3);
    const relatedHtml = related.length > 0
      ? `<span class="trend-related">${related.map((r) => `#${escapeHtml(r)}`).join(' ')}</span>`
      : '';

    a.innerHTML = `
      <span class="trend-rank">
        <span class="trend-rank-num">${rankLabel}</span>
        <span class="trend-term-wrap">
          <span class="trend-term">${escapeHtml(t.term)}</span>
          ${relatedHtml}
        </span>
      </span>
      <span class="trend-bar"><span style="--bar-pct: ${pct}%"></span></span>
      <span class="trend-count">${t.count}件</span>
    `;
    list.appendChild(a);
  });
}

function initHeatmap(events) {
  const section = document.getElementById('schedule-heatmap');
  const grid = document.getElementById('heatmap-grid');
  const summaryEl = document.getElementById('heatmap-summary');
  const detailEl = document.getElementById('heatmap-detail');
  if (!section || !grid || !events || events.length === 0) return;

  const byDate = new Map();
  for (const ev of events) {
    if (!ev.started_at) continue;
    const d = new Date(ev.started_at);
    if (Number.isNaN(d.getTime())) continue;
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    const key = `${y}-${m}-${day}`;
    if (!byDate.has(key)) {
      byDate.set(key, { date: d, key, events: [] });
    }
    byDate.get(key).events.push(ev);
  }

  const days = [...byDate.values()].sort((a, b) => a.key.localeCompare(b.key)).slice(0, 21);
  if (days.length === 0) return;

  const maxCount = Math.max(...days.map((d) => d.events.length));
  const peakDay = days.reduce((best, cur) => (cur.events.length > best.events.length ? cur : best), days[0]);
  const weekdays = ['日', '月', '火', '水', '木', '金', '土'];

  function fmtDayLabel(d) {
    return `${d.getMonth() + 1}/${d.getDate()}(${weekdays[d.getDay()]})`;
  }

  if (summaryEl) {
    summaryEl.textContent = `直近 ${days.length} 開催日の分布 — ピークは ${fmtDayLabel(peakDay.date)}（${peakDay.events.length}件）`;
  }

  function selectDay(dayObj, activeBtn) {
    grid.querySelectorAll('.heatmap-cell').forEach((c) => c.classList.remove('active'));
    if (activeBtn) activeBtn.classList.add('active');
    if (!detailEl) return;

    const topEvents = dayObj.events
      .slice()
      .sort((a, b) => (b.accepted || 0) - (a.accepted || 0))
      .slice(0, 3);

    detailEl.hidden = false;
    detailEl.innerHTML = `
      <div class="heatmap-detail-head">
        <strong>${fmtDayLabel(dayObj.date)} のおすすめ（全${dayObj.events.length}件）</strong>
      </div>
      <ul class="heatmap-detail-list">
        ${topEvents.map((ev) => `
          <li>
            <a href="${escapeHtml(ev.url)}" target="_blank" rel="noopener">${escapeHtml(ev.title)}</a>
            <span class="heatmap-detail-meta">👥 ${ev.accepted}名 · ${escapeHtml(ev.place || 'オンライン')}</span>
          </li>
        `).join('')}
      </ul>
    `;
  }

  grid.innerHTML = '';
  days.forEach((dayObj) => {
    const ratio = dayObj.events.length / Math.max(1, maxCount);
    const level = ratio >= 0.75 ? 4 : ratio >= 0.5 ? 3 : ratio >= 0.25 ? 2 : 1;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `heatmap-cell level-${level}` + (dayObj.key === peakDay.key ? ' peak' : '');
    btn.innerHTML = `
      <span class="heatmap-date">${fmtDayLabel(dayObj.date)}</span>
      <span class="heatmap-count">${dayObj.events.length}件</span>
    `;
    btn.addEventListener('click', () => selectDay(dayObj, btn));
    grid.appendChild(btn);
  });

  // 初期表示でピーク日をプレビュー
  const peakIndex = days.findIndex((d) => d.key === peakDay.key);
  if (peakIndex >= 0 && grid.children[peakIndex]) {
    selectDay(peakDay, grid.children[peakIndex]);
  }
  section.hidden = false;
}

function initConstellation(trends, coocMap) {
  const section = document.getElementById('constellation-section');
  const stage = document.getElementById('constellation-stage');
  const canvas = document.getElementById('constellation-canvas');
  const tooltip = document.getElementById('constellation-tooltip');
  if (!section || !stage || !canvas || !trends || trends.length === 0) return;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const prefersReducedMotion = window.matchMedia
    ? window.matchMedia('(prefers-reduced-motion: reduce)')
    : { matches: false };

  const PALETTE = ['#6366f1', '#ec4899', '#0ea5e9', '#10b981', '#f59e0b', '#a855f7'];
  const allTopNodes = trends.slice(0, 26);
  const maxCount = allTopNodes[0].count || 1;

  let W = 680;
  let H = 360;
  let dpr = 1;
  let nodes = [];
  let edges = [];
  let pointerX = 0.5;
  let pointerY = 0.5;
  let pointerActive = false;
  let hoveredNode = null;
  let filterQuery = '';
  let isVisible = true;
  let rafId = 0;
  let tTime = 0;
  let lastTs = 0;

  let themeColors = {
    text: '#e6edf3',
    muted: '#8b949e',
    accent: '#58a6ff',
    surface: '#161b22',
  };

  function readTheme() {
    const cs = getComputedStyle(document.documentElement);
    themeColors = {
      text: cs.getPropertyValue('--text').trim() || '#e6edf3',
      muted: cs.getPropertyValue('--text-muted').trim() || '#8b949e',
      accent: cs.getPropertyValue('--accent').trim() || '#58a6ff',
      surface: cs.getPropertyValue('--surface').trim() || '#161b22',
    };
  }

  function estimateLabelHalfWidth(term) {
    let units = 0;
    for (const ch of String(term)) {
      units += ch.charCodeAt(0) > 0xff ? 1.05 : 0.6;
    }
    return Math.max(18, Math.ceil(units * 5.8) + 6);
  }

  function layoutNodes() {
    const isCompact = W < 560;
    const countLimit = isCompact ? 14 : 26;
    const subset = allTopNodes.slice(0, countLimit);
    const radiusScale = isCompact ? Math.max(0.68, Math.min(0.84, W / 460)) : 1;

    nodes = subset.map((t, i) => {
      const angle = i * 2.399963; // golden angle
      const dist = i === 0
        ? 0
        : (isCompact ? 0.19 : 0.16) + (isCompact ? 0.23 : 0.28) * Math.sqrt(i / Math.max(1, subset.length - 1));
      const z = i === 0 ? 0.15 : ((i % 5) - 2) * 0.22;
      const radius = (10 + Math.sqrt(t.count / maxCount) * 20) * radiusScale;
      const depthScale = 1 + z * 0.25;
      const sr = radius * depthScale;
      const padX = Math.min(W * 0.24, Math.max(sr + 8, estimateLabelHalfWidth(t.term)));
      const topPad = sr + 10;
      const bottomPad = sr + 22;
      const cx = Math.min(W - padX, Math.max(padX, (0.5 + Math.cos(angle) * dist) * W));
      const cy = Math.min(H - bottomPad, Math.max(topPad, (0.5 + Math.sin(angle) * dist * 0.82) * H));

      return {
        term: t.term,
        count: t.count,
        x: cx,
        y: cy,
        z,
        radius,
        color: PALETTE[i % PALETTE.length],
        phase: i * 0.7,
        sx: cx,
        sy: cy,
        sr,
        padX,
        topPad,
        bottomPad,
        related: getRelatedTerms(coocMap, t.term, 4),
      };
    });

    // 衝突回避リラクゼーション（星とラベルの重なり・見切れを防ぐ）
    for (let iter = 0; iter < 28; iter++) {
      for (let i = 0; i < nodes.length; i++) {
        for (let j = i + 1; j < nodes.length; j++) {
          const a = nodes[i];
          const b = nodes[j];
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          const minDist = a.sr + b.sr + (isCompact ? 16 : 18);
          if (dist < minDist) {
            const push = (minDist - dist) * 0.52;
            const ux = dx / dist;
            const uy = dy / dist;
            if (i === 0) {
              b.x += ux * push * 1.4;
              b.y += uy * push * 1.4;
            } else {
              a.x -= ux * push * 0.5;
              a.y -= uy * push * 0.5;
              b.x += ux * push * 0.5;
              b.y += uy * push * 0.5;
            }
          }
        }
      }
      for (const n of nodes) {
        n.x = Math.min(W - n.padX, Math.max(n.padX, n.x));
        n.y = Math.min(H - n.bottomPad, Math.max(n.topPad, n.y));
      }
    }

    const nodeByTerm = new Map(nodes.map((n) => [n.term, n]));
    edges = [];
    const edgeKeys = new Set();

    for (const node of nodes) {
      const neighbors = coocMap.get(node.term);
      if (neighbors && neighbors.size > 0) {
        const topEdges = [...neighbors.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);
        for (const [otherTerm, weight] of topEdges) {
          if (!nodeByTerm.has(otherTerm)) continue;
          const pairKey = [node.term, otherTerm].sort().join('\0');
          if (edgeKeys.has(pairKey)) continue;
          edgeKeys.add(pairKey);
          edges.push({ a: node, b: nodeByTerm.get(otherTerm), weight });
        }
      }
    }

    // 共起データが乏しい場合のフォールバック星座リンク
    if (edges.length < 4 && nodes.length > 1) {
      for (let i = 0; i < nodes.length - 1; i++) {
        edges.push({ a: nodes[i], b: nodes[i + 1], weight: 1 });
      }
    }

    if (hoveredNode) {
      hoveredNode = nodeByTerm.get(hoveredNode.term) || null;
    }
  }

  function resize() {
    const rect = stage.getBoundingClientRect();
    W = Math.max(280, rect.width || 680);
    H = Math.max(260, rect.height || 360);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    layoutNodes();
  }

  readTheme();
  resize();

  if (typeof MutationObserver === 'function') {
    new MutationObserver(() => {
      readTheme();
      if (prefersReducedMotion.matches) drawFrame(0);
    }).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme'],
    });
  }

  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(() => {
      resize();
      if (prefersReducedMotion.matches) drawFrame(0);
    }).observe(stage);
  } else {
    window.addEventListener('resize', () => {
      resize();
      if (prefersReducedMotion.matches) drawFrame(0);
    });
  }

  function updateTooltip() {
    if (!tooltip) return;
    if (!hoveredNode) {
      tooltip.hidden = true;
      return;
    }
    const rel = hoveredNode.related.length > 0
      ? `関連: ${hoveredNode.related.map((r) => `#${r}`).join(' ')}`
      : 'クリックしてイベントを表示';

    tooltip.innerHTML = `
      <strong>#${escapeHtml(hoveredNode.term)}</strong>
      <span>${hoveredNode.count}件のイベント</span>
      <span class="constellation-tip-rel">${escapeHtml(rel)}</span>
    `;
    tooltip.hidden = false;
    const tipW = tooltip.offsetWidth || 200;
    const tipH = tooltip.offsetHeight || 72;
    const preferRight = hoveredNode.sx + 16 + tipW <= W - 8;
    const rawX = preferRight ? hoveredNode.sx + 16 : hoveredNode.sx - tipW - 16;
    const tx = Math.min(Math.max(8, W - tipW - 8), Math.max(8, rawX));
    const ty = Math.min(Math.max(8, H - tipH - 8), Math.max(8, hoveredNode.sy - 20));
    tooltip.style.left = `${tx}px`;
    tooltip.style.top = `${ty}px`;
  }

  function hitTest(px, py) {
    let best = null;
    let bestDist = Infinity;
    for (const node of nodes) {
      const dx = px - node.sx;
      const dy = py - node.sy;
      const d = Math.hypot(dx, dy);
      if (d <= node.sr + 8 && d < bestDist) {
        best = node;
        bestDist = d;
      }
    }
    return best;
  }

  stage.addEventListener('pointermove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    pointerX = Math.min(1, Math.max(0, x / Math.max(1, W)));
    pointerY = Math.min(1, Math.max(0, y / Math.max(1, H)));
    pointerActive = true;
    const hit = hitTest(x, y);
    if (hit !== hoveredNode) {
      hoveredNode = hit;
      canvas.style.cursor = hoveredNode ? 'pointer' : 'default';
      updateTooltip();
      if (prefersReducedMotion.matches) drawFrame(0);
    } else if (hoveredNode) {
      updateTooltip();
    }
  });

  stage.addEventListener('pointerleave', () => {
    pointerActive = false;
    hoveredNode = null;
    canvas.style.cursor = 'default';
    updateTooltip();
    if (prefersReducedMotion.matches) drawFrame(0);
  });

  canvas.addEventListener('click', (e) => {
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const hit = hitTest(x, y) || hoveredNode;
    if (hit) {
      window.location.href = `index.html?tag=${encodeURIComponent(hit.term)}`;
    }
  });

  function drawFrame(ts) {
    if (!isVisible || document.hidden) {
      rafId = 0;
      lastTs = 0;
      return;
    }

    if (!lastTs) lastTs = ts;
    const dt = Math.min(0.05, Math.max(0, (ts - lastTs) / 1000));
    lastTs = ts;
    if (!prefersReducedMotion.matches) {
      tTime += dt;
    }

    ctx.clearRect(0, 0, W, H);

    const parallaxX = (pointerActive ? pointerX - 0.5 : 0) * 34;
    const parallaxY = (pointerActive ? pointerY - 0.5 : 0) * 24;
    const q = filterQuery.trim().toLowerCase();

    for (const n of nodes) {
      const driftX = prefersReducedMotion.matches ? 0 : Math.cos(tTime * 0.7 + n.phase) * 5;
      const driftY = prefersReducedMotion.matches ? 0 : Math.sin(tTime * 0.85 + n.phase) * 4;
      const depthScale = 1 + n.z * 0.25;
      n.sx = Math.min(W - n.padX, Math.max(n.padX, n.x + driftX + parallaxX * n.z));
      n.sy = Math.min(H - n.bottomPad, Math.max(n.topPad, n.y + driftY + parallaxY * n.z));
      n.sr = n.radius * depthScale;
    }

    const connectedToHover = new Set();
    if (hoveredNode) {
      connectedToHover.add(hoveredNode.term);
      for (const edge of edges) {
        if (edge.a === hoveredNode) connectedToHover.add(edge.b.term);
        if (edge.b === hoveredNode) connectedToHover.add(edge.a.term);
      }
    }

    // 星座エッジ描画
    for (const edge of edges) {
      const aMatch = !q || edge.a.term.toLowerCase().includes(q);
      const bMatch = !q || edge.b.term.toLowerCase().includes(q);
      const isHoverEdge = hoveredNode && (edge.a === hoveredNode || edge.b === hoveredNode);

      let alpha = 0.16;
      if (q && !(aMatch || bMatch)) alpha = 0.04;
      if (hoveredNode) alpha = isHoverEdge ? 0.72 : 0.06;

      ctx.beginPath();
      ctx.moveTo(edge.a.sx, edge.a.sy);
      ctx.lineTo(edge.b.sx, edge.b.sy);
      ctx.strokeStyle = isHoverEdge ? hoveredNode.color : themeColors.accent;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = isHoverEdge ? 2.2 : Math.min(2, 0.8 + edge.weight * 0.25);
      ctx.stroke();
    }

    // 星ノード描画
    for (const n of nodes) {
      const matchesQuery = !q || n.term.toLowerCase().includes(q);
      const isHovered = hoveredNode === n;
      const isConnected = connectedToHover.has(n.term);

      let nodeAlpha = matchesQuery ? 0.92 : 0.2;
      if (hoveredNode && !isConnected) nodeAlpha = 0.22;

      const r = isHovered ? n.sr * 1.18 : n.sr;

      // 外側グロー
      ctx.globalAlpha = nodeAlpha * (isHovered ? 0.36 : 0.16);
      ctx.fillStyle = n.color;
      ctx.beginPath();
      ctx.arc(n.sx, n.sy, r * 1.45, 0, Math.PI * 2);
      ctx.fill();

      // 本体
      ctx.globalAlpha = nodeAlpha;
      ctx.fillStyle = n.color;
      ctx.beginPath();
      ctx.arc(n.sx, n.sy, r, 0, Math.PI * 2);
      ctx.fill();

      if (isHovered || (q && matchesQuery)) {
        ctx.strokeStyle = themeColors.text;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      // ラベル
      ctx.globalAlpha = nodeAlpha;
      ctx.font = `${isHovered || n.count >= 20 ? '700' : '600'} ${r >= 20 ? 12 : 11}px -apple-system, BlinkMacSystemFont, sans-serif`;
      ctx.fillStyle = themeColors.text;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(n.term, n.sx, n.sy + r + 11);
    }

    ctx.globalAlpha = 1;
    if (!prefersReducedMotion.matches) {
      rafId = requestAnimationFrame(drawFrame);
    } else {
      rafId = 0;
    }
  }

  function startLoop() {
    if (!isVisible || document.hidden) return;
    if (prefersReducedMotion.matches) {
      drawFrame(0);
      return;
    }
    if (!rafId) {
      rafId = requestAnimationFrame(drawFrame);
    }
  }

  function stopLoop() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    lastTs = 0;
  }

  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          isVisible = entry.isIntersecting;
          if (isVisible) startLoop();
          else stopLoop();
        }
      },
      { threshold: 0.05 }
    ).observe(stage);
  }

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) stopLoop();
    else startLoop();
  });

  startLoop();

  return {
    setQuery(q) {
      filterQuery = q || '';
      if (prefersReducedMotion.matches) drawFrame(0);
    },
  };
}

async function init() {
  const [trendData, eventData] = await Promise.all([
    loadJson('data/trends.json'),
    loadJson('data/events.json'),
  ]);

  if (!trendData) {
    const list = document.getElementById('trends-list');
    if (list) list.innerHTML = '<p class="status">データを取得できませんでした。</p>';
    const sec = document.getElementById('constellation-section');
    if (sec) sec.hidden = true;
    return;
  }

  renderUpdatedAt(trendData.updated_at);
  const trends = trendData.trends || [];
  const events = (eventData && eventData.events) || [];
  const coocMap = buildCooccurrence(events, trends);

  renderTrends(trends, coocMap);
  initHeatmap(events);
  const constellation = initConstellation(trends, coocMap);

  const searchInput = document.getElementById('trend-search');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value;
      renderTrends(trends, coocMap, q, false);
      if (constellation) constellation.setQuery(q);
    });
  }
}

init();
