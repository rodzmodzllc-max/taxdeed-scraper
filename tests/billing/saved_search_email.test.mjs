// node --test tests/billing/saved_search_email.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { SEARCH_EMAIL, SOURCE_LABELS, MAX_SHOWN, sendingMode, placeName, amountOf, officialLink, appLink, groupAlerts, groupChanges, changeText, listingFacts,
  renderEmail, runSavedSearchEmails, sendViaResend } from "../../supabase/functions/_shared/saved_search_email_core.js";
import { GUIDE_NOTIFY } from "../../supabase/functions/_shared/guide_notify_core.js";

const TOKEN = "11111111-1111-4111-8111-111111111111";
const item = (o = {}) => ({ alert_id: 1, search: "Bay lots", event: "new_listing", property_id: "p-1", state: "FL", county: "Bay", source: "auction",
  source_id: "fl_realauction", address: "12 TEST ST", parcel: "00-11", case_no: "2026-1", bid: 2500, sale_date: "2026-12-20",
  url_auction: "https://bay.example.gov/sale?a=1&b=2", ...o });
const row = (o = {}) => ({ batch_id: "b-1", attempt: 1, email: "a@example.com", token: TOKEN, total: 1, items: [item()], ...o });

test("the mode is off unless the database says exactly 'test' or 'on'", () => {
  for (const v of [undefined, null, "", "off", "true", true, 1, "ON", " on", ["on"], { mode: "on" }]) assert.equal(sendingMode(v), "off", String(v));
  for (const v of ["test", "on"]) assert.equal(sendingMode(v), v);
  const ts = fs.readFileSync(new URL("../../supabase/functions/saved-search-email/index.ts", import.meta.url), "utf8");
  assert.match(ts, /mode: \(\) => rpc\("saved_search_email_mode"\)/);
  assert.deepEqual([...ts.matchAll(/Deno\.env\.get\("(\w+)"\)/g)].map((m) => m[1]).sort(), ["RESEND_API_KEY", "SUPABASE_URL"]);
  assert.ok(!/req\.(json|formData|text)\(/.test(ts), "the request body is never read");
});

function fakeDb(rows, mode = "on") {
  const log = [];
  return { log, mode: async () => mode, preview: async () => { log.push("preview"); return { sending: mode, people: 2, alerts: 5, listings: 4 }; },
    claim: async () => { log.push("claim"); return rows; }, finish: async (...a) => { log.push(a); return true; } };
}

test("off, not configured and dry run send nothing and claim nothing", async () => {
  const send = async () => { throw new Error("must not send"); };
  let db = fakeDb([row()], "off");
  assert.deepEqual(await runSavedSearchEmails({ db, send }), { mode: "send", sending: "off", claimed: 0, sent: 0, failed: 0, skipped: 0, stale: 0 });
  assert.deepEqual(db.log, []);
  db = fakeDb([row()], undefined); db.mode = async () => null;
  assert.equal((await runSavedSearchEmails({ db, send })).sending, "off");
  db.mode = async () => { throw new Error("saved_search_email_mode_failed"); };     // unreadable: the run stops
  await assert.rejects(runSavedSearchEmails({ db, send }));
  assert.deepEqual(db.log, []);
  db = fakeDb([row()], "test");
  assert.equal((await runSavedSearchEmails({ configured: false, db, send })).error, "NOT_CONFIGURED");
  assert.deepEqual(db.log, []);
  for (const mode of ["off", "test", "on"]) {
    db = fakeDb([row()], mode);
    assert.deepEqual(await runSavedSearchEmails({ dryRun: true, db, send }), { mode: "dry_run", sending: mode, people: 2, alerts: 5, listings: 4 });
    assert.deepEqual(db.log, ["preview"]);
  }
});

test("one e-mail per batch, from the guide-alert address, with the unsubscribe headers and the batch's key", async () => {
  const sent = [], db = fakeDb([row(), row({ batch_id: "b-2", email: "c@example.com" })]);
  let pauses = 0;
  const c = await runSavedSearchEmails({ db, send: async (m) => { sent.push(m); return { ok: true, id: "m" }; }, pause: async () => { pauses++; } });
  assert.equal(c.claimed, 2); assert.equal(c.sent, 2); assert.equal(pauses, 1);
  assert.equal(sent[0].from, GUIDE_NOTIFY.from);
  assert.deepEqual(sent.map((m) => m.to), ["a@example.com", "c@example.com"]);
  assert.deepEqual(sent.map((m) => m.idempotencyKey), ["saved-search-b-1", "saved-search-b-2"]);
  assert.equal(sent[0].headers["List-Unsubscribe"], `<${SEARCH_EMAIL.fn}?unsubscribe=${TOKEN}>`);
  assert.equal(sent[0].headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.deepEqual(db.log[1], ["b-1", 1, "sent", "m", null, false]);
  assert.ok(!JSON.stringify(c).includes("@"), "counts only");
});

test("the headers reach the provider; messages without headers are unchanged", async () => {
  const bodies = [];
  const f = async (_u, o) => { bodies.push(JSON.parse(o.body)); return { ok: true, json: async () => ({ id: "x" }) }; };
  await sendViaResend(f, "k", { from: "f", to: "t", headers: { "List-Unsubscribe": "<x>" } });
  await sendViaResend(f, "k", { from: "f", to: "t" });
  assert.deepEqual(bodies[0].headers, { "List-Unsubscribe": "<x>" });
  assert.ok(!("headers" in bodies[1]));
});

test("outcomes: refused, unknown, already accepted, nothing to show", async () => {
  const run = async (r, res) => { const db = fakeDb([r]); await runSavedSearchEmails({ db, send: async () => res }); return db.log[1]; };
  assert.deepEqual(await run(row(), { ok: false, code: "HTTP_500" }), ["b-1", 1, "failed", null, "HTTP_500", false]);
  assert.deepEqual(await run(row(), { ok: false, code: "NETWORK" }), ["b-1", 1, "failed", null, "NETWORK", true]);
  assert.deepEqual(await run(row(), { ok: false, code: "HTTP_409" }), ["b-1", 1, "failed", null, "HTTP_409", false]);
  assert.deepEqual(await run(row({ attempt: 2 }), { ok: false, code: "HTTP_409" }), ["b-1", 2, "sent", null, null, false]);
  assert.equal((await run(row({ email: "nope" }), { ok: true }))[4], "NO_VALID_EMAIL");
  assert.equal((await run(row({ token: null }), { ok: true }))[4], "NO_TOKEN");
  assert.equal((await run(row({ items: null }), { ok: true }))[4], "NOTHING_TO_SHOW");
});

test("one entry per listing, naming every search it matched", () => {
  const g = groupAlerts([item(), item({ alert_id: 2, search: "Cheap\nBcc: x" }), item({ alert_id: 3, event: "reactivated" }), item({ alert_id: 4, property_id: "p-2" })]);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0].searches, ["Bay lots", "Cheap Bcc: x"]);
  assert.equal(g[0].event, "reactivated");
});

