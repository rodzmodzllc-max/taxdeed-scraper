// 2026-12-07. The signed-out listings pages: cards drawn from the published
// sample, values as text, passed sales left out, no sideways scroll on a
// phone; a utm link and a guide link are kept as the visitor's source; and
// "Create a free account" opens the create form.
import { chromium } from 'playwright';
import fs from 'fs';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const L = (o = {}) => ({ ledger: 'available', county: 'Leon', address: '1 TEST ST', url: 'https://example.gov/a', amount: 2500, amount_label: 'Opening bid', read_on: day(-1), ...o });
const DOC = { generated_at: new Date().toISOString(), states: {
  FL: { available: 189, auctions: 1869, listings: [L({ ledger: 'auction', sale_date: day(-3), county: 'PASSED SALE' }), L({ county: '<img src=x onerror=window.__x=1>' })] },
  LA: { available: 4520, auctions: 0, listings: [L({ county: 'East Baton Rouge', dated_list: true, amount: undefined, list_as_of: '2026-05-06' })] },
  MI: { available: 400, auctions: 30, listings: [...Array(6)].map((_, i) => L({ ledger: 'auction', sale_date: day(9), address: 'A' + i })).concat([...Array(6)].map((_, i) => L({ address: 'B' + i }))) },
  WY: { available: 0, auctions: 0, listings: [] } } };
const group = (total, listings) => ({ total, counties: 3, listings });
const caps = { 1000: { amounts: group(40, [L({ state: 'OK', county: 'Oklahoma', amount: 245, amount_label: 'Published amount' })]),
  bids: group(7, [L({ state: 'FL', ledger: 'auction', sale_date: day(9), amount: 900 }), L({ state: 'FL', ledger: 'auction', sale_date: day(-3), county: 'PASSED SALE' })]) },
  5000: { amounts: group(40, [...Array(2)].map(() => L({ state: 'OK', amount_label: 'Published amount' }))), bids: group(9, [...Array(5)].map(() => L({ state: 'OK' }))) } };
const UNDER = n => ({ generated_at: new Date(Date.now() - n * 864e5).toISOString(), caps });
const SOLD = { generated_at: new Date().toISOString(), state: 'FL', sales: 22, min_sales: 10, from: '2026-09-29', to: '2026-12-02',
  counties: [{ county: 'Bay', sales: 17, from: '2026-09-29', to: '2026-12-01', median_opening_bid: 4128, median_sold_price: 10100, median_sold_to_opening: 1.6 }],
  too_few: [{ county: 'Lake', sales: 5 }] };
// The sold-price page is switched off, so it is drawn from its builder and not from a served file.
const py = process.env.PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const soldHtml = execFileSync(py, ['-c', 'import sys; sys.path.insert(0, sys.argv[1]); import build_public_listings_pages as b; sys.stdout.buffer.write(b.sold_page().encode())',
  fileURLToPath(new URL('../../scripts', import.meta.url))]).toString();
const CAL = n => ({ generated_at: new Date(Date.now() - n * 864e5).toISOString(), sales: [
  { date: day(-3), state: 'FL', county: 'Passed', properties: 4 },
  { date: day(5), state: 'FL', county: 'Bay', properties: 1, url: 'https://example.gov/sale' },
  { date: day(40), state: 'CO', county: 'Morgan', properties: 12, url: 'javascript:alert(1)' }] });
const NEW = n => ({ generated_at: new Date(Date.now() - n * 864e5).toISOString(), since: day(-7), states: {
  TX: { total: 60, members_only: 40, counties: [...Array(10)].map((_, i) => ({ county: i ? 'County' + i : '<img src=x onerror=window.__x=1>', available: 1, auctions: 1 })) },
  PA: { total: 538, members_only: 0, counties: [{ county: 'Erie', available: 538, auctions: 0, added: true }] } } });
// Under half the county's value (2026-12-24): a count and the matching sample, each with its share; never the value itself.
const HALF = n => ({ generated_at: new Date(Date.now() - n * 864e5).toISOString(), share: 0.5, min_value: 1000, total: 3193, counties: 61, states: 9,
  listings: [L({ state: 'FL', ledger: 'auction', sale_date: day(9), amount: 900, pct: 9 }), L({ state: 'FL', county: 'Second FL' }), L({ state: 'TX', county: '<img src=x onerror=window.__x=1>', pct: 40, amount_label: 'Purchase price' })] });
