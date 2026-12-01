import { chromium } from 'playwright';
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
const errs = []; pg.on('pageerror', e => errs.push(e.message));
await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
const rx = /^(not published|not yet verified|not verified|not tracked|not recorded|size not on record|not on file)\.?$/i;
const count = () => pg.evaluate(rx => { const re = new RegExp(rx, 'i'); return [...document.querySelectorAll('#app span,#app div,#app dd,#app td,#xpStage span,#xpStage div,#detailModal span,#detailModal div,#detailModal dd')].filter(e => e.offsetParent && re.test(e.textContent.replace(/\s+/g,' ').trim()) && ![...e.children].some(c => re.test(c.textContent.replace(/\s+/g,' ').trim()))).map(e => e.textContent.trim()).slice(0, 8); }, rx.source);
for (const url of ['index.html?fields=all&tier=pro#/auctions/p1', 'index.html?tier=pro#/auctions/p1', 'index.html#/auctions']) {
  await pg.goto('http://127.0.0.1:8935/' + url, { waitUntil: 'networkidle' }); await pg.waitForTimeout(2500);
  console.log(url, '->', JSON.stringify(await count()));
}
console.log('errors', errs);
await b.close();
