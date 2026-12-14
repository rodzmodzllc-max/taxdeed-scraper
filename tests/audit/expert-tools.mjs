// Expert toolkit (2026-12-14): unconfirmed auctions are withheld like Available
// and Liens; Compare (up to 4) from cards and the watchlist page; the Auctions
// table carries sale date, the bid's own label and the county value's label;
// the export names both labels per row.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const open = async (qs, hash, vp) => {
  const pg = await b.newPage({ viewport: vp || { width: 1280, height: 900 }, acceptDownloads: true });
  pg.on('pageerror', e => errors.push(e.message));
  await pg.goto(root + 'index.html?look=classic' + qs + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1800);
  return pg;
};

// ---- 1. Unconfirmed auctions ----
let pg = await open('&unconfirmedauctions=1', '#/auctions');
const unc = await pg.evaluate(() => {
  const u = window.__tdwUnconfirmed();
  const shown = id => !!document.querySelector(`#main [data-pid="${id}"]`);
  const why = document.querySelector('[data-unconfirmed-withheld]');
  return { auction: (u.bySource.auction || {}).total || 0, byCounty: (u.bySource.auction || {}).byCounty || {},
    p10: shown('p10'), p11: shown('p11'), p13: shown('p13'), p1: shown('p1'),
    why: why ? why.textContent : null, county: u.countyText('Marion', 'auction') };
});
check('auctionWithheldCounted', unc.auction === 2 && unc.byCounty.Marion === 2, unc);
check('auctionWithheldNotShown', !unc.p10 && !unc.p11, unc);
check('freshAuctionStillShown', unc.p1, unc);
check('passedSaleNotThisRule', await pg.evaluate(() => window.__tdwOffList && !((window.__tdwUnconfirmed().bySource.auction || {}).byCounty || {}).Alachua), null);
check('countyTextAuction', /^2 auction listings in Marion withheld: .* still in the sale\. This is not a statement that Marion has no auctions\.$/.test(unc.county), unc.county);
const exportRows = await pg.evaluate(() => (window.__tdwLastRender && window.__tdwLastRender.rows || []).map(r => r.id));
check('auctionWithheldOffRenderedRows', !exportRows.includes('p10') && !exportRows.includes('p11'), exportRows);
// Marion's only two auctions are withheld: the empty county says why, never "none".
await pg.selectOption('#countyQuick', 'Marion').catch(() => {});
await pg.waitForTimeout(500);
const mar = await pg.evaluate(() => (document.querySelector('#main .unconfirmed-empty') || {}).textContent || '');
check('emptyCountySaysWhyAuction', /2 auction listings in Marion withheld/.test(mar), mar);
await pg.close();
pg = await open('&unconfirmedauctions=1&profile=admin', '#/auctions');
const adm = await pg.evaluate(() => {
  const st = id => { const e = document.querySelector(`#main .prop-card[data-pid="${id}"] .pc-stamp`); return e ? e.dataset.stamp + '|' + e.textContent.trim() : null; };
  // p10 (never read back) is also off the county's current list, so the
  // admin's default "live" view leaves it out; it is still loaded.
  return { p10Loaded: window.__tdwOffList('p10') !== undefined, p11: st('p11'), counted: ((window.__tdwUnconfirmed().bySource || {}).auction || {}).total || 0 };
});
check('adminSeesLabelledAuction', adm.p10Loaded && adm.p11 === 'unconfirmed|Listing not re-confirmed by source' && adm.counted === 0, adm);
await pg.close();
pg = await open('', '#/auctions');
const offd = await pg.evaluate(() => ({ n: ((window.__tdwUnconfirmed().bySource || {}).auction || {}).total || 0, p10: !!document.querySelector('#main [data-pid="p10"]') }));
check('auctionGateOffInFixture', offd.n === 0 && offd.p10, offd);

// ---- 4. Table view + export ----
const tbl = await pg.evaluate(() => {
  document.getElementById('tableToggleBtn')?.click();
  const th = [...document.querySelectorAll('#dataTable thead th')].map(t => t.textContent.trim());
  const row = document.querySelector('#dataTableBody tr[data-pid="p1"]');
  const cells = row ? [...row.children].map(td => td.textContent.trim()) : [];
  const sd = document.querySelector('#dataTable thead th[data-col="saledate"]');
  return { th, cells, saleShown: sd ? getComputedStyle(sd).display !== 'none' : null };
});
check('tableHasSaleDateColumn', tbl.th[3] === 'County value' && tbl.th[4] === 'Sale date' && tbl.saleShown === true, tbl);
check('tableAmountNamesBid', /Opening bid$/.test(tbl.cells[2] || ''), tbl.cells);
check('tableValueNamesLabel', /County Just Value$/.test(tbl.cells[3] || ''), tbl.cells);
check('tableSaleDateCell', /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/.test(tbl.cells[4] || ''), tbl.cells);
const dl = pg.waitForEvent('download');
await pg.evaluate(() => document.getElementById('exportCsvBtn').click());
const csv = fs.readFileSync(await (await dl).path(), 'utf8').split('\r\n')[0].split(',');
check('exportHasLabels', csv.includes('Sale/Auction Date') && csv[csv.indexOf('Opening Bid') + 1] === 'Opening Bid Label'
  && csv[csv.indexOf('Just Value Year') + 1] === 'County Value Label', csv.slice(0, 40));
