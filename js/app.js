import { db, isDemo } from './data.js';
import * as B from './books.js';
import { scannerSupported, startScanner } from './scanner.js';
import { pushState, enablePush, syncPush } from './push.js';
import { playIntro, DEFAULT_WORD, DEFAULT_RIDDLE } from './intro.js';
import { openClimb, PART_NAME } from './climb.js';
import { PACK, packBase, openColoring, loadPackMap, mapFromSaved, convertSvg, encodeMap } from './coloring.js';

/* ============================ state & helpers ============================ */

const S = {
  me: null, profiles: [], books: [], requests: [], art: [], artUrls: {}, artSignedAt: 0,
  notes: {}, quotes: [], recaps: [], surprises: [], tagFilter: null,
  tab: null, libFilter: 'all',
  query: '', results: null, addMsg: '',
  sheetBook: null, askEds: null, installPrompt: null, starting: false,
  coloring: [], cprog: {}, colorUrls: {}, colorSignedAt: 0,
  quizzes: [], qprog: {},
};

const $ = (sel, root = document) => root.querySelector(sel);
const view = $('#view');
const tabsEl = $('#tabs');
const sheet = $('#sheet');
const sheetBody = $('#sheet-body');

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
const fmtDate = (d) => (d ? new Date(d.length === 10 ? d + 'T12:00' : d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) : '');

const FMT = { hardcover: 'Hardcover', paperback: 'Paperback', either: 'Either format' };
const URGENCY = { 1: 'Whenever', 2: 'Soon', 3: 'Really want it' };
const OPEN = ['pending', 'approved', 'ordered', 'talk', 'not_now'];

const P = () => S.profiles.find((p) => p.role === 'parent')?.display_name || 'Father';
const R = () => S.profiles.find((p) => p.role === 'reader')?.display_name || 'Reader';
const isParent = () => S.me?.role === 'parent';

function statusLabel(st) {
  const reader = {
    pending: `Waiting on ${P()}`, approved: 'Approved!', ordered: 'On the way', arrived: 'Got it',
    declined: 'Not this one', not_now: 'Not right now', talk: "Let's talk", cancelled: 'Cancelled',
  };
  const parent = {
    pending: 'Needs your answer', approved: 'Approved, ready to buy', ordered: 'Ordered', arrived: 'Arrived',
    declined: 'Declined', not_now: 'Not now', talk: "Let's talk", cancelled: `Cancelled by ${R()}`,
  };
  return (isParent() ? parent : reader)[st] || st;
}
const pill = (st) => `<span class="pill pill-${st}">${esc(statusLabel(st))}</span>`;

const bookById = (id) => S.books.find((b) => b.id === id);
function findExisting(b) {
  if (!b) return null;
  return S.books.find((x) => (b.id && x.id === b.id)
    || (b.work_key && x.work_key === b.work_key)
    || (b.isbn13 && x.isbn13 === b.isbn13)
    || (norm(x.title) === norm(b.title) && norm(x.authors?.[0]) === norm(b.authors?.[0])));
}
const openRequestFor = (bookId) => S.requests.find((r) => r.book_id === bookId && OPEN.includes(r.status));
function sameAuthorOwned(book) {
  const a = new Set((book.authors || []).map(norm).filter(Boolean));
  return S.books.filter((x) => x.shelf === 'own' && x.id !== book.id && (x.authors || []).some((y) => a.has(norm(y))));
}
function formatCounts(list) {
  const c = { hardcover: 0, paperback: 0 };
  list.forEach((x) => { if (x.format in c) c[x.format]++; });
  return c;
}
function majorityFormat(c) {
  if (c.hardcover > c.paperback) return 'hardcover';
  if (c.paperback > c.hardcover) return 'paperback';
  return null;
}

function cover(b, size = 'm') {
  if (b?.cover_url) {
    return `<img class="cover cover-${size}" src="${esc(b.cover_url)}" alt="" loading="lazy" data-fallback="${esc(b.title)}">`;
  }
  return blankCover(b?.title, size);
}
const blankCover = (title, size) => `<span class="cover cover-${size} cover-blank" aria-hidden="true"><span>${esc(title || '')}</span></span>`;
// Swap broken / missing cover images for a title card.
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName === 'IMG' && img.dataset.fallback !== undefined) {
    const size = [...img.classList].find((c) => c.startsWith('cover-'))?.slice(6) || 'm';
    img.outerHTML = blankCover(img.dataset.fallback, size);
  }
}, true);

let toastTimer;
function toast(msg) {
  const t = $('#toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), 3500);
}

function friendly(e) {
  const m = String(e?.message || e || '');
  if (/not_invited|Database error saving new user/i.test(m)) return "That username isn't on Book Nook's invite list. Ask Father.";
  if (/signup_disabled|Signups not allowed/i.test(m)) return 'New logins are turned off. If you already have one, tap Sign in.';
  if (/bad_username/.test(m)) return 'Usernames are 2–30 letters or numbers (dots, dashes and underscores are OK too).';
  if (/should be at least|weak/i.test(m)) return 'Passwords need at least 8 characters.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/already registered|already been registered/i.test(m)) return 'That email already has a login. Tap Sign in instead.';
  if (/confirm_email|Email not confirmed/i.test(m)) return 'That login still needs its email confirmed. Ask Father to switch off email confirmation in Supabase.';
  if (/duplicate key|books_reader_/i.test(m)) return 'That book is already in your books.';
  if (/one_open_request/i.test(m)) return 'You already have an open ask for that book.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Can't reach the internet right now. Try again in a moment.";
  if (/Password should be/i.test(m)) return m;
  if (/bad_word/.test(m)) return 'The puzzle word needs 3 to 8 letters (A to Z only).';
  if (/quiz_limit/.test(m)) return "This month's climbs are used up. More next month!";
  if (/bad_amount/.test(m)) return "That amount doesn't look right.";
  return 'Something went wrong. Please try again.';
}

// Usernames become an internal address on the reserved .invalid domain (it can never
// receive mail). Anything containing @ is used as a real email.
function loginToEmail(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (s.includes('@')) return s;
  if (!/^[a-z0-9._-]{2,30}$/.test(s)) throw new Error('bad_username');
  return `${s}@booknook.invalid`;
}

async function act(fn) {
  try { await fn(); } catch (e) { console.error(e); toast(friendly(e)); }
}

/* ============================ bottom sheet ============================ */

function openSheet(html, { label = '', onClose = null } = {}) {
  sheet._onClose?.();
  sheet._onClose = onClose;
  sheetBody.innerHTML = html;
  sheet.setAttribute('aria-label', label);
  if (!sheet.open) {
    sheet.showModal();
    history.pushState({ sheet: true }, '');
  }
  sheetBody.scrollTop = 0;
  (sheetBody.querySelector('[autofocus]') || sheetBody.querySelector('h2'))?.focus?.();
}
// Closing a sheet steps back past its history entry (so Android's Back button
// closes sheets). Callers that navigate afterwards must await this.
let backPending = null;
function popSheetHistory() {
  if (backPending) return backPending;
  if (!history.state?.sheet) return Promise.resolve();
  backPending = new Promise((resolve) => {
    const done = () => { window.removeEventListener('popstate', done); clearTimeout(t); backPending = null; resolve(); };
    const t = setTimeout(done, 1500);
    window.addEventListener('popstate', done);
  });
  history.back();
  return backPending;
}
function closeSheet() {
  if (sheet.open) sheet.close();
  return popSheetHistory();
}
sheet.addEventListener('close', () => {
  const f = sheet._onClose; sheet._onClose = null; f?.();
  sheet._token = null;
  popSheetHistory();
});
sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
window.addEventListener('popstate', () => { if (sheet.open && !history.state?.sheet) sheet.close(); });

/* ============================ icons ============================ */

// Line icons drawn for Book Nook (24x24, stroked), used instead of emoji.
const ICON = {
  books: '<rect x="3.5" y="4" width="4.2" height="16" rx=".6"/><rect x="8.7" y="6" width="4.2" height="14" rx=".6"/><path d="m14.4 6.9 3.6-1 3.4 13.6-3.6 1z"/><path d="M3.5 7.5h4.2M8.7 9.2h4.2M3.5 16.5h4.2"/>',
  heart: '<path d="M12 20s-7-4.4-8.6-8.6C2.2 8.3 4.1 5.5 7 5.5c1.9 0 3.2 1 5 3 1.8-2 3.1-3 5-3 2.9 0 4.8 2.8 3.6 5.9C19 15.6 12 20 12 20z"/>',
  letter: '<path d="M3 6.5h18v11.5H3z"/><path d="m3 6.5 9 7 9-7"/><circle cx="12" cy="14" r="2.3" fill="currentColor"/>',
  quill: '<path d="M20.5 3.5C13.8 4 9.2 8.4 7.6 14.8L6 21"/><path d="M20.5 3.5c-.3 5.6-3.6 9.6-9.2 11"/><path d="M8.7 11.6c2 .1 3.6.7 4.8 1.6"/><path d="M11.3 8.4c1.6.1 3 .6 4 1.3"/>',
  gear: '<circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="6.6"/><path d="M12 2.5v2.9M12 18.6v2.9M2.5 12h2.9M18.6 12h2.9M5.3 5.3l2 2M16.7 16.7l2 2M5.3 18.7l2-2M16.7 7.3l2-2"/>',
  book: '<path d="M2.8 6c3.1-1.2 6.2-1 9.2 1.1C15 5 18.1 4.8 21.2 6v12.2c-3.1-1.2-6.2-1-9.2 1.1-3-2.1-6.1-2.3-9.2-1.1z"/><path d="M12 7.1v12.2"/>',
  star: '<path d="m12 3.5 2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9-4.3-4.1 5.9-.8z"/>',
  flame: '<path d="M12 21c-3.9 0-6.5-2.6-6.5-6.2 0-3.6 2.7-5.5 3.6-9.3 2.3 1.6 3 3.6 2.9 5.4 1-.6 1.8-1.8 2-3.3 2.4 1.9 4.5 4.3 4.5 7.3 0 3.5-2.6 6.1-6.5 6.1z"/><path d="M12 21c-1.6 0-2.7-1.1-2.7-2.6 0-1.7 1.5-2.6 2.2-4.4 1.6 1.2 3.2 2.5 3.2 4.4 0 1.5-1.1 2.6-2.7 2.6z"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><path d="M12 7.6c1.3 1.3 1.3 7.5 0 8.8-1.3-1.3-1.3-7.5 0-8.8z" fill="currentColor"/>',
  crown: '<path d="m3.6 17.5-.8-9.7 5.1 4.1L12 5.3l4.1 6.6 5.1-4.1-.8 9.7z"/><path d="M4 20.5h16"/><circle cx="12" cy="14.6" r="1.1" fill="currentColor"/>',
  tower: '<path d="M6 21V8.5L4.5 7V3.5h3V5h2V3.5h5V5h2V3.5h3V7L18 8.5V21z"/><path d="M10 21v-4a2 2 0 0 1 4 0v4M11 10h2"/>',
  rings: '<circle cx="9" cy="12" r="5.2"/><circle cx="15" cy="12" r="5.2"/>',
  arrow: '<circle cx="10.5" cy="13.5" r="7.2"/><circle cx="10.5" cy="13.5" r="3.3"/><path d="M10.5 13.5 20 4M16.6 4H20v3.4"/>',
  chest: '<path d="M3.5 10.5h17v9.5h-17z"/><path d="M3.5 10.5C3.5 7.2 6 5 9 5h6c3 0 5.5 2.2 5.5 5.5"/><path d="M3.5 13.8H11M13 13.8h7.5"/><rect x="11" y="12.3" width="2" height="3.2" rx=".4"/>',
  bookmark: '<path d="M6.5 3.5h11v17.2L12 16.4l-5.5 4.3z"/><path d="M9.5 8h5"/>',
  quote: '<path d="M10 6.5C7 7.6 5.3 10 5.3 13.3v4.2H10V13H7.3M18.7 6.5c-3 1.1-4.7 3.5-4.7 6.8v4.2h4.7V13H16"/>',
  frame: '<rect x="3.5" y="5" width="17" height="14" rx="1"/><path d="m6.5 16 4-5 3 3.5 2-2 2.5 3.5"/><circle cx="15.5" cy="9" r="1.3"/>',
  door: '<path d="M6 21V5.5A2.5 2.5 0 0 1 8.5 3h7A2.5 2.5 0 0 1 18 5.5V21M3.5 21h17"/><circle cx="14.6" cy="12.5" r=".6" fill="currentColor"/>',
  gift: '<path d="M4.5 10.5h15V20h-15zM3.5 7.5h17v3h-17zM12 7.5V20"/><path d="M12 7.5C10.3 4 6.8 4.3 7.2 6.4c.2 1 4.8 1.1 4.8 1.1zm0 0c1.7-3.5 5.2-3.2 4.8-1.1-.2 1-4.8 1.1-4.8 1.1z"/>',
  moon: '<path d="M19.5 14.6A7.9 7.9 0 1 1 9.4 4.5a6.3 6.3 0 0 0 10.1 10.1z"/><path d="M17 3.5v3M15.5 5h3"/>',
  flag: '<path d="M5.5 21V3.5"/><path d="M5.5 4.5h12.5l-2.8 4 2.8 4H5.5"/><path d="M3.5 21h4"/>',
  purse: '<path d="M8.6 7.5 6.8 4h10.4l-1.8 3.5"/><path d="M8.6 7.5h6.8c3.5 2.4 5.6 5.6 5.1 8.8-.5 2.8-3.4 4.2-8.5 4.2s-8-1.4-8.5-4.2c-.5-3.2 1.6-6.4 5.1-8.8z"/><path d="M12 11.3v6M14 12.4c-.6-.7-3.8-1-3.8.8 0 1.9 3.8 1 3.8 2.9 0 1.7-3.1 1.6-4 .7"/>',
  barcode: '<path d="M4 5.5v13M6.5 5.5v13M9.5 5.5v13M12 5.5v13M15 5.5v13M17.5 5.5v13M20 5.5v13"/>',
  mountain: '<path d="M2 20 8.5 9l3.2 5L15 6.5 22 20z"/><path d="m12.8 11.4 2.2 1.6 2.3-1.9M6.6 12.3l1.9 1.3 1.5-1.2"/>',
  peak: '<path d="M2.5 20 9.2 7.8l3.6 6 2.4-3.6L21.5 20z"/><path d="M9.2 7.8V3l4.2 1.6-4.2 1.6"/>',
  gem: '<path d="M7 4.5h10l4 5.2L12 20.5 3 9.7z"/><path d="M3 9.7h18M7 4.5l2.2 5.2L12 20.5l2.8-10.8L17 4.5M9.2 9.7 12 4.5l2.8 5.2"/>',
  palette: '<path d="M12 3.5c-4.9 0-8.5 3.6-8.5 8.2 0 4.4 3.6 8.8 7.7 8.8 1.5 0 1.9-1.1 1.4-2.2-.6-1.2.1-2.5 1.6-2.5h2.1c2.4 0 4.2-1.9 4.2-4.4 0-4.5-3.8-7.9-8.5-7.9z"/><circle cx="7.8" cy="11.2" r="1.2" fill="currentColor"/><circle cx="10.6" cy="7.4" r="1.2" fill="currentColor"/><circle cx="15.2" cy="7.9" r="1.2" fill="currentColor"/>',
};
const icon = (n, size = 24) => `<svg class="ic" viewBox="0 0 24 24" width="${size}" height="${size}" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${ICON[n]}</svg>`;
// The Book Nook crest: a crescent moon over an open book, with stars.
const crest = (size = 64) => `<svg class="crest" viewBox="0 0 64 64" width="${size}" height="${size}" aria-hidden="true">
  <defs><linearGradient id="foil" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#f6e2a8"/><stop offset=".5" stop-color="#c99a4b"/><stop offset="1" stop-color="#8a6326"/></linearGradient></defs>
  <g fill="none" stroke="url(#foil)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
    <path d="M38.5 7.5a13 13 0 1 0 12.8 18.6 10.4 10.4 0 1 1-12.8-18.6z" fill="url(#foil)" stroke="none"/>
    <path d="M7 43c8.5-4.2 17-3.9 25 1.3 8-5.2 16.5-5.5 25-1.3v13c-8.5-4.2-17-3.9-25 1.3-8-5.2-16.5-5.5-25-1.3z"/>
    <path d="M32 44.3v13M12 47.6c4.6-1.6 9.4-1.3 14 .9M38 48.5c4.6-2.2 9.4-2.5 14-.9"/>
  </g>
  <g fill="url(#foil)"><path d="M14 14q0 4 4 4-4 0-4 4 0-4-4-4 4 0 4-4z"/><path d="M24 5q0 2.6 2.6 2.6Q24 7.6 24 10.2q0-2.6-2.6-2.6Q24 7.6 24 5z"/><path d="M54 33q0 2.6 2.6 2.6-2.6 0-2.6 2.6 0-2.6-2.6-2.6 2.6 0 2.6-2.6z"/></g>
</svg>`;

/* ============================ tabs & routing ============================ */

function tabsFor() {
  if (isParent()) {
    const pending = S.requests.filter((r) => r.status === 'pending').length;
    return [['review', 'Requests', 'letter', pending], ['herbooks', `${R()}'s books`, 'books', 0]];
  }
  const news = S.requests.filter((r) => ['approved', 'ordered'].includes(r.status)).length;
  return [['library', 'My Books', 'books', 0], ['wishlist', 'Wishlist', 'heart', 0], ['requests', 'Asks', 'letter', news], ['color', 'Color', 'palette', newColoring().length], ['add', 'Add', 'quill', 0]];
}
const defaultTab = () => (isParent() ? 'review' : 'library');

function renderTabs() {
  tabsEl.hidden = false;
  tabsEl.innerHTML = tabsFor().map(([id, label, ic, badge]) => `
    <button type="button" class="tab" data-act="tab" data-tab="${id}" ${S.tab === id ? 'aria-current="page"' : ''}>
      ${icon(ic)}<span>${esc(label)}</span>${badge ? `<span class="badge" aria-label="${badge} new">${badge}</span>` : ''}
    </button>`).join('');
}

function go(tab) {
  if (!tabsFor().some(([id]) => id === tab)) tab = defaultTab();
  S.tab = tab;
  if (location.hash.slice(1) !== tab) history.replaceState(history.state, '', `${location.pathname}${location.search}#${tab}`);
  render();
  window.scrollTo(0, 0);
}

const VIEWS = {
  library: renderLibrary, wishlist: renderWishlist, requests: renderRequests, add: renderAdd,
  review: renderReview, herbooks: renderHerBooks, color: renderColor,
};
function render() {
  if (!S.me) return;
  view.innerHTML = (VIEWS[S.tab] || VIEWS[defaultTab()])();
  renderTabs();
}

async function refresh({ quiet = false } = {}) {
  const reader = S.me?.role === 'reader';
  const none = Promise.resolve([]);
  const [books, requests, art, profiles, notes, quotes, recaps, surprises, coloring, cprog, quizzes, qprog] = await Promise.all([
    db.books(), db.requests(), db.art().catch(() => []), db.profiles().catch(() => S.profiles),
    reader ? db.notes().catch(() => []) : none, reader ? db.quotes().catch(() => []) : none,
    reader ? db.recaps().catch(() => []) : none, reader ? none : db.surprises().catch(() => []),
    reader ? db.coloringPages().catch(() => []) : none, reader ? db.coloringProgress().catch(() => []) : none,
    db.quizzes().catch(() => []), db.quizProgress().catch(() => []),
  ]);
  S.books = books; S.requests = requests; S.art = art; S.profiles = profiles;
  const mine = profiles.find((p) => p.id === S.me?.id);
  if (mine) S.me = { ...S.me, ...mine, welcome_seen_at: S.me.welcome_seen_at || mine.welcome_seen_at };
  S.notes = Object.fromEntries(notes.map((n) => [n.book_id, n]));
  S.quotes = quotes; S.recaps = recaps; S.surprises = surprises;
  S.coloring = coloring; S.cprog = Object.fromEntries(cprog.map((r) => [r.page_key, r]));
  S.quizzes = quizzes; S.qprog = Object.fromEntries(qprog.map((r) => [r.quiz_id, r]));
  checkBadges();
  await Promise.all([signArt(), signColoring()]);
  // Keep the open book's pictures current (e.g. when one finishes painting).
  const slot = $('#art-slot');
  if (slot && sheet.open && S.sheetBook?.id) slot.innerHTML = artCards(S.sheetBook.id);
  paintClimbs();
  if (quiet && S.tab === 'add') { renderTabs(); return; }
  render();
}
let refreshTimer;
const softRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => act(() => refresh({ quiet: true })), 400); };

