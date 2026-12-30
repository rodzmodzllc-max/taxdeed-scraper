// supabase/functions/self-signup/index.ts
//
// Server-side sign-up (2026-10-04). Supabase's built-in e-mail sender allows
// only a few auth e-mails per hour for the whole project, so the browser's
// auth.signUp() - which must e-mail a confirmation link - started refusing
// new clients with "429 email rate limit exceeded" and no account was
// created. The owner chose this path: the account is created with the admin
// API, already confirmed, and NO e-mail is sent, so there is no hourly cap.
//
// What it does NOT change: access. The on_auth_user_created trigger
// (handle_new_user) inserts the profiles row with approved = false and
// is_admin = false, exactly as for a browser sign-up, and row-level security
// shows no ledger data until an admin approves the account. Nothing the
// caller sends can set approved / is_admin: only the five profile fields
// below are stored, in user_metadata, as the browser sign-up already did.
//
// Trade-off (accepted by the owner): the address is not proven to belong to
// the person. Admin approval is the gate.
//
// verify_jwt is OFF: the caller is, by definition, not signed in yet. The
// function protects itself instead - an origin allowlist (CORS), strict
// input validation, a body size cap, a honeypot field and a best-effort
// per-IP limit.
//
// Secrets: SUPABASE_URL and SUPABASE_SECRET_KEYS are provided to every
// Edge Function by Supabase; RESEND_API_KEY is the project secret
// notify-approval already uses (the new-sign-up alert is sent from here right
// after the account is created). None of them leaves this function.
//
// New-sign-up alert (2026-10-09): migration 030 queues one admin_new_signup
// row per created account (profiles INSERT trigger), so a failed sign-up
// queues nothing and a retried one cannot queue twice. The recipient is fixed
// in _shared/approval_notify_core.js; nothing in this request can change it.

import { createClient } from "npm:@supabase/supabase-js@2";
import { serviceKey } from "../_shared/service_key.js";
import { handleSignup } from "../_shared/signup_request.js";
import { processDue, sendViaResend } from "../_shared/approval_notify_core.js";
import { accountNotifyDb } from "../_shared/account_notify_db.ts";
import { VERIFY_EMAIL, actionLinkOf, renderVerifyEmail, verifyModeOn, verifyRedirect } from "../_shared/verify_email.js";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_KEY = serviceKey((n) => Deno.env.get(n));
const RESEND_API_KEY = Deno.env.get("RESEND_API_KEY") ?? "";

// Origins: the Pages project (production + branch previews), the custom domain
// taxacq.com and its www host (exact hosts only, https only), local dev.
const ALLOWED_ORIGIN = /^(https:\/\/([a-z0-9-]+\.)?rodz-taxdeeds\.pages\.dev|https:\/\/(www\.)?taxacq\.com|http:\/\/localhost(:\d+)?|http:\/\/127\.0\.0\.1(:\d+)?)$/;
const PER_IP_PER_HOUR = 8;
const hits = new Map<string, number[]>();

function cors(origin: string | null): Record<string, string> {
  const h: Record<string, string> = {
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Vary": "Origin",
  };
  if (origin && ALLOWED_ORIGIN.test(origin)) h["Access-Control-Allow-Origin"] = origin;
  return h;
}
function reply(status: number, body: Record<string, unknown>, origin: string | null) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors(origin), "Content-Type": "application/json" } });
}
function limited(ip: string): boolean {
  const now = Date.now();
  const recent = (hits.get(ip) || []).filter((t) => now - t < 3600_000);
  recent.push(now);
  hits.set(ip, recent);
  return recent.length > PER_IP_PER_HOUR;
}

Deno.serve(async (req) => {
  const origin = req.headers.get("origin");
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(origin) });
  if (req.method !== "POST") return reply(405, { error: "method_not_allowed" }, origin);
  if (!origin || !ALLOWED_ORIGIN.test(origin)) return reply(403, { error: "origin_not_allowed" }, origin);
  if (!SUPABASE_URL || !SERVICE_KEY) return reply(503, { error: "not_configured" }, origin);

  const ip = (req.headers.get("x-forwarded-for") || "").split(",")[0].trim() || "unknown";
  if (limited(ip)) return reply(429, { error: "too_many_attempts", message: "Too many sign-up attempts from this connection. Please wait and try again." }, origin);

  const raw = await req.text();
  if (raw.length > 4000) return reply(413, { error: "too_large" }, origin);
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return reply(400, { error: "bad_json" }, origin); }

  const admin = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });

  // 2026-12-30 "Verify your e-mail" (_shared/verify_email.js). The switch is
  // app_settings.email_verification; a failed read means off (old behaviour).
  let verifyOn = false;
  try {
    const { data } = await admin.from("app_settings").select("value").eq("key", "email_verification").maybeSingle();
    verifyOn = verifyModeOn(data && data.value);
  } catch { verifyOn = false; }
  const redirectTo = verifyRedirect(origin, body.page);
  const sendLink = async (email: string, link: string, firstName?: string) => {
    const mail = renderVerifyEmail(link, firstName);
    return await sendViaResend(fetch, RESEND_API_KEY, { from: VERIFY_EMAIL.from, replyTo: VERIFY_EMAIL.replyTo, to: email, subject: mail.subject,
      html: mail.html, text: mail.text, idempotencyKey: `verify/${crypto.randomUUID()}` });
  };

  // "Send the link again": only for an account that exists and still waits
  // for confirmation (public.signup_awaiting_confirmation, service role only).
  // The reply is the same either way, so it never tells whether an address
  // has an account.
  if (body.action === "resend_verify") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const same = { ok: true, message: "If that account is waiting for confirmation, we sent a new link. Open the newest e-mail (check spam and promotions)." };
    if (!/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/.test(email)) return reply(400, { error: "invalid_email", message: "That email address doesn't look valid." }, origin);
    const { data: waiting } = await admin.rpc("signup_awaiting_confirmation", { p_email: email });
    if (waiting === true) {
      const { data, error } = await admin.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo } });
      const link = error ? "" : actionLinkOf(data);
      const res = link ? await sendLink(email, link) : { ok: false };
      console.log(`self-signup resend_verify: ${res.ok ? "sent" : "not_sent"}`);
    }
    return reply(200, same, origin);
  }

  // Validation (password rule included) and account creation:
  // _shared/signup_request.js. createUser is only reached by a valid request.
  const result = await handleSignup(body, (attrs) => admin.auth.admin.createUser(attrs),
    verifyOn ? { generateLink: (attrs) => admin.auth.admin.generateLink(attrs), send: sendLink, redirectTo } : null);
  if (verifyOn && result.created) console.log(`self-signup verify link: ${result.sent ? "sent" : "not_sent"}`);
  if (result.failure) console.error("self-signup createUser failed:", result.failure.status, result.failure.code);
  if (result.created) {
    // The account now exists, and migration 030's trigger queued its operator
    // alert in the same transaction. Send due account e-mails without
    // delaying the response; a failure leaves the row queued for the next
    // sweep and never touches the new account. Counts only in the log.
    const work = processDue({ db: accountNotifyDb(admin), send: (m) => sendViaResend(fetch, RESEND_API_KEY, m), limit: 5 })
      .then((c) => console.log(`self-signup notifications: ${JSON.stringify(c)}`))
      .catch((e) => console.error(`self-signup notifications: ${e instanceof Error ? e.message : "error"}`));
    try { (globalThis as { EdgeRuntime?: { waitUntil(p: Promise<unknown>): void } }).EdgeRuntime?.waitUntil(work); } catch { /* best effort */ }
  }
  return reply(result.status, result.body, origin);
});
