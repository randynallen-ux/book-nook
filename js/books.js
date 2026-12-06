// Book data: ISBN maths, Open Library / Google Books lookups, shared-link
// parsing and store links. No API keys needed.

const OL = 'https://openlibrary.org';
const GB = 'https://www.googleapis.com/books/v1/volumes';

/* ---------- ISBN ---------- */

export const cleanIsbn = (s) => String(s || '').toUpperCase().replace(/[^0-9X]/g, '');

export function validIsbn13(s) {
  if (!/^97[89]\d{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += +s[i] * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === +s[12];
}

export function validIsbn10(s) {
  if (!/^\d{9}[\dX]$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 10; i++) sum += (s[i] === 'X' ? 10 : +s[i]) * (10 - i);
  return sum % 11 === 0;
}

export function isbn10to13(s) {
  const b = '978' + s.slice(0, 9);
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += +b[i] * (i % 2 ? 3 : 1);
  return b + ((10 - (sum % 10)) % 10);
}

export function isbn13to10(s) {
  if (!s || !s.startsWith('978')) return null;
  const b = s.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += +b[i] * (10 - i);
  const c = (11 - (sum % 11)) % 11;
  return b + (c === 10 ? 'X' : c);
}

/** Any ISBN-10/13 string (with or without dashes) → ISBN-13, or null. */
export function toIsbn13(raw) {
  const s = cleanIsbn(raw);
  if (validIsbn13(s)) return s;
  if (validIsbn10(s)) return isbn10to13(s);
  return null;
}

/* ---------- formats ---------- */

export function normFormat(s) {
  const f = String(s || '').toLowerCase();
  if (/hard ?(cover|back)|library binding|board/.test(f)) return 'hardcover';
  if (/paper|mass market|soft|trade/.test(f)) return 'paperback';
  return null;
}

export const coverFromId = (id) => (id ? `https://covers.openlibrary.org/b/id/${id}-M.jpg` : null);
export const coverFromIsbn = (isbn) => (isbn ? `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg?default=false` : null);

const yearOf = (d) => {
  const m = String(d || '').match(/\b(1[5-9]\d\d|20\d\d)\b/);
  return m ? +m[1] : null;
};

async function getJson(url, ms = 9000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { signal: ctl.signal });
    if (!r.ok) return null;
    return await r.json();
  } catch {
    return null;
  } finally {
    clearTimeout(t);
  }
}

/* ---------- search & lookup ---------- */

const SEARCH_FIELDS = 'key,title,author_name,cover_i,first_publish_year,number_of_pages_median,isbn';

function fromSearchDoc(d) {
  return {
    work_key: d.key || null,
    title: d.title,
    authors: d.author_name || [],
    cover_url: coverFromId(d.cover_i),
    year: d.first_publish_year || null,
    pages: d.number_of_pages_median || null,
    isbn13: null,
    format: null,
  };
}

/** Free-text search (title, author, series). */
export async function searchBooks(q) {
  const url = `${OL}/search.json?q=${encodeURIComponent(q)}&fields=${SEARCH_FIELDS}&limit=20&lang=en`;
  const j = await getJson(url);
  if (j?.docs?.length) return j.docs.filter((d) => d.title).map(fromSearchDoc);
  // Fallback: Google Books
  const g = await getJson(`${GB}?q=${encodeURIComponent(q)}&printType=books&maxResults=20&langRestrict=en`);
  return (g?.items || []).map(fromGoogle).filter((b) => b.title);
}

function fromGoogle(item) {
  const v = item.volumeInfo || {};
  const ids = v.industryIdentifiers || [];
  const i13 = ids.find((x) => x.type === 'ISBN_13')?.identifier;
  const i10 = ids.find((x) => x.type === 'ISBN_10')?.identifier;
  const img = v.imageLinks?.thumbnail || v.imageLinks?.smallThumbnail;
  return {
    work_key: null,
    title: v.subtitle && v.title && v.title.length < 40 ? `${v.title}: ${v.subtitle}` : v.title,
    authors: v.authors || [],
    cover_url: img ? img.replace(/^http:/, 'https:') : null,
    year: yearOf(v.publishedDate),
    pages: v.pageCount || null,
    isbn13: i13 || (i10 ? toIsbn13(i10) : null),
    format: null,
    description: v.description || null,
  };
}

