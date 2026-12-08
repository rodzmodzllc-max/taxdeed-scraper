// 2026-12-07. Saved-search e-mails. The database decides (migration 053): without
// it, switched off, or in test for somebody who is no administrator, the app says
// they are not available and offers none. Otherwise the choice in Alerts saves,
// and saving a search offers it.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const OFF = 'E-mail alerts are not available yet; alerts appear here only';
const shot = async (pg, name) => { if (process.env.SHOT_DIR) await pg.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); };
const open = async (query, opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: opts.w || 1280, height: 844 }, colorScheme: opts.dark ? 'dark' : 'light' });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(query + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + query, { waitUntil: 'load' });
  await pg.waitForFunction(() => document.querySelectorAll('.prop-card').length > 0 || document.querySelector('#dashStats'), null, { timeout: 20000 });
  await pg.waitForTimeout(800);
  return pg;
};
const click = (pg, sel) => pg.evaluate(s => document.querySelector(s).click(), sel);
const alerts = async pg => { await click(pg, '#alertsMenuItem'); await pg.waitForSelector('#alertPrefs'); };
const closeAll = pg => pg.keyboard.press('Escape');
const saveSearch = async (pg, name) => {
  await click(pg, '#navSavedSearchesBtn');
  await pg.fill('#saveSearchName', name);
  await pg.click('#saveSearchSubmit');
  await pg.waitForTimeout(400);
};

for (const [label, query] of [['withoutMigration', ''], ['switchOff', '?ssemail=off'], ['testNotAdmin', '?ssemail=test']]) {
  const pg = await open(query);
  await alerts(pg);
  check(label + 'NotOffered', await pg.locator('#prefEmailMatches, #prefEmailChanges, #prefEmailOften').count() === 0);
  check(label + 'SaysNotAvailable', (await pg.locator('#alertsBody').innerText()).includes(OFF));
  await closeAll(pg);
  await saveSearch(pg, 'Quiet');
  check(label + 'NoOffer', await pg.locator('#ssEmailOffer').count() === 0);
}
for (const o of [{ w: 1280 }, { w: 390, dark: true }]) {
  const tag = o.w === 390 ? 'Phone' : '';
  const pg = await open(o.w === 390 ? '?ssemail=on' : '?ssemail=test&ssadmin=1', o);
  await saveSearch(pg, 'Offer <b>me</b>');
  check('offerAfterSaving' + tag, /at most once a day/i.test(await pg.locator('#ssEmailOffer').innerText()));
  check('offerHasFocus' + tag, await pg.evaluate(() => document.activeElement.id) === 'ssEmailYes', await pg.evaluate(() => document.activeElement.id));
  check('noSidewaysScroll' + tag, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const h = await pg.locator('#ssEmailYes').evaluate(e => e.getBoundingClientRect().height);
  check('offerTapTarget' + tag, h >= (o.w === 390 ? 44 : 32), h);
  await shot(pg, 'offer' + tag);
  await pg.keyboard.press('Enter');
  await pg.waitForTimeout(400);
  check('offerAccepted' + tag, (await pg.locator('#ssEmailOffer').innerText()).startsWith('New matches for "Offer <b>me</b>" will be e-mailed'), await pg.locator('#ssEmailOffer').innerText());
  await closeAll(pg);
  await alerts(pg);
  check('choiceShown' + tag, await pg.locator('#prefEmailMatches').isChecked() && !(await pg.locator('#alertsBody').innerText()).includes(OFF));
  await shot(pg, 'alerts' + tag);
  await pg.locator('#prefSavedSearch').uncheck();
  await pg.waitForTimeout(200);
  check('noMatchesNoEmail' + tag, await pg.locator('#prefEmailMatches').isDisabled());
  await pg.locator('#prefSavedSearch').check();
  await pg.waitForTimeout(200);
  await pg.locator('#prefEmailMatches').uncheck();
  await pg.waitForTimeout(200);
  await closeAll(pg);
  await alerts(pg);
  check('turnedOffAgain' + tag, !(await pg.locator('#prefEmailMatches').isChecked()) && await pg.locator('#prefEmailMatches').isEnabled());
  await closeAll(pg);
  await saveSearch(pg, 'Second');
  await pg.click('#ssEmailNo');
  await pg.waitForTimeout(200);
  check('noThanksCloses' + tag, await pg.locator('#ssEmailOffer').count() === 0);
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
