// Sends a push notification about a request to the other side of the family:
// her asks go to the parent's devices, the parent's answers go to hers.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const FMT: Record<string, string> = { hardcover: "hardcover", paperback: "paperback", either: "any format" };

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { request_id } = await req.json();
    if (typeof request_id !== "string") return json({ error: "request_id required" }, 400);

    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);

    const [{ data: profiles }, { data: r }] = await Promise.all([
      admin.from("profiles").select("*"),
      admin.from("requests").select("*, books(title)").eq("id", request_id).maybeSingle(),
    ]);
    const me = profiles?.find((p) => p.id === user.id);
    if (!me || !r) return json({ error: "not found" }, 404);
    if (me.role !== "parent" && r.reader_id !== user.id) return json({ error: "forbidden" }, 403);

    const reader = profiles!.find((p) => p.id === r.reader_id);
    const parent = profiles!.find((p) => p.role === "parent");
    const name = reader?.display_name ?? "Your reader";
    const dad = parent?.display_name ?? "Dad";
    const title = r.books?.title ?? "a book";

    let to: string[] = [];
    let msg: { title: string; body: string; tab: string } | null = null;
    if (me.role === "reader") {
      to = profiles!.filter((p) => p.role === "parent").map((p) => p.id);
      if (r.status === "pending") {
        msg = {
          title: `${name} wants a book${r.urgency === 3 ? " (really!)" : ""}`,
          body: `${title} · ${FMT[r.format_pref]}${r.note ? ` · “${r.note}”` : ""}`,
          tab: "review",
        };
      } else if (r.status === "arrived") {
        msg = { title: `${name} got ${title}`, body: "Marked as arrived.", tab: "review" };
      }
    } else {
      to = [r.reader_id];
      const note = r.parent_note ? ` “${r.parent_note}”` : "";
      const byStatus: Record<string, [string, string]> = {
        approved: [`${dad} said yes! 🎉`, `${title}.${note}`],
        declined: [`${dad} said no to ${title}`, note.trim() || "Open Book Nook to see why."],
        not_now: [`${dad}: not right now`, `${title}.${note}`],
        talk: [`${dad} wants to talk about ${title}`, note.trim() || "Go find him!"],
        ordered: [`${title} is on the way 📦`, r.eta ? `Arriving around ${r.eta}.` : "Ordered!"],
        arrived: [`${title} arrived`, "It's on your shelf now."],
      };
      const m = byStatus[r.status];
      if (m) msg = { title: m[0], body: m[1], tab: "requests" };
    }
    if (!msg || !to.length) return json({ sent: 0 });

    const { data: cfg } = await admin.rpc("get_push_config");
    if (!cfg?.vapid_private) return json({ error: "push not configured" }, 500);
    webpush.setVapidDetails(cfg.vapid_subject, cfg.vapid_public, cfg.vapid_private);

    const { data: subs } = await admin.from("push_subscriptions").select("*").in("user_id", to);
    const payload = JSON.stringify({ ...msg, tag: `req-${r.id}` });
    let sent = 0;
    for (const s of subs ?? []) {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 86400 });
        sent++;
      } catch (e) {
        const code = (e as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) await admin.from("push_subscriptions").delete().eq("endpoint", s.endpoint);
        else console.error("push failed", code, (e as Error).message);
      }
    }
    return json({ sent, devices: subs?.length ?? 0 });
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
