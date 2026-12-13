// Draws one color-by-number page. Called only by the database (a book picture became
// ready, the daily pg_cron job, or the parent's retry) with the shared secret from
// private.config. Claude writes the scene, Recraft draws it as flat vector art
// (recraftv4_1_vector, SVG), and the SVG goes to the private "coloring" bucket.
// Secrets needed: ANTHROPIC_API_KEY, RECRAFT_API_KEY.
import Anthropic from "npm:@anthropic-ai/sdk";
import { createClient } from "npm:@supabase/supabase-js@2";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void };

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// Added to every scene. Detailed style (2026-12-12), made to match Happy Color: 3-4 flat shading
// tones per object, dense detail. The phone cuts it at 2200 px wide into about 900-3,000 shapes.
const STYLE = "Highly detailed flat vector illustration made for an adult color-by-number app. Every object is shaded with three or four flat tone steps (highlight, light, mid-tone, shadow), each step a separate hard-edged solid shape, like cel shading or a stained-glass mosaic. Dense, intricate detail across the whole picture, including the background: ornamental patterns on fabric and stone, individual leaves and petals, separate bricks, cobblestones and roof tiles, folds in cloth, hair drawn as many separate locks. Hundreds of small distinct shapes, none smaller than a fingertip would be on a phone screen. About 35 colors in harmonious families. No gradients, no texture, no noise, no brushstrokes. Elegant young-adult fantasy storybook mood, not childish. No text, no letters, no signature, no watermark.";

const SYSTEM = `You design pages for a color-by-number game inside a teenage girl's reading journal app. She loves young-adult fantasy and romantasy and colors hundreds of pages a month, so pages should feel special and varied. An image generator draws each page as detailed, shaded flat vector art; the app adds a fixed style paragraph (dense detail, flat shading tones, about 35 colors, no text), so you only describe the scene.

A great page:
- One clear scene with a strong focal point and lots of intricate things to color: architecture, plants and flowers, patterned fabric, creatures, props, sky. Portrait orientation (4:5). Vary the kind of page from day to day: landscapes, cozy interiors, still lifes, creatures, and portraits.
- Characters from a book are described visually (age, hair, clothing, signature items, companions) because the image model does not know the book. Portraits of a character with flowing hair, rich clothing and a detailed background make great pages; never describe a real actor or copy a cover or film.
- No text of any kind in the scene. Appropriate for a 13-17 year old: no gore, nudity or sexual content. Danger, drama and romance-as-longing are fine.
- Name 5-7 palette colors that suit the mood at the end of the scene (e.g. "Palette: midnight blue, rose gold, ...").

Spoilers: for a book she has only started, use only the premise and opening. For a finished book any moment is fine. Daily pages based on her current book must be spoiler-free.

scene: 50-120 words, one paragraph written as an image description.
title: 2-5 words, evocative, no quotes (e.g. "The Lantern Market").
caption: one warm sentence to her ("you"), at most 120 characters.`;

const SCHEMA = {
  type: "object",
  properties: { title: { type: "string" }, caption: { type: "string" }, scene: { type: "string" } },
  required: ["title", "caption", "scene"],
  additionalProperties: false,
};

const THEMES = [
  "a moonlit library tower", "a cozy fae tea shop", "a dragon's mountain hoard", "a masquerade ballroom",
  "an enchanted greenhouse", "a floating sky market", "a witch's apothecary", "a castle garden in winter",
  "a mermaid lagoon at dusk", "a night train through snowy mountains", "a cliffside lighthouse in a storm",
  "a royal stable of winged horses", "an autumn forest festival", "a starlit observatory", "a sunken palace",
];

type Page = { id: string; reader_id: string; source: "book" | "daily"; art_id: string | null; milestone: string | null; title: string; attempts: number };

async function context(page: Page) {
  if (page.source === "book") {
    const { data: art } = page.art_id
      ? await admin.from("book_art").select("prompt, title, milestone, book_id").eq("id", page.art_id).maybeSingle()
      : { data: null };
    const { data: book } = art?.book_id
      ? await admin.from("books").select("title, authors").eq("id", art.book_id).maybeSingle()
      : { data: null };
    return [
      `Page for a book she ${page.milestone === "finish" ? "just finished" : "just started"}.`,
      page.milestone === "finish"
        ? "This is her trophy page for finishing the book, shown in a gold frame, so make it the most epic page she gets: the book's single most iconic moment in one grand composition, with the main characters, their companions or creatures, and a richly detailed story-specific setting packed with signature objects, architecture and magic."
        : "",
      `Title: ${book?.title ?? art?.title ?? page.title}`,
      `Author: ${(book?.authors ?? []).join(", ") || "unknown"}`,
      art?.prompt ? `The book's illustration in her journal was drawn from this description; make a different but related coloring scene from the same story, keeping characters consistent:\n${art.prompt}` : "",
    ].filter(Boolean).join("\n");
  }
  const { data: reading } = await admin.from("books").select("title, authors, id")
    .eq("reader_id", page.reader_id).eq("reading_status", "reading").order("started_at", { ascending: false, nullsFirst: false }).limit(2);
  const { data: finished } = await admin.from("books").select("title, authors")
    .eq("reader_id", page.reader_id).eq("reading_status", "read").order("finished_at", { ascending: false, nullsFirst: false }).limit(5);
  const { data: recent } = await admin.from("coloring_pages").select("title")
    .eq("reader_id", page.reader_id).eq("source", "daily").eq("status", "ready").order("created_at", { ascending: false }).limit(14);
  const lines = ["Daily page."];
  if (reading?.length) {
    lines.push(`She is reading now: ${reading.map((b) => `${b.title} by ${(b.authors ?? []).join(", ")}`).join("; ")}. Build today's scene from that story (spoiler-free), or from a place or creature in its world.`);
  } else if (finished?.length) {
    lines.push(`She recently finished: ${finished.map((b) => `${b.title} by ${(b.authors ?? []).join(", ")}`).join("; ")}. Build today's scene from one of those stories.`);
  } else {
    lines.push(`She has no current book. Make an original fantasy scene, for example ${THEMES[Math.floor(Math.random() * THEMES.length)]}.`);
  }
  if (recent?.length) lines.push(`Recent daily pages (choose something clearly different): ${recent.map((r) => r.title).join("; ")}.`);
  return lines.join("\n");
}

