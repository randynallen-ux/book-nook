// The Christmas opening. A chest sealed by the Kingdom of Ilya (a nod to Powerless),
// two small trials (Sight, then Wits), then Dad's letter and the book-money purse.
// Everything is drawn in code: no images, nothing to download.

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not supported */ } };
const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export const DEFAULT_WORD = 'ORDINARY';
export const DEFAULT_RIDDLE = 'The kingdom hunts me for what I lack:\nno power in my blood, no gift at my back.\nYet I read a crowd and I win the fight.\nWhat does Ilya call me?';

/* ------------------------------ artwork ------------------------------ */

function chestSVG() {
  const rays = Array.from({ length: 14 }, (_, i) => {
    const a = (i / 14) * Math.PI * 2, w = 0.07;
    const p = (t, r) => `${(110 + Math.cos(t) * r).toFixed(1)},${(88 + Math.sin(t) * r).toFixed(1)}`;
    return `<polygon points="110,88 ${p(a - w, 150)} ${p(a + w, 150)}"/>`;
  }).join('');
  return `<svg class="chest" viewBox="0 0 220 190" aria-hidden="true">
  <defs>
    <linearGradient id="ch-wood" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#74402d"/><stop offset="1" stop-color="#3a1d15"/></linearGradient>
    <linearGradient id="ch-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e2a8"/><stop offset=".5" stop-color="#c99a4b"/><stop offset="1" stop-color="#8a6326"/></linearGradient>
    <radialGradient id="ch-wax" cx=".4" cy=".35" r=".7"><stop offset="0" stop-color="#c2496a"/><stop offset="1" stop-color="#5e1328"/></radialGradient>
    <radialGradient id="ch-glow" cx="110" cy="88" r="150" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#fff3c8" stop-opacity=".9"/><stop offset=".35" stop-color="#f3c96b" stop-opacity=".35"/><stop offset="1" stop-color="#f3c96b" stop-opacity="0"/></radialGradient>
    <radialGradient id="ch-mouth" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#fffbe8"/><stop offset=".6" stop-color="#ffd77a" stop-opacity=".8"/><stop offset="1" stop-color="#ffd77a" stop-opacity="0"/></radialGradient>
    <clipPath id="ch-lidclip"><path d="M35 92V74Q35 46 110 44Q185 46 185 74V92Z"/></clipPath>
  </defs>
  <g class="chest-rays" fill="url(#ch-glow)">${rays}<circle cx="110" cy="88" r="70"/></g>
  <ellipse cx="110" cy="178" rx="82" ry="7" fill="#000" opacity=".45"/>
  <g class="chest-body">
    <rect x="35" y="92" width="150" height="78" rx="5" fill="url(#ch-wood)" stroke="#24110c" stroke-width="2"/>
    <path d="M37 118h146M37 144h146" stroke="#1d0d09" stroke-opacity=".45" stroke-width="1.5"/>
    <rect x="52" y="92" width="10" height="78" fill="url(#ch-gold)"/><rect x="158" y="92" width="10" height="78" fill="url(#ch-gold)"/>
    <rect x="31" y="164" width="158" height="8" rx="3" fill="url(#ch-gold)"/>
    <circle cx="57" cy="105" r="1.6" fill="#5a3d16"/><circle cx="57" cy="157" r="1.6" fill="#5a3d16"/><circle cx="163" cy="105" r="1.6" fill="#5a3d16"/><circle cx="163" cy="157" r="1.6" fill="#5a3d16"/>
    <rect x="93" y="98" width="34" height="48" rx="5" fill="url(#ch-gold)" stroke="#6e4c1c"/>
    <circle cx="110" cy="119" r="4.2" fill="#1a0e0a"/><path d="M107.6 121.5h4.8l1.4 10h-7.6z" fill="#1a0e0a"/>
    <g class="seal">
      <path class="seal-l" d="M110 104.5A15.5 15.5 0 0 0 110 135.5L107 128.5L112.5 121.5L106.5 113Z" fill="url(#ch-wax)"/>
      <path class="seal-r" d="M110 104.5A15.5 15.5 0 0 1 110 135.5L107 128.5L112.5 121.5L106.5 113Z" fill="url(#ch-wax)"/>
      <g class="seal-mark">
        <circle cx="110" cy="120" r="12.2" fill="none" stroke="#e7b9a0" stroke-opacity=".35" stroke-width=".8"/>
        <path d="M112.6 112.6a6.4 6.4 0 1 0 6 9.1 5.1 5.1 0 1 1-6-9.1z" fill="#f1cf86"/>
        <path d="M104 116q0 1.8 1.8 1.8-1.8 0-1.8 1.8 0-1.8-1.8-1.8 1.8 0 1.8-1.8z" fill="#f1cf86"/>
      </g>
    </g>
  </g>
  <ellipse class="chest-mouth" cx="110" cy="91" rx="74" ry="12" fill="url(#ch-mouth)"/>
  <g class="chest-lid">
    <path d="M35 92V74Q35 46 110 44Q185 46 185 74V92Z" fill="url(#ch-wood)" stroke="#24110c" stroke-width="2"/>
    <g clip-path="url(#ch-lidclip)"><rect x="52" y="40" width="10" height="52" fill="url(#ch-gold)"/><rect x="158" y="40" width="10" height="52" fill="url(#ch-gold)"/>
      <path d="M35 64Q110 52 185 64" fill="none" stroke="#1d0d09" stroke-opacity=".4" stroke-width="1.5"/></g>
    <rect x="31" y="86" width="158" height="8" rx="2" fill="url(#ch-gold)"/>
    <path class="gem gem1" d="M85 61l6 7-6 7-6-7z" stroke="url(#ch-gold)" stroke-width="1.6"/>
    <path class="gem gem2" d="M135 61l6 7-6 7-6-7z" stroke="url(#ch-gold)" stroke-width="1.6"/>
    <path d="M110 55q0 5 5 5-5 0-5 5 0-5-5-5 5 0 5-5z" fill="url(#ch-gold)"/>
  </g>
</svg>`;
}

