// Turns a flat-color picture into a color-by-number page. Runs in a Web Worker
// (coloring-worker.js). Same steps as tools/make_coloring_page.py:
//   1. group the picture's colors into a small palette (k-means in Lab),
//   2. treat the artist's thin dark lines as walls between shapes,
//   3. split each color into connected shapes and drop shapes too small to tap
//      (they become wall too), then share the walls out to the shapes beside them,
//   4. place each shape's number at the point farthest from its edges.
// Input: RGBA pixels (w*h*4). Output: { ids: Uint16Array (shape id per pixel, from 1),
// palette: ['#rrggbb', ...] numbered dark to light, regions: [[color, x, y, radius], ...] }.

const MIN_AREA = 80;
let K = 36, MIN_R = 3; // colour clusters and smallest shape radius; set per page by convert(..., { k, minR })

function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

function toLab(r, g, b) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const x = f((R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047);
  const y = f(R * 0.2126 + G * 0.7152 + B * 0.0722);
  const z = f((R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

// Squared Euclidean distance to the nearest pixel where feature[p] is 1 (Felzenszwalb).
function edt(feature, w, h) {
  const INF = 1e20, out = new Float32Array(w * h);
  const n = Math.max(w, h), f = new Float64Array(n), d = new Float64Array(n), v = new Int32Array(n), z = new Float64Array(n + 1);
  const pass = (len) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < len; q++) {
      let s;
      while (true) { s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); if (s <= z[k]) k--; else break; }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const dq = q - v[k]; d[q] = dq * dq + f[v[k]]; }
  };
  for (let x = 0; x < w; x++) {
    for (let y = 0; y < h; y++) f[y] = feature[y * w + x] ? 0 : INF;
    pass(h);
    for (let y = 0; y < h; y++) out[y * w + x] = d[y];
  }
  for (let y = 0; y < h; y++) {
    const o = y * w;
    for (let x = 0; x < w; x++) f[x] = out[o + x];
    pass(w);
    for (let x = 0; x < w; x++) out[o + x] = d[x];
  }
  return out;
}

function kmeans(lab, N, rand) {
  const S = Math.min(N, 40000), sample = new Float32Array(S * 3);
  for (let i = 0; i < S; i++) { const p = (rand() * N) | 0; sample.set(lab.subarray(p * 3, p * 3 + 3), i * 3); }
  const C = new Float32Array(K * 3), dist = new Float64Array(S).fill(Infinity);
  let first = (rand() * S) | 0; C.set(sample.subarray(first * 3, first * 3 + 3), 0);
  for (let c = 1; c < K; c++) { // k-means++ seeding
    let sum = 0;
    for (let i = 0; i < S; i++) {
      const a = sample[i * 3] - C[(c - 1) * 3], b = sample[i * 3 + 1] - C[(c - 1) * 3 + 1], e = sample[i * 3 + 2] - C[(c - 1) * 3 + 2];
      const dd = a * a + b * b + e * e; if (dd < dist[i]) dist[i] = dd; sum += dist[i];
    }
    let t = rand() * sum, pick = 0;
    for (; pick < S - 1; pick++) { t -= dist[pick]; if (t <= 0) break; }
    C.set(sample.subarray(pick * 3, pick * 3 + 3), c * 3);
  }
  const assign = new Uint8Array(S);
  for (let it = 0; it < 20; it++) {
    const sum = new Float64Array(K * 3), cnt = new Float64Array(K);
    for (let i = 0; i < S; i++) {
      let best = 0, bd = Infinity;
      for (let c = 0; c < K; c++) {
        const a = sample[i * 3] - C[c * 3], b = sample[i * 3 + 1] - C[c * 3 + 1], e = sample[i * 3 + 2] - C[c * 3 + 2];
        const dd = a * a + b * b + e * e; if (dd < bd) { bd = dd; best = c; }
      }
      assign[i] = best; cnt[best]++; sum[best * 3] += sample[i * 3]; sum[best * 3 + 1] += sample[i * 3 + 1]; sum[best * 3 + 2] += sample[i * 3 + 2];
    }
    for (let c = 0; c < K; c++) if (cnt[c]) { C[c * 3] = sum[c * 3] / cnt[c]; C[c * 3 + 1] = sum[c * 3 + 1] / cnt[c]; C[c * 3 + 2] = sum[c * 3 + 2] / cnt[c]; }
  }
  return C;
}

