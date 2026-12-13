// Color by number: the starter pack, page maps, and the full-screen coloring screen.
// A page map is { w, h, ids (shape id per pixel, from 1), palette: [hex], regions: [[color, x, y, r]] }.

// The Powerless starter pack ships with the app (coloring/pack/<key>/: art.webp, thumb.webp,
// ids.png, page.json), built by tools/make_coloring_pack.py.
export const PACK = [
  { key: 'stranger', title: 'The Stranger in Loot Alley' },
  { key: 'chest', title: 'The Sealed Chest' },
  { key: 'mount', title: 'Plummet Mount' },
  { key: 'maze', title: 'The Maze' },
  { key: 'bowl', title: 'The Bowl' },
  { key: 'castle', title: 'The Castle on the Hill' },
  { key: 'market', title: 'The Loot at Night' },
  { key: 'daggers', title: 'Daggers and Gold' },
  { key: 'rooftop', title: 'Over the Rooftops' },
  { key: 'crown', title: 'The Crown of Ilya' },
  { key: 'nook', title: 'The Book Nook' },
];
export const packBase = (key) => `./coloring/pack/${key}/`;

/* ---------- maps ---------- */

function loadImage(src) {
  return new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => no(new Error('image_failed')); im.src = src; });
}

async function idsFromPng(src, w, h) {
  const im = await loadImage(src);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(im, 0, 0);
  const px = g.getImageData(0, 0, w, h).data, ids = new Uint16Array(w * h);
  for (let p = 0, q = 0; p < ids.length; p++, q += 4) ids[p] = px[q] * 256 + px[q + 1];
  return ids;
}

export async function loadPackMap(key) {
  const base = packBase(key);
  const meta = await (await fetch(base + 'page.json')).json();
  return { ...meta, ids: await idsFromPng(base + 'ids.png', meta.w, meta.h) };
}

export async function mapFromSaved(png, meta) {
  return { ...meta, ids: await idsFromPng(`data:image/png;base64,${png}`, meta.w, meta.h) };
}

// Detailed pages (Happy Color style): drawn at 2200 px wide, shapes at least 5 px in radius,
// so every shape can show its number at the zoom limit. Same settings as the pack tool
// (COLOR_W=2200 COLOR_MIN_R=5 COLOR_K=46 tools/make_coloring_pack.py; the 11 pack pages were cut with k 36).
export const CUT = { w: 2200, minR: 5, k: 46 }; // k 46 (was 36) keeps busy pages true to colour (stress test 2026-12-13)

// Draw an SVG at CUT.w wide and cut it into shapes in a worker.
export async function convertSvg(svgText, onProgress = () => {}) {
  const url = URL.createObjectURL(new Blob([svgText], { type: 'image/svg+xml' }));
  try {
    const im = await loadImage(url);
    const vb = /viewBox="([\d.\s-]+)"/.exec(svgText);
    const [, , vw, vh] = vb ? vb[1].trim().split(/\s+/).map(Number) : [0, 0, im.naturalWidth, im.naturalHeight];
    const w = CUT.w, h = Math.round((w * vh) / vw);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.fillStyle = '#fff'; g.fillRect(0, 0, w, h);
    g.drawImage(im, 0, 0, w, h);
    const rgba = g.getImageData(0, 0, w, h).data.buffer;
    return await new Promise((resolve, reject) => {
      const wk = new Worker(new URL('./coloring-worker.js', import.meta.url), { type: 'module' });
      wk.onmessage = (e) => {
        if (e.data.progress != null) onProgress(e.data.progress);
        else { wk.terminate(); if (e.data.error) reject(new Error(e.data.error)); else resolve(e.data.done); }
      };
      wk.onerror = (e) => { wk.terminate(); reject(new Error(e.message || 'worker_failed')); };
      wk.postMessage({ rgba, w, h, opts: { minR: CUT.minR, k: CUT.k } }, [rgba]);
    });
  } finally { URL.revokeObjectURL(url); }
}

// The map as a PNG (shape id = R*256 + G), base64, for saving once.
export async function encodeMap(map) {
  const { w, h, ids } = map;
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const g = c.getContext('2d');
  const img = g.createImageData(w, h), d = img.data;
  for (let p = 0, q = 0; p < ids.length; p++, q += 4) { d[q] = ids[p] >> 8; d[q + 1] = ids[p] & 255; d[q + 3] = 255; }
  g.putImageData(img, 0, 0);
  const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { png: btoa(s), meta: { w, h, palette: map.palette, regions: map.regions } };
}

