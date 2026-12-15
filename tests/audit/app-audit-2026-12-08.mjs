// The app audit of 2026-12-08: filters, price sorting, saved searches, search counts, the map's county.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const open = async (url, vp = { width: 1280, height: 900 }) => {
  const ctx = await browser.newContext({ viewport: vp });
  const pg = await ctx.newPage();
  pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  pg.missing = []; pg.on('response', r => { if (r.status() === 404 && /-(cities|zips)\.json/.test(r.url())) pg.missing.push(r.url()); });
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(300);
  return pg;
};
const cards = pg => pg.evaluate(() => [...document.querySelectorAll('#main .prop-card[data-pid], #main .prop-card[data-id]')].map(e => e.dataset.pid || e.dataset.id));
const set = (pg, id, v) => pg.evaluate(([id, v]) => { const e = document.getElementById(id); if (e.type === 'checkbox') e.checked = v; else e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); }, [id, v]);

// A filter set on Auctions does not go on filtering Available, where its control is not shown.
let pg = await open(BASE + '#/lands');
const lands = (await cards(pg)).length;
check('available-has-listings', lands > 0, lands);
await pg.evaluate(() => { location.hash = '#/auctions'; }); await pg.waitForTimeout(600);
await pg.click('#filtersToggle'); await pg.waitForTimeout(300);
const chips = await pg.evaluate(() => [...document.querySelectorAll('#typeChips [role=button], #typeChips .chip')].map(e => e.textContent.trim()));
check('unknown-kind-can-be-picked', chips.some(t => /^Unknown/.test(t)), chips);
await set(pg, 'saleFromFilter', '2031-01-01'); await set(pg, 'soonOnly', true); await pg.waitForTimeout(600);
check('sale-date-filter-works-on-auctions', (await cards(pg)).length === 0, await cards(pg));
await pg.evaluate(() => { location.hash = '#/lands'; }); await pg.waitForTimeout(900);
check('it-does-not-empty-available', (await cards(pg)).length === lands, (await cards(pg)).length);
await pg.evaluate(() => { location.hash = '#/auctions'; }); await pg.waitForTimeout(900);
check('and-it-is-off-on-return', (await cards(pg)).length > 0 && await pg.inputValue('#saleFromFilter') === '', null);

// Typing a highest price one key at a time leaves the lowest price alone; finishing settles it.
if (!await pg.isVisible('#bidMinInput')) { await pg.click('#filtersToggle'); await pg.waitForTimeout(400); }
await pg.fill('#bidMinInput', '2000'); await pg.press('#bidMinInput', 'Enter'); await pg.waitForTimeout(400);
await pg.click('#bidMaxInput');
for (const k of '9000') { await pg.keyboard.type(k); await pg.waitForTimeout(330); }
check('slow-typing-keeps-the-lowest-price', await pg.inputValue('#bidMinInput') === '2000' && await pg.inputValue('#bidMaxInput') === '9000', [await pg.inputValue('#bidMinInput'), await pg.inputValue('#bidMaxInput')]);
await pg.keyboard.press('Enter'); await pg.waitForTimeout(400);
await pg.fill('#bidMaxInput', '1000'); await pg.press('#bidMaxInput', 'Enter'); await pg.waitForTimeout(400);
check('a-finished-crossing-still-settles', await pg.inputValue('#bidMinInput') === '1000', await pg.inputValue('#bidMinInput'));
check('no-errors-filters', !pg.errs.length, pg.errs); await pg.context().close();

// Sorted by price, a listing with no published price comes last both ways.
pg = await open(BASE + '#/lands');
for (const by of ['bidAsc', 'bidDesc']) {
  await set(pg, 'sortBy', by); await pg.waitForTimeout(600);
  const priced = await pg.evaluate(() => [...document.querySelectorAll('#main .prop-card')].map(c => { const id = c.dataset.pid || c.dataset.id; const p = window.__tdwLastRender && (window.__tdwLastRender.rows || []).find(r => String(r.id) === String(id)); return p ? window.__tdwHasPublishedBid(p) : null; }).filter(v => v !== null));
  const firstBlank = priced.indexOf(false);
  check(by + '-unpriced-last', priced.length > 1 && (firstBlank === -1 || priced.slice(firstBlank).every(v => !v)), priced);
}
check('no-errors-sort', !pg.errs.length, pg.errs); await pg.context().close();