// The stranger for the Trial of Sight. Every round draws a new combination.
const CLOAKS = { crimson: ['#8e1f2f', '#5a1320'], emerald: ['#1f6b4a', '#123f2c'], sapphire: ['#2a58a0', '#183564'], violet: ['#64318a', '#3d1d56'] };
const Q = {
  cloak: { q: "What color was the stranger's cloak?", opts: { crimson: 'Crimson', emerald: 'Emerald green', sapphire: 'Sapphire blue', violet: 'Violet' } },
  item: { q: "What was in the stranger's hand?", opts: { dagger: 'A dagger', rose: 'A red rose', letter: 'A sealed letter', key: 'A golden key' } },
  clasp: { q: 'What shape was the gold clasp on the cloak?', opts: { sun: 'A sun', moon: 'A crescent moon', star: 'A star', heart: 'A heart' } },
  coins: { q: 'How many coins were on top of the barrel?', opts: { 2: 'Two', 3: 'Three', 4: 'Four', 5: 'Five' } },
  bird: { q: 'Who was watching from the windowsill?', opts: { crow: 'A crow', owl: 'An owl', dove: 'A white dove' } },
};
const newStranger = () => Object.fromEntries(Object.entries(Q).map(([k, v]) => [k, pick(Object.keys(v.opts))]));

