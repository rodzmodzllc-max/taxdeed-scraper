// supabase/functions/admin-run-job/index.ts
//
// Admin area "Run a harvest now" (owner, 2026-11-30: "need a refresh button
// for sources or something along those lines"). Starts one allow-listed job of
// the harvest-and-sync GitHub workflow, or lists the workflow's recent runs.
//
// Authorization: the caller's JWT must belong to an administrator
// (profiles.is_admin, read with the service role). The job comes only from
// _shared/admin_run_job_core.js JOBS - never a free-form input, never "all".
//
// Deploy WITH JWT verification (the default). Secrets:
//   GITHUB_DISPATCH_TOKEN  a fine-grained GitHub token for rodzmodzllc-max/taxdeed-scraper with
//                          "Actions: Read and write" only. Without it the function answers
//                          not_configured and the admin area says so.
//   SUPABASE_URL / SUPABASE_SECRET_KEYS  provided by Supabase
import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { handle } from "../_shared/admin_run_job_core.js";
import { cors, reply } from "../_shared/billing_http.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = serviceKey((n) => Deno.env.get(n));
const TOKEN = Deno.env.get("GITHUB_DISPATCH_TOKEN") ?? "";

const admin = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

async function isAdmin(jwt: string): Promise<boolean> {
  if (!jwt) return false;
  const { data, error } = await admin.auth.getUser(jwt);
  if (error || !data.user) return false;
  const { data: p } = await admin.from("profiles").select("is_admin").eq("id", data.user.id).maybeSingle();
  return !!(p && p.is_admin === true);
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" }, origin);
  const jwt = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  if (!(await isAdmin(jwt))) return reply(403, { error: "admins_only" }, origin);
  let body: { action?: string; job?: string } = {};
  try { body = await req.json(); } catch { /* empty body -> unknown_action */ }
  const out = await handle({ action: body.action, job: body.job, token: TOKEN, fetchImpl: fetch });
  // Counts / job names only in the log.
  console.log(`admin-run-job: ${body.action ?? ""} ${body.job ?? ""} -> ${out.status}`);
  return reply(out.status, out.body, origin);
});