/* ============================ color by number ============================ */

async function signColoring() {
  if (Date.now() - S.colorSignedAt > 50 * 60e3) { S.colorUrls = {}; S.colorSignedAt = Date.now(); }
  const need = S.coloring.filter((c) => c.status === 'ready' && c.storage_path && !S.colorUrls[c.storage_path]).map((c) => c.storage_path);
  if (!need.length) return;
  try { Object.assign(S.colorUrls, await db.coloringUrls(need)); } catch (e) { console.warn('coloring links', e); }
}
const localDay = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
// New pages she hasn't opened yet (drawn in the last three days).
const newColoring = () => S.coloring.filter((c) => c.status === 'ready' && !S.cprog[c.id] && Date.now() - new Date(c.created_at).getTime() < 3 * 864e5);
const drawing = (c) => ['pending', 'working'].includes(c.status) && Date.now() - new Date(c.updated_at).getTime() < STUCK_MS;

function colorCard({ key, title, sub, thumb, wait = false, wide = false, trophy: gold = false }) {
  const pr = S.cprog[key];
  const pct = pr?.total && pr.done ? Math.max(1, Math.floor((pr.done * 100) / pr.total)) : 0; // a started page never reads 0%
  const done = !!pr?.finished_at, isNew = !pr && !key.startsWith('pack:') && newColoring().some((c) => c.id === key);
  const badge = done ? '<span class="cbn-badge">Done</span>' : pct ? `<span class="cbn-badge">${pct}%</span>` : '';
  const pic = wait || !thumb ? `<span class="cbn-wait-thumb">${wait ? 'Drawing…' : ''}</span>` : `<img src="${esc(thumb)}" alt="" loading="lazy">`;
  return `<button class="cbn-card${wide ? ' wide' : ''}${done ? ' done' : pct ? ' started' : ''}" ${wait ? 'disabled' : `data-act="color" data-key="${esc(key)}"`}
    aria-label="${esc(`${title}${done ? ', finished' : pct ? `, ${pct}% colored` : ''}`)}">
    ${(() => { const t = `<span class="cbn-thumb">${pic}${badge}${isNew ? '<span class="cbn-new">New</span>' : ''}</span>`; return gold && !wait ? trophy(t, title) : t; })()}
    <span><span class="cbn-name">${esc(title)}</span>${sub ? `<br><span class="cbn-sub">${esc(sub)}</span>` : ''}</span>
  </button>`;
}

function renderColor() {
  const gen = S.coloring.filter((c) => (c.status === 'ready' && S.colorUrls[c.storage_path]) || drawing(c));
  const card = (c, wide) => colorCard({
    key: c.id, title: c.title, wide, wait: c.status !== 'ready', thumb: S.colorUrls[c.storage_path], trophy: c.milestone === 'finish',
    sub: c.source === 'book' ? (c.milestone === 'finish' ? 'For a book you finished' : 'For a book you started') : (c.caption || ''),
  });
  const today = gen.find((c) => c.source === 'daily' && c.day === localDay());
  const books = gen.filter((c) => c.source === 'book');
  const earlier = gen.filter((c) => c.source === 'daily' && c !== today);
  const finished = Object.values(S.cprog).filter((r) => r.finished_at).length;
  return `<section class="color-view">
    <h2 class="page-title">Color${finished ? ` <span class="count">${finished} finished</span>` : ''}</h2>
    <p class="lede">Pick a page, pick a number, and fill it in. ${today ? 'A new page arrives every morning.' : 'New pages arrive every morning and with your books.'}</p>
    ${today ? `<h3>Today's page</h3><div class="cbn-grid">${card(today, true)}</div>` : ''}
    ${books.length ? `<h3>From your books</h3><div class="cbn-grid">${books.map((c) => card(c)).join('')}</div>` : ''}
    <h3>Powerless</h3>
    <div class="cbn-grid">${PACK.map((p) => colorCard({ key: `pack:${p.key}`, title: p.title, thumb: `${packBase(p.key)}thumb.webp` })).join('')}</div>
    ${earlier.length ? `<h3>Earlier pages</h3><div class="cbn-grid">${earlier.map((c) => card(c)).join('')}</div>` : ''}
  </section>`;
}

async function openColorPage(key) {
  let title, getMap, art, gold = false;
  if (key.startsWith('pack:')) {
    const p = PACK.find((x) => `pack:${x.key}` === key);
    if (!p) return;
    title = p.title; art = `${packBase(p.key)}art.webp`;
    getMap = () => loadPackMap(p.key);
  } else {
    const pg = S.coloring.find((c) => c.id === key);
    if (!pg || pg.status !== 'ready') return;
    title = pg.title; art = S.colorUrls[pg.storage_path]; gold = pg.milestone === 'finish';
    getMap = async (onProgress) => {
      const m = await db.coloringMap(key).catch(() => null);
      if (m?.map_png && m.map_meta) return mapFromSaved(m.map_png, m.map_meta);
      // First time this page is opened: cut it into shapes here, then save the map so
      // every device shows the same shapes (and her saved progress lines up).
      const map = await convertSvg(await db.coloringSvg(pg.storage_path), onProgress);
      try { const enc = await encodeMap(map); await db.saveColoringMap(key, enc.png, enc.meta); } catch (e) { console.warn('save map', e); }
      return map;
    };
  }
  await openColoring({
    title, getMap, art, trophy: gold, saved: S.cprog[key] || null,
    onSave: (r) => {
      const row = { reader_id: S.me.id, page_key: key, filled: r.filled, done: r.done, total: r.total,
        finished_at: r.finished ? (S.cprog[key]?.finished_at || new Date().toISOString()) : null };
      S.cprog[key] = row;
      db.saveColoringProgress(row).catch((e) => console.warn('coloring progress', e));
    },
  });
  if (S.tab === 'color') render();
}

/* ============================ book climbs ============================ */

// Three trivia races per book (js/climb.js). The database makes them as she reads: the first
// when she starts, the second when she says she's halfway, the summit when she finishes.
const PARTS = ['start', 'half', 'summit'];
const quizFor = (bookId, part) => S.quizzes.find((q) => q.book_id === bookId && q.part === part);
const quizWon = (q) => !!(q && S.qprog[q.id]?.wins);
const summitWon = (bookId) => quizWon(quizFor(bookId, 'summit'));
const quizStuck = (q) => ['waiting', 'pending', 'working'].includes(q.status) && Date.now() - new Date(q.updated_at).getTime() > 25 * 60e3;

function climbRow(b, part) {
  const q = quizFor(b.id, part), pr = q && S.qprog[q.id];
  const reading = b.reading_status === 'reading';
  let sub = '', btn = '';
  if (!q) {
    if (part === 'half' && (reading || b.reading_status === 'read')) {
      sub = reading ? 'Questions from the first half. Tap when you get there.' : '';
      btn = isParent() ? '' : `<button class="btn small" data-act="climb-half" data-id="${b.id}" ${reading ? 'data-confirm="Halfway for sure?"' : ''}>${reading ? "I'm halfway" : 'Make it'}</button>`;
    } else if (part === 'summit' && reading) sub = 'Unlocks when you finish the book.';
    else return '';
  } else if (q.status === 'ready') {
    sub = pr?.wins ? (pr.best_slips === 0 ? 'Climbed without a slip' : `Climbed, best run ${plural(pr.best_slips ?? 0, 'slip')}`) : `Race ${q.rival?.name || 'your rival'} to the flag`;
    btn = `<button class="btn small ${pr?.wins || isParent() ? '' : 'primary'}" data-act="climb" data-id="${q.id}">${isParent() ? 'Try it' : pr?.wins ? 'Race again' : 'Climb'}</button>`;
  } else if (q.status === 'thin') {
    sub = "There isn't enough solid information about this book for a fair quiz yet.";
    if (isParent()) btn = `<button class="btn small" data-act="retry-quiz" data-id="${q.id}">Try again</button>`;
  } else if (q.status === 'capped' || q.status === 'failed') {
    sub = q.status === 'capped' ? "Over this month's limit." : `This one didn't work out${isParent() && q.error ? ` (${q.error})` : ''}.`;
    btn = `<button class="btn small" data-act="retry-quiz" data-id="${q.id}">Try again</button>`;
  } else sub = quizStuck(q) ? 'This is taking longer than usual.' : 'Being written now. It takes a few minutes.';
  return `<li class="climb-row${quizWon(q) ? ' won' : ''}${btn ? '' : ' quiet'}"><span class="climb-ic">${icon(part === 'summit' ? 'peak' : 'flag', 22)}</span>
    <span class="climb-text"><strong>${PART_NAME[part]}</strong><span class="small muted">${esc(sub)}</span></span>${btn}</li>`;
}
function climbSection(b) {
  if (!b?.id || !(['reading', 'read'].includes(b.reading_status) || PARTS.some((p) => quizFor(b.id, p)))) return '';
  const rows = PARTS.map((p) => climbRow(b, p)).join('');
  return rows ? `<section class="art-section"><h3>Climbs</h3><ul class="climb-rows">${rows}</ul></section>` : '';
}
function paintClimbs() {
  const slot = $('#climb-slot');
  if (slot && sheet.open && S.sheetBook?.id && !slot.querySelector('[data-armed]')) slot.innerHTML = climbSection(bookById(S.sheetBook.id) || S.sheetBook);
}
// On her shelf: climbs that are ready and not yet won, newest first.
function climbCard() {
  const ready = S.quizzes.filter((q) => q.status === 'ready' && q.book_id && !quizWon(q));
  if (!ready.length) return '';
  const books = [...new Set(ready.map((q) => q.book_id))].slice(0, 3);
  const picks = books.map((id) => PARTS.map((p) => ready.find((q) => q.book_id === id && q.part === p)).find(Boolean));
  return `<section class="climb-card"><span class="eyebrow">Ready to climb</span><ul class="climb-rows">${picks.map((q) => `<li class="climb-row">
    <span class="climb-ic">${icon(q.part === 'summit' ? 'peak' : 'flag', 22)}</span>
    <span class="climb-text"><strong>${esc(q.title)}</strong><span class="small muted">${PART_NAME[q.part]} · race ${esc(q.rival?.name || 'your rival')}</span></span>
    <button class="btn small primary" data-act="climb" data-id="${q.id}" aria-label="${esc(`${PART_NAME[q.part]}: ${q.title}`)}">Climb</button></li>`).join('')}</ul></section>`;
}
async function playClimb(id) {
  const quiz = S.quizzes.find((q) => q.id === id);
  if (!quiz || quiz.status !== 'ready') return;
  const fromBook = sheet.open ? quiz.book_id : null;
  const mine = !isParent();
  const all = await db.quizQuestions(id);
  const pr = () => S.qprog[id] || { reader_id: S.me.id, quiz_id: id, plays: 0, wins: 0, best_slips: null, won_at: null, flagged: [] };
  const left = all.filter((q) => !pr().flagged.includes(q.id));
  const store = (patch) => {
    const { updated_at, ...row } = { ...pr(), ...patch };
    S.qprog[id] = row;
    db.saveQuizProgress(row).catch((e) => console.warn('climb progress', e));
  };
  if (sheet.open) await closeSheet();
  await openClimb({
    quiz, questions: left.length >= 5 ? left : all, wins: mine ? pr().wins : 0,
    onRace: ({ won, slips }) => {
      if (!mine) return;
      const p = pr();
      store({ plays: p.plays + 1, wins: p.wins + (won ? 1 : 0), won_at: p.won_at || (won ? new Date().toISOString() : null),
        best_slips: won ? Math.min(p.best_slips ?? 99, slips) : p.best_slips });
    },
    onFlag: mine ? (qid, on) => store({ flagged: on ? [...new Set([...pr().flagged, qid])] : pr().flagged.filter((x) => x !== qid) }) : null,
  });
  checkBadges();
  render();
  const b = fromBook && bookById(fromBook);
  if (b) openBook(b);
}
// For Father: how she's doing, and any climb that needs a nudge.
function climbReport() {
  if (!S.quizzes.length) return '';
  const won = S.quizzes.filter(quizWon), bad = S.quizzes.filter((q) => q.book_id && ['failed', 'capped', 'thin'].includes(q.status));
  const flags = Object.values(S.qprog).reduce((n, p) => n + (p.flagged?.length || 0), 0);
  return `<section class="group"><h3>Her climbs <span class="count">${won.length}</span></h3>
    <p class="small">${won.length ? `${plural(won.length, 'climb')} won, ${plural(won.filter((q) => q.part === 'summit').length, 'summit')} reached.` : 'None won yet.'}${flags ? ` She marked ${plural(flags, 'question')} as wrong.` : ''} Open one of her books to try its climbs yourself.</p>
    ${bad.length ? `<ul class="rows">${bad.map((q) => `<li class="row"><div class="row-main"><span class="row-title">${esc(q.title)} <span class="muted small">(${PART_NAME[q.part].toLowerCase()})</span></span>
      <span class="muted small">${esc(q.status === 'capped' ? 'Over the monthly limit' : q.status === 'thin' ? 'Not enough sure questions' : `Failed${q.error ? `: ${q.error}` : ''}`)}</span>
      <button class="btn small" data-act="retry-quiz" data-id="${q.id}">Try again</button></div></li>`).join('')}</ul>` : ''}</section>`;
}

