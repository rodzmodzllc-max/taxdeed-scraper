// The public Learn hub's progress (scripts/public_js/learn-progress.js -> learn/progress.js) and the /pro/ page's
// read helpers (scripts/public_js/pro.js -> pro/pro.js). Pure functions only; no browser, no network.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const P = require("../../scripts/public_js/learn-progress.js");
const PRO = require("../../scripts/public_js/pro.js");
const read = rel => fs.readFileSync(new URL(`../../${rel}`, import.meta.url), "utf8").replace(/\r\n/g, "\n");

test("the served copies are the sources", () => {
  assert.equal(read("learn/progress.js"), read("scripts/public_js/learn-progress.js"));
  assert.equal(read("pro/pro.js"), read("scripts/public_js/pro.js"));
});

test("shares the in-app Learn key and survives bad storage", () => {
  assert.equal(P.KEY, "tdw_learn_done_v1");
  assert.match(read("public/learn.js"), /const LEARN_KEY = "tdw_learn_done_v1"/);
  assert.deepEqual(P.parse(null), []);
  assert.deepEqual(P.parse("{bad"), []);
  assert.deepEqual(P.parse('{"a":1}'), []);
  assert.deepEqual(P.parse('["auctions-find","<x>", 3]'), ["auctions-find", "3"]);
});

test("marking a lesson read is idempotent and ignores junk ids", () => {
  let d = P.markRead([], "auctions-find");
  d = P.markRead(d, "auctions-find");
  assert.deepEqual(d, ["auctions-find"]);
  assert.deepEqual(P.markRead(d, "../x"), ["auctions-find"]);
});

test("a step is done only when every lesson it lists is read", () => {
  const steps = [["auctions-find", "liens-find"], ["available-find"], ["auctions-buy"]];
  assert.equal(P.stepDone([], ["x"]), false);
  assert.equal(P.stepDone(["a"], []), false);
  assert.equal(P.countDone(steps, ["auctions-find"]), 0);
  assert.equal(P.countDone(steps, ["auctions-find", "liens-find", "auctions-buy"]), 2);
  assert.deepEqual(P.stepLessons("  a  b "), ["a", "b"]);
  assert.equal(P.progressText(3, 7, "en"), "3 of 7 steps done");
  assert.equal(P.progressText(1, 7, "es"), "1 de 7 pasos hechos");
});

test("the hub has 7 step cards whose lessons exist, and lesson pages carry the marker", () => {
  const hub = read("learn/index.html");
  const cards = [...hub.matchAll(/class="h-step" data-lessons="([^"]+)"/g)].map(m => m[1].split(" "));
  assert.equal(cards.length, 7);
  for (const ids of cards) for (const id of ids) {
    assert.ok(fs.existsSync(new URL(`../../learn/${id}.html`, import.meta.url)), id);
    assert.match(read(`learn/${id}.html`), new RegExp(`data-learn-lesson="${id}" hidden`));
  }
  assert.match(hub, /id="learnProgress"[^>]*hidden/);
  assert.match(hub, /<script defer src="\/learn\/progress.js"><\/script>/);
});

test("pro helpers: stale stats and bad results are refused", () => {
  const now = Date.parse("2027-01-02T12:00:00Z");
  assert.equal(PRO.freshStats({ generated_at: "2027-01-01T21:40:59+00:00" }, now), true);
  assert.equal(PRO.freshStats({ generated_at: "2026-12-29T00:00:00Z" }, now), false);
  assert.equal(PRO.freshStats({ generated_at: "nope" }, now), false);
  assert.equal(PRO.freshStats(null, now), false);
  assert.equal(PRO.validResult({ state: "FL", county: "Highlands", opening_bid: 2428, sold_amount: 3800 }), true);
  assert.equal(PRO.validResult({ state: "FL", county: "X", opening_bid: 3800, sold_amount: 3800 }), false);
  assert.equal(PRO.validResult({ state: "FL", county: "X", opening_bid: 0, sold_amount: 10 }), false);
  assert.equal(PRO.place({ state: "LA", county: "Caddo" }), "Caddo Parish, LA");
  assert.equal(PRO.place({ state: "MO", county: "St. Louis City" }), "St. Louis City, MO");
  assert.equal(PRO.usd(3800), "$3,800");
  assert.equal(PRO.day("2026-12-30"), "Dec 30, 2026");
});
