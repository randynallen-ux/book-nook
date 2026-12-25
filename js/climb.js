// Book climbs: the Plummet Mount race from the Christmas opening, replayed with trivia about
// any book against a rival from that book. The questions come from make-quiz on the server.
import { sfx } from './intro-audio.js';
import { mountainSVG, LEDGES, startSky } from './intro.js';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const shuffle = (a) => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const buzz = (p) => { try { navigator.vibrate?.(p); } catch { /* not supported */ } };

export const PART_NAME = { start: 'First climb', half: 'Halfway climb', summit: 'Summit climb' };
const TOP = 5;
// How long the rival takes per ledge. Quicker after each win, slower after each loss.
const PACE = { start: 16000, half: 14500, summit: 13500 };
const pace = (part, wins, losses) => Math.max(9000, (PACE[part] || 14000) - Math.min(wins, 4) * 1000) + losses * 4000;

// Questions she hasn't had lately come first, so replays feel new (remembered on this device).
function deck(quizId, questions) {
  const k = `bn-climb-${quizId}`;
  let seen;
  try { seen = JSON.parse(localStorage.getItem(k)) || []; } catch { seen = []; }
  let pool = [];
  const fill = () => {
    let fresh = questions.filter((q) => !seen.includes(q.id));
    if (!fresh.length) { seen = []; fresh = questions; }
    pool = shuffle(fresh);
  };
  return () => {
    if (!pool.length) fill();
    const q = pool.pop();
    seen.push(q.id);
    try { localStorage.setItem(k, JSON.stringify(seen)); } catch { /* full or blocked */ }
    return q;
  };
}

/**
 * Opens a climb full screen. Resolves when it closes.
 * quiz: { id, part, title, rival: {name, intro, win, lose} }
 * questions: [{ id, q, a, w: [3 wrong] }], already without the ones she marked as wrong
 * wins: races won before; onRace({ won, slips }) after each race; onFlag(id, on) when she
 * marks or unmarks a question as wrong (null hides that button)
 */
