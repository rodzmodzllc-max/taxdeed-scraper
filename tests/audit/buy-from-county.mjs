// "Buy from the county" (marketing plan, 2026-12-24): on a tax deed or county-held
// property, who issues the deed and what can follow the sale, each line a VERIFIED
// Buyer's Guide answer with its source. Never on a certificate or a lien sale.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(hash, tier) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(hash + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + `?tier=${tier || 'pro'}` + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(3000);
  return pg;
}
const read = pg => pg.evaluate(() => {
  const s = document.querySelector('[data-section="deedfacts"]');
  return s && { ids: [...s.querySelectorAll('[data-deed-fact]')].map(li => li.dataset.deedFact),
    sources: [...s.querySelectorAll('.rule-src a')].map(a => a.href.startsWith('https://')), text: s.innerText };
});
// p1: a Florida tax deed auction.
let pg = await open('#/auctions/p1');
let r = await read(pg);
check('auctionHasTheSection', r && ['what_you_get', 'deed_when', 'redemption_after_sale', 'title'].every(id => r.ids.includes(id)), r);
check('everyLineHasAnHttpsSource', r && r.sources.length === r.ids.length && r.sources.every(Boolean), r);
check('saysItIsNotLegalAdvice', r && /Not legal advice/.test(r.text), r && r.text.slice(-200));
check('noAdviceWords', r && !/\b(should|guarantee|we recommend)\b/i.test(r.text.replace(/Quoted from[\s\S]*$/, '')), r && r.text);
await pg.close();
pg = await open('#/auctions/p1', 'beginner');
check('guidedHasTheSection', !!(await read(pg)));
await pg.close();
// A certificate is a lien: no deed explainer.
pg = await open('#/certificates/p4');
check('noSectionOnACertificate', (await read(pg)) === null);
await pg.close();
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
