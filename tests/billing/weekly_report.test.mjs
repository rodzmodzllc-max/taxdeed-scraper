// node --test tests/billing/weekly_report.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { STATES, TIPS, confirmEmail, countyLink, guidePages, handleSignup, isFresh, parseSignup, runWeeklyReports, weeklyContent, weeklyEmail }
  from "../../supabase/functions/_shared/weekly_report_core.js";

const at = (p) => new URL(`../../${p}`, import.meta.url);
const NOW = Date.parse("2026-12-14T12:23:00Z");       // a Monday, 7:23 in New York
const TOKEN = "11111111-1111-1111-1111-111111111111";
const form = (o) => { const f = new FormData(); for (const [k, v] of Object.entries(o)) for (const x of [v].flat()) f.append(k, x); return f; };
const NEWS = { generated_at: "2026-12-14T08:10:00Z", since: "2026-12-07", states: {
  TX: { total: 209, members_only: 120, counties: [{ county: "Harris", available: 12, auctions: 40, added: true }, { county: "Tyler", available: 37, auctions: 0 }] },
  LA: { total: 3, members_only: 0, counties: [{ county: "East Baton Rouge", available: 3, auctions: 0 }] } } };
const CAL = { generated_at: "2026-12-14T08:10:00Z", sales: [
  { date: "2026-12-13", state: "FL", county: "Past", properties: 9 },
  { date: "2026-12-17", state: "FL", county: "Bay", properties: 1, url: "https://county.example/item/1" },
  { date: "2027-03-01", state: "FL", county: "Later", properties: 9 }] };
const guides = guidePages("<loc>https://taxacq.com/guides/tx/harris</loc><loc>https://taxacq.com/guides/fl/st-johns</loc>");
const say = (states, o = {}) => { const content = weeklyContent({ states, news: NEWS, calendar: CAL, guides, now: NOW, ...o }); return content && weeklyEmail({ content, states, token: TOKEN }); };

test("the form: an address, any of our states, all ticked means every state", () => {
  assert.deepEqual(parseSignup(form({ email: " A@Example.com " })), { ok: true, email: "a@example.com", states: [] });
  assert.deepEqual(parseSignup(form({ email: "a@b.co", states: ["tx", "FL", "TX"] })).states, ["FL", "TX"]);
  assert.deepEqual(parseSignup(form({ email: "a@b.co", states: Object.keys(STATES) })).states, []);
  assert.equal(parseSignup(form({ email: "nope" })).code, "email");
  assert.equal(parseSignup(form({ email: "a@b.co", states: "ZZ" })).code, "state");
  assert.equal(parseSignup(form({ email: "a@b.co", states: "constructor" })).code, "state");
  assert.equal(parseSignup(form({ email: "a@b.co", website: "x" })).code, "honeypot");
});

function signup(mode, row = { id: "r1", email: "a@b.co", states: ["TX"], token: TOKEN, confirm_token: "c1" }, ok = true) {
  const sent = [], failed = [];
  return { sent, failed, db: { mode: async () => mode, subscribe: async () => row, confirmFailed: async (id, c) => failed.push([id, c]) },
    send: async (m) => { sent.push(m); return ok ? { ok: true } : { ok: false, code: "HTTP_500" }; } };
}