/* ============================ book art ============================ */

// Pictures live in a private bucket; signed links last an hour, so re-sign after 50 minutes.
async function signArt() {
  if (Date.now() - S.artSignedAt > 50 * 60e3) { S.artUrls = {}; S.artSignedAt = Date.now(); }
  const need = S.art.filter((a) => a.status === 'ready' && a.book_id && a.storage_path && !S.artUrls[a.storage_path]).map((a) => a.storage_path);
  if (!need.length) return;
  try { Object.assign(S.artUrls, await db.artUrls(need)); } catch (e) { console.warn('art links', e); }
}
// Only pictures for books on her list show. Pictures of a removed book wait, and come
// back if she adds that book again and starts or finishes it.
const readyArt = () => S.art.filter((a) => a.status === 'ready' && a.book_id && S.artUrls[a.storage_path]);
const artFor = (bookId) => S.art.filter((a) => a.book_id === bookId).sort((a, b) => (a.milestone === 'start' ? -1 : 1) - (b.milestone === 'start' ? -1 : 1));
const MILESTONE = { start: 'Started', finish: 'Finished' };
const STUCK_MS = 10 * 60e3;

// Finished-book pictures and coloring pages are trophies: a gold frame with the book's title
// on an enamel plaque, drawn by the app (the picture itself never has text).
function trophy(inner, title) {
  return `<span class="trophy"><span class="trophy-frame">${inner}<span class="trophy-plaque${title.length > 16 ? ' long' : ''}" aria-hidden="true"><small>Finished</small><b>${esc(title)}</b></span></span></span>`;
}
const framed = (a, html) => (a.milestone === 'finish' ? trophy(html, a.title) : html);

function artImg(a, cls = 'art-img') {
  return `<img class="${cls}" src="${esc(S.artUrls[a.storage_path])}" alt="${esc(`Picture for ${a.title}${a.caption ? `: ${a.caption}` : ''}`)}" loading="lazy">`;
}

// The picture cards inside a book's sheet.
function artCards(bookId) {
  const list = artFor(bookId);
  if (!list.length) return '';
  return `<section class="art-section"><h3>${isParent() ? `${esc(R())}'s pictures` : 'Your pictures'}</h3><div class="art-cards">${list.map((a) => {
    const label = a.milestone === 'finish' && a.status === 'ready' ? '' : `<span class="art-label">${MILESTONE[a.milestone]}</span>`;
    const stuck = ['pending', 'working'].includes(a.status) && Date.now() - new Date(a.updated_at).getTime() > STUCK_MS;
    if (a.status === 'ready' && S.artUrls[a.storage_path]) {
      return `<figure class="art-card">${label}<button class="art-open" data-act="open-art" data-id="${a.id}">${framed(a, artImg(a))}</button>
        ${a.caption ? `<figcaption>${esc(a.caption)}</figcaption>` : ''}</figure>`;
    }
    if (['pending', 'working'].includes(a.status) && !stuck) {
      return `<figure class="art-card art-wait">${label}<div class="art-placeholder" role="status">Painting your picture…<br><span class="small muted">This takes about a minute.</span></div></figure>`;
    }
    const why = a.status === 'capped'
      ? (isParent() ? 'Over this month\'s picture limit.' : 'You\'ve collected this month\'s pictures. More next month!')
      : (isParent() ? `This one didn't work${a.error ? ` (${a.error})` : ''}.` : `This picture didn't work out. ${P()} can try again.`);
    return `<figure class="art-card art-wait">${label}<div class="art-placeholder"><span class="small">${esc(why)}</span>
      ${isParent() ? `<button class="btn small" data-act="retry-art" data-id="${a.id}">Try again</button>` : ''}</div></figure>`;
  }).join('')}</div></section>`;
}

function artGallery() {
  const list = readyArt();
  if (!list.length) return '<p class="muted">No pictures yet. Start or finish a book to get one.</p>';
  return `<ul class="art-grid">${list.map((a) => `<li><button class="art-tile" data-act="open-art" data-id="${a.id}">
    ${framed(a, artImg(a))}<span class="tile-title">${esc(a.title)}</span><span class="tile-meta">${MILESTONE[a.milestone]} · ${fmtDate(a.created_at)}</span>
  </button></li>`).join('')}</ul>`;
}

function openArt(id) {
  const a = S.art.find((x) => x.id === id);
  if (!a || !S.artUrls[a.storage_path]) return;
  const b = a.book_id ? bookById(a.book_id) : null;
  openSheet(`<h2 tabindex="-1">${esc(a.title)}</h2>
    <p class="muted small">${MILESTONE[a.milestone]} ${fmtDate(a.created_at)}</p>
    <figure class="art-full">${framed(a, artImg(a, 'art-img-full'))}${a.caption ? `<figcaption>${esc(a.caption)}</figcaption>` : ''}</figure>
    <div class="actions">
      <a class="btn" href="${esc(S.artUrls[a.storage_path])}" download="${esc(a.title.replace(/[^\w ]+/g, '').trim() || 'book')}-${a.milestone}.webp" target="_blank" rel="noopener">Save picture</a>
      ${b && !isParent() ? `<button class="btn ghost" data-act="open-book" data-id="${b.id}">Open the book</button>` : ''}
    </div>`, { label: `Picture for ${a.title}` });
}

/* ============================ fun: goal, badges, series, tropes, quotes, recap ============================ */

const TROPES = [
  'Enemies to lovers', 'Friends to lovers', 'Slow burn', 'Found family', 'Forced proximity', 'Fake dating',
  'Grumpy x sunshine', 'Morally grey', 'Chosen one', 'Love triangle', 'Royalty', 'Fae', 'Dragons', 'Magic school',
  'Heist', 'Mystery', 'Dystopian', 'Romantasy', 'Plot twist', 'Cozy', 'Dark', 'Made me cry', 'Made me laugh',
  "Couldn't put it down", 'Book hangover',
];
const thisYear = () => new Date().getFullYear();
const finishedIn = (y) => S.books.filter((b) => b.reading_status === 'read' && (b.finished_at || '').startsWith(String(y)));
const tagsOf = (bookId) => S.notes[bookId]?.tags || [];
const allTags = () => {
  const n = new Map();
  Object.values(S.notes).forEach((x) => (x.tags || []).forEach((t) => n.set(t, (n.get(t) || 0) + 1)));
  return [...n.entries()].sort((a, b) => b[1] - a[1]);
};
const seriesLine = (b) => (b.series_name ? `${b.series_no ? `Book ${+b.series_no} of ` : ''}${b.series_name}` : '');

// Reading goal strip at the top of My Books.
function goalCard() {
  const y = thisYear();
  const n = finishedIn(y).length;
  const goal = S.me?.reading_goal;
  const earned = earnedBadges().length;
  const badgeBtn = `<button class="btn small ghost" data-act="badges">${icon('crown', 18)} Badges <span class="chip-n">${earned}/${BADGES.length}</span></button>`;
  if (!goal) {
    return `<div class="goal"><div class="goal-text"><strong>${n ? `${plural(n, 'book')} finished in ${y}` : `Your ${y} reading`}</strong>
      <button class="linkish small" data-act="goal">Set a reading goal</button></div>${badgeBtn}</div>`;
  }
  const pct = Math.min(100, Math.round((n / goal) * 100));
  return `<div class="goal"><div class="goal-text">
      <strong>${n} of ${goal} books in ${y}</strong>${n >= goal ? ' <span class="goal-done">Goal reached!</span>' : ''}
      <div class="bar" role="progressbar" aria-label="Reading goal" aria-valuemin="0" aria-valuemax="${goal}" aria-valuenow="${Math.min(n, goal)}"><span style="width:${pct}%"></span></div>
      <button class="linkish small" data-act="goal">Change goal</button>
    </div>${badgeBtn}</div>`;
}

function openGoal() {
  const g = S.me?.reading_goal;
  openSheet(`<h2 tabindex="-1">My ${thisYear()} reading goal</h2>
    <p class="muted">How many books do you want to finish this year? You can change it any time.</p>
    <div class="seg" role="group" aria-label="Quick picks">${[12, 24, 36, 52].map((n) => `<button type="button" data-act="goal-pick" data-v="${n}" aria-pressed="${g === n}">${n}</button>`).join('')}</div>
    <form data-form="goal" class="searchbar" style="margin-top:12px">
      <label for="goal-in" class="sr-only">Books this year</label>
      <input id="goal-in" name="goal" type="number" inputmode="numeric" min="1" max="365" value="${g || ''}" placeholder="Number of books">
      <button class="btn primary" type="submit">Save</button>
    </form>
    ${g ? '<div class="actions"><button class="btn ghost" data-act="goal-clear">No goal this year</button></div>' : ''}`, { label: 'Reading goal' });
}

// Badges: computed from her books, so they can't be faked or lost.
const BADGES = [
  ['trials', 'flag', 'Survived the Trials', 'Broke all three seals on the chest', (c) => c.trials],
  ['first', 'book', 'First Chapter', 'Finish your first book', (c) => c.read >= 1],
  ['five', 'star', 'Apprentice', 'Finish 5 books', (c) => c.read >= 5],
  ['ten', 'flame', 'Kindled', 'Finish 10 books', (c) => c.read >= 10],
  ['twentyfive', 'eye', 'Bookdragon', 'Finish 25 books', (c) => c.read >= 25],
  ['fifty', 'crown', 'Crowned', 'Finish 50 books', (c) => c.read >= 50],
  ['big', 'tower', 'Doorstopper', 'Finish a book with 500+ pages', (c) => c.big],
  ['series', 'rings', 'Saga Sworn', 'Finish 3 books in one series', (c) => c.series >= 3],
  ['goal', 'arrow', 'Oath Kept', "Reach this year's reading goal", (c) => c.goal],
  ['shelf', 'chest', "Dragon's Hoard", 'Own 25 books', (c) => c.own >= 25],
  ['critic', 'quill', 'The Critic', 'Rate 10 books', (c) => c.rated >= 10],
  ['tropes', 'bookmark', 'Trope Scholar', 'Tag books with 8 different tropes', (c) => c.tags >= 8],
  ['quotes', 'quote', 'Silver Tongue', 'Save 10 favorite quotes', (c) => c.quotes >= 10],
  ['art', 'frame', 'Patron of the Arts', 'Collect 10 book pictures', (c) => c.art >= 10],
  ['climb', 'peak', 'First Ascent', 'Win your first book climb', (c) => c.climbs >= 1],
  ['flawless', 'gem', 'Not One Slip', 'Win a climb with no wrong answers', (c) => c.flawless],
  ['summits', 'mountain', 'Summit Seeker', 'Win the summit climb of 5 books', (c) => c.summits >= 5],
  ['dnf', 'door', 'Not My Kingdom', "Put down a book that wasn't for you", (c) => c.dnf],
  ['delivery', 'letter', 'Royal Courier', 'Get 5 books you asked for', (c) => c.arrived >= 5],
];
function badgeCtx() {
  const read = S.books.filter((b) => b.reading_status === 'read');
  const perSeries = {};
  read.forEach((b) => { if (b.series_name) perSeries[b.series_name] = (perSeries[b.series_name] || 0) + 1; });
  const notes = Object.values(S.notes);
  const goal = S.me?.reading_goal;
  return {
    read: read.length,
    own: S.books.filter((b) => b.shelf === 'own').length,
    rated: notes.filter((n) => n.rating).length,
    tags: new Set(notes.flatMap((n) => n.tags || [])).size,
    quotes: S.quotes.length,
    art: S.art.filter((a) => a.status === 'ready' && a.book_id).length,
    dnf: S.books.some((b) => b.reading_status === 'dnf'),
    big: read.some((b) => (b.pages || 0) >= 500),
    series: Math.max(0, ...Object.values(perSeries)),
    goal: !!goal && finishedIn(thisYear()).length >= goal,
    arrived: S.requests.filter((r) => r.status === 'arrived').length,
    trials: !!S.me?.welcome_seen_at,
    climbs: Object.values(S.qprog).filter((p) => p.wins).length,
    flawless: Object.values(S.qprog).some((p) => p.wins && p.best_slips === 0),
    summits: S.quizzes.filter((q) => q.part === 'summit' && quizWon(q)).length,
  };
}
function earnedBadges() {
  if (isParent()) return [];
  const c = badgeCtx();
  return BADGES.filter((b) => b[4](c)).map((b) => b[0]);
}
// Celebrate newly earned badges (remembered per device; the first visit just records them).
function checkBadges() {
  if (!S.me || isParent()) return;
  const key = `bn-badges-${S.me.id}`;
  const now = earnedBadges();
  const seen = localStorage.getItem(key);
  localStorage.setItem(key, JSON.stringify(now));
  if (seen === null) return;
  const prev = new Set(JSON.parse(seen));
  const fresh = BADGES.filter((b) => now.includes(b[0]) && !prev.has(b[0]));
  if (fresh.length) setTimeout(() => toast(`Badge earned: ${fresh.map((b) => b[2]).join(', ')}`), 600);
}
function openBadges() {
  const got = new Set(earnedBadges());
  openSheet(`<h2 tabindex="-1">My badges <span class="count">${got.size}/${BADGES.length}</span></h2>
    <ul class="badges">${BADGES.map(([id, ic, name, desc]) => `<li class="badge-card ${got.has(id) ? 'earned' : 'locked'}">
      <span class="badge-icon">${icon(ic, 30)}</span><strong>${esc(name)}</strong><span class="small">${esc(desc)}</span>
      <span class="sr-only">${got.has(id) ? 'Earned' : 'Not yet'}</span>
      ${id === 'trials' && got.has(id) ? '<button class="btn small ghost" data-act="replay-trials">Replay</button>' : ''}</li>`).join('')}</ul>
    ${pastRecaps()}`, { label: 'Badges' });
}

// "Up next" in her series: the next book, when she's read this one and doesn't have the next yet.
function nextUp() {
  const have = new Set(S.books.map((b) => norm(b.title)));
  const seen = new Set();
  return S.books.filter((b) => b.reading_status === 'read' && b.next_title && !have.has(norm(b.next_title)))
    .filter((b) => { const k = norm(b.next_title); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort((a, b) => (b.finished_at || '').localeCompare(a.finished_at || ''));
}
const nextCard = (b) => `<div class="next-card">
    <div><span class="small muted">Next in ${esc(b.series_name || 'the series')}</span><br><strong>${esc(b.next_title)}</strong>${b.next_author ? ` <span class="small">by ${esc(b.next_author)}</span>` : ''}</div>
    <button class="btn small primary" data-act="find-next" data-title="${esc(b.next_title)}" data-author="${esc(b.next_author || '')}">Find it</button>
  </div>`;

// A favorite quote on My Books, a different one each day.
function quoteCard() {
  if (!S.quotes.length) return '';
  const day = Math.floor(Date.now() / 864e5);
  const q = S.quotes[day % S.quotes.length];
  const b = bookById(q.book_id);
  return `<figure class="quote-card"><blockquote>“${esc(q.body)}”</blockquote>
    <figcaption>${b ? `<button class="linkish small" data-act="open-book" data-id="${b.id}">${esc(b.title)}</button>` : ''}${q.page ? ` <span class="small muted">p. ${q.page}</span>` : ''}</figcaption></figure>`;
}

function tagSection(bookId) {
  const mine = tagsOf(bookId);
  const custom = allTags().map(([t]) => t).filter((t) => !TROPES.includes(t));
  const opts = [...new Set([...mine, ...TROPES, ...custom])];
  return `<div class="field"><span class="label" id="tags-label">Tropes &amp; feelings <span class="muted">(only you can see these)</span></span>
    <div class="tag-pick" role="group" aria-labelledby="tags-label">${opts.map((t) => `<button type="button" class="chip" data-act="tag" data-tag="${esc(t)}" aria-pressed="${mine.includes(t)}">${esc(t)}</button>`).join('')}</div>
    <form data-form="add-tag" class="mini-form"><label for="new-tag" class="sr-only">Add your own</label>
      <input id="new-tag" name="tag" maxlength="40" placeholder="Add your own…" autocomplete="off"><button class="btn small" type="submit">Add</button></form>
  </div>`;
}

function quoteSection(bookId) {
  const list = S.quotes.filter((q) => q.book_id === bookId);
  return `<section class="quotes"><h3>Favorite quotes</h3>
    ${list.length ? `<ul class="quote-list">${list.map((q) => `<li><blockquote>“${esc(q.body)}”</blockquote>
      <span class="small muted">${q.page ? `p. ${q.page}` : ''}</span>
      <button class="btn small ghost" data-act="del-quote" data-id="${q.id}" data-confirm="Tap again to delete" aria-label="Delete quote">Delete</button></li>`).join('')}</ul>` : ''}
    <form data-form="quote" class="stack">
      <label class="field"><span class="label">Save a line you love</span><textarea name="body" rows="2" maxlength="800" required></textarea></label>
      <div class="mini-form"><label class="sr-only" for="q-page">Page</label><input id="q-page" name="page" type="number" inputmode="numeric" min="1" max="5000" placeholder="Page (optional)">
      <button class="btn small" type="submit">Save quote</button></div>
    </form></section>`;
}

// Year in books: Dec 20 to Jan 31, for the year that's ending.
function recapWindowYear(d = new Date()) {
  if (d.getMonth() === 11 && d.getDate() >= 20) return d.getFullYear();
  if (d.getMonth() === 0) return d.getFullYear() - 1;
  return null;
}
function recapBanner() {
  const y = recapWindowYear();
  if (!y) return '';
  const have = S.recaps.some((r) => r.year === y);
  if (!have && !finishedIn(y).length) return '';
  return `<button class="recap-banner" data-act="recap" data-year="${y}">${icon('moon', 30)} <span><strong>Your ${y} in books</strong><br><span class="small">${have ? 'Open your recap' : 'Your year, written up. Tap to open.'}</span></span></button>`;
}
function pastRecaps() {
  const list = S.recaps.filter((r) => r.year !== recapWindowYear());
  if (!list.length) return '';
  return `<section class="group"><h3>My years in books</h3><div class="decide">${list.map((r) => `<button class="btn small" data-act="recap" data-year="${r.year}">${r.year}</button>`).join('')}</div></section>`;
}
async function openRecap(year) {
  let r = S.recaps.find((x) => x.year === year);
  if (!r) {
    openSheet(`<h2 tabindex="-1">Your ${year} in books</h2><div class="art-placeholder" role="status" style="aspect-ratio:auto;padding:40px 12px">Writing your recap…<br><span class="small muted">This takes a few seconds.</span></div>`, { label: `Your ${year} in books` });
    try {
      r = await db.makeRecap();
      S.recaps = [r, ...S.recaps.filter((x) => x.year !== r.year)];
    } catch (e) {
      const m = String(e?.message || '');
      sheetBody.innerHTML = `<h2 tabindex="-1">Your ${year} in books</h2><p>${m.includes('nothing_yet') ? `Finish a book in ${year} and your recap will be ready.` : m.includes('not_yet') ? 'Recaps open on December 20th.' : "Couldn't make your recap right now. Try again in a bit."}</p>`;
      return;
    }
    if (!sheet.open) return;
  }
  const st = r.stats || {};
  const tiles = [
    [st.books_read, st.books_read === 1 ? 'book finished' : 'books finished'],
    st.pages ? [Number(st.pages).toLocaleString(), 'pages'] : null,
    st.top_tropes?.[0] ? [st.top_tropes[0].tag, 'top trope'] : null,
    st.average_rating ? [`${st.average_rating}★`, 'average rating'] : null,
    st.pictures ? [st.pictures, st.pictures === 1 ? 'picture' : 'pictures'] : null,
    st.quotes_saved ? [st.quotes_saved, st.quotes_saved === 1 ? 'quote saved' : 'quotes saved'] : null,
  ].filter(Boolean);
  const art = readyArt().filter((a) => a.created_at.startsWith(String(r.year))).slice(0, 9);
  const html = `<p class="recap-year">${r.year} in books</p>
    <h2 tabindex="-1" class="recap-headline">${esc(r.headline || `Your ${r.year} in books`)}</h2>
    <ul class="tiles">${tiles.map(([v, l]) => `<li><strong>${esc(v)}</strong><span>${esc(l)}</span></li>`).join('')}</ul>
    ${String(r.summary || '').split(/\n\s*\n/).map((p) => `<p>${esc(p)}</p>`).join('')}
    ${st.five_stars?.length ? `<p class="small"><strong>Five stars:</strong> ${st.five_stars.map(esc).join(', ')}</p>` : ''}
    ${art.length ? `<div class="collage">${art.map((a) => artImg(a)).join('')}</div>` : ''}
    ${st.books?.length ? `<h3>Everything you finished</h3><ol class="recap-books">${st.books.map((b) => `<li>${esc(b.title)}${b.author ? ` <span class="small muted">${esc(b.author)}</span>` : ''}${b.rating ? ` <span class="small">${'★'.repeat(b.rating)}</span>` : ''}</li>`).join('')}</ol>` : ''}`;
  if (sheet.open && sheetBody.querySelector('h2')?.textContent.includes(String(r.year))) { sheetBody.innerHTML = html; sheetBody.querySelector('h2')?.focus(); }
  else openSheet(html, { label: `Your ${r.year} in books` });
}

// Dad's book money: the total he set, less the prices of asks he's ordered since.
const money = (n) => `$${Number.isInteger(n) ? n : n.toFixed(2)}`;
function purse() {
  const p = S.profiles.find((x) => x.role === 'parent');
  if (p?.purse_total == null) return null;
  const total = Number(p.purse_total);
  const since = p.purse_start ? new Date(p.purse_start).getTime() : 0;
  const counted = S.requests.filter((r) => ['ordered', 'arrived'].includes(r.status) && r.price != null
    && (!r.ordered_at || new Date(r.ordered_at).getTime() >= since));
  const spent = Math.round(counted.reduce((n, r) => n + Number(r.price), 0) * 100) / 100;
  return { total, spent, left: Math.round((total - spent) * 100) / 100, count: counted.length };
}
function purseCard() {
  const pu = purse();
  if (!pu) return '';
  const pct = pu.total ? Math.max(0, Math.min(100, Math.round((pu.left / pu.total) * 100))) : 0;
  const who = isParent() ? `${esc(R())}'s book purse` : 'Your book purse';
  let sub = '';
  if (pu.left <= 0) sub = isParent() ? (pu.left < 0 ? `Over by ${money(-pu.left)}.` : 'All spent.') : `It's all spent. You can still ask ${esc(P())}!`;
  else if (!isParent() && pu.count) sub = `${plural(pu.count, 'book')} ordered so far.`;
  return `<section class="purse-card">
    <span class="purse-icon">${icon('purse', 30)}</span>
    <div class="purse-text"><span class="eyebrow">${who}</span>
      <p><strong>${money(Math.max(0, pu.left))}</strong> left <span class="muted">of ${money(pu.total)}</span></p>
      <div class="bar" role="progressbar" aria-label="Book money left" aria-valuemin="0" aria-valuemax="${pu.total}" aria-valuenow="${Math.max(0, pu.left)}"><span style="width:${pct}%"></span></div>
      ${sub ? `<span class="small muted">${sub}</span>` : ''}
    </div></section>`;
}

