// Follows short book links (a.co, amzn.to) and reads Goodreads pages for an
// ISBN. Only book-store hosts are allowed, so this can't be used as an open proxy.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const ALLOWED = [
  /^a\.co$/, /^amzn\.to$/, /^amzn\.com$/, /^(www\.|smile\.|m\.)?amazon\.com$/,
  /^(www\.|m\.)?goodreads\.com$/, /^(www\.)?bookshop\.org$/, /^(www\.)?barnesandnoble\.com$/,
];
const allowed = (u: URL) => u.protocol === "https:" && ALLOWED.some((re) => re.test(u.hostname.toLowerCase()));

function validIsbn13(s: string) {
  if (!/^97[89]\d{10}$/.test(s)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += +s[i] * (i % 2 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === +s[12];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { url } = await req.json();
    let u: URL;
    try { u = new URL(String(url)); } catch { return json({ error: "bad url" }, 400); }
    if (!allowed(u)) return json({ error: "host not allowed" }, 400);

    const headers = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) BookNook/1.0", "Accept-Language": "en-US" };
    for (let hop = 0; hop < 6; hop++) {
      const res = await fetch(u, { redirect: "manual", headers });
      const loc = res.headers.get("location");
      if (res.status >= 300 && res.status < 400 && loc) {
        await res.body?.cancel();
        const next = new URL(loc, u);
        if (!allowed(next)) return json({ final_url: next.toString() });
        u = next;
        continue;
      }
      // Reached a page. Only read it when it's Goodreads (Amazon pages are bot-walled).
      if (/goodreads\.com$/.test(u.hostname) && res.ok) {
        const html = (await res.text()).slice(0, 2_000_000);
        const cands = [
          ...html.matchAll(/"isbn13"\s*:\s*"(\d{13})"/g),
          ...html.matchAll(/books:isbn"\s+content="(\d{13})"/g),
          ...html.matchAll(/\b(97[89]\d{10})\b/g),
        ].map((m) => m[1]);
        const isbn13 = cands.find(validIsbn13) ?? null;
        const title = html.match(/<title>([^<]{1,200})<\/title>/i)?.[1]?.replace(/\s*\|\s*Goodreads.*$/i, "").trim() ?? null;
        return json({ final_url: u.toString(), isbn13, title });
      }
      await res.body?.cancel();
      return json({ final_url: u.toString() });
    }
    return json({ final_url: u.toString() });
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