/** Exact edition by ISBN → book object with format if known. */
export async function lookupIsbn(isbn13) {
  const [s, ed] = await Promise.all([
    getJson(`${OL}/search.json?isbn=${isbn13}&fields=${SEARCH_FIELDS}&limit=1`),
    getJson(`${OL}/isbn/${isbn13}.json`),
  ]);
  const doc = s?.docs?.[0];
  if (doc || ed) {
    const b = doc ? fromSearchDoc(doc) : {
      work_key: ed.works?.[0]?.key || null, title: ed.title, authors: [], cover_url: null,
      year: null, pages: null,
    };
    b.isbn13 = isbn13;
    b.format = normFormat(ed?.physical_format);
    if (ed?.number_of_pages) b.pages = ed.number_of_pages;
    if (ed?.covers?.[0] > 0) b.cover_url = coverFromId(ed.covers[0]);
    else if (!b.cover_url) b.cover_url = coverFromIsbn(isbn13);
    if (!b.work_key && ed?.works?.[0]?.key) b.work_key = ed.works[0].key;
    if (b.title) return b;
  }
  const g = await getJson(`${GB}?q=isbn:${isbn13}`);
  if (g?.items?.[0]) {
    const b = fromGoogle(g.items[0]);
    b.isbn13 = isbn13;
    return b;
  }
  return null;
}

// ISBN blocks of big UK publishers (HarperCollins UK, Penguin UK, Little Brown UK,
// Transworld, Bloomsbury UK, Pan Macmillan, Hodder, Scholastic UK, S&S UK…).
// Used only to rank US editions first; not a hard rule.
const UK_PREFIXES = ['978000', '9780141', '9780241', '9780349', '9780751', '9780552', '9780099', '9780755',
  '9781408', '9781526', '9781529', '9781398', '9781444', '9781473', '9781407', '9781471', '9781472', '9781409'];
// English-language ISBN groups: 978-0, 978-1, 979-8 (US).
const englishIsbn = (i) => /^(9780|9781|9798)/.test(i);

function regionScore(e, isbn13) {
  const places = (e.publish_places || []).join(' ');
  const pubs = (e.publishers || []).join(' ');
  let s = 0;
  if (/USA|United States|New York|,\s?[A-Z]{2}\b/.test(places) || /u$/.test(e.publish_country || '')) s += 2;
  if (isbn13.startsWith('9798')) s += 2;
  if (/London|United Kingdom|\bUK\b|England|Scotland/i.test(places) || /k$/.test(e.publish_country || '')
    || /\b(Ltd|Limited)\b/.test(pubs) || UK_PREFIXES.some((p) => isbn13.startsWith(p))) s -= 3;
  return s;
}

/**
 * Best US-market hardcover and paperback editions of a work (newest wins
 * among equally US-looking ones). Open Library's format data is incomplete,
 * so "none listed" ≠ "doesn't exist". `uk: true` = only a UK edition was found.
 */
export async function editionsByFormat(workKey) {
  const out = { hardcover: null, paperback: null, checked: false };
  if (!workKey) return out;
  const j = await getJson(`${OL}${workKey}/editions.json?limit=300`, 12000);
  if (!j?.entries) return out;
  out.checked = true;
  for (const e of j.entries) {
    const fmt = normFormat(e.physical_format);
    if (!fmt) continue;
    const langs = (e.languages || []).map((l) => l.key);
    if (langs.length && !langs.includes('/languages/eng')) continue;
    const isbn13 = [...(e.isbn_13 || []), ...(e.isbn_10 || [])].map(toIsbn13).find((i) => i && englishIsbn(i));
    if (!isbn13) continue;
    const cand = {
      isbn13, year: yearOf(e.publish_date), score: regionScore(e, isbn13),
      cover_url: e.covers?.[0] > 0 ? coverFromId(e.covers[0]) : null,
    };
    const cur = out[fmt];
    if (!cur || cand.score > cur.score || (cand.score === cur.score && (cand.year || 0) > (cur.year || 0))) out[fmt] = cand;
  }
  for (const f of ['hardcover', 'paperback']) if (out[f]) out[f].uk = out[f].score < 0;
  return out;
}

export const amazonSearch = ({ title, authors, format }) =>
  `https://www.amazon.com/s?k=${encodeURIComponent([title, authors?.[0], format && format !== 'either' ? format : ''].filter(Boolean).join(' '))}&i=stripbooks`;

