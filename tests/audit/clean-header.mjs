// 2026-12-15 (owner): the avatar is on screen at every laptop width, the Look
// switch lives in the avatar menu, and admin has its way back in the header.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = (process.env.BASE_URL || 'http://localhost:8934/index.html');
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const open = async (path, w) => { const pg = await (await b.newContext({ viewport: { width: w, height: 800 } })).newPage(); await pg.goto(root + path, { waitUntil: 'load' }); await pg.waitForTimeout(2200); return pg; };
for (const w of [1024, 1100, 1280, 1366, 1440, 1600]) for (const page of ['index', 'tx', 'sc']) {
  const pg = await open(page + '.html?profile=admin#/lands', w);
  // Production counts are five figures; the fixture's are one.
  const r = await pg.evaluate(() => { document.querySelectorAll('#hdrNav .nav-count').forEach(e => { e.textContent = '31,634'; });
    const box = [...document.querySelectorAll('.topbar button, .topbar select, .topbar input')].filter(e => e.getClientRects().length).map(e => ({ id: e.id || e.textContent.trim().slice(0, 12), ...(({ left, right }) => ({ left, right }))(e.getBoundingClientRect()) })).sort((x, y) => x.left - y.left);
    return { box, over: document.documentElement.scrollWidth - innerWidth, w: innerWidth }; });
  const a = r.box.find(x => x.id === 'accountBtn');
  check(`avatarOnScreen-${page}-${w}`, a && a.right <= r.w && r.over <= 0, r);
  check(`noOverlap-${page}-${w}`, r.box.every((x, i) => !i || x.left >= r.box[i - 1].right - 1), r.box);
  check(`noLookOrGuideInHeader-${page}-${w}`, !r.box.some(x => /lookBtn|hdrGuideBtn/.test(x.id)), r.box);
  await pg.context().close();
}
for (const w of [320, 390, 1366]) {
  const pg = await open('index.html?profile=admin#/lands', w);
  await pg.click('#accountBtn');
  await pg.click('[data-qm-look="merged"]'); await pg.waitForTimeout(900);
  const m = await pg.evaluate(() => ({ look: document.documentElement.dataset.look, open: !document.getElementById('accountMenu').hidden, on: document.querySelector('[data-qm-look="merged"]').getAttribute('aria-pressed') }));
  check('viewMerged-' + w, m.look === 'merged' && m.open && m.on === 'true', m);
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/menu-${w}.png` });
  await pg.click('[data-qm-look="classic"]'); await pg.waitForTimeout(500);
  check('viewClassic-' + w, await pg.evaluate(() => document.documentElement.dataset.look) === 'classic');
  await pg.context().close();
  const ad = await open('admin.html?profile=admin', w);
  await ad.evaluate(() => scrollTo(0, 1200)); await ad.waitForTimeout(200);
  const g = await ad.evaluate(() => { const r = document.getElementById('adminOpenApp').getBoundingClientRect(); return { r, hit: document.elementFromPoint(r.left + 10, r.top + 10)?.id, over: document.documentElement.scrollWidth - innerWidth }; });
  check('adminWayBackAlwaysThere-' + w, g.hit === 'adminOpenApp' && g.r.top >= 0 && g.over <= 0, g);
  if (process.env.SHOT) await ad.screenshot({ path: `${process.env.SHOT}/adm-${w}.png` });
  await ad.click('#adminOpenApp'); await ad.waitForTimeout(1000);
  check('adminBackOpensApp-' + w, /index\.html/.test(ad.url()), ad.url());
  await ad.context().close();
}
await b.close();
if (fail) process.exit(1);
console.log('ALL PASS');
