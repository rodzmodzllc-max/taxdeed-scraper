// "Want to know when something new is listed in <county>?" on the list, and the slogan (2026-12-15).
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch(); const errs = [];
for (const w of [390, 1280]) for (const look of ['', 'look=merged&']) {
  const ctx = await browser.newContext({ viewport: { width: w, height: 860 } });
  await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  const open = async q => { const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); await p.goto(BASE + q, { waitUntil: 'load' }); await p.waitForTimeout(1800);
    await p.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); }); await p.waitForTimeout(250); return p; };
  const tag = `${w}${look ? '-merged' : ''}`, pg = await open('?' + look + '#/auctions');
  const seen = p => p.evaluate(() => { const b = document.getElementById('watchHere'); return b && b.getClientRects().length ? b.innerText.replace(/\s+/g, ' ') : ''; });
  check('nothing-before-a-county-' + tag, await seen(pg) === '', await seen(pg));
  await pg.selectOption('#countyQuick', 'Alachua'); await pg.waitForTimeout(500);
  const q = await seen(pg), box = await pg.evaluate(() => { const r = document.querySelector('#watchHereYes')?.getBoundingClientRect(); return { h: r && r.height, over: document.documentElement.scrollWidth - innerWidth }; });
  check('asked-for-the-county-' + tag, /something new is listed in Alachua County, FL\?/.test(q) && box.h >= 44 && box.over <= 0, [q, box]);
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/watch-${tag}.png` });
  const before = await pg.evaluate(() => document.querySelectorAll('#main .prop-card, #xpStage [data-pid]').length);
  await pg.click('#watchHereYes'); await pg.waitForTimeout(600);
  check('one-tap-saves-it-' + tag, /We are watching Alachua County, FL for you/.test(await seen(pg)), await seen(pg));
  check('list-unchanged-' + tag, await pg.evaluate(() => document.querySelectorAll('#main .prop-card, #xpStage [data-pid]').length) === before, before);
  await pg.click('#watchHereSaved'); await pg.waitForTimeout(400);
  check('it-is-in-saved-searches-' + tag, /Alachua County, FL: Auctions/.test(await pg.evaluate(() => document.getElementById('savedSearchList').innerText)));
  await pg.close();
  const p2 = await open('?' + look + '#/lands');
  await p2.selectOption('#countyQuick', 'Alachua').catch(() => {}); await p2.waitForTimeout(400);
  if (await seen(p2)) { await p2.click('#watchHereNo'); await p2.waitForTimeout(200);
    check('not-now-hides-it-' + tag, await seen(p2) === '');
    await p2.reload(); await p2.waitForTimeout(1800); await p2.selectOption('#countyQuick', 'Alachua').catch(() => {}); await p2.waitForTimeout(400);
    check('not-now-is-kept-' + tag, await seen(p2) === '', await seen(p2)); } else check('asked-on-available-too-' + tag, false, 'nothing shown');
  await p2.close();
  const p3 = await open('?authtest=1'); const t = await p3.evaluate(() => document.getElementById('authGate').innerText);
  check('slogan-on-the-front-page-' + tag, /Every county tax sale list, verified, in one search/i.test(t), t.slice(0, 200));
  if (process.env.SHOT && !look) await p3.screenshot({ path: `${process.env.SHOT}/front-${w}.png` });
  await ctx.close();
}
check('no-page-errors', errs.length === 0, errs);
await browser.close(); console.log(failed ? failed + ' FAILED' : 'ALL PASS'); process.exit(failed ? 1 : 0);
