// supabase/functions/guide-notify/index.ts
//
// County-guide "notify me" alerts (migration 048; logic in
// _shared/guide_notify_core.js). Deploy WITHOUT JWT verification: the guide
// pages are signed-out, script-free HTML forms.
//
//   POST (form)                    store a request, send one confirmation e-mail, 303 back to the guide
//   GET  ?confirm=<token>          confirm a request
//   GET  ?unsubscribe=<token>      stop a request
//   POST ?action=process           alert confirmed requests whose list now has listings (after each harvest).
//                                  Takes no input that chooses a recipient; each request is alerted once.
// Secrets: RESEND_API_KEY (shared with notify-approval); SUPABASE_URL / SUPABASE_SECRET_KEYS.
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { GUIDE_NOTIFY, UUID_RX, handleSignup, processDue, sendViaResend } from "../_shared/guide_notify_core.js";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey((n) => Deno.env.get(n)),
  { auth: { persistSession: false, autoRefreshToken: false } });
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const send = (m: Record<string, unknown>) => sendViaResend(fetch, RESEND_API_KEY, m);
const T = "guide_notify_requests";

const db = {
  async recentCount(email: string) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const { count } = await admin.from(T).select("id", { count: "exact", head: true }).eq("email", email).gte("created_at", since);
    return count ?? 0;
  },
  async insertRequest(r: Record<string, string>) {
    const { data, error } = await admin.from(T).insert(r).select("id,email,state,county,ledger,token").maybeSingle();
    if (error) { if (error.code === "23505") return null; throw new Error("insert_failed"); }
    return data;
  },
  async markConfirmSent(id: string) { await admin.from(T).update({ confirm_sent_at: new Date().toISOString(), last_error: null }).eq("id", id); },
  async markNotified(id: string) { await admin.from(T).update({ notified_at: new Date().toISOString(), last_error: null }).eq("id", id); },
  async markError(id: string, code: string) { await admin.from(T).update({ last_error: String(code).slice(0, 40) }).eq("id", id); },
  async due(limit: number) {
    const { data, error } = await admin.rpc("guide_notify_due", { p_limit: limit });
    if (error) throw new Error("due_failed");
    return data ?? [];
  },
};

function redirect(path: string) {
  return new Response(null, { status: 303, headers: { Location: `${GUIDE_NOTIFY.site}${path}` } });
}

async function setByToken(token: string, column: string) {
  if (!UUID_RX.test(token)) return false;
  const { data } = await admin.from(T).update({ [column]: new Date().toISOString() }).eq("token", token).is(column, null).select("id");
  if (data && data.length) return true;
  const { count } = await admin.from(T).select("id", { count: "exact", head: true }).eq("token", token);
  return (count ?? 0) > 0;
}

Deno.serve(async (req) => {
  const url = new URL(req.url);
  try {
    if (req.method === "GET") {
      const c = url.searchParams.get("confirm");
      if (c) return redirect((await setByToken(c, "confirmed_at")) ? "/alerts/confirmed" : "/alerts/problem");
      const u = url.searchParams.get("unsubscribe");
      if (u) return redirect((await setByToken(u, "unsubscribed_at")) ? "/alerts/stopped" : "/alerts/problem");
      return redirect("/guides/");
    }
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
    if (url.searchParams.get("action") === "process") {
      const counts = await processDue({ db, send, limit: 50 });
      console.log(`guide-notify process: ${JSON.stringify(counts)}`);
      return new Response(JSON.stringify(counts), { headers: { "Content-Type": "application/json" } });
    }
    const out = await handleSignup({ form: await req.formData(), db, send });
    console.log(`guide-notify signup: ${out.result}`);
    return redirect(out.result === "ok" ? "/alerts/check-email" : "/alerts/problem");
  } catch (e) {
    console.error(`guide-notify: ${e instanceof Error ? e.message : "error"}`);
    return redirect("/alerts/problem");
  }
});