// The Christmas opening: plays once, the first time she opens Book Nook.
function playOpening(preview = false, replay = false) {
  const reader = S.profiles.find((p) => p.role === 'reader');
  const parent = S.profiles.find((p) => p.role === 'parent');
  const pu = purse();
  playIntro({
    name: reader?.display_name || 'there', from: P(), note: parent?.welcome_note || '',
    word: parent?.puzzle_word, riddle: parent?.puzzle_riddle,
    purse: pu ? { total: pu.total } : null, holidays: isHolidays(), preview: preview || replay,
    barLabel: replay ? 'Replay' : 'Preview',
    onDone: (completed) => {
      if (replay) return;
      if (!preview) { markWelcome(); checkBadges(); }
      if (completed) showWelcome(preview, true);
    },
  });
}

// The one-time welcome (the parent can preview it, and reset it).
function isHolidays(d = new Date()) { return (d.getMonth() === 11 && d.getDate() >= 15) || (d.getMonth() === 0 && d.getDate() <= 6); }
function showWelcome(preview = false, afterIntro = false) {
  const reader = S.profiles.find((p) => p.role === 'reader');
  const parent = S.profiles.find((p) => p.role === 'parent');
  const note = parent?.welcome_note;
  const name = reader?.display_name || 'there';
  const waiting = S.art.some((a) => a.status === 'ready' && !a.book_id);
  openSheet(`<div class="welcome">
    <div class="welcome-art">${crest(88)}</div>
    <h2 tabindex="-1">${afterIntro ? 'Your shelves await' : isHolidays() ? `Merry Christmas, ${esc(name)}!` : `Welcome, ${esc(name)}!`}</h2>
    <p>Book Nook is all yours: a place for your books, your wishlist, and a quick way to ask ${esc(P())} for the next one.</p>
    ${note && !afterIntro ? `<blockquote class="note-from welcome-note">${esc(note).replace(/\n/g, '<br>')}<br><span class="small">— ${esc(P())}</span></blockquote>` : ''}
    <ul class="welcome-list">
      <li>${icon('barcode')} Scan the barcodes on your books to fill your shelves fast.</li>
      <li>${icon('letter')} Ask ${esc(P())} for a book, hardcover or paperback.</li>
      <li>${icon('frame')} Start or finish a book and a painting of it appears.</li>
      <li>${icon('peak')} Race a rival up the mountain with questions about each book you read.</li>
      <li>${icon('crown')} Set a goal, tag your tropes, keep your favorite lines, earn badges.</li>
    </ul>
    ${waiting ? `<p class="hint welcome-hint">One secret: add your favorite book and mark it <strong>Read</strong>. Something is waiting for you.</p>` : ''}
    <button class="btn primary big" data-act="${preview ? 'close-sheet' : 'welcome-done'}">${preview ? 'Close preview' : "Let's go!"}</button>
  </div>`, { label: 'Welcome', onClose: preview ? null : () => markWelcome() });
}
function markWelcome() {
  if (!S.me || S.me.welcome_seen_at) return;
  S.me.welcome_seen_at = new Date().toISOString();
  db.markWelcomeSeen().catch((e) => console.warn('welcome', e));
}

// Dad's secret surprises.
const openSurprise = (bookId) => S.surprises.find((x) => x.book_id === bookId && !x.given_at);
function surpriseBox(b) {
  if (!isParent() || !b.id) return '';
  const s = openSurprise(b.id);
  if (s) {
    return `<section class="surprise-box"><h3>${icon('gift', 20)} Secret surprise</h3>
      <p class="small">You bought this${s.format ? ` in ${s.format}` : ''}${s.occasion ? ` for <strong>${esc(s.occasion)}</strong>` : ''}. ${esc(R())} can't see this.</p>
      ${s.note ? `<p class="small muted">${esc(s.note)}</p>` : ''}
      <div class="decide"><button class="btn primary" data-act="surprise-give" data-id="${s.id}" data-confirm="Tap again: it goes on her shelf">I gave it to her</button>
      <button class="btn ghost" data-act="surprise-undo" data-id="${s.id}" data-confirm="Tap again to undo">Undo</button></div></section>`;
  }
  if (b.shelf !== 'want') return '';
  return `<section class="surprise-box"><h3>${icon('gift', 20)} Buying it as a surprise?</h3>
    <p class="small">Mark it here so you remember. It stays on ${esc(R())}'s wishlist and she sees nothing.</p>
    <form data-form="surprise" data-id="${b.id}" class="stack">
      <label class="field"><span class="label">For</span><input name="occasion" maxlength="100" placeholder="Birthday, Easter, just because…"></label>
      <div class="seg" role="radiogroup" aria-label="Format">${['hardcover', 'paperback'].map((f) => `<label class="radio-pill"><input type="radio" name="format" value="${f}"> ${FMT[f]}</label>`).join('')}</div>
      <label class="field"><span class="label">Note to yourself <span class="muted">(optional)</span></span><input name="note" maxlength="500" placeholder="Hidden in the closet"></label>
      <button class="btn" type="submit">Mark as secretly bought</button>
    </form></section>`;
}
function surprisesSection() {
  const open = S.surprises.filter((x) => !x.given_at);
  const given = S.surprises.filter((x) => x.given_at).slice(0, 5);
  if (!open.length && !given.length) return '';
  return `<section class="group"><h3>${icon('gift', 18)} Surprises <span class="count">${open.length}</span></h3>
    <p class="muted small">Only you can see these.</p>
    ${open.length ? `<ul class="rows">${open.map((x) => `<li class="row">${cover(x, 's')}<div class="row-main">
      <button class="linkish row-title" data-act="open-book" data-id="${x.book_id || ''}">${esc(x.title)}</button>
      <span class="muted small">${esc([x.occasion, x.format && FMT[x.format]].filter(Boolean).join(' · '))}</span>
      <div class="card-actions"><button class="btn small primary" data-act="surprise-give" data-id="${x.id}" data-confirm="Tap again: it goes on her shelf">Gave it</button></div></div></li>`).join('')}</ul>` : ''}
    ${given.length ? `<p class="small muted">Given: ${given.map((x) => `${esc(x.title)} (${fmtDate(x.given_at)})`).join(', ')}</p>` : ''}
  </section>`;
}