test("one confirmation, with the unsubscribe headers; the page does not say whether the address is on file", async () => {
  const s = signup("on");
  assert.equal(await handleSignup({ form: form({ email: "a@b.co" }), ...s }), "ok");
  assert.equal(s.sent.length, 1);
  assert.equal(s.sent[0].idempotencyKey, "weekly-confirm-c1");
  assert.match(s.sent[0].text, /\?confirm=c1\n/);
  assert.equal(s.sent[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(s.sent[0].headers["List-Unsubscribe"], new RegExp(`unsubscribe=${TOKEN}>$`));
  const none = signup("on", null);
  assert.equal(await handleSignup({ form: form({ email: "a@b.co" }), ...none }), "ok");
  assert.equal(none.sent.length, 0);
  const bot = signup("on");
  assert.equal(await handleSignup({ form: form({ email: "a@b.co", website: "x" }), ...bot }), "ok");
  assert.equal(bot.sent.length, 0);
});

test("off and test answer 'not started yet' to everybody; a failed confirmation is given back", async () => {
  assert.equal(await handleSignup({ form: form({ email: "a@b.co" }), ...signup("off", null) }), "closed");
  const t = signup("test");
  assert.equal(await handleSignup({ form: form({ email: "a@b.co" }), ...t }), "closed");
  assert.equal(t.sent.length, 1);
  const f = signup("on", undefined, false);
  assert.equal(await handleSignup({ form: form({ email: "a@b.co" }), ...f }), "bad");
  assert.deepEqual(f.failed, [["r1", "HTTP_500"]]);
});

test("the weekly e-mail: counts as published, our own links only, the state we do not show in full", () => {
  const m = say(["TX", "AL"]);
  assert.equal(m.subject, "New this week: 209 properties in Texas");
  assert.match(m.text, /209 properties are new on TAXACQ since Dec 7, 2026/);
  assert.match(m.text, /Harris County: 40 in auctions, 12 available to buy \(county added to TAXACQ this week\)\n\s+https:\/\/taxacq\.com\/guides\/tx\/harris\n/);
  assert.match(m.text, /Tyler County: 37 available to buy\n\s+https:\/\/taxacq\.com\/listings\/tx\n/);      // no guide for it
  assert.match(m.text, /And 120 more, shown inside a free account\./);
  assert.match(m.text, /Nothing new since Dec 7, 2026 in Alabama\./);
  assert.match(m.text, /no sale in the next 30 days for your states\. It does not hold every sale/);
  for (const x of [m.text, m.html]) {
    const hosts = [...x.matchAll(/https?:\/\/[^\s"<>]+/g)].map((u) => new URL(u[0]).hostname);
    assert.ok(hosts.every((h) => h === "taxacq.com" || h.endsWith(".supabase.co")), hosts.join());
    assert.match(x, /6175 NW 167th Ave, Hialeah, FL 33015/);
    assert.match(x, new RegExp(`unsubscribe=${TOKEN}`));
    assert.doesNotMatch(x, /\b(deals?|discounts?|bargains?|cheap|guarantee\w*|below market|profit|undefined|null|NaN)\b/i);
  }
  assert.equal(m.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
});

test("every state: parish wording, sale days from today to 30 days, one property is singular", () => {
  const m = say([]);
  assert.equal(m.subject, "New this week: 212 properties in 2 states");
  assert.match(m.text, /East Baton Rouge Parish: 3 on the adjudicated property list/);
  assert.match(m.text, /Thu, Dec 17: Bay County, Florida, 1 property listed\n/);
  assert.doesNotMatch(m.text, /Past|Later|Nothing new|county\.example/);
});

test("nothing new is nobody's e-mail, and what could not be read is said", () => {
  assert.equal(say(["AL"]), null);
  assert.equal(weeklyContent({ states: [], news: { ...NEWS, states: {} }, calendar: CAL, guides, now: NOW }), null);
  assert.match(say(["TX"], { calendar: null }).text, /Our sale calendar was not updated in time/);
  assert.match(say(["TX"], { calendar: { ...CAL, generated_at: "2026-12-01T00:00:00Z" } }).text, /was not updated in time/);
  const onlyHidden = { ...NEWS, states: { TX: { total: 5, members_only: 5, counties: [] } } };
  assert.match(say(["TX"], { news: onlyHidden }).text, /Texas: 5\n  Shown inside a free account\./);
  const odd = { ...NEWS, states: { TX: { total: "9", counties: "x" }, LA: { total: -3 }, FL: null } };
  assert.equal(say([], { news: odd }), null);
});

test("a name from the file is never read as HTML", () => {
  const bad = { ...NEWS, states: { TX: { total: 1, counties: [{ county: "<img src=x>", auctions: 1 }] } } };
  assert.doesNotMatch(say(["TX"], { news: bad }).html, /<img/);
});

test("freshness and links", () => {
  assert.equal(isFresh(NEWS, NOW), true);
  assert.equal(isFresh(NEWS, NOW + 4 * 864e5), false);
  assert.equal(isFresh(null, NOW), false);
  assert.equal(isFresh({}, NOW), false);
  assert.equal(countyLink("FL", "St. Johns", guides), "https://taxacq.com/guides/fl/st-johns");
  assert.equal(countyLink("MO", "St. Louis City", guides), "https://taxacq.com/listings/mo");
});

function run(o = {}) {
  const log = [], sent = [];
  const row = { send_id: "s1", attempt: 1, email: "a@b.co", token: TOKEN, states: ["TX"] };
  const rows = o.rows || [row, { ...row, send_id: "s2", states: ["AL"] }];
  return { log, sent, go: () => runWeeklyReports({ now: NOW,
    db: { mode: async () => o.mode ?? "on", preview: async () => ({ people: 2 }), claim: async () => { log.push("claim"); return rows; },
      finish: async (...a) => { log.push(a.slice(0, 5)); return true; } },
    load: async () => ({ news: "news" in o ? o.news : NEWS, calendar: CAL, sitemap: "" }), dryRun: o.dryRun,
    send: async (m) => { sent.push(m); return o.res || { ok: true, id: "m1" }; } }) };
}

test("a run sends once a row and skips a reader with nothing new", async () => {
  const r = run();
  assert.deepEqual(await r.go(), { mode: "send", sending: "on", claimed: 2, sent: 1, failed: 0, skipped: 1, stale: 0 });
  assert.equal(r.sent[0].idempotencyKey, "weekly-s1");
  assert.deepEqual(r.log, ["claim", ["s1", 1, "sent", "m1", null], ["s2", 1, "skipped", null, "NOTHING_NEW"]]);
});

test("off, an old file and a dry run claim nobody", async () => {
  for (const o of [{ mode: "off" }, { mode: "yes" }, { news: null }, { news: { ...NEWS, generated_at: "2026-12-10T00:00:00Z" } }, { dryRun: true }]) {
    const r = run(o), c = await r.go();
    assert.equal(r.log.length + r.sent.length, 0, JSON.stringify(o));
    if ("news" in o) assert.equal(c.held, "COUNTS_MISSING_OR_OLD");
  }
  assert.equal((await run({ dryRun: true }).go()).counts_file, "ok");
});

test("a refused e-mail is retried; a retry the provider already has counts as sent", async () => {
  const row = { send_id: "s1", attempt: 1, email: "a@b.co", token: TOKEN, states: ["TX"] };
  assert.equal((await run({ rows: [row], res: { ok: false, code: "HTTP_409" } }).go()).failed, 1);
  assert.equal((await run({ rows: [{ ...row, attempt: 2 }], res: { ok: false, code: "HTTP_409" } }).go()).sent, 1);
});

test("states, tips and links exist on the site", () => {
  const guide = JSON.parse(readFileSync(at("public/buyers-guide.json"), "utf8")).states;
  assert.deepEqual(Object.fromEntries(Object.entries(guide).map(([k, v]) => [k, v.name])), { ...STATES });
  for (const [text, path, label] of TIPS) {
    assert.ok(text && label);
    assert.ok(existsSync(at(path.slice(1) + (path.endsWith("/") ? "index.html" : ".html"))), path);
  }
  const c = confirmEmail({ states: [], token: "t", confirm_token: "c" });
  assert.match(c.text, /for every state we cover/);
});