const errors = [];
const open = async (path, opts = {}) => {
  const ctx = await b.newContext({ viewport: { width: opts.w || 1280, height: 850 } });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.request().url().includes('/public-listings/')
    ? (opts.down ? r.abort() : r.fulfill({ json: r.request().url().includes('/new-v1.json') ? NEW(opts.age || 0) : r.request().url().includes('/calendar-v1.json') ? CAL(opts.age || 0) : r.request().url().includes('/under-v1.json') ? UNDER(opts.age || 0) : r.request().url().includes('/half-v1.json') ? HALF(opts.age || 0) : r.request().url().includes('/fl-sold-prices-v1.json') ? SOLD : DOC, headers: { 'access-control-allow-origin': '*' } })) : r.abort());
  await pg.route('**/listings/florida-sold-prices.html', r => r.fulfill({ contentType: 'text/html', body: soldHtml }));
  await pg.goto(root + path, { waitUntil: 'load' });
  await pg.waitForTimeout(opts.wait || 600);
  return pg;
};
if (!fs.existsSync(new URL('../../listings/index.html', import.meta.url))) { console.log('FAIL listings pages missing'); process.exit(1); }
for (const w of [390, 1280]) {
  const pg = await open('listings/new-this-week.html', { w });
  const t = await pg.locator('main').innerText();
  check('newCountsByState-' + w, /598 new properties in 2 states/.test(t) && t.indexOf('Pennsylvania') < t.indexOf('Texas') && /County added to TAXACQ this week/.test(t) && /40 more inside a free account/.test(t), t.slice(0, 500));
  check('newShowsEight-' + w, await pg.locator('.l-new li.l-more:visible').count() === 0);
  await pg.click('.l-all'); check('newShowAll-' + w, await pg.locator('.l-new li.l-more:visible').count() === 2);
  check('newIsText-' + w, !(await pg.evaluate(() => window.__x)) && await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.SHOT) await pg.screenshot({ path: `${process.env.SHOT}/new-${w}.png` });
  await pg.context().close();
}
{
  const pg = await open('listings/new-this-week.html', { age: 5 });
  check('newOldFileNotShown', /not been updated since/.test(await pg.locator('#listings').innerText()));
  await pg.context().close();
  const es = await open('listings/new-this-week.html?lang=es', { wait: 1500 });
  const t = await es.locator('main').innerText();
  check('newInSpanish', /propiedades nuevas en 2 estados/.test(t) && /Condado agregado a TAXACQ/.test(t) && !/new propert|going to auction|free account/i.test(t), t.slice(0, 700));
  await es.context().close();
}
{
  const pg = await open('listings/fl.html');
  const text = await pg.locator('#listings').innerText();
  check('cardsDrawn', await pg.locator('.l-card').count() === 1, await pg.locator('.l-card').count());
  check('passedSaleHidden', !text.includes('PASSED SALE'));
  check('valuesAreText', text.includes('<img src=x') && !(await pg.evaluate(() => window.__x)));
  // An older file still carries them; the page never shows the address or the official link.
  check('addressAndOfficialLinkNeedAnAccount', !text.includes('1 TEST ST') && !(await pg.locator('main').innerHTML()).includes('example.gov')
    && (await pg.locator('.l-link').evaluateAll(a => a.map(x => x.getAttribute('href')))).join() === '/?signup=1&ref=listings-fl', text);
  check('amountNamed', text.includes('Opening bid') && text.includes('$2,500'));
  check('countLine', (await pg.locator('#lCount').innerText()).startsWith('1,869 properties going to auction and 189 properties on available lists in Florida'), await pg.locator('#lCount').innerText());
}
{
  const pg = await open('listings/index.html?utm_source=Facebook&utm_medium=organic&utm_campaign=dec26_dyk1', { w: 375 });
  check('indexStates', (await pg.locator('.l-card h2').allInnerTexts()).join() === 'Florida,Louisiana,Michigan', await pg.locator('.l-card h2').allInnerTexts());
  check('parishAndNoPrice', /East Baton Rouge Parish, LA[\s\S]*No price published/.test(await pg.locator('#listings').innerText()));
  check('datedListNotCalledAvailable', (await pg.locator('.l-card').nth(1).innerText()).includes('4,520 properties on the adjudicated property list'));
  check('noSidewaysScroll', await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  check('utmKept', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'facebook-dec26_dyk1');
}
{
  // An older file with 12 for a state still shows 1, and the way to the rest is an account.
  const pg = await open('listings/mi.html');
  check('onePerState', await pg.locator('.l-card').count() === 1 && (await pg.locator('#lCount').innerText()).includes('Here is one of them'), await pg.locator('#lCount').innerText());
  const ix = await open('listings/index.html');
  check('onePerStateOnIndex', await ix.locator('.l-card').count() === 3);
  check('restNeedsAnAccount', (await ix.locator('.l-link').evaluateAll(a => a.map(x => x.getAttribute('href')))).join() === '/?signup=1&ref=listings-fl,/la?signup=1&ref=listings-la,/mi?signup=1&ref=listings-mi');
  const un = await open('listings/5000-or-less.html');
  check('onePerStateUnder', await un.locator('.l-card').count() === 1, await un.locator('.l-card').count());
}
check('emptyStateSaysSo', (await (await open('listings/wy.html')).locator('#listings').innerText()).startsWith('No current Wyoming listings'));
check('failureSaysSo', (await (await open('listings/tx.html', { down: true })).locator('#listings').innerText()).startsWith('The listings could not be loaded'));
for (const w of [1280, 390]) {
  const pg = await open('listings/1000-or-less.html', { w });
  const count = await pg.locator('#lCount').innerText(), secs = await pg.locator('.l-state').allInnerTexts();
  check('underCount' + w, count.startsWith('47 listings match $1,000 or less, counted ') && count.includes('a sample of 2 from 2 states') && count.includes('Sign up free'), count);
  check('underBidsApart' + w, secs.length === 2 && secs[0].includes('$245') && !secs[0].includes('Opening bid') && secs[1].includes('Opening bid') && secs[1].includes('Not a price'), secs);
  check('underPassedHidden' + w, !secs.join().includes('PASSED SALE'));
  check('underNoSidewaysScroll' + w, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  const s = await open('listings/florida-sold-prices.html', { w });
  const t = await s.locator('main').innerText();
  check('soldFigures' + w, /Bay[\s\S]*17[\s\S]*\$4,128[\s\S]*\$10,100[\s\S]*1\.6 times/.test(t) && t.includes('Lake: 5') && t.includes('22 sales in 2 Florida counties, held Sep 29, 2026 to Dec 2, 2026'), t);
  check('soldNoSidewaysScroll' + w, await s.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
for (const w of [1280, 390]) {
  const pg = await open('listings/sale-calendar.html', { w });
  const rows = await pg.locator('.l-cal li').allInnerTexts(), count = await pg.locator('#lCount').innerText();
  check('calendarRows' + w, rows.length === 2 && /Bay County, FL\s+1 property listed/.test(rows[0]) && /Morgan County, CO\s+12 properties listed/.test(rows[1]), rows);
  check('calendarCount' + w, count.startsWith('2 sale days in 2 counties, checked '), count);
  check('calendarOnlyHttps' + w, await pg.locator('.l-cal a').count() === 1);
  check('calendarNoSidewaysScroll' + w, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
check('calendarTooOldNotShown', (await (await open('listings/sale-calendar.html', { age: 8 })).locator('#listings').innerText()).startsWith('These dates have not been updated since'));
check('calendarFailureSaysSo', (await (await open('listings/sale-calendar.html', { down: true })).locator('#listings').innerText()).startsWith('The sale dates could not be loaded'));
check('underOldSaysSo', (await (await open('listings/1000-or-less.html', { age: 3 })).locator('#lCount').innerText()).includes('older than usual'));
check('underTooOldNotShown', (await (await open('listings/1000-or-less.html', { age: 8 })).locator('#listings').innerText()).startsWith('This list has not been updated since'));
check('underFailureSaysSo', (await (await open('listings/1000-or-less.html', { down: true })).locator('#listings').innerText()).startsWith('The listings could not be loaded'));
for (const w of [390, 1280]) {
  const pg = await open('listings/under-half.html', { w });
  const t = await pg.locator('main').innerText();
  check('halfCount-' + w, /3,193 properties open at under half the county's own value, in 61 counties/.test(t), t.slice(0, 400));
  check('halfOnePerState-' + w, await pg.locator('#listings .l-card').count() === 2);
  check('halfShare-' + w, (await pg.locator('#listings .l-share').allInnerTexts()).join('|') === "Opening amount: 9% of the county's value|40% of the county's value");
  check('halfSaysWhereBiddingStarts-' + w, t.includes('The opening amount is where bidding starts; the final price is set at the sale.'));
  check('halfIsText-' + w, !(await pg.evaluate(() => window.__x)) && await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
}
check('halfTooOldNotShown', (await (await open('listings/under-half.html', { age: 8 })).locator('#listings').innerText()).startsWith('This list has not been updated since'));
check('halfFailureSaysSo', (await (await open('listings/under-half.html', { down: true })).locator('#listings').innerText()).startsWith('The listings could not be loaded'));
check('soldFailureSaysSo', (await (await open('listings/florida-sold-prices.html', { down: true })).locator('#listings').innerText()).startsWith('The figures could not be loaded'));
{
  const pg = await open('guides/index.html?ref=fb-reel4');
  check('guideRefKept', (await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_ref_v1')).ref)) === 'fb-reel4');
}
{
  const pg = await open('index.html?authtest=1&signup=1', { wait: 2500 });
  check('signupOpensCreateForm', await pg.locator('#signInBtn').innerText().then(t => /create account/i.test(t)) && await pg.locator('#passwordConfirm').isVisible());
  // 2026-12-24: the home page hero's "Search properties" button is in the gate, hidden while the visitor is creating an account.
  check('noListingsLinkOnSignIn', await pg.locator('#authGate a[href*="/listings"]:visible').count() === 0);
}
// The moving preview on the sign-in page (2026-12-08): real priced examples, never an address.
{
  const states = Object.fromEntries(['FL', 'TX', 'OK', 'PA', 'MI'].map(s => [s, { listings: [L({ county: s === 'FL' ? '<img src=x onerror=window.__x=1>' : s + 'county' })] }]));
  states.LA = { listings: [L({ county: 'Dated', dated_list: true })] };
  states.AZ = { listings: [L({ county: 'Passed', ledger: 'auction', sale_date: day(-2) })] };
  const signIn = async (w, how, page = 'index.html') => {
    const pg = await (await b.newContext({ viewport: { width: w, height: 850 }, reducedMotion: 'no-preference' })).newPage();
    pg.on('pageerror', e => errors.push('preview: ' + e.message));
    await pg.route(/\/public-listings\//, r => how === 'down' ? r.abort() : r.fulfill({ json: { generated_at: new Date(Date.now() - (how === 'old' ? 9 : 0) * 864e5).toISOString(), states }, headers: { 'access-control-allow-origin': '*' } }));
    await pg.goto(root + page + '?authtest=1', { waitUntil: 'load' }); await pg.waitForTimeout(1500);
    return pg;
  };
  for (const page of ['index.html', 'tx.html', 'la.html']) {
    const pg = await signIn(390, '', page), text = await pg.locator('#authStrip').innerText();
    check('previewOnPhone ' + page, await pg.locator('#authStrip .ap-card').count() === 10 && await pg.locator('#authStrip').isVisible(), text);
    check('previewHasNoAddress ' + page, !/TEST ST|example\.gov|Dated|Passed/.test(await pg.locator('#authGate').innerHTML()) && !(await pg.evaluate(() => window.__x)));
    check('previewNoSidewaysScroll ' + page, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  }
  const pg = await signIn(390);
  const x = () => pg.evaluate(() => document.querySelector('#authStrip .ap-track').getBoundingClientRect().x);
  const a1 = await x(); await pg.waitForTimeout(400); check('previewMoves', await x() < a1);
  await pg.click('#authStrip .auth-motion'); const a2 = await x(); await pg.waitForTimeout(400);
  const a3 = await x(), word = await pg.locator('#authStrip .auth-motion').innerText();
  check('previewPauses', Math.abs(a3 - a2) < 1 && word === 'Play', [a2, a3, word]);
  const wide = await signIn(1280);
  check('previewOnDesktop', await wide.locator('.auth-preview .ap-col').count() === 3 && /Real properties/i.test(await wide.locator('.auth-preview-note').innerText()) && !(await wide.locator('#authStrip').isVisible()));
  for (const how of ['down', 'old']) {
    const ph = await signIn(390, how), dk = await signIn(1280, how);
    // 2026-12-14: no drawn sample in the static page - without fresh data nothing is drawn.
    check('previewGone ' + how, !(await ph.locator('#authStrip').isVisible()) && await dk.locator('.auth-preview .ap-card, .auth-preview-card').count() === 0
      && !(await dk.locator('.auth-preview-note').isVisible()) && !/Sample|Example|Illustrative/.test(await dk.locator('#authGate').innerText()));
  }
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