/* ============================ reader: My Books ============================ */

const LIB_FILTERS = [
  ['all', 'All', () => true],
  ['reading', 'Reading', (b) => b.reading_status === 'reading'],
  ['own', 'Own', (b) => b.shelf === 'own'],
  ['read', 'Read', (b) => b.reading_status === 'read'],
  ['dnf', 'Did not finish', (b) => b.reading_status === 'dnf'],
  ['borrowed', 'Borrowed', (b) => b.shelf === 'borrowed'],
];

function renderLibrary() {
  const lib = S.books.filter((b) => b.shelf !== 'want');
  if (!lib.length) {
    return `<section class="empty">
      <h2>Your shelves are waiting</h2>
      <p>Scan the barcodes on the books you already own and they'll line up here.</p>
      <button class="btn primary big" data-act="scan" data-mode="shelf">Scan my shelf</button>
      <button class="btn" data-act="tab" data-tab="add">Search for a book</button>
    </section>`;
  }
  const artN = readyArt().length;
  if (S.libFilter === 'art' && !artN) S.libFilter = 'all';
  const [, , test] = LIB_FILTERS.find(([id]) => id === S.libFilter) || LIB_FILTERS[0];
  const tags = allTags();
  if (S.tagFilter && !tags.some(([t]) => t === S.tagFilter)) S.tagFilter = null;
  const list = lib.filter(test).filter((b) => !S.tagFilter || tagsOf(b.id).includes(S.tagFilter));
  const ups = nextUp().slice(0, 3);
  const reading = lib.filter((b) => b.reading_status === 'reading');
  return `
    <h2 class="page-title">My Books <span class="count">${lib.length}</span></h2>
    ${recapBanner()}
    ${goalCard()}
    ${S.libFilter === 'all' && !S.tagFilter ? climbCard() : ''}
    ${S.libFilter === 'all' && !S.tagFilter ? quoteCard() : ''}
    ${ups.length && S.libFilter === 'all' && !S.tagFilter ? `<section class="up-next"><h3>Next in the series</h3>${ups.map(nextCard).join('')}</section>` : ''}
    ${reading.length && S.libFilter === 'all' ? `<p class="now-reading"><span class="eyebrow">Currently reading</span> ${reading.map((b) => `<button class="linkish" data-act="open-book" data-id="${b.id}">${esc(b.title)}</button>`).join(', ')}</p>` : ''}
    <div class="chips" role="group" aria-label="Show">
      ${LIB_FILTERS.map(([id, label, t]) => {
        const n = lib.filter(t).length;
        if (id !== 'all' && !n) return '';
        return `<button class="chip" data-act="lib-filter" data-f="${id}" aria-pressed="${S.libFilter === id}">${label} <span class="chip-n">${n}</span></button>`;
      }).join('')}
      ${artN ? `<button class="chip" data-act="lib-filter" data-f="art" aria-pressed="${S.libFilter === 'art'}">Art <span class="chip-n">${artN}</span></button>` : ''}
    </div>
    ${tags.length && S.libFilter !== 'art' ? `<div class="chips tag-chips" role="group" aria-label="Tropes">${tags.slice(0, 15).map(([t, n]) => `<button class="chip chip-tag" data-act="tag-filter" data-tag="${esc(t)}" aria-pressed="${S.tagFilter === t}">${esc(t)} <span class="chip-n">${n}</span></button>`).join('')}</div>` : ''}
    ${S.libFilter === 'art' ? artGallery() : list.length ? `<ul class="grid">${list.map(tile).join('')}</ul>` : '<p class="muted">No books here yet.</p>'}
    <div class="below"><button class="btn" data-act="scan" data-mode="shelf">Scan more of my shelf</button></div>`;
}

function tile(b) {
  const tags = [
    b.reading_status === 'reading' ? 'Reading' : b.reading_status === 'read' ? 'Read' : b.reading_status === 'dnf' ? 'DNF' : '',
    b.shelf === 'borrowed' ? 'Borrowed' : b.format ? FMT[b.format] : '',
  ].filter(Boolean);
  return `<li><button class="tile" data-act="open-book" data-id="${b.id}">
    ${summitWon(b.id) ? `<span class="tile-cover">${cover(b)}<span class="tile-peak" title="Summit reached">${icon('peak', 18)}<span class="sr-only">Summit reached</span></span></span>` : cover(b)}
    <span class="tile-title">${esc(b.title)}</span>
    <span class="tile-meta">${esc(tags.join(' · '))}</span>
  </button></li>`;
}

/* ============================ reader: Wishlist ============================ */

function renderWishlist() {
  const list = S.books.filter((b) => b.shelf === 'want');
  if (!list.length) {
    return `<section class="empty">
      <h2>Nothing on your wishlist yet</h2>
      <p>Save books you want here. When you're ready for one, ask ${esc(P())} to buy it.</p>
      <button class="btn primary big" data-act="tab" data-tab="add">Find a book</button>
    </section>`;
  }
  return `<h2 class="page-title">Wishlist <span class="count">${list.length}</span></h2>
    <ul class="rows">${list.map((b) => {
      const r = openRequestFor(b.id);
      return `<li class="row">
        ${cover(b, 's')}
        <div class="row-main">
          <button class="linkish row-title" data-act="open-book" data-id="${b.id}">${esc(b.title)}</button>
          <span class="muted small">${esc((b.authors || []).join(', '))}</span>
          ${r ? pill(r.status) : ''}
        </div>
        ${r ? '' : `<button class="btn small primary" data-act="ask" data-id="${b.id}">Ask ${esc(P())}</button>`}
      </li>`;
    }).join('')}</ul>`;
}

/* ============================ reader: Asks ============================ */

function renderRequests() {
  const groups = [
    [`Waiting on ${P()}`, ['pending', 'talk', 'not_now']],
    ['Coming your way', ['approved', 'ordered']],
    ['Earlier', ['arrived', 'declined', 'cancelled']],
  ];
  if (!S.requests.length) {
    return `${purseCard()}<section class="empty">
      <h2>No asks yet</h2>
      <p>Find a book, tap <strong>Ask ${esc(P())}</strong>, and pick hardcover or paperback. You'll see ${esc(P())}'s answer here.</p>
      <button class="btn primary big" data-act="tab" data-tab="add">Find a book</button>
    </section>`;
  }
  return `<h2 class="page-title">My asks</h2>${purseCard()}` + groups.map(([title, sts]) => {
    let list = S.requests.filter((r) => sts.includes(r.status));
    if (title === 'Earlier') list = list.slice(0, 20);
    if (!list.length) return '';
    return `<section class="group"><h3>${esc(title)}</h3><ul class="cards">${list.map(readerCard).join('')}</ul></section>`;
  }).join('');
}

function readerCard(r) {
  const b = bookById(r.book_id) || { title: 'Removed book', authors: [] };
  let actions = '';
  if (r.status === 'pending') actions = `<button class="btn small ghost" data-act="req-status" data-id="${r.id}" data-status="cancelled" data-confirm="Tap again to cancel">Cancel ask</button>`;
  if (['talk', 'not_now'].includes(r.status)) {
    actions = `<button class="btn small" data-act="req-status" data-id="${r.id}" data-status="pending">Ask again</button>
      <button class="btn small ghost" data-act="req-status" data-id="${r.id}" data-status="cancelled" data-confirm="Tap again to cancel">Cancel</button>`;
  }
  if (['approved', 'ordered'].includes(r.status)) actions = `<button class="btn small primary" data-act="req-status" data-id="${r.id}" data-status="arrived">Got it!</button>`;
  return `<li class="card">
    ${cover(b, 's')}
    <div class="card-main">
      <button class="linkish row-title" data-act="open-book" data-id="${b.id || ''}">${esc(b.title)}</button>
      <span class="muted small">${esc(FMT[r.format_pref])} · asked ${fmtDate(r.created_at)}</span>
      ${pill(r.status)}
      ${r.status === 'ordered' && r.eta ? `<span class="small">Arriving around ${fmtDate(r.eta)}</span>` : ''}
      ${r.parent_note ? `<blockquote class="note-from">${esc(P())}: “${esc(r.parent_note)}”</blockquote>` : ''}
      ${actions ? `<div class="card-actions">${actions}</div>` : ''}
    </div>
  </li>`;
}

/* ============================ reader: Add ============================ */

function renderAdd() {
  const results = S.results || [];
  return `<h2 class="page-title">Add a book</h2>
    <form data-form="search" class="searchbar" role="search">
      <label for="q" class="sr-only">Title, author, ISBN or link</label>
      <input id="q" name="q" type="search" value="${esc(S.query)}" placeholder="Title, author, ISBN, or paste a link" autocomplete="off" enterkeyhint="search">
      <button class="btn primary" type="submit">Search</button>
    </form>
    <div class="scan-row">
      <button class="btn" data-act="scan" data-mode="one">Scan a barcode</button>
      <button class="btn" data-act="scan" data-mode="shelf">Scan my shelf</button>
    </div>
    <p class="hint">Found a book on Amazon, TikTok, Goodreads, or anywhere else? Tap <strong>Share</strong> and choose <strong>Book Nook</strong>.</p>
    <div id="add-msg" class="add-msg" aria-live="polite">${esc(S.addMsg)}</div>
    ${results.length ? `<ul class="rows results">${results.map((b, i) => {
      const ex = findExisting(b);
      const tag = ex ? (ex.shelf === 'want' ? 'On your wishlist' : 'In your books') : '';
      return `<li class="row">
        ${cover(b, 's')}
        <div class="row-main">
          <button class="linkish row-title" data-act="open-result" data-i="${i}">${esc(b.title)}</button>
          <span class="muted small">${esc([(b.authors || []).slice(0, 2).join(', '), b.year].filter(Boolean).join(' · '))}</span>
          ${tag ? `<span class="tag">${tag}</span>` : ''}
        </div>
      </li>`;
    }).join('')}</ul>` : ''}`;
}

function setAddMsg(m) {
  S.addMsg = m;
  const el = $('#add-msg');
  if (el) el.textContent = m; else render();
}

async function runQuery(raw) {
  const q = String(raw || '').trim();
  if (!q) return;
  S.query = q;
  const url = B.findUrl(q);
  if (url) return handleShared({ url, text: q });
  const isbn = /^[\d\s-]{9,17}[\dXx]$/.test(q) ? B.toIsbn13(q) : null;
  if (isbn) return openIsbn(isbn);
  await search(q);
}

async function search(q, note = '') {
  S.query = q;
  S.results = null;
  S.addMsg = note ? `${note} Searching…` : 'Searching…';
  render();
  const res = await B.searchBooks(q);
  S.results = res;
  S.addMsg = res.length ? note : "No books found. Try fewer words, or just the author's last name.";
  if (S.tab === 'add') render();
}

async function openIsbn(isbn) {
  setAddMsg('Looking up that book…');
  const known = S.books.find((b) => b.isbn13 === isbn);
  if (known) { setAddMsg(''); return openBook(known); }
  const b = await B.lookupIsbn(isbn);
  if (!b) { setAddMsg(`Couldn't find ISBN ${isbn}. Try searching for the title instead.`); return; }
  setAddMsg('');
  openBook(b);
}

/** Text/links from Android's Share menu or pasted into search. */
async function handleShared(sh) {
  if (S.tab !== 'add') go('add');
  const url = sh.url || B.findUrl(sh.text, sh.title);
  const fallback = B.textToQuery(sh.title, sh.text);
  setAddMsg('Reading the link…');
  let p = url ? B.parseLink(url) : {};
  if (p.resolve) {
    const r = await db.resolveLink(url);
    if (r.isbn13) p = { isbn13: r.isbn13 };
    else if (r.final_url) {
      const p2 = B.parseLink(r.final_url);
      p = { ...p2, query: p2.query || p.query || B.textToQuery(r.title) };
    }
  }
  if (p.isbn13) return openIsbn(p.isbn13);
  const q = (p.query || fallback || '').trim();
  const note = p.kindle ? 'That link was for an e-book, so here are the print versions.' : '';
  if (q) return search(q, note);
  S.query = '';
  setAddMsg("Couldn't tell which book that link was for. Search for the title below.");
}

/* ============================ book sheet ============================ */

function seg(field, value, opts) {
  return `<div class="seg" role="group">${opts.map(([v, label]) => `
    <button type="button" data-act="set-book" data-field="${field}" data-v="${v}" aria-pressed="${value === v}">${label}</button>`).join('')}</div>`;
}

function bookHead(b) {
  const meta = [b.year, b.pages ? `${b.pages} pages` : '', b.shelf && b.shelf !== 'want' && b.format ? FMT[b.format] : ''].filter(Boolean).join(' · ');
  const ser = seriesLine(b);
  return `<div class="detail-head">
    ${cover(b, 'l')}
    <div>
      <h2 tabindex="-1">${esc(b.title)}</h2>
      <p class="muted">${esc((b.authors || []).join(', '))}</p>
      ${ser ? `<p class="small series-line">${esc(ser)}</p>` : ''}
      <p class="muted small" id="book-meta">${esc(meta)}</p>
    </div>
  </div>`;
}

