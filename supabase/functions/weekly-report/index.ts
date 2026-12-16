// supabase/functions/weekly-report/index.ts
//
// "New this week", the free weekly e-mail (migration 067; logic in
// _shared/weekly_report_core.js). Deploy WITHOUT JWT verification: the form,
// the confirmation and the unsubscribe link work signed out.
//
//   POST ?action=subscribe (form)     send one confirmation, 303 to a plain page
//   GET  ?confirm=<token>             confirm
//   GET  ?unsubscribe=<token>         stop, 303 to a plain page
//   POST ?unsubscribe=<token>         the mail program's own one-click button (RFC 8058)
//   POST ?action=process              send what is due; returns counts
//   POST ?action=process&dry_run=1    counts only: sends nothing, writes nothing
// As with guide-notify, the processing call needs no secret because it takes
// no input that chooses a recipient: the database decides, once a week a person.
//
// The switch is in the database: app_settings 'weekly_report', {"mode": "off" | "test" | "on"}.
// Secrets: RESEND_API_KEY (shared with guide-notify); SUPABASE_URL / SUPABASE_SECRET_KEYS.
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { UUID_RX, WEEKLY, handleSignup, runWeeklyReports, sendViaResend } from "../_shared/weekly_report_core.js";

const BASE = Deno.env.get("SUPABASE_URL") ?? "";
const admin = createClient(BASE, serviceKey((n) => Deno.env.get(n)), { auth: { persistSession: false, autoRefreshToken: false } });
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";
const send = (m: Record<string, unknown>) => sendViaResend(fetch, RESEND_API_KEY, m);

// deno-lint-ignore no-explicit-any
async function rpc(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.code === "PGRST202" ? "migration_067_missing" : `${name}_failed`);
  return data;
}
const db = {
  mode: () => rpc("weekly_report_mode"),
  subscribe: async (email: string, states: string[]) => (await rpc("weekly_report_subscribe", { p_email: email, p_states: states }))?.[0] ?? null,
  confirmFailed: (id: string, code: string) => rpc("weekly_report_confirm_failed", { p_id: id, p_error: code }),
  preview: () => rpc("preview_weekly_report"),
  claim: async (limit: number) => (await rpc("claim_weekly_reports", { p_limit: limit })) ?? [],
  // A lost "finish" must not stop the run: the row is claimed again later under the same idempotency key.
  finish: async (id: string, attempt: number, outcome: string, messageId: string | null, err: string | null) => {
    try {
      return (await rpc("finish_weekly_report", { p_send: id, p_attempt: attempt, p_outcome: outcome, p_message_id: messageId, p_error: err })) === true;
    } catch { return false; }
  },
};

// The two public files of counts and our own sitemap. One that cannot be read is null.
// deno-lint-ignore no-explicit-any
async function read(url: string, as: "json" | "text"): Promise<any> {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(15000) });
    return r.ok ? await r[as]() : null;
  } catch { return null; }
}
async function load() {
  const files = `${BASE}/storage/v1/object/public/public-listings`;
  const [news, calendar, sitemap] = await Promise.all([
    read(`${files}/new-v1.json`, "json"), read(`${files}/calendar-v1.json`, "json"), read(`${WEEKLY.site}/sitemap.xml`, "text")]);
  return { news, calendar, sitemap };
}

const byToken = async (fn: string, token: string) => UUID_RX.test(token) && (await rpc(fn, { p_token: token })) === true;
const redirect = (path: string) => new Response(null, { status: 303, headers: { Location: `${WEEKLY.site}${path}` } });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const PAGES: Record<string, string> = { ok: "/alerts/weekly-check-email", closed: "/alerts/weekly-not-open", bad: "/alerts/problem" };

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams;
  const stop = q.get("unsubscribe"), confirm = q.get("confirm"), action = q.get("action");
  try {
    if (req.method === "GET") {
      if (confirm !== null) return redirect((await byToken("weekly_report_confirm", confirm)) ? "/alerts/weekly-confirmed" : PAGES.bad);
      if (stop !== null) return redirect((await byToken("weekly_report_unsubscribe", stop)) ? "/alerts/weekly-stopped" : PAGES.bad);
      return redirect("/listings/");
    }
    if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
    if (stop !== null) return (await byToken("weekly_report_unsubscribe", stop)) ? json(200, { ok: true }) : json(404, { error: "unknown_link" });
    if (action === "process") {
      const counts = await runWeeklyReports({
        configured: RESEND_API_KEY !== "", dryRun: q.has("dry_run"), db, load, send,
        pause: () => new Promise<void>((r) => setTimeout(r, 600)),
      });
      console.log(`weekly-report: ${JSON.stringify(counts)}`);
      return json("error" in counts ? 503 : 200, counts);
    }
    if (action !== "subscribe") return json(400, { error: "unknown_action" });
    const out = await handleSignup({ form: await req.formData(), db, send });
    console.log(`weekly-report signup: ${out}`);
    return redirect(PAGES[out]);
  } catch (e) {
    const code = e instanceof Error ? e.message : "error";
    console.error(`weekly-report: ${code}`);
    return req.method === "GET" || action === "subscribe" ? redirect(PAGES.bad) : json(500, { error: code });
  }
});