test("address, or parcel-only wording", () => {
  assert.equal(placeName(item()), "12 TEST ST");
  for (const address of [null, "", "00-11", "Parcel 00-11", "Case / Account", "0 UNKNOWN", "BEG 418 FT S OF RD", "12345"]) {
    assert.equal(placeName(item({ address })), "Parcel 00-11 (no street address published)", String(address));
  }
  assert.equal(placeName(item({ address: "", source_id: "tx_lgbs" })), "Parcel 2026-1 (no street address published)");
  assert.equal(placeName(item({ address: "", parcel: "N/A" })), "No street address or parcel number published");
  assert.equal(placeName(item({ source: "certificate", address: "", certificate_no: "77" })), "Certificate 77 (no street address published)");
});

test("the amount keeps its source's name; a missing one is never a number", () => {
  const a = (o) => { const x = amountOf(item({ bid: null, ...o })); return `${x.label}: ${x.text}`; };
  assert.equal(a({ bid: 2500 }), "Opening bid: $2,500");
  assert.equal(a({ bid: 2500.5, source_id: "tx_lgbs" }), "Minimum bid: $2,500.50");
  assert.equal(a({ bid: 9, purchase_amount_kind: "PUBLISHED_AMOUNT_KIND_UNSPECIFIED" }), "Published amount (kind not stated): $9");
  assert.equal(a({ bid: 0 }), "Amount: Not published");
  assert.equal(a({ source: "certificate", bid: 40 }), "Certificate amount: $40");
  assert.equal(a({ source: "laft", source_id: "x", purchase_amount: 10, purchase_amount_kind: "OPENING_BID" }), "Opening bid: $10");
  assert.equal(a({ source: "laft", source_id: "x", purchase_amount: 10, purchase_amount_kind: "OPENING_BID", amount_note: "column 'MINIMUM BID' = 10" }), "Minimum bid: $10");
  assert.equal(a({ source: "laft", source_id: "fl_laft_realtdm", purchase_amount: 10, purchase_amount_kind: "FIXED_PURCHASE_PRICE" }), "Base purchase price: $10");
  assert.equal(a({ source: "laft", source_id: "x", bid: 10, purchase_amount_kind: "NOT_PUBLISHED" }), "Amount: Not published");
  assert.equal(a({ source: "laft", source_id: "x", purchase_amount_kind: "QUOTED_ON_APPLICATION" }), "Amount: Quoted on application");
});

