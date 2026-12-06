// "My year in books": written once per year per reader, from Dec 20 through January.
// The numbers are counted here; Claude writes the headline and a short, warm summary.
// Once a year's recap exists it is returned as-is and never rewritten.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-art-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);

// Which year can be recapped right now (US Eastern time), or null outside the window.
export function recapYear(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "numeric", day: "numeric" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const y = +p.year, m = +p.month, d = +p.day;
  if (m === 12 && d >= 20) return y;
  if (m === 1) return y - 1;
  return null;
}

const SYSTEM = `You write the "My year in books" recap inside a teenage girl's private reading app, in the spirit of a year-end "Wrapped". You get her real reading stats for the year.

Write:
- headline: a short, fun title for her reading year (at most 60 characters), drawn from what she actually read (a vibe, a favorite trope, a series she devoured). No year number, no emoji.
- summary: 2 or 3 short paragraphs, 90-170 words total, speaking to her ("you"). Celebrate specifics: name a few of her books, her favorite tropes, a five-star read, the longest book, a series. Warm, a little playful, never cheesy or preachy. Don't lecture about reading more. If she only read a few books, make that feel like a great start rather than a small number.

Rules: use only the facts given; don't invent numbers, books or plot details. No spoilers beyond what a title or series name reveals. Don't mention books she rated 1 or 2 stars by name. Plain text paragraphs separated by a blank line; no markdown, no lists, no emoji.`;

const SCHEMA = {
  type: "object",
  properties: { headline: { type: "string" }, summary: { type: "string" } },
  required: ["headline", "summary"],
  additionalProperties: false,
};

async function buildStats(readerId: string, year: number) {
  const from = `${year}-01-01`, to = `${year}-12-31`;
  const { data: books } = await admin.from("books")
    .select("id, title, authors, pages, reading_status, finished_at, series_name, series_no")
    .eq("reader_id", readerId).gte("finished_at", from).lte("finished_at", to);
  const read = (books ?? []).filter((b) => b.reading_status === "read");
  const dnf = (books ?? []).filter((b) => b.reading_status === "dnf").length;
  const ids = read.map((b) => b.id);
  const { data: notes } = ids.length
    ? await admin.from("book_notes").select("book_id, rating, favorite, tags").in("book_id", ids)
    : { data: [] };
  const noteBy = new Map((notes ?? []).map((n) => [n.book_id, n]));
  const { count: quotes } = await admin.from("book_quotes").select("id", { count: "exact", head: true })
    .eq("reader_id", readerId).gte("created_at", from).lte("created_at", `${to}T23:59:59Z`);
  const { count: art } = await admin.from("book_art").select("id", { count: "exact", head: true })
    .eq("reader_id", readerId).eq("status", "ready").gte("created_at", from).lte("created_at", `${to}T23:59:59Z`);

  const tagCount = new Map<string, number>();
  const authorCount = new Map<string, number>();
  const seriesCount = new Map<string, number>();
  const months = Array(12).fill(0);
  let pages = 0, rated = 0, ratingSum = 0;
  let longest: { title: string; pages: number } | null = null;
  for (const b of read) {
    const n = noteBy.get(b.id);
    for (const t of n?.tags ?? []) tagCount.set(t, (tagCount.get(t) ?? 0) + 1);
    const a = (b.authors ?? [])[0];
    if (a) authorCount.set(a, (authorCount.get(a) ?? 0) + 1);
    if (b.series_name) seriesCount.set(b.series_name, (seriesCount.get(b.series_name) ?? 0) + 1);
    if (b.pages) { pages += b.pages; if (!longest || b.pages > longest.pages) longest = { title: b.title, pages: b.pages }; }
    if (n?.rating) { rated++; ratingSum += n.rating; }
    if (b.finished_at) months[+b.finished_at.slice(5, 7) - 1]++;
  }
  const top = (m: Map<string, number>, k: number) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, k);
  const busiest = months.indexOf(Math.max(...months));
  return {
    year,
    books_read: read.length,
    pages,
    did_not_finish: dnf,
    longest,
    top_tropes: top(tagCount, 3).map(([tag, n]) => ({ tag, n })),
    top_author: top(authorCount, 1).filter(([, n]) => n > 1).map(([name, n]) => ({ name, n }))[0] ?? null,
    series: top(seriesCount, 3).map(([name, n]) => ({ name, n })),
    average_rating: rated ? Math.round((ratingSum / rated) * 10) / 10 : null,
    five_stars: read.filter((b) => noteBy.get(b.id)?.rating === 5).map((b) => b.title),
    favorites: read.filter((b) => noteBy.get(b.id)?.favorite).map((b) => b.title),
    busiest_month: read.length > 1 ? new Date(Date.UTC(year, busiest, 15)).toLocaleString("en-US", { month: "long" }) : null,
    quotes_saved: quotes ?? 0,
    pictures: art ?? 0,
    books: read.map((b) => ({
      id: b.id, title: b.title, author: (b.authors ?? [])[0] ?? null,
      rating: noteBy.get(b.id)?.rating ?? null, finished_at: b.finished_at,
    })),
  };
}

