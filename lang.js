// The site in Spanish (owner, 2026-12-08: "make the option to translate our page").
// A classic script in the head of every translated page. English is the default and
// nothing below runs for it except the switch. With Spanish chosen it loads
// lang-es.js (our own text, no outside translator: nothing a visitor reads or types
// leaves the browser) and swaps each piece of text as the page draws it.
// Text with no Spanish version stays in English: official wording, laws, names,
// addresses and what members write. The choice is kept in this browser; ?lang=es and
// ?lang=en in a link set it.
(function () {
  "use strict";
  var KEY = "tdw_lang", lang = "en";
  var asked = (/[?&]lang=(es|en)(?:&|$)/.exec(location.search) || [])[1];
  try {
    if (asked) localStorage.setItem(KEY, asked);
    lang = localStorage.getItem(KEY) === "es" ? "es" : "en";
  } catch (e) { lang = asked || "en"; }

  var MONTHS = { Jan: "ene", Feb: "feb", Mar: "mar", Apr: "abr", May: "may", Jun: "jun", Jul: "jul", Aug: "ago", Sep: "sep", Oct: "oct", Nov: "nov", Dec: "dic" };
  var DATE = /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2})(?:, (\d{4}))?\b/g;
  var NUMBER = /\d[\d,]*(?:\.\d+)?/g;
  var EDGE = /^([\s·•♡♥⚐⚑⚠✓✕★☆←+▾-]*)([\s\S]*?)([\s·•→↓↗↑›▾]*)$/;
  var strings = null, lower = null, patterns = [], cache = new Map();
  var source = new WeakMap();   // text node -> { en, es }
  var whole = new WeakMap();    // sentence with underlined words -> its English
  var terms = null, termKeys = [];

  // The lookup key: dates become @, numbers #, a printed # becomes №.
  function keyOf(s, held) {
    return s.replace(/#/g, "№").replace(DATE, function (m, mon, d, y) { held.dates.push(d + " " + MONTHS[mon] + (y ? " " + y : "")); return "@"; })
      .replace(NUMBER, function (m) { held.numbers.push(m); return "#"; });
  }
  function fill(s, held) {
    var d = 0, n = 0;
    return s.replace(/[@#]/g, function (c) { return c === "@" ? (held.dates[d++] || "") : (held.numbers[n] === undefined ? "" : held.numbers[n++]); }).replace(/№/g, "#");
  }
  function spanishDates(s) { return s.replace(DATE, function (m, mon, d, y) { return d + " " + MONTHS[mon] + (y ? " " + y : ""); }); }
  // A place name is a name: the part of a pattern that stands right before
  // "County" or "Parish" is copied, never looked up ("Clay" is not clay).
  function placeGroups(src) {
    var out = {}, open = [], n = 0;
    for (var i = 0; i < src.length; i++) {
      var c = src[i];
      if (c === "\\") { i++; continue; }
      if (c === "[") { while (src[++i] !== "]") if (src[i] === "\\") i++; continue; }
      if (c === "(") open.push(src[i + 1] === "?" ? 0 : ++n);
      else if (c === ")") { var g = open.pop(); if (g && /^ (?:\((?:\?:)?)?(?:County|Parish)\b/.test(src.slice(i + 1))) out[g] = true; }
    }
    return out;
  }
  function exact(s) {
    var held = { dates: [], numbers: [] }, key = keyOf(s, held), hit = strings.get(s);   // "1 new": one has its own wording
    if (hit !== undefined) return hit;
    hit = strings.get(key);
    if (hit === undefined) {
      hit = lower.get(key.toLowerCase());
      if (hit !== undefined && key === key.toUpperCase() && /[A-Z]{3}/.test(key)) hit = hit.toUpperCase();
    }
    return hit === undefined ? null : fill(hit, held);
  }
  function piece(s) {
    var hit = exact(s);
    if (hit !== null) return hit;
    var m = EDGE.exec(s);
    if (m && m[2] && m[2] !== s) {
      hit = exact(m[2]);
      if (hit !== null) return m[1] + hit + m[3];
    }
    for (var i = 0; i < patterns.length; i++) {
      var p = patterns[i].re.exec(s);
      if (p) return s.replace(patterns[i].re, function () { var a = arguments; return patterns[i].to.replace(/\$(\d)/g, function (_, n) { var v = a[n] || ""; return patterns[i].place[n] ? v : exact(v) || spanishDates(v); }); });
    }
    if (DATE.test(s) && s.replace(DATE, "").replace(/[\s,–-]/g, "") === "") { DATE.lastIndex = 0; var h = { dates: [], numbers: [] }; return fill(keyOf(s, h), h); }
    DATE.lastIndex = 0;
    // "case 12 ·", "⚑ 3 slips": the same words with a symbol around them.
    if (m && m[2] && m[2] !== s) { hit = piece(m[2]); if (hit !== null) return m[1] + hit + m[3]; }
    return null;
  }
  function translate(raw) {
    if (!strings || !raw || !/[A-Za-z]/.test(raw)) return raw;
    if (cache.has(raw)) return cache.get(raw);
    var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(raw), core = m[2].replace(/\s+/g, " "), out = piece(core);
    if (out === null && core.indexOf(" ·") >= 0) {
      var any = false, parts = core.split(" · ").map(function (x) { var t = piece(x); if (t !== null) any = true; return t === null ? x : t; });
      if (any) out = parts.join(" · ");
    }
    out = out === null ? raw : m[1] + out + m[3];
    if (cache.size > 20000) cache.clear();
    cache.set(raw, out);
    return out;
  }

  // What members wrote (notes, names of saved searches and research lists) is left alone.
  var SKIP = "script,style,svg,textarea,[contenteditable],[data-no-lang],[translate=no],.note-item,.ss-name,.research-tab:not(:first-child),.research-list-pick";
  var ATTRS = ["placeholder", "aria-label", "title", "alt"];
  function textNode(n) {
    var seen = source.get(n);
    if (seen && seen.es === n.nodeValue) return;          // our own write
    var en = n.nodeValue, parent = n.parentElement;
    if (!parent || !/[A-Za-z]/.test(en) || parent.closest(SKIP) || parent.closest("[data-lang-whole]")) return;
    var es = translate(en);
    if (es === en) { source.delete(n); return; }
    // An <option> without a value uses its text as the value: keep the English one.
    if (parent.tagName === "OPTION" && !parent.hasAttribute("value")) parent.setAttribute("value", parent.textContent.trim());
    source.set(n, { en: en, es: es });
    n.nodeValue = es;
  }
  function attributes(el) {
    for (var i = 0; i < ATTRS.length; i++) {
      var v = el.getAttribute(ATTRS[i]);
      if (!v || el.closest("[data-no-lang]")) continue;
      var es = translate(v);
      if (es !== v) el.setAttribute(ATTRS[i], es);
    }
  }
  // A sentence whose hard words are underlined (app.js .g-term) is several text
  // nodes: translate it whole, then underline the same words in the Spanish.
  // Built from text nodes only, so nothing in a sentence is ever read as HTML.
  function sentence(el) {
    if (whole.has(el) || el.closest(SKIP)) return;
    for (var i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (c.nodeType !== 3 && !(c.nodeType === 1 && c.classList.contains("g-term"))) return;
    }
    var en = el.textContent, es = translate(en);
    if (es === en) return;
    whole.set(el, en);
    var out = document.createDocumentFragment(), at = 0;
    if (terms) es.replace(terms, function (m) {
      var n = 1, pos = arguments[arguments.length - 2];
      while (arguments[n] === undefined) n++;
      out.append(es.slice(at, pos));
      var t = document.createElement("span");
      t.className = "g-term"; t.setAttribute("data-term", termKeys[n - 1]); t.textContent = m;
      out.append(t); at = pos + m.length;
      return m;
    });
    out.append(es.slice(at));
    el.replaceChildren(out);
    el.setAttribute("data-lang-whole", "");
  }
  function walk(root) {
    if (root.nodeType === 3) { textNode(root); return; }
    if (root.nodeType !== 1 || (root.closest && root.closest("script,style"))) return;
    root.querySelectorAll(".g-term[data-term]").forEach(function (t) { if (t.parentElement && root.contains(t.parentElement)) sentence(t.parentElement); });
    attributes(root);
    var w = document.createTreeWalker(root, 5), n;         // elements and text
    while ((n = w.nextNode())) { if (n.nodeType === 3) textNode(n); else attributes(n); }
  }
  function start() {
    strings = new Map(Object.entries(window.TDW_ES.strings));
    lower = new Map(); strings.forEach(function (v, k) { lower.set(k.toLowerCase(), v); });
    patterns = window.TDW_ES.patterns.map(function (p) { return { re: new RegExp("^" + p[0] + "$"), to: p[1], place: placeGroups(p[0]) }; });
    if (window.TDW_ES.terms) {
      termKeys = window.TDW_ES.terms.map(function (t) { return t[0]; });
      terms = new RegExp(window.TDW_ES.terms.map(function (t) { return "(" + t[1] + ")"; }).join("|"), "gi");
    }
    document.title = translate(document.title);
    new MutationObserver(function (list) {
      list.forEach(function (m) {
        if (m.type === "characterData") textNode(m.target);
        else if (m.type === "attributes") attributes(m.target);
        else m.addedNodes.forEach(walk);
      });
    }).observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["placeholder", "aria-label", "title", "alt"] });
    if (document.body) walk(document.body);
    ["confirm", "alert", "prompt"].forEach(function (f) {
      var native = window[f];
      window[f] = function (msg, v) { return native.call(window, translate(String(msg === undefined ? "" : msg)), v); };
    });
  }

  // What the page wrote, before translation: code that compares its own labels asks this.
  function original(node) {
    if (node.nodeType === 3) { var s = source.get(node); return s && s.es === node.nodeValue ? s.en : node.nodeValue; }
    if (whole.has(node)) return whole.get(node);
    return Array.prototype.map.call(node.childNodes, function (c) { return c.nodeType === 3 || c.nodeType === 1 ? original(c) : ""; }).join("");
  }
  function set(next) {
    try { localStorage.setItem(KEY, next); } catch (e) { /* private mode: the link parameter carries it */ }
    var u = new URL(location.href);
    if (u.searchParams.has("lang")) u.searchParams.set("lang", next);
    var stored = null;
    try { stored = localStorage.getItem(KEY); } catch (e) { /* as above */ }
    if (stored !== next) u.searchParams.set("lang", next);
    if (u.href !== location.href) history.replaceState(history.state, "", u.href);
    location.reload();
  }
  window.tdwLang = { current: lang, original: original, set: set, translate: translate };

  // The switch: any element with data-lang-switch. It names the other language, in it.
  function switches() {
    document.querySelectorAll("[data-lang-switch]").forEach(function (b) {
      b.setAttribute("data-no-lang", "");
      b.lang = lang === "es" ? "en" : "es";
      b.textContent = lang === "es" ? "English" : "Español";
      b.hidden = false;
    });
  }
  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-lang-switch]");
    if (b) { e.preventDefault(); set(lang === "es" ? "en" : "es"); }
  });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", switches); else switches();

  if (lang === "es") {
    document.documentElement.lang = "es";
    var s = document.createElement("script");
    s.src = (document.currentScript && document.currentScript.src || "/lang.js").replace(/lang\.js/, "lang-es.js");
    s.async = false;
    s.onload = start;
    document.head.appendChild(s);
  }
})();