test("the source labels are the app's own (public/available-terms.json)", () => {
  const terms = JSON.parse(fs.readFileSync(new URL("../../public/available-terms.json", import.meta.url), "utf8")).terms.filter((t) => t.figure_label);
  assert.ok(terms.every((t) => !t.status_raw));
  assert.deepEqual(SOURCE_LABELS, Object.fromEntries(terms.map((t) => [t.source_id + (t.county ? `|${t.county}` : ""), [t.basis, t.figure_label]])));
});

test("dates: the sale date for auctions, a registration deadline only when published", () => {
  const f = (o) => Object.fromEntries(listingFacts(item(o)));
  assert.equal(f()["Sale date"], "Dec 20, 2026");
  assert.ok(!("Registration deadline" in f()));
  assert.equal(f({ registration_deadline: "2026-12-15" })["Registration deadline"], "Dec 15, 2026");
  assert.ok(!("Sale date" in f({ source: "laft" })));
  assert.equal(f({ state: "LA", source: "laft", inventory_type: "ADJUDICATED_PROPERTY", list_as_of: "2026-05-06" }).List, "Adjudicated property list, dated May 6, 2026");
  assert.equal(f({ state: "LA" }).Parish, "Bay, LA");
});

test("links: https only, the app opens the property on its state's page", () => {
  assert.equal(officialLink(item({ url_auction: "javascript:alert(1)", list_url: "http://x.gov/" })), null);
  assert.equal(officialLink(item({ source: "laft", list_url: "https://x.gov/list", purchase_url: "https://x.gov/property/1" })), "https://x.gov/property/1");
  assert.equal(officialLink(item({ source: "laft", list_url: "https://x.gov/list" })), "https://x.gov/list");
  assert.equal(appLink(item()), "https://taxacq.com/#/auctions/p-1");
  assert.equal(appLink(item({ state: "TX", source: "laft" })), "https://taxacq.com/tx#/lands/p-1");
});

test("the e-mail: every value escaped, unsubscribe and postal address in both parts, the rest counted", () => {
  const evil = '<img src=x onerror="a">';
  const m = renderEmail({ token: TOKEN, total: 1, items: [item({ address: `1 ${evil} ST`, county: evil, search: evil, url_auction: 'https://x.gov/"><script>' })] });
  assert.ok(!m.html.includes("<img") && !m.html.includes("<script"));
  for (const part of [m.html, m.text]) {
    assert.ok(part.includes(`unsubscribe=${TOKEN}`) && part.includes(SEARCH_EMAIL.address) && part.includes("at most one a day"));
    assert.ok(part.includes("Opening bid: $2,500") && part.includes("Dec 20, 2026") && part.includes("https://taxacq.com/#/auctions/p-1"));
  }
  assert.equal(m.subject, `1 new property in ${evil} County`);              // a plain-text header; the html title is escaped
  assert.ok(m.html.includes("<title>1 new property in &lt;img"));
  const many = renderEmail({ token: TOKEN, total: 140, items: Array.from({ length: 100 }, (_, i) => item({ property_id: `p-${i}` })) });
  assert.equal(many.subject, "140 new properties in Bay County");
  assert.equal((many.text.match(/In TAXACQ:/g) || []).length, MAX_SHOWN);
  assert.ok(many.text.includes("120 more new listings are in the app"));
  assert.ok(renderEmail({ token: TOKEN, total: 1, items: [item({ url_auction: null })] }).text.includes("Official source: no link on file"));
});

