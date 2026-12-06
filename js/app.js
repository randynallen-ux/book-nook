import { db, isDemo } from './data.js';
import * as B from './books.js';
import { scannerSupported, startScanner } from './scanner.js';
import { pushState, enablePush, syncPush } from './push.js';

/* ============================ state & helpers ============================ */

const S = {
  me: null, profiles: [], books: [], requests: [], art: [], artUrls: {}, artSignedAt: 0,
  tab: null, libFilter: 'all',
  query: '', results: null, addMsg: '',
  sheetBook: null, askEds: null, installPrompt: null, starting: false,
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

const P = () => S.profiles.find((p) => p.role === 'parent')?.display_name || 'Dad';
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
  if (/not_invited|Database error saving new user/i.test(m)) return "That username isn't on Book Nook's invite list. Ask Dad.";
  if (/signup_disabled|Signups not allowed/i.test(m)) return 'New logins are turned off. If you already have one, tap Sign in.';
  if (/bad_username/.test(m)) return 'Usernames are 2–30 letters or numbers (dots, dashes and underscores are OK too).';
  if (/should be at least|weak/i.test(m)) return 'Passwords need at least 8 characters.';
  if (/Invalid login credentials/i.test(m)) return 'Wrong email or password.';
  if (/already registered|already been registered/i.test(m)) return 'That email already has a login. Tap Sign in instead.';
  if (/confirm_email|Email not confirmed/i.test(m)) return 'That login still needs its email confirmed. Ask Dad to switch off email confirmation in Supabase.';
  if (/duplicate key|books_reader_/i.test(m)) return 'That book is already in your books.';
  if (/one_open_request/i.test(m)) return 'You already have an open ask for that book.';
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Can't reach the internet right now. Try again in a moment.";
  if (/Password should be/i.test(m)) return m;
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

const ICON = {
  books: '<path d="M4 4h3v16H4zM9 4h3v16H9zM14.2 4.6l2.9-.8 3.7 15.5-2.9.8z"/>',
  heart: '<path d="M12 21s-7.5-4.6-9.4-9.3C1.3 8.3 3.4 5 6.8 5c2 0 3.4 1.1 4.2 2.4h2C13.8 6.1 15.2 5 17.2 5c3.4 0 5.5 3.3 4.2 6.7C19.5 16.4 12 21 12 21z"/>',
  box: '<path d="M3 7l9-4 9 4v10l-9 4-9-4zm9 2l6.6-2.9L12 3.2 5.4 6.1zm-7 1.3v6.1l6 2.7v-6.1zm8 8.8l6-2.7v-6.1l-6 2.7z"/>',
  plus: '<path d="M11 4h2v7h7v2h-7v7h-2v-7H4v-2h7z"/>',
  inbox: '<path d="M4 4h16l2 9v7H2v-7zm1.6 2-1.5 7H9a3 3 0 0 0 6 0h4.9l-1.5-7z"/>',
};
const icon = (n) => `<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="currentColor">${ICON[n]}</svg>`;

/* ============================ tabs & routing ============================ */

function tabsFor() {
  if (isParent()) {
    const pending = S.requests.filter((r) => r.status === 'pending').length;
    return [['review', 'Requests', 'inbox', pending], ['herbooks', `${R()}'s books`, 'books', 0]];
  }
  const news = S.requests.filter((r) => ['approved', 'ordered'].includes(r.status)).length;
  return [['library', 'My Books', 'books', 0], ['wishlist', 'Wishlist', 'heart', 0], ['requests', 'Asks', 'box', news], ['add', 'Add', 'plus', 0]];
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
  review: renderReview, herbooks: renderHerBooks,
};
function render() {
  if (!S.me) return;
  view.innerHTML = (VIEWS[S.tab] || VIEWS[defaultTab()])();
  renderTabs();
}

async function refresh({ quiet = false } = {}) {
  const [books, requests, art] = await Promise.all([db.books(), db.requests(), db.art().catch(() => [])]);
  S.books = books; S.requests = requests; S.art = art;
  await signArt();
  // Keep the open book's pictures current (e.g. when one finishes painting).
  const slot = $('#art-slot');
  if (slot && sheet.open && S.sheetBook?.id) slot.innerHTML = artCards(S.sheetBook.id);
  if (quiet && S.tab === 'add') { renderTabs(); return; }
  render();
}
let refreshTimer;
const softRefresh = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(() => act(() => refresh({ quiet: true })), 400); };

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

