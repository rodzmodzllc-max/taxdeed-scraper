// supabase/functions/company-listing/index.ts
//
// The "List your company" form (migration 055; logic in
// _shared/company_listing_core.js). Deploy WITHOUT JWT verification: the page is
// signed-out and the form works without script.
//
//   POST (form)   store one pending listing, 303 back to /list-your-company
//
// It sends no e-mail and returns no data. A person approves each listing in the
// admin area. Secrets: SUPABASE_URL / SUPABASE_SECRET_KEYS (set by Supabase).
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { LISTING, handleListing, returnPath } from "../_shared/company_listing_core.js";

const admin = createClient(Deno.env.get("SUPABASE_URL") ?? "", serviceKey((n) => Deno.env.get(n)),
  { auth: { persistSession: false, autoRefreshToken: false } });
const T = "company_listings";

const db = {
  async recentCount(email: string | null) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    let q = admin.from(T).select("id", { count: "exact", head: true }).gte("created_at", since);
    if (email) q = q.eq("contact_email", email);
    const { count, error } = await q;
    if (error) throw new Error("count_failed");
    return count ?? 0;
  },
  async insertListing(row: Record<string, unknown>) {
    const { error } = await admin.from(T).insert(row);
    if (!error) return true;
    if (error.code === "23505") return false;
    throw new Error("insert_failed");
  },
};

const redirect = (path: string) => new Response(null, { status: 303, headers: { Location: `${LISTING.site}${path}` } });

Deno.serve(async (req) => {
  try {
    if (req.method === "GET") return redirect(LISTING.page);
    if (req.method !== "POST") return new Response("method not allowed", { status: 405 });
    if (Number(req.headers.get("content-length") ?? 0) > 20_000) return redirect(returnPath("bad"));
    const out = await handleListing({ form: await req.formData(), db });
    console.log(`company-listing: ${out.result} ${out.code}`);
    return redirect(returnPath(out.result));
  } catch (e) {
    console.error(`company-listing: ${e instanceof Error ? e.message : "error"}`);
    return redirect(returnPath("bad"));
  }
});
