// Learn (2026-12-09, owner: "teach people how it's done"): three free courses,
// one per ledger, each five short lessons that follow the Buyer's Guide journey
// (Find > Check > Buy > After > Risks). Lessons are general and educational;
// every state or county fact lives in the Buyer's Guide, and each lesson links
// to its journey step there for the reader's state, ledger and county. The
// paid items to come are shown as "Coming soon" cards: no price, no form, no
// button.
//
// 2026-12-14: a fourth course, "Before you buy" (no ledger; each lesson names the
// ledger its guide link opens, and guide_state for another state's guide), and
// Myth vs fact cards after the courses.
//
// 2026-12-14 (second pass, out/ads/learn-research/learn-coverage.md section 3): seven more free courses in four
// groups (learn.json "groups"): Start here and Reading a property record; the four ledger / Before you buy courses;
// Check from home, Money, After you win, Bidding and certificates in depth; and Using TAXACQ (how-to lessons).
// A lesson may also carry "try" (a link that opens the real feature: an app route "#/..." or a public page "/..."),
// "see" (a ledger: "See ... now" opens that list) and "read" (public guide pages; "{st}" is the reader's state,
// drawn only where that state sells the ledger - /guides/<st>/over-the-counter exists only there).
//
// Data: public/learn.json (hand-written; pinned by tests/python/test_learn.py).
// Spanish: lang.js translates the page as it draws (every string is in
// lang-es.js), so "Listen" reads the text on screen in the reader's language.
// Progress: localStorage only (LEARN_KEY). Speech: window.speechSynthesis
// only - no network, no key; the button is not drawn where it is missing.
//
// Loaded on demand by app.js (showPage("learn") -> import("./learn.js")).
//
// Learn by state (2026-12-10, owner: "if you click a state, you have the 3
// ledgers and a 90-second video"): a state picker (#/learn?state=<code>) above
// the courses, then one card per ledger from public/learn-states.json - the
// state's own name for it, a short summary, the key facts and the official
// source(s), each read from that file and nothing added.
// Whether the state sells a ledger is NOT decided here (2026-12-14, audit:
// Learn said "Not sold in Wyoming" while the app listed Albany's sale): each
// card reads the ledger's "eligibility", which scripts/build_learn_eligibility.py
// copies from data/state_ledgers.csv - the same record the Buyer's Guide's
// "offered" comes from (tests/python/test_learn.py pins all three equal).
// OFFERED / COUNTY_DEPENDENT say offered; only NOT_OFFERED (which the record
// allows only with evidence) says "Not sold" and points to the other two
// videos; anything else says "Not verified yet" and links to the Buyer's Guide. The videos are set
// in learn.json "videos" (same-origin files only, the CSP allows media from
// 'self'); an empty url shows "Video coming soon" and no link. The player is
// the landing page's #introPlayer pattern: a native <dialog>, captions track,
// Esc / close / backdrop close it and focus returns to the tile. State text
// stays in English (data-no-lang), like the Buyer's Guide answers.

const LEARN_KEY = "tdw_learn_done_v1";
const SEE_LABELS = { AVAILABLE: "See Available properties now", AUCTIONS: "See auctions now", LIENS_CERTIFICATES: "See liens and certificates now" };
const LEDGER_SLUGS = { AVAILABLE: "lands", AUCTIONS: "auctions", LIENS_CERTIFICATES: "certificates" };
const GUIDE_STEP_TITLES = { find: "Find the sale or list", check: "Check before you commit", buy: "How to buy", after: "After you buy", risks: "Risks to weigh" };

