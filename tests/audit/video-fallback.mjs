// A video that cannot play says so in plain words and offers the file itself,
// and the service worker never answers a video request (Safari refuses that).
// BASE_URL (the tests server) is needed.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
const BASE = (process.env.BASE_URL || "http://localhost:8934/index.html").replace(/\/index\.html$/, "");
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
  await p.waitForSelector(".intro-player-failed", { timeout: 10000 });
  const r = await p.evaluate(() => { const n = document.querySelector(".intro-player-failed"), a = n.querySelector("a"); return { text: n.innerText, href: a.getAttribute("href"), count: document.querySelectorAll(".intro-player-failed").length, wide: document.documentElement.scrollWidth <= innerWidth }; });
  check("plain words", /did not play here/.test(r.text), r.text);
  check("links to the file itself", /\/media\/does-not-exist\.mp4$/.test(r.href), r.href);
  check("said once, no sideways scroll", r.count === 1 && r.wide, JSON.stringify(r));
  // Direct play refused (as on that iPhone), the file itself fine: it plays in the
  // same window, in the intro, with no link to another tab.
  await p.evaluate(() => { document.getElementById("introPlayer").close(); document.getElementById("introVideo").removeAttribute("src"); document.querySelector(".intro-player-failed")?.remove(); });
  let refused = 0;
  await p.route("**/media/*.mp4*", r => { if (r.request().resourceType() === "media") { refused++; return r.abort(); } return r.fulfill({ status: 200, contentType: "video/mp4", body: "copy" }); /* the tests server holds no videos */ });
  await p.evaluate(() => { const v = document.getElementById("introVideo"); window.__err = 0; v.addEventListener("error", () => window.__err++); v.src = "/media/not-offered.mp4"; document.getElementById("introPlayer").showModal(); v.play().catch(() => {}); });
  await p.waitForFunction(() => document.getElementById("introVideo").src.startsWith("blob:"), null, { timeout: 15000 }).catch(() => {});
  const same = await p.evaluate(() => { const v = document.getElementById("introVideo"); return { src: v.src.slice(0, 5), file: v.dataset.file, open: document.getElementById("introPlayer").open }; });
  check("a refused video plays from the page itself, same window", refused > 0 && same.src === "blob:" && same.open && /\/media\//.test(same.file), JSON.stringify({ refused, ...same }));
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