function artImg(a, cls = 'art-img') {
  return `<img class="${cls}" src="${esc(S.artUrls[a.storage_path])}" alt="${esc(`Picture for ${a.title}${a.caption ? `: ${a.caption}` : ''}`)}" loading="lazy">`;
}

// The picture cards inside a book's sheet.
function artCards(bookId) {
  const list = artFor(bookId);
  if (!list.length) return '';
  return `<section class="art-section"><h3>Your pictures</h3><div class="art-cards">${list.map((a) => {
    const label = `<span class="art-label">${MILESTONE[a.milestone]}</span>`;
    const stuck = ['pending', 'working'].includes(a.status) && Date.now() - new Date(a.updated_at).getTime() > STUCK_MS;
    if (a.status === 'ready' && S.artUrls[a.storage_path]) {
      return `<figure class="art-card">${label}<button class="art-open" data-act="open-art" data-id="${a.id}">${artImg(a)}</button>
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
    ${artImg(a)}<span class="tile-title">${esc(a.title)}</span><span class="tile-meta">${MILESTONE[a.milestone]} · ${fmtDate(a.created_at)}</span>
  </button></li>`).join('')}</ul>`;
}

function openArt(id) {
  const a = S.art.find((x) => x.id === id);
  if (!a || !S.artUrls[a.storage_path]) return;
  const b = a.book_id ? bookById(a.book_id) : null;
  openSheet(`<h2 tabindex="-1">${esc(a.title)}</h2>
    <p class="muted small">${MILESTONE[a.milestone]} ${fmtDate(a.created_at)}</p>
    <figure class="art-full">${artImg(a, 'art-img-full')}${a.caption ? `<figcaption>${esc(a.caption)}</figcaption>` : ''}</figure>
    <div class="actions">
      <a class="btn" href="${esc(S.artUrls[a.storage_path])}" download="${esc(a.title.replace(/[^\w ]+/g, '').trim() || 'book')}-${a.milestone}.webp" target="_blank" rel="noopener">Save picture</a>
      ${b && !isParent() ? `<button class="btn ghost" data-act="open-book" data-id="${b.id}">Open the book</button>` : ''}
    </div>`, { label: `Picture for ${a.title}` });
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
      <h2>Your bookshelf is empty</h2>
      <p>The fastest way to fill it: scan the barcodes on the books you already have.</p>
      <button class="btn primary big" data-act="scan" data-mode="shelf">Scan my shelf</button>
      <button class="btn" data-act="tab" data-tab="add">Search for a book</button>
    </section>`;
  }
  const artN = readyArt().length;
  if (S.libFilter === 'art' && !artN) S.libFilter = 'all';
  const [, , test] = LIB_FILTERS.find(([id]) => id === S.libFilter) || LIB_FILTERS[0];
  const list = lib.filter(test);
  const reading = lib.filter((b) => b.reading_status === 'reading');
  return `
    <h2 class="page-title">My Books <span class="count">${lib.length}</span></h2>
    ${reading.length && S.libFilter === 'all' ? `<p class="now-reading">Reading now: ${reading.map((b) => `<button class="linkish" data-act="open-book" data-id="${b.id}">${esc(b.title)}</button>`).join(', ')}</p>` : ''}
    <div class="chips" role="group" aria-label="Show">
      ${LIB_FILTERS.map(([id, label, t]) => {
        const n = lib.filter(t).length;
        if (id !== 'all' && !n) return '';
        return `<button class="chip" data-act="lib-filter" data-f="${id}" aria-pressed="${S.libFilter === id}">${label} <span class="chip-n">${n}</span></button>`;
      }).join('')}
      ${artN ? `<button class="chip" data-act="lib-filter" data-f="art" aria-pressed="${S.libFilter === 'art'}">Art <span class="chip-n">${artN}</span></button>` : ''}
    </div>
    ${S.libFilter === 'art' ? artGallery() : list.length ? `<ul class="grid">${list.map(tile).join('')}</ul>` : '<p class="muted">Nothing here yet.</p>'}
    <div class="below"><button class="btn" data-act="scan" data-mode="shelf">Scan more of my shelf</button></div>`;
}

function tile(b) {
  const tags = [
    b.reading_status === 'reading' ? 'Reading' : b.reading_status === 'read' ? 'Read' : b.reading_status === 'dnf' ? 'DNF' : '',
    b.shelf === 'borrowed' ? 'Borrowed' : b.format ? FMT[b.format] : '',
  ].filter(Boolean);
  return `<li><button class="tile" data-act="open-book" data-id="${b.id}">
    ${cover(b)}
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
    return `<section class="empty">
      <h2>No asks yet</h2>
      <p>Find a book, tap <strong>Ask ${esc(P())}</strong>, and pick hardcover or paperback. You'll see ${esc(P())}'s answer here.</p>
      <button class="btn primary big" data-act="tab" data-tab="add">Find a book</button>
    </section>`;
  }
  return `<h2 class="page-title">My asks</h2>` + groups.map(([title, sts]) => {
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
  return `<div class="detail-head">
    ${cover(b, 'l')}
    <div>
      <h2 tabindex="-1">${esc(b.title)}</h2>
      <p class="muted">${esc((b.authors || []).join(', '))}</p>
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
  if (existing) body += `<div id="art-slot">${artCards(existing.id)}</div>`;
  if (r) body += `<div class="req-banner">${pill(r.status)} <span class="small">${esc(FMT[r.format_pref])} · asked ${fmtDate(r.created_at)}</span></div>`;

  if (isParent()) {
    if (r) body += `<div class="actions"><button class="btn primary" data-act="review" data-id="${r.id}">Open the request</button></div>`;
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
          <button type="button" class="btn small fav" data-act="fav" aria-pressed="false">♥ Favorite</button>
        </div>
      </div>
      <label class="field"><span class="label">Private note <span class="muted">(only you can see this)</span></span>
        <textarea id="book-note" rows="3" maxlength="2000" placeholder="Favorite quote, thoughts, who recommended it…"></textarea></label>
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
      <button class="btn" data-act="settings">Turn on notifications</button></section>`;
  }
  return `<h2 class="page-title">Book requests</h2>` + groups.map(([title, list]) => list.length ? `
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
        <label class="field"><span class="label">Price <span class="muted">(optional)</span></span><input name="price" type="number" inputmode="decimal" step="0.01" min="0" placeholder="0.00"></label>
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
      ${r ? pill(r.status) : ''}</div></li>`;
  };
  return `<h2 class="page-title">${esc(R())}'s books</h2>
    <p class="muted small">Gift ideas live on the wishlist. ${esc(R())}'s ratings and notes stay private.</p>
    <section class="group"><h3>Wishlist <span class="count">${want.length}</span></h3>
      ${want.length ? `<ul class="rows">${want.map(row).join('')}</ul>` : '<p class="muted">Empty for now.</p>'}</section>
    ${reading.length ? `<section class="group"><h3>Reading now</h3><ul class="rows">${reading.map(row).join('')}</ul></section>` : ''}
    <section class="group"><h3>Owns <span class="count">${own.length}</span></h3>
      ${own.length ? `<ul class="rows compact">${own.map(row).join('')}</ul>` : '<p class="muted">Nothing scanned in yet.</p>'}</section>
    ${isDemo ? '' : `<section class="group"><h3>Her book art <span class="count">${readyArt().length}</span></h3>${artProblems()}${artGallery()}</section>`}`;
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
    <section class="group"><h3>Notifications</h3>${push}</section>
    <section class="group"><h3>Home screen</h3>
      ${standalone ? '<p>Installed ✓</p>' : S.installPrompt ? '<button class="btn" data-act="install">Install Book Nook</button>' : '<p class="muted">In Chrome, tap ⋮ → <strong>Add to Home screen</strong> (or <strong>Install app</strong>). On iPhone Safari: Share → <strong>Add to Home Screen</strong>.</p>'}
      ${isParent() ? '' : '<p class="muted small">Once it is installed, Book Nook shows up when you tap Share on a book page.</p>'}
    </section>
    ${isDemo ? `<section class="group"><h3>Demo</h3>
      <p class="muted small">This is a practice copy. Nothing is saved online.</p>
      <div class="decide"><button class="btn" data-act="demo-switch">Switch to ${isParent() ? R() : P()}'s view</button>
      <button class="btn ghost" data-act="demo-reset" data-confirm="Tap again to reset">Reset demo</button></div></section>` : ''}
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
    <div class="login-art" aria-hidden="true">📚</div>
    <h2>Welcome to Book Nook</h2>
    <p class="muted">Your books, your wishlist, and a quick way to ask for the next one.</p>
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
      S.art = await db.art().catch(() => S.art);
      const fresh = S.art.find((a) => a.book_id === b.id && a.milestone === (patch.reading_status === 'reading' ? 'start' : 'finish')
        && ['pending', 'working'].includes(a.status));
      if (fresh) toast(patch.reading_status === 'reading' ? 'Happy reading! Your picture is being painted.' : 'You finished it! A new picture is on its way.');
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

const FORMS = {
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