// 4-connected shapes of equal color; pixels with cmap < 0 (walls) get id 0.
function components(cmap, w, h) {
  const N = w * h, ids = new Int32Array(N), stack = new Int32Array(N), col = [0];
  let n = 0;
  for (let p0 = 0; p0 < N; p0++) {
    if (ids[p0] || cmap[p0] < 0) continue;
    const c = cmap[p0]; n++; col.push(c);
    let top = 0; stack[top++] = p0; ids[p0] = n;
    while (top) {
      const p = stack[--top], x = p % w;
      if (x > 0 && !ids[p - 1] && cmap[p - 1] === c) { ids[p - 1] = n; stack[top++] = p - 1; }
      if (x < w - 1 && !ids[p + 1] && cmap[p + 1] === c) { ids[p + 1] = n; stack[top++] = p + 1; }
      if (p >= w && !ids[p - w] && cmap[p - w] === c) { ids[p - w] = n; stack[top++] = p - w; }
      if (p < N - w && !ids[p + w] && cmap[p + w] === c) { ids[p + w] = n; stack[top++] = p + w; }
    }
  }
  return { ids, col: Int32Array.from(col), n };
}

function stats(ids, n, w, h) {
  const N = w * h, area = new Int32Array(n + 1), edge = new Uint8Array(N);
  for (let p = 0; p < N; p++) {
    const id = ids[p], x = p % w, y = (p / w) | 0; area[id]++;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || ids[p - 1] !== id || ids[p + 1] !== id || ids[p - w] !== id || ids[p + w] !== id) edge[p] = 1;
  }
  const d = edt(edge, w, h), maxd = new Float32Array(n + 1), pos = new Int32Array(n + 1);
  for (let p = 0; p < N; p++) { const id = ids[p]; if (d[p] > maxd[id]) { maxd[id] = d[p]; pos[id] = p; } }
  for (let i = 0; i <= n; i++) maxd[i] = Math.sqrt(maxd[i]);
  return { area, maxd, pos };
}