export function openClimb({ quiz, questions, wins = 0, onRace = () => {}, onFlag = null }) {
  return new Promise((resolve) => {
    sfx.loadPref();
    const rival = { name: 'Rival', intro: '', win: '', lose: '', ...(quiz.rival || {}) };
    const flagged = new Set();
    const nextQ = deck(quiz.id, questions);
    const next = () => {
      // Skip questions she has just marked as wrong, unless that would leave none.
      for (let i = 0; i < questions.length; i++) { const q = nextQ(); if (!flagged.has(q.id)) return q; }
      return nextQ();
    };

    const root = document.createElement('div');
    root.className = 'intro climb';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-label', `${PART_NAME[quiz.part]}: ${quiz.title}`);
    root.innerHTML = `<canvas class="intro-sky" aria-hidden="true"></canvas><div class="intro-grain" aria-hidden="true"></div>
      <button type="button" class="intro-sound" data-i="sound"></button>
      <button type="button" class="intro-sound climb-close" data-i="close" aria-label="Leave the climb"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      <div class="intro-inner"><div class="intro-stage"></div></div>`;
    document.body.appendChild(root);
    document.documentElement.classList.add('intro-open');
    const stopSky = startSky(root.querySelector('.intro-sky'));
    const stage = root.querySelector('.intro-stage');
    const soundBtn = root.querySelector('[data-i="sound"]');
    const paintSound = () => {
      soundBtn.setAttribute('aria-label', sfx.muted ? 'Sound is off. Turn sound on' : 'Sound is on. Turn sound off');
      soundBtn.innerHTML = `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4 9.5h3.5L12 5.5v13l-4.5-4H4z"/>${sfx.muted ? '<path d="m16 9.5 5 5M21 9.5l-5 5"/>' : '<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>'}</svg>`;
    };
    paintSound();
    soundBtn.addEventListener('click', () => { sfx.unlock(); sfx.setMuted(!sfx.muted); paintSound(); });

    /* ---- closing: the X, Escape, or Android's Back ---- */
    let closed = false, timer = 0;
    history.pushState({ climb: true }, '');
    const onPop = () => { if (!history.state?.climb) close(false); };
    const onKey = (e) => { if (e.key === 'Escape') close(true); };
    window.addEventListener('popstate', onPop);
    document.addEventListener('keydown', onKey);
    async function close(viaButton) {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      window.removeEventListener('popstate', onPop);
      document.removeEventListener('keydown', onKey);
      if (viaButton && history.state?.climb) {
        // Wait for the step back, so whatever opens next doesn't have its history undone.
        await new Promise((res) => { addEventListener('popstate', res, { once: true }); setTimeout(res, 800); history.back(); });
      }
      sfx.stopAll(); stopSky();
      document.documentElement.classList.remove('intro-open');
      root.classList.add('leaving');
      setTimeout(() => root.remove(), reduced() ? 0 : 600);
      resolve();
    }
    root.querySelector('[data-i="close"]').addEventListener('click', () => close(true));

    async function show(html) {
      stage.classList.add('out');
      await wait(reduced() ? 0 : 280);
      stage.innerHTML = html;
      root.scrollTop = 0;
      stage.classList.remove('out');
      stage.querySelector('h2')?.focus({ preventScroll: true });
    }
    const heading = (eyebrow, title) => `<p class="intro-eyebrow">${esc(eyebrow)}</p><h2 tabindex="-1">${esc(title)}</h2><div class="intro-rule" aria-hidden="true"></div>`;
    // Resolves with the button tapped in the stage that matches sel.
    const tap = (sel) => new Promise((res) => {
      const on = (e) => { const b = e.target.closest(sel); if (b && !b.disabled) { stage.removeEventListener('click', on); res(b); } };
      stage.addEventListener('click', on);
    });

    async function race(losses) {
      await show(`<h2 tabindex="-1" class="sr-only">Reach the flag before ${esc(rival.name)}</h2>
        <div class="intro-mount">${mountainSVG(rival.name.toUpperCase(), true)}</div>
        <p class="intro-status" aria-live="polite"></p>
        <div class="intro-q"></div>`);
      const svg = stage.querySelector('.mount');
      const you = svg.querySelector('.mt-you'), them = svg.querySelector('.mt-rival');
      const status = stage.querySelector('.intro-status');
      const box = stage.querySelector('.intro-q');
      const place = (el, i, dx) => { const [x, y] = LEDGES[i]; el.style.transform = `translate(${x + dx}px,${y - 6}px)`; };
      const say = () => { status.textContent = `You: ledge ${me} of ${TOP} · ${rival.name}: ledge ${her} of ${TOP}`; };
      const asked = [];
      let me = 0, her = 0, over = false, slips = 0, finish;
      const result = new Promise((res) => { finish = res; });
      const end = (won) => { if (over) return; over = true; clearInterval(timer); finish(won); };
      say();
      // The rival climbs on a clock that stops while the app is in the background.
      const each = pace(quiz.part, wins, losses);
      let left = each, last = performance.now();
      timer = setInterval(() => {
        const now = performance.now(), dt = Math.min(now - last, 500);
        last = now;
        if (over || document.hidden) return;
        left -= dt;
        if (left > 0) return;
        left = each;
        her = Math.min(TOP, her + 1); place(them, her, 12); sfx.tick(); say();
        if (her >= TOP) { status.textContent = `${rival.name} reaches the flag…`; over = true; clearInterval(timer); setTimeout(() => finish(false), 1000); }
      }, 200);

      while (!over && !closed) {
        const q = next();
        box.innerHTML = `<h3 class="intro-qh">${esc(q.q)}</h3><div class="intro-choices">${shuffle([q.a, ...q.w]).map((o) => `<button type="button" class="intro-choice" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`;
        const chosen = await Promise.race([tap('.intro-choice'), result.then(() => null)]);
        if (!chosen || over || closed) break;
        const ok = chosen.dataset.v === q.a;
        asked.push({ q, ok });
        stage.querySelectorAll('.intro-choice').forEach((b) => {
          b.disabled = true;
          if (b.dataset.v === q.a) b.classList.add('right'); else if (b === chosen) b.classList.add('wrong');
        });
        chosen.insertAdjacentHTML('beforeend', `<span class="sr-only">${ok ? ' Correct' : ' Not quite'}</span>`);
        if (ok) sfx.right(); else sfx.wrong();
        buzz(ok ? 20 : [40, 60, 40]);
        if (ok) me++; else { slips++; me = Math.max(0, me - 1); }
        place(you, me, -12); say();
        if (me >= TOP) {
          over = true; clearInterval(timer);
          svg.classList.add('won'); sfx.chime(true); buzz([30, 50, 90]);
          status.textContent = 'You reach the summit first!';
          await wait(1500);
          finish(true); break;
        }
        await wait(ok ? 750 : 1900);
      }
      const won = await Promise.race([result, new Promise((res) => { const t = setInterval(() => { if (closed || over) { clearInterval(t); if (closed) res(null); } }, 200); })]);
      return { won, asked, slips };
    }

    // Every question from the race, with the answers, and a way to throw out a bad one.
    const review = (asked) => {
      const rows = [...new Map(asked.map((x) => [x.q.id, x])).values()].sort((a, b) => a.ok - b.ok);
      if (!rows.length) return '';
      return `<section class="climb-review"><h3>The questions</h3><ul>${rows.map(({ q, ok }) => `<li class="${ok ? '' : 'missed'}">
        <p class="climb-q">${esc(q.q)}</p><p class="climb-a">${ok ? '<span aria-hidden="true">✓</span><span class="sr-only">You got it.</span>' : '<span class="climb-miss">Missed. Answer:</span>'} ${esc(q.a)}</p>
        ${onFlag ? `<button type="button" class="climb-flag" data-flag="${q.id}" aria-pressed="${flagged.has(q.id)}">${flagged.has(q.id) ? 'Removed. Undo?' : "This one's wrong"}</button>` : ''}</li>`).join('')}</ul></section>`;
    };
    stage.addEventListener('click', (e) => {
      const b = e.target.closest('[data-flag]');
      if (!b) return;
      const id = +b.dataset.flag, on = !flagged.has(id);
      if (on) flagged.add(id); else flagged.delete(id);
      b.setAttribute('aria-pressed', String(on));
      b.textContent = on ? 'Removed. Undo?' : "This one's wrong";
      onFlag(id, on);
    });

    (async () => {
      let losses = 0;
      await show(`${heading(`${PART_NAME[quiz.part]} · ${quiz.title}`, `Beat ${rival.name} to the flag`)}
        ${rival.intro ? `<p>${esc(rival.intro)}</p>` : ''}
        <p class="intro-hint">Each right answer takes you up a ledge. A wrong one slips you back.</p>
        <button class="intro-btn" data-go="climb">Climb</button>`);
      await tap('[data-go]');
      sfx.unlock(); sfx.tap(); sfx.bed('tense');
      while (!closed) {
        const { won, asked, slips } = await race(losses);
        if (closed || won === null) return;
        if (won) { wins++; losses = 0; } else losses++;
        try { onRace({ won, slips }); } catch (e) { console.warn('climb result', e); }
        const right = asked.filter((x) => x.ok).length;
        await show(`${heading(`${right} right · ${slips} ${slips === 1 ? 'slip' : 'slips'}`, won ? (slips ? 'The flag is yours' : 'A flawless climb') : `${rival.name} got there first`)}
          <p>${esc((won ? rival.win : rival.lose) || (won ? 'You know this story by heart.' : 'So close. Try again?'))}</p>
          <div class="climb-btns"><button class="intro-btn" data-go="again">${won ? 'Race again' : 'Climb again'}</button><button class="intro-btn ghost" data-go="done">Done</button></div>
          ${review(asked)}`);
        const b = await tap('[data-go]');
        sfx.tap();
        if (b.dataset.go === 'done') { close(true); return; }
      }
    })();
  });
}
