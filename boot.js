// Startup watchdog (2026-10-03). A classic script, loaded before the module
// scripts, so it runs even when app.js cannot.
//
// The page ships with #authGate, #pendingGate and #app all hidden, and app.js
// reveals one of them. If app.js fails to load or throws before it gets
// there, the visitor sees an empty dark page with no explanation (the
// production report that prompted this). This shows what went wrong instead,
// with a reload and a cache reset, once the startup has clearly stalled.
// Where a visitor came from (2026-11-30). A link like taxacq.com/?ref=fb-flland
// (one per Facebook group or ad) is kept in this browser the first time it is
// seen, and app.js adds it to the account's session_start event, so the admin
// Users & usage view can count sign-ups and use per source. First touch only;
// a short code of letters, digits, - and _; nothing else is stored.
// 2026-12-07: a link tagged utm_source / utm_campaign and no ref is kept as
// "source-campaign" (facebook-dec26_dyk1). The guide and listings pages load
// this file too, so a link to one of them is no longer lost.
(function () {
  try {
    var code = function (k) {
      var m = new RegExp("[?&]" + k + "=([A-Za-z0-9_-]{1,40})(?:&|$)").exec(location.search);
      return m ? m[1].toLowerCase() : "";
    };
    var ref = code("ref") || [code("utm_source"), code("utm_campaign")].filter(Boolean).join("-").slice(0, 40);
    if (!ref) return;
    // 2026-12-23: count the visit itself, signed in or not (migrations 069 and
    // 070: the record_ref_visit function, called with the public key). Only the
    // ref, the page path and the time are stored; once per ref and page in this tab.
    try {
      var page = location.pathname || "/";
      var seen = "tdw_ref_sent:" + ref + ":" + page;
      // Only the live site counts: test servers and previews never write here.
      var live = /^(www\.)?taxacq\.com$|^rodz-taxdeeds\.pages\.dev$/.test(location.hostname);
      if (live && !sessionStorage.getItem(seen) && window.fetch) {
        var cfg = window.TDW_CONFIG || {};
        var base = cfg.supabaseUrl || "https://cqnnnvpbocafuvpzfbzu.supabase.co";
        // The publishable key is public by design (row-level security decides
        // everything); the guide and listings pages do not load config.js.
        var key = cfg.supabasePublishableKey || "sb_publishable_rk5440vza8jwE04v0Rn08w_vltFMEyQ";
        sessionStorage.setItem(seen, "1");
        fetch(base + "/rest/v1/rpc/record_ref_visit", {
          method: "POST", keepalive: true, credentials: "omit",
          headers: { "apikey": key, "Content-Type": "application/json" },
          body: JSON.stringify({ p_ref: ref, p_page: page })
        }).catch(function () { /* network */ });
      }
    } catch (e) { /* storage or beacon unavailable */ }
    // First touch wins: a later ?ref= never replaces it. 2026-12-30: the landing
    // path is kept too, so the account can show where the visitor first landed.
    if (localStorage.getItem("tdw_ref_v1")) return;
    localStorage.setItem("tdw_ref_v1", JSON.stringify({ ref: ref, at: new Date().toISOString(), page: (location.pathname || "/").slice(0, 120) }));
  } catch (e) { /* private mode */ }
})();

