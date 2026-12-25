// The Christmas opening, set in the world of Lauren Roberts' Powerless trilogy (her
// favorite): a chest sealed by the crown of Ilya, three trials echoing the Purging Trials
// (Loot Alley, Plummet Mount, the maze in the Bowl), then Father's letter and the book purse.
// The paintings in art/ were made once with Recraft (see art/README.md); sound is synthesized
// in code and the narrator's lines are recordings in narration/.
import { sfx } from './intro-audio.js';
import { NARR } from './narration.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not supported */ } };
const money = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));

export const DEFAULT_WORD = 'DARLING';
export const DEFAULT_RIDDLE = 'Sent to hunt her down, the prince gave her a name all his own.\nHe said it with a smirk,\nand she pretended to hate it, every time.\nWhat did he call her?';

/* ------------------------------ artwork ------------------------------ */

// A painted chest: the closed and open paintings cross-fade behind a flash of light.
function chestArt() {
  return `<div class="chest" aria-hidden="true">
    <div class="chest-rays"></div>
    <img class="chest-img chest-shut" src="./art/chest.webp" alt="" decoding="async">
    <img class="chest-img chest-wide" src="./art/chest-open.webp" alt="" decoding="async">
    <div class="chest-flash"></div>
    <div class="chest-seals"><span class="gem gem1"></span><span class="gem gem2"></span><span class="gem gem3"></span></div>
  </div>`;
}

// The strangers for the Trial of Sight: six paintings. The facts below were checked by
// eye against each painting (coins counted on a zoomed crop), so every answer is fair.
const STRANGERS = [
  { img: 'stranger1', cloak: 'crimson', item: 'dagger', bird: 'crow', coins: 3 },
  { img: 'stranger2', cloak: 'emerald', item: 'rose', bird: 'owl', coins: 2 },
  { img: 'stranger3', cloak: 'sapphire', item: 'letter', bird: 'dove', coins: 2 },
  { img: 'stranger4', cloak: 'violet', item: 'key', bird: 'owl', coins: 2 },
  { img: 'stranger5', cloak: 'crimson', item: 'key', bird: 'dove', coins: 2 },
  { img: 'stranger6', cloak: 'emerald', item: 'dagger', bird: 'crow', coins: 3 },
];
const Q = {
  cloak: { q: "What color was the stranger's cloak?", opts: { crimson: 'Crimson', emerald: 'Emerald green', sapphire: 'Sapphire blue', violet: 'Violet' } },
  item: { q: "What was in the stranger's hand?", opts: { dagger: 'A dagger', rose: 'A red rose', letter: 'A sealed letter', key: 'A golden key' } },
  bird: { q: 'Who was watching from the windowsill?', opts: { crow: 'A crow', owl: 'An owl', dove: 'A white dove' } },
  coins: { q: 'How many coins were on top of the barrel?', opts: { 1: 'One', 2: 'Two', 3: 'Three', 4: 'Four' } },
};
let strangerDeck = [];
const newStranger = () => { if (!strangerDeck.length) strangerDeck = shuffle(STRANGERS); return strangerDeck.pop(); };
const strangerArt = (t) => `<img class="stranger" src="./art/${t.img}.webp" alt="A hooded stranger in a lantern-lit alley at night" width="700" height="900">`;

const ART = ['chest', 'chest-open', 'mount', 'purse', 'loot', 'maze', ...STRANGERS.map((t) => t.img)];
const loadImg = (name) => new Promise((res) => { const im = new Image(); im.onload = im.onerror = () => res(); im.src = `./art/${name}.webp`; });

function crestMark() {
  return `<svg viewBox="0 0 64 64" width="84" height="84" aria-hidden="true">
  <defs><linearGradient id="ic-foil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e2a8"/><stop offset=".5" stop-color="#c99a4b"/><stop offset="1" stop-color="#8a6326"/></linearGradient></defs>
  <g fill="none" stroke="url(#ic-foil)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
    <path d="M38.5 7.5a13 13 0 1 0 12.8 18.6 10.4 10.4 0 1 1-12.8-18.6z" fill="url(#ic-foil)" stroke="none"/>
    <path d="M7 43c8.5-4.2 17-3.9 25 1.3 8-5.2 16.5-5.5 25-1.3v13c-8.5-4.2-17-3.9-25 1.3-8-5.2-16.5-5.5-25-1.3z"/><path d="M32 44.3v13"/>
  </g><path fill="url(#ic-foil)" d="M14 14q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4z"/></svg>`;
}