/* ---------- progress (filled shapes as a base64 bitset) ---------- */

export function packBits(filled, n) {
  const b = new Uint8Array(Math.ceil((n + 1) / 8));
  for (let i = 1; i <= n; i++) if (filled[i]) b[i >> 3] |= 1 << (i & 7);
  let s = ''; for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
}
function unpackBits(str, n) {
  const f = new Uint8Array(n + 1);
  if (!str) return f;
  try {
    const s = atob(str);
    for (let i = 1; i <= n; i++) if ((s.charCodeAt(i >> 3) || 0) & (1 << (i & 7))) f[i] = 1;
  } catch { /* bad data: start fresh */ }
  return f;
}

/* ---------- the coloring screen ---------- */

const ICONS = {
  back: '<path d="M15 5l-7 7 7 7"/>',
  find: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
};
const ic = (n) => `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[n]}</svg>`;

/**
 * Opens a page full screen. Resolves when it closes.
 * opts: { title, getMap: (onProgress) => Promise<map>, art: url of the finished picture,
 *         trophy: true for a finished-book page (gold frame and title bar),
 *         saved: { filled } | null, onSave: ({ filled, done, total, finished }) => void }
 */
export function openColoring(opts) {
  return new Promise((resolveClosed) => {
    const root = document.createElement('div');
    root.className = opts.trophy ? 'cbn trophy-mode' : 'cbn';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-label', `Coloring: ${opts.title}`);
    root.innerHTML = `
      <div class="cbn-top">
        <button class="cbn-ib" data-k="back" aria-label="Close">${ic('back')}</button>
        <div class="cbn-ttl"></div>
        <span class="cbn-prog" aria-live="polite">0%</span>
        <button class="cbn-ib" data-k="find" aria-label="Find a shape for this color">${ic('find')}</button>
        <button class="cbn-ib" data-k="fit" aria-label="Show the whole picture">${ic('fit')}</button>
      </div>
      <div class="cbn-stage"><canvas></canvas>
        <div class="cbn-wait"><span>Preparing your page…</span><span class="cbn-bar"><i></i></span></div>
        <div class="cbn-done" hidden><h2>Finished</h2><p></p><button class="btn primary" data-k="back">Back to pages</button></div>
      </div>
      <div class="cbn-pal" role="toolbar" aria-label="Colors"></div>`;
    document.body.appendChild(root);
    document.body.classList.add('cbn-open');
    root.querySelector('.cbn-ttl').textContent = opts.title;
    const $ = (s) => root.querySelector(s);
    const view = $('canvas'), ctx = view.getContext('2d'), stage = $('.cbn-stage'), pal = $('.cbn-pal'), progEl = $('.cbn-prog');

    let P = null, dpr = 1, s = 1, tx = 0, ty = 0, fitS = 1, raf = 0, anim = 0, closed = false;
    const rgba = (r, g, b) => (255 << 24 | b << 16 | g << 8 | r) >>> 0;
    const PAPER = rgba(247, 242, 234), HL = rgba(198, 188, 212), LINE = rgba(152, 142, 162), HLLINE = rgba(118, 106, 134);

    // ---- history: Android Back closes the page ----
    history.pushState({ cbn: true }, '');
    const onPop = () => { if (!history.state?.cbn) close(false); };
    window.addEventListener('popstate', onPop);
    function close(viaButton) {
      if (closed) return;
      closed = true;
      flushSave();
      window.removeEventListener('popstate', onPop);
      ro.disconnect();
      cancelAnimationFrame(raf); cancelAnimationFrame(anim);
      root.remove();
      document.body.classList.remove('cbn-open');
      if (viaButton && history.state?.cbn) history.back();
      resolveClosed();
    }
    root.addEventListener('click', (e) => {
      const k = e.target.closest('[data-k]')?.dataset.k;
      if (k === 'back') close(true);
      else if (k === 'find') findNext();
      else if (k === 'fit') animateTo(fitS, ...centerFor(fitS));
      const sw = e.target.closest('.cbn-sw');
      if (sw) select(+sw.dataset.c);
    });

    // ---- load ----
    (async () => {
      try {
        const map = await opts.getMap((f) => { $('.cbn-bar i').style.width = `${Math.round(f * 100)}%`; });
        const art = opts.art ? await loadImage(opts.art).catch(() => null) : null;
        if (closed) return;
        setup(map, art);
      } catch (e) {
        console.error(e);
        $('.cbn-wait span').textContent = "This page couldn't open. Check your connection and try again.";
        $('.cbn-bar').hidden = true;
      }
    })();

    function setup(map, art) {
      const { w, h, ids } = map, n = map.regions.length, N = w * h;
      const count = new Int32Array(n + 2);
      for (let p = 0; p < N; p++) count[ids[p]]++;
      const start = new Int32Array(n + 2);
      for (let i = 1; i <= n + 1; i++) start[i] = start[i - 1] + count[i - 1];
      const at = start.slice(), list = new Int32Array(N), border = new Uint8Array(N);
      const bx0 = new Int32Array(n + 1).fill(w), by0 = new Int32Array(n + 1).fill(h), bx1 = new Int32Array(n + 1), by1 = new Int32Array(n + 1);
      for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
        const id = ids[p];
        list[at[id]++] = p;
        if (x < bx0[id]) bx0[id] = x; if (x > bx1[id]) bx1[id] = x; if (y < by0[id]) by0[id] = y; if (y > by1[id]) by1[id] = y;
        if ((x + 1 < w && ids[p + 1] !== id) || (y + 1 < h && ids[p + w] !== id)) border[p] = 1;
      }
      const rgb = map.palette.map((x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16)));
      const col = new Int32Array(n + 1), perColor = new Int32Array(rgb.length);
      map.regions.forEach((r, i) => { col[i + 1] = r[0]; perColor[r[0]]++; });
      const mapC = document.createElement('canvas'); mapC.width = w; mapC.height = h;
      const mg = mapC.getContext('2d'), img = mg.createImageData(w, h);
      P = {
        w, h, n, ids, list, start, border, bx0, by0, bx1, by1, col, perColor, regions: map.regions,
        rgb, pal32: rgb.map(([r, g, b]) => rgba(r, g, b)), line32: rgb.map(([r, g, b]) => rgba(r * 0.72 | 0, g * 0.72 | 0, b * 0.72 | 0)),
        textOn: rgb.map(([r, g, b]) => (0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#241628' : '#fff')),
        mapC, mg, img, d32: new Uint32Array(img.data.buffer), art,
        // saved progress only counts if it was made on this same set of shapes
        filled: unpackBits(opts.saved?.total === n ? opts.saved.filled : null, n), done: new Int32Array(rgb.length), cur: 0, anims: [], reveal: 0, finished: false, findIx: 0,
      };
      for (let i = 1; i <= n; i++) if (P.filled[i]) P.done[col[i]]++;
      P.cur = nextOpen(0);
      P.finished = P.done.every((d, c) => d >= perColor[c]);
      if (P.finished) P.reveal = 1;
      for (let i = 1; i <= n; i++) paintRegion(i);
      mg.putImageData(img, 0, 0);
      pal.innerHTML = rgb.map((c, i) => `<button class="cbn-sw" data-c="${i}" aria-label="Color ${i + 1}" style="--c:rgb(${c});--t:${P.textOn[i]}"><i>${i + 1}</i></button>`).join('');
      updatePalette(); updateProgress();
      $('.cbn-wait').hidden = true;
      resize(true);
      if (P.finished) showDone();
    }

    // ---- painting ----
    function paintRegion(i, upto) {
      const c = P.col[i], f = P.filled[i], sel = c === P.cur;
      const base = f ? P.pal32[c] : sel ? HL : PAPER, line = f ? P.line32[c] : sel ? HLLINE : LINE;
      const a = P.start[i], b = upto == null ? P.start[i + 1] : a + upto, { list, border, d32 } = P;
      for (let k = a; k < b; k++) { const p = list[k]; d32[p] = border[p] ? line : base; }
    }
    function flush(i) {
      const x = P.bx0[i], y = P.by0[i];
      P.mg.putImageData(P.img, 0, 0, x, y, P.bx1[i] - x + 1, P.by1[i] - y + 1);
    }
    const nextOpen = (from) => {
      for (let k = 0; k < P.rgb.length; k++) { const c = (from + k) % P.rgb.length; if (P.done[c] < P.perColor[c]) return c; }
      return from;
    };
    function updatePalette() {
      for (const b of pal.children) {
        const c = +b.dataset.c, f = P.done[c] / P.perColor[c];
        b.style.setProperty('--p', f);
        b.classList.toggle('sel', c === P.cur);
        b.classList.toggle('fin', f >= 1);
        b.setAttribute('aria-pressed', String(c === P.cur));
      }
    }
    function select(c) {
      if (!P || c === P.cur) return;
      const old = P.cur; P.cur = c;
      for (let i = 1; i <= P.n; i++) if (!P.filled[i] && (P.col[i] === old || P.col[i] === c)) paintRegion(i);
      P.mg.putImageData(P.img, 0, 0);
      updatePalette(); schedule();
      pal.children[c]?.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
    function filledCount() { let d = 0; for (let i = 1; i <= P.n; i++) d += P.filled[i]; return d; }
    function updateProgress() { const d = filledCount(); progEl.textContent = `${d ? Math.max(1, Math.floor((d * 100) / P.n)) : 0}%`; }

    let saveT = 0, dirty = false;
    function save() { dirty = true; clearTimeout(saveT); saveT = setTimeout(flushSave, 1500); }
    function flushSave() {
      clearTimeout(saveT);
      if (!dirty || !P) return;
      dirty = false;
      try { opts.onSave?.({ filled: packBits(P.filled, P.n), done: filledCount(), total: P.n, finished: P.finished }); } catch (e) { console.warn('coloring save', e); }
    }

    function fill(i, mx, my, animate) {
      if (P.filled[i]) return false;
      if (P.col[i] !== P.cur) { nudge(P.col[i]); return false; }
      P.filled[i] = 1; P.done[P.cur]++;
      if (animate) {
        const { list, start, w } = P, a = start[i], b = start[i + 1];
        const pts = Array.from(list.subarray(a, b));
        pts.sort((p, q) => { const px = (p % w) - mx, py = ((p / w) | 0) - my, qx = (q % w) - mx, qy = ((q / w) | 0) - my; return px * px + py * py - qx * qx - qy * qy; });
        list.set(pts, a);
        P.anims.push({ i, t0: performance.now(), dur: Math.min(420, 160 + Math.sqrt(b - a) * 2.2) });
      } else { paintRegion(i); flush(i); }
      updatePalette(); updateProgress(); save();
      if (P.done[P.cur] >= P.perColor[P.cur]) {
        const nx = nextOpen(P.cur);
        if (P.done[nx] < P.perColor[nx]) setTimeout(() => select(nx), 350);
        else finish();
      }
      schedule();
      return true;
    }
    let nudgeT = 0;
    function nudge(c) {
      const b = pal.children[c]; if (!b) return;
      clearTimeout(nudgeT); b.classList.remove('nudge'); void b.offsetWidth; b.classList.add('nudge');
      b.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
      nudgeT = setTimeout(() => b.classList.remove('nudge'), 500);
    }
    function finish() {
      P.finished = true; dirty = true; flushSave();
      setTimeout(() => {
        animateTo(fitS, ...centerFor(fitS), 600);
        const t0 = performance.now();
        const step = (t) => {
          if (closed) return;
          P.reveal = P.art ? Math.min(1, (t - t0) / 1800) : 1; schedule();
          if (P.reveal < 1) requestAnimationFrame(step); else showDone();
        };
        requestAnimationFrame(step);
      }, 500);
    }
    function showDone() {
      const box = $('.cbn-done');
      box.querySelector('p').textContent = `${P.n} shapes in ${P.rgb.length} colors.`;
      box.hidden = false;
      requestAnimationFrame(() => box.classList.add('on'));
    }

    // ---- drawing ----
    function schedule() { if (!raf) raf = requestAnimationFrame(draw); }
    function draw(now) {
      raf = 0;
      if (!P || closed) return;
      let more = false;
      for (const a of P.anims) {
        const f = Math.min(1, (now - a.t0) / a.dur), cnt = P.start[a.i + 1] - P.start[a.i];
        paintRegion(a.i, Math.ceil(cnt * f)); flush(a.i);
        a.f = f; if (f < 1) more = true;
      }
      P.anims = P.anims.filter((a) => a.f < 1);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, view.width, view.height);
      ctx.setTransform(dpr * s, 0, 0, dpr * s, dpr * tx, dpr * ty);
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
      ctx.shadowColor = 'rgba(0,0,0,.35)'; ctx.shadowBlur = 18 / s;
      ctx.drawImage(P.mapC, 0, 0);
      ctx.shadowBlur = 0;
      if (P.reveal > 0 && P.art) { ctx.globalAlpha = P.reveal; ctx.drawImage(P.art, 0, 0, P.w, P.h); ctx.globalAlpha = 1; }
      if (P.reveal < 1) drawNumbers(1 - P.reveal);
      if (more) schedule();
    }
    function drawNumbers(alpha) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.globalAlpha = alpha;
      const sw = view.width / dpr, sh = view.height / dpr, R = P.regions;
      for (let k = 0; k < R.length; k++) {
        if (P.filled[k + 1]) continue;
        const [c, x, y, r] = R[k];
        const fs = Math.min(r * (c >= 9 ? 1.0 : 1.3) * s, 26);
        if (fs < 8) continue;
        const X = tx + x * s, Y = ty + y * s;
        if (X < -30 || Y < -30 || X > sw + 30 || Y > sh + 30) continue;
        ctx.font = `${c === P.cur ? 800 : 700} ${fs.toFixed(1)}px Alegreya, Georgia, serif`;
        ctx.fillStyle = c === P.cur ? '#2a1d33' : '#7c7086';
        ctx.fillText(String(c + 1), X, Y + fs * 0.04);
      }
      ctx.globalAlpha = 1;
    }

    // ---- zoom and pan ----
    const centerFor = (sc) => [(view.width / dpr - P.w * sc) / 2, (view.height / dpr - P.h * sc) / 2];
    function resize(refit) {
      dpr = Math.min(window.devicePixelRatio || 1, 3);
      const r = stage.getBoundingClientRect();
      view.width = Math.round(r.width * dpr); view.height = Math.round(r.height * dpr);
      if (!P) return;
      fitS = Math.min((r.width - 24) / P.w, (r.height - 24) / P.h);
      if (refit || s < fitS * 0.9) { s = fitS; [tx, ty] = centerFor(s); }
      clamp(); schedule();
    }
    const ro = new ResizeObserver(() => resize(false));
    ro.observe(stage);
    // Deep enough that the smallest shapes show their number; edges stay smooth.
    const maxS = () => Math.min(3, Math.max(fitS * 8, 2.5));
    function clamp() {
      const sw = view.width / dpr, sh = view.height / dpr, m = 80;
      const lim = (v, span, size) => Math.max(Math.min(0, size - span) - m, Math.min(Math.max(0, size - span) + m, v));
      tx = lim(tx, P.w * s, sw); ty = lim(ty, P.h * s, sh);
    }
    function zoomAt(f, cx, cy) {
      const ns = Math.max(fitS * 0.9, Math.min(maxS(), s * f));
      tx = cx - ((cx - tx) * ns) / s; ty = cy - ((cy - ty) * ns) / s; s = ns; clamp(); schedule();
    }
    function animateTo(ns, ntx, nty, dur = 380) {
      if (!P) return;
      cancelAnimationFrame(anim);
      const s0 = s, x0 = tx, y0 = ty, t0 = performance.now();
      const step = (t) => {
        const k = Math.min(1, (t - t0) / dur), e = 1 - (1 - k) ** 3;
        s = s0 + (ns - s0) * e; tx = x0 + (ntx - x0) * e; ty = y0 + (nty - y0) * e; schedule();
        if (k < 1) anim = requestAnimationFrame(step);
      };
      anim = requestAnimationFrame(step);
    }
    function findNext() {
      if (!P || P.finished) return;
      const open = [];
      for (let i = 1; i <= P.n; i++) if (!P.filled[i] && P.col[i] === P.cur) open.push(i);
      if (!open.length) return;
      open.sort((a, b) => P.regions[a - 1][2] - P.regions[b - 1][2] || P.regions[a - 1][1] - P.regions[b - 1][1]);
      const i = open[P.findIx++ % open.length], [, x, y, r] = P.regions[i - 1];
      const ns = Math.min(maxS(), Math.max(s, 20 / (r * 1.3)));
      animateTo(ns, view.width / dpr / 2 - x * ns, view.height / dpr / 2 - y * ns);
    }

    const pts = new Map();
    let gesture = null;
    const mapPt = (e) => { const r = view.getBoundingClientRect(); const cx = e.clientX - r.left, cy = e.clientY - r.top; return { cx, cy, x: (cx - tx) / s, y: (cy - ty) / s }; };
    const regionAt = (x, y) => { x |= 0; y |= 0; return x < 0 || y < 0 || x >= P.w || y >= P.h ? 0 : P.ids[y * P.w + x]; };
    view.addEventListener('pointerdown', (e) => {
      if (!P || P.finished) return;
      try { view.setPointerCapture(e.pointerId); } catch { /* synthetic pointer */ }
      pts.set(e.pointerId, mapPt(e));
      cancelAnimationFrame(anim);
      if (pts.size === 1) {
        const p = pts.get(e.pointerId);
        gesture = { mode: 'pending', sx: p.cx, sy: p.cy, lx: p.cx, ly: p.cy, timer: 0 };
        const id = regionAt(p.x, p.y);
        if (id && !P.filled[id] && P.col[id] === P.cur) {
          gesture.timer = setTimeout(() => {
            if (gesture?.mode === 'pending') { gesture.mode = 'paint'; navigator.vibrate?.(12); fill(id, p.x, p.y, true); gesture.last = p; }
          }, 280);
        }
      } else if (pts.size === 2) {
        if (gesture) clearTimeout(gesture.timer);
        const [a, b] = [...pts.values()];
        gesture = { mode: 'pinch', d: Math.hypot(a.cx - b.cx, a.cy - b.cy), mx: (a.cx + b.cx) / 2, my: (a.cy + b.cy) / 2 };
      }
    });
    view.addEventListener('pointermove', (e) => {
      if (!pts.has(e.pointerId) || !gesture) return;
      const p = mapPt(e); pts.set(e.pointerId, p);
      if (gesture.mode === 'pinch' && pts.size >= 2) {
        const [a, b] = [...pts.values()];
        const d = Math.hypot(a.cx - b.cx, a.cy - b.cy), mx = (a.cx + b.cx) / 2, my = (a.cy + b.cy) / 2;
        tx += mx - gesture.mx; ty += my - gesture.my;
        zoomAt(d / gesture.d, mx, my);
        gesture.d = d; gesture.mx = mx; gesture.my = my;
      } else if (gesture.mode === 'paint') {
        const l = gesture.last, steps = Math.max(1, Math.ceil(Math.hypot(p.x - l.x, p.y - l.y) / 2));
        for (let k = 1; k <= steps; k++) {
          const x = l.x + ((p.x - l.x) * k) / steps, y = l.y + ((p.y - l.y) * k) / steps, id = regionAt(x, y);
          if (id && !P.filled[id] && P.col[id] === P.cur) fill(id, x, y, false);
        }
        gesture.last = p;
      } else {
        if (gesture.mode === 'pending' && Math.hypot(p.cx - gesture.sx, p.cy - gesture.sy) > 8) { gesture.mode = 'pan'; clearTimeout(gesture.timer); }
        if (gesture.mode === 'pan') { tx += p.cx - gesture.lx; ty += p.cy - gesture.ly; clamp(); schedule(); }
        gesture.lx = p.cx; gesture.ly = p.cy;
      }
    });
    function up(e) {
      if (!pts.has(e.pointerId)) return;
      const p = pts.get(e.pointerId);
      pts.delete(e.pointerId);
      if (!gesture) return;
      clearTimeout(gesture.timer);
      if (gesture.mode === 'pending' && e.type === 'pointerup') { const id = regionAt(p.x, p.y); if (id) fill(id, p.x, p.y, true); }
      if (pts.size === 1 && gesture.mode === 'pinch') { const q = [...pts.values()][0]; gesture = { mode: 'pan', lx: q.cx, ly: q.cy }; }
      else if (pts.size === 0) gesture = null;
    }
    view.addEventListener('pointerup', up);
    view.addEventListener('pointercancel', up);
    view.addEventListener('wheel', (e) => { if (!P) return; e.preventDefault(); const p = mapPt(e); zoomAt(Math.exp(-e.deltaY * 0.0015), p.cx, p.cy); }, { passive: false });
    document.addEventListener('visibilitychange', () => { if (document.hidden) flushSave(); });
  });
}