export function convert(rgba, w, h, progress = () => {}, opts = {}) {
  K = opts.k || 36; MIN_R = opts.minR || 3;
  const N = w * h, rand = rng(20261225);
  const lab = new Float32Array(N * 3);
  for (let p = 0; p < N; p++) lab.set(toLab(rgba[p * 4], rgba[p * 4 + 1], rgba[p * 4 + 2]), p * 3);
  progress(0.1);
  const C = kmeans(lab, N, rand);
  progress(0.3);
  // merge clusters that look the same
  const remap = new Int32Array(K).map((_, i) => i);
  for (let i = 0; i < K; i++) for (let j = 0; j < i; j++) {
    if (remap[j] !== j) continue;
    const a = C[i * 3] - C[j * 3], b = C[i * 3 + 1] - C[j * 3 + 1], e = C[i * 3 + 2] - C[j * 3 + 2];
    if (a * a + b * b + e * e < 25) { remap[i] = j; break; }
  }
  let cmap = new Int16Array(N);
  for (let p = 0; p < N; p++) {
    let best = 0, bd = Infinity;
    for (let c = 0; c < K; c++) {
      const a = lab[p * 3] - C[c * 3], b = lab[p * 3 + 1] - C[c * 3 + 1], e = lab[p * 3 + 2] - C[c * 3 + 2];
      const dd = a * a + b * b + e * e; if (dd < bd) { bd = dd; best = c; }
    }
    cmap[p] = remap[best];
  }
  progress(0.5);
  // 3x3 majority filter to clear specks along anti-aliased edges
  {
    const out = new Int16Array(cmap), cnt = new Uint8Array(K);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const p = y * w + x; let best = cmap[p], bc = 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cnt[cmap[p + dy * w + dx]]++;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const c = cmap[p + dy * w + dx]; if (cnt[c] > bc || (cnt[c] === bc && c === cmap[p])) { bc = cnt[c]; best = c; } }
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) cnt[cmap[p + dy * w + dx]] = 0;
      out[p] = best;
    }
    cmap = out;
  }
  // the artist's outlines: thin strokes of the darkest colors
  const dark = new Uint8Array(N), notDark = new Uint8Array(N);
  for (let p = 0; p < N; p++) { if (C[cmap[p] * 3] < 23.5) dark[p] = 1; else notDark[p] = 1; }
  const dIn = edt(notDark, w, h), core = new Uint8Array(N);
  for (let p = 0; p < N; p++) if (dark[p] && dIn[p] > 12) core[p] = 1;
  const dCore = edt(core, w, h);
  const wall = new Uint8Array(N);
  for (let p = 0; p < N; p++) if (dark[p] && dCore[p] > 12) { wall[p] = 1; cmap[p] = -1; }
  progress(0.6);
  let comp;
  for (let pass = 0; pass < 8; pass++) {
    comp = components(cmap, w, h);
    const { area, maxd } = stats(comp.ids, comp.n, w, h);
    let changed = false;
    for (let p = 0; p < N; p++) {
      const id = comp.ids[p];
      if (id && (area[id] < MIN_AREA || maxd[id] < MIN_R)) { cmap[p] = -1; wall[p] = 1; changed = true; }
    }
    if (!changed) break;
  }
  comp = components(cmap, w, h);
  progress(0.8);
  // share the walls out to the nearest shapes (breadth-first from every shape's edge)
  const ids = comp.ids, queue = new Int32Array(N);
  let qh = 0, qt = 0;
  for (let p = 0; p < N; p++) if (ids[p]) {
    const x = p % w;
    if ((x > 0 && !ids[p - 1]) || (x < w - 1 && !ids[p + 1]) || (p >= w && !ids[p - w]) || (p < N - w && !ids[p + w])) queue[qt++] = p;
  }
  while (qh < qt) {
    const p = queue[qh++], id = ids[p], x = p % w;
    if (x > 0 && !ids[p - 1]) { ids[p - 1] = id; queue[qt++] = p - 1; }
    if (x < w - 1 && !ids[p + 1]) { ids[p + 1] = id; queue[qt++] = p + 1; }
    if (p >= w && !ids[p - w]) { ids[p - w] = id; queue[qt++] = p - w; }
    if (p < N - w && !ids[p + w]) { ids[p + w] = id; queue[qt++] = p + w; }
  }
  const n = comp.n, col = comp.col;
  const { pos, maxd } = stats(ids, n, w, h);
  // palette: average original color of each used cluster
  const sum = new Float64Array(K * 4);
  for (let p = 0; p < N; p++) {
    const c = col[ids[p]];
    sum[c * 4] += rgba[p * 4]; sum[c * 4 + 1] += rgba[p * 4 + 1]; sum[c * 4 + 2] += rgba[p * 4 + 2]; sum[c * 4 + 3]++;
  }
  let used = [];
  for (let c = 0; c < K; c++) if (sum[c * 4 + 3]) {
    const rgb = [sum[c * 4] / sum[c * 4 + 3], sum[c * 4 + 1] / sum[c * 4 + 3], sum[c * 4 + 2] / sum[c * 4 + 3]];
    used.push({ c, rgb, lab: toLab(...rgb), count: sum[c * 4 + 3], to: c });
  }
  // colors too close to tell apart on a phone share one number (near-blacks especially)
  used.sort((a, b) => b.count - a.count);
  const keep = [];
  for (const u of used) {
    const twin = keep.find((k) => {
      const dl = u.lab[0] - k.lab[0], da = u.lab[1] - k.lab[1], db = u.lab[2] - k.lab[2], de = Math.sqrt(dl * dl + da * da + db * db);
      return de < ((u.lab[0] < 22 && k.lab[0] < 22) ? 12 : 6);
    });
    if (twin) u.to = twin.c; else keep.push(u);
  }
  keep.sort((a, b) => a.lab[0] - b.lab[0]);
  const num = new Map(keep.map((k, i) => [k.c, i]));
  const colorOf = new Map(used.map((u) => [u.c, num.get(u.to)]));
  const hex = (v) => Math.round(v).toString(16).padStart(2, '0');
  const palette = keep.map((k) => `#${hex(k.rgb[0])}${hex(k.rgb[1])}${hex(k.rgb[2])}`);
  const regions = [];
  for (let i = 1; i <= n; i++) regions.push([colorOf.get(col[i]), pos[i] % w, (pos[i] / w) | 0, Math.round(maxd[i] * 10) / 10]);
  const out = new Uint16Array(N);
  for (let p = 0; p < N; p++) out[p] = ids[p];
  progress(1);
  return { w, h, ids: out, palette, regions };
}