async function writeScene(page: Page) {
  const client = new Anthropic();
  // deno-lint-ignore no-explicit-any
  const params: any = {
    model: "claude-opus-5-5",
    max_tokens: 8000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "low", format: { type: "json_schema", schema: SCHEMA } },
    system: SYSTEM,
    messages: [{ role: "user", content: await context(page) }],
  };
  const res = await client.beta.messages.create(params);
  if (res.stop_reason === "refusal") throw new Error("Claude declined to write this page");
  if (res.stop_reason === "max_tokens") throw new Error("Claude's reply was cut off");
  const text = res.content.find((b: { type: string }) => b.type === "text") as { text: string } | undefined;
  if (!text) throw new Error("Claude returned no scene");
  const out = JSON.parse(text.text) as { title: string; caption: string; scene: string };
  if (!out.scene?.trim()) throw new Error("Claude returned an empty scene");
  return { title: (out.title || "").trim().slice(0, 80), caption: (out.caption || "").trim().slice(0, 200), scene: out.scene.trim().slice(0, 2000) };
}

async function draw(prompt: string) {
  const key = Deno.env.get("RECRAFT_API_KEY");
  if (!key) throw new Error("RECRAFT_API_KEY is not set");
  const r = await fetch("https://external.api.recraft.ai/v1/images/generations", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ prompt, model: "recraftv4_1_vector", size: "4:5", n: 1 }),
    signal: AbortSignal.timeout(150000), // detailed pictures take longer to draw
  });
  if (!r.ok) throw new Error(`Recraft ${r.status}: ${(await r.text()).slice(0, 300)}`);
  const url = (await r.json())?.data?.[0]?.url;
  if (!url) throw new Error("Recraft returned no image");
  const img = await fetch(url, { signal: AbortSignal.timeout(30000) });
  if (!img.ok) throw new Error(`Image download failed: ${img.status}`);
  let svg = await img.text();
  if (!svg.includes("<svg")) throw new Error("Recraft did not return an SVG");
  svg = svg.replace(/<metadata[\s\S]*?<\/metadata>/g, ""); // provenance blob, not needed on the phone
  return new TextEncoder().encode(svg);
}

async function work(page: Page) {
  try {
    const { title, caption, scene } = await writeScene(page);
    const keepTitle = page.source === "book" ? page.title : title || page.title;
    await admin.from("coloring_pages").update({ title: keepTitle, caption, prompt: scene }).eq("id", page.id);
    const bytes = await draw(`${scene} ${STYLE}`);
    const path = `${page.reader_id}/${page.id}.svg`;
    const up = await admin.storage.from("coloring").upload(path, bytes, { contentType: "image/svg+xml", upsert: true });
    if (up.error) throw new Error(`Upload failed: ${up.error.message}`);
    await admin.from("coloring_pages").update({ status: "ready", storage_path: path, error: null }).eq("id", page.id);
  } catch (e) {
    const msg = e instanceof Anthropic.APIError ? `Claude API ${e.status}: ${e.message}` : String((e as Error)?.message ?? e);
    console.error("make-coloring failed", page.id, msg);
    await admin.from("coloring_pages").update({ status: "failed", error: msg.slice(0, 500) }).eq("id", page.id);
  }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  try {
    const { data: cfg } = await admin.rpc("get_coloring_config");
    const secret = req.headers.get("x-art-secret") || "";
    if (!cfg?.art_secret || secret !== cfg.art_secret) return json({ error: "unauthorized" }, 401);
    const { page_id } = await req.json();
    if (typeof page_id !== "string") return json({ error: "bad request" }, 400);
    // Claim the row so a page is only ever drawn once at a time.
    const { data: row } = await admin.from("coloring_pages").select("attempts").eq("id", page_id).maybeSingle();
    if (!row) return json({ error: "not found" }, 404);
    const { data: page } = await admin.from("coloring_pages")
      .update({ status: "working", attempts: row.attempts + 1 })
      .eq("id", page_id).eq("status", "pending")
      .select("id, reader_id, source, art_id, milestone, title, attempts").maybeSingle();
    if (!page) return json({ skipped: true });
    EdgeRuntime.waitUntil(work(page as Page));
    return json({ accepted: true }, 202);
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