const change = (o = {}) => item({ type: "change", search: null, event: "sale_date_changed", field: "sale_date", old: "2026-12-20", new: "2027-01-05", ...o });
test("a watchlist change says what was recorded, in plain words and without internal codes", () => {
  const t = (o) => changeText(change(o));
  assert.equal(t(), "Sale date: Dec 20, 2026 → Jan 5, 2027");
  assert.equal(t({ event: "opening_bid_changed", field: "opening_bid", old: null, new: "2500" }), "Published amount: not published → $2,500");
  assert.equal(t({ event: "field_changed", field: "acreage", old: "1.5", new: "2" }), "Acreage: 1.5 → 2");
  assert.equal(t({ event: "removed", field: "status", old: "active", new: "closed" }), "No longer on its source's list. This is not a sale or a result.");
  assert.equal(t({ event: "reactivated", field: "status", old: "closed", new: "active" }), "On its source's list again.");
  assert.equal(t({ event: "result_published", field: "result_amount", old: null, new: "9000" }), "Published result amount: $9,000");
  for (const [event, field, v] of [["acquisition_path_changed", "purchase_path_type", "phone_mail"], ["acquisition_evidence_changed", "evidence_url", "https://x"],
    ["source_changed", "source_id", "tx_lgbs"], ["source_changed", "publication_status", "APPROVED"], ["status_changed", "inventory_status", "available_now"]]) {
    const said = t({ event, field, old: null, new: v });
    assert.ok(!said.includes(v) && /updated\.$/.test(said), said);
  }
});

test("changes of one property are one entry, the last statement of each field", () => {
  const g = groupChanges([item(), change(), change({ alert_id: 2, old: "2027-01-05", new: "2027-02-01" }),
    change({ alert_id: 3, event: "removed", field: "status", old: "active", new: "closed" }), change({ alert_id: 4, event: "reactivated", field: "status", old: "closed", new: "active" }),
    change({ alert_id: 5, property_id: "p-2" })]);
  assert.equal(g.length, 2);
  assert.deepEqual(g[0].changes, ["Sale date: Dec 20, 2026 → Feb 1, 2027", "On its source's list again."]);
  assert.equal(groupAlerts([item(), change()]).length, 1);
});

test("grouped per county: new listings, then the watchlist; the subject and the frequency say which", () => {
  const both = renderEmail({ token: TOKEN, total: 1, changes: 1, frequency: "weekly", items: [item(), change({ property_id: "p-9", address: "9 OTHER ST" })] });
  assert.equal(both.subject, "1 new property in Bay County, and 1 update on your watchlist");
  const t = both.text;
  assert.ok(t.indexOf("BAY COUNTY, FL") < t.indexOf("1 new listing") && t.indexOf("1 new listing") < t.indexOf("12 TEST ST")
    && t.indexOf("12 TEST ST") < t.indexOf("Your watchlist") && t.indexOf("Your watchlist") < t.indexOf("9 OTHER ST"));
  for (const part of [both.html, both.text]) assert.ok(part.includes("at most one a week") && part.includes("Sale date: Dec 20, 2026 → Jan 5, 2027"));
  const only = renderEmail({ token: TOKEN, total: 0, changes: 2, items: [change(), change({ property_id: "p-2" })] });
  assert.equal(only.subject, "2 properties on your watchlist changed");
  assert.ok(!only.html.includes("new listing") && !only.html.includes("saved searches"));
  const evil = '<img src=x>';
  assert.ok(!renderEmail({ token: TOKEN, items: [change({ event: "field_changed", field: "land_use", old: evil, new: evil + "2" })] }).html.includes("<img"));
});

