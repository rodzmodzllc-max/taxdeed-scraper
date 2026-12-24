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
// 2026-12-14 (owner, course access): the free Learn page is four light tutorials - one per ledger and "How to use
// TAXACQ" - each with its video (learn.json "courses", "video"). Everything else is a paid class, turned OFF for now:
// learn.json "paid" is only the catalog (title + one line); each card says Locked and offers "Request access" (no
// price, no payment). The classes' lessons are NOT in any public file: they live in the database (learn_content,
// migrations 064 / 065), readable only by an administrator or an account granted that class (learn_grants). app.js
// passes ctx.learnAccess() / ctx.requestLearnAccess(course) / ctx.loadLearnClass(course); an unlocked class draws its
// lessons with the same lessonHtml() (Spanish from the row's body_es, kept out of lang.js with data-no-lang).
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

// 2026-12-16 (migration 068): an unlocked class also has its lesson videos (private bucket, a short-lived signed address
// from ctx.classVideoUrl, captions drawn by the player), a quiz graded on the server (the answer key never reaches this
// file) and, once every quiz of the class is passed, a printable certificate of completion.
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
  // A ledger tutorial is keyed by its ledger; "How to use TAXACQ" has no ledger, only an id.
  const key = c.ledger || c.id;
  const video = c.video ? videoTileHtml(data, ctx, c.video, "course-" + key) : "";
  return `<article class="lp-course" data-learn-course="${e(key)}"${c.ledger ? ` data-ledger="${e(c.ledger)}"` : ""} aria-labelledby="lpCourseH-${e(key)}">
    <header class="lp-course-head"><h4 class="lp-course-h" id="lpCourseH-${e(key)}">${e(c.title)}</h4>
      <p class="lp-course-sum">${e(c.summary)}</p>
      <p class="lp-progress" data-learn-progress>${n} of ${c.lessons.length} done</p></header>
    ${video}
    <ol class="lp-lessons">${lessons}</ol></article>`;
}

// opts.noLang: the text is already in the reader's language (a class lesson's body_es) - lang.js leaves it alone.
function lessonHtml(c, l, i, data, ctx, isDone, opts) {
  const e = ctx.esc;
  const nl = opts && opts.noLang ? " data-no-lang" : "";
  const pid = `lpL-${l.id}`;
  // A lesson may name its own ledger (lessons outside a ledger course) and a state whose guide is the example (TX).
  const href = ctx.guideHref(l.ledger || c.ledger, l.guide_step, l.guide_state);
  const where = guideWhere(ctx, l.guide_state);
  const listen = speechSupported() ? `<button type="button" class="lp-listen" data-learn-listen aria-pressed="false">Listen</button>` : "";
  return `<li class="lp-lesson${isDone ? " lp-done" : ""}" data-learn-lesson="${e(l.id)}"${isDone ? ' data-done="1"' : ""}>
    <button type="button" class="lp-lesson-btn" data-learn-open="${e(l.id)}" aria-expanded="false" aria-controls="${e(pid)}">
      <span class="lp-n" aria-hidden="true">${i + 1}</span><span class="lp-lesson-t"${nl}>${e(l.title)}</span><span class="lp-done-mark"${isDone ? "" : " hidden"}>Done</span></button>
    <div class="lp-panel" id="${e(pid)}" hidden>
      <div class="lp-tools">${opts && opts.video ? classVideoButton(ctx, l.id) : ""}${listen}</div>
      <div class="lp-read" data-learn-read>
        <h5 class="lp-lesson-h" tabindex="-1"${nl}>${e(l.title)}</h5>
        ${l.body.map(p => `<p class="lp-p"${nl}>${e(p)}</p>`).join("")}
        <h6 class="lp-steps-h">What to do</h6>
        <ol class="lp-steps">${l.steps.map(s => `<li${nl}>${e(s)}</li>`).join("")}</ol>
      </div>
      ${worksheetHtml(l, ctx, nl)}${lessonSourcesHtml(l, ctx)}${linksHtml(l, ctx, nl)}
      <p class="lp-guide-link"><a href="${e(href)}" data-learn-guide="${e(l.guide_step)}">Read the sourced answers in the Buyer's Guide <span aria-hidden="true">→</span></a>
        <span class="lp-guide-where"><span>${e(where)}</span> · <span>${e(GUIDE_STEP_TITLES[l.guide_step] || "")}</span></span></p>
      <p class="lp-ask">Rules differ by state and county. Ask the county office, a title company or an attorney before you act.</p>
      <button type="button" class="lp-mark" data-learn-done aria-pressed="${isDone}">${isDone ? "Done - mark as not done" : "Mark as done"}</button>
      <p class="lp-foot" data-learn-disclaimer>${e(data.disclaimer)}</p>
    </div></li>`;
}