function strangerSVG(t) {
  const [cloak, fold] = CLOAKS[t.cloak];
  const gold = '#e8bf62';
  const bricks = [];
  for (let y = 22, row = 0; y < 300; y += 22, row++) {
    bricks.push(`<path d="M0 ${y}H300"/>`);
    for (let x = row % 2 ? 20 : 45; x < 300; x += 50) bricks.push(`<path d="M${x} ${y - 22}V${y}"/>`);
  }
  const items = {
    dagger: `<path d="M67 217 70 180 73 217z" fill="#e3e8ef" stroke="#8b95a5" stroke-width=".8"/><path d="M70 184v31" stroke="#a9b2c0" stroke-width=".7"/><rect x="60" y="215.5" width="20" height="4" rx="1.5" fill="${gold}"/><circle cx="70" cy="236" r="3" fill="${gold}"/>`,
    rose: `<path d="M70 222q-3-15 0-28" stroke="#2f6b3a" stroke-width="2.6" fill="none"/><path d="M69 207q-9-5-11 2 7 3 11-2z" fill="#3c8a4a"/><circle cx="70" cy="189" r="8.5" fill="#c3263c"/><path d="M66 189q4-6 8 0-4 4-6 0" stroke="#7d1426" stroke-width="1.4" fill="none"/>`,
    letter: `<g transform="rotate(-12 70 210)"><rect x="55" y="199" width="30" height="20" fill="#efe3c6" stroke="#9a8763"/><path d="M55 199l15 11 15-11" fill="none" stroke="#9a8763"/><circle cx="70" cy="210" r="3.8" fill="#a4282a"/></g>`,
    key: `<circle cx="70" cy="192" r="6.5" fill="none" stroke="${gold}" stroke-width="3"/><path d="M70 199v23M70 211h6M70 216h5" stroke="${gold}" stroke-width="3"/>`,
  };
  const clasps = {
    sun: `<circle cx="140" cy="177" r="4.6" fill="${gold}"/><g stroke="${gold}" stroke-width="1.6">${[0, 45, 90, 135, 180, 225, 270, 315].map((d) => { const a = d * Math.PI / 180; return `<path d="M${140 + Math.cos(a) * 6.5} ${177 + Math.sin(a) * 6.5}L${140 + Math.cos(a) * 9.5} ${177 + Math.sin(a) * 9.5}"/>`; }).join('')}</g>`,
    moon: `<path d="M142 168.5a8.5 8.5 0 1 0 7 12.3 7 7 0 1 1-7-12.3z" fill="${gold}"/>`,
    star: `<path d="m140 168 2.6 5.5 6 .8-4.4 4.1 1.1 6-5.3-2.9-5.3 2.9 1.1-6-4.4-4.1 6-.8z" fill="${gold}"/>`,
    heart: `<path d="M140 185s-7.5-4.6-7.5-9.3c0-2.6 1.9-4.3 4-4.3 1.6 0 2.7.9 3.5 2.2.8-1.3 1.9-2.2 3.5-2.2 2.1 0 4 1.7 4 4.3 0 4.7-7.5 9.3-7.5 9.3z" fill="${gold}"/>`,
  };
  const birds = {
    crow: `<path d="M52 119l-12 6 13-1z" fill="#0d0b10"/><ellipse cx="64" cy="118" rx="13" ry="8" fill="#0d0b10"/><circle cx="75" cy="110" r="6.5" fill="#0d0b10"/><path d="M80 108.5l8 2.5-8 2.5z" fill="#3a3340"/><circle cx="76.5" cy="109" r="1.2" fill="#e8d48a"/><path d="M60 126v3M67 126v3" stroke="#0d0b10" stroke-width="1.6"/>`,
    owl: `<ellipse cx="64" cy="114" rx="12" ry="14.5" fill="#7a5a3c"/><ellipse cx="64" cy="119" rx="7.5" ry="8.5" fill="#b89470"/><path d="M53 104l2-8 5 6zM75 104l-2-8-5 6z" fill="#7a5a3c"/><circle cx="59.5" cy="108" r="4.4" fill="#f4d35e"/><circle cx="68.5" cy="108" r="4.4" fill="#f4d35e"/><circle cx="59.5" cy="108" r="1.9" fill="#1a1010"/><circle cx="68.5" cy="108" r="1.9" fill="#1a1010"/><path d="M62.6 112l1.4 3 1.4-3z" fill="#d8a43c"/>`,
    dove: `<path d="M51 119l-10 3 11 2z" fill="#d9d8e0"/><ellipse cx="62" cy="119" rx="12.5" ry="7.5" fill="#f1f0f5"/><path d="M55 117q7-6 14 1-7 3-14-1z" fill="#cfcdd9"/><circle cx="73" cy="112" r="5.4" fill="#f6f5fa"/><path d="M77.6 111.3l4.4 1.4-4.4 1.2z" fill="#d48f7d"/><circle cx="74.5" cy="111" r="1.1" fill="#1a1010"/>`,
  };
  const n = +t.coins;
  const coins = Array.from({ length: n }, (_, i) => {
    const x = 252 - ((n - 1) * 13) / 2 + i * 13;
    return `<circle cx="${x}" cy="229" r="6" fill="#f2c76a" stroke="#7d5a20" stroke-width="1.1"/><circle cx="${x}" cy="229" r="3.4" fill="none" stroke="#b48a3a" stroke-width=".9"/>`;
  }).join('');
  return `<svg class="stranger" viewBox="0 0 300 330" role="img" aria-label="A hooded stranger in a moonlit market at night">
  <defs><radialGradient id="st-lamp"><stop offset="0" stop-color="#ffd98a" stop-opacity=".5"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient></defs>
  <rect width="300" height="330" fill="#1c1526"/>
  <g stroke="#2b2238" stroke-width="1.3">${bricks.join('')}</g>
  <path d="M22 128V72a43 43 0 0 1 86 0v56z" fill="#f3c46a" opacity=".24"/>
  <path d="M22 128V72a43 43 0 0 1 86 0v56z" fill="none" stroke="#5b4636" stroke-width="4"/>
  <path d="M65 29v99M22 84h86" stroke="#5b4636" stroke-width="3"/>
  <rect x="14" y="127" width="102" height="8" rx="1" fill="#4d3c30"/>
  ${birds[t.bird]}
  <circle cx="262" cy="70" r="52" fill="url(#st-lamp)"/>
  <path d="M300 40h-38v12" stroke="#3a2a20" stroke-width="2.5" fill="none"/>
  <rect x="252" y="52" width="20" height="27" rx="3" fill="#f6c66b" stroke="#3a2a20" stroke-width="2.5"/>
  <path d="M262 52v27M252 65.5h20" stroke="#3a2a20" stroke-width="1.2"/>
  <rect y="302" width="300" height="28" fill="#120d18"/>
  <g fill="#1c1624">${[20, 70, 120, 170, 220, 270].map((x, i) => `<ellipse cx="${x + (i % 2) * 10}" cy="316" rx="18" ry="5"/>`).join('')}</g>
  <path d="M218 240q-8 32 0 64h68q8-32 0-64z" fill="#6a4128" stroke="#2d1e15" stroke-width="2"/>
  <path d="M215 254h74M215 290h74" stroke="#2d1e15" stroke-width="3"/>
  <ellipse cx="252" cy="240" rx="34" ry="7" fill="#8a5a37" stroke="#2d1e15" stroke-width="2"/>
  ${coins}
  <ellipse cx="140" cy="304" rx="62" ry="6" fill="#000" opacity=".5"/>
  <path d="M112 166q-12 72-24 136h104q-12-64-24-136z" fill="${cloak}"/>
  <path d="M128 188q-6 60-12 112M152 188q6 60 12 112" stroke="${fold}" stroke-width="3.5" fill="none"/>
  <path d="M110 186q-24 14-40 36l8 8q16-20 38-30z" fill="${cloak}" stroke="${fold}" stroke-width="1.5"/>
  ${items[t.item]}
  <circle cx="71" cy="226" r="7" fill="#d6a07f"/>
  <path d="M140 106c-26 0-36 26-34 66q34 12 68 0c2-40-8-66-34-66z" fill="${cloak}"/>
  <ellipse cx="140" cy="148" rx="19.5" ry="25" fill="#0c0812"/>
  <ellipse cx="140" cy="164" rx="9" ry="5.5" fill="#c99272" opacity=".45"/>
  <path d="M120 133q20-18 40 0" stroke="${fold}" stroke-width="3.5" fill="none"/>
  ${clasps[t.clasp]}
</svg>`;
}

