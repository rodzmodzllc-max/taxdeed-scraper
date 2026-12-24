// Admin funnel card (marketing plan, 2026-12-24; migrations 071 / 072): per ref, then per
// week - visits, opened sign-up, accounts, searched, set an alert. Without the migrations
// the card says so; a non-admin never reaches it.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(q) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'admin.html?profile=admin' + q + '#funnel', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1800);
  return pg;
}
const read = pg => pg.evaluate(() => {
  const tables = [...document.querySelectorAll('#adminFunnelList table')];
  const rows = t => [...t.querySelectorAll('tbody tr')].map(tr => [...tr.children].map(c => c.textContent.trim()));
  return { shown: !document.getElementById('funnel').hidden, status: document.getElementById('adminFunnelStatus').textContent,
    totals: tables[0] ? rows(tables[0]) : [], weeks: tables[1] ? rows(tables[1]) : [] };
});

let pg = await open('&funnel=1');
let r = await read(pg);
check('funnelShownOnBusinessTab', r.shown, r);
check('totalsPerRefMostAccountsFirst', JSON.stringify(r.totals[0]) === JSON.stringify(['fb-reel3', '52', '11', '5', '4', '3']), r.totals);
check('noRefCounted', r.totals.some(x => x[0] === '(none)' && x[3] === '2'), r.totals);
check('weeksNewestFirst', r.weeks[0] && r.weeks[0][0] === 'Week of 2026-12-21', r.weeks);
check('statusCountsRefs', /3 refs in the last 12 weeks/.test(r.status), r.status);
await pg.close();

pg = await open('');
r = await read(pg);
check('notSetUpSaysWhich', /071 and 072/.test(r.status) && !r.totals.length, r);
await pg.close();

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
