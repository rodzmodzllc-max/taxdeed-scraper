// 2026-12-07. The signed-out listings pages: cards drawn from the published
// sample, values as text, passed sales left out, no sideways scroll on a
// phone; a utm link and a guide link are kept as the visitor's source; and
// "Create a free account" opens the create form.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const L = (o = {}) => ({ ledger: 'available', county: 'Leon', address: '1 TEST ST', url: 'https://example.gov/a', amount: 2500, amount_label: 'Opening bid', read_on: day(-1), ...o });
const DOC = { generated_at: new Date().toISOString(), states: {
  FL: { available: 189, auctions: 1869, listings: [L({ ledger: 'auction', sale_date: day(9), address: '<img src=x onerror=window.__x=1>' }), L({ ledger: 'auction', sale_date: day(-3), address: 'PASSED SALE' }), L(), L({ url: 'javascript:alert(1)', address: 'BAD LINK' })] },
  LA: { available: 4520, auctions: 0, listings: [L({ county: 'East Baton Rouge', dated_list: true, amount: undefined, list_as_of: '2026-05-06' })] },
  WY: { available: 0, auctions: 0, listings: [] } } };
const errors = [];
const open = async (path, opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: opts.w || 1280, height: 850 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.request().url().includes('/public-listings/')
    ? (opts.down ? r.abort() : r.fulfill({ json: DOC, headers: { 'access-control-allow-origin': '*' } })) : r.abort());
  await pg.goto(root + path, { waitUntil: 'load' });
  await pg.waitForTimeout(opts.wait || 600);
  return pg;
};
if (!fs.existsSync(new URL('../../listings/index.html', import.meta.url))) { console.log('FAIL listings pages missing'); process.exit(1); }
{
  const pg = await open('listings/fl.html');
  const text = await pg.locator('#listings').innerText();
  check('cardsDrawn', await pg.locator('.l-card').count() === 3, await pg.locator('.l-card').count());
  check('passedSaleHidden', !text.includes('PASSED SALE'));
  check('valuesAreText', text.includes('<img src=x') && !(await pg.evaluate(() => window.__x)));
  check('onlyHttpsLinks', (await pg.locator('.l-link').evaluateAll(a => a.map(x => x.href))).every(h => h.startsWith('https://')));
  check('amountNamed', text.includes('Opening bid') && text.includes('$2,500'));
  check('countLine', (await pg.locator('#lCount').innerText()).startsWith('1,869 properties going to auction and 189 properties on available lists in Florida'), await pg.locator('#lCount').innerText());
}
{
  const pg = await open('listings/index.html?utm_source=Facebook&utm_medium=organic&utm_campaign=dec26_dyk1', { w: 375 });
  check('indexStates', (await pg.locator('.l-state h2').allInnerTexts()).join() === 'Florida,Louisiana', await pg.locator('.l-state h2').allInnerTexts());
  check('parishAndNoPrice', /East Baton Rouge Parish, LA[\s\S]*No price published/.test(await pg.locator('#listings').innerText()));
  check('datedListNotCalledAvailable', (await pg.locator('.l-state').nth(1).innerText()).includes('4,520 properties on the adjudicated property list'));
  check('noSidewaysScroll', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check('utmKept', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'facebook-dec26_dyk1');
}
check('emptyStateSaysSo', (await (await open('listings/wy.html')).locator('#listings').innerText()).startsWith('No current Wyoming listings'));
check('failureSaysSo', (await (await open('listings/tx.html', { down: true })).locator('#listings').innerText()).startsWith('The listings could not be loaded'));
{
  const pg = await open('guides/index.html?ref=fb-reel4');
  check('guideRefKept', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'fb-reel4');
}
{
  const pg = await open('index.html?authtest=1&signup=1', { wait: 2500 });
  check('signupOpensCreateForm', await pg.locator('#signInBtn').innerText().then(t => /create account/i.test(t)) && await pg.locator('#passwordConfirm').isVisible());
  check('signInCardOffersListings', await pg.locator('a.auth-see-listings[href="/listings/"]').count() === 1);
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
