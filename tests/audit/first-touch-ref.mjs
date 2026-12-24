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
  if (ref) await ctx.addInitScript(r => { localStorage.setItem('tdw_ref_v1', JSON.stringify({ ref: r, at: new Date().toISOString() })); }, ref);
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

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
