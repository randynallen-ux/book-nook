// Lets the parent set a new password for the reader (there's no reset email,
// since usernames have no inbox). Only a parent login can call this.
import { createClient } from "npm:@supabase/supabase-js@2";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  try {
    const { password } = await req.json();
    if (typeof password !== "string" || password.length < 8 || password.length > 72) {
      return json({ error: "Passwords need 8 to 72 characters." }, 400);
    }
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: { user } } = await admin.auth.getUser(jwt);
    if (!user) return json({ error: "unauthorized" }, 401);

    const { data: profiles } = await admin.from("profiles").select("id, role");
    const me = profiles?.find((p) => p.id === user.id);
    if (me?.role !== "parent") return json({ error: "Only a parent can do that." }, 403);
    const readers = (profiles ?? []).filter((p) => p.role === "reader");
    if (readers.length !== 1) return json({ error: "No reader login exists yet." }, 400);

    const { error } = await admin.auth.admin.updateUserById(readers[0].id, { password });
    if (error) return json({ error: error.message }, 400);
    return json({ ok: true });
  } catch (e) {
    console.error(e);
    return json({ error: "server error" }, 500);
  }
});