function openBook(input) {
  const existing = input.id ? bookById(input.id) || input : findExisting(input);
  const b = existing || input;
  S.sheetBook = b;
  const token = {};
  const r = existing ? openRequestFor(existing.id) : null;
  let body = bookHead(b);
  if (existing) body += `<div id="art-slot">${artCards(existing.id)}</div><div id="climb-slot">${climbSection(b)}</div>`;
  if (existing && !isParent() && b.reading_status === 'read' && nextUp().some((x) => x.id === b.id)) body += nextCard(b);
  if (r) body += `<div class="req-banner">${pill(r.status)} <span class="small">${esc(FMT[r.format_pref])} · asked ${fmtDate(r.created_at)}</span></div>`;

  if (isParent()) {
    if (r) body += `<div class="actions"><button class="btn primary" data-act="review" data-id="${r.id}">Open the request</button></div>`;
    if (existing) body += surpriseBox(existing);
  } else if (existing) {
    body += `
      <div class="field"><span class="label">Where is it?</span>${seg('shelf', b.shelf, [['own', 'I own it'], ['want', 'Wishlist'], ['borrowed', 'Borrowed']])}</div>
      ${b.shelf === 'own' ? `<div class="field"><span class="label">My copy is</span>${seg('format', b.format, [['hardcover', 'Hardcover'], ['paperback', 'Paperback']])}</div>` : ''}
      <div class="field"><span class="label">Reading</span>${seg('reading_status', b.reading_status, [['none', 'Not started'], ['reading', 'Reading'], ['read', 'Read'], ['dnf', 'Did not finish']])}
        ${!isDemo && !artFor(b.id).length ? '<span class="hint small">Start or finish this book and you\'ll get a picture made just for it.</span>' : ''}</div>
      <div class="field">
        <span class="label" id="rating-label">My rating</span>
        <div class="rating-row">
          <div class="stars" role="group" aria-labelledby="rating-label">${[1, 2, 3, 4, 5].map((n) => `<button type="button" class="star" data-act="rate" data-v="${n}" aria-label="${plural(n, 'star')}" aria-pressed="false">★</button>`).join('')}</div>
          <button type="button" class="btn small fav" data-act="fav" aria-pressed="false">${icon('heart', 18)} Favorite</button>
        </div>
      </div>
      <label class="field"><span class="label">Private note <span class="muted">(only you can see this)</span></span>
        <textarea id="book-note" rows="3" maxlength="2000" placeholder="Thoughts, who recommended it…"></textarea></label>
      <div id="tag-slot">${tagSection(b.id)}</div>
      <div id="quote-slot">${quoteSection(b.id)}</div>
      <div class="actions">
        ${!r ? `<button class="btn primary" data-act="ask" data-id="${b.id}">Ask ${esc(P())} to buy it</button>` : ''}
        <button class="btn ghost danger" data-act="remove-book" data-id="${b.id}" data-confirm="Tap again to remove">Remove</button>
      </div>`;
  } else {
    body += `
      <div class="actions stack">
        <button class="btn primary big" data-act="ask-new">Ask ${esc(P())} to buy it</button>
        <button class="btn" data-act="add-new" data-shelf="want">Add to my wishlist</button>
        <div class="field"><span class="label">Already have it?</span>
          <div class="seg" role="group">
            <button type="button" data-act="add-new" data-shelf="own" data-format="hardcover">I own the hardcover</button>
            <button type="button" data-act="add-new" data-shelf="own" data-format="paperback">I own the paperback</button>
          </div>
        </div>
        <button class="btn ghost" data-act="add-new" data-shelf="borrowed">I'm reading a borrowed copy</button>
      </div>`;
  }
  body += `<section class="about"><h3>About this book</h3><div id="desc" class="desc muted">Loading description…</div><div id="subjects" class="subjects"></div></section>`;

  openSheet(body, { label: b.title });
  sheet._token = token;
  B.bookDetails(b).then((d) => {
    if (sheet._token !== token) return;
    $('#desc').textContent = d.description || 'No description available.';
    $('#desc').classList.remove('muted');
    $('#subjects').innerHTML = d.subjects.map((s) => `<span class="tag">${esc(s)}</span>`).join('');
    if (d.pages && !b.pages) {
      b.pages = d.pages;
      const meta = $('#book-meta');
      if (meta && !/pages/.test(meta.textContent)) meta.textContent = [meta.textContent, `${d.pages} pages`].filter(Boolean).join(' · ');
    }
  });
  if (existing && !isParent()) {
    db.note(b.id).then((n) => {
      if (sheet._token !== token) return;
      paintNote(n || {});
      S.note = n || {};
    });
  }
}

function paintNote(n) {
  sheetBody.querySelectorAll('.star').forEach((s) => s.setAttribute('aria-pressed', String(+s.dataset.v <= (n.rating || 0))));
  const fav = $('.fav', sheetBody); if (fav) fav.setAttribute('aria-pressed', String(!!n.favorite));
  const ta = $('#book-note'); if (ta && n.note) ta.value = n.note;
}

function bookRow(b, patch) {
  return {
    work_key: b.work_key || null, isbn13: b.isbn13 || null, title: b.title, authors: b.authors || [],
    cover_url: b.cover_url || null, year: b.year || null, pages: b.pages || null, format: b.format || null,
    shelf: 'want', reading_status: 'none', ...patch,
  };
}
async function saveNewBook(b, patch) {
  const saved = await db.addBook(bookRow(b, patch));
  S.books.unshift(saved);
  return saved;
}

/* ============================ ask sheet ============================ */

function openAsk(b) {
  S.sheetBook = b;
  S.askEds = null;
  const owned = sameAuthorOwned(b);
  const counts = formatCounts(owned);
  const major = majorityFormat(counts);
  const def = major || (b.format && b.shelf !== 'own' ? b.format : 'either');
  const token = {};
  openSheet(`
    <h2 tabindex="-1">Ask ${esc(P())} for <em>${esc(b.title)}</em></h2>
    <form data-form="ask" class="stack">
      <fieldset class="choices">
        <legend>Which kind?</legend>
        ${['hardcover', 'paperback', 'either'].map((f) => `
          <label class="choice">
            <input type="radio" name="format" value="${f}" ${f === def ? 'checked' : ''}>
            <span class="choice-body"><strong>${FMT[f]}</strong>
              <small id="avail-${f}">${f === 'either' ? `Whichever is easier for ${esc(P())}` : 'Checking…'}</small></span>
          </label>`).join('')}
      </fieldset>
      <p id="match-hint" class="hint" aria-live="polite"></p>
      <fieldset class="choices inline">
        <legend>How much do you want it?</legend>
        ${[1, 2, 3].map((u) => `<label class="choice"><input type="radio" name="urgency" value="${u}" ${u === 1 ? 'checked' : ''}><span class="choice-body"><strong>${URGENCY[u]}</strong></span></label>`).join('')}
      </fieldset>
      <label class="field"><span class="label">Note for ${esc(P())} <span class="muted">(optional)</span></span>
        <textarea name="note" rows="3" maxlength="500" placeholder="e.g. It's for book club on Friday"></textarea></label>
      ${purse() ? `<p class="small muted purse-line">${icon('purse', 18)} Your book purse: <strong>${money(Math.max(0, purse().left))}</strong> left</p>` : ''}
      <button class="btn primary big" type="submit">Send to ${esc(P())}</button>
    </form>`, { label: `Ask ${P()}` });
  sheet._token = token;
  sheet._askCtx = { owned, counts, major, author: (b.authors || [])[0] };
  updateMatchHint();

  B.editionsByFormat(b.work_key).then((eds) => {
    if (sheet._token !== token) return;
    S.askEds = eds;
    for (const f of ['hardcover', 'paperback']) {
      const el = $(`#avail-${f}`);
      if (!el) continue;
      const e = eds[f];
      if (e && !e.uk) el.textContent = `Available${e.year ? ` (${e.year} edition)` : ''}`;
      else if (e && e.uk) el.textContent = `Only a UK ${f} is listed. The US one may not be out yet.`;
      else if (!eds.checked) el.textContent = `Couldn't check. ${P()} will look.`;
      else if (f === 'paperback') el.textContent = 'No paperback listed yet. It may only be out in hardcover so far.';
      else el.textContent = 'No hardcover listed.';
      el.classList.toggle('warn', (!e && eds.checked) || !!e?.uk);
    }
  });
}

function updateMatchHint() {
  const el = $('#match-hint');
  const ctx = sheet._askCtx;
  if (!el || !ctx) return;
  const { owned, counts, major, author } = ctx;
  if (!owned.length) { el.textContent = ''; return; }
  const parts = [counts.paperback && `${counts.paperback} paperback`, counts.hardcover && `${counts.hardcover} hardcover`].filter(Boolean);
  let t = `You own ${plural(owned.length, 'other book')} by ${author}${parts.length ? ` (${parts.join(', ')})` : ''}.`;
  const chosen = $('input[name=format]:checked', sheetBody)?.value;
  if (major && chosen && chosen !== 'either' && chosen !== major) {
    t += ` Heads up: this one won't match your ${major}s.`;
    el.classList.add('warn');
  } else el.classList.remove('warn');
  el.textContent = t;
}

async function submitAsk(form) {
  const fd = new FormData(form);
  const fmt = fd.get('format');
  const btn = form.querySelector('[type=submit]');
  btn.disabled = true; btn.textContent = 'Sending…';
  try {
    let book = findExisting(S.sheetBook);
    if (!book) book = await saveNewBook(S.sheetBook, { shelf: 'want' });
    // Pin an exact US edition when we have one; otherwise leave it to Dad's search links.
    const eds = S.askEds || {};
    const us = (f) => (eds[f] && !eds[f].uk ? eds[f].isbn13 : null);
    let isbn13;
    if (fmt === 'either') isbn13 = book.isbn13 || us('paperback') || us('hardcover') || null;
    else if (book.isbn13 && book.format === fmt) isbn13 = book.isbn13;
    else isbn13 = us(fmt) || (book.format ? null : book.isbn13) || null;
    const r = await db.createRequest({
      book_id: book.id, format_pref: fmt, isbn13,
      note: String(fd.get('note') || '').trim() || null,
      urgency: +fd.get('urgency') || 1,
    });
    db.notify(r.id);
    await closeSheet();
    await refresh();
    go('requests');
    toast(`Sent to ${P()}!`);
  } catch (e) {
    btn.disabled = false; btn.textContent = `Send to ${P()}`;
    throw e;
  }
}

/* ============================ parent: Requests ============================ */

function renderReview() {
  const by = (sts) => S.requests.filter((r) => sts.includes(r.status));
  const pending = by(['pending']).sort((a, b) => b.urgency - a.urgency || a.created_at.localeCompare(b.created_at));
  const groups = [
    ['Needs your answer', pending],
    ['Approved: ready to buy', by(['approved'])],
    ['On the way', by(['ordered'])],
    ['Talk about / later', by(['talk', 'not_now'])],
    ['Done', by(['arrived', 'declined', 'cancelled']).slice(0, 15)],
  ];
  if (!S.requests.length) {
    return `<section class="empty"><h2>No requests yet</h2>
      <p>When ${esc(R())} asks for a book, it shows up here, and you'll get a notification if you turn them on in Settings.</p>
      <button class="btn" data-act="settings">Turn on notifications</button></section>${purseCard()}`;
  }
  return `<h2 class="page-title">Book requests</h2>${purseCard()}` + groups.map(([title, list]) => list.length ? `
    <section class="group"><h3>${esc(title)} <span class="count">${list.length}</span></h3>
      <ul class="cards">${list.map(parentCard).join('')}</ul></section>` : '').join('');
}

function parentCard(r) {
  const b = bookById(r.book_id) || { title: 'Removed book', authors: [] };
  let extra = '';
  if (r.status === 'approved') {
    extra = `<div class="buy-row">${B.buyLinks({ ...b, isbn13: r.isbn13, format: r.format_pref }).map((l) => `
      <a class="btn small" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.store)}</a>`).join('')}</div>`;
  }
  if (r.status === 'ordered' && r.eta) extra = `<span class="small">Arriving around ${fmtDate(r.eta)}</span>`;
  return `<li class="card ${r.urgency === 3 && r.status === 'pending' ? 'card-urgent' : ''}">
    ${cover(b, 's')}
    <div class="card-main">
      <button class="linkish row-title" data-act="review" data-id="${r.id}">${esc(b.title)}</button>
      <span class="muted small">${esc((b.authors || []).join(', '))}</span>
      <span class="small"><strong>${esc(FMT[r.format_pref])}</strong> · ${esc(URGENCY[r.urgency])} · ${fmtDate(r.created_at)}</span>
      ${r.note ? `<blockquote class="note-from">“${esc(r.note)}”</blockquote>` : ''}
      ${extra}
      <div class="card-actions"><button class="btn small ${r.status === 'pending' ? 'primary' : ''}" data-act="review" data-id="${r.id}">${r.status === 'pending' ? 'Review' : 'Open'}</button></div>
    </div>
  </li>`;
}

function openReview(id) {
  const r = S.requests.find((x) => x.id === id);
  if (!r) return;
  const b = bookById(r.book_id) || { title: 'Removed book', authors: [] };
  const owned = sameAuthorOwned(b);
  const counts = formatCounts(owned);
  const token = {};
  const decideButtons = (exclude = []) => `
    <label class="field"><span class="label">Note to ${esc(R())} <span class="muted">(optional)</span></span>
      <textarea id="parent-note" rows="2" maxlength="500" placeholder="e.g. Great pick! Or: let's wait until your birthday">${esc(r.parent_note || '')}</textarea></label>
    <div class="decide">
      ${[['approved', 'Approve', 'primary'], ['not_now', 'Not now', ''], ['talk', "Let's talk", ''], ['declined', 'Decline', 'ghost danger']]
        .filter(([s]) => !exclude.includes(s))
        .map(([s, label, cls]) => `<button class="btn ${cls}" data-act="decide" data-id="${r.id}" data-status="${s}">${label}</button>`).join('')}
    </div>`;

  let section = '';
  if (['pending', 'talk', 'not_now'].includes(r.status)) {
    section = `<h3>Your answer</h3>${decideButtons([r.status === 'pending' ? '' : r.status])}`;
  } else if (r.status === 'approved') {
    section = `<h3>Buy it</h3>
      <p class="small">${r.isbn13 ? `${esc(FMT[r.format_pref])} edition · ISBN ${esc(r.isbn13)}` : `Couldn't pin down the exact ${esc(FMT[r.format_pref].toLowerCase())} edition. These links search for it.`}</p>
      <div class="buy-row">${B.buyLinks({ ...b, isbn13: r.isbn13, format: r.format_pref }).map((l) => `
        <a class="btn" href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.store)} ↗</a>`).join('')}</div>
      ${r.isbn13 ? `<p class="small">Not the edition you expected? <a href="${esc(B.amazonSearch({ ...b, format: r.format_pref }))}" target="_blank" rel="noopener">Search Amazon for every ${esc(FMT[r.format_pref].toLowerCase())} ↗</a></p>` : ''}
      <p class="hint">Ship it to ${esc(R())}'s address at checkout. Then mark it ordered so ${esc(R())} knows it's coming.</p>
      <form data-form="ordered" data-id="${r.id}" class="ordered-form">
        <label class="field"><span class="label">Price <span class="muted">${purse() ? `(comes out of her purse: ${money(purse().left)} left)` : '(optional)'}</span></span><input name="price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"></label>
        <label class="field"><span class="label">Arrives around <span class="muted">(optional)</span></span><input name="eta" type="date"></label>
        <button class="btn primary" type="submit">Mark as ordered</button>
      </form>
      <details class="change"><summary>Change my answer</summary>${decideButtons(['approved'])}</details>`;
  } else if (r.status === 'ordered') {
    section = `<h3>On the way</h3>
      <p>Ordered ${fmtDate(r.ordered_at)}${r.eta ? `, arriving around ${fmtDate(r.eta)}` : ''}${r.price != null ? ` · $${Number(r.price).toFixed(2)}` : ''}.</p>
      <div class="decide">
        <button class="btn primary" data-act="decide" data-id="${r.id}" data-status="arrived">It arrived</button>
        <button class="btn ghost" data-act="decide" data-id="${r.id}" data-status="approved">Not ordered after all</button>
      </div>`;
  } else {
    section = `<p>${pill(r.status)} ${r.arrived_at ? fmtDate(r.arrived_at) : r.decided_at ? fmtDate(r.decided_at) : ''}</p>`;
  }

  openSheet(`
    ${bookHead(b)}
    <div class="ask-box">
      <p><strong>${esc(R())} wants the ${esc(FMT[r.format_pref].toLowerCase())}</strong><br>
        <span class="small">${esc(URGENCY[r.urgency])} · asked ${fmtDate(r.created_at)}</span></p>
      ${r.note ? `<blockquote class="note-from">“${esc(r.note)}”</blockquote>` : ''}
    </div>
    ${openSurprise(b.id) ? `<p class="hint">You already bought this as a secret surprise${openSurprise(b.id).occasion ? ` for ${esc(openSurprise(b.id).occasion)}` : ''}. “Not now” keeps the secret.</p>` : ''}
    ${b.shelf === 'own' ? `<p class="hint warn">${esc(R())} already has this book on her shelf${b.format ? ` (${FMT[b.format].toLowerCase()})` : ''}.</p>` : ''}
    ${owned.length ? `<p class="hint">${esc(R())} owns ${plural(owned.length, 'other book')} by ${esc(b.authors[0])}${counts.paperback || counts.hardcover ? `: ${[counts.paperback && `${counts.paperback} paperback`, counts.hardcover && `${counts.hardcover} hardcover`].filter(Boolean).join(', ')}` : ''}.</p>` : ''}
    <section class="decision">${section}</section>
    <section class="about"><h3>About this book</h3>
      <div id="desc" class="desc muted">Loading description…</div>
      <div id="subjects" class="subjects"></div>
      <p id="maturity" class="hint warn" hidden></p>
      <p class="small">Check it out: ${B.lookupLinks(b.title).map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)} ↗</a>`).join(' · ')}</p>
    </section>`, { label: `Request: ${b.title}` });
  sheet._token = token;
  B.bookDetails(b).then((d) => {
    if (sheet._token !== token) return;
    $('#desc').textContent = d.description || 'No description available.';
    $('#desc').classList.remove('muted');
    $('#subjects').innerHTML = d.subjects.map((s) => `<span class="tag">${esc(s)}</span>`).join('');
    if (d.maturity) { $('#maturity').hidden = false; $('#maturity').textContent = d.maturity + '.'; }
    if (d.pages && !b.pages) $('#book-meta').textContent = [$('#book-meta').textContent, `${d.pages} pages`].filter(Boolean).join(' · ');
  });
}