let DATA_PROMISE = null, DATA = null;
export function loadLessons() {
  if (!DATA_PROMISE) DATA_PROMISE = fetch("learn.json", { cache: "no-cache" }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(d => (DATA = d));
  return DATA_PROMISE;
}
let STATES_PROMISE = null, STATES = null;
export function loadStates() {
  if (!STATES_PROMISE) STATES_PROMISE = fetch("learn-states.json", { cache: "no-cache" }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(d => (STATES = d));
  return STATES_PROMISE;
}

function ensureCss() {
  if (document.getElementById("learnCss")) return;
  const l = document.createElement("link");
  l.id = "learnCss"; l.rel = "stylesheet"; l.href = "learn.css";
  document.head.appendChild(l);
}

export function doneSet() {
  try { const v = JSON.parse(localStorage.getItem(LEARN_KEY) || "[]"); return new Set(Array.isArray(v) ? v.map(String) : []); } catch { return new Set(); }
}
function saveDone(set) { try { localStorage.setItem(LEARN_KEY, JSON.stringify([...set])); } catch { /* private mode: progress lasts the visit */ } }

export function speechSupported() {
  return typeof window !== "undefined" && !!window.speechSynthesis && typeof window.speechSynthesis.speak === "function" && typeof window.SpeechSynthesisUtterance === "function";
}
function readerLang() { return (window.tdwLang && window.tdwLang.current === "es") ? "es" : "en"; }

// The guide character: a drawn avatar in the app's own forest and brass, no image file.
const AVATAR = `<svg class="lp-avatar" viewBox="0 0 96 96" width="88" height="88" aria-hidden="true" focusable="false">
  <circle cx="48" cy="48" r="46" class="lp-av-bg"/>
  <path d="M18 88c3-17 15-26 30-26s27 9 30 26" class="lp-av-coat"/>
  <path d="M40 62l8 10 8-10" class="lp-av-collar"/>
  <circle cx="48" cy="40" r="17" class="lp-av-face"/>
  <path d="M30 37c1-12 9-19 18-19s17 7 18 19c-5-6-11-9-18-9s-13 3-18 9z" class="lp-av-hair"/>
  <circle cx="42" cy="41" r="2.2" class="lp-av-eye"/><circle cx="54" cy="41" r="2.2" class="lp-av-eye"/>
  <path d="M42 48c3.5 3.5 8.5 3.5 12 0" class="lp-av-smile"/>
  <path d="M60 74l7-6 7 6v8H60z" class="lp-av-badge"/><path d="M65 82v-5h4v5" class="lp-av-door"/>
</svg>`;

function courseHtml(c, data, ctx, done) {
  const e = ctx.esc;
  const n = c.lessons.filter(l => done.has(l.id)).length;
  const lessons = c.lessons.map((l, i) => lessonHtml(c, l, i, data, ctx, done.has(l.id))).join("");
  // A ledger course is keyed by its ledger; "Before you buy" (2026-12-14) has no ledger, only an id.
  const key = c.ledger || c.id;
  return `<article class="lp-course" data-learn-course="${e(key)}"${c.ledger ? ` data-ledger="${e(c.ledger)}"` : ""} aria-labelledby="lpCourseH-${e(key)}">
    <header class="lp-course-head"><h4 class="lp-course-h" id="lpCourseH-${e(key)}">${e(c.title)}</h4>
      <p class="lp-course-sum">${e(c.summary)}</p>
      <p class="lp-progress" data-learn-progress>${n} of ${c.lessons.length} done</p></header>
    <ol class="lp-lessons">${lessons}</ol></article>`;
}

// Courses in their groups (learn.json "groups"); a course whose group is not listed goes last, on its own.
function groupsHtml(data, ctx, done) {
  const e = ctx.esc;
  const groups = Array.isArray(data.groups) ? data.groups : [];
  const known = new Set(groups.map(g => g.id));
  const sets = groups.map(g => [g, data.courses.filter(c => c.group === g.id)]);
  const rest = data.courses.filter(c => !known.has(c.group));
  if (rest.length) sets.push([null, rest]);
  return sets.filter(([, cs]) => cs.length).map(([g, cs]) => `<div class="lp-group" data-learn-group="${e(g ? g.id : "other")}"${g ? ` aria-labelledby="lpGroupH-${e(g.id)}"` : ""} role="group">
      ${g ? `<h3 class="lp-group-h" id="lpGroupH-${e(g.id)}">${e(g.title)}</h3><p class="lp-group-sum">${e(g.summary)}</p>` : ""}
      <div class="lp-course-grid">${cs.map(c => courseHtml(c, data, ctx, done)).join("")}</div></div>`).join("");
}

function lessonHtml(c, l, i, data, ctx, isDone) {
  const e = ctx.esc;
  const pid = `lpL-${l.id}`;
  // A lesson may name its own ledger (the "Before you buy" course) and a state whose guide is the example (TX).
  const href = ctx.guideHref(l.ledger || c.ledger, l.guide_step, l.guide_state);
  const where = guideWhere(ctx, l.guide_state);
  const listen = speechSupported() ? `<button type="button" class="lp-listen" data-learn-listen aria-pressed="false">Listen</button>` : "";
  return `<li class="lp-lesson${isDone ? " lp-done" : ""}" data-learn-lesson="${e(l.id)}"${isDone ? ' data-done="1"' : ""}>
    <button type="button" class="lp-lesson-btn" data-learn-open="${e(l.id)}" aria-expanded="false" aria-controls="${e(pid)}">
      <span class="lp-n" aria-hidden="true">${i + 1}</span><span class="lp-lesson-t">${e(l.title)}</span><span class="lp-done-mark"${isDone ? "" : " hidden"}>Done</span></button>
    <div class="lp-panel" id="${e(pid)}" hidden>
      <div class="lp-tools">${listen}</div>
      <div class="lp-read" data-learn-read>
        <h5 class="lp-lesson-h" tabindex="-1">${e(l.title)}</h5>
        ${l.body.map(p => `<p class="lp-p">${e(p)}</p>`).join("")}
        <h6 class="lp-steps-h">What to do</h6>
        <ol class="lp-steps">${l.steps.map(s => `<li>${e(s)}</li>`).join("")}</ol>
      </div>
      ${linksHtml(l, ctx)}
      <p class="lp-guide-link"><a href="${e(href)}" data-learn-guide="${e(l.guide_step)}">Read the sourced answers in the Buyer's Guide <span aria-hidden="true">→</span></a>
        <span class="lp-guide-where"><span>${e(where)}</span> · <span>${e(GUIDE_STEP_TITLES[l.guide_step] || "")}</span></span></p>
      <p class="lp-ask">Rules differ by state and county. Ask the county office, a title company or an attorney before you act.</p>
      <button type="button" class="lp-mark" data-learn-done aria-pressed="${isDone}">${isDone ? "Done - mark as not done" : "Mark as done"}</button>
      <p class="lp-foot" data-learn-disclaimer>${e(data.disclaimer)}</p>
    </div></li>`;
}

// "Read more" (public guide pages), "See ... now" (the List for that ledger) and, last, "Try it" (the real feature).
function stateSells(st, ledger) {
  const x = ((((STATES || {}).states || {})[st] || {}).ledgers || {})[ledger];
  return cardStatus(eligibilityOf(st, ledger, x)) === "YES";
}
export function readLinks(l, ctx) {
  const st = String(ctx.state || "").toLowerCase();
  return (Array.isArray(l.read) ? l.read : []).filter(r => {
    if (!/^\/[a-z0-9{}/-]*$/.test(r.href || "")) return false;
    // /guides/<st>/over-the-counter exists only where the state sells Available.
    return !r.href.includes("{st}") || (st && stateSells(ctx.state, "AVAILABLE"));
  }).map(r => ({ title: r.title, href: r.href.replace("{st}", st) }));
}
function linksHtml(l, ctx) {
  const e = ctx.esc;
  const read = readLinks(l, ctx);
  const more = read.length ? `<div class="lp-more" data-learn-read-more><h6 class="lp-steps-h">Read more</h6>
        <ul class="lp-more-list">${read.map(r => `<li><a href="${e(r.href)}" data-learn-more-link>${e(r.title)}</a></li>`).join("")}</ul></div>` : "";
  const see = l.see && LEDGER_SLUGS[l.see] ? `<p class="lp-see"><a href="#/${LEDGER_SLUGS[l.see]}" data-learn-see="${e(l.see)}">${e(SEE_LABELS[l.see])} <span aria-hidden="true">→</span></a></p>` : "";
  const t = l.try && /^(#\/|\/)[^\s"<>]*$/.test(l.try.href || "") && !/^\/\//.test(l.try.href) ? l.try : null;
  const tryIt = t ? `<p class="lp-try"><a class="lp-try-a" href="${e(t.href)}" data-learn-try="${e(t.href)}"><span class="lp-try-k">Try it</span> <span class="lp-try-l">${e(t.label)}</span> <span aria-hidden="true">→</span></a></p>` : "";
  return more + see + tryIt;
}

function guideWhere(ctx, st) {
  if (st && st !== ctx.state) {
    const s = (ctx.states || []).find(x => x.code === st);
    return s ? s.name : st;
  }
  return ctx.county ? `${ctx.placeName(ctx.county)}, ${ctx.stateName}` : ctx.stateName;
}

// Myth vs fact (2026-12-14): things beginners hear in the groups, each with the general fact and a link to the
// Buyer's Guide step that holds the sourced rule for the reader's state.
function mythsHtml(data, ctx) {
  const e = ctx.esc;
  const myths = Array.isArray(data.myths) ? data.myths : [];
  if (!myths.length) return "";
  return `<section class="lp-myths" aria-labelledby="lpMythsH" data-learn-myths><h2 class="lp-h2" id="lpMythsH">Myth vs fact</h2>
    <p class="lp-soon-p">Things beginners often hear, and what is actually true. For the rules in your state, each card links to the Buyer's Guide.</p>
    <ul class="lp-myth-list">${myths.map(m => `<li class="lp-myth" data-learn-myth="${e(m.id)}">
      <p class="lp-myth-tag lp-myth-no">Myth</p><p class="lp-myth-q">${e(m.myth)}</p>
      <p class="lp-myth-tag lp-myth-yes">Fact</p><p class="lp-myth-a">${e(m.fact)}</p>
      <p class="lp-guide-link"><a href="${e(ctx.guideHref(m.ledger, m.guide_step, m.guide_state))}" data-learn-myth-guide="${e(m.guide_step)}">Read the sourced answers in the Buyer's Guide <span aria-hidden="true">→</span></a></p></li>`).join("")}</ul>
    <p class="lp-foot" data-learn-disclaimer>${e(data.disclaimer)}</p></section>`;
}

function soonHtml(data, ctx) {
  const e = ctx.esc;
  return `<section class="lp-soon" aria-labelledby="lpSoonH"><h2 class="lp-h2" id="lpSoonH">More ways to learn (coming soon)</h2>
    <p class="lp-soon-p">We are building these next.</p>
    <ul class="lp-soon-list">${data.coming_soon.map(s => `<li class="lp-soon-card" data-learn-soon="${e(s.id)}"><h3 class="lp-soon-t">${e(s.title)}</h3><p>${e(s.text)}</p><p class="lp-soon-tag">Coming soon</p></li>`).join("")}</ul></section>`;
}

export function render(root, ctx) {
  ensureCss();
  if (DATA && STATES_PROMISE) return STATES_PROMISE.then(() => draw(root, ctx, DATA));
  root.innerHTML = `<div class="lp-page"><p class="lp-loading" role="status">Loading the lessons…</p></div>`;
  return Promise.all([loadLessons(), loadStates()]).then(([d]) => draw(root, ctx, d));
}

function draw(root, ctx, data) {
  const e = ctx.esc;
  stopSpeech();
  if (!data || !Array.isArray(data.courses)) {
    root.innerHTML = `<div class="lp-page"><p class="lp-loading">The lessons could not be loaded right now.</p></div>`;
    return null;
  }
  const done = doneSet();
  root.innerHTML = `<div class="lp-page">
    <header class="lp-hero">
      <div class="lp-char">${AVATAR}</div>
      <div class="lp-hero-text">
        <p class="lp-eyebrow">Learn · free</p>
        <h1 class="lp-title">Learn how tax sales work</h1>
        <p class="lp-greet">${e(data.greeting)}</p>
        <p class="lp-lede">Free short courses: where to start, one for each kind of sale, deeper courses on checking a property, money and what happens after you win, and how to use TAXACQ itself. For the rules in your state and county, each lesson links to the Buyer's Guide, where every answer names its official source.</p>
        <p class="lp-hero-link"><a href="#/guide" data-learn-guide-home>Open the Buyer's Guide <span aria-hidden="true">→</span></a></p>
      </div>
    </header>
    ${statesHtml(data, ctx)}
    <section class="lp-courses" aria-labelledby="lpCoursesH"><h2 class="lp-h2" id="lpCoursesH">Free courses</h2>
      ${groupsHtml(data, ctx, done)}</section>
    ${mythsHtml(data, ctx)}
    ${soonHtml(data, ctx)}
  </div>`;
  wire(root, ctx, data);
  wireStates(root, ctx, data);
  if (ctx.lesson) openLesson(root, ctx.lesson, true);
  return { groups: (data.groups || []).length, courses: data.courses.length, lessons: data.courses.reduce((n, c) => n + c.lessons.length, 0), myths: (data.myths || []).length, done: done.size, state: shownState(ctx) };
}

function openLesson(root, id, focus) {
  const li = root.querySelector(`[data-learn-lesson="${CSS.escape(id)}"]`);
  if (!li) return;
  const btn = li.querySelector("[data-learn-open]"), panel = li.querySelector(".lp-panel");
  btn.setAttribute("aria-expanded", "true"); panel.hidden = false;
  if (focus) { li.scrollIntoView({ block: "start", behavior: "auto" }); const h = panel.querySelector(".lp-lesson-h"); if (h) h.focus({ preventScroll: true }); }
}

function syncProgress(root) {
  const done = doneSet();
  root.querySelectorAll("[data-learn-course]").forEach(c => {
    const ids = [...c.querySelectorAll("[data-learn-lesson]")].map(li => li.dataset.learnLesson);
    const p = c.querySelector("[data-learn-progress]");
    if (p) p.textContent = `${ids.filter(i => done.has(i)).length} of ${ids.length} done`;
  });
}

// ---------------------------------------------------------------- speech
let SPEAKING = null;   // the Listen button that is reading
function stopSpeech() {
  if (speechSupported()) { try { window.speechSynthesis.cancel(); } catch { /* nothing to stop */ } }
  if (SPEAKING) { SPEAKING.textContent = "Listen"; SPEAKING.setAttribute("aria-pressed", "false"); SPEAKING = null; }
}
function speak(btn, box) {
  const lang = readerLang() === "es" ? "es-US" : "en-US";
  const parts = [...box.querySelectorAll(".lp-lesson-h, .lp-p, .lp-steps-h, .lp-steps li")].map(n => n.textContent.replace(/\s+/g, " ").trim()).filter(Boolean);
  const voices = (window.speechSynthesis.getVoices && window.speechSynthesis.getVoices()) || [];
  const voice = voices.find(v => v.lang === lang) || voices.find(v => String(v.lang || "").toLowerCase().startsWith(lang.slice(0, 2)));
  SPEAKING = btn; btn.textContent = "Stop"; btn.setAttribute("aria-pressed", "true");
  // One utterance per paragraph: some browsers cut a long one short.
  parts.forEach((t, i) => {
    const u = new window.SpeechSynthesisUtterance(t);
    u.lang = lang; if (voice) u.voice = voice;
    if (i === parts.length - 1) u.onend = () => { if (SPEAKING === btn) stopSpeech(); };
    u.onerror = () => { if (SPEAKING === btn) stopSpeech(); };
    window.speechSynthesis.speak(u);
  });
}

function wire(root, ctx) {
  root.querySelectorAll("[data-learn-open]").forEach(b => b.addEventListener("click", () => {
    const li = b.closest("[data-learn-lesson]"), panel = li.querySelector(".lp-panel");
    const open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(open)); panel.hidden = !open;
    if (!open && SPEAKING && li.contains(SPEAKING)) stopSpeech();
    if (typeof ctx.onLesson === "function") ctx.onLesson(open ? li.dataset.learnLesson : null);
  }));
  root.querySelectorAll("[data-learn-done]").forEach(b => b.addEventListener("click", () => {
    const li = b.closest("[data-learn-lesson]"), id = li.dataset.learnLesson;
    const set = doneSet();
    const now = !set.has(id);
    if (now) set.add(id); else set.delete(id);
    saveDone(set);
    li.classList.toggle("lp-done", now);
    if (now) li.dataset.done = "1"; else delete li.dataset.done;
    li.querySelector(".lp-done-mark").hidden = !now;
    b.setAttribute("aria-pressed", String(now));
    b.textContent = now ? "Done - mark as not done" : "Mark as done";
    syncProgress(root);
  }));
  root.querySelectorAll("[data-learn-listen]").forEach(b => b.addEventListener("click", () => {
    if (SPEAKING === b) { stopSpeech(); return; }
    stopSpeech();
    speak(b, b.closest(".lp-panel").querySelector("[data-learn-read]"));
  }));
}

// Leaving the page stops the reading and closes the video (app.js calls this from showPage).
export function leave() { stopSpeech(); closePlayer(); }

// ---------------------------------------------------------------- learn by state
const LEDGER_ORDER = ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES"];
const VIDEO_TITLES = {
  AVAILABLE: "How buying from an Available list works",
  AUCTIONS: "How a tax sale auction works",
  LIENS_CERTIFICATES: "How liens and certificates work",
  notOffered: "When a kind of sale is not offered in a state",
};
const WATCH_LABELS = { AVAILABLE: "Watch the Available video", AUCTIONS: "Watch the Auctions video", LIENS_CERTIFICATES: "Watch the Liens & Certificates video" };
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
let VIDEO_OVERRIDES = {};

function ledgerName(data, ledger) {
  const c = (data.courses || []).find(x => x.ledger === ledger);
  return c ? c.title : ledger;
}
function shownState(ctx) {
  const codes = (ctx.states || []).map(s => s.code);
  return codes.includes(ctx.learnState) ? ctx.learnState : (codes.includes(ctx.state) ? ctx.state : (codes[0] || ctx.state));
}
function stateName(ctx, code) {
  const s = (ctx.states || []).find(x => x.code === code);
  return s ? s.name : code;
}
// A video file on this site only (the CSP allows media from 'self'); anything else is "not set".
function sameOrigin(u) {
  const v = String(u || "").trim();
  if (!v) return "";
  try { const x = new URL(v, location.href); return x.origin === location.origin ? x.pathname + x.search : ""; } catch { return ""; }
}
function videoOf(data, key) {
  const v = Object.assign({}, ((data && data.videos) || {})[key] || {}, VIDEO_OVERRIDES[key] || {});
  return { url: sameOrigin(v.url), captions: sameOrigin(v.captions), title: VIDEO_TITLES[key] || "" };
}
// Tests and a later admin preview: set one video without editing learn.json (e.g. setVideo("AVAILABLE", { url: "/media/a.mp4" })).
export function setVideo(key, v) {
  VIDEO_OVERRIDES[key] = Object.assign({}, v || {});
  if (DATA && LAST) drawStateCards(LAST.root, LAST.ctx, DATA);
}
let LAST = null;
function readableDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || ""));
  return m ? `${MONTHS[+m[2] - 1]} ${+m[3]}, ${m[1]}` : "";
}
// A NOT_OFFERED card's local name may carry the reason:
// "None (Texas sells the property, not lien certificates)" -> "Texas sells the property, not lien certificates."
function noReason(local) {
  const m = /\(([^)]+)\)\s*$/.exec(String(local || ""));
  if (!m) return "";
  const t = m[1].trim();
  return t.charAt(0).toUpperCase() + t.slice(1) + (/[.!?]$/.test(t) ? "" : ".");
}

function statesHtml(data, ctx) {
  const e = ctx.esc;
  const st = shownState(ctx);
  const opts = (ctx.states || []).slice().sort((a, b) => a.name.localeCompare(b.name))
    .map(s => `<option value="${e(s.code)}"${s.code === st ? " selected" : ""}>${e(s.name)}</option>`).join("");
  const es = readerLang() === "es" ? `<p class="lp-states-note">State summaries are shown in English, like their official sources.</p>` : "";
  return `<section class="lp-states" aria-labelledby="lpStatesH" data-learn-states>
    <div class="lp-states-head">
      <div><h2 class="lp-h2" id="lpStatesH">Learn by state</h2>
        <p class="lp-states-lede">Pick a state to see the three kinds of sale there. Every fact names its official source.</p>${es}</div>
      <p class="lp-picker"><label for="lpState">State</label>
        <select id="lpState" data-learn-state-pick>${opts}</select></p>
    </div>
    <div class="lp-ledger-grid" data-learn-ledgers></div>
    <p class="lp-foot">${e(data.disclaimer)}</p>
  </section>`;
}

function videoTileHtml(data, ctx, key, ledgerAttr) {
  const e = ctx.esc;
  const v = videoOf(data, key);
  const icon = `<span class="lp-vid-play" aria-hidden="true"><svg viewBox="0 0 24 24" width="22" height="22" focusable="false"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg></span>`;
  if (!v.url) {
    return `<div class="lp-vid lp-vid-soon" id="lpVid-${e(ledgerAttr)}" data-learn-video="${e(key)}" data-video-soon tabindex="-1">
      <span class="lp-vid-poster">${icon}<span class="lp-vid-soon-t">Video coming soon</span></span>
      <span class="lp-vid-cap">${e(v.title)}</span></div>`;
  }
  return `<button type="button" class="lp-vid" id="lpVid-${e(ledgerAttr)}" data-learn-video="${e(key)}" data-video-ready aria-haspopup="dialog">
      <span class="lp-vid-poster">${icon}<span class="lp-vid-soon-t">Watch the video</span></span>
      <span class="lp-vid-cap">${e(v.title)}</span></button>`;
}

function sourcesHtml(x, ctx) {
  const e = ctx.esc;
  const src = (x.sources || []).filter(s => /^https:\/\//.test(s.url || ""));
  if (!src.length) return "";
  return `<ul class="lp-sources">${src.map(s => `<li><span>Source</span>: <a href="${e(s.url)}" target="_blank" rel="noopener noreferrer" data-no-lang data-learn-source>${e(s.title)}</a>${s.observed_on ? ` <span class="lp-src-date">· <span>Checked ${e(readableDate(s.observed_on))}</span></span>` : ""}</li>`).join("")}</ul>`;
}

function factsHtml(x, ctx) {
  const e = ctx.esc;
  const facts = (x.key_facts || []).filter(f => String(f || "").trim());
  if (!facts.length) return "";
  return `<h4 class="lp-facts-h">Key facts</h4><ul class="lp-facts" data-no-lang>${facts.map(f => `<li>${e(f)}</li>`).join("")}</ul>`;
}

// The record's eligibility (data/state_ledgers.csv) -> the card's three looks.
const ELIGIBLE_YES = ["OFFERED", "COUNTY_DEPENDENT"];
let ELIGIBILITY_OVERRIDES = {};
export function cardStatus(eligibility) {
  const v = String(eligibility || "");
  return ELIGIBLE_YES.includes(v) ? "YES" : v === "NOT_OFFERED" ? "NO" : "UNCLEAR";
}
function eligibilityOf(st, ledger, x) {
  const o = ELIGIBILITY_OVERRIDES[st + "|" + ledger];
  return o || (x && x.eligibility) || "NOT_VERIFIED";
}
// Tests only: show one card as if its record said otherwise (no real record is NOT_OFFERED today).
export function setEligibility(st, ledger, eligibility) {
  if (eligibility) ELIGIBILITY_OVERRIDES[st + "|" + ledger] = eligibility; else delete ELIGIBILITY_OVERRIDES[st + "|" + ledger];
  if (DATA && LAST) drawStateCards(LAST.root, LAST.ctx, DATA);
}
function stateUnit(ctx, code) {
  const s = (ctx.states || []).find(x => x.code === code);
  return (s && s.unit ? String(s.unit) : "County").toLowerCase();
}

function ledgerCardHtml(data, ctx, st, ledger) {
  const e = ctx.esc;
  const name = stateName(ctx, st);
  const rec = (((STATES || {}).states || {})[st] || {}).ledgers || {};
  const x = rec[ledger] || { local_name: "", summary: "", key_facts: [], sources: [] };
  const eligibility = eligibilityOf(st, ledger, rec[ledger]);
  const offered = cardStatus(eligibility);
  const title = ledgerName(data, ledger);
  const unit = stateUnit(ctx, st);
  let body;
  if (offered === "YES") {
    const badge = eligibility === "COUNTY_DEPENDENT" ? `Offered ${unit} by ${unit} in ${name}` : `Offered in ${name}`;
    body = `<div class="lp-ledger-top"><p class="lp-badge lp-badge-yes">${e(badge)}</p>
      ${x.local_name ? `<p class="lp-local"><span>Called here</span>: <b data-no-lang>${e(x.local_name)}</b></p>` : ""}</div>
      ${videoTileHtml(data, ctx, ledger, ledger)}
      <p class="lp-sum" data-no-lang>${e(x.summary)}</p>
      ${factsHtml(x, ctx)}`;
  } else if (offered === "NO") {
    const others = LEDGER_ORDER.filter(l => l !== ledger);
    const reason = noReason(x.local_name);
    body = `<div class="lp-ledger-top"><p class="lp-badge lp-badge-no">Not sold in ${e(name)}</p>
      ${reason ? `<p class="lp-reason" data-no-lang data-learn-reason>${e(reason)}</p>` : ""}</div>
      ${videoTileHtml(data, ctx, "notOffered", ledger)}
      <p class="lp-sum" data-no-lang>${e(x.summary)}</p>
      ${factsHtml(x, ctx)}
      <p class="lp-other-h">See how the other kinds of sale work:</p>
      <p class="lp-other">${others.map(l => `<button type="button" class="lp-other-btn" data-learn-goto="${e(l)}">${e(WATCH_LABELS[l])}</button>`).join("")}</p>`;
  } else {
    body = `<div class="lp-ledger-top"><p class="lp-badge lp-badge-unclear">Not verified yet for ${e(name)}</p></div>
      ${videoTileHtml(data, ctx, ledger, ledger)}
      ${x.summary ? `<p class="lp-sum" data-no-lang>${e(x.summary)}</p>` : ""}
      ${factsHtml(x, ctx)}
      <p class="lp-unclear-note">We have not confirmed from an official source that this kind of sale is offered in this state. Check the Buyer's Guide and ask the county before you act.</p>
      <p class="lp-guide-link"><a href="${e(ctx.stateGuideHref ? ctx.stateGuideHref(st, ledger) : "#/guide?ledger=" + ledger)}" data-learn-unclear-guide>Open the Buyer's Guide <span aria-hidden="true">→</span></a></p>`;
  }
  return `<article class="lp-ledger" data-ledger="${e(ledger)}" data-learn-ledger="${e(ledger)}" data-offered="${e(offered)}" data-eligibility="${e(eligibility)}" aria-labelledby="lpLedH-${e(ledger)}">
    <h3 class="lp-ledger-h" id="lpLedH-${e(ledger)}">${e(title)}</h3>
    ${body}
    ${sourcesHtml(x, ctx)}
  </article>`;
}

function drawStateCards(root, ctx, data) {
  const box = root.querySelector("[data-learn-ledgers]");
  if (!box) return;
  const st = shownState(ctx);
  if (!STATES || !STATES.states) {
    box.innerHTML = `<p class="lp-loading">The state summaries could not be loaded right now.</p>`;
    return;
  }
  box.dataset.state = st;
  box.innerHTML = LEDGER_ORDER.map(l => ledgerCardHtml(data, ctx, st, l)).join("");
  box.querySelectorAll("[data-video-ready]").forEach(b => b.addEventListener("click", () => openPlayer(data, b.dataset.learnVideo, b)));
  box.querySelectorAll("[data-learn-goto]").forEach(b => b.addEventListener("click", () => {
    const l = b.dataset.learnGoto;
    if (videoOf(data, l).url) { openPlayer(data, l, b); return; }
    const tile = box.querySelector(`#lpVid-${CSS.escape(l)}`);
    if (!tile) return;
    tile.scrollIntoView({ block: "center", behavior: "auto" });
    tile.focus({ preventScroll: true });
  }));
}

function wireStates(root, ctx, data) {
  LAST = { root, ctx };
  drawStateCards(root, ctx, data);
  const pick = root.querySelector("[data-learn-state-pick]");
  if (pick) pick.addEventListener("change", () => {
    ctx.learnState = pick.value;
    closePlayer();
    drawStateCards(root, ctx, data);
    if (typeof ctx.onState === "function") ctx.onState(pick.value);
  });
}

// ---------------------------------------------------------------- the player (#introPlayer pattern)
let PLAYER = null, OPENER = null;
function ensurePlayer() {
  if (PLAYER && document.body.contains(PLAYER)) return PLAYER;
  PLAYER = document.createElement("dialog");
  PLAYER.className = "intro-player lp-player";
  PLAYER.id = "learnPlayer";
  PLAYER.setAttribute("aria-labelledby", "learnPlayerTitle");
  PLAYER.innerHTML = `<div class="intro-player-head"><h2 id="learnPlayerTitle"></h2><button type="button" class="intro-player-close" id="learnPlayerClose" aria-label="Close video">&times;</button></div>
    <video id="learnVideo" controls playsinline preload="metadata"></video>`;
  document.body.appendChild(PLAYER);
  const video = PLAYER.querySelector("video");
  PLAYER.querySelector("#learnPlayerClose").addEventListener("click", closePlayer);
  PLAYER.addEventListener("click", ev => { if (ev.target === PLAYER) closePlayer(); });   // the backdrop
  PLAYER.addEventListener("close", () => {
    video.pause();
    const back = OPENER; OPENER = null;
    if (back && document.body.contains(back)) back.focus();
  });
  return PLAYER;
}
function openPlayer(data, key, opener) {
  const v = videoOf(data, key);
  if (!v.url) return;
  const player = ensurePlayer();
  if (typeof player.showModal !== "function") { window.open(v.url, "_blank", "noopener"); return; }
  const video = player.querySelector("video");
  player.querySelector("#learnPlayerTitle").textContent = v.title;
  video.querySelectorAll("track").forEach(t => t.remove());
  if (v.captions) {
    const t = document.createElement("track");
    t.kind = "captions"; t.srclang = "en"; t.label = "English"; t.src = v.captions; t.default = true;
    video.appendChild(t);
    // The videos carry no voice for now (2026-12-11): captions always show.
    try { t.track.mode = "showing"; } catch { /* older browsers use default */ }
  }
  if (video.getAttribute("src") !== v.url) video.src = v.url;
  OPENER = opener || null;
  player.dataset.video = key;
  player.showModal();
  player.querySelector("#learnPlayerClose").focus();
  try { const p = video.play(); if (p && p.catch) p.catch(() => { /* the reader presses play */ }); } catch { /* ignore */ }
}
function closePlayer() { if (PLAYER && PLAYER.open) PLAYER.close(); }
