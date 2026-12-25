// Data layer. `db` talks to Supabase, or to an in-browser demo store when the
// app has no project configured yet (or the URL has ?demo).

import { SUPABASE_URL, SUPABASE_KEY } from './config.js';

export const isDemo = !SUPABASE_URL || new URLSearchParams(location.search).has('demo');

/* ======================= Supabase ======================= */

async function makeReal() {
  const { createClient } = await import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm');
  const sb = createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
  });
  const ok = ({ data, error }) => { if (error) throw error; return data; };
  let channel = null;

  return {
    async session() { return (await sb.auth.getSession()).data.session; },
    onAuth(cb) { sb.auth.onAuthStateChange((event, s) => cb(s, event)); },
    async signIn(email, password) { ok(await sb.auth.signInWithPassword({ email, password })); },
    async signUp(email, password) {
      const data = ok(await sb.auth.signUp({ email, password }));
      if (!data.session) throw new Error('confirm_email');
    },
    async signOut() { if (channel) sb.removeChannel(channel); channel = null; await sb.auth.signOut(); },
    async changePassword(pw) { ok(await sb.auth.updateUser({ password: String(pw) })); },
    async resetReaderPassword(pw) {
      const { data, error } = await sb.functions.invoke('reset-password', { body: { password: String(pw) } });
      if (error || data?.error) throw new Error(data?.error || error.message);
    },
    async me() {
      const { data: { user } } = await sb.auth.getUser();
      return ok(await sb.from('profiles').select('*').eq('id', user.id).single());
    },
    async profiles() { return ok(await sb.from('profiles').select('*')); },
    async books() { return ok(await sb.from('books').select('*').order('created_at', { ascending: false })); },
    async addBook(b) { return ok(await sb.from('books').insert(b).select().single()); },
    async updateBook(id, patch) { return ok(await sb.from('books').update(patch).eq('id', id).select().single()); },
    async deleteBook(id) { ok(await sb.from('books').delete().eq('id', id)); },
    async note(bookId) { return ok(await sb.from('book_notes').select('*').eq('book_id', bookId).maybeSingle()); },
    async saveNote(bookId, n) { ok(await sb.from('book_notes').upsert({ book_id: bookId, ...n })); },
    async requests() { return ok(await sb.from('requests').select('*').order('created_at', { ascending: false })); },
    async createRequest(r) { return ok(await sb.from('requests').insert(r).select().single()); },
    async updateRequest(id, patch) { return ok(await sb.from('requests').update(patch).eq('id', id).select().single()); },
    async notes() { return ok(await sb.from('book_notes').select('book_id, rating, favorite, tags')); },
    async quotes() { return ok(await sb.from('book_quotes').select('*').order('created_at', { ascending: false })); },
    async addQuote(q) { return ok(await sb.from('book_quotes').insert(q).select().single()); },
    async deleteQuote(id) { ok(await sb.from('book_quotes').delete().eq('id', id)); },
    async setGoal(n) { ok(await sb.rpc('set_reading_goal', { p_goal: n })); },
    async markWelcomeSeen() { ok(await sb.rpc('mark_welcome_seen')); },
    async setWelcomeNote(t) { ok(await sb.rpc('set_welcome_note', { p_note: t })); },
    async resetWelcome() { ok(await sb.rpc('reset_welcome')); },
    async setPurse(total, restart = false) { ok(await sb.rpc('set_purse', { p_total: total, p_restart: restart })); },
    async setPuzzle(word, riddle) { ok(await sb.rpc('set_puzzle', { p_word: word, p_riddle: riddle })); },
    async recaps() { return ok(await sb.from('year_recaps').select('*').order('year', { ascending: false })); },
    async makeRecap() {
      const { data, error } = await sb.functions.invoke('year-recap', { body: {} });
      if (data?.recap) return data.recap;
      let code = data?.error;
      if (!code && error?.context?.json) { try { code = (await error.context.json()).error; } catch { /* ignore */ } }
      throw new Error(code || error?.message || 'recap_failed');
    },
    async surprises() { return ok(await sb.from('surprises').select('*').order('created_at', { ascending: false })); },
    async addSurprise(x) { return ok(await sb.from('surprises').insert(x).select().single()); },
    async deleteSurprise(id) { ok(await sb.from('surprises').delete().eq('id', id)); },
    async giveSurprise(id) { ok(await sb.rpc('give_surprise', { p_id: id })); },
    async art() { return ok(await sb.from('book_art').select('id, book_id, milestone, status, title, caption, storage_path, created_at, updated_at').order('created_at', { ascending: false })); },
    async artUrls(paths) {
      if (!paths.length) return {};
      const data = ok(await sb.storage.from('book-art').createSignedUrls(paths, 3600));
      return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
    },
    async retryArt(id) { ok(await sb.rpc('retry_art', { p_art_id: id })); },
    async coloringPages() {
      return ok(await sb.from('coloring_pages').select('id, source, book_key, milestone, day, status, title, caption, storage_path, created_at, updated_at').order('created_at', { ascending: false }));
    },
    async coloringUrls(paths) {
      if (!paths.length) return {};
      const data = ok(await sb.storage.from('coloring').createSignedUrls(paths, 3600));
      return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
    },
    async coloringSvg(path) {
      const { data, error } = await sb.storage.from('coloring').download(path);
      if (error) throw error;
      return await data.text();
    },
    async coloringMap(id) { return ok(await sb.from('coloring_pages').select('map_png, map_meta').eq('id', id).single()); },
    async saveColoringMap(id, png, meta) { ok(await sb.rpc('save_coloring_map', { p_id: id, p_png: png, p_meta: meta })); },
    async coloringProgress() { return ok(await sb.from('coloring_progress').select('*')); },
    async saveColoringProgress(row) { ok(await sb.from('coloring_progress').upsert(row)); },
    async quizzes() {
      return ok(await sb.from('book_quizzes').select('id, book_id, part, title, status, error, n, rival, created_at, updated_at').order('created_at', { ascending: false }));
    },
    async quizQuestions(id) { return ok(await sb.from('book_quizzes').select('questions').eq('id', id).single()).questions || []; },
    async quizProgress() { return ok(await sb.from('quiz_progress').select('*')); },
    async saveQuizProgress(row) { ok(await sb.from('quiz_progress').upsert(row)); },
    async halfQuiz(bookId) { ok(await sb.rpc('request_half_quiz', { p_book: bookId })); },
    async retryQuiz(id) { ok(await sb.rpc('retry_quiz', { p_id: id })); },
    async savePush(s) { ok(await sb.rpc('save_push_subscription', { p_endpoint: s.endpoint, p_p256dh: s.p256dh, p_auth: s.auth })); },
    async notify(requestId) {
      try { await sb.functions.invoke('notify', { body: { request_id: requestId } }); } catch (e) { console.warn('notify failed', e); }
    },
    async resolveLink(url) {
      try {
        const { data, error } = await sb.functions.invoke('resolve-link', { body: { url } });
        return error ? {} : data || {};
      } catch { return {}; }
    },
    subscribe(cb) {
      if (channel) sb.removeChannel(channel);
      channel = sb.channel('book-nook')
        .on('postgres_changes', { event: '*', schema: 'public', table: 'requests' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'books' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'book_art' }, cb)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'book_quizzes' }, cb)
        .subscribe();
    },
  };
}

