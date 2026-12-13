// Paints one book picture. Called only by the database (books_make_art trigger or
// the parent's retry), with the shared secret from private.config. Claude writes the
// picture prompt and caption; Recraft paints it; the image goes to the private
// "book-art" bucket. Secrets needed: ANTHROPIC_API_KEY, RECRAFT_API_KEY.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const SYSTEM = `You are the art director for a teenage girl's personal reading journal app. When she starts or finishes a book, the app gives her one illustration made for that moment. You write the prompt for the image generator (Recraft) and a short caption she will see under the picture.

What makes a great picture here:
- It features the book's main character or characters, drawn to match how the book describes them: age, hair, eyes, skin, build, clothing, signature items, creatures or companions. Describe them visually; the image model does not know the book, so a name alone draws nothing. You may include first names in the prompt, but the visual description is what matters.
- It shows them in a specific, recognizable setting or moment from the story, with lighting and mood that fit the book's tone.
- It is a rich, painterly book illustration (choose the medium that suits the book: oil painting, gouache, watercolor and ink, luminous digital painting, etc.). Not photorealistic, and not a copy of any edition's cover art or any film or TV adaptation; never describe a real actor's likeness.
- No text of any kind in the image: no title, letters, captions, signatures or watermarks. Say so in the prompt.
- Keep it appropriate for a 13-17 year old even if the book is for older readers: no gore, nudity or sexual content. Danger and drama are fine.
- Portrait orientation (2:3). A clear focal point.

Spoilers:
- For a "start" picture she has only just begun. Use only the premise and the first chapters: who the main character is, where the story opens, the inciting situation. Nothing from later in the book, not even hints. The caption must be spoiler-free.
- For a "finish" picture she has read the whole book. This is her trophy for finishing, framed in gold in her journal, so make it the most elaborate picture the app gives: the book's single most iconic moment (the scene fans of the book would name first, often the climax or ending), told in one epic, cinematic composition. Show the main characters together with their companions, creatures or rivals where the moment includes them, in a grand, story-specific setting filled with meaningful detail: signature objects, magic, architecture, weather and light drawn from the book. Ask for dramatic lighting, rich layered depth from foreground to distance, and the finish of a masterful fantasy book illustration. The caption can reference the moment in a way that will mean something to someone who has read it.
- If a "start" picture already exists for this book, keep the characters' appearance consistent with it.

If you don't know this book well, don't invent plot details or character appearances that could be wrong. Build the scene from the title, author and description you're given, set known_book to false, and keep the caption general.

Series: if this book is part of a series, give the series name and this book's number in it, and the next main book in the series (title and author) if it has been published or announced. Skip novellas and companion books when choosing "next" unless they are numbered in the main reading order. If it's the last book, a standalone, or you aren't sure, use null for anything you don't know.

prompt: 60-170 words for a "start" picture, 140-260 words for a "finish" picture, a single paragraph written as an image description (subject, appearance, action, setting, light, palette, medium, composition), ending with "No text, letters or words anywhere in the image."
caption: one warm sentence, at most 140 characters, speaking to her ("you").`;

const SCHEMA = {
  type: "object",
  properties: {
    known_book: { type: "boolean" },
    prompt: { type: "string" },
    caption: { type: "string" },
    series_name: { anyOf: [{ type: "string" }, { type: "null" }] },
    series_number: { anyOf: [{ type: "number" }, { type: "null" }] },
    next_title: { anyOf: [{ type: "string" }, { type: "null" }] },
    next_author: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
  required: ["known_book", "prompt", "caption", "series_name", "series_number", "next_title", "next_author"],
  additionalProperties: false,
};

type Art = {
  id: string; reader_id: string; book_id: string | null; book_key: string;
  milestone: "start" | "finish"; title: string; attempts: number;
};

async function openLibraryInfo(workKey: string | null, isbn13: string | null) {
  const get = async (url: string) => {
    const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
    return r.ok ? await r.json() : null;
  };
  try {
    let key = workKey;
    if (!key && isbn13) key = (await get(`https://openlibrary.org/isbn/${isbn13}.json`))?.works?.[0]?.key ?? null;
    if (!key || !/^\/works\/OL\d+W$/.test(key)) return {};
    const w = await get(`https://openlibrary.org${key}.json`);
    const d = typeof w?.description === "string" ? w.description : w?.description?.value;
    return {
      description: typeof d === "string" ? d.slice(0, 2500) : undefined,
      subjects: Array.isArray(w?.subjects) ? w.subjects.slice(0, 15).join(", ") : undefined,
    };
  } catch {
    return {};
  }
}