/* ============================ parent: her books ============================ */

function renderHerBooks() {
  const want = S.books.filter((b) => b.shelf === 'want');
  const reading = S.books.filter((b) => b.reading_status === 'reading');
  const own = S.books.filter((b) => b.shelf === 'own').sort((a, b) => a.title.localeCompare(b.title));
  const row = (b) => {
    const r = openRequestFor(b.id);
    return `<li class="row">${cover(b, 's')}<div class="row-main">
      <button class="linkish row-title" data-act="${r ? 'review' : 'open-book'}" data-id="${r ? r.id : b.id}">${esc(b.title)}</button>
      <span class="muted small">${esc([(b.authors || []).join(', '), b.shelf === 'own' && b.format ? FMT[b.format] : ''].filter(Boolean).join(' · '))}</span>
      ${r ? pill(r.status) : ''}${openSurprise(b.id) ? `<span class="tag tag-gift">${icon('gift', 14)} Secretly bought</span>` : ''}</div></li>`;
  };
  const rd = S.profiles.find((p) => p.role === 'reader');
  const yr = finishedIn(thisYear()).length;
  return `<h2 class="page-title">${esc(R())}'s books</h2>
    <p class="muted small">Gift ideas live on the wishlist. Tap one to mark it as a secret surprise. ${esc(R())}'s ratings, notes, tropes and quotes stay private.</p>
    <p class="small">${rd?.reading_goal ? `Reading goal: <strong>${yr} of ${rd.reading_goal}</strong> books in ${thisYear()}` : `${plural(yr, 'book')} finished in ${thisYear()}`}</p>
    ${surprisesSection()}
    <section class="group"><h3>Wishlist <span class="count">${want.length}</span></h3>
      ${want.length ? `<ul class="rows">${want.map(row).join('')}</ul>` : '<p class="muted">Empty for now.</p>'}</section>
    ${reading.length ? `<section class="group"><h3>Reading now</h3><ul class="rows">${reading.map(row).join('')}</ul></section>` : ''}
    <section class="group"><h3>Owns <span class="count">${own.length}</span></h3>
      ${own.length ? `<ul class="rows compact">${own.map(row).join('')}</ul>` : '<p class="muted">Nothing scanned in yet.</p>'}</section>
    ${isDemo ? '' : `<section class="group"><h3>Her book art <span class="count">${readyArt().length}</span></h3>${artProblems()}${artGallery()}</section>${climbReport()}`}`;
}

// Pictures that failed, hit the limit, or got stuck, so Dad can retry them.
function artProblems() {
  const bad = S.art.filter((a) => a.book_id && (['failed', 'capped'].includes(a.status)
    || (['pending', 'working'].includes(a.status) && Date.now() - new Date(a.updated_at).getTime() > STUCK_MS)));
  if (!bad.length) return '';
  return `<ul class="rows">${bad.map((a) => `<li class="row"><div class="row-main">
    <span class="row-title">${esc(a.title)} <span class="muted small">(${MILESTONE[a.milestone].toLowerCase()})</span></span>
    <span class="muted small">${esc(a.status === 'capped' ? 'Over the monthly limit' : a.status === 'failed' ? `Failed${a.error ? `: ${a.error}` : ''}` : 'Stuck')}</span>
    <button class="btn small" data-act="retry-art" data-id="${a.id}">Try again</button></div></li>`).join('')}</ul>`;
}

/* ============================ scanner ============================ */

let stopScan = null;
async function openScanner(mode) {
  if (!scannerSupported()) {
    openSheet(`<h2 tabindex="-1">Type the ISBN</h2>
      <p>This browser can't scan barcodes (Chrome on Android can). Type the 13-digit number printed under the barcode instead.</p>
      <form data-form="isbn" class="searchbar">
        <label for="isbn-in" class="sr-only">ISBN</label>
        <input id="isbn-in" name="isbn" inputmode="numeric" placeholder="978…" autocomplete="off" autofocus>
        <button class="btn primary" type="submit">Look up</button>
      </form>`, { label: 'Enter ISBN' });
    return;
  }
  const shelf = mode === 'shelf';
  openSheet(`<h2 tabindex="-1">${shelf ? 'Scan your shelf' : 'Scan a barcode'}</h2>
    <p class="muted">${shelf ? 'Point at the barcode on the back of each book. Each one goes on your shelf as “I own it”. Keep going!' : 'Point the camera at the barcode on the back cover.'}</p>
    <div class="camera"><video id="cam" aria-label="Camera"></video><div class="cam-frame" aria-hidden="true"></div></div>
    <p id="scan-err" class="error" role="alert"></p>
    ${shelf ? '<ol id="scan-log" class="scan-log" aria-live="polite"></ol><button class="btn primary big" data-act="close-sheet">Done</button>' : ''}`,
  { label: shelf ? 'Scan your shelf' : 'Scan a barcode', onClose: () => { stopScan?.(); stopScan = null; if (shelf) render(); } });
  try {
    stopScan = await startScanner($('#cam'), (isbn) => (shelf ? onShelfScan(isbn) : onSingleScan(isbn)));
  } catch (e) {
    console.error(e);
    $('#scan-err').textContent = "Couldn't open the camera. Allow camera access for Book Nook, or type the ISBN in the search box.";
  }
}

function onSingleScan(isbn) {
  navigator.vibrate?.(40);
  stopScan?.(); stopScan = null;
  sheet._onClose = null;
  act(() => openIsbn(isbn));
}

async function onShelfScan(isbn) {
  navigator.vibrate?.(40);
  const log = $('#scan-log');
  if (!log) return;
  const li = document.createElement('li');
  li.textContent = `Looking up ${isbn}…`;
  log.prepend(li);
  try {
    const have = S.books.find((b) => b.isbn13 === isbn);
    if (have) { li.textContent = `Already on your shelf: ${have.title}`; return; }
    const b = await B.lookupIsbn(isbn);
    if (!b) { li.textContent = `Couldn't find ${isbn}. Add that one by searching its title.`; li.className = 'warn'; return; }
    const dupe = findExisting(b);
    if (dupe) {
      if (dupe.shelf !== 'own') {
        await db.updateBook(dupe.id, { shelf: 'own', format: b.format || dupe.format, isbn13: dupe.isbn13 || isbn });
        Object.assign(dupe, { shelf: 'own' });
        li.textContent = `✓ Moved to your shelf: ${b.title}`;
      } else li.textContent = `Already on your shelf: ${b.title}`;
      return;
    }
    await saveNewBook(b, { shelf: 'own', format: b.format });
    li.textContent = `✓ ${b.title}${b.format ? ` (${FMT[b.format].toLowerCase()})` : ''}`;
    li.className = 'ok';
  } catch (e) {
    console.error(e);
    li.textContent = `Couldn't save ${isbn}: ${friendly(e)}`;
    li.className = 'warn';
  }
}

/* ============================ settings ============================ */

function openSettings() {
  const ps = pushState();
  const standalone = matchMedia('(display-mode: standalone)').matches;
  let push;
  if (isDemo) push = '<p class="muted">Not available in demo mode.</p>';
  else if (ps === 'unsupported') push = `<p class="muted">This browser can't show notifications. ${/iPhone|iPad/.test(navigator.userAgent) ? 'On iPhone, first add Book Nook to your Home Screen (Share → Add to Home Screen), then open it from there.' : ''}</p>`;
  else if (ps === 'granted') push = '<p>On for this device ✓</p><button class="btn small" data-act="push-on">Re-connect this device</button>';
  else if (ps === 'denied') push = "<p class=\"muted\">Blocked. Allow notifications for Book Nook in your phone's settings, then come back here.</p>";
  else push = `<p class="muted">${isParent() ? `Get a buzz when ${esc(R())} asks for a book.` : `Get a buzz when ${esc(P())} answers.`}</p><button class="btn primary" data-act="push-on">Turn on notifications</button>`;

  openSheet(`<h2 tabindex="-1">Settings</h2>
    <p>Signed in as <strong>${esc(S.me.display_name)}</strong>${isParent() ? ' (parent)' : ''}.</p>
    ${!isParent() && S.me.welcome_seen_at ? `<section class="group"><h3>The Trials</h3><p class="muted small">Open the chest again: the Loot, the mountain, the maze, and ${esc(P())}'s letter.</p><button class="btn" data-act="replay-trials">${icon('flag', 18)} Replay the Trials</button></section>` : ''}
    <section class="group"><h3>Notifications</h3>${push}</section>
    <section class="group"><h3>Home screen</h3>
      ${standalone ? '<p>Installed ✓</p>' : S.installPrompt ? '<button class="btn" data-act="install">Install Book Nook</button>' : '<p class="muted">In Chrome, tap ⋮ → <strong>Add to Home screen</strong> (or <strong>Install app</strong>). On iPhone Safari: Share → <strong>Add to Home Screen</strong>.</p>'}
      ${isParent() ? '' : '<p class="muted small">Once it is installed, Book Nook shows up when you tap Share on a book page.</p>'}
    </section>
    ${isDemo ? `<section class="group"><h3>Demo</h3>
      <p class="muted small">This is a practice copy. Nothing is saved online.</p>
      <div class="decide"><button class="btn" data-act="demo-switch">Switch to ${isParent() ? R() : P()}'s view</button>
      <button class="btn ghost" data-act="demo-reset" data-confirm="Tap again to reset">Reset demo</button></div></section>` : ''}
    ${isParent() ? (() => {
      const rd = S.profiles.find((p) => p.role === 'reader');
      const me = S.me;
      const pu = purse();
      return `<section class="group"><h3>Christmas opening for ${esc(R())}</h3>
      <p class="muted small">${esc(R())} sees this once, the first time she opens Book Nook: the sealed chest, two trials, your note, then her book money. ${rd?.welcome_seen_at ? `She saw it ${fmtDate(rd.welcome_seen_at)}.` : "She hasn't seen it yet."}</p>
      <form data-form="welcome-note" class="stack">
        <label class="field"><span class="label">Your note to her (the letter in the chest)</span><textarea name="note" rows="3" maxlength="1000" placeholder="Merry Christmas! …">${esc(me.welcome_note || '')}</textarea></label>
        <label class="field"><span class="label">Rune lock word <span class="muted">(3–8 letters)</span></span><input name="word" maxlength="8" autocapitalize="characters" autocomplete="off" spellcheck="false" value="${esc(me.puzzle_word || DEFAULT_WORD)}"></label>
        <label class="field"><span class="label">Riddle for that word</span><textarea name="riddle" rows="4" maxlength="400">${esc(me.puzzle_riddle || (!me.puzzle_word || me.puzzle_word === DEFAULT_WORD ? DEFAULT_RIDDLE : ''))}</textarea></label>
        <div class="decide"><button class="btn" type="submit">Save</button><button class="btn ghost" type="button" data-act="welcome-preview">Play preview</button>
        ${rd?.welcome_seen_at ? '<button class="btn ghost" type="button" data-act="welcome-reset">Show it to her again</button>' : ''}</div>
      </form></section>
      <section class="group"><h3>Book money</h3>
      <p class="muted small">${pu ? `${money(Math.max(0, pu.left))} left of ${money(pu.total)} (${money(pu.spent)} spent on ${plural(pu.count, 'ordered book')}). Enter a price when you mark a book ordered and it comes out of her purse.` : `No purse set. ${esc(R())} won't see one.`}</p>
      <form data-form="purse" class="stack">
        <label class="field"><span class="label">Her purse total ($)</span><input name="total" type="number" inputmode="decimal" step="0.01" min="0" max="100000" value="${pu ? pu.total : ''}" placeholder="200"></label>
        <div class="decide"><button class="btn" type="submit">Save amount</button>
        ${pu ? '<button class="btn ghost" type="button" data-act="purse-restart" data-confirm="Tap again: spending so far stops counting">Start a fresh purse</button>' : ''}</div>
      </form></section>`;
    })() : ''}
    ${isDemo ? '' : `<section class="group"><h3>Password</h3>
      <form data-form="my-password" class="stack">
        <label class="field"><span class="label">New password for me</span>
          <input type="password" name="pw" autocomplete="new-password" minlength="8" required></label>
        <button class="btn" type="submit">Change my password</button>
      </form>
      ${isParent() ? `<form data-form="reader-password" class="stack">
        <label class="field"><span class="label">Forgot hers? Set a new password for ${esc(R())}</span>
          <input type="password" name="pw" autocomplete="new-password" minlength="8" required></label>
        <button class="btn" type="submit">Set ${esc(R())}'s password</button>
      </form>` : `<p class="muted small">Forgot your password? ${esc(P())} can set a new one for you.</p>`}
    </section>`}
    <div class="actions"><button class="btn ghost" data-act="sign-out">Sign out</button></div>`, { label: 'Settings' });
}

/* ============================ login ============================ */

function showLogin(msg = '') {
  S.me = null;
  tabsEl.hidden = true;
  $('#settings-btn').hidden = true;
  view.innerHTML = `<section class="login">
    <div class="login-art">${crest(96)}</div>
    <h2>Book Nook</h2>
    <p class="muted">A home for every book you love, and every one you want next.</p>
    <form data-form="login" class="stack">
      <label class="field"><span class="label">Username</span><input type="text" name="login" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" required></label>
      <label class="field"><span class="label">Password</span><input type="password" name="password" autocomplete="current-password" minlength="8" required></label>
      <p id="login-msg" class="error" role="alert">${esc(msg)}</p>
      <button class="btn primary big" type="submit" value="in">Sign in</button>
      <button class="btn ghost" type="submit" value="up">First time? Create my login</button>
    </form>
    ${isDemo ? '<p class="hint">Demo mode: any username and password will work.</p>' : '<p class="muted small">Logins are invite-only.</p>'}
  </section>`;
}

/* ============================ boot ============================ */

function takeShare() {
  const p = new URLSearchParams(location.search);
  const sh = { title: p.get('title'), text: p.get('text'), url: p.get('url') };
  if (sh.title || sh.text || sh.url) {
    sessionStorage.setItem('bn-share', JSON.stringify(sh));
    ['title', 'text', 'url'].forEach((k) => p.delete(k));
    const qs = p.toString();
    history.replaceState(null, '', location.pathname + (qs ? `?${qs.replace(/=(&|$)/g, '$1')}` : '') + location.hash);
  }
  const saved = sessionStorage.getItem('bn-share');
  return saved ? JSON.parse(saved) : null;
}

async function start() {
  if (S.starting || S.me) return;
  S.starting = true;
  try {
    S.me = await db.me();
  } catch (e) {
    console.error(e);
    S.starting = false;
    await db.signOut();
    showLogin("This login isn't set up for Book Nook.");
    return;
  }
  try {
    S.profiles = await db.profiles();
    document.body.dataset.role = S.me.role;
    $('#settings-btn').hidden = false;
    const shared = takeShare();
    S.tab = location.hash.slice(1) || defaultTab();
    await refresh();
    go(S.tab);
    db.subscribe(softRefresh);
    syncPush(db);
    if (shared) {
      sessionStorage.removeItem('bn-share');
      if (!isParent()) await handleShared(shared);
    } else if (!isParent() && !S.me.welcome_seen_at) {
      playOpening();
    }
  } finally {
    S.starting = false;
  }
}

async function boot() {
  $('#demo-badge').hidden = !isDemo;
  takeShare();
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js').catch((e) => console.warn('sw', e));
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installPrompt = e; });
  window.addEventListener('hashchange', () => { const t = location.hash.slice(1); if (S.me && t && t !== S.tab) go(t); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden && S.me) softRefresh(); });
  navigator.serviceWorker?.addEventListener('message', (e) => { if (e.data?.tab && S.me) { go(e.data.tab); softRefresh(); } });
  db.onAuth((session, event) => {
    if (event === 'SIGNED_OUT') { showLogin(); return; }
    if (session && !S.me) act(start);
  });
  if (await db.session()) await act(start);
  else showLogin();
}

