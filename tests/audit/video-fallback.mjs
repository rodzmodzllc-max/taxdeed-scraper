// A video that cannot play says so in plain words and offers the file itself,
// and the service worker never answers a video request (Safari refuses that).
// BASE_URL (the tests server) is needed.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const BASE = process.env.BASE_URL || "http://localhost:8777";
let bad = 0;
const check = (n, ok, d = "") => { console.log(`${ok ? "PASS" : "FAIL"} ${n}${ok ? "" : " " + d}`); if (!ok) bad++; };
const sw = readFileSync(new URL("../../public/sw.js", import.meta.url), "utf8");
const bypass = sw.indexOf('url.pathname.startsWith("/media/")) return;');
check("service worker leaves videos alone before any respondWith", bypass > 0 && bypass < sw.indexOf("e.respondWith("));
const b = await chromium.launch();
try {
  const p = await b.newPage({ viewport: { width: 390, height: 844 } });
  await p.goto(BASE + "/index.html");
  await p.waitForFunction(() => document.getElementById("introPlayer") && !document.getElementById("authGate").hidden, null, { timeout: 20000 });
  await p.waitForTimeout(800);
  await p.evaluate(() => { const v = document.getElementById("introVideo"); v.src = "/media/does-not-exist.mp4"; document.getElementById("introPlayer").showModal(); });
  await p.waitForSelector(".intro-player-failed", { timeout: 10000 });
  const r = await p.evaluate(() => { const n = document.querySelector(".intro-player-failed"), a = n.querySelector("a"); return { text: n.innerText, href: a.getAttribute("href"), count: document.querySelectorAll(".intro-player-failed").length, wide: document.documentElement.scrollWidth <= innerWidth }; });
  check("plain words", /did not play here/.test(r.text), r.text);
  check("links to the file itself", /\/media\/does-not-exist\.mp4$/.test(r.href), r.href);
  check("said once, no sideways scroll", r.count === 1 && r.wide, JSON.stringify(r));
} finally { await b.close(); }
process.exit(bad ? 1 : 0);
