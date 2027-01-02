// TAXACQ /pro/ page (2027-01-02). Copied to /pro/pro.js by scripts/build_public_guides.py - edit this file, then
// rebuild. Two live reads, no number typed into the page:
//  - the counters (#proStats) from stats-v1.json, the same public file the home page reads (app.js installHomeStats);
//    hidden when the file is missing, unreadable, not positive or older than three days;
//  - up to 6 recent county-published sale results (#proResults) from the anon RPC get_public_recent_results
//    (migration 076, the same read as app.js installRecentResult); hidden on any error or with no row.
// Every value goes in as text. The project URL and public key come from /config.js (window.TDW_CONFIG).
(function () {
  "use strict";
  var UNIT = { LA: "Parish" };
  var MAX_AGE = 3 * 864e5;

  function usd(v) { return "$" + Math.round(Number(v)).toLocaleString("en-US"); }
  function freshStats(d, now) {
    var t = d ? Date.parse(d.generated_at) : NaN;
    return isFinite(t) && now - t < MAX_AGE && t - now < 864e5;
  }
  function validResult(r) {
    return !!r && /^[A-Z]{2}$/.test(String(r.state || "")) && !!r.county && Number(r.opening_bid) > 0
      && Number(r.sold_amount) > Number(r.opening_bid);
  }
  function place(r) {
    var c = String(r.county), st = String(r.state);
    return (/\b(City|County|Parish)$/.test(c) ? c : c + " " + (UNIT[st] || "County")) + ", " + st;
  }
  function day(iso) {
    if (!/^\d{4}-\d{2}-\d{2}/.test(String(iso || ""))) return "";
    var d = new Date(String(iso).slice(0, 10) + "T12:00:00Z");
    return isNaN(d) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
  }
  var api = { usd: usd, freshStats: freshStats, validResult: validResult, place: place, day: day };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  var cfg = window.TDW_CONFIG || {};
  var base = String(cfg.supabaseUrl || "").replace(/\/+$/, "");
  if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(base)) return;

  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  }

  function stats() {
    var box = document.getElementById("proStats");
    if (!box) return;
    fetch(base + "/storage/v1/object/public/public-listings/stats-v1.json")
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        if (!freshStats(d, Date.now())) return;
        var cells = box.querySelectorAll("[data-stat]");
        for (var i = 0; i < cells.length; i++) {
          var v = Number(d[cells[i].getAttribute("data-stat")]);
          if (!(isFinite(v) && v > 0)) return;
        }
        for (var j = 0; j < cells.length; j++) cells[j].textContent = Number(d[cells[j].getAttribute("data-stat")]).toLocaleString("en-US");
        box.hidden = false;
      })
      .catch(function () {});
  }

  function results() {
    var box = document.getElementById("proResults"), list = document.getElementById("proResultList");
    var key = String(cfg.supabasePublishableKey || cfg.supabaseAnonKey || "");
    if (!box || !list || !key) return;
    fetch(base + "/rest/v1/rpc/get_public_recent_results", {
      method: "POST", headers: { apikey: key, "Content-Type": "application/json" }, body: "{}"
    })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (rows) {
        if (!Array.isArray(rows)) return;
        rows = rows.filter(validResult).slice(0, 6);
        if (!rows.length) return;
        rows.forEach(function (r) {
          var li = el("li", "p-result");
          var nums = el("p", "p-result-nums");
          nums.append(el("span", "p-open", "Opened " + usd(r.opening_bid)), el("span", "p-arrow", " \u2192 "),
                      el("span", "p-sold", "sold " + usd(r.sold_amount)));
          li.append(nums, el("p", "p-result-where", place(r) + (day(r.sale_date) ? " \u00b7 " + day(r.sale_date) : "")));
          list.append(li);
        });
        box.hidden = false;
      })
      .catch(function () {});
  }

  function run() { stats(); results(); }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();
