// The tax sale calendar's rows (functions-lib/tax-sale-calendar.mjs) against the real generated pages.
// FIXTURE sales only: no real county list is read here.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { renderCalendarPage, readConfig, upcoming } from "../../functions-lib/tax-sale-calendar.mjs";

const page = name => fs.readFileSync(new URL(`../../tax-sale-calendar/${name}`, import.meta.url), "utf8");
const NOW = new Date("2026-12-27T15:00:00Z");
const DOC = {
  generated_at: "2026-12-27T08:10:00Z",
  sales: [
    { date: "2026-12-20", state: "FL", county: "Past", properties: 4, url: "https://example.com/past" },
    { date: "2027-01-07", state: "FL", county: "Hillsborough", properties: 120, url: "https://example.com/hills" },
    { date: "2027-01-05", state: "TX", county: "Harris", properties: 82, url: "https://example.com/harris" },
    { date: "2027-02-10", state: "FL", county: "Miami-Dade", properties: 1, url: "http://example.com/insecure" },
    { date: "2027-09-01", state: "FL", county: "Far", properties: 2, url: "https://example.com/far" },
    { date: "2027-01-09", state: "FL", county: "<script>x</script>", properties: 3 },
  ],
};

test("every state page and the index carry the markers and a config", () => {
  for (const f of fs.readdirSync(new URL("../../tax-sale-calendar/", import.meta.url))) {
    const html = page(f);
    assert.ok(html.includes("<!-- calendar:start -->") && html.includes("<!-- calendar:end -->"), f);
    const cfg = readConfig(html);
    assert.ok(cfg && Object.keys(cfg.states).length, f);
    assert.equal(cfg.signup, "?signup=1&ref=calendar");
  }
});

test("a state page shows only its own upcoming sales, past and far dates dropped", () => {
  const out = renderCalendarPage(page("fl.html"), DOC, NOW);
  assert.match(out, /Thu, Jan 7, 2027/);
  assert.match(out, /Hillsborough County/);
  assert.match(out, /120 properties/);
  assert.match(out, /href="https:\/\/example\.com\/hills"/);
  assert.doesNotMatch(out, /Past County|Far County|Harris County/);
  assert.match(out, /January 2027/);
  assert.match(out, /February 2027/);
  assert.match(out, /Tax deed sale/);
});

test("only https official links; text is escaped", () => {
  const out = renderCalendarPage(page("fl.html"), DOC, NOW);
  assert.doesNotMatch(out, /http:\/\/example\.com\/insecure/);
  assert.doesNotMatch(out, /<script>x<\/script>/);
  assert.match(out, /&lt;script&gt;x&lt;\/script&gt; County/);
});

test("the index shows every state's sales with Event schema", () => {
  const out = renderCalendarPage(page("index.html"), DOC, NOW);
  assert.match(out, /Harris County, TX/);
  assert.match(out, /Hillsborough County, FL/);
  const ld = /<script type="application\/ld\+json">(\{"@context":"https:\/\/schema\.org","@graph".*?)<\/script>/.exec(out);
  assert.ok(ld);
  const events = JSON.parse(ld[1])["@graph"];
  assert.equal(events.length, 4);
  assert.equal(events[0]["@type"], "Event");
  assert.equal(events[0].startDate, "2027-01-05");
  assert.equal(events[0].location.address.addressRegion, "TX");
});

test("stale or missing data never shows dates", () => {
  const stale = renderCalendarPage(page("fl.html"), { ...DOC, generated_at: "2026-12-01T00:00:00Z" }, NOW);
  assert.match(stale, /have not been updated since 2026-12-01/);
  assert.doesNotMatch(stale, /class="cal-table"/);
  assert.equal(renderCalendarPage(page("fl.html"), null, NOW), page("fl.html"));
  const none = renderCalendarPage(page("az.html"), DOC, NOW);
  assert.match(none, /No upcoming sale dates for Arizona/);
});

test("upcoming() keeps the window", () => {
  const cfg = readConfig(page("index.html"));
  assert.deepEqual(upcoming(DOC, cfg, NOW).map(s => s.county), ["Harris", "Hillsborough", "<script>x</script>", "Miami-Dade"]);
});

test("the static page holds no dated sale row and no property", () => {
  for (const f of fs.readdirSync(new URL("../../tax-sale-calendar/", import.meta.url))) {
    const html = page(f);
    assert.doesNotMatch(html, /class="cal-table"/, f);
    assert.doesNotMatch(html, /"@type": ?"Event"/, f);
  }
});