// The header search says how many the list will show, and the list shows that many.
pg = await open(BASE + '#/auctions');
for (const q of ['duval', 'under $9000', 'houses']) {
  await pg.fill('#globalSearchInput', ''); await pg.fill('#globalSearchInput', q); await pg.waitForTimeout(500);
  const all = await pg.evaluate(() => { const b = document.querySelector('#globalSearchResults .gs-all'); return b && b.textContent.trim(); });
  const n = all && Number((all.match(/(\d+)/) || [])[1]);
  if (!all) { check('search-count ' + q, false, all); continue; }
  await pg.click('#globalSearchResults .gs-all'); await pg.waitForTimeout(800);
  const got = await pg.evaluate(() => window.__tdwLastRender ? window.__tdwLastRender.rows.length : null);
  check('search-count ' + q, n === got, { all, got });
  await pg.evaluate(() => document.getElementById('resetBtn').click()); await pg.waitForTimeout(400);
}
check('no-errors-search', !pg.errs.length, pg.errs); await pg.context().close();

// A saved search keeps the kind of property, names what it leaves out, and "Show in list" shows exactly its matches.
pg = await open(BASE + '#/auctions');
await pg.click('#filtersToggle'); await pg.waitForTimeout(300);
for (const kind of ['Condo', 'Townhome', 'Mobile/Manuf.', 'Vacant Lot', 'Commercial', 'Unknown']) await pg.evaluate(k => document.querySelector(`#typeChips [data-value="${k}"]`).click(), kind);
await pg.waitForTimeout(400);
const houses = await pg.evaluate(() => window.__tdwLastRender.rows.length);
await set(pg, 'soonOnly', true); await pg.waitForTimeout(700);
if (await pg.isVisible('#filtersDone')) await pg.click('#filtersDone');
// 2026-12-09: Saved is in the header / bottom bar, not the avatar menu.
await pg.evaluate(() => [...document.querySelectorAll('[data-page="saved"]')].find(e => e.offsetParent).click()); await pg.waitForTimeout(500);
// 2026-12-14: Saved opens its Properties tab; saved searches sit on the Searches tab.
await pg.click('#savedTabs [data-saved-tab="saved"]'); await pg.waitForTimeout(500);
await pg.click('#pageSaved [data-goto="searches"]'); await pg.waitForTimeout(600);
const says = await pg.evaluate(() => ['saveSearchCriteria', 'saveSearchLeftOut'].map(i => (document.getElementById(i) || {}).textContent || ''));
check('saved-search-keeps-the-kind', /House/.test(says[0]) && /soon/.test(says[1]), says);
await pg.fill('#saveSearchName', 'Houses'); await pg.click('#saveSearchSubmit'); await pg.waitForTimeout(500);
const matching = Number((await pg.textContent('.saved-search .ss-count[data-k="matches"]')).match(/\d+/)[0]);
await pg.click('.saved-search [data-ss-apply]'); await pg.waitForTimeout(800);
const listed = await pg.evaluate(() => window.__tdwLastRender.rows.length);
check('show-in-list-shows-its-matches', houses > 0 && matching === houses && listed === matching, { houses, matching, listed });
check('no-errors-saved', !pg.errs.length, pg.errs); await pg.context().close();

// Map: "watchlist only" with nothing saved in the chosen county keeps the county.
pg = await open(BASE + '#/map');
const county = await pg.evaluate(() => [...document.querySelectorAll('#mapCountySelect option')].map(o => o.value).find(v => v !== 'ALL' && v !== 'Alachua'));
await pg.selectOption('#mapCountySelect', county); await pg.waitForTimeout(1200);
await pg.evaluate(() => document.getElementById('mapWatchlistOnly').click()); await pg.waitForTimeout(1500);
const map = await pg.evaluate(() => ({ county: document.getElementById('mapCountySelect').value, note: [...document.querySelectorAll('.strip-note')].map(e => e.textContent).join(' ') }));
check('map-keeps-the-county', map.county === county, map);
await pg.evaluate(() => document.getElementById('mapWatchlistOnly').click()); await pg.waitForTimeout(1200);
check('map-county-comes-back', await pg.inputValue('#mapCountySelect') === county && await pg.evaluate(() => document.querySelectorAll('.strip-card').length) > 0, null);
check('no-errors-map', !pg.errs.length, pg.errs); await pg.context().close();

// A state without city and ZIP files asks for none.
pg = await open(BASE.replace('index.html', 'tx.html') + '#/map');
check('no-missing-label-files', !pg.missing.length, pg.missing);
check('no-errors-texas', !pg.errs.length, pg.errs); await pg.context().close();

await browser.close();
console.log(failed ? failed + ' FAILED' : 'all passed');
process.exit(failed ? 1 : 0);
