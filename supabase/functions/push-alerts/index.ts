// supabase/functions/push-alerts/index.ts
//
// Push notifications for alerts (migration 054; logic in _shared/push_core.js).
// Deploy WITHOUT JWT verification: the scheduled workflow calls it with no
// secret, because the call takes no input that chooses a recipient or a text.
//
//   POST ?action=process              push what is due; returns counts
//   POST ?action=process&dry_run=1    counts only: sends nothing, writes nothing
//
// The switch is in the database: app_settings 'push_alerts', {"mode": "off" | "test" | "on"}. The claim
// itself returns nobody while it is off, administrators only in test, and nobody in the quiet hours.
// The first real call makes the site's push key pair and stores it in public.push_keys (service role only).
// No secret to set: SUPABASE_URL and SUPABASE_SECRET_KEYS are provided by Supabase.
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { runPushAlerts } from "../_shared/push_core.js";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey((n) => Deno.env.get(n)),
  { auth: { persistSession: false, autoRefreshToken: false } });

// deno-lint-ignore no-explicit-any
async function rpc(name: string, args: Record<string, unknown> = {}): Promise<any> {
  const { data, error } = await admin.rpc(name, args);
  if (error) throw new Error(error.code === "PGRST202" ? "migration_054_missing" : `${name}_failed`);
  return data;
}
const db = {
  mode: () => rpc("push_alerts_mode"),
  keys: async () => ((await rpc("push_keypair")) ?? [])[0] ?? null,
  storeKeys: async (pub: string, priv: string) => {
    const row = ((await rpc("store_push_keypair", { p_public: pub, p_private: priv })) ?? [])[0];
    if (!row) throw new Error("store_push_keypair_failed");
    return row;
  },
  preview: async () => (await rpc("preview_push_alerts")) ?? {},
  claim: async (limit: number) => (await rpc("claim_push_alerts", { p_limit: limit })) ?? [],
  // A lost "finish" must not stop the run: after its lease the batch counts as possibly delivered and is not sent again.
  finish: async (batch: string, outcome: string, gone: string[]) => {
    try { return (await rpc("finish_push_alert", { p_batch: batch, p_outcome: outcome, p_gone: gone })) === true; } catch { return false; }
  },
};
const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const q = new URL(req.url).searchParams;
  if (req.method !== "POST") return json(405, { error: "method_not_allowed" });
  if (q.get("action") !== "process") return json(400, { error: "unknown_action" });
  try {
    const counts = await runPushAlerts({ dryRun: q.has("dry_run"), db, fetchFn: fetch });
    console.log(`push-alerts: ${JSON.stringify(counts)}`);
    return json(200, counts);
  } catch (e) {
    const code = e instanceof Error ? e.message : "error";
    console.error(`push-alerts: ${code}`);
    return json(500, { error: code });
  }
});