function purseSVG() {
  const coin = (x, y, r = 9) => `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r * 0.42}" fill="#f2c76a" stroke="#8a6326" stroke-width="1.2"/>`;
  return `<svg class="purse-art" viewBox="0 0 200 150" aria-hidden="true">
  <defs><radialGradient id="pu-vel" cx=".4" cy=".35" r=".8"><stop offset="0" stop-color="#9b3352"/><stop offset="1" stop-color="#4a0f24"/></radialGradient>
  <radialGradient id="pu-glow"><stop offset="0" stop-color="#ffd77a" stop-opacity=".55"/><stop offset="1" stop-color="#ffd77a" stop-opacity="0"/></radialGradient></defs>
  <circle cx="100" cy="80" r="80" fill="url(#pu-glow)"/>
  <ellipse cx="100" cy="138" rx="70" ry="6" fill="#000" opacity=".4"/>
  <path d="M78 46q-6-14 6-16 8 6 16 6t16-6q12 2 6 16 34 18 30 58-4 32-52 32T48 104q-4-40 30-58z" fill="url(#pu-vel)" stroke="#2e0815" stroke-width="2"/>
  <path d="M76 48q24 9 48 0" stroke="#e8bf62" stroke-width="3" fill="none"/>
  <path d="M124 48q12 10 6 22M126 49q16 2 14 16" stroke="#e8bf62" stroke-width="2" fill="none"/>
  <circle cx="130" cy="71" r="3" fill="#e8bf62"/><circle cx="140" cy="66" r="3" fill="#e8bf62"/>
  <path d="M100 76q0 9 9 9-9 0-9 9 0-9-9-9 9 0 9-9z" fill="#e8bf62" opacity=".85"/>
  ${coin(150, 132)}${coin(162, 126, 8)}${coin(42, 133)}${coin(55, 136, 8)}${coin(156, 120, 7.5)}${coin(36, 125, 7)}
</svg>`;
}

/* ------------------------------ the sky ------------------------------ */

