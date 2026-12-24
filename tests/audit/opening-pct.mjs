// Opening amount as a share of the county's value (marketing plan, 2026-12-24).
// On the full record and the Guided page of a property that has both numbers:
// "Opening amount: X% of the county's value", the value named as its source
// names it, and "Bidding starts here; the final price is set at the sale."
// Never on a property without a county value or a published bid.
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
  await pg.goto(BASE + (tier ? `?tier=${tier}` : '') + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const read = pg => pg.evaluate(() => {
  const n = document.querySelector('.opening-pct');
  return n && { head: n.querySelector('b').textContent, value: n.querySelector('.op-value').textContent, note: n.querySelector('.op-note').textContent, pct: n.dataset.openingPct };
});

// p1: Alachua auction, opening bid $5,000, 2025 County Just Value $90,000 -> 6%.
let pg = await open('#/auctions/p1', 'pro');
let r = await read(pg);
check('fullRecordShowsTheShare', r && r.head === "Opening amount: 6% of the county's value" && r.pct === '6', r);
check('valueNamedAsTheSourceNamesIt', r && /^2025 County Just Value \$90/.test(r.value), r);
check('saysWhereBiddingStarts', r && r.note === 'Bidding starts here; the final price is set at the sale.', r);
await pg.close();

pg = await open('#/auctions/p1', 'beginner');
r = await read(pg);
check('guidedPageShowsTheShare', r && r.head === "Opening amount: 6% of the county's value", r);
check('guidedPageUsesThePlainValueName', r && /^County value \(2025\) \$90/.test(r.value), r);
await pg.close();

// A certificate is a lien, not a property price: never a share of the value.
pg = await open('#/certificates/p4', 'pro');
check('noShareOnACertificate', (await read(pg)) === null);
await pg.close();

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
