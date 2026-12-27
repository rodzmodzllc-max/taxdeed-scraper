// ZIP value (owner, 2026-12-26): the list cards show nothing about ZIP value. The opened property record
// shows one short row, "ZIP value $X" (Zillow's ZIP-level Home Value Index, public.zip_home_values via
// public.property_zip), with only the credit "Data Provided by Zillow Group" under it: no percent line,
// no index name, no disclaimer. No figure without both rows; a failed read shows nothing. The plain
// flood, owner TYPE (never the name) and how-to-buy card lines stay.
// Stub: ?areavalue=1 (p1: ZIP 32601 $250,000; p3: 32401, nearest centroid $180,000).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(path) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const cardZip = pg => pg.evaluate(() => {
  const cards = [...document.querySelectorAll('.prop-card, .xt-card, .xpt, #xpStage')];
  return cards.some(c => /ZIP value|Zillow Group|Home Value Index|typical home value/i.test(c.innerText)) || !!document.querySelector('#main [data-area], #xpStage [data-area], #main [data-area-pid], #xpStage [data-area-pid]');
});
async function openRecord(pg, pid) {
  await pg.evaluate(id => { location.hash = location.hash.split('/').slice(0, 2).join('/') + '/' + id; }, pid);
  await pg.waitForTimeout(400);
  await pg.reload({ waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg.evaluate(() => { const r = document.querySelector('.detail-area[data-area]'); return r ? r.innerText : null; });
}

// 1. Cards: nothing about ZIP value, in every look; the plain lines stay.
for (const [look, hash] of [['classic', '#/auctions'], ['classic', '#/lands'], ['merged', '#/lands'], ['merged', '#/auctions']]) {
  const pg = await open(`index.html?look=${look}&areavalue=1${hash}`);
  check(`noZipValueOnCards_${look}_${hash.slice(2)}`, !(await cardZip(pg)), null);
  if (look === 'classic' && hash === '#/auctions') {
    const plain = await pg.evaluate(() => [...document.querySelectorAll('.prop-card .card-plain')].map(e => e.innerText).join('\n'));
    check('plainHowToBuyLine', /How to buy/i.test(plain) && /Bid at the/i.test(plain), plain);
    const t = await pg.evaluate(() => { const c = document.querySelector('.prop-card[data-pid="p12"] .card-plain'); return c ? c.innerText : null; });
    check('ownerTypeTrust', !!t && /Owner type\s*Trust/i.test(t) && !/SMITH/.test(t), t);
    check('floodPlainHighRisk', !!t && /High flood risk: FEMA zone AE/.test(t), t);
  }
  await pg.close();
}
// 2. The opened record: one row "ZIP value $250,000" and only the credit under it.
{
  const pg = await open('index.html?look=classic&areavalue=1#/auctions');
  const t = await openRecord(pg, 'p1');
  check('recordShowsZipValue', !!t && /ZIP value\s*\$250,000/i.test(t), t);
  check('recordCarriesZillowCredit', !!t && t.includes('Data Provided by Zillow Group'), t);
  check('recordRowHasNothingElse', !!t && !/%|Home Value Index|typical|not a value|nearest/i.test(t), t);
  check('noZestimateWording', !(await pg.evaluate(() => /Zestimate/i.test(document.body.innerText))), null);
  await pg.close();
}
{
  const pg = await open('index.html?look=merged&areavalue=1#/lands');
  const t = await openRecord(pg, 'p3');
  check('recordShowsNearestZipValue', !!t && /ZIP value\s*\$180,000/i.test(t) && t.includes('Data Provided by Zillow Group'), t);
  await pg.close();
}
// 3. Tables absent / failing: nothing shown, no pending placeholder left behind, no error.
for (const mode of ['', '&areavalue=fail']) {
  const pg = await open('index.html?look=classic' + mode + '#/auctions');
  const t = await openRecord(pg, 'p1');
  check('noZipRowWithoutData' + (mode ? 'Fail' : 'Absent'), t === null, t);
  check('noZillowCreditWithoutFigure' + (mode ? 'Fail' : 'Absent'), !(await pg.evaluate(() => document.body.innerText.includes('Data Provided by Zillow Group'))), null);
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