/* ======================= Demo ======================= */

function makeDemo() {
  const KEY = 'booknook-demo-v1';
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2));
  const now = () => new Date().toISOString();
  const cov = (i) => `https://covers.openlibrary.org/b/isbn/${i}-M.jpg?default=false`;
  const DAD = 'demo-dad', KID = 'demo-reader';

  function seed() {
    const b = (title, author, isbn13, format, shelf, reading_status, daysAgo) => ({
      id: uid(), reader_id: KID, work_key: null, isbn13, title, authors: [author], cover_url: cov(isbn13),
      year: null, pages: null, format, shelf, reading_status, started_at: null, finished_at: null,
      created_at: new Date(Date.now() - daysAgo * 864e5).toISOString(),
    });
    const books = [
      b('The Hunger Games', 'Suzanne Collins', '9780439023528', 'paperback', 'own', 'read', 40),
      b('Six of Crows', 'Leigh Bardugo', '9781250076960', 'paperback', 'own', 'read', 30),
      b("A Good Girl's Guide to Murder", 'Holly Jackson', '9781984896360', 'paperback', 'own', 'reading', 10),
      b('Fourth Wing', 'Rebecca Yarros', '9781649374042', 'hardcover', 'own', 'read', 8),
      b('Iron Flame', 'Rebecca Yarros', '9781649374172', null, 'want', 'none', 2),
    ];
    Object.assign(books[0], { pages: 374, series_name: 'The Hunger Games', series_no: 1, next_title: 'Catching Fire', next_author: 'Suzanne Collins', finished_at: `${new Date().getFullYear()}-03-14` });
    Object.assign(books[1], { pages: 465, series_name: 'Six of Crows', series_no: 1, next_title: 'Crooked Kingdom', next_author: 'Leigh Bardugo', finished_at: `${new Date().getFullYear()}-06-02` });
    Object.assign(books[3], { pages: 517, series_name: 'The Empyrean', series_no: 1, next_title: 'Iron Flame', next_author: 'Rebecca Yarros', finished_at: `${new Date().getFullYear()}-11-20` });
    const iron = books[4];
    return {
      role: 'reader',
      profiles: [
        { id: DAD, role: 'parent', display_name: 'Father' },
        { id: KID, role: 'reader', display_name: 'Kiddo' },
      ],
      books,
      notes: {},
      quotes: [], recaps: [], surprises: [], goal: null, welcomeSeen: null, welcomeNote: 'Merry Christmas! Happy reading. Love, Father',
      purseTotal: 200, purseStart: new Date(Date.now() - 864e5).toISOString(), puzzleWord: null,
      puzzleRiddle: null,
      requests: [{
        id: uid(), reader_id: KID, book_id: iron.id, format_pref: 'hardcover', isbn13: '9781649374172',
        note: 'Need to know what happens next!!', urgency: 3, status: 'pending', parent_note: null,
        price: null, eta: null, created_at: iron.created_at, decided_at: null, ordered_at: null, arrived_at: null,
      }],
    };
  }

  let st;
  try { st = JSON.parse(localStorage.getItem(KEY)); } catch { st = null; }
  if (!st) st = seed();
  const save = () => localStorage.setItem(KEY, JSON.stringify(st));
  save();
  const listeners = [];
  const changed = () => { save(); listeners.forEach((f) => setTimeout(f, 0)); };
  const meId = () => (st.role === 'parent' ? DAD : KID);
  const clone = (x) => JSON.parse(JSON.stringify(x));
  const extras = (id) => (id === KID
    ? { reading_goal: st.goal ?? null, welcome_seen_at: st.welcomeSeen ?? null }
    : { welcome_note: st.welcomeNote ?? null, purse_total: st.purseTotal ?? null, purse_start: st.purseStart ?? null,
      puzzle_word: st.puzzleWord ?? null, puzzle_riddle: st.puzzleRiddle ?? null });
  const ensure = () => { st.quotes ||= []; st.recaps ||= []; st.surprises ||= []; };
  let loggedIn = sessionStorage.getItem(KEY + '-in') === '1';

  return {
    demo: true,
    async session() { return loggedIn ? { demo: true } : null; },
    onAuth() {},
    async signIn() { loggedIn = true; sessionStorage.setItem(KEY + '-in', '1'); },
    async signUp() { loggedIn = true; sessionStorage.setItem(KEY + '-in', '1'); },
    async signOut() { loggedIn = false; sessionStorage.removeItem(KEY + '-in'); },
    async me() { return { ...clone(st.profiles.find((p) => p.id === meId())), ...extras(meId()) }; },
    async profiles() { return st.profiles.map((p) => ({ ...clone(p), ...extras(p.id) })); },
    async books() { return clone([...st.books].sort((a, b) => b.created_at.localeCompare(a.created_at))); },
    async addBook(b) {
      const row = { id: uid(), reader_id: KID, shelf: 'want', reading_status: 'none', format: null, created_at: now(), ...b };
      st.books.push(row); changed(); return clone(row);
    },
    async updateBook(id, patch) { const b = st.books.find((x) => x.id === id); Object.assign(b, patch); changed(); return clone(b); },
    async deleteBook(id) {
      st.books = st.books.filter((x) => x.id !== id);
      st.requests = st.requests.filter((r) => r.book_id !== id);
      delete st.notes[id]; changed();
    },
    async note(bookId) { return clone(st.notes[bookId] || null); },
    async saveNote(bookId, n) { st.notes[bookId] = { ...(st.notes[bookId] || {}), ...n, book_id: bookId }; changed(); },
    async requests() { return clone([...st.requests].sort((a, b) => b.created_at.localeCompare(a.created_at))); },
    async createRequest(r) {
      const row = { id: uid(), reader_id: KID, status: 'pending', parent_note: null, price: null, eta: null,
        created_at: now(), decided_at: null, ordered_at: null, arrived_at: null, urgency: 1, ...r };
      st.requests.push(row); changed(); return clone(row);
    },
    async updateRequest(id, patch) {
      const r = st.requests.find((x) => x.id === id);
      if (patch.status && patch.status !== r.status) {
        if (['approved', 'declined', 'not_now', 'talk'].includes(patch.status)) r.decided_at = now();
        if (patch.status === 'ordered') r.ordered_at = now();
        if (patch.status === 'arrived') {
          r.arrived_at = now();
          const b = st.books.find((x) => x.id === r.book_id);
          if (b) { b.shelf = 'own'; if (r.format_pref !== 'either') b.format = r.format_pref; if (r.isbn13) b.isbn13 = r.isbn13; }
        }
      }
      Object.assign(r, patch); changed(); return clone(r);
    },
    async notes() { return Object.values(clone(st.notes)).map((n) => ({ tags: [], ...n })); },
    async quotes() { ensure(); return clone(st.quotes); },
    async addQuote(q) { ensure(); const row = { id: uid(), created_at: now(), ...q }; st.quotes.unshift(row); changed(); return clone(row); },
    async deleteQuote(id) { ensure(); st.quotes = st.quotes.filter((x) => x.id !== id); changed(); },
    async setGoal(n) { st.goal = n; changed(); },
    async markWelcomeSeen() { st.welcomeSeen = st.welcomeSeen || now(); changed(); },
    async setWelcomeNote(t) { st.welcomeNote = String(t || '').trim() || null; changed(); },
    async resetWelcome() { st.welcomeSeen = null; changed(); },
    async setPurse(total, restart = false) {
      st.purseTotal = total;
      st.purseStart = total == null ? null : (restart || !st.purseStart ? now() : st.purseStart); changed();
    },
    async setPuzzle(word, riddle) {
      const w = String(word || '').toUpperCase().replace(/[^A-Z]/g, '');
      if (w && (w.length < 3 || w.length > 8)) throw new Error('bad_word');
      st.puzzleWord = w || null; st.puzzleRiddle = String(riddle || '').trim() || null; changed();
    },
    async recaps() { ensure(); return clone(st.recaps); },
    async makeRecap() {
      ensure();
      const year = new Date().getMonth() === 0 ? new Date().getFullYear() - 1 : new Date().getFullYear();
      const have = st.recaps.find((r) => r.year === year);
      if (have) return clone(have);
      const read = st.books.filter((b) => b.reading_status === 'read');
      if (!read.length) throw new Error('nothing_yet');
      const row = { year, headline: 'The year of fierce heroines', created_at: now(),
        summary: `This is a practice recap. In the real app, Claude writes this from your year: ${read.map((b) => b.title).join(', ')}.

It only gets written once a year, in late December.`,
        stats: { year, books_read: read.length, pages: read.reduce((n, b) => n + (b.pages || 0), 0), top_tropes: [], five_stars: [], favorites: [],
          books: read.map((b) => ({ id: b.id, title: b.title, author: b.authors[0], rating: st.notes[b.id]?.rating || null })) } };
      st.recaps.push(row); changed(); return clone(row);
    },
    async surprises() { ensure(); return clone(st.surprises); },
    async addSurprise(x) { ensure(); const row = { id: uid(), created_at: now(), given_at: null, ...x }; st.surprises.unshift(row); changed(); return clone(row); },
    async deleteSurprise(id) { ensure(); st.surprises = st.surprises.filter((x) => x.id !== id); changed(); },
    async giveSurprise(id) {
      ensure();
      const x = st.surprises.find((y) => y.id === id); x.given_at = now();
      const b = st.books.find((y) => y.id === x.book_id); if (b) { b.shelf = 'own'; if (x.format) b.format = x.format; }
      changed();
    },
    async art() { return []; },
    async artUrls() { return {}; },
    async retryArt() {},
    async coloringPages() { return []; },
    async coloringUrls() { return {}; },
    async coloringSvg() { throw new Error('demo'); },
    async coloringMap() { return {}; },
    async saveColoringMap() {},
    async coloringProgress() { return Object.values(clone(st.cprog || {})); },
    // Saved quietly (no re-render): progress changes many times while she colors.
    async saveColoringProgress(row) { st.cprog ||= {}; st.cprog[row.page_key] = { ...row, updated_at: now() }; save(); },
    // Practice climbs: made-up questions, ready right away.
    async quizzes() {
      return st.books.flatMap((b) => {
        const parts = b.reading_status === 'read' ? ['start', 'half', 'summit'] : b.reading_status === 'reading' ? ['start', ...(st.half?.[b.id] ? ['half'] : [])] : [];
        return parts.map((part) => ({ id: `${b.id}:${part}`, book_id: b.id, part, title: b.title, status: 'ready', error: null, n: 10, created_at: b.created_at, updated_at: b.created_at,
          rival: { name: 'Practice', intro: 'This is a practice rival. The real app writes one from your book.', win: 'Nicely climbed.', lose: 'Practice makes perfect.' } }));
      });
    },
    async quizQuestions() {
      return Array.from({ length: 10 }, (_, i) => ({ id: i, q: `Practice question ${i + 1}: what is ${i + 2} + ${i + 3}?`, a: String(2 * i + 5), w: [String(2 * i + 4), String(2 * i + 6), String(2 * i + 8)] }));
    },
    async quizProgress() { return Object.values(clone(st.qprog || {})); },
    async saveQuizProgress(row) { st.qprog ||= {}; st.qprog[row.quiz_id] = clone(row); save(); },
    async halfQuiz(bookId) { st.half ||= {}; st.half[bookId] = true; changed(); },
    async retryQuiz() {},
    async savePush() {},
    async notify() {},
    async resolveLink() { return {}; },
    subscribe(cb) { listeners.length = 0; listeners.push(cb); },
    /* demo-only helpers */
    async switchRole() { st.role = st.role === 'parent' ? 'reader' : 'parent'; save(); },
    async reset() { localStorage.removeItem(KEY); st = seed(); save(); },
  };
}

export const db = isDemo ? makeDemo() : await makeReal();
