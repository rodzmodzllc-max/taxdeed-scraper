// First-touch ref and sign-up form opens (marketing plan, 2026-12-24; migration 071).
// The ref boot.js kept from the visitor's first ?ref= is sent once with "Create account"
// (record_signup_open) and saved on the account once after sign-in (set_my_first_ref).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(q, ref) {
  const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
  if (ref) await ctx.addInitScript(r => { localStorage.setItem('tdw_ref_v1', JSON.stringify({ ref: r, at: new Date().toISOString(), page: '/guides/fl/' })); }, ref);
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(q + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + q, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const calls = (pg, fn) => pg.evaluate(f => (window.__stubRpcCalls || []).filter(c => c.fn === f).map(c => c.args), fn);

// Signed out, came from a Facebook reel, opens Create account twice: one call, with the ref.
let pg = await open('?stubauth=1', 'fb-reel3');
await pg.click('.auth-tab[aria-pressed="false"]');
await pg.waitForTimeout(200);
await pg.click('.auth-tab[aria-pressed="false"]'); await pg.click('.auth-tab[aria-pressed="false"]');
await pg.waitForTimeout(300);
let c = await calls(pg, 'record_signup_open');
check('signupOpenRecordedOncePerTab', c.length === 1 && c[0].p_ref === 'fb-reel3', c);
await pg.close();

// No ref: the open is still counted, with no ref.
pg = await open('?stubauth=1');
await pg.click('.auth-tab[aria-pressed="false"]');
await pg.waitForTimeout(300);
c = await calls(pg, 'record_signup_open');
check('signupOpenWithoutRef', c.length === 1 && c[0].p_ref === null, c);
await pg.close();

// Signed in with a kept ref: saved on the account once.
pg = await open('', 'yt-reel1');
c = await calls(pg, 'set_my_first_ref');
check('firstRefSavedOnTheAccount', c.length === 1 && c[0].p_ref === 'yt-reel1', c);
await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForTimeout(2000);
c = await calls(pg, 'set_my_first_ref');
check('firstRefSentOncePerAccount', c.length === 0, c);
await pg.close();

// 2026-12-30: a save the server did not answer is tried again on the next visit.
pg = await open('?firstreffail=1', 'fb-group-flli');
c = await calls(pg, 'set_my_first_ref');
check('failedSaveCalled', c.length === 1 && c[0].p_ref === 'fb-group-flli', c);
check('failedSaveNotMarkedSent', await pg.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('tdw_first_ref_sent:')).length === 0), null);
await pg.goto(BASE, { waitUntil: 'networkidle' }); await pg.waitForTimeout(2000);
c = await calls(pg, 'set_my_first_ref');
check('failedSaveRetriedNextVisit', c.length === 1 && c[0].p_ref === 'fb-group-flli', c);
await pg.reload({ waitUntil: 'networkidle' }); await pg.waitForTimeout(2000);
c = await calls(pg, 'set_my_first_ref');
check('savedOnceAfterRetry', c.length === 0, c);
await pg.close();

// boot.js keeps the first ref with its landing page and time; a later ref never replaces it.
pg = await open('?stubauth=1&ref=FB-R47');
let kept = await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1') || 'null'));
check('bootKeepsRefPageAndTime', kept && kept.ref === 'fb-r47' && /index\.html$|^\/$/.test(kept.page) && !isNaN(Date.parse(kept.at)), kept);
await pg.goto(BASE + '?stubauth=1&ref=yt-later', { waitUntil: 'networkidle' });
kept = await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1') || 'null'));
check('firstTouchWins', kept && kept.ref === 'fb-r47', kept);
await pg.close();

// The e-mail sign-up carries the ref, landing page and first-seen time to the account (user_metadata).
pg = await open('?stubauth=1&selfsignup=1', 'fb-r47');
await pg.click('.auth-tab[aria-pressed="false"]');
await pg.fill('#firstName', 'Pat'); await pg.fill('#lastName', 'Example');
await pg.fill('#email', 'ref-client@example.com'); await pg.fill('#password', 'fixture-client-pass'); await pg.fill('#passwordConfirm', 'fixture-client-pass');
await pg.click('#signInBtn'); await pg.waitForTimeout(1200);
const fn = await pg.evaluate(() => (window.__stubFnCalls || []).filter(x => x.name === 'self-signup').map(x => x.fields));
check('signupSendsFirstTouch', fn.length === 1 && ['first_ref', 'first_ref_page', 'first_ref_seen_at'].every(f => fn[0].includes(f)), fn);
await pg.close();

// No ref kept: the sign-up sends the same fields as before.
pg = await open('?stubauth=1&selfsignup=1');
await pg.click('.auth-tab[aria-pressed="false"]');
await pg.fill('#firstName', 'Pat'); await pg.fill('#lastName', 'Example');
await pg.fill('#email', 'noref-client@example.com'); await pg.fill('#password', 'fixture-client-pass'); await pg.fill('#passwordConfirm', 'fixture-client-pass');
await pg.click('#signInBtn'); await pg.waitForTimeout(1200);
const fn2 = await pg.evaluate(() => (window.__stubFnCalls || []).filter(x => x.name === 'self-signup').map(x => x.fields));
check('signupWithoutRefUnchanged', fn2.length === 1 && !fn2[0].some(f => f.startsWith('first_ref')), fn2);
await pg.close();

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