async function writePrompt(art: Art, book: Record<string, unknown> | null, startPrompt: string | null) {
  const info = await openLibraryInfo((book?.work_key as string) ?? null, (book?.isbn13 as string) ?? null);
  const lines = [
    `Milestone: ${art.milestone === "start" ? "start (she just began reading)" : "finish (she just finished the book)"}`,
    `Title: ${book?.title ?? art.title}`,
    `Author: ${((book?.authors as string[]) ?? []).join(", ") || "unknown"}`,
    book?.year ? `First published: ${book.year}` : "",
    info.description ? `Publisher description: ${info.description}` : "",
    info.subjects ? `Subjects: ${info.subjects}` : "",
    startPrompt ? `The "start" picture for this book used this prompt (keep characters consistent):\n${startPrompt}` : "",
  ].filter(Boolean);

  const client = new Anthropic();
  // deno-lint-ignore no-explicit-any
  const params: any = {
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: lines.join("\n") }],
  };
  const res = await client.beta.messages.create(params);
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this prompt");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's reply was cut off");
  const text = res.content.find((b: { type: string }) => b.type === "text") as { text: string } | undefined;
  if (!text) throw new Error("Claude returned no prompt");
  const out = JSON.parse(text.text) as {
    known_book: boolean; prompt: string; caption: string;
    series_name: string | null; series_number: number | null; next_title: string | null; next_author: string | null;
  };
  if (!out.prompt?.trim()) throw new Error("Claude returned an empty prompt");
  const clean = (v: unknown, n: number) => (typeof v === "string" && v.trim() ? v.trim().slice(0, n) : null);
  const no = typeof out.series_number === "number" && out.series_number > 0 && out.series_number < 1000
    ? Math.round(out.series_number * 10) / 10 : null;
  return {
    prompt: out.prompt.trim().slice(0, 3000),
    caption: (out.caption || "").trim().slice(0, 200),
    series: out.known_book
      ? { series_name: clean(out.series_name, 200), series_no: no, next_title: clean(out.next_title, 300), next_author: clean(out.next_author, 200) }
      : { series_name: null, series_no: null, next_title: null, next_author: null },
  };
}

// Start pictures use the standard model (1K). Finished-book pictures are her trophies and use
// the Pro model (2K, $0.21 each, lossless WebP of about 6 MB, tested 2026-12-13; the bucket takes up to 10 MB).
const MODEL = { start: "recraftv4_1", finish: "recraftv4_1_pro" } as const;
const MAX_BYTES = 9_500_000;

async function paint(prompt: string, model: string) {
  const key = Deno.env.get("RECRAFT_API_KEY");
  if (!key) throw new Error("RECRAFT_API_KEY is not set");
  const r = await fetch("https://external.api.recraft.ai/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, model, size: "2:3", n: 1 }),
    signal: AbortSignal.timeout(model.endsWith("_pro") ? 150000 : 90000),
  });
  if (!r.ok) throw new Error(`Recraft ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const url = (await r.json())?.data?.[0]?.url;
  if (!url) throw new Error("Recraft returned no image");
  const img = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!img.ok) throw new Error(`Image download failed: ${img.status}`);
  const type = (img.headers.get("content-type") || "image/webp").split(";")[0];
  return { bytes: new Uint8Array(await img.arrayBuffer()), type };
}

async function work(art: Art) {
  try {
    const { data: book } = art.book_id
      ? await admin.from("books").select("title, authors, year, work_key, isbn13").eq("id", art.book_id).maybeSingle()
      : { data: null };
    let startPrompt: string | null = null;
    if (art.milestone === "finish") {
      const { data: s } = await admin.from("book_art").select("prompt")
        .eq("reader_id", art.reader_id).eq("book_key", art.book_key).eq("milestone", "start").eq("status", "ready")
        .maybeSingle();
      startPrompt = s?.prompt ?? null;
    }

    const { prompt, caption, series } = await writePrompt(art, book, startPrompt);
    await admin.from("book_art").update({ prompt, caption, ...series }).eq("id", art.id);
    // Series info goes on the book too, so the app can suggest what's next.
    if (art.book_id && (series.series_name || series.next_title)) {
      await admin.from("books").update(series).eq("id", art.book_id);
    }

    let { bytes, type } = await paint(prompt, MODEL[art.milestone]);
    // A Pro picture too big for the bucket (rare) is painted again with the standard model.
    if (bytes.length > MAX_BYTES && art.milestone === "finish") ({ bytes, type } = await paint(prompt, MODEL.start));
    const ext = type === "image/png" ? "png" : type === "image/jpeg" ? "jpg" : "webp";
    const path = `${art.reader_id}/${art.id}.${ext}`;
    const up = await admin.storage.from("book-art").upload(path, bytes, { contentType: type, upsert: true });
    if (up.error) throw new Error(`Upload failed: ${up.error.message}`);

    await admin.from("book_art").update({ status: "ready", storage_path: path, error: null }).eq("id", art.id);
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `Claude API ${e.status}: ${e.message}` : String((e as Error)?.message ?? e);
    console.error("make-art failed", art.id, msg);
    await admin.from("book_art").update({ status: "failed", error: msg.slice(0, 500) }).eq("id", art.id);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const { data: cfg } = await admin.rpc("get_art_config");
    const secret = req.headers.get("x-art-secret") || "";
    if (!cfg?.art_secret || secret !== cfg.art_secret) return json({ error: "unauthorized" }, 401);

    const { art_id } = await req.json();
    if (typeof art_id !== "string") return json({ error: "bad request" }, 400);

    // Claim the row so a picture is only ever painted once at a time.
    const { data: row } = await admin.from("book_art").select("attempts").eq("id", art_id).maybeSingle();
    if (!row) return json({ error: "not found" }, 404);
    const { data: art } = await admin.from("book_art")
      .update({ status: "working", attempts: row.attempts + 1 })
      .eq("id", art_id).eq("status", "pending")
      .select("id, reader_id, book_id, book_key, milestone, title, attempts").maybeSingle();
    if (!art) return json({ skipped: true });

    EdgeRuntime.waitUntil(work(art as Art));
    return json({ accepted: true }, 202);
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