/* ============================ events ============================ */

const ACTIONS = {
  'tab': (el) => go(el.dataset.tab),
  'close-sheet': () => closeSheet(),
  'settings': () => openSettings(),
  'lib-filter': (el) => { S.libFilter = el.dataset.f; render(); },
  'open-book': (el) => { const b = bookById(el.dataset.id); if (b) openBook(b); },
  'open-result': (el) => openBook(S.results[+el.dataset.i]),
  'scan': (el) => openScanner(el.dataset.mode),
  'ask': (el) => openAsk(bookById(el.dataset.id)),
  'ask-new': () => openAsk(S.sheetBook),
  'review': (el) => openReview(el.dataset.id),
  'open-art': (el) => openArt(el.dataset.id),
  'color': (el) => openColorPage(el.dataset.key),
  'climb': (el) => { el.disabled = true; return playClimb(el.dataset.id).finally(() => { el.disabled = false; }); },
  async 'climb-half'(el) {
    el.disabled = true;
    try { await db.halfQuiz(el.dataset.id); } finally { el.disabled = false; }
    delete el.dataset.armed;
    toast('Your halfway climb is being written');
    await refresh({ quiet: true });
  },
  async 'retry-quiz'(el) {
    el.disabled = true;
    try { await db.retryQuiz(el.dataset.id); } finally { el.disabled = false; }
    toast('Trying that climb again');
    await refresh({ quiet: true });
  },
  'goal': () => openGoal(),
  'goal-pick': (el) => saveGoal(+el.dataset.v),
  'goal-clear': () => saveGoal(null),
  'badges': () => openBadges(),
  'recap': (el) => openRecap(+el.dataset.year),
  'tag-filter': (el) => { S.tagFilter = S.tagFilter === el.dataset.tag ? null : el.dataset.tag; render(); },
  async 'find-next'(el) {
    const q = [el.dataset.title, el.dataset.author].filter(Boolean).join(' ');
    if (sheet.open) await closeSheet();
    go('add');
    await search(q, 'Here it is. Tap it to ask for it or add it to your wishlist.');
  },
  async 'tag'(el) {
    const id = S.sheetBook?.id;
    if (!id) return;
    const t = el.dataset.tag;
    const cur = tagsOf(id);
    const tags = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t].slice(0, 15);
    el.setAttribute('aria-pressed', String(tags.includes(t)));
    S.notes[id] = { ...(S.notes[id] || { book_id: id }), tags };
    await db.saveNote(id, { tags });
    checkBadges();
  },
  async 'del-quote'(el) {
    await db.deleteQuote(el.dataset.id);
    S.quotes = S.quotes.filter((q) => q.id !== el.dataset.id);
    const slot = $('#quote-slot'); if (slot && S.sheetBook) slot.innerHTML = quoteSection(S.sheetBook.id);
    render();
  },
  'welcome-done': async () => { markWelcome(); await closeSheet(); },
  async 'welcome-preview'() { await closeSheet(); playOpening(true); },
  async 'replay-trials'() { await closeSheet(); playOpening(false, true); },
  async 'purse-restart'() {
    const pu = purse();
    if (!pu) return;
    await db.setPurse(pu.total, true);
    await refresh({ quiet: true });
    toast(`Fresh purse: ${money(pu.total)}`);
    openSettings();
  },
  async 'welcome-reset'() {
    await db.resetWelcome();
    await refresh({ quiet: true });
    toast(`${R()} will see the welcome next time she opens Book Nook`);
    openSettings();
  },
  async 'surprise-give'(el) {
    await db.giveSurprise(el.dataset.id);
    if (sheet.open) await closeSheet();
    await refresh();
    toast(`It's on ${R()}'s shelf now`);
  },
  async 'surprise-undo'(el) {
    await db.deleteSurprise(el.dataset.id);
    await refresh();
    if (sheet.open && S.sheetBook) openBook(S.sheetBook);
  },
  async 'retry-art'(el) {
    el.disabled = true;
    await db.retryArt(el.dataset.id);
    toast('Trying that picture again');
    await refresh({ quiet: true });
  },

  async 'add-new'(el) {
    const patch = { shelf: el.dataset.shelf };
    if (el.dataset.format) patch.format = el.dataset.format;
    if (patch.shelf === 'borrowed') patch.reading_status = 'reading';
    const saved = await saveNewBook(S.sheetBook, patch);
    toast(patch.shelf === 'want' ? 'Added to your wishlist' : patch.shelf === 'own' ? 'Added to your books' : 'Added. Enjoy!');
    render();
    openBook(saved);
  },

  async 'set-book'(el) {
    const b = S.sheetBook;
    const patch = { [el.dataset.field]: el.dataset.v };
    if (patch.reading_status === 'reading' && !b.started_at) patch.started_at = new Date().toISOString().slice(0, 10);
    if (['read', 'dnf'].includes(patch.reading_status)) patch.finished_at = new Date().toISOString().slice(0, 10);
    const saved = await db.updateBook(b.id, patch);
    Object.assign(bookById(b.id) || {}, saved);
    S.sheetBook = saved;
    if (!isDemo && ['reading', 'read'].includes(patch.reading_status) && b.reading_status !== patch.reading_status) {
      [S.art, S.quizzes] = await Promise.all([db.art().catch(() => S.art), db.quizzes().catch(() => S.quizzes)]);
      const fresh = S.art.find((a) => a.book_id === b.id && a.milestone === (patch.reading_status === 'reading' ? 'start' : 'finish')
        && ['pending', 'working'].includes(a.status));
      if (fresh) toast(patch.reading_status === 'reading' ? 'Happy reading! Your picture and first climb are on the way.' : 'You finished it! A new picture and your summit climb are on the way.');
    }
    render();
    openBook(saved);
  },

  async 'rate'(el) {
    const v = +el.dataset.v;
    const rating = S.note?.rating === v ? null : v;
    S.note = { ...(S.note || {}), rating };
    paintNote(S.note);
    await db.saveNote(S.sheetBook.id, { rating });
  },

  async 'fav'() {
    const favorite = !S.note?.favorite;
    S.note = { ...(S.note || {}), favorite };
    paintNote(S.note);
    await db.saveNote(S.sheetBook.id, { favorite });
  },

  async 'remove-book'(el) {
    await db.deleteBook(el.dataset.id);
    await closeSheet();
    await refresh();
    toast('Removed');
  },

  async 'req-status'(el) {
    const status = el.dataset.status;
    await db.updateRequest(el.dataset.id, { status });
    if (['pending', 'arrived'].includes(status)) db.notify(el.dataset.id);
    await refresh();
    await closeSheet();
    toast(status === 'arrived' ? 'Yay! It is on your shelf now.' : status === 'pending' ? `Asked ${P()} again` : 'Cancelled');
  },

  async 'decide'(el) {
    const status = el.dataset.status;
    const patch = { status };
    const note = $('#parent-note');
    if (note) patch.parent_note = note.value.trim() || null;
    await db.updateRequest(el.dataset.id, patch);
    db.notify(el.dataset.id);
    await refresh();
    await closeSheet();
    toast({ approved: `Approved. ${R()} will see it.`, declined: 'Declined', not_now: 'Saved as “not now”', talk: "Marked “let's talk”", arrived: 'Marked as arrived', approved_back: '' }[status] || 'Saved');
  },

  async 'push-on'() {
    await enablePush(db);
    toast('Notifications are on');
    openSettings();
  },
  async 'install'() {
    S.installPrompt?.prompt();
    await S.installPrompt?.userChoice;
    S.installPrompt = null;
    openSettings();
  },
  async 'sign-out'() {
    await closeSheet();
    await db.signOut();
    S.me = null; S.books = []; S.requests = [];
    showLogin();
  },
  async 'demo-switch'() {
    await db.switchRole();
    await closeSheet();
    S.me = null;
    location.hash = '';
    await start();
  },
  async 'demo-reset'() {
    await db.reset();
    await closeSheet();
    S.me = null;
    await start();
  },
};

document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-act]');
  if (!el || !ACTIONS[el.dataset.act]) return;
  if (el.tagName === 'A') return;
  e.preventDefault();
  if (el.dataset.confirm && !el.dataset.armed) {
    el.dataset.armed = '1';
    el.dataset.label = el.textContent;
    el.textContent = el.dataset.confirm;
    setTimeout(() => { if (el.isConnected) { delete el.dataset.armed; el.textContent = el.dataset.label; } }, 4000);
    return;
  }
  if (el.disabled) return;
  act(() => ACTIONS[el.dataset.act](el, e));
});

document.addEventListener('change', (e) => {
  if (e.target.name === 'format') updateMatchHint();
  if (e.target.id === 'book-note' && S.sheetBook?.id) {
    const note = e.target.value.trim() || null;
    S.note = { ...(S.note || {}), note };
    act(async () => { await db.saveNote(S.sheetBook.id, { note }); toast('Note saved'); });
  }
});

async function saveGoal(n) {
  await db.setGoal(n);
  S.me.reading_goal = n;
  const p = S.profiles.find((x) => x.id === S.me.id); if (p) p.reading_goal = n;
  await closeSheet();
  render();
  checkBadges();
  toast(n ? `Goal set: ${n} books this year` : 'No goal this year');
}

const FORMS = {
  async goal(form) {
    const n = Math.round(Number(new FormData(form).get('goal')));
    if (!(n >= 1 && n <= 365)) { toast('Pick a number from 1 to 365'); return; }
    await saveGoal(n);
  },
  async 'add-tag'(form) {
    const id = S.sheetBook?.id;
    const t = String(new FormData(form).get('tag') || '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!id || !t) return;
    const cur = tagsOf(id);
    if (!cur.includes(t)) {
      const tags = [...cur, t].slice(0, 15);
      S.notes[id] = { ...(S.notes[id] || { book_id: id }), tags };
      await db.saveNote(id, { tags });
    }
    const slot = $('#tag-slot'); if (slot) slot.innerHTML = tagSection(id);
    checkBadges();
  },
  async quote(form) {
    const id = S.sheetBook?.id;
    const fd = new FormData(form);
    const body = String(fd.get('body') || '').trim();
    if (!id || !body) return;
    const page = fd.get('page') ? Math.round(Number(fd.get('page'))) : null;
    const q = await db.addQuote({ book_id: id, body, page: page > 0 ? page : null });
    S.quotes = [q, ...S.quotes];
    const slot = $('#quote-slot'); if (slot) slot.innerHTML = quoteSection(id);
    checkBadges();
    render();
    toast('Quote saved');
  },
  async 'welcome-note'(form) {
    const fd = new FormData(form);
    const note = String(fd.get('note') || '');
    const word = String(fd.get('word') || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (word && (word.length < 3 || word.length > 8)) { toast('The puzzle word needs 3 to 8 letters (A to Z only).'); return; }
    const riddle = String(fd.get('riddle') || '');
    await db.setWelcomeNote(note);
    await db.setPuzzle(word, riddle);
    await refresh({ quiet: true });
    toast('Saved');
  },
  async purse(form) {
    const raw = String(new FormData(form).get('total') || '').trim();
    const total = raw === '' ? null : Math.round(Number(raw) * 100) / 100;
    if (total != null && !(total >= 0 && total <= 100000)) { toast("That amount doesn't look right."); return; }
    await db.setPurse(total);
    await refresh({ quiet: true });
    toast(total == null ? 'Purse turned off' : `Purse set to ${money(total)}`);
    openSettings();
  },
  async surprise(form) {
    const b = bookById(form.dataset.id);
    if (!b) return;
    const fd = new FormData(form);
    await db.addSurprise({
      book_id: b.id, title: b.title, authors: b.authors || [], cover_url: b.cover_url || null,
      format: fd.get('format') || null, occasion: String(fd.get('occasion') || '').trim() || null,
      note: String(fd.get('note') || '').trim() || null,
    });
    await refresh();
    openBook(b);
    toast(`Marked as a surprise. ${R()} won't see a thing.`);
  },
  async login(form, submitter) {
    const fd = new FormData(form);
    const msg = $('#login-msg');
    msg.textContent = '';
    const btns = form.querySelectorAll('button');
    btns.forEach((b) => { b.disabled = true; });
    try {
      const email = loginToEmail(fd.get('login'));
      if (submitter?.value === 'up') await db.signUp(email, fd.get('password'));
      else await db.signIn(email, fd.get('password'));
      await start();
    } catch (e) {
      console.error(e);
      msg.textContent = friendly(e);
    } finally {
      btns.forEach((b) => { b.disabled = false; });
    }
  },
  async search(form) { await runQuery(new FormData(form).get('q')); },
  async isbn(form) {
    const isbn = B.toIsbn13(new FormData(form).get('isbn'));
    if (!isbn) { toast("That doesn't look like an ISBN. It's 10 or 13 digits."); return; }
    await closeSheet();
    if (S.tab !== 'add') go('add');
    await openIsbn(isbn);
  },
  async ask(form) { await submitAsk(form); },
  async 'my-password'(form) {
    await db.changePassword(new FormData(form).get('pw'));
    form.reset();
    toast('Your password is changed');
  },
  async 'reader-password'(form) {
    await db.resetReaderPassword(new FormData(form).get('pw'));
    form.reset();
    toast(`Done. Tell ${R()} her new password.`);
  },
  async ordered(form) {
    const fd = new FormData(form);
    const price = fd.get('price') ? Number(fd.get('price')) : null;
    const eta = fd.get('eta') || null;
    await db.updateRequest(form.dataset.id, { status: 'ordered', price, eta });
    db.notify(form.dataset.id);
    await refresh();
    await closeSheet();
    toast(`Marked as ordered. ${R()} will see it's on the way.`);
  },
};

document.addEventListener('submit', (e) => {
  const form = e.target.closest('[data-form]');
  if (!form || !FORMS[form.dataset.form]) return;
  e.preventDefault();
  act(() => FORMS[form.dataset.form](form, e.submitter));
});

boot();