test("several counties: one block each, the subject names the busiest and counts the rest", () => {
  const items = [item({ county: "Polk", property_id: "a" }), item({ county: "Polk", property_id: "b" }), item({ county: "Polk", property_id: "c", source: "laft" }),
    item({ county: "Lee", property_id: "d" }), item({ county: "Orleans", state: "LA", property_id: "e" })];
  const m = renderEmail({ token: TOKEN, total: 5, items });
  assert.equal(m.subject, "5 new properties in Polk County and 2 more counties");
  assert.equal(renderEmail({ token: TOKEN, total: 3, items: items.slice(0, 3) }).subject, "3 new properties in Polk County");
  for (const place of ["POLK COUNTY, FL", "LEE COUNTY, FL", "ORLEANS PARISH, LA"]) assert.ok(m.text.includes(place), place);
  assert.equal((m.html.match(/<h2 /g) || []).length, 3);
});

test("a new county sale date is said once, from the database's flag only", () => {
  const items = [item({ property_id: "a", sale_date: "2027-01-15", new_sale_date: true }), item({ property_id: "b", sale_date: "2027-01-15", new_sale_date: true }),
    item({ property_id: "c", sale_date: "2026-12-20", new_sale_date: false })];
  const m = renderEmail({ token: TOKEN, total: 3, items });
  assert.equal((m.text.match(/New sale date scheduled/g) || []).length, 1);
  assert.ok(m.text.includes("New sale date scheduled: Jan 15, 2027 (2 new properties on its list so far)"));
  assert.ok(!m.text.includes("Dec 20, 2026 (") && !renderEmail({ token: TOKEN, total: 1, items: [item()] }).text.includes("New sale date"));
});

test("sale-date reminders, the county-published sold amount, acreage and the manage link", () => {
  const now = Date.parse("2026-12-29T15:00:00Z");
  const rem = (o) => change({ kind: "watched_sale_reminder", event: null, field: null, old: null, new: null, ...o });
  assert.equal(changeText(rem({ sale_date: "2026-12-30" }), now), "Sale tomorrow, Dec 30, 2026. Confirm it with the county before you go.");
  assert.equal(changeText(rem({ sale_date: "2027-01-01" }), now), "Sale in 3 days, Jan 1, 2027. Confirm it with the county before you go.");
  const m = renderEmail({ token: TOKEN, total: 0, changes: 1, items: [rem({ sale_date: "2026-12-30" })], now });
  assert.equal(m.subject, "Sale tomorrow: 1 property on your watchlist");
  assert.equal(renderEmail({ token: TOKEN, total: 0, changes: 1, items: [rem({ sale_date: "2027-01-01" })], now }).subject, "Sale reminder: 1 property on your watchlist");
  const sold = change({ event: "result_published", field: "result_amount", old: null, new: "9000", sold_amount: 29600 });
  assert.equal(changeText(sold), "Sold for $29,600 (the county's published result).");
  assert.equal(changeText({ ...sold, sold_amount: null }), "Published result amount: $9,000");
  const one = renderEmail({ token: TOKEN, total: 1, items: [item({ acreage: "1.234" })], frequency: "instant" });
  for (const part of [one.html, one.text]) {
    assert.ok(part.includes("Acreage: 1.23") && part.includes("https://taxacq.com/#/profile?tab=alerts") && part.includes("at most one an hour"));
    for (const word of ["profit", "flip", "guarantee"]) assert.ok(!part.toLowerCase().includes(word), word);
  }
});

test("an e-mail with only watchlist changes is sent", async () => {
  const db = fakeDb([row({ total: 0, changes: 1, items: [change()] })]);
  assert.equal((await runSavedSearchEmails({ db, send: async () => ({ ok: true, id: "m" }) })).sent, 1);
});
