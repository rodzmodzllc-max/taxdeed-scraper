// Learn (2026-12-09, owner: "teach people how it's done"): three free courses,
// one per ledger, each five short lessons that follow the Buyer's Guide journey
// (Find > Check > Buy > After > Risks). Lessons are general and educational;
// every state or county fact lives in the Buyer's Guide, and each lesson links
// to its journey step there for the reader's state, ledger and county. The
// paid items to come are shown as "Coming soon" cards: no price, no form, no
// button.
//
// Data: public/learn.json (hand-written; pinned by tests/python/test_learn.py).
// Spanish: lang.js translates the page as it draws (every string is in
// lang-es.js), so "Listen" reads the text on screen in the reader's language.
// Progress: localStorage only (LEARN_KEY). Speech: window.speechSynthesis
// only - no network, no key; the button is not drawn where it is missing.
//
// Loaded on demand by app.js (showPage("learn") -> import("./learn.js")).

const LEARN_KEY = "tdw_learn_done_v1";
const GUIDE_STEP_TITLES = { find: "Find the sale or list", check: "Check before you commit", buy: "How to buy", after: "After you buy", risks: "Risks to weigh" };

let DATA_PROMISE = null, DATA = null;
export function loadLessons() {
  if (!DATA_PROMISE) DATA_PROMISE = fetch("learn.json", { cache: "no-cache" }).then(r => (r.ok ? r.json() : null)).catch(() => null).then(d => (DATA = d));
  return DATA_PROMISE;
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
  return `<article class="lp-course" data-learn-course="${e(c.ledger)}" data-ledger="${e(c.ledger)}" aria-labelledby="lpCourseH-${e(c.ledger)}">
    <header class="lp-course-head"><h3 class="lp-course-h" id="lpCourseH-${e(c.ledger)}">${e(c.title)}</h3>
      <p class="lp-course-sum">${e(c.summary)}</p>
      <p class="lp-progress" data-learn-progress>${n} of ${c.lessons.length} done</p></header>
    <ol class="lp-lessons">${lessons}</ol></article>`;
}

function lessonHtml(c, l, i, data, ctx, isDone) {
  const e = ctx.esc;
  const pid = `lpL-${l.id}`;
  const href = ctx.guideHref(c.ledger, l.guide_step);
  const where = ctx.county ? `${ctx.placeName(ctx.county)}, ${ctx.stateName}` : ctx.stateName;
  const listen = speechSupported() ? `<button type="button" class="lp-listen" data-learn-listen aria-pressed="false">Listen</button>` : "";
  return `<li class="lp-lesson${isDone ? " lp-done" : ""}" data-learn-lesson="${e(l.id)}"${isDone ? ' data-done="1"' : ""}>
    <button type="button" class="lp-lesson-btn" data-learn-open="${e(l.id)}" aria-expanded="false" aria-controls="${e(pid)}">
      <span class="lp-n" aria-hidden="true">${i + 1}</span><span class="lp-lesson-t">${e(l.title)}</span><span class="lp-done-mark"${isDone ? "" : " hidden"}>Done</span></button>
    <div class="lp-panel" id="${e(pid)}" hidden>
      <div class="lp-tools">${listen}</div>
      <div class="lp-read" data-learn-read>
        <h4 class="lp-lesson-h" tabindex="-1">${e(l.title)}</h4>
        ${l.body.map(p => `<p class="lp-p">${e(p)}</p>`).join("")}
        <h5 class="lp-steps-h">What to do</h5>
        <ol class="lp-steps">${l.steps.map(s => `<li>${e(s)}</li>`).join("")}</ol>
      </div>
      <p class="lp-guide-link"><a href="${e(href)}" data-learn-guide="${e(l.guide_step)}">Read the sourced answers in the Buyer's Guide <span aria-hidden="true">→</span></a>
        <span class="lp-guide-where"><span>${e(where)}</span> · <span>${e(GUIDE_STEP_TITLES[l.guide_step] || "")}</span></span></p>
      <p class="lp-ask">Rules differ by state and county. Ask the county office, a title company or an attorney before you act.</p>
      <button type="button" class="lp-mark" data-learn-done aria-pressed="${isDone}">${isDone ? "Done - mark as not done" : "Mark as done"}</button>
      <p class="lp-foot" data-learn-disclaimer>${e(data.disclaimer)}</p>
    </div></li>`;
}

function soonHtml(data, ctx) {
  const e = ctx.esc;
  return `<section class="lp-soon" aria-labelledby="lpSoonH"><h2 class="lp-h2" id="lpSoonH">More ways to learn (coming soon)</h2>
    <p class="lp-soon-p">We are building these next.</p>
    <ul class="lp-soon-list">${data.coming_soon.map(s => `<li class="lp-soon-card" data-learn-soon="${e(s.id)}"><h3 class="lp-soon-t">${e(s.title)}</h3><p>${e(s.text)}</p><p class="lp-soon-tag">Coming soon</p></li>`).join("")}</ul></section>`;
}

export function render(root, ctx) {
  ensureCss();
  if (DATA) return Promise.resolve(draw(root, ctx, DATA));
  root.innerHTML = `<div class="lp-page"><p class="lp-loading" role="status">Loading the lessons…</p></div>`;
  return loadLessons().then(d => draw(root, ctx, d));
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
        <p class="lp-lede">Three short courses, one for each kind of sale. For the rules in your state and county, each lesson links to the Buyer's Guide, where every answer names its official source.</p>
        <p class="lp-hero-link"><a href="#/guide" data-learn-guide-home>Open the Buyer's Guide <span aria-hidden="true">→</span></a></p>
      </div>
    </header>
    <section class="lp-courses" aria-labelledby="lpCoursesH"><h2 class="lp-h2" id="lpCoursesH">Free courses</h2>
      <div class="lp-course-grid">${data.courses.map(c => courseHtml(c, data, ctx, done)).join("")}</div></section>
    ${soonHtml(data, ctx)}
    <p class="lp-foot lp-page-foot">${e(data.disclaimer)}</p>
  </div>`;
  wire(root, ctx, data);
  if (ctx.lesson) openLesson(root, ctx.lesson, true);
  return { courses: data.courses.length, lessons: data.courses.reduce((n, c) => n + c.lessons.length, 0), done: done.size };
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

// Leaving the page stops the reading (app.js calls this from showPage).
export function leave() { stopSpeech(); }
