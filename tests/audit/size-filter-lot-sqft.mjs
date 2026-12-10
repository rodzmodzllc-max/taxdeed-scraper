// 2026-12-08. "Smallest size, in acres" and the small-strip rule (2026-12-10,
// isRemnant) read the lot area when a list publishes square feet only
// (Missouri, Louisiana, Pennsylvania).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const pg = await (await b.newContext({ serviceWorkers: 'block', viewport: { width: 1280, height: 900 } })).newPage();
const errors = [];
pg.on('pageerror', e => errors.push(e.message));
// p3 is Bay's fixture row: 43,560 sq ft and 1.0 acre. Its size is rewritten in the served fixture.
const count = async ({ lot_sqft = null, acreage = null }, min) => {
  await pg.unrouteAll();
  await pg.route('**/vendor/supabase-stub.js', async r => {
    const res = await r.fetch();
    const text = await res.text(), at = text.indexOf('{ id: "p3"'), end = text.indexOf('{ id: "', at + 5);
    const row = text.slice(at, end).replace(/lot_sqft: 43560/, `lot_sqft: ${lot_sqft}`).replace(/acreage: 1\.0/, `acreage: ${acreage}`);
    await r.fulfill({ response: res, body: text.slice(0, at) + row + text.slice(end) });
  });
  await pg.goto('about:blank');
  await pg.goto(BASE + '#/lands', { waitUntil: 'load' });
  await pg.waitForFunction(() => /[1-9]/.test(document.getElementById('main')?.textContent || ''), null, { timeout: 20000 });
  await pg.evaluate(min => {
    const el = document.getElementById('acreageMin');
    el.value = min; el.dispatchEvent(new Event('input', { bubbles: true }));
  }, min);
  await pg.waitForTimeout(500);
  return pg.evaluate(() => document.getElementById('main').textContent.includes('3 Oak Ave'));
};
check('sqftFound', await count({ lot_sqft: 65340 }, '1.5') === true);
check('sqftTooSmall', await count({ lot_sqft: 65340 }, '2') === false);
check('acreageFound', await count({ acreage: 1.5 }, '1.5') === true);
check('unknownNeverMatches', await count({}, '0.1') === false);
// Under 1,000 sq ft with no building: a small strip, hidden by default.
check('stripBySqftHidden', await count({ lot_sqft: 600 }, '') === false);
check('stripByAcreageHidden', await count({ acreage: 0.015 }, '') === false);
check('smallLotStays', await count({ acreage: 0.05 }, '') === true);
check('unknownIsNotAStrip', await count({}, '') === true);
check('noPageErrors', !errors.length, errors);
await b.close();
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
