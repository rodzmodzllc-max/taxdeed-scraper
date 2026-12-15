// supabase/functions/saved-search-email/index.ts
//
// The alert e-mail: daily or weekly, new matches and watchlist changes (migration 053; logic in
// _shared/saved_search_email_core.js). Deploy WITHOUT JWT verification: the
// unsubscribe link works signed out.
//
//   GET  ?unsubscribe=<token>         turn every alert e-mail off, 303 to a plain page
//   POST ?unsubscribe=<token>         the mail program's own one-click button (RFC 8058)
//   POST ?action=process              send what is due; returns counts
//   POST ?action=process&dry_run=1    counts only: sends nothing, writes nothing
// As with guide-notify, the processing call needs no secret because it takes
// no input that chooses a recipient: the database decides, at most once a day a person.
//
// The switch is in the database: app_settings 'saved_search_email', {"mode": "off" | "test" | "on"}. The
// claim itself returns nobody while it is off and administrators only in test.
// Secrets: RESEND_API_KEY (shared with guide-notify); SUPABASE_URL / SUPABASE_SECRET_KEYS.
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { SEARCH_EMAIL, UUID_RX, runSavedSearchEmails, sendViaResend } from "../_shared/saved_search_email_core.js";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey((n) => Deno.env.get(n)),
  { auth: { persistSession: false, autoRefreshToken: false } });
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

// deno-lint-ignore no-explicit-any
async function rpc(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.code === "PGRST202" ? "migration_053_missing" : `${name}_failed`);
  return data;
}
const db = {
  mode: () => rpc("saved_search_email_mode"),
  preview: async () => (await rpc("preview_saved_search_emails")) ?? {},
  claim: async (limit: number) => (await rpc("claim_saved_search_emails", { p_limit: limit })) ?? [],
  // A lost "finish" must not stop the run: the batch is claimed again later under the same idempotency key.
  finish: async (batch: string, attempt: number, outcome: string, messageId: string | null, err: string | null, maybe: boolean) => {
    try {
      return (await rpc("finish_saved_search_email", { p_batch: batch, p_attempt: attempt, p_outcome: outcome,
        p_message_id: messageId, p_error: err, p_maybe_delivered: maybe })) === true;
    } catch { return false; }
  },
};

const unsubscribe = async (token: string) =>
  UUID_RX.test(token) && (await rpc("unsubscribe_saved_search_emails", { p_token: token })) === true;
const redirect = (path: string) => new Response(null, { status: 303, headers: { Location: `${SEARCH_EMAIL.site}${path}` } });
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams;
  const token = q.get("unsubscribe");
  try {
    if (req.method === "GET") {
      if (token === null) return redirect("/");
      return redirect((await unsubscribe(token)) ? "/alerts/search-emails-off" : "/alerts/problem");
    }
    if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
    if (token !== null) return (await unsubscribe(token)) ? json(200, { ok: true }) : json(404, { error: "unknown_link" });
    if (q.get("action") !== "process") return json(400, { error: "unknown_action" });
    const counts = await runSavedSearchEmails({
      configured: RESEND_API_KEY !== "",
      dryRun: q.has("dry_run"),
      db,
      send: (m: Record<string, unknown>) => sendViaResend(fetch, RESEND_API_KEY, m),
      pause: () => new Promise<void>((r) => setTimeout(r, 600)),
    });
    console.log(`saved-search-email: ${JSON.stringify(counts)}`);
    return json("error" in counts ? 503 : 200, counts);
  } catch (e) {
    const code = e instanceof Error ? e.message : "error";
    console.error(`saved-search-email: ${code}`);
    return req.method === "GET" ? redirect("/alerts/problem") : json(500, { error: code });
  }
});