/** Description, subjects and page count for the detail / review screens. */
export async function bookDetails(book) {
  const d = { description: book.description || null, subjects: [], pages: book.pages || null, maturity: null };
  if (book.work_key) {
    const w = await getJson(`${OL}${book.work_key}.json`);
    if (w) {
      const desc = typeof w.description === 'string' ? w.description : w.description?.value;
      if (desc && !d.description) d.description = desc;
      d.subjects = (w.subjects || []).filter((s) => s.length < 40).slice(0, 8);
    }
  }
  if (!d.description || !d.pages) {
    const q = book.isbn13
      ? `isbn:${book.isbn13}`
      : `intitle:${book.title}${book.authors?.[0] ? ` inauthor:${book.authors[0]}` : ''}`;
    const g = await getJson(`${GB}?q=${encodeURIComponent(q)}&maxResults=1`);
    const v = g?.items?.[0]?.volumeInfo;
    if (v) {
      if (!d.description && v.description) d.description = v.description;
      if (!d.pages && v.pageCount) d.pages = v.pageCount;
      if (v.maturityRating === 'MATURE') d.maturity = 'Google Books marks this as mature';
      if (!d.subjects.length && v.categories) d.subjects = v.categories.slice(0, 6);
    }
  }
  if (d.description) {
    d.description = d.description
      .replace(/<[^>]+>/g, ' ')
      .replace(/\(\[source\]\[\d+\]\)|\[\d+\]: http\S+|-{3,}[\s\S]*$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return d;
}

/* ---------- shared links ---------- */

export function findUrl(...parts) {
  for (const p of parts) {
    const m = String(p || '').match(/https?:\/\/[^\s<>"']+/);
    if (m) return m[0].replace(/[).,]+$/, '');
  }
  return null;
}

/** Turns words from a shared message into a search query (best effort). */
export function textToQuery(...parts) {
  let t = parts.filter(Boolean).join(' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(check out|check this out|look at|i found|on amazon|amazon\.com|goodreads|barnes\s*&\s*noble|bookshop\.org)\b[:]?/gi, ' ')
    .replace(/\s*[|–—]\s*.*$/, '')
    .replace(/:\s*\d{10,13}.*$/, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (t.length > 90) t = t.slice(0, 90);
  return t;
}

const slugWords = (s) => decodeURIComponent(s || '').replace(/[-_+]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * Reads a store/review-site link. Returns
 *  { isbn13 } exact edition, or
 *  { resolve: true } needs the server to follow a short link / read the page, or
 *  { query, kindle? } words to search with.
 */
export function parseLink(url) {
  let u;
  try { u = new URL(url); } catch { return {}; }
  const host = u.hostname.toLowerCase().replace(/^(www|m|smile)\./, '');
  const path = decodeURIComponent(u.pathname);

  for (const m of (path + ' ' + u.search).match(/97[89]\d{10}/g) || []) {
    if (validIsbn13(m)) return { isbn13: m };
  }

  if (/(^|\.)amazon\./.test(host)) {
    const m = path.match(/\/(?:dp|gp\/product|gp\/aw\/d|o\/ASIN|exec\/obidos\/ASIN)\/([A-Z0-9]{10})/i);
    const slug = path.split('/').filter(Boolean)[0];
    const query = slug && !/^(dp|gp|s|o|exec)$/i.test(slug) ? slugWords(slug) : '';
    if (m) {
      const asin = m[1].toUpperCase();
      if (validIsbn10(asin)) return { isbn13: isbn10to13(asin) };
      return { kindle: true, query };
    }
    return { query };
  }
  if (host === 'a.co' || host === 'amzn.to' || host === 'amzn.com') return { resolve: true };
  if (/goodreads\.com$/.test(host)) {
    const m = path.match(/\/book\/show\/\d+[.-]?([^/?]*)/);
    return { resolve: true, query: m ? slugWords(m[1]) : '' };
  }
  if (/bookshop\.org$/.test(host)) {
    const m = path.match(/\/(?:p\/books|books)\/([^/]+)/);
    return { query: m ? slugWords(m[1]) : '' };
  }
  if (/barnesandnoble\.com$/.test(host)) {
    const m = path.match(/\/w\/([^/]+)/);
    return { query: m ? slugWords(m[1]) : '' };
  }
  return {};
}

/* ---------- buying ---------- */

export function buyLinks({ isbn13, title, authors, format }) {
  const isbn10 = isbn13to10(isbn13);
  const words = [title, authors?.[0], format && format !== 'either' ? format : ''].filter(Boolean).join(' ');
  const q = encodeURIComponent(isbn13 || words);
  return [
    {
      store: 'Amazon',
      url: isbn10 ? `https://www.amazon.com/dp/${isbn10}` : `https://www.amazon.com/s?k=${encodeURIComponent(words)}&i=stripbooks`,
    },
    { store: 'Bookshop.org', url: `https://bookshop.org/search?keywords=${q}` },
    { store: 'Barnes & Noble', url: `https://www.barnesandnoble.com/s/${q}` },
  ];
}

export const lookupLinks = (title) => [
  { label: 'Common Sense Media', url: `https://www.commonsensemedia.org/search/${encodeURIComponent(title)}` },
  { label: 'Goodreads', url: `https://www.goodreads.com/search?q=${encodeURIComponent(title)}` },
];