const purseArt = () => `<img class="purse-art" src="./art/purse.webp" alt="" aria-hidden="true" width="520" height="520">`;

/* ------------------------------ the sky ------------------------------ */

export function startSky(canvas) {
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

/* ------------------------------ Plummet Mount ------------------------------ */

// Lore questions for the climb. Only details confirmed by several sources.
const TRIVIA = [
  ['Where did Paedyn and Adena grow up, scraping by?', 'The Loot', ['Tando', 'Dor', 'The Sanctuary of Souls']],
  ["What is Kai's power?", 'Wielder', ['Silencer', 'Telekinetic', 'Blink']],
  ["What is Adena's power?", 'Phaser', ['Shifter', 'Hyper', 'Healer']],
  ['What did Adena do for a living in the Loot?', 'Seamstress', ['Blacksmith', 'Baker', 'Healer']],
  ["What is Jax's power?", 'Blink', ['Phaser', 'Brawny', 'Hyper']],
  ["Under what name does Paedyn fight in Dor's ring?", 'Shadow', ['Silver', 'Viper', 'Wraith']],
  ['What was Kai, before he was king?', 'The Enforcer', ['The Executioner', 'The Commander', 'The Silencer']],
  ['Who won the Purging Trials?', 'Blair', ['Paedyn', 'Andy', 'Jax']],
  ['What did Paedyn capture at the top of Plummet Mount?', 'The flag', ['A leather band', 'The crown', 'A dagger']],
  ['What does Paedyn spin on her thumb when she is nervous?', "Her father's silver ring", ["Kai's Enforcer ring", "Kitt's ring", "Adena's thimble"]],
  ['Which desert lies between Ilya and Dor?', 'The Scorches', ['The Shallows', 'The Whispers', 'The Sanctuary']],
  ['What color are Kitt\'s eyes?', 'Green', ['Stormy gray', 'Ocean blue', 'Hazel']],
  ['What is the arena west of the castle called?', 'The Bowl', ['The Pit', 'The Ring', 'The Hollow']],
  ['What kind of Elite was Adam Gray, the father who raised Paedyn?', 'A Healer', ['A Psychic', 'A Silencer', 'A Wielder']],
  ["What is Lenny's power?", 'Hyper', ['Blink', 'Phaser', 'Brawny']],
  ["What is Blair's power?", 'Telekinesis', ['Fire and water', 'Shifting', 'Illusion']],
  ['What does the crowd call Paedyn?', 'The Silver Savior', ['The Silver Shadow', 'The Ordinary Queen', 'The Loot Rat']],
  ['What is the forest where the first Trial began?', 'The Whispers', ['The Scorches', 'The Shallows', 'Plummet Wood']],
  ["What do Kai and Paedyn name their daughter?", 'Kit', ['Ava', 'Iris', 'Adena']],
  ['What was King Edric\'s power?', 'Brawny', ['Wielder', 'Telekinetic', 'Volt']],
];

// Ledges on the painted mountain (art/mount.webp, drawn into a 300 x 195 box).
export const LEDGES = [[150, 180], [125, 142], [165, 112], [130, 82], [160, 52], [149, 8]];
// The rival's name tag sits above the marker, or below it (book climbs, where names can be long).
export function mountainSVG(rival = 'BLAIR', below = false) {
  const path = LEDGES.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
  return `<svg class="mount" viewBox="0 0 300 195" aria-hidden="true">
  <image href="./art/mount.webp" x="0" y="0" width="300" height="195" preserveAspectRatio="xMidYMid slice"/>
  <path d="${path}" fill="none" stroke="#f3d79a" stroke-width="1.3" stroke-dasharray="2 5" stroke-linecap="round" opacity=".75"/>
  <g class="mt-flag"><path d="M152 24V3" stroke="#d8c7a0" stroke-width="1.6"/><path class="mt-pennant" d="M153 3h18l-5 5 5 5h-18z" fill="#9b3352" stroke="#e8bf62" stroke-width=".8"/></g>
  <g class="mt-rival" style="transform:translate(${LEDGES[0][0] + 12}px,${LEDGES[0][1] - 6}px)"><circle r="6" fill="#5e1328" stroke="#e5859c" stroke-width="1.5"/><text y="${below ? 14 : -10}" text-anchor="middle">${esc(rival)}</text></g>
  <g class="mt-you" style="transform:translate(${LEDGES[0][0] - 12}px,${LEDGES[0][1] - 6}px)"><circle r="8" fill="#e9eef6" opacity=".3"/><circle r="6" fill="#e9eef6" stroke="#fff" stroke-width="1.5"/><text y="-11" text-anchor="middle">YOU</text></g>
</svg>`;
}

/* ------------------------------ the scenes ------------------------------ */

export function playIntro({ name = 'there', from = 'Father', note = '', word, riddle, purse = null, holidays = false, preview = false, barLabel = 'Preview', onDone = () => {} }) {
  const answer = String(word || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 8);
  const WORD = answer.length >= 3 ? answer : DEFAULT_WORD;
  const RIDDLE = (riddle && riddle.trim()) || (WORD === DEFAULT_WORD ? DEFAULT_RIDDLE
    : `${from} chose this word just for you. Think of something only the two of you would know.`);

  sfx.loadPref();
  const root = document.createElement('div');
  root.className = 'intro';
  root.dataset.chest = 'hide';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-label', `A gift for ${name}`);
  root.innerHTML = `<div class="intro-bd" aria-hidden="true"><div data-bd="loot"></div><div data-bd="maze"></div></div>
    <canvas class="intro-sky" aria-hidden="true"></canvas><div class="intro-grain" aria-hidden="true"></div>
    <button type="button" class="intro-sound" data-i="sound" aria-pressed="${!sfx.muted}"></button>
    ${preview ? `<div class="intro-preview"><span>${esc(barLabel)}</span><button type="button" data-i="skip">Next ›</button><button type="button" data-i="close">Close</button></div>` : ''}
    <div class="intro-inner"><div class="intro-chest">${chestArt()}</div><div class="intro-stage"></div></div>`;
  document.body.appendChild(root);
  document.documentElement.classList.add('intro-open');
  const stopSky = startSky(root.querySelector('.intro-sky'));
  const stage = root.querySelector('.intro-stage');
  const chest = root.querySelector('.chest');
  const chestBox = root.querySelector('.intro-chest');
  const soundBtn = root.querySelector('[data-i="sound"]');
  const paintSound = () => {
    soundBtn.setAttribute('aria-pressed', String(!sfx.muted));
    soundBtn.setAttribute('aria-label', sfx.muted ? 'Sound is off. Turn sound on' : 'Sound is on. Turn sound off');
    soundBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>${sfx.muted ? '<path d="m16 9.5 5 5M21 9.5l-5 5"/>' : '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>'}</svg>`;
  };
  paintSound();
  soundBtn.addEventListener('click', () => { sfx.unlock(); sfx.setMuted(!sfx.muted); paintSound(); if (sfx.muted) hush(); });
  const gem = (n, on = true) => chest.querySelector(`.gem${n}`).classList.toggle('lit', on);
  const gems = (n) => [1, 2, 3].forEach((i) => gem(i, i <= n));
  const chestMode = (m) => { root.dataset.chest = m; };
  const backdrop = (k) => { root.dataset.bd = k || ''; };
  ART.forEach((n) => loadImg(n)); // warm every painting so none pops in late

  let run = 0;
  const alive = (id) => id === run && root.isConnected;

  // The narrator (Ryan). Every scene change cuts him off; mute silences him.
  let voiceNow = null;
  function hush() { if (voiceNow) { voiceNow.pause(); voiceNow = null; sfx.duck(false); } }
  function narrate(key) {
    hush();
    if (sfx.muted || !NARR[key]) return Promise.resolve();
    const a = new Audio(`./narration/${key}.mp3`);
    voiceNow = a;
    sfx.duck(true);
    return new Promise((res) => {
      const done = () => { if (voiceNow === a) { voiceNow = null; sfx.duck(false); } res(); };
      a.onended = done; a.onerror = done;
      a.play().catch(done);
    });
  }
  const paras = (key) => NARR[key].p.map((t) => `<p>${esc(t)}</p>`).join('');
  // Warm the cache so lines start right away on a phone.
  if (!sfx.muted) Object.keys(NARR).forEach((k) => fetch(`./narration/${k}.mp3`).catch(() => {}));

  async function show(html) {
    hush();
    stage.classList.add('out');
    await wait(reduced() ? 0 : 280);
    stage.innerHTML = html;
    root.scrollTop = 0;
    stage.classList.remove('out');
    stage.querySelector('h2')?.focus({ preventScroll: true });
  }
  const tap = (sel) => new Promise((res) => stage.querySelector(sel).addEventListener('click', () => { res(); sfx.tap(); }, { once: true }));
  const heading = (eyebrow, title) => `${eyebrow ? `<p class="intro-eyebrow">${eyebrow}</p>` : ''}<h2 tabindex="-1">${title}</h2><div class="intro-rule" aria-hidden="true"></div>`;

  /* 0. A quiet title card: the tap that lets the sound start. */
  async function titleCard(id) {
    chestMode('hide'); gems(0); backdrop(''); chest.classList.remove('open', 'cracked');
    await show(`<div class="intro-crestmark" aria-hidden="true">${crestMark()}</div>
      ${holidays ? `<p class="intro-merry">Merry Christmas, ${esc(name)}</p>` : `<p class="intro-merry">For ${esc(name)}</p>`}
      <p class="intro-whisper">Turn your sound on, and find somewhere cozy.</p>
      <button class="intro-btn" data-go>Begin</button>`);
    await tap('[data-go]');
    sfx.unlock();
    sfx.bed('night');
    return alive(id);
  }

  /* 1. Cold open in the Loot. */
  async function coldOpen(id) {
    chestMode('hide'); backdrop('loot');
    const lines = ['open1', 'open2', 'open3', 'open4'];
    await show(`<div class="intro-tale" aria-live="polite"></div><button class="intro-btn ghost intro-next" data-go hidden>Go to the chest</button>`);
    const tale = stage.querySelector('.intro-tale');
    const btn = stage.querySelector('[data-go]');
    let hurry = false;
    root.addEventListener('pointerdown', () => { hurry = true; }, { once: true });
    for (const key of lines) {
      if (!alive(id)) return false;
      const line = NARR[key].p[0];
      tale.insertAdjacentHTML('beforeend', `<p class="intro-line">${esc(line)}</p>`);
      sfx.tick();
      const voiced = narrate(key);
      if (hurry || reduced()) await wait(500);
      else if (sfx.muted) await wait(Math.max(2200, line.length * 48));
      else { await Promise.race([voiced, wait(20000)]); await wait(700); }
    }
    btn.hidden = false; btn.focus();
    await tap('[data-go]');
    if (!alive(id)) return false;
    chestMode('big'); sfx.whoosh();
    await show(`${heading('By order of the crown', `The Trials of ${esc(name)}`)}
      ${paras('trials')}
      <button class="intro-btn" data-go>Enter the Trials</button>`);
    narrate('trials');
    await tap('[data-go]');
    return alive(id);
  }

  /* 2. Trial I: Loot Alley. Read the stranger. */
  async function sight(id) {
    chestMode('small'); gems(0); backdrop('loot');
    await show(`${heading('The first trial · Loot Alley', 'Read them')}
      ${paras('sightIntro')}
      <button class="intro-btn" data-go>Look</button>`);
    narrate('sightIntro');
    await tap('[data-go]');
    for (let round = 1; alive(id); round++) {
      const t = newStranger();
      await loadImg(t.img);
      if (!alive(id)) return false;
      chestMode('hide');
      const secs = round === 1 ? 9 : 11;
      await show(`<h2 tabindex="-1" class="intro-small-h">Don't let them catch you looking</h2>
        <div class="intro-scene">${strangerArt(t)}<div class="intro-timer" style="animation-duration:${secs}s"></div></div>
        <button class="intro-btn ghost" data-go>I've seen enough</button>`);
      sfx.heartbeat(true, 84);
      await Promise.race([tap('[data-go]'), wait(secs * 1000)]);
      sfx.heartbeat(false);
      if (!alive(id)) return false;
      chestMode('small');
      const asks = shuffle(Object.keys(Q)).slice(0, 3);
      let right = 0;
      for (let i = 0; i < asks.length; i++) {
        const k = asks[i];
        const opts = shuffle(Object.keys(Q[k].opts));
        await show(`<p class="intro-eyebrow">Your read · ${i + 1} of 3</p>
          <h2 tabindex="-1" class="intro-small-h">${Q[k].q}</h2>
          <div class="intro-choices">${opts.map((o) => `<button type="button" class="intro-choice" data-v="${o}">${Q[k].opts[o]}</button>`).join('')}</div>`);
        const chosen = await choose();
        if (!alive(id)) return false;
        const ok = chosen.dataset.v === String(t[k]);
        if (ok) right++;
        mark(chosen, String(t[k]), ok);
        await wait(1100);
        if (!alive(id)) return false;
      }
      if (right >= 2) {
        gem(1); sfx.chime(); buzz([30, 50, 90]);
        await show(`${heading(`${right} of 3 · The first seal breaks`, 'Not a power in sight')}
          ${paras('sightPass')}
          <button class="intro-btn" data-go>On to Plummet Mount</button>`);
        narrate('sightPass');
        await tap('[data-go]');
        return alive(id);
      }
      await show(`${heading(`${right} of 3`, 'They felt you staring')}
        ${paras('sightFail')}
        <button class="intro-btn" data-go>Try again</button>`);
      narrate('sightFail');
      await tap('[data-go]');
    }
    return false;
  }

  const choose = () => new Promise((res) => stage.querySelector('.intro-choices').addEventListener('click', (e) => {
    const b = e.target.closest('.intro-choice'); if (b && !b.disabled) res(b);
  }));
  function mark(chosen, correct, ok) {
    stage.querySelectorAll('.intro-choice').forEach((b) => {
      b.disabled = true;
      if (b.dataset.v === correct) b.classList.add('right');
      else if (b === chosen) b.classList.add('wrong');
    });
    chosen.insertAdjacentHTML('beforeend', `<span class="sr-only">${ok ? ' Correct' : ' Not quite'}</span>`);
    if (ok) sfx.right(); else sfx.wrong();
    buzz(ok ? 20 : [40, 60, 40]);
  }

  /* 3. Trial II: Plummet Mount. A lore climb against Blair. */
  let pool = shuffle(TRIVIA);
  const nextQ = () => { if (!pool.length) pool = shuffle(TRIVIA); return pool.pop(); };
  async function plummet(id) {
    chestMode('small'); gems(1); backdrop('');
    sfx.bed('tense');
    await show(`${heading('The second trial · Plummet Mount', 'Take the flag')}
      ${paras('mountIntro')}
      <button class="intro-btn" data-go>Climb</button>`);
    narrate('mountIntro');
    await tap('[data-go]');
    for (let attempt = 0; alive(id); attempt++) {
      const won = await climb(id, 11000 + attempt * 5000);
      if (!alive(id)) return false;
      if (won) {
        gem(2); sfx.chime(); buzz([30, 50, 90]);
        await show(`${heading('The second seal breaks', 'The flag is yours')}
          ${paras('mountWin')}
          <button class="intro-btn" data-go>Into the Bowl</button>`);
        narrate('mountWin');
        await tap('[data-go]');
        return alive(id);
      }
      await show(`${heading('So close', 'Blair got there first')}
        ${paras('mountLose')}
        <button class="intro-btn" data-go>Climb again</button>`);
      narrate('mountLose');
      await tap('[data-go]');
    }
    return false;
  }
  async function climb(id, rivalMs) {
    chestMode('hide');
    await show(`<h2 tabindex="-1" class="sr-only">Plummet Mount: reach the flag before Blair</h2>
      <div class="intro-mount">${mountainSVG()}</div>
      <p class="intro-status" aria-live="polite"></p>
      <div class="intro-q"></div>`);
    const svg = stage.querySelector('.mount');
    const you = svg.querySelector('.mt-you'), rival = svg.querySelector('.mt-rival');
    const status = stage.querySelector('.intro-status');
    const qBox = stage.querySelector('.intro-q');
    const place = (el, i, dx) => { const [x, y] = LEDGES[i]; el.style.transform = `translate(${x + dx}px,${y - 6}px)`; };
    let me = 0, her = 0, over = false, finish;
    const result = new Promise((res) => { finish = res; });
    const say = () => { status.textContent = `You: ledge ${me} of 5 · Blair: ledge ${her} of 5`; };
    say();
    const end = (won) => { if (over) return; over = true; clearInterval(timer); finish(won); };
    const timer = setInterval(() => {
      if (!alive(id) || over) { clearInterval(timer); return; }
      her = Math.min(5, her + 1); place(rival, her, 12); sfx.tick(); say();
      if (her >= 5) { status.textContent = 'Blair reaches the flag…'; setTimeout(() => end(false), 900); }
    }, rivalMs);
    while (!over && alive(id)) {
      const [q, right, wrongs] = nextQ();
      const opts = shuffle([right, ...wrongs]);
      qBox.innerHTML = `<h3 class="intro-qh">${q}</h3><div class="intro-choices">${opts.map((o) => `<button type="button" class="intro-choice" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
      const chosen = await Promise.race([choose(), result.then(() => null)]);
      if (!chosen || over || !alive(id)) break;
      const ok = chosen.dataset.v === right;
      mark(chosen, right, ok);
      if (ok) { me++; place(you, me, -12); } else if (me > 0) { me--; place(you, me, -12); }
      say();
      if (me >= 5) {
        svg.classList.add('won'); sfx.chime(true);
        status.textContent = 'You reach the summit first!';
        await wait(1400);
        end(true); break;
      }
      await wait(ok ? 750 : 1300);
    }
    return result;
  }

  /* 4. Trial III: the maze in the Bowl. The rune lock. */
  async function wits(id) {
    chestMode('small'); gems(2); backdrop('maze');
    const L = WORD.length;
    const rings = WORD.split('').map((ch) => {
      const pool2 = shuffle('ABCDEFGHIJKLMNOPRSTUVWY'.split('').filter((x) => x !== ch)).slice(0, 5);
      const letters = shuffle([ch, ...pool2]);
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
    sfx.bed('night');
    await show(`${heading('The final trial · The Bowl', 'The maze')}
      ${paras('mazeIntro')}
      <button class="intro-btn" data-go>Step into the center</button>`);
    narrate('mazeIntro');
    await tap('[data-go]');
    if (!alive(id)) return false;
    await show(`<div class="intro-hedge">
      <h2 tabindex="-1" class="intro-small-h">The heart of the maze</h2>
      <blockquote class="intro-riddle">${esc(RIDDLE)}</blockquote>
      <p class="intro-hint">Turn the rings to spell the answer.</p>
      <div class="rings" style="--n:${L}">${rings.map(ringHTML).join('')}</div>
      <p class="intro-msg" aria-live="polite"></p>
      <button class="intro-btn" data-go>Turn the key</button>
      <p class="sr-only" aria-live="polite" data-read></p></div>`);
    const box = stage.querySelector('.rings');
    const msg = stage.querySelector('.intro-msg');
    const read = stage.querySelector('[data-read]');
    const current = () => rings.map((r) => r.letters[r.at]).join('');
    const paint = (i) => { box.children[i].outerHTML = ringHTML(rings[i], i); };
    let done, tries = 0, isSolved = false;
    const finished = new Promise((res) => { done = res; });
    async function solved() {
      if (isSolved) return; isSolved = true;
      box.classList.add('solved');
      msg.textContent = 'The runes blaze to life…';
      stage.querySelector('[data-go]').disabled = true;
      sfx.chime(true);
      buzz([20, 40, 20, 40, 120]);
      await wait(reduced() ? 300 : 1600);
      gem(3);
      done(true);
    }
    const step = (i, d) => {
      const r = rings[i]; if (r.locked || isSolved) return;
      r.at = (r.at + d + r.letters.length) % r.letters.length;
      paint(i);
      read.textContent = `Ring ${i + 1}: ${r.letters[r.at]}`;
      sfx.tick(); buzz(8);
      if (current() === WORD) solved();
    };
    box.addEventListener('click', (e) => {
      const b = e.target.closest('.ring-btn'); if (!b) return;
      step(+b.closest('.ring').dataset.r, +b.dataset.step);
    });
    // Swipe a ring up or down, like a real cryptex.
    let drag = null;
    box.addEventListener('pointerdown', (e) => {
      const win = e.target.closest('.ring-win'); if (!win) return;
      drag = { i: +win.closest('.ring').dataset.r, y: e.clientY };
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
      sfx.wrong(); buzz([60, 40, 60]);
      if (tries === 1) { msg.textContent = "The lock doesn't budge. Read the riddle again."; return; }
      const free = rings.map((r, i) => (!r.locked && r.letters[r.at] !== r.ch ? i : -1)).filter((i) => i >= 0);
      const i = free[0] ?? -1;
      if (i >= 0) {
        rings[i].at = rings[i].letters.indexOf(rings[i].ch);
        rings[i].locked = true;
        paint(i);
        msg.textContent = tries === 2 ? 'A rune glows on its own. Someone in the stands is on your side…' : 'Another rune burns gold.';
        if (current() === WORD) solved();
      }
    });
    await finished;
    return alive(id);
  }

  /* 5. The unlock */
  async function unlock(id) {
    gems(3); backdrop('');
    chestMode('big');
    sfx.stopBed(1.2);
    await show('');
    await wait(reduced() ? 100 : 900);
    if (!alive(id)) return false;
    chest.classList.add('cracked');
    sfx.crack(); buzz([30, 30, 30]);
    await wait(reduced() ? 100 : 900);
    chest.classList.add('open');
    sfx.thud(); buzz([60, 40, 160]);
    await wait(reduced() ? 50 : 300);
    sfx.chime(true); sfx.coins(18);
    coinBurst(chestBox);
    sfx.bed('warm');
    await wait(reduced() ? 100 : 1400);
    if (!alive(id)) return false;
    await show(`${heading('Three trials · Three seals', `Well done, ${esc(name)}`)}
      ${paras(note ? 'unlockNote' : 'unlockPlain')}
      <button class="intro-btn" data-go>${note ? 'Read the letter' : 'Look inside'}</button>`);
    narrate(note ? 'unlockNote' : 'unlockPlain');
    await tap('[data-go]');
    return alive(id);
  }

  /* 6. Father's letter */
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

  /* 7. The purse */
  async function purseScene(id) {
    if (!purse) return true;
    chest.classList.add('open', 'cracked');
    chestMode('hide');
    const total = purse.total;
    await show(`<p class="intro-eyebrow">Beneath the letter</p>
      ${purseArt()}
      <h2 tabindex="-1" class="sr-only">${money(total)} gold coins: $${money(total)} to spend on books</h2>
      <div class="purse-amt" aria-hidden="true"><span data-count>0</span></div>
      <p class="purse-unit" aria-hidden="true">gold coins</p>
      <div class="intro-rule" aria-hidden="true"></div>
      <p class="purse-real">That's <strong>$${money(total)}</strong> to spend on books, from ${esc(from)}.</p>
      <p>Ask for any book in Book Nook. When ${esc(from)} orders it, it comes out of your purse, and you'll always see how much is left.</p>
      <button class="intro-btn" data-go>Enter Book Nook</button>`);
    const el = stage.querySelector('[data-count]');
    const dur = reduced() ? 0 : 1800, t0 = performance.now();
    sfx.coins(22);
    await new Promise((res) => {
      const tick = (t) => {
        const k = dur ? Math.min(1, (t - t0) / dur) : 1;
        el.textContent = money(Math.round(total * (1 - Math.pow(1 - k, 3))));
        if (k < 1 && alive(id)) requestAnimationFrame(tick); else { el.textContent = money(total); res(); }
      };
      requestAnimationFrame(tick);
    });
    if (alive(id)) { coinBurst(stage.querySelector('.purse-art'), 18); sfx.chime(); buzz([20, 30, 20]); }
    await tap('[data-go]');
    return alive(id);
  }

  const scenes = [titleCard, coldOpen, sight, plummet, wits, unlock, letter, purseScene];
  let idx = -1;
  let closed = false;
  function close(completed) {
    if (closed) return; closed = true;
    run++;
    stopSky();
    hush();
    sfx.stopAll();
    root.classList.add('leaving');
    document.documentElement.classList.remove('intro-open');
    setTimeout(() => root.remove(), reduced() ? 0 : 600);
    onDone(completed);
  }
  async function goTo(i) {
    idx = i;
    const id = ++run;
    sfx.heartbeat(false);
    if (i >= scenes.length) { close(true); return; }
    const ok = await scenes[i](id);
    if (ok && id === run) goTo(i + 1);
  }
  root.querySelector('[data-i="skip"]')?.addEventListener('click', () => { sfx.unlock(); goTo(idx + 1); });
  root.querySelector('[data-i="close"]')?.addEventListener('click', () => close(false));
  goTo(0);
}
