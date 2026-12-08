// node --test tests/billing/company_listing.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { parseListing, handleListing, countiesOf, returnPath, LISTING } from "../../supabase/functions/_shared/company_listing_core.js";

const form = (o) => new Map(Object.entries(o));
const ok = { company_name: " Example  Title ", service: "title", state: "fl", counties: "Bay County, Gulf; bay", phone: "555 010 0100",
  website: "example.com", email: "A@Example.com", licence_number: "X-1", licence_office: "Office", description: "Title\nsearches.", represents: "yes", terms: "yes" };

test("a good form becomes one clean row", () => {
  const p = parseListing(form(ok));
  assert.equal(p.ok, true);
  assert.deepEqual(p.row, { company_name: "Example Title", service: "title", state: "FL", whole_state: false, counties: ["Bay", "Gulf"],
    phone: "555 010 0100", website: "https://example.com/", contact_email: "a@example.com", licence_number: "X-1", licence_office: "Office", description: "Title searches." });
});

test("a visitor can never set the status, the sponsored mark or the reviewer", () => {
  const p = parseListing(form({ ...ok, status: "approved", sponsored: "true", reviewed_by: "x", id: "y", created_at: "z" }));
  for (const k of ["status", "sponsored", "reviewed_by", "id", "created_at"]) assert.equal(k in p.row, false, k);
});

test("each field is checked", () => {
  const code = (o) => parseListing(form({ ...ok, ...o })).code;
  assert.equal(code({ company_name: "x" }), "company_name");
  assert.equal(code({ company_name: "x".repeat(121) }), "company_name");
  assert.equal(code({ service: "casino" }), "service");
  assert.equal(code({ state: "NY" }), "state");
  assert.equal(code({ counties: "" }), "counties");
  assert.equal(code({ counties: "<b>Bay</b>" }), "counties");
  assert.equal(code({ phone: "call me" }), "phone");
  for (const w of ["http://example.com", "javascript:alert(1)", "https://u:p@example.com", "https://localhost", "data:text/html,x", "not a site"]) assert.equal(code({ website: w }), "website", w);
  assert.equal(code({ phone: "", website: "" }), "contact");
  assert.equal(code({ email: "nope" }), "email");
  assert.equal(code({ licence_number: "x".repeat(61) }), "licence");
  assert.equal(code({ description: "x".repeat(401) }), "description");
  assert.equal(code({ represents: "" }), "terms");
  assert.equal(code({ terms: "" }), "terms");
  assert.equal(code({ phone: "555-010-0100 ext 12", website: "" }), undefined);
});

test("the whole state needs no county; county names lose the word County or Parish", () => {
  assert.deepEqual(parseListing(form({ ...ok, whole_state: "yes", counties: "Bay" })).row.counties, []);
  assert.deepEqual(countiesOf("St. Johns County; Miami-Dade\nEast Baton Rouge Parish"), ["St. Johns", "Miami-Dade", "East Baton Rouge"]);
  assert.equal(countiesOf(Array.from({ length: 81 }, (_, i) => "C" + i).join(",")), null);
});

const fakeDb = (email = 0, all = 0, stored = true) => { const rows = []; return { rows, recentCount: async (e) => (e ? email : all), insertListing: async (r) => { rows.push(r); return stored; } }; };

test("stored once, with the time the terms were accepted", async () => {
  const db = fakeDb();
  const r = await handleListing({ form: form(ok), db, now: () => new Date("2026-12-08T00:00:00Z") });
  assert.deepEqual(r, { result: "ok", code: "stored" });
  assert.equal(db.rows[0].accepted_terms_at, "2026-12-08T00:00:00.000Z");
  assert.equal((await handleListing({ form: form(ok), db: fakeDb(0, 0, false) })).code, "repeat");
});

test("honeypot and limits store nothing", async () => {
  for (const [f, db, result] of [[{ ...ok, company_fax: "1" }, fakeDb(), "ok"], [ok, fakeDb(LISTING.perEmailHour), "ok"], [ok, fakeDb(0, LISTING.perHour), "busy"], [{ ...ok, email: "" }, fakeDb(), "bad"]]) {
    assert.equal((await handleListing({ form: form(f), db })).result, result);
    assert.equal(db.rows.length, 0);
  }
  assert.deepEqual(["ok", "busy", "bad"].map(returnPath), ["/list-your-company#sent", "/list-your-company#busy", "/list-your-company#problem"]);
});
