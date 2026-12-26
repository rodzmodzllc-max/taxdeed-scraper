// Clean-up pass (owner, 2026-12-25: "make it look clean ... a lot of dead space
// to the right"). Merged (the default look) at a wide desktop: the Filters button
// is there and the open panel shows its own "Show N listings" button; every tick
// box in Filters is the same width; counties with one or two properties share a
// row; the Map page's four list buttons fit a phone row.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];

async function open(path, w, h) {
  const ctx = await b.newContext({ viewport: { width: w, height: h } });
  await ctx.route('**/config.js', async route => {
    const res = await route.fetch();
    await route.fulfill({ response: res, body: (await res.text()) + '\nwindow.TDW_CONFIG.defaultLook = "merged";\n' });
  });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1500);
  return pg;
}

for (const w of [1440, 1920]) {
  const pg = await open('index.html#/lands', w, 900);
  check('filtersButtonOnWideDesktop-' + w, await pg.locator('#filtersToggle').isVisible());
  await pg.click('#filtersToggle'); await pg.waitForTimeout(400);
  const r = await pg.evaluate(() => {
    const pn = document.querySelector('#filtersPanel'), done = document.querySelector('#filtersDone');
    const a = pn.getBoundingClientRect(), d = done.getBoundingClientRect();
    const ticks = [...pn.querySelectorAll('label.tog')].filter(l => l.offsetParent).map(l => Math.round(l.getBoundingClientRect().width));
    const view = getComputedStyle(document.querySelector('.filters-view-row')).flexDirection;
    return { inside: d.bottom <= a.bottom + 1 && d.height > 0, ticks, view };
  });
  check('showListingsButtonInsidePanel-' + w, r.inside, r);
  check('tickBoxesSameWidth-' + w, r.ticks.length > 1 && new Set(r.ticks).size === 1, r.ticks);
  check('tableAndExportSideBySide-' + w, r.view === 'row', r.view);
  // Two counties of one property each sit on one row.
  await pg.click('#filtersToggle'); await pg.waitForTimeout(300);
  const tops = await pg.evaluate(() => [...document.querySelectorAll('.xt-story')].map(s => Math.round(s.getBoundingClientRect().top)));
  check('smallCountiesShareARow-' + w, tops.length >= 2 && tops[0] === tops[1], tops);
}
{
  const pg = await open('tx.html#/map', 390, 844);
  const r = await pg.evaluate(() => {
    const box = document.querySelector('#mapLedgerPills').getBoundingClientRect();
    return [...document.querySelectorAll('#mapLedgerPills button')].every(x => { const q = x.getBoundingClientRect(); return q.right <= box.right + 1 && q.left >= box.left - 1; });
  });
  check('mapListButtonsFitPhone', r);
}
// Desktop record: the status band's top row is three even cells; the record panel is wider on a large screen.
{
  const pg = await open('index.html#/lands/p3', 1440, 900);
  await pg.waitForSelector('.dossier-status');
  const r = await pg.evaluate(() => {
    const d = document.querySelector('.dossier-status'), cells = [...d.children].filter(c => !c.classList.contains('dossier-research') && c.offsetParent).slice(0, 3);
    const w = cells.map(c => Math.round(c.getBoundingClientRect().width)), total = Math.round(d.getBoundingClientRect().width);
    const inner = document.querySelector('#detailModal .detail-modal-inner');
    return { w, total, modal: Math.round(inner.getBoundingClientRect().width) };
  });
  check('statusBandFillsItsRow', r.w.length === 3 && r.w.reduce((a, b) => a + b, 0) >= r.total - 4, r);
  check('wideRecordIsWider', r.modal > 1150, r);
}
// Narrow phones: the ↗ of a location link is never alone on its last line.
for (const w of [320, 360]) {
  const pg = await open('index.html#/lands/p3', w, 844);
  const r = await pg.evaluate(() => [...document.querySelectorAll('.loc-link')].filter(a => a.offsetParent).map(a => {
    const s = a.querySelector('span[aria-hidden]'), rg = document.createRange(); rg.selectNodeContents(a.firstChild);
    const rs = [...rg.getClientRects()], last = rs[rs.length - 1];
    return Math.abs(s.getBoundingClientRect().top - last.top) <= 4;
  }));
  check('locationArrowStaysWithWords-' + w, r.length > 0 && r.every(Boolean), r);
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