await pg.evaluate(() => document.getElementById('tableToggleBtn')?.click());

// ---- 3. Compare ----
const pick = async id => { await pg.locator(`#main .prop-card[data-pid="${id}"] [data-action="compare"]`).first().click(); await pg.waitForTimeout(120); };
for (const id of ['p1', 'p5', 'p6', 'p7']) await pick(id);
let c = await pg.evaluate(() => ({ ids: window.__tdwCompare(), tray: document.getElementById('compareTray')?.textContent || '',
  pressed: document.querySelector('#main .prop-card[data-pid="p1"] [data-action="compare"]')?.getAttribute('aria-pressed') }));
check('compareFourPicked', c.ids.length === 4 && /4 of 4 picked/.test(c.tray) && c.pressed === 'true', c);
await pick('p8');
c = await pg.evaluate(() => ({ ids: window.__tdwCompare(), toast: document.body.innerText.includes('You can compare up to 4 properties') }));
check('compareCapFour', c.ids.length === 4 && !c.ids.includes('p8') && c.toast, c);
await pg.locator('#compareTray [data-action="compareopen"]').click();
await pg.waitForTimeout(300);
const t = await pg.evaluate(() => {
  const m = document.getElementById('compareModal');
  const rows = [...document.querySelectorAll('#compareTable tbody tr')].map(r => [r.querySelector('th').textContent.trim(), ...[...r.querySelectorAll('td')].map(td => td.textContent.trim())]);
  return { open: m && !m.hidden, cols: document.querySelectorAll('#compareTable thead th').length, rows, focusIn: m && m.contains(document.activeElement) };
});
const row = k => (t.rows.find(r => r[0] === k) || []);
check('compareTableOpen', t.open && t.cols === 5 && t.focusIn, t);
check('compareRowsPresent', ['Ledger', 'County, state', 'Parcel', 'Address', 'Amount', 'Sale date', 'County value', 'Size', 'Kind', 'How to buy', 'Source', 'Last read', 'Record'].every(k => row(k).length === 5), t.rows.map(r => r[0]));
check('compareAmountLabelled', /^\$5,000\.00Opening Bid$/.test(row('Amount')[1] || ''), row('Amount'));
check('compareValueLabelled', /^\$90,000\.00.*County Just Value$/.test(row('County value')[1] || ''), row('County value'));
check('compareCountyState', row('County, state')[1] === 'Alachua County, FL', row('County, state'));
await pg.keyboard.press('Escape');
await pg.waitForTimeout(200);
check('compareEscapeCloses', await pg.evaluate(() => document.getElementById('compareModal').hidden), null);
await pg.close();

// Phone: the table scrolls sideways inside its own box, the page does not.
pg = await open('', '#/auctions', { width: 390, height: 844 });
await pg.evaluate(() => { sessionStorage.setItem('tdw_compare_v1', JSON.stringify(['p1', 'p5', 'p6', 'p7'])); });
await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForTimeout(1800);
await pg.locator('#compareTray [data-action="compareopen"]').click();
await pg.waitForTimeout(300);
const ph = await pg.evaluate(() => { const s = document.querySelector('.compare-scroll'); return { inner: s ? s.scrollWidth > s.clientWidth : null, page: document.documentElement.scrollWidth <= window.innerWidth + 1, focusable: s ? s.tabIndex === 0 : null }; });
check('comparePhoneScrolls', ph.inner && ph.page && ph.focusable, ph);
// Spanish: the tray and table read in Spanish.
await pg.keyboard.press('Escape');
await pg.close();
pg = await open('&lang=es', '#/auctions');
await pg.evaluate(() => sessionStorage.setItem('tdw_compare_v1', JSON.stringify(['p1', 'p5'])));
await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForTimeout(2000);
const es = await pg.evaluate(() => document.getElementById('compareTray')?.innerText || '');
check('compareSpanish', /Comparar \(2\)/.test(es) && /2 de 4 elegidas/.test(es), es);
await pg.close();

// Watchlist page cards carry the same tick.
pg = await open('', '#/auctions');
await pg.locator('#main .prop-card[data-pid="p1"] [data-action="bidlist"]').first().click();
await pg.waitForTimeout(400);
await pg.evaluate(() => { location.hash = '#/watchlist'; });
await pg.waitForTimeout(800);
const wl = await pg.evaluate(() => !!document.querySelector('#bidListRows [data-pid="p1"] [data-action="compare"], #bidListRows .prop-card[data-pid="p1"] [data-action="compare"]'));
check('watchlistHasCompare', wl, wl);
await pg.close();

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