function startSky(canvas) {
  const ctx = canvas.getContext('2d');
  let w, h, stars, embers, raf;
  const size = () => {
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    w = canvas.clientWidth; h = canvas.clientHeight;
    canvas.width = w * dpr; canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    stars = Array.from({ length: Math.round((w * h) / 2600) }, () => ({ x: Math.random() * w, y: Math.random() * h, r: Math.random() * 1.2 + 0.3, p: Math.random() * 6.28, s: 0.6 + Math.random() * 1.6 }));
    embers = Array.from({ length: 22 }, () => ({ x: Math.random() * w, y: Math.random() * h, v: 0.15 + Math.random() * 0.35, d: Math.random() * 6.28, r: Math.random() * 1.6 + 0.6 }));
  };
  size();
  const still = reduced();
  const draw = (t) => {
    ctx.clearRect(0, 0, w, h);
    for (const s of stars) {
      ctx.globalAlpha = still ? 0.6 : 0.35 + 0.5 * (0.5 + 0.5 * Math.sin(s.p + (t / 1000) * s.s));
      ctx.fillStyle = '#f5e6c0';
      ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, 6.29); ctx.fill();
    }
    if (!still) {
      for (const e of embers) {
        e.y -= e.v; e.x += Math.sin(e.d + t / 1400) * 0.25;
        if (e.y < -5) { e.y = h + 5; e.x = Math.random() * w; }
        ctx.globalAlpha = 0.55; ctx.fillStyle = '#f2c76a';
        ctx.beginPath(); ctx.arc(e.x, e.y, e.r, 0, 6.29); ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    }
    ctx.globalAlpha = 1;
  };
  raf = requestAnimationFrame(draw);
  addEventListener('resize', size);
  return () => { cancelAnimationFrame(raf); removeEventListener('resize', size); };
}

function coinBurst(from, count = 38) {
  if (reduced()) return;
  const r = from.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height * 0.45;
  for (let i = 0; i < count; i++) {
    const c = document.createElement('span');
    c.className = 'coin-p';
    const s = 10 + Math.random() * 12;
    Object.assign(c.style, { left: `${cx - s / 2}px`, top: `${cy - s / 2}px`, width: `${s}px`, height: `${s}px` });
    document.body.appendChild(c);
    const dx = (Math.random() - 0.5) * Math.min(innerWidth, 520) * 1.1;
    const up = 120 + Math.random() * 220;
    const fall = innerHeight - cy + 60;
    const turns = 1 + Math.random() * 3;
    c.animate([
      { transform: 'translate(0,0) scale(.3) rotateY(0deg)', opacity: 1 },
      { transform: `translate(${dx * 0.55}px, ${-up}px) scale(1) rotateY(${turns * 180}deg)`, opacity: 1, offset: 0.35 },
      { transform: `translate(${dx}px, ${fall}px) scale(.9) rotateY(${turns * 540}deg)`, opacity: 0.2 },
    ], { duration: 1600 + Math.random() * 1200, delay: Math.random() * 350, easing: 'cubic-bezier(.2,.6,.4,1)', fill: 'forwards' })
      .finished.then(() => c.remove(), () => c.remove());
  }
}

/* ------------------------------ the scenes ------------------------------ */

