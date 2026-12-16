// 2026-12-15: a first-time visitor lands on Create account; somebody who has
// signed in on this browser lands on Sign in; a password link is never touched.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const open = async (q, w, init) => {
  const ctx = await b.newContext({ viewport: { width: w, height: 800 } });
  await ctx.addInitScript(init || (() => {}));
  await ctx.route('**/config.js', async r => { const x = await r.fetch(); await r.fulfill({ response: x, body: (await x.text()) + ';window.TDW_CONFIG.newVisitorSignup=true;' }); });
  const pg = await ctx.newPage(); await pg.goto(BASE + q, { waitUntil: 'load' }); await pg.waitForTimeout(2000); return pg;
};
const mode = pg => pg.evaluate(() => document.querySelector('[data-auth-tab][aria-pressed="true"]')?.dataset.authTab);
for (const w of [390, 1366]) {
  const pg = await open('?stubauth=1', w);
  check('newVisitorCreates-' + w, await mode(pg) === 'signup', await mode(pg));
  const r = await pg.evaluate(() => ({ over: document.documentElement.scrollWidth - innerWidth, slogan: [...document.querySelectorAll('.auth-hook,.auth-visual-quote')].filter(e => e.offsetParent).length, gate: document.getElementById('authGate').innerText }));
  check('oneSloganOnePromise-' + w, r.over <= 0 && r.slogan === 1 && /Free during early access/.test(r.gate) && !/awaiting/i.test(r.gate), r);
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/first-${w}.png` });
  await pg.click('[data-auth-tab="signin"]'); check('canSwitchToSignIn-' + w, await mode(pg) === 'signin');
  await pg.context().close();
}
const back = await open('?stubauth=1', 390, () => { try { localStorage.setItem('tdw_signed_in_before', '1'); } catch { /* */ } });
check('returningSignsIn', await mode(back) === 'signin', await mode(back));
await b.close();
if (fail) process.exit(1);
console.log('ALL PASS');
