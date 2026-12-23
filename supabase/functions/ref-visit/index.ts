// supabase/functions/ref-visit/index.ts
//
// Counts a visit that arrived on a tagged link (?ref= / utm) from a visitor who
// is not signed in (migration 069; logic in _shared/ref_visit_core.js).
// Deploy WITHOUT JWT verification: boot.js sends it with navigator.sendBeacon
// from signed-out pages. Stores the ref, the page path and the time - nothing
// else. Logs carry status codes only.
// Secrets: SUPABASE_URL / SUPABASE_SECRET_KEYS.
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { corsHeaders, handle } from "../_shared/ref_visit_core.js";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey((n) => Deno.env.get(n)),
  { auth: { persistSession: false, autoRefreshToken: false } });

Deno.serve(async (req) => {
  const origin = req.headers.get("origin") ?? "";
  const text = req.method === "POST" ? await req.text() : "";
  const r = handle(req.method, origin, text);
  if (r.store) {
    const { error } = await admin.from("ref_visits").insert(r.store);
    if (error) { console.log("ref-visit insert_failed"); return new Response(null, { status: 500, headers: corsHeaders(origin) }); }
  }
  return new Response(null, { status: r.status, headers: corsHeaders(origin) });
});
