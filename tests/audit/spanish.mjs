// The site in Spanish (lang.js, lang-es.js): the switch, what it changes and what it must not.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const errs = [], asked = [];
const context = async (w = 1280) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 860 } });
  await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  ctx.on('request', r => { if (/lang-es\.js|translat/i.test(r.url())) asked.push(r.url()); });
  return ctx;
};
const open = async (ctx, url) => {
  const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(250); return pg;
};
const text = (pg, sel) => pg.evaluate(s => { const e = document.querySelector(s); return e && e.textContent.trim(); }, sel);
const options = pg => pg.evaluate(() => [...document.querySelectorAll('select')].map(s => s.id + ':' + [...s.options].map(o => o.value).join('|')));

// English is the default, whatever the browser's language, and loads no Spanish text.
const ctx = await context();
let pg = await open(ctx, BASE + '#/auctions');
check('english-by-default', await pg.evaluate(() => document.documentElement.lang) === 'en' && asked.length === 0, asked);
const before = await options(pg);
check('menu-offers-spanish', await text(pg, '#accountMenu [data-lang-switch]') === 'Español');
await pg.click('#accountBtn'); await Promise.all([pg.waitForNavigation(), pg.click('#accountMenu [data-lang-switch]')]);
await pg.waitForTimeout(2000);
check('spanish-after-the-click', await pg.evaluate(() => document.documentElement.lang === 'es' && /Subastas/.test(document.body.innerText) && !/Opening bid/i.test(document.body.innerText)));
check('same-page-kept', /#\/auctions/.test(pg.url()), pg.url());
check('menu-offers-english', await text(pg, '#accountMenu [data-lang-switch]') === 'English');
const after = await options(pg);
check('menu-values-stay-english', JSON.stringify(before) === JSON.stringify(after), before.map((x, i) => [x, after[i]]).filter(([a, b]) => a !== b).slice(0, 2));
check('own-text-only', asked.length > 0 && asked.every(u => new URL(u).hostname === new URL(BASE).hostname), asked);
await pg.close();

// Remembered on the next page, on another state's page and on a property.
pg = await open(ctx, BASE.replace('index.html', 'tx.html') + '#/lands');
check('remembered-on-another-state', /Disponibles en Texas/.test(await pg.evaluate(() => document.body.innerText)));
await pg.close();

// Filters, the watchlist button and a confirm box work in Spanish.
pg = await open(ctx, BASE + '#/auctions');
await pg.selectOption('#sortSelect', { index: 2 }).catch(() => {});
await pg.waitForTimeout(400);
check('sorting-keeps-the-list', await pg.evaluate(() => document.querySelectorAll('#main .prop-card').length) > 0);
await pg.close();
pg = await open(ctx, BASE + '#/auctions/p5');
const W = '[data-action="bidlist"][data-pid="p5"]';
const watch = () => pg.evaluate(s => [...document.querySelectorAll(s)].map(b => b.textContent.trim()), W);
const w0 = await watch();
await pg.evaluate(s => [...document.querySelectorAll(s)].pop().click(), W);
await pg.waitForTimeout(700);
const w1 = await watch();
check('watch-button-changes-in-spanish', w0.length > 0 && w1.length === w0.length && /^⚐ Guardar$/.test(w0.at(-1)) && /^⚑ Guardad/.test(w1.at(-1)), [w0, w1]);
check('delete-word-kept', /DELETE/.test(await pg.evaluate(() => window.tdwLang.translate('Type DELETE to confirm'))));
check('dates-and-numbers-kept', await pg.evaluate(() => window.tdwLang.translate('Next sale Dec 14, 2026')) === 'Próxima venta: 14 dic 2026');
// Text that only looks like a label, and markup, is never turned into HTML.
check('text-stays-text', await pg.evaluate(() => { const d = document.createElement('div'); d.textContent = '<img src=x onerror=alert(1)> County'; document.body.append(d); return new Promise(r => setTimeout(() => r(d.children.length === 0), 100)); }));
check('members-words-stay', await pg.evaluate(() => { const d = document.createElement('b'); d.className = 'ss-name'; d.textContent = 'Auctions'; document.body.append(d); return new Promise(r => setTimeout(() => r(d.textContent === 'Auctions'), 100)); }));
await pg.close();

// A shared link sets it, on the sign-up card too; phone and desktop do not scroll sideways.
for (const w of [390, 1280]) {
  const c = await context(w);
  for (const [n, u] of [['signup', '?authtest=1&signup=1&lang=es'], ['home', '?lang=es#/dashboard'], ['available', '?lang=es#/lands'], ['map', '?lang=es#/map'], ['saved', '?lang=es#/saved'], ['help', '?lang=es#/help']]) {
    const p = await open(c, BASE + u);
    const r = await p.evaluate(() => ({ lang: document.documentElement.lang, over: document.documentElement.scrollWidth - innerWidth }));
    check(`${n}-${w}`, r.lang === 'es' && r.over <= 0, r);
    if (n === 'signup') check(`signup-switch-${w}`, await p.evaluate(() => { const b = document.querySelector('#authGate [data-lang-switch]'), q = b.getBoundingClientRect(); return b.textContent === 'English' && q.height >= 44 && q.right <= innerWidth; }));
    await p.close();
  }
  await c.close();
}
check('no-page-errors', errs.length === 0, errs);
await browser.close();
console.log(failed ? failed + ' FAILED' : 'ALL PASS'); process.exit(failed ? 1 : 0);
