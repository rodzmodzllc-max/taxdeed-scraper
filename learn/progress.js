// TAXACQ public Learn progress (2027-01-02). Copied to /learn/progress.js by scripts/build_public_guides.py - edit
// this file, then rebuild. No backend: the lessons a visitor has opened are kept in this browser only, under the
// same localStorage key as the in-app Learn page (public/learn.js LEARN_KEY), so both show the same ticks.
//  - On a lesson page (an element with data-learn-lesson), the lesson is marked as read.
//  - On the Learn hub, each step card (data-lessons="id id") is done when every lesson it lists is read, each lesson
//    link (data-lesson) gets a tick, and #learnProgress says "3 of 7 steps done".
(function () {
  "use strict";
  var KEY = "tdw_learn_done_v1";

  function parse(raw) {
    try {
      var v = JSON.parse(raw || "[]");
      return Array.isArray(v) ? v.map(String).filter(function (x) { return /^[a-z0-9-]{1,80}$/.test(x); }) : [];
    } catch (e) { return []; }
  }
  function markRead(done, id) {
    id = String(id || "");
    if (!/^[a-z0-9-]{1,80}$/.test(id) || done.indexOf(id) >= 0) return done.slice();
    return done.concat([id]);
  }
  function stepLessons(attr) {
    return String(attr || "").split(/\s+/).filter(Boolean);
  }
  function stepDone(lessons, done) {
    return lessons.length > 0 && lessons.every(function (id) { return done.indexOf(id) >= 0; });
  }
  function countDone(steps, done) {
    return steps.filter(function (ls) { return stepDone(ls, done); }).length;
  }
  function progressText(n, total, lang) {
    if (String(lang || "").slice(0, 2) === "es") return n + " de " + total + (total === 1 ? " paso hecho" : " pasos hechos");
    return n + " of " + total + (total === 1 ? " step done" : " steps done");
  }

  var api = { KEY: KEY, parse: parse, markRead: markRead, stepLessons: stepLessons, stepDone: stepDone,
              countDone: countDone, progressText: progressText };
  if (typeof module === "object" && module.exports) module.exports = api;
  if (typeof document === "undefined") return;

  function load() { try { return parse(window.localStorage.getItem(KEY)); } catch (e) { return []; } }
  function save(done) { try { window.localStorage.setItem(KEY, JSON.stringify(done)); } catch (e) { /* private mode */ } }

  function run() {
    var lang = document.documentElement.lang || "en";
    var done = load();
    var mark = document.querySelector("[data-learn-lesson]");
    if (mark) {
      done = markRead(done, mark.getAttribute("data-learn-lesson"));
      save(done);
      mark.hidden = false;
    }
    var links = document.querySelectorAll("a[data-lesson]");
    for (var i = 0; i < links.length; i++) {
      if (done.indexOf(links[i].getAttribute("data-lesson")) >= 0) links[i].classList.add("is-read");
    }
    var cards = document.querySelectorAll("[data-lessons]");
    if (!cards.length) return;
    var steps = [];
    for (var j = 0; j < cards.length; j++) {
      var ls = stepLessons(cards[j].getAttribute("data-lessons"));
      steps.push(ls);
      if (stepDone(ls, done)) cards[j].classList.add("is-done");
    }
    var out = document.getElementById("learnProgress");
    if (out) {
      var n = countDone(steps, done);
      out.textContent = progressText(n, steps.length, lang);
      out.style.setProperty("--pct", Math.round(100 * n / steps.length) + "%");
      out.hidden = false;
    }
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", run);
  else run();
})();