(function () {
  var errors = (window.__tdwBootErrors = window.__tdwBootErrors || []);
  function add(msg) { if (msg && errors.length < 20) errors.push(String(msg)); }
  window.addEventListener("error", function (e) {
    var t = e && e.target;
    if (t && t !== window && (t.src || t.href)) add("Could not load " + (t.src || t.href));
    else if (e && e.message) add(e.message + (e.filename ? " (" + e.filename.split("/").pop() + ":" + e.lineno + ")" : ""));
  }, true);
  window.addEventListener("unhandledrejection", function (e) {
    var r = e && e.reason;
    add(r && r.message ? r.message : r);
  });

  var IDS = ["authGate", "pendingGate", "app"];
  function started() {
    // No gate on this page (another page loaded this script): nothing to watch.
    var found = false;
    for (var i = 0; i < IDS.length; i++) {
      var el = document.getElementById(IDS[i]);
      // A sign-in card shown early (below) is not app.js having started.
      if (el) { found = true; if (!el.hidden && !el.hasAttribute("data-early")) return true; }
    }
    return !found;
  }

  function resetAndReload() {
    var jobs = [];
    try {
      if (navigator.serviceWorker && navigator.serviceWorker.getRegistrations) {
        jobs.push(navigator.serviceWorker.getRegistrations().then(function (rs) {
          return Promise.all(rs.map(function (r) { return r.unregister(); }));
        }));
      }
      if (window.caches && caches.keys) {
        jobs.push(caches.keys().then(function (ks) { return Promise.all(ks.map(function (k) { return caches.delete(k); })); }));
      }
    } catch (e) { /* reload regardless */ }
    Promise.all(jobs).then(reload, reload);
  }
  function reload() { location.reload(); }

  function showPanel() {
    if (document.getElementById("bootFailure")) return;
    var box = document.createElement("div");
    box.id = "bootFailure";
    box.setAttribute("role", "alert");
    // Brand (2026-11-09): ivory card, mist border, forest top edge and button,
    // the TA mark. Inline styles only - a failed boot may have no stylesheet.
    box.style.cssText = "max-width:34rem;width:calc(100% - 32px);box-sizing:border-box;margin:12vh auto 0;padding:1.5rem 1.5rem 1.2rem;border-radius:4px;" +
      "background:#F8F8F5;color:#202925;border:1px solid #D8DED6;border-top:4px solid #1F3A2E;" +
      "font:15px/1.5 Inter,system-ui,-apple-system,Segoe UI,Roboto,sans-serif;box-shadow:0 18px 40px -26px rgba(20,28,24,.55)";
    var mark = document.createElement("div");
    mark.className = "boot-mark";
    mark.setAttribute("aria-hidden", "true");
    mark.textContent = "TA";
    mark.style.cssText = "display:inline-flex;align-items:center;justify-content:center;width:40px;height:40px;margin:0 0 .9rem;" +
      "background:#1F3A2E;color:#F8F8F5;border-radius:3px;font:300 17px/1 Montserrat,'Helvetica Neue',Arial,sans-serif;letter-spacing:.06em;" +
      "box-shadow:inset 0 -3px 0 #A9BFA9";
    box.appendChild(mark);
    var h = document.createElement("h2");
    h.textContent = "The app didn't finish loading";
    h.style.cssText = "margin:0 0 .5rem;font:500 1.25rem/1.25 Montserrat,'Helvetica Neue',Arial,sans-serif;color:#202925";
    var p = document.createElement("p");
    p.textContent = "Something stopped it before the sign-in screen appeared. Reloading usually fixes it; " +
      "if not, reset the app's saved files and reload.";
    p.style.cssText = "margin:0 0 1rem;color:#56695E";
    box.appendChild(h);
    box.appendChild(p);
    var btns = document.createElement("div");
    btns.style.cssText = "display:flex;gap:.5rem;flex-wrap:wrap;margin-bottom:1rem";
    [["bootReload", "Reload", reload], ["bootReset", "Reset app cache and reload", resetAndReload]].forEach(function (b, i) {
      var btn = document.createElement("button");
      btn.id = b[0];
      btn.type = "button";
      btn.textContent = b[1];
      btn.style.cssText = "padding:.55rem 1.1rem;border-radius:999px;cursor:pointer;min-height:44px;" +
        "font:500 13px/1 Montserrat,'Helvetica Neue',Arial,sans-serif;letter-spacing:.1em;text-transform:uppercase;" +
        (i === 0 ? "background:#1F3A2E;color:#F8F8F5;border:1px solid #1F3A2E" : "background:transparent;color:#202925;border:1px solid #D8DED6");
      btn.addEventListener("click", b[2]);
      btns.appendChild(btn);
    });
    box.appendChild(btns);
    var d = document.createElement("details");
    var s = document.createElement("summary");
    s.textContent = "Technical details";
    s.style.cssText = "cursor:pointer;color:#56695E;font-size:13px";
    var pre = document.createElement("pre");
    pre.id = "bootErrors";
    pre.style.cssText = "white-space:pre-wrap;font-size:12px;background:#EEF1EC;color:#202925;border:1px solid #D8DED6;padding:.6rem;border-radius:3px;margin:.5rem 0 0";
    pre.textContent = (errors.length ? errors.join("\n") : "No error was reported - the startup script never ran or is still waiting on the network.") +
      "\n" + navigator.userAgent;
    d.appendChild(s);
    d.appendChild(pre);
    box.appendChild(d);
    document.body.appendChild(box);
  }

  // 2026-11-17 live walk-through: a slow but successful start (esm.sh timing
  // out, then the local copy; a sign-in round trip) passed 15 s, the panel was
  // added, and it stayed at the foot of the working app ("The app didn't
  // finish loading" under Home). The wait is 20 s now, and the panel removes
  // itself as soon as any screen appears.
  var ms = typeof window.__tdwBootTimeoutMs === "number" ? window.__tdwBootTimeoutMs : 20000;
  setTimeout(function check() {
    if (started()) return;
    showPanel();
    var watch = setInterval(function () {
      if (!started()) return;
      clearInterval(watch);
      var box = document.getElementById("bootFailure");
      if (box) box.remove();
    }, 1000);
  }, ms);
})();

