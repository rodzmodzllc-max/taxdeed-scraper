// 2026-11-30. (1) A visitor's first ?ref= code is kept in the browser and
// reported in the admin Users & usage view ("Where accounts came from").
// (2) Needs attention folds one source failing the same way in 3+ counties
// into one row (stub ?attngroup=1: LienHub 403 in three FL counties).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const ctx = await b.newContext({ viewport: { width: 1280, height: 900 } });
const page = async path => {
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2000);
  return pg;
};

{
  const pg = await page('index.html?ref=FB-FlLand');
  check('refKeptLowercase', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'fb-flland');
  await pg.goto(root + 'index.html?ref=fb-other', { waitUntil: 'networkidle' });
  check('firstTouchWins', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'fb-flland');
  await pg.evaluate(() => localStorage.removeItem('tdw_ref_v1'));
  await pg.goto(root + 'index.html?ref=<script>', { waitUntil: 'networkidle' });
  check('badRefIgnored', (await pg.evaluate(() => localStorage.getItem('tdw_ref_v1'))) === null);
  await pg.close();
}
{
  const pg = await page('admin.html?profile=admin&usage=demo');
  await pg.click('#adminTabs [data-tab="usage"]').catch(() => {});
  await pg.waitForTimeout(500);
  const r = await pg.evaluate(() => { const li = document.querySelector('#adminUsageSources li[data-ref="fb-flland"]'); return li ? li.textContent : null; });
  check('usageShowsSource', !!r && /fb-flland/.test(r) && /^fb-flland1 · 1 active · 1 back/.test(r.replace(/\s+/g, ' ').replace('fb-flland ', 'fb-flland')), r);
  await pg.close();
}
const attnCount = async path => {
  const pg = await page(path);
  await pg.click('#adminTabs [data-tab="attention"]').catch(() => {});
  await pg.waitForTimeout(800);
  const n = await pg.evaluate(() => Number((document.getElementById('adminAttentionLabel').textContent.match(/\((\d+)\)/) || [])[1]));
  await pg.close();
  return n;
};
const baseline = await attnCount('admin.html?profile=admin');
{
  const pg = await page('admin.html?profile=admin&attngroup=1');
  await pg.click('#adminTabs [data-tab="attention"]').catch(() => {});
  await pg.waitForTimeout(800);
  const r = await pg.evaluate(() => ({
    lien: [...document.querySelectorAll('#adminAttentionList .attn-row[data-source="fl_lienhub_certificates"]')].map(e => e.textContent),
    head: document.getElementById('adminAttentionLabel').textContent }));
  check('repeatsFoldIntoOneRow', r.lien.length === 1 && /3 counties, FL/.test(r.lien[0]) && /in 3 counties: Alachua, Baker, Clay/.test(r.lien[0]), r);
  check('headCountsTheFoldedRowOnce', r.head === `Needs attention (${baseline + 1})`, { head: r.head, baseline });
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
