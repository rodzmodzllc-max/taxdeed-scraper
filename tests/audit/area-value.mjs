// Area value (owner, 2026-12-26): a card shows the typical home value of the ZIP the property sits in
// (Zillow's ZIP-level Home Value Index, public.zip_home_values via public.property_zip), the credit
// "Data Provided by Zillow Group" wherever the figure shows, and one neutral comparison line. No
// figure without both rows; a failed read shows nothing. Plain-words flood, owner TYPE (never the
// name) and how-to-buy lines. Stub: ?areavalue=1 (p1: ZIP 32601 $250,000; p3: 32401, nearest centroid).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(path, extra) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  if (extra) await pg.addInitScript(r => { window.__stubExtraRows = r; }, extra);
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const area = (pg, sel) => pg.evaluate(s => [...document.querySelectorAll(s)].map(e => ({
  text: e.innerText, zip: e.dataset.area || null, pending: e.hasAttribute('data-area-pid') })), sel);

// 1. Classic auction card: the ZIP value, the comparison and the credit.
{
  const pg = await open('index.html?look=classic&areavalue=1#/auctions');
  const rows = await area(pg, '.prop-card .card-area');
  const p1 = rows.find(r => r.zip === '32601');
  check('classicCardShowsAreaValue', !!p1 && /Typical home value in ZIP 32601: \$250,000/.test(p1.text) && /Zillow Home Value Index, Nov 2026/.test(p1.text), rows);
  check('classicCardComparisonIsNeutral', !!p1 && /is 2% of the area's typical home value\./.test(p1.text) && !/(good|deal|skip|buy now)/i.test(p1.text), p1 && p1.text);
  check('classicCardCarriesZillowCredit', !!p1 && p1.text.includes('Data Provided by Zillow Group'), p1 && p1.text);
  check('noZestimateWording', !(await pg.evaluate(() => /Zestimate/i.test(document.body.innerText))), null);
  const plain = await pg.evaluate(() => [...document.querySelectorAll('.prop-card .card-plain')].map(e => e.innerText).join('\n'));
  check('plainHowToBuyLine', /How to buy/i.test(plain) && /Bid at the/i.test(plain), plain);
  check('ownerNameNeverInOwnerTypeLine', !/Jane Doe/.test(plain), plain);
  await pg.close();
}
// 2. Available (Merged default look): nearest-centroid ZIP is labelled as such.
{
  const pg = await open('index.html?look=merged&areavalue=1#/lands');
  const rows = await area(pg, '.xt-area');
  const p3 = rows.find(r => r.zip === '32401');
  check('mergedCardShowsNearestZip', !!p3 && /ZIP 32401: \$180,000/.test(p3.text) && /nearest ZIP/.test(p3.text) && /Data Provided by Zillow Group/.test(p3.text), rows);
  await pg.close();
}
// 3. Tables absent / failing: nothing shown, no pending placeholder left behind, no error.
for (const mode of ['', '&areavalue=fail']) {
  const pg = await open('index.html?look=classic' + mode + '#/auctions');
  const rows = await area(pg, '[data-area-pid], .card-area, .xt-area');
  check('noAreaRowWithoutData' + (mode ? 'Fail' : 'Absent'), rows.length === 0, rows);
  check('noZillowCreditWithoutFigure' + (mode ? 'Fail' : 'Absent'), !(await pg.evaluate(() => document.body.innerText.includes('Data Provided by Zillow Group'))), null);
  await pg.close();
}
// 4. Owner type from the roll's name, never the name itself; flood in FEMA's own words (stub: p12).
{
  const pg = await open('index.html?look=classic&areavalue=1#/auctions');
  const t = await pg.evaluate(() => { const c = document.querySelector('.prop-card[data-pid="p12"] .card-plain'); return c ? c.innerText : null; });
  check('ownerTypeTrust', !!t && /Owner type\s*Trust/i.test(t) && !/SMITH/.test(t), t);
  check('floodPlainHighRisk', !!t && /High flood risk: FEMA zone AE/.test(t), t);
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