async function write(stats: Awaited<ReturnType<typeof buildStats>>) {
  const forClaude = {
    ...stats,
    books: stats.books.map((b) => ({ title: b.title, author: b.author, rating: b.rating })),
  };
  const client = new Anthropic();
  // deno-lint-ignore no-explicit-any
  const params: any = {
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: `Her reading year:\n${JSON.stringify(forClaude, null, 1)}` }],
  };
  const res = await client.beta.messages.create(params);
  if (res.stop_reason === "refusal" || res.stop_reason === "max_tokens") throw new Error(`Claude stopped: ${res.stop_reason}`);
  const text = res.content.find((b: { type: string }) => b.type === "text") as { text: string } | undefined;
  if (!text) throw new Error("Claude returned nothing");
  const out = JSON.parse(text.text) as { headline: string; summary: string };
  return { headline: out.headline.trim().slice(0, 80), summary: out.summary.trim().slice(0, 2000) };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const body = await req.json().catch(() => ({}));
    let readerId: string;
    let year: number | null = recapYear();
    let dryRun = false;

    // Admin test path (shared secret): any year, optional dry run that saves nothing.
    const { data: cfg } = await admin.rpc("get_art_config");
    const secret = req.headers.get("x-art-secret");
    if (secret && cfg?.art_secret && secret === cfg.art_secret) {
      readerId = String(body.reader_id || "");
      year = Number(body.year) || year;
      dryRun = body.dry_run !== false;
    } else {
      const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
      const { data: { user } } = await admin.auth.getUser(jwt);
      if (!user) return json({ error: "unauthorized" }, 401);
      const { data: me } = await admin.from("profiles").select("role").eq("id", user.id).single();
      if (me?.role !== "reader") return json({ error: "not_reader" }, 403);
      readerId = user.id;
    }
    if (!year) return json({ error: "not_yet" }, 400);

    if (!dryRun) {
      const { data: existing } = await admin.from("year_recaps").select("*").eq("reader_id", readerId).eq("year", year).maybeSingle();
      if (existing) return json({ recap: existing });
    }

    const stats = await buildStats(readerId, year);
    if (!stats.books_read) return json({ error: "nothing_yet", year }, 400);
    const { headline, summary } = await write(stats);
    const row = { reader_id: readerId, year, headline, summary, stats };
    if (dryRun) return json({ recap: row, dry_run: true });

    await admin.from("year_recaps").upsert(row, { onConflict: "reader_id,year", ignoreDuplicates: true });
    const { data: saved } = await admin.from("year_recaps").select("*").eq("reader_id", readerId).eq("year", year).single();
    return json({ recap: saved });
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
