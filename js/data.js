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
    async art() { return ok(await sb.from('book_art').select('id, book_id, milestone, status, title, caption, storage_path, created_at, updated_at').order('created_at', { ascending: false })); },
    async artUrls(paths) {
      if (!paths.length) return {};
      const data = ok(await sb.storage.from('book-art').createSignedUrls(paths, 3600));
      return Object.fromEntries(data.filter((d) => d.signedUrl).map((d) => [d.path, d.signedUrl]));
    },
    async retryArt(id) { ok(await sb.rpc('retry_art', { p_art_id: id })); },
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
    const iron = books[4];
    return {
      role: 'reader',
      profiles: [
        { id: DAD, role: 'parent', display_name: 'Dad' },
        { id: KID, role: 'reader', display_name: 'Kiddo' },
      ],
      books,
      notes: {},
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
  let loggedIn = sessionStorage.getItem(KEY + '-in') === '1';

  return {
    demo: true,
    async session() { return loggedIn ? { demo: true } : null; },
    onAuth() {},
    async signIn() { loggedIn = true; sessionStorage.setItem(KEY + '-in', '1'); },
    async signUp() { loggedIn = true; sessionStorage.setItem(KEY + '-in', '1'); },
    async signOut() { loggedIn = false; sessionStorage.removeItem(KEY + '-in'); },
    async me() { return clone(st.profiles.find((p) => p.id === meId())); },
    async profiles() { return clone(st.profiles); },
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
    async art() { return []; },
    async artUrls() { return {}; },
    async retryArt() {},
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