// Phone showing the desktop layout (2026-10-06). When the browser's "Desktop
// site" setting is on (Chrome / Samsung Internet; an installed app inherits
// it), the browser ignores this page's mobile viewport and lays the page out
// about 980px wide, then shrinks it onto the phone - every font becomes tiny
// and nothing in the page's CSS can undo it. Detect exactly that case - a
// touch-only device whose screen is phone-sized while the page is laid out far
// wider - and say how to switch it off, in type sized for the shrunken page.
(function () {
  var KEY = "tdw_desktop_site_notice_hidden_v1";
  function detect() {
    var sw = Math.min(screen.width || 0, screen.height || 0);
    var coarse = window.matchMedia && matchMedia("(pointer: coarse)").matches && !matchMedia("(any-pointer: fine)").matches;
    var w = document.documentElement.clientWidth || window.innerWidth || 0;
    return !!(coarse && sw && sw <= 600 && w >= sw * 1.6);
  }
  window.__tdwDesktopSiteDetect = detect;
  function show() {
    try { if (localStorage.getItem(KEY)) return; } catch (e) { /* show anyway */ }
    if (!detect() || document.getElementById("desktopSiteNotice")) return;
    var sw = Math.min(screen.width, screen.height);
    var k = Math.max(1, (document.documentElement.clientWidth || window.innerWidth) / sw);
    var box = document.createElement("div");
    box.id = "desktopSiteNotice";
    box.setAttribute("role", "alert");
    box.style.cssText = "position:relative;z-index:2000;background:#26221d;color:#f4efe6;" +
      "font:" + Math.round(16 * k) + "px/1.4 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;padding:" + Math.round(14 * k) + "px " + Math.round(16 * k) + "px";
    var t = document.createElement("strong");
    t.textContent = "Text too small? Your browser is showing the desktop version.";
    t.style.display = "block";
    var p = document.createElement("span");
    p.textContent = " Turn off \u201cDesktop site\u201d: in Chrome, tap \u22ee then uncheck Desktop site (or Settings \u2192 Site settings \u2192 Desktop site). In Samsung Internet, tap \u2261 then Mobile version. An installed app follows Chrome's setting; reopen it afterwards.";
    p.style.display = "block";
    var b = document.createElement("button");
    b.type = "button";
    b.id = "desktopSiteNoticeClose";
    b.textContent = "Dismiss";
    b.style.cssText = "margin-top:" + Math.round(10 * k) + "px;font:inherit;padding:" + Math.round(8 * k) + "px " + Math.round(14 * k) + "px;" +
      "border:1px solid #f4efe6;background:transparent;color:inherit;border-radius:4px;cursor:pointer";
    b.addEventListener("click", function () { try { localStorage.setItem(KEY, "1"); } catch (e) { /* ignore */ } box.remove(); });
    box.appendChild(t); box.appendChild(p); box.appendChild(b);
    document.body.insertBefore(box, document.body.firstChild);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", show);
  else show();
})();

// Accordion motion (motion.css section 7) runs only for a <details> the
// person opens: a click on its summary (Enter / Space on a focused summary
// is a click too) marks it .dd-anim just before it opens. A details that a
// redraw inserts already open is never marked, so it never animates.
(function () {
  document.addEventListener("click", function (e) {
    var t = e.target;
    var s = t && t.closest ? t.closest("summary") : null;
    var d = s && s.parentElement;
    if (d && d.tagName === "DETAILS" && d.firstElementChild === s && !d.open) d.classList.add("dd-anim");
  }, true);
})();

// Sign-in card without waiting for app.js (2026-12-26, search visibility). The page ships the card hidden and app.js
// (about 500 KB, a deferred module) reveals it once Supabase has said there is no session, so a first-time visitor -
// and a search engine - saw a blank page for seconds (Lighthouse on taxacq.com: the card's headline was the largest
// paint, 11.8 s). When this tab holds no Supabase session and the address carries no sign-in callback, nothing can
// change the answer: show the card as soon as the parser reaches it, marked data-early. app.js takes it from there (it
// hides the card for a session and clears the mark), and the startup watchdog above ignores a card only this showed.
// The browser's own submission of the sign-in form is always stopped (app.js handles the form itself), so a password
// can never be sent in the address before app.js has loaded.
(function () {
  try {
    document.addEventListener("submit", function (e) {
      if (e.target && e.target.id === "authForm") e.preventDefault();
    }, true);
    var where = location.search + location.hash;
    if (/access_token|refresh_token|token_hash|[?&#]code=|[?&#]error|type=recovery|provider_token/.test(where)) return;
    for (var i = 0; i < sessionStorage.length; i++) {
      if (/^sb-.*-auth-token/.test(sessionStorage.key(i) || "")) return;
    }
  } catch (e) { return; }
  var done = false;
  function reveal() {
    if (done) return true;
    var gate = document.getElementById("authGate");
    if (!gate) return false;
    done = true;
    if (gate.hidden) { gate.setAttribute("data-early", ""); gate.hidden = false; }
    return true;
  }
  if (reveal()) return;
  try {
    var mo = new MutationObserver(function () { if (reveal()) mo.disconnect(); });
    mo.observe(document.documentElement, { childList: true, subtree: true });
    document.addEventListener("DOMContentLoaded", function () { mo.disconnect(); reveal(); });
  } catch (e) { /* the normal path still shows the card */ }
})();
