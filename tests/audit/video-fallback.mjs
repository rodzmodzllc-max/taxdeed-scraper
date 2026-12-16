// A video that cannot play says so in plain words and offers the file itself,
// and the service worker never answers a video request (Safari refuses that).
// BASE_URL (the tests server) is needed.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const BASE = (process.env.BASE_URL || "http://localhost:8934/index.html").replace(/\/index\.html$/, "");
const CLIP = "GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQJChYECGFOAZwEAAAAAAALHEU2bdLpNu4tTq4QVSalmU6yBoU27i1OrhBZUrmtTrIHYTbuMU6uEElTDZ1OsggE0TbuMU6uEHFO7a1OsggKx7AEAAAAAAABZAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAVSalmsirXsYMPQkBNgI1MYXZmNjMuMTYuMTAwV0GNTGF2ZjYzLjE2LjEwMESJiECfQAAAAAAAFlSua9euAQAAAAAAAE7XgQFzxYjcukCojr6DRZyBACK1nIN1bmSIgQCGhVZfVlA4g4EBI+ODhAvrwgDgkLCBILqBEpqBAlWwhFW5gQFV7oEA7AEAAAAAAAACAAASVMNn/HNzoGPAgGfImkWjh0VOQ09ERVJEh41MYXZmNjMuMTYuMTAwc3PWY8CLY8WI3LpAqI6+g0VnyKFFo4dFTkNPREVSRIeUTGF2YzYzLjI0LjEwMCBsaWJ2cHhnyKFFo4hEVVJBVElPTkSHkzAwOjAwOjAyLjAwMDAwMDAwMAAfQ7Z1QPbngQCjooEAAIAwAgCdASogABIAAEcIhYWIhYSIAgIAB5Eo2WD+aACjlYEAyACxAQABEBAAGAAYWC/0AAhwAKOVgQGQALEBAAEQEAAYABhYL/QACHAAo5WBAlgAsQEAARAQABgAGFgv9AAIcACjlYEDIACxAQABEBAAGAAYWC/0AAhwAKOVgQPoALEBAAEQEAAYABhYL/QACHAAo5WBBLAAsQEAARAQABgAGFgv9AAIcACjlYEFeACxAQABEBAUYABhYL/QACHAAKOVgQZAALEBAAEQEAAYABhYL/QACHAAo5WBBwgAsQEAARAQABgAGFgv9AAIcAAcU7trkbuPs4EAt4r3gQHxggG18IED";   // two grey seconds
let bad = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : " " + d}`); if (!ok) bad++; };
const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const bypass = sw.indexOf('url.pathname.startsWith("/media/")) return;');
check("service worker leaves videos alone before any respondWith", bypass > 0 && bypass < sw.indexOf("e.respondWith("));
const b = await chromium.launch();
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(BASE + "/index.html");
  await p.waitForFunction(() => document.getElementById("introPlayer") && document.querySelector("#siteFooter .sf-legal a"), null, { timeout: 20000 });
  await p.waitForTimeout(800);
  await p.evaluate(() => { const v = document.getElementById("introVideo"); v.src = "/media/does-not-exist.mp4"; document.getElementById("introPlayer").showModal(); });
  await p.waitForSelector(".intro-player-failed a", { timeout: 30000 });
  const r = await p.evaluate(() => { const n = document.querySelector(".intro-player-failed"), a = n.querySelector("a"); return { text: n.innerText, href: a.getAttribute("href"), count: document.querySelectorAll(".intro-player-failed").length, wide: document.documentElement.scrollWidth <= innerWidth }; });
  check("plain words", /did not play here/.test(r.text), r.text);
  check("links to the file itself", /\/media\/does-not-exist\.mp4$/.test(r.href), r.href);
  check("said once, no sideways scroll", r.count === 1 && r.wide, JSON.stringify(r));
  // Direct play refused (as on that iPhone), the file itself fine: it plays in the
  // same window, in the intro, with no link to another tab.
  await p.evaluate(() => { document.getElementById("introPlayer").close(); document.getElementById("introVideo").removeAttribute("src"); document.querySelector(".intro-player-failed")?.remove(); });
  let refused = 0;
  await p.route("**/media/*.mp4*", r => { if (r.request().resourceType() === "media") { refused++; return r.abort(); } return r.fulfill({ status: 200, contentType: "video/mp4", body: Buffer.from(CLIP, "base64") }); /* the tests server holds no videos */ });
  await p.evaluate(() => { const v = document.getElementById("introVideo"); window.__err = 0; v.addEventListener("error", () => window.__err++); v.src = "/media/not-offered.mp4"; document.getElementById("introPlayer").showModal(); v.play().catch(() => {}); });
  const won = () => [...document.querySelectorAll("#introPlayer .player-try")].find(v => !v.hidden);
  await p.waitForFunction(() => [...document.querySelectorAll("#introPlayer .player-try")].some(v => !v.hidden && v.currentTime > 0), null, { timeout: 20000 }).catch(() => {});
  const same = await p.evaluate(`(() => { const v = (${won})(); return { src: v ? v.src.slice(0, 5) : "", old: document.getElementById("introVideo").hidden, note: !!document.querySelector(".intro-player-failed"), open: document.getElementById("introPlayer").open }; })()`);
  check("a refused video plays from the page itself, same window", refused > 1 && same.src === "blob:" && same.old && !same.note && same.open && p.context().pages().length === 1, JSON.stringify({ refused, ...same }));
  await p.evaluate(() => document.getElementById("introPlayer").close());
  await p.waitForTimeout(300);
  check("closing puts the window back", await p.evaluate(() => !document.querySelector(".player-try") && !document.getElementById("introVideo").hidden));
  const rules = readFileSync(new URL("../../public/_headers", import.meta.url), "utf8");
  check("only /media/ may be framed, by this site only", /\nX?\s*X-Frame-Options: DENY/.test(rules) && rules.match(/frame-ancestors 'self'/g).length === 1 && /\/media\/\*\n[^/]*SAMEORIGIN/.test(rules.replace(/\r/g, "")));
  // Footer links never sit on top of each other or run off the side (2026-12-16).
  await p.evaluate(() => document.getElementById("introPlayer").close());
  for (const w of [320, 360, 412, 600, 768, 1280]) {
    await p.setViewportSize({ width: w, height: 850 });
    const clash = await p.evaluate(() => {
      const R = [...document.querySelectorAll("#siteFooter ul a")].map(a => { const g = document.createRange(); g.selectNodeContents(a); return [a.textContent.trim(), g.getBoundingClientRect()]; }).filter(x => x[1].width);
      const bad = R.length ? [] : ["no links"];
      R.forEach(([n, r], i) => { if (r.right > innerWidth + 1) bad.push("off: " + n);
        R.slice(i + 1).forEach(([m, q]) => { if (r.left < q.right - 1 && q.left < r.right - 1 && r.top < q.bottom - 3 && q.top < r.bottom - 3) bad.push(n + " x " + m); }); });
      return bad;
    });
    check(`footer links apart at ${w}px`, !clash.length, clash.join(", "));
  }
} finally { await b.close(); }
process.exit(bad ? 1 : 0);
