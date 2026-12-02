// node --test tests/billing/guide_notify.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { parseSignup, handleSignup, processDue, confirmEmail, alertEmail } from "../../supabase/functions/_shared/guide_notify_core.js";

const form = (o) => new Map(Object.entries(o));
const ok = { email: "A@Example.com", state: "fl", county: "Bay", ledger: "AVAILABLE", return: "/guides/fl/bay" };

test("parseSignup validates every field and keeps the return path on /guides/", () => {
  const p = parseSignup(form(ok));
  assert.equal(p.ok, true);
  assert.deepEqual(p.request, { email: "a@example.com", state: "FL", county: "Bay", ledger: "AVAILABLE" });
  assert.equal(p.back, "/guides/fl/bay");
  assert.equal(parseSignup(form({ ...ok, email: "nope" })).code, "email");
  assert.equal(parseSignup(form({ ...ok, state: "Florida" })).code, "state");
  assert.equal(parseSignup(form({ ...ok, county: "<script>" })).code, "county");
  assert.equal(parseSignup(form({ ...ok, ledger: "X" })).code, "ledger");
  assert.equal(parseSignup(form({ ...ok, website: "spam" })).code, "honeypot");
  assert.equal(parseSignup(form({ ...ok, return: "https://evil.test/" })).back, "/guides/");
  assert.equal(parseSignup(form({ ...ok, ledger: "" })).request.ledger, "ANY");
});

function fakeDb(existing = false) {
  const log = [];
  return {
    log,
    recentCount: async () => 0,
    insertRequest: async (r) => (existing ? null : { id: "r1", token: "11111111-1111-1111-1111-111111111111", ...r }),
    markConfirmSent: async (id) => log.push(["sent", id]),
    markNotified: async (id) => log.push(["notified", id]),
    markError: async (id, c) => log.push(["error", id, c]),
    due: async () => [{ id: "r2", email: "b@example.com", state: "TX", county: "", ledger: "ANY", token: "22222222-2222-2222-2222-222222222222", listings: 3 }],
  };
}

test("a new request gets exactly one confirmation; a repeat gets none", async () => {
  const sent = [];
  const send = async (m) => { sent.push(m); return { ok: true }; };
  const db = fakeDb();
  assert.equal((await handleSignup({ form: form(ok), db, send })).result, "ok");
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to, "a@example.com");
  assert.equal(sent[0].idempotencyKey, "guide-confirm-r1");
  assert.match(sent[0].text, /confirm=11111111/);
  assert.match(sent[0].text, /unsubscribe=11111111/);
  await handleSignup({ form: form(ok), db: fakeDb(true), send });
  assert.equal(sent.length, 1);
});

test("a honeypot submission sends nothing but looks accepted", async () => {
  const sent = [];
  const r = await handleSignup({ form: form({ ...ok, website: "x" }), db: fakeDb(), send: async (m) => { sent.push(m); return { ok: true }; } });
  assert.equal(r.result, "ok");
  assert.equal(sent.length, 0);
});

test("process alerts each due request once and records failures", async () => {
  const db = fakeDb();
  const c = await processDue({ db, send: async () => ({ ok: true }) });
  assert.deepEqual(c, { due: 1, sent: 1, failed: 0 });
  assert.deepEqual(db.log, [["notified", "r2"]]);
  const db2 = fakeDb();
  const c2 = await processDue({ db: db2, send: async () => ({ ok: false, code: "HTTP_500" }) });
  assert.equal(c2.failed, 1);
  assert.deepEqual(db2.log, [["error", "r2", "HTTP_500"]]);
});

test("e-mail wording names the place and the list, escapes input", () => {
  const c = confirmEmail({ email: "a@b.co", state: "FL", county: "St. Lucie", ledger: "AUCTIONS", token: "t" });
  assert.match(c.subject, /St\. Lucie, FL/);
  const a = alertEmail({ state: "TX", county: "", ledger: "ANY", token: "t", listings: 1 });
  assert.match(a.text, /1 listing in TX/);
  assert.match(a.text, /https:\/\/taxacq\.com\/tx/);
  const x = confirmEmail({ state: "FL", county: "A<b", ledger: "ANY", token: "t" });
  assert.ok(!x.html.includes("A<b"));
});