export function playIntro({ name = 'there', from = 'Dad', note = '', word, riddle, purse = null, holidays = false, preview = false, onDone = () => {} }) {
  const answer = String(word || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
  const WORD = answer.length >= 3 ? answer : DEFAULT_WORD;
  const RIDDLE = (riddle && riddle.trim()) || (WORD === DEFAULT_WORD ? DEFAULT_RIDDLE
    : `${from} chose this word just for you. Think of something only the two of you would know.`);

  const root = document.createElement('div');
  root.className = 'intro';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', `A gift for ${name}`);
  root.innerHTML = `<canvas class="intro-sky" aria-hidden="true"></canvas>
    ${preview ? `<div class="intro-preview"><span>Preview</span><button type="button" data-i="skip">Next scene ›</button><button type="button" data-i="close">Close</button></div>` : ''}
    <div class="intro-inner"><div class="intro-chest">${chestSVG()}</div><div class="intro-stage"></div></div>`;
  document.body.appendChild(root);
  document.documentElement.classList.add('intro-open');
  const stopSky = startSky(root.querySelector('.intro-sky'));
  const stage = root.querySelector('.intro-stage');
  const chest = root.querySelector('.chest');
  const chestBox = root.querySelector('.intro-chest');
  const gem = (n, on = true) => chest.querySelector(`.gem${n}`).classList.toggle('lit', on);
  const chestMode = (m) => { root.dataset.chest = m; };

  let run = 0;
  const alive = (id) => id === run && root.isConnected;

  async function show(html) {
    stage.classList.add('out');
    await wait(reduced() ? 0 : 280);
    stage.innerHTML = html;
    root.scrollTop = 0;
    stage.classList.remove('out');
    stage.querySelector('h2')?.focus({ preventScroll: true });
  }
  const tap = (sel) => new Promise((res) => stage.querySelector(sel).addEventListener('click', res, { once: true }));
  const heading = (eyebrow, title) => `${eyebrow ? `<p class="intro-eyebrow">${eyebrow}</p>` : ''}<h2 tabindex="-1">${title}</h2><div class="intro-rule" aria-hidden="true"></div>`;

  /* 1. The decree */
  async function decree(id) {
    chestMode('big'); gem(1, false); gem(2, false); chest.classList.remove('open', 'cracked');
    await show(`${holidays ? `<p class="intro-merry">Merry Christmas, ${esc(name)}</p>` : ''}
      ${heading('By royal decree · The Kingdom of Ilya', `Sealed for ${esc(name)}`)}
      <p>This chest carries the King's own seal. The Elites swear only the gifted can open it.</p>
      <p>Prove them wrong the way an Ordinary always has: with sharp eyes and a sharper mind.</p>
      <button class="intro-btn" data-go>Begin the Trials</button>`);
    await tap('[data-go]');
    if (!alive(id)) return false;
    return true;
  }

  /* 2. The Trial of Sight */
  async function sight(id) {
    chestMode('small'); gem(1, false);
    await show(`${heading('The first trial', 'Sight')}
      <p>Paedyn fooled a whole kingdom into believing she was a Psychic, just by noticing what everyone else missed.</p>
      <p>Your turn. A stranger is waiting in the market. You'll only get a few seconds to study them.</p>
      <button class="intro-btn" data-go>I'm ready</button>`);
    await tap('[data-go]');
    for (let round = 1; alive(id); round++) {
      const t = newStranger();
      chestMode('hide');
      const secs = round === 1 ? 9 : 11;
      await show(`<h2 tabindex="-1" class="intro-small-h">Study the stranger</h2>
        <div class="intro-scene">${strangerSVG(t)}<div class="intro-timer" style="animation-duration:${secs}s"></div></div>
        <button class="intro-btn ghost" data-go>I've seen enough</button>`);
      await Promise.race([tap('[data-go]'), wait(secs * 1000)]);
      if (!alive(id)) return false;
      chestMode('small');
      const asks = shuffle(Object.keys(Q)).slice(0, 3);
      let right = 0;
      for (let i = 0; i < asks.length; i++) {
        const k = asks[i];
        const opts = shuffle(Object.keys(Q[k].opts));
        await show(`<p class="intro-eyebrow">What did you see? · ${i + 1} of 3</p>
          <h2 tabindex="-1" class="intro-small-h">${Q[k].q}</h2>
          <div class="intro-choices">${opts.map((o) => `<button type="button" class="intro-choice" data-v="${o}">${Q[k].opts[o]}</button>`).join('')}</div>`);
        const chosen = await new Promise((res) => stage.querySelector('.intro-choices').addEventListener('click', (e) => {
          const b = e.target.closest('.intro-choice'); if (b) res(b);
        }));
        if (!alive(id)) return false;
        const ok = chosen.dataset.v === String(t[k]);
        if (ok) right++;
        stage.querySelectorAll('.intro-choice').forEach((b) => {
          b.disabled = true;
          if (b.dataset.v === String(t[k])) b.classList.add('right');
          else if (b === chosen) b.classList.add('wrong');
        });
        chosen.insertAdjacentHTML('beforeend', `<span class="sr-only">${ok ? ' Correct' : ' Not quite'}</span>`);
        buzz(ok ? 20 : [40, 60, 40]);
        await wait(1100);
        if (!alive(id)) return false;
      }
      if (right >= 2) {
        gem(1);
        buzz([30, 50, 90]);
        await show(`${heading(`${right} of 3`, 'The crowd believes every word')}
          <p>Not a power in sight, and they still think you read minds. The first seal is broken.</p>
          <button class="intro-btn" data-go>On to the second trial</button>`);
        await tap('[data-go]');
        return alive(id);
      }
      await show(`${heading(`${right} of 3`, "The Enforcer's eyes narrow…")}
        <p>Even Paedyn had off days. Another stranger is coming. Look closer this time.</p>
        <button class="intro-btn" data-go>Try again</button>`);
      await tap('[data-go]');
    }
    return false;
  }

  /* 3. The Trial of Wits: a rune lock */
  async function wits(id) {
    chestMode('small'); gem(1);
    const L = WORD.length;
    const rings = WORD.split('').map((ch) => {
      const pool = shuffle('ABCDEFGHIJKLMNOPRSTUVWY'.split('').filter((x) => x !== ch)).slice(0, 5);
      const letters = shuffle([ch, ...pool]);
      let at = Math.floor(Math.random() * letters.length);
      if (letters[at] === ch) at = (at + 1) % letters.length;
      return { ch, letters, at, locked: false };
    });
    const ringHTML = (r, i) => {
      const n = r.letters.length, prev = r.letters[(r.at + n - 1) % n], next = r.letters[(r.at + 1) % n];
      return `<div class="ring${r.locked ? ' locked' : ''}" data-r="${i}">
        <button type="button" class="ring-btn" data-step="-1" aria-label="Ring ${i + 1}: previous rune" ${r.locked ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 15l6-6 6 6" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
        <div class="ring-win" aria-live="off"><span class="ring-ghost">${prev}</span><span class="ring-cur">${r.letters[r.at]}</span><span class="ring-ghost">${next}</span></div>
        <button type="button" class="ring-btn" data-step="1" aria-label="Ring ${i + 1}: next rune" ${r.locked ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" stroke="currentColor" stroke-width="2"/></svg></button>
      </div>`;
    };
    await show(`${heading('The second trial', 'Wits')}
      <blockquote class="intro-riddle">${esc(RIDDLE)}</blockquote>
      <p class="intro-hint">Turn the rings to spell the answer.</p>
      <div class="rings" style="--n:${L}">${rings.map(ringHTML).join('')}</div>
      <p class="intro-msg" aria-live="polite"></p>
      <button class="intro-btn" data-go>Turn the key</button>
      <p class="sr-only" aria-live="polite" data-read></p>`);
    const box = stage.querySelector('.rings');
    const msg = stage.querySelector('.intro-msg');
    const read = stage.querySelector('[data-read]');
    const current = () => rings.map((r) => r.letters[r.at]).join('');
    const paint = (i) => { box.children[i].outerHTML = ringHTML(rings[i], i); };
    const step = (i, d) => {
      const r = rings[i]; if (r.locked) return;
      r.at = (r.at + d + r.letters.length) % r.letters.length;
      paint(i);
      read.textContent = `Ring ${i + 1}: ${r.letters[r.at]}`;
      buzz(8);
      if (current() === WORD) solved();
    };
    let done, tries = 0;
    const finished = new Promise((res) => { done = res; });
    let isSolved = false;
    async function solved() {
      if (isSolved) return; isSolved = true;
      box.classList.add('solved');
      msg.textContent = 'The runes blaze to life…';
      stage.querySelector('[data-go]').disabled = true;
      buzz([20, 40, 20, 40, 120]);
      await wait(reduced() ? 300 : 1500);
      gem(2);
      done(true);
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('.ring-btn'); if (!b) return;
      step(+b.closest('.ring').dataset.r, +b.dataset.step);
    });
    // Swipe a ring up or down, like a real cryptex.
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      const win = e.target.closest('.ring-win'); if (!win) return;
      drag = { i: +win.closest('.ring').dataset.r, y: e.clientY };
      win.setPointerCapture?.(e.pointerId);
    });
    box.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const dy = e.clientY - drag.y;
      if (Math.abs(dy) > 26) { step(drag.i, dy < 0 ? 1 : -1); drag.y = e.clientY; }
    });
    const endDrag = () => { drag = null; };
    box.addEventListener('pointerup', endDrag); box.addEventListener('pointercancel', endDrag);

    stage.querySelector('[data-go]').addEventListener('click', () => {
      if (isSolved) return;
      if (current() === WORD) { solved(); return; }
      tries++;
      box.classList.remove('shake'); void box.offsetWidth; box.classList.add('shake');
      buzz([60, 40, 60]);
      if (tries === 1) { msg.textContent = "The lock doesn't budge. Read the riddle again."; return; }
      const free = rings.map((r, i) => (!r.locked ? i : -1)).filter((i) => i >= 0 && rings[i].letters[rings[i].at] !== rings[i].ch);
      const i = free[0] ?? -1;
      if (i >= 0) {
        rings[i].at = rings[i].letters.indexOf(rings[i].ch);
        rings[i].locked = true;
        paint(i);
        msg.textContent = tries === 2 ? 'A rune glows on its own. Someone is helping you…' : 'Another rune burns gold.';
        if (current() === WORD) solved();
      }
    });
    await finished;
    return alive(id);
  }

  /* 4. The unlock */
  async function unlock(id) {
    gem(1); gem(2);
    chestMode('big');
    await show('');
    await wait(reduced() ? 100 : 700);
    if (!alive(id)) return false;
    chest.classList.add('cracked');
    buzz([30, 30, 30]);
    await wait(reduced() ? 100 : 900);
    chest.classList.add('open');
    buzz([60, 40, 160]);
    await wait(reduced() ? 50 : 350);
    coinBurst(chestBox);
    await wait(reduced() ? 100 : 1300);
    if (!alive(id)) return false;
    await show(`${heading('Both seals broken', `Well done, ${esc(name)}`)}
      <p>${note ? 'Inside, on top of a pile of gold, there is a letter with your name on it.' : 'Inside, the chest is full of gold.'}</p>
      <button class="intro-btn" data-go>${note ? 'Read the letter' : 'Look inside'}</button>`);
    await tap('[data-go]');
    return alive(id);
  }

  /* 5. Dad's letter */
  async function letter(id) {
    if (!note) return true;
    chest.classList.add('open', 'cracked');
    chestMode('hide');
    await show(`<h2 tabindex="-1" class="sr-only">A letter from ${esc(from)}</h2>
      <div class="intro-scroll"><div class="intro-scroll-body">
        <p class="intro-scroll-to">To ${esc(name)},</p>
        <p>${esc(note).replace(/\n/g, '<br>')}</p>
        <p class="intro-scroll-sig">— ${esc(from)}</p>
      </div></div>
      <button class="intro-btn" data-go>${purse ? 'There is more in the chest…' : 'Enter Book Nook'}</button>`);
    await tap('[data-go]');
    return alive(id);
  }

  /* 6. The purse */
  async function purseScene(id) {
    if (!purse) return true;
    chest.classList.add('open', 'cracked');
    chestMode('hide');
    const total = purse.total;
    await show(`<p class="intro-eyebrow">Beneath the letter</p>
      ${purseSVG()}
      <h2 tabindex="-1" class="sr-only">${money(total)} gold crowns: $${money(total)} to spend on books</h2>
      <div class="purse-amt" aria-hidden="true"><span data-count>0</span></div>
      <p class="purse-unit" aria-hidden="true">gold crowns</p>
      <div class="intro-rule" aria-hidden="true"></div>
      <p class="purse-real">That's <strong>$${money(total)}</strong> to spend on books, from ${esc(from)}.</p>
      <p>Ask for any book in Book Nook. When ${esc(from)} orders it, it comes out of your purse, and you'll always see how much is left.</p>
      <button class="intro-btn" data-go>Enter Book Nook</button>`);
    const el = stage.querySelector('[data-count]');
    const dur = reduced() ? 0 : 1800, t0 = performance.now();
    await new Promise((res) => {
      const tick = (t) => {
        const k = dur ? Math.min(1, (t - t0) / dur) : 1;
        el.textContent = money(Math.round(total * (1 - Math.pow(1 - k, 3))));
        if (k < 1 && alive(id)) requestAnimationFrame(tick); else { el.textContent = money(total); res(); }
      };
      requestAnimationFrame(tick);
    });
    if (alive(id)) { coinBurst(stage.querySelector('.purse-art'), 18); buzz([20, 30, 20]); }
    await tap('[data-go]');
    return alive(id);
  }

  const scenes = [decree, sight, wits, unlock, letter, purseScene];
  let idx = -1;
  let closed = false;
  function close(completed) {
    if (closed) return; closed = true;
    run++;
    stopSky();
    root.classList.add('leaving');
    document.documentElement.classList.remove('intro-open');
    setTimeout(() => root.remove(), reduced() ? 0 : 600);
    onDone(completed);
  }
  async function goTo(i) {
    idx = i;
    const id = ++run;
    if (i >= scenes.length) { close(true); return; }
    const ok = await scenes[i](id);
    if (ok && id === run) goTo(i + 1);
  }
  root.querySelector('[data-i="skip"]')?.addEventListener('click', () => {
    if (idx === 2) gem(2);
    if (idx === 1) gem(1);
    goTo(idx + 1);
  });
  root.querySelector('[data-i="close"]')?.addEventListener('click', () => close(false));
  goTo(0);
}