// "Read more" (public guide pages), "See ... now" (the List for that ledger) and, last, "Try it" (the real feature).
// A class lesson's printed extras: the lines to fill in, and the official pages the lesson was checked against.
function worksheetHtml(l, ctx, nl) {
  const w = Array.isArray(l.worksheet) ? l.worksheet : [];
  if (!w.length) return "";
  return `<div class="lp-ws" data-learn-worksheet><h6 class="lp-steps-h">Worksheet</h6><ul class="lp-ws-list">${w.map(x => `<li${nl}>${ctx.esc(x)}</li>`).join("")}</ul></div>`;
}
function lessonSourcesHtml(l, ctx) {
  const x = { sources: (Array.isArray(l.sources) ? l.sources : []).map(s => ({ title: s.title, url: s.url, observed_on: s.checked })) };
  const list = sourcesHtml(x, ctx);
  return list ? `<div data-learn-lesson-sources><h6 class="lp-steps-h">Official pages</h6>${list}</div>` : "";
}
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
function linksHtml(l, ctx, nl = "") {
  const e = ctx.esc;
  const read = readLinks(l, ctx);
  const more = read.length ? `<div class="lp-more" data-learn-read-more><h6 class="lp-steps-h">Read more</h6>
        <ul class="lp-more-list">${read.map(r => `<li><a href="${e(r.href)}" data-learn-more-link${nl}>${e(r.title)}</a></li>`).join("")}</ul></div>` : "";
  const see = l.see && LEDGER_SLUGS[l.see] ? `<p class="lp-see"><a href="#/${LEDGER_SLUGS[l.see]}" data-learn-see="${e(l.see)}">${e(SEE_LABELS[l.see])} <span aria-hidden="true">→</span></a></p>` : "";
  const t = l.try && /^(#\/|\/)[^\s"<>]*$/.test(l.try.href || "") && !/^\/\//.test(l.try.href) ? l.try : null;
  const tryIt = t ? `<p class="lp-try"><a class="lp-try-a" href="${e(t.href)}" data-learn-try="${e(t.href)}"><span class="lp-try-k">Try it</span> <span class="lp-try-l"${nl}>${e(t.label)}</span> <span aria-hidden="true">→</span></a></p>` : "";
  return more + see + tryIt;
}

function guideWhere(ctx, st) {
  if (st && st !== ctx.state) {
    const s = (ctx.states || []).find(x => x.code === st);
    return s ? s.name : st;
  }
  return ctx.county ? `${ctx.placeName(ctx.county)}, ${ctx.stateName}` : ctx.stateName;
}

// ---------------------------------------------------------------- paid classes (locked)
// learn.json "paid" is the catalog only. Each card: title, one line, a status (Locked / Requested / Unlocked) and one
// button. The lessons come from ctx.loadLearnClass() only once the account may read them (the server decides: the
// learn_content policy admits an administrator or a grant, nothing else).
const CLASS_TAGS = { locked: "Locked", requested: "Requested", unlocked: "Unlocked" };
let ACCESS = { available: false, admin: false, granted: new Set(), pending: new Set() };
function classState(id) {
  if (ACCESS.admin || ACCESS.granted.has("ALL") || ACCESS.granted.has(id)) return "unlocked";
  return ACCESS.pending.has(id) || ACCESS.pending.has("ALL") ? "requested" : "locked";
}
function classButtonHtml(ctx, id, state) {
  const e = ctx.esc;
  if (state === "unlocked") return `<button type="button" class="lp-class-btn lp-class-open" data-learn-class-open="${e(id)}" aria-expanded="false">Open class</button>`;
  if (state === "requested") return `<button type="button" class="lp-class-btn" data-learn-request="${e(id)}" disabled aria-disabled="true">Requested</button>`;
  return `<button type="button" class="lp-class-btn" data-learn-request="${e(id)}">Request access</button>`;
}
function classCardHtml(ctx, p) {
  const e = ctx.esc;
  const st = classState(p.id);
  return `<li class="lp-class" data-learn-class="${e(p.id)}" data-access="${st}">
    <p class="lp-class-tag" data-learn-class-tag>${e(CLASS_TAGS[st])}</p>
    <h3 class="lp-class-t">${e(p.title)}</h3><p class="lp-class-p">${e(p.text)}</p>
    <p class="lp-class-act">${classButtonHtml(ctx, p.id, st)}</p>
    <p class="lp-class-msg" data-learn-class-msg role="status" aria-live="polite"></p>
    <div class="lp-class-body" data-learn-class-body hidden></div></li>`;
}
function paidHtml(data, ctx) {
  const e = ctx.esc;
  const paid = Array.isArray(data.paid) ? data.paid : [];
  if (!paid.length) return "";
  const all = classState("ALL");
  return `<section class="lp-paid" aria-labelledby="lpPaidH" data-learn-paid><h2 class="lp-h2" id="lpPaidH">Classes</h2>
    <p class="lp-soon-p">Our full classes are locked for now. Ask for access and an administrator will let you in. There is no charge and nothing to pay.</p>
    <p class="lp-paid-all" data-learn-all="${all}">${all === "unlocked" ? `<span class="lp-class-tag">Unlocked</span> <span>Every class is open to you.</span>`
      : `<button type="button" class="lp-class-btn" data-learn-request="ALL"${all === "requested" ? " disabled aria-disabled=\"true\">Requested" : ">Request access to all classes"}</button>`}
      <span class="lp-class-msg" data-learn-class-msg role="status" aria-live="polite"></span></p>
    <ul class="lp-class-list">${paid.map(p => classCardHtml(ctx, p)).join("")}</ul></section>`;
}
function setAccess(a) {
  ACCESS = { available: !!(a && a.available), admin: !!(a && a.admin), granted: new Set((a && a.granted) || []), pending: new Set((a && a.pending) || []) };
}
function redrawClasses(root, ctx, data) {
  const sec = root.querySelector("[data-learn-paid]");
  if (!sec) return;
  const open = new Set([...sec.querySelectorAll("[data-learn-class-open][aria-expanded=\"true\"]")].map(b => b.dataset.learnClassOpen));
  sec.outerHTML = paidHtml(data, ctx);
  wireClasses(root, ctx, data);
  open.forEach(id => { const b = root.querySelector(`[data-learn-class-open="${CSS.escape(id)}"]`); if (b) b.click(); });
}
const REQUEST_ERRORS = {
  missing: "Requests are not open yet. Please try again later.",
  failed: "Your request could not be sent right now. Please try again.",
};
function wireClasses(root, ctx, data) {
  root.querySelectorAll("[data-learn-paid] [data-learn-request]").forEach(b => b.addEventListener("click", async () => {
    if (b.disabled) return;
    const id = b.dataset.learnRequest;
    const msg = (b.closest("[data-learn-class], .lp-paid-all") || root).querySelector("[data-learn-class-msg]");
    b.disabled = true;
    const r = typeof ctx.requestLearnAccess === "function" ? await ctx.requestLearnAccess(id) : { error: "missing" };
    if (!r || r.error) {
      b.disabled = false;
      if (msg) msg.textContent = REQUEST_ERRORS[(r && r.error) || "failed"] || REQUEST_ERRORS.failed;
      return;
    }
    if (r.status === "granted") ACCESS.granted.add(id); else ACCESS.pending.add(id);
    redrawClasses(root, ctx, data);
    const again = root.querySelector(id === "ALL" ? ".lp-paid-all [data-learn-class-msg]" : `[data-learn-class="${CSS.escape(id)}"] [data-learn-class-msg]`);
    if (again) again.textContent = r.status === "granted" ? "This class is open to you." : "Request sent. An administrator will review it.";
  }));
  root.querySelectorAll("[data-learn-class-open]").forEach(b => b.addEventListener("click", () => toggleClass(root, ctx, data, b)));
}
const CLASS_CACHE = {}, CLASS_EXTRA = {};
async function toggleClass(root, ctx, data, b) {
  const card = b.closest("[data-learn-class]"), body = card.querySelector("[data-learn-class-body]");
  const open = b.getAttribute("aria-expanded") !== "true";
  b.setAttribute("aria-expanded", String(open));
  b.textContent = open ? "Close class" : "Open class";
  body.hidden = !open;
  if (!open) { if (SPEAKING && body.contains(SPEAKING)) stopSpeech(); return; }
  if (body.dataset.loaded) return;
  body.innerHTML = `<p class="lp-loading" role="status">Loading the class…</p>`;
  const id = card.dataset.learnClass;
  const [rows, extra] = await Promise.all([
    CLASS_CACHE[id] || (typeof ctx.loadLearnClass === "function" ? ctx.loadLearnClass(id) : null),
    CLASS_EXTRA[id] || (typeof ctx.loadLearnExtras === "function" ? ctx.loadLearnExtras(id) : null)]);
  if (!Array.isArray(rows)) { body.innerHTML = `<p class="lp-loading">This class could not be loaded right now.</p>`; return; }
  CLASS_CACHE[id] = rows;
  CLASS_EXTRA[id] = extra || { videos: [], quizzes: [], passed: [], completed: null, certificate: null };
  body.dataset.loaded = "1";
  body.innerHTML = classBodyHtml(data, ctx, id, rows);
  wire(body, ctx);
  wireClassExtras(body, ctx, id);
}
// One class's lessons from its learn_content rows. Spanish readers get body_es (kept out of lang.js).
function classBodyHtml(data, ctx, id, rows) {
  const e = ctx.esc;
  if (!rows.length) return `<p class="lp-class-empty">This class is still being written. Its lessons will appear here when they are ready.</p>`;
  const es = readerLang() === "es";
  const done = doneSet();
  const merged = rows.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map(r => {
    const useEs = es && r.body_es && typeof r.body_es === "object";
    return { l: Object.assign({}, r.body || {}, useEs ? r.body_es : {}, { id: r.id }), noLang: useEs };
  });
  const myths = merged.filter(x => x.l.kind === "myth");
  const lessons = merged.filter(x => x.l.kind !== "myth" && Array.isArray(x.l.body) && Array.isArray(x.l.steps));
  const pseudo = { id, ledger: null };
  const filmed = new Set(((CLASS_EXTRA[id] || {}).videos || []).map(v => v.lesson_id));
  // State deep dives: a heading for each state (the row's "group"), in row order.
  const groups = [];
  lessons.forEach(x => { const g = x.l.group || ""; if (!groups.length || groups[groups.length - 1].g !== g) groups.push({ g, noLang: x.noLang, items: [] }); groups[groups.length - 1].items.push(x); });
  const listHtml = items => `<ol class="lp-lessons">${items.map((x, i) => lessonHtml(pseudo, x.l, i, data, ctx, done.has(x.l.id), { noLang: x.noLang, video: filmed.has(x.l.id) })).join("")}</ol>`;
  const n = lessons.filter(x => done.has(x.l.id)).length;
  const list = lessons.length ? `<p class="lp-progress" data-learn-progress>${n} of ${lessons.length} done</p>
    ${groups.map(g => (g.g ? `<h4 class="lp-group-h" data-learn-group${g.noLang ? " data-no-lang" : ""}>${e(g.g)}</h4>` : "") + listHtml(g.items)).join("")}` : "";
  const cards = myths.length ? `<ul class="lp-myth-list">${myths.map(({ l: m, noLang }) => `<li class="lp-myth" data-learn-myth="${e(m.id)}">
      <p class="lp-myth-tag lp-myth-no">Myth</p><p class="lp-myth-q"${noLang ? " data-no-lang" : ""}>${e(m.myth)}</p>
      <p class="lp-myth-tag lp-myth-yes">Fact</p><p class="lp-myth-a"${noLang ? " data-no-lang" : ""}>${e(m.fact)}</p>${filmed.has(m.id) ? `
      <p class="lp-tools">${classVideoButton(ctx, m.id)}</p>` : ""}
      <p class="lp-guide-link"><a href="${e(ctx.guideHref(m.ledger, m.guide_step, m.guide_state))}" data-learn-myth-guide="${e(m.guide_step)}">Read the sourced answers in the Buyer's Guide <span aria-hidden="true">→</span></a></p></li>`).join("")}</ul>
    <p class="lp-foot" data-learn-disclaimer>${e(data.disclaimer)}</p>` : "";
  return `<div class="lp-course lp-class-course" data-learn-course="${e(id)}">${list}${cards}
    <div data-learn-extras>${extrasHtml(ctx, id)}</div></div>`;
}

// ---------------------------------------------------------------- class videos, quizzes and the certificate (068)
function classVideoButton(ctx, id) {
  return `<button type="button" class="lp-listen lp-watch" data-learn-class-video="${ctx.esc(id)}">Watch this lesson</button><span class="lp-class-msg" data-learn-video-msg role="status" aria-live="polite"></span>`;
}
const QUIZ_ERRORS = {
  incomplete: "Answer every question first.",
  limit: "That is enough tries for today. Come back tomorrow.",
  locked: "This class is locked.",
  failed: "Your answers could not be checked right now. Please try again.",
};
const CERT_ERRORS = { name: "Type the name to print, 2 to 80 characters.", failed: "The certificate could not be made right now. Please try again." };
const pick = (es, a, b) => (es && b ? b : a);
function extrasHtml(ctx, id) {
  const x = CLASS_EXTRA[id], e = ctx.esc, es = readerLang() === "es";
  if (!x || !x.quizzes || !x.quizzes.length) return "";
  const passed = new Set(x.passed || []);
  const n = x.quizzes.filter(q => passed.has(q.id)).length, nl = es ? " data-no-lang" : "";
  const quizzes = x.quizzes.slice().sort((a, b) => (a.sort || 0) - (b.sort || 0)).map(q => `<li class="lp-quiz" data-learn-quiz="${e(q.id)}"${passed.has(q.id) ? ' data-passed="1"' : ""}>
      <div class="lp-quiz-head"><span class="lp-quiz-t"${q.title_es ? nl : ""}>${e(pick(es, q.title, q.title_es))}</span>
        <span class="lp-quiz-state" data-learn-quiz-state>${passed.has(q.id) ? "Quiz passed" : "Not passed yet"}</span>
        <button type="button" class="lp-class-btn lp-class-open" data-learn-quiz-open="${e(q.id)}" aria-expanded="false">${passed.has(q.id) ? "Take it again" : "Start the quiz"}</button></div>
      <div class="lp-quiz-body" data-learn-quiz-body hidden></div></li>`).join("");
  const cert = x.completed
    ? `<p class="lp-p">You passed every quiz in this class.</p>
      <form class="lp-cert-form" data-learn-cert-form><label><span>Name to print on the certificate</span>
        <input type="text" name="name" maxlength="80" minlength="2" required autocomplete="name" value="${e((x.certificate || {}).name || "")}"></label>
        <button type="submit" class="lp-class-btn">${x.certificate ? "Open my certificate" : "Make my certificate"}</button></form>
      <p class="lp-class-msg" data-learn-cert-msg role="status" aria-live="polite"></p>`
    : `<p class="lp-p">Pass every quiz in this class to make your certificate.</p>`;
  return `<section class="lp-quizzes" aria-label="Quiz"><h4 class="lp-group-h">Check what you learned</h4>
    <p class="lp-progress" data-learn-quiz-progress>${n} of ${x.quizzes.length} quizzes passed</p>
    <ul class="lp-quiz-list">${quizzes}</ul></section>
    <section class="lp-cert" data-learn-cert="${x.completed ? "ready" : "locked"}" aria-label="Certificate"><h4 class="lp-group-h">Certificate of completion</h4>${cert}
      <p class="lp-foot">The certificate says you completed an educational course. It is not a licence.</p></section>`;
}
function quizFormHtml(ctx, quiz) {
  const e = ctx.esc, es = readerLang() === "es", nl = es ? " data-no-lang" : "";
  return `<form data-learn-quiz-form novalidate>${quiz.questions.map((q, i) => {
    const opts = es && Array.isArray(q.options_es) ? q.options_es : q.options;
    return `<fieldset class="lp-q" data-learn-q="${e(q.n)}"><legend><span class="lp-q-n" aria-hidden="true">${i + 1}.</span> <span${nl}>${e(pick(es, q.question, q.question_es))}</span></legend>
      ${opts.map((o, k) => `<label class="lp-opt" data-opt="${k}"><input type="radio" name="q${e(q.n)}" value="${k}"> <span${nl}>${e(o)}</span></label>`).join("")}
      <p class="lp-q-note" data-learn-q-note hidden></p></fieldset>`;
  }).join("")}
    <button type="submit" class="lp-class-btn">Check my answers</button>
    <p class="lp-class-msg lp-quiz-result" data-learn-quiz-msg role="status" aria-live="polite" tabindex="-1"></p></form>`;
}
function lessonTitle(course, id) {
  const r = (CLASS_CACHE[course] || []).find(x => x.id === id);
  if (!r) return "";
  const b = readerLang() === "es" && r.body_es ? Object.assign({}, r.body, r.body_es) : r.body || {};
  return b.title || b.myth || "";
}
function showResult(form, ctx, course, res) {
  const es = readerLang() === "es", nl = es ? " data-no-lang" : "";
  form.querySelectorAll("input").forEach(i => { i.disabled = true; });
  (res.results || []).forEach(r => {
    const fs = form.querySelector(`[data-learn-q="${CSS.escape(String(r.n))}"]`);
    if (!fs) return;
    fs.dataset.right = r.right ? "1" : "0";
    if (res.passed && Number.isInteger(r.correct)) { const o = fs.querySelector(`[data-opt="${r.correct}"]`); if (o) o.classList.add("lp-opt-right"); }
    const note = fs.querySelector("[data-learn-q-note]"), t = lessonTitle(course, r.lesson_id), why = pick(es, r.why, r.why_es);
    note.innerHTML = `<b>${r.right ? "Right" : "Not right"}</b>${why ? ` <span${nl}>${ctx.esc(why)}</span>` : ""}${!r.right && t ? ` <span>Read this lesson again</span>: <span${nl}>${ctx.esc(t)}</span>` : ""}`;
    note.hidden = false;
  });
  const btn = form.querySelector("button[type=submit]");
  btn.type = "button"; btn.dataset.learnQuizRetry = "1"; btn.textContent = res.passed ? "Close the quiz" : "Try again";
  const msg = form.querySelector("[data-learn-quiz-msg]");
  msg.innerHTML = `<b data-learn-score>${res.score} of ${res.total} right</b> <span>${res.passed ? "You passed." : "Not passed yet. Read the lessons marked above and try again."}</span>`;
  msg.focus();
}
function wireClassExtras(body, ctx, course) {
  body.querySelectorAll("[data-learn-class-video]").forEach(b => b.addEventListener("click", () => playClassVideo(b, ctx, course)));
  const box = body.querySelector("[data-learn-extras]");
  if (!box || box.dataset.wired) return;
  box.dataset.wired = "1";
  const redraw = open => {
    box.innerHTML = extrasHtml(ctx, course);
    if (open) { const b = box.querySelector(`[data-learn-quiz-open="${CSS.escape(open)}"]`); if (b) b.focus(); }
  };
  box.addEventListener("click", async ev => {
    const again = ev.target.closest("[data-learn-quiz-retry]");
    if (again) {
      const li = again.closest("[data-learn-quiz]"), id = li.dataset.learnQuiz, passed = li.dataset.justPassed === "1";
      if (passed) { redraw(id); return; }
      const b = li.querySelector("[data-learn-quiz-open]"), slot = li.querySelector("[data-learn-quiz-body]");
      slot.innerHTML = ""; b.setAttribute("aria-expanded", "false"); b.click();
      return;
    }
    const b = ev.target.closest("[data-learn-quiz-open]");
    if (!b) return;
    const li = b.closest("[data-learn-quiz]"), slot = li.querySelector("[data-learn-quiz-body]");
    const open = b.getAttribute("aria-expanded") !== "true";
    b.setAttribute("aria-expanded", String(open)); slot.hidden = !open;
    if (!open || slot.querySelector("form")) return;
    slot.innerHTML = `<p class="lp-loading" role="status">Loading the quiz…</p>`;
    const quiz = typeof ctx.loadLearnQuiz === "function" ? await ctx.loadLearnQuiz(li.dataset.learnQuiz) : null;
    if (!quiz || !Array.isArray(quiz.questions) || !quiz.questions.length) { slot.innerHTML = `<p class="lp-loading">This quiz could not be loaded right now.</p>`; return; }
    slot.innerHTML = quizFormHtml(ctx, quiz);
  });
  box.addEventListener("submit", async ev => {
    ev.preventDefault();
    const form = ev.target, x = CLASS_EXTRA[course];
    if (form.matches("[data-learn-quiz-form]")) {
      const li = form.closest("[data-learn-quiz]"), msg = form.querySelector("[data-learn-quiz-msg]"), btn = form.querySelector("button[type=submit]");
      const answers = {};
      let open = null;
      form.querySelectorAll("[data-learn-q]").forEach(fs => { const i = fs.querySelector("input:checked"); if (i) answers[fs.dataset.learnQ] = Number(i.value); else if (!open) open = fs; });
      if (open) { msg.textContent = QUIZ_ERRORS.incomplete; open.querySelector("input").focus(); return; }
      btn.disabled = true;
      const res = typeof ctx.submitLearnQuiz === "function" ? await ctx.submitLearnQuiz(li.dataset.learnQuiz, answers) : { error: "failed" };
      btn.disabled = false;
      if (!res || res.error) { msg.textContent = QUIZ_ERRORS[(res && res.error) || "failed"] || QUIZ_ERRORS.failed; return; }
      if (res.passed) {
        li.dataset.justPassed = "1";
        if (!x.passed.includes(res.quiz_id)) x.passed.push(res.quiz_id);
        if (res.class_complete && !x.completed) x.completed = true;
        const state = li.querySelector("[data-learn-quiz-state]"), bar = box.querySelector("[data-learn-quiz-progress]");
        li.dataset.passed = "1"; state.textContent = "Quiz passed";
        bar.textContent = `${x.quizzes.filter(q => x.passed.includes(q.id)).length} of ${x.quizzes.length} quizzes passed`;
        if (x.completed && box.querySelector('[data-learn-cert="locked"]')) {
          const t = document.createElement("div"); t.innerHTML = extrasHtml(ctx, course);
          box.querySelector("[data-learn-cert]").replaceWith(t.querySelector("[data-learn-cert]"));
        }
      }
      showResult(form, ctx, course, res);
      return;
    }
    if (form.matches("[data-learn-cert-form]")) {
      const msg = box.querySelector("[data-learn-cert-msg]"), name = form.elements.name.value.trim().replace(/\s+/g, " "), btn = form.querySelector("button");
      if (name.length < 2 || name.length > 80) { msg.textContent = CERT_ERRORS.name; form.elements.name.focus(); return; }
      btn.disabled = true; msg.textContent = "";
      const r = typeof ctx.issueLearnCertificate === "function" ? await ctx.issueLearnCertificate(course, name) : { error: "failed" };
      btn.disabled = false;
      if (!r || r.error) { msg.textContent = CERT_ERRORS[(r && r.error) || "failed"] || CERT_ERRORS.failed; return; }
      x.certificate = r; btn.textContent = "Open my certificate";
      openCertificate(ctx, r, btn);
    }
  });
}

// The certificate: a dialog that prints alone (learn.css @media print). The name is shown exactly as typed.
let CERT = null;
function openCertificate(ctx, c, opener) {
  const e = ctx.esc;
  if (CERT) CERT.remove();
  CERT = document.createElement("dialog");
  CERT.id = "learnCertificate"; CERT.className = "lp-certificate"; CERT.setAttribute("aria-labelledby", "learnCertTitle");
  CERT.innerHTML = `<div class="lp-certificate-sheet"><p class="lp-certificate-brand" data-no-lang>TAXACQ</p>
      <h2 id="learnCertTitle">Certificate of completion</h2>
      <p class="lp-certificate-k">This records that</p><p class="lp-certificate-name" data-learn-cert-name data-no-lang>${e(c.name)}</p>
      <p class="lp-certificate-k">completed the educational class</p><p class="lp-certificate-class" data-learn-cert-class>${e(c.course_title)}</p>
      <p class="lp-certificate-date"><span>Completed</span> <span data-learn-cert-date>${e(readableDate(c.completed_on))}</span></p>
      <p class="lp-certificate-note">Completion of an educational course, not a licence. It gives no right to sell property for others or to give legal, tax or investment advice, and it is not a bidder registration.</p>
      <p class="lp-certificate-no"><span>Certificate number</span> <span data-no-lang>${e(c.id)}</span></p></div>
    <div class="lp-certificate-act"><button type="button" class="lp-class-btn" data-learn-cert-print>Print or save as PDF</button>
      <button type="button" class="lp-class-btn lp-class-open" data-learn-cert-close>Close</button></div>`;
  document.body.appendChild(CERT);
  CERT.querySelector("[data-learn-cert-print]").addEventListener("click", () => window.print());
  CERT.querySelector("[data-learn-cert-close]").addEventListener("click", closeCertificate);
  CERT.addEventListener("close", () => { if (opener && document.body.contains(opener)) opener.focus(); });
  if (typeof CERT.showModal === "function") CERT.showModal(); else CERT.setAttribute("open", "");
}
function closeCertificate() { if (CERT && CERT.open) { if (typeof CERT.close === "function") CERT.close(); else CERT.removeAttribute("open"); } }

// A class video: the reader's language first, English when there is no Spanish one. The address is asked for at the
// click and works for a limited time; captions are fetched with it and drawn from memory.
let CAPTIONS_URL = null;
async function playClassVideo(b, ctx, course) {
  const id = b.dataset.learnClassVideo, all = ((CLASS_EXTRA[course] || {}).videos || []).filter(v => v.lesson_id === id);
  const v = all.find(x => x.lang === readerLang()) || all.find(x => x.lang === "en") || all[0];
  const msg = b.parentElement.querySelector("[data-learn-video-msg]");
  if (!v || b.disabled) return;
  b.disabled = true; if (msg) msg.textContent = "Opening the video…";
  // Inside the tap itself: an iPhone lets a video start by itself only when play() was asked for during the tap,
  // and the private address below arrives a moment after it.
  try { const pv = ensurePlayer().querySelector("video"); pv.removeAttribute("src"); pv.load(); const p = pv.play(); if (p && p.catch) p.catch(() => {}); } catch { /* the reader presses play */ }
  const r = typeof ctx.classVideoUrl === "function" ? await ctx.classVideoUrl(v) : null;
  b.disabled = false;
  if (!r || !r.url) { if (msg) msg.textContent = "The video could not be opened right now. Please try again."; return; }
  if (msg) msg.textContent = "";
  if (CAPTIONS_URL) URL.revokeObjectURL(CAPTIONS_URL);
  CAPTIONS_URL = r.captions ? URL.createObjectURL(new Blob([r.captions], { type: "text/vtt" })) : null;
  stopSpeech();
  showVideo({ url: r.url, captions: CAPTIONS_URL, title: lessonTitle(course, id), lang: v.lang, noLang: readerLang() === "es" }, id, b);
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
        <p class="lp-lede">Four free tutorials: one for each kind of sale, and one on using TAXACQ. For the rules in your state and county, each lesson links to the Buyer's Guide, where every answer names its official source.</p>
        <p class="lp-hero-link"><a href="#/guide" data-learn-guide-home>Open the Buyer's Guide <span aria-hidden="true">→</span></a></p>
      </div>
    </header>
    ${statesHtml(data, ctx)}
    <section class="lp-courses" aria-labelledby="lpCoursesH"><h2 class="lp-h2" id="lpCoursesH">Free tutorials</h2>
      <div class="lp-course-grid">${data.courses.map(c => courseHtml(c, data, ctx, done)).join("")}</div></section>
    ${paidHtml(data, ctx)}
  </div>`;
  wire(root, ctx, data);
  wireStates(root, ctx, data);
  wireClasses(root, ctx, data);
  root.querySelectorAll(".lp-courses [data-video-ready]").forEach(b => b.addEventListener("click", () => openPlayer(data, b.dataset.learnVideo, b)));
  if (ctx.lesson) openLesson(root, ctx.lesson, true);
  // Who may read which class: asked once per draw; the cards update when the answer arrives.
  if (typeof ctx.learnAccess === "function") {
    Promise.resolve(ctx.learnAccess()).then(a => { setAccess(a); redrawClasses(root, ctx, data); if (typeof ctx.onAccess === "function") ctx.onAccess(a); }).catch(() => {});
  }
  return { courses: data.courses.length, lessons: data.courses.reduce((n, c) => n + c.lessons.length, 0), classes: (data.paid || []).length, done: done.size, state: shownState(ctx) };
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
    if (open && typeof ctx.track === "function") ctx.track("lesson_started", li.dataset.learnLesson);
  }));
  root.querySelectorAll("[data-learn-done]").forEach(b => b.addEventListener("click", () => {
    const li = b.closest("[data-learn-lesson]"), id = li.dataset.learnLesson;
    const set = doneSet();
    const now = !set.has(id);
    if (now) set.add(id); else set.delete(id);
    saveDone(set);
    if (now && typeof ctx.track === "function") ctx.track("lesson_finished", id);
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
export function leave() { stopSpeech(); closePlayer(); closeCertificate(); }

// ---------------------------------------------------------------- learn by state
const LEDGER_ORDER = ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES"];
const VIDEO_TITLES = {
  intro: "A quick tour of TAXACQ",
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
  const set = ((data && data.videos) || {})[key] || {};
  // The site in Spanish plays the Spanish version (learn.json "es"); without one, the English.
  const es = readerLang() === "es" && set.es && sameOrigin(set.es.url) ? set.es : null;
  const v = Object.assign({ lang: es ? "es" : "en" }, set, es || {}, VIDEO_OVERRIDES[key] || {});
  return { url: sameOrigin(v.url), captions: sameOrigin(v.captions), title: VIDEO_TITLES[key] || "", lang: v.lang };
}
// Tests and a later admin preview: set one video without editing learn.json (e.g. setVideo("AVAILABLE", { url: "/media/a.mp4" })).
export function setVideo(key, v) {
  VIDEO_OVERRIDES[key] = Object.assign({}, v || {});
  if (DATA && LAST) {
    drawStateCards(LAST.root, LAST.ctx, DATA);
    // The free tutorials' own tiles follow the same setting.
    LAST.root.querySelectorAll(`.lp-courses [data-learn-video="${key}"]`).forEach(t => {
      const box = document.createElement("div");
      box.innerHTML = videoTileHtml(DATA, LAST.ctx, key, t.id.replace(/^lpVid-/, ""));
      const tile = box.firstElementChild;
      t.replaceWith(tile);
      if (tile.hasAttribute("data-video-ready")) tile.addEventListener("click", () => openPlayer(DATA, key, tile));
    });
  }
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

// An unconfirmed kind of sale that an official page still describes (its local
// name or its facts, with the page linked) is never told "we have not confirmed
// this is offered" right under that page's own words (2026-12-15).
function describedOfficially(x) {
  return !!(x && x.local_name && (x.sources || []).some(s => /^https:\/\//.test(s.url || "")));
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
    const described = describedOfficially(x);
    body = `<div class="lp-ledger-top"><p class="lp-badge lp-badge-unclear">${e(described ? `Not every rule confirmed yet for ${name}` : `Not verified yet for ${name}`)}</p>
      ${described ? `<p class="lp-local"><span>Called here</span>: <b data-no-lang>${e(x.local_name)}</b></p>` : ""}</div>
      ${videoTileHtml(data, ctx, ledger, ledger)}
      ${x.summary ? `<p class="lp-sum" data-no-lang>${e(x.summary)}</p>` : ""}
      ${factsHtml(x, ctx)}
      <p class="lp-unclear-note">${described
        ? "The official page below describes this sale. We have not confirmed every rule, or that every county holds it. Check the Buyer's Guide and ask the county before you act."
        : "We have not confirmed from an official source that this kind of sale is offered in this state. Check the Buyer's Guide and ask the county before you act."}</p>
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
  if (v.url) showVideo(v, key, opener);
}
// v = { url, captions, title, lang, noLang }: a free tutorial's own file, or a class video's signed address.
function showVideo(v, key, opener) {
  const player = ensurePlayer();
  if (typeof player.showModal !== "function") { window.open(v.url, "_blank", "noopener"); return; }
  const video = player.querySelector("video");
  const title = player.querySelector("#learnPlayerTitle");
  title.toggleAttribute("data-no-lang", !!v.noLang);
  title.textContent = v.title;
  video.querySelectorAll("track").forEach(t => t.remove());
  if (v.captions) {
    const t = document.createElement("track");
    t.kind = "captions"; t.srclang = v.lang; t.label = v.lang === "es" ? "Español" : "English"; t.src = v.captions; t.default = true;
    video.appendChild(t);
    // Captions always show, with or without a voice (the three ledger videos have one since 2026-12-15).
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
