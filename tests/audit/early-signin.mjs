// The sign-in card is shown by boot.js before app.js loads (2026-12-26, search visibility).
// A first-time visitor (and a search engine) used to see a blank page until app.js (about 500 KB) said
// there was no session. Here app.js is held back for six seconds, as on a slow phone.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];

{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
  await ctx.route(/\/app\.js(\?|$)/, async route => { await new Promise(r => setTimeout(r, 6000)); await route.continue(); });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(e.message));
  const t0 = Date.now();
  await pg.goto(BASE, { waitUntil: 'commit' });
  const shown = await pg.waitForSelector('#authGate:not([hidden])', { timeout: 5000 }).then(() => true, () => false);
  check('cardShownBeforeAppJs', shown && Date.now() - t0 < 5000, Date.now() - t0);
  check('cardMarkedEarly', await pg.evaluate(() => document.getElementById('authGate').hasAttribute('data-early')), null);
  await pg.evaluate(() => document.getElementById('authForm').requestSubmit());
  await pg.waitForTimeout(300);
  check('earlySubmitSendsNothingInTheAddress', !pg.url().includes('?') && !pg.url().includes('password'), pg.url());
  const took = await pg.waitForFunction(() => !document.getElementById('authGate').hasAttribute('data-early'), null, { timeout: 30000 }).then(() => true, () => false);
  check('appJsTakesTheCardOver', took, null);
  await pg.waitForTimeout(1000);
  // app.js decides from here: the sign-in card, the pending screen or the app (the test fixture may sign in).
  const screens = await pg.evaluate(() => ['authGate', 'pendingGate', 'app'].filter(id => { const e = document.getElementById(id); return e && !e.hidden; }));
  check('appJsShowsOneScreen', screens.length === 1, screens);
  check('noBootFailurePanel', !(await pg.$('#bootFailure')), null);
  await ctx.close();
}

// A sign-in callback in the address is left to app.js: no early card.
{
  const ctx = await b.newContext();
  await ctx.route(/\/app\.js(\?|$)/, async route => { await new Promise(r => setTimeout(r, 3000)); await route.continue(); });
  const pg = await ctx.newPage();
  await pg.goto(BASE + '?token_hash=abc&type=recovery', { waitUntil: 'domcontentloaded' }).catch(() => {});
  check('noEarlyCardOnASignInCallback', await pg.evaluate(() => { const g = document.getElementById('authGate'); return !g || !g.hasAttribute('data-early'); }), null);
  await ctx.close();
}

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
