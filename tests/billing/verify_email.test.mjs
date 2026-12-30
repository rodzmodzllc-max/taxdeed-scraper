// "Verify your e-mail" (owner, 2026-12-30). node --test tests/billing/verify_email.test.mjs (no network)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderVerifyEmail, verifyRedirect, verifyModeOn, actionLinkOf } from "../../supabase/functions/_shared/verify_email.js";
import { handleSignup } from "../../supabase/functions/_shared/signup_request.js";

const read = (p) => readFileSync(new URL("../../" + p, import.meta.url), "utf8");
const GOOD = { email: "New@Example.com ", password: "correct horse", first_name: "Ana", last_name: "Diaz" };

test("switch: only {mode: on} turns it on", () => {
  assert.equal(verifyModeOn({ mode: "on" }), true);
  for (const v of [null, undefined, {}, { mode: "off" }, { mode: "test" }, "on", { enabled: true }]) assert.equal(verifyModeOn(v), false);
});

test("the link returns to the caller's origin and a state page only", () => {
  assert.equal(verifyRedirect("https://taxacq.com", "/"), "https://taxacq.com/");
  assert.equal(verifyRedirect("https://taxacq.com", "/tx.html"), "https://taxacq.com/tx.html");
  for (const bad of ["//evil.com", "/../x", "https://evil.com", "/admin.html", null, 5]) assert.equal(verifyRedirect("https://taxacq.com", bad), "https://taxacq.com/");
});

test("the e-mail carries the link, escapes the name and refuses a non-https link", () => {
  const m = renderVerifyEmail("https://x.supabase.co/auth/v1/verify?token=abc&type=signup", "<b>Ana</b>");
  assert.match(m.text, /https:\/\/x\.supabase\.co\/auth\/v1\/verify\?token=abc&type=signup/);
  assert.ok(m.html.includes("&lt;b&gt;Ana&lt;/b&gt;") && !m.html.includes("<b>Ana"));
  assert.ok(m.html.includes('href="https://x.supabase.co/auth/v1/verify?token=abc&amp;type=signup"'));
  assert.throws(() => renderVerifyEmail("javascript:alert(1)", "A"));
  assert.equal(actionLinkOf({ properties: { action_link: "http://x" } }), "");
});

test("switched on: the account is created unconfirmed by generateLink, never by createUser, and the link is sent", async () => {
  const calls = [];
  const r = await handleSignup(GOOD, async () => { calls.push("createUser"); return { data: {}, error: null }; }, {
    redirectTo: "https://taxacq.com/",
    generateLink: async (a) => { calls.push(a); return { data: { user: { id: "u9" }, properties: { action_link: "https://x.supabase.co/v?t=1" } }, error: null }; },
    send: async (email, link, first) => { calls.push(["send", email, link, first]); return { ok: true }; },
  });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { ok: true, verify: true, sent: true, user_id: "u9" });
  assert.ok(!calls.includes("createUser"));
  assert.equal(calls[0].type, "signup");
  assert.equal(calls[0].email, "new@example.com");
  assert.equal(calls[0].password, "correct horse");
  assert.equal(calls[0].options.redirectTo, "https://taxacq.com/");
  assert.equal(calls[0].options.data.first_name, "Ana");
  assert.deepEqual(calls[1], ["send", "new@example.com", "https://x.supabase.co/v?t=1", "Ana"]);
});

test("switched on: a send failure still reports the account, sent = false; a taken address is refused", async () => {
  const gen = async () => ({ data: { user: { id: "u1" }, properties: { action_link: "https://x/v" } }, error: null });
  const r = await handleSignup(GOOD, null, { redirectTo: "https://taxacq.com/", generateLink: gen, send: async () => { throw new Error("down"); } });
  assert.equal(r.body.sent, false);
  assert.equal(r.body.verify, true);
  const dup = await handleSignup(GOOD, null, { redirectTo: "/", send: async () => ({ ok: true }),
    generateLink: async () => ({ data: null, error: { message: "A user with this email address has already been registered" } }) });
  assert.equal(dup.status, 409);
  const bad = await handleSignup({ ...GOOD, password: "x" }, null, { generateLink: async () => { throw new Error("never"); } });
  assert.equal(bad.status, 400);
});

test("switched off: the old path, created already confirmed", async () => {
  let attrs = null;
  const r = await handleSignup(GOOD, async (a) => { attrs = a; return { data: { user: { id: "u2" } }, error: null }; }, null);
  assert.equal(attrs.email_confirm, true);
  assert.deepEqual(r.body, { ok: true, user_id: "u2" });
});

test("the function reads the switch, keeps resend answers identical, and 081 keeps the helper away from visitors", () => {
  const fn = read("supabase/functions/self-signup/index.ts");
  assert.match(fn, /eq\("key", "email_verification"\)/);
  assert.match(fn, /signup_awaiting_confirmation/);
  assert.match(fn, /type: "magiclink"/);
  const sql = read("scripts/migrations/081_email_verification.sql");
  assert.match(sql, /revoke all on function public\.signup_awaiting_confirmation\(text\) from public, anon, authenticated;/);
  assert.match(sql, /when \(old\.email_confirmed_at is null and new\.email_confirmed_at is not null\)/);
});
