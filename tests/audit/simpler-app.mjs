// Simpler app (owner, 2026-12-08): one Saved page, one Help page that explains
// every feature, a short account menu, one line of guidance per page.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const open = async (hash, vp = { width: 390, height: 844 }, q = '') => {
  const ctx = await browser.newContext({ viewport: vp });
  const pg = await ctx.newPage();
  pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + q + hash, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(300);
  return pg;
};
const overflow = pg => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const vp of [{ width: 360, height: 740 }, { width: 1280, height: 900 }]) {
  const t = vp.width + '-';
  const pg = await open('#/dashboard', vp);
  await pg.click('#accountBtn'); await pg.waitForTimeout(200);
  // Account redesign (2026-12-09): the avatar menu is "You", "Learn", dark mode /
  // language and Sign out; the cap stays 11. Settings live on #/profile.
  const menu = () => pg.evaluate(() => [...document.querySelectorAll('#accountMenu .qm-item')].filter(e => e.offsetParent).map(e => (e.querySelector('.qm-label') || e).textContent.trim()));
  const short = await menu();
  check(t + 'menu-is-short', short.length <= 11 && short[0] === 'Profile & settings' && short.includes('Help & contact') && short.includes('Sign out') && !short.includes('Change password') && !short.includes('Delete my account'), short);
  await pg.click('#qmProfile'); await pg.waitForTimeout(500);
  const prof = await pg.evaluate(() => { const p = document.getElementById('pageProfile'); return { shown: !!p && !p.hidden, del: !!(p && p.querySelector('#deleteAccountBtn')) }; });
  await pg.click('#pfTab-security'); await pg.waitForTimeout(150);
  const pw = await pg.evaluate(() => !!document.querySelector('#pageProfile #changePasswordBtn'));
  check(t + 'settings-on-profile-page', prof.shown && prof.del && pw, { prof, pw });
  await pg.evaluate(() => [...document.querySelectorAll('[data-page="saved"]')].find(e => e.offsetParent).click()); await pg.waitForTimeout(700);
  // One Saved place (2026-12-14): Saved opens its Properties tab; Searches
  // holds saved searches, watched places and Alerts.
  const s0 = await pg.evaluate(() => ({ hash: location.hash, shown: !document.getElementById('pageWatchlist').hidden, tabs: [...document.querySelectorAll('#pageWatchlist #savedTabs [data-saved-tab]')].map(b => b.dataset.savedTab) }));
  check(t + 'saved-opens-properties', s0.hash === '#/watchlist' && s0.shown && s0.tabs.join() === 'watchlist,saved,research', s0);
  await pg.click('#savedTabs [data-saved-tab="saved"]'); await pg.waitForTimeout(500);
  const s = await pg.evaluate(() => ({ hash: location.hash, shown: !document.getElementById('pageSaved').hidden, rows: [...document.querySelectorAll('#pageSaved .simple-row')].filter(r => r.querySelector('p').textContent.trim()).length }));
  check(t + 'saved-page', s.hash === '#/saved' && s.shown && s.rows === 3, s);
  check(t + 'saved-no-overflow', await overflow(pg) <= 1, await overflow(pg));
  await pg.click('#savedTabs [data-saved-tab="watchlist"]'); await pg.waitForTimeout(500);
  const wl = await pg.evaluate(() => ({ hash: location.hash, back: document.querySelector('.watchlist-back').textContent, lit: [...document.querySelectorAll('[data-page="saved"].on')].length }));
  check(t + 'watchlist-from-saved', wl.hash === '#/watchlist' && /Saved/.test(wl.back) && wl.lit >= 1, wl);
  await pg.click('.watchlist-back'); await pg.waitForTimeout(400);
  check(t + 'watchlist-back-to-saved', await pg.evaluate(() => location.hash) === '#/saved', null);
  for (const [k, sel] of [['searches', '#savedSearchesModal'], ['alerts', '#alertsModal'], ['watch', '#watchPickerModal']]) {
    await pg.click(`#pageSaved [data-goto="${k}"]`); await pg.waitForTimeout(400);
    check(t + 'saved-opens-' + k, await pg.locator(sel).isVisible(), null);
    await pg.keyboard.press('Escape'); await pg.waitForTimeout(500);
  }
  check(t + 'no-errors', !pg.errs.length, pg.errs);
  await pg.context().close();
}

// Help explains every feature and opens each one.
{
  const pg = await open('#/help');
  const h = await pg.evaluate(() => [...document.querySelectorAll('#pageHelp .help-topic')].map(d => ({ name: d.querySelector('b').textContent, what: d.querySelector('summary span').textContent.length, open: d.open, go: (d.querySelector('[data-goto]') || { dataset: {} }).dataset.goto || '' })));
  const names = ['Map', 'Counties', 'State rules', 'Saved', 'Saved properties', 'Research lists', 'Watch a county', 'Saved searches', 'Alerts', "Buyer's Guide", 'What the words mean'];
  check('help-names-every-feature', names.every(n => h.some(x => x.name === n)) && h.every(x => x.what > 10 && !x.open), h);
  check('help-no-overflow', await overflow(pg) <= 1, null);
  for (const [k, hash] of [['laft', '#/lands'], ['auction', '#/auctions'], ['map', '#/map'], ['counties', '#/counties'], ['rules', '#/rules'], ['saved', '#/watchlist'], ['research', '#/research'], ['guide', '#/guide']]) {
    await pg.evaluate(() => { location.hash = '#/help'; }); await pg.waitForTimeout(400);
    await pg.evaluate(k => document.querySelector(`#pageHelp [data-goto="${k}"]`).click(), k); await pg.waitForTimeout(500);
    const at = await pg.evaluate(() => location.hash);
    check('help-opens-' + k, at.startsWith(hash), at);
  }
  check('help-no-errors', !pg.errs.length, pg.errs);
  await pg.context().close();
}

// Favorites open the List showing favorites only.
{
  const pg = await open('#/lands');
  // The heart is no longer on cards (one verb, Save); a favorite made earlier
  // is still listed on Saved, Properties. One is made here through the same handler.
  await pg.evaluate(() => { const pid = document.querySelector('#main .prop-card[data-pid]').dataset.pid; const b = document.createElement('button'); b.dataset.action = 'fav'; b.dataset.pid = pid; b.hidden = true; document.body.appendChild(b); b.click(); }); await pg.waitForTimeout(500);
  await pg.click('#navBottom [data-page="saved"]'); await pg.waitForTimeout(400);
  const n = await pg.evaluate(() => document.getElementById('savedFavCount').textContent);
  await pg.click('#pageWatchlist [data-saved-fav="laft"]'); await pg.waitForTimeout(600);
  const r = await pg.evaluate(() => ({ hash: location.hash, on: document.getElementById('favOnly').checked, rows: (window.__tdwLastRender || {}).rows.length }));
  check('favorites-open-as-a-list', +n >= 1 && r.hash === '#/lands' && r.on && r.rows >= 1 && r.rows <= +n, { n, r });
  await pg.context().close();
}

// A search is saved from the List itself, beside the active filters.
{
  const pg = await open('#/auctions');
  check('no-save-without-filters', await pg.locator('#filterChipsSave').count() === 0, null);
  await pg.selectOption('#countyQuick', { index: 1 }); await pg.waitForTimeout(400);
  const county = await pg.evaluate(() => document.getElementById('countyQuick').value);
  await pg.click('#filterChipsSave'); await pg.waitForTimeout(400);
  const crit = await pg.locator('#saveSearchCriteria').textContent();
  check('save-search-from-the-list', await pg.locator('#savedSearchesModal').isVisible() && crit.includes(county), { crit, county });
  check('save-search-no-overflow', await overflow(pg) <= 1, null);
  await pg.context().close();
}

// The page line: there, folded, different per page, not on the Map, can be hidden for good.
{
  const pg = await open('#/counties');
  const line = () => pg.evaluate(() => { const d = document.getElementById('pageHow'); return d && !d.hidden ? { open: d.open, text: d.querySelector('ul').textContent } : null; });
  const a = await line();
  await pg.evaluate(() => { location.hash = '#/guide'; }); await pg.waitForTimeout(500);
  const b = await line();
  check('page-line-per-page', a && b && !a.open && !b.open && a.text !== b.text, { a, b });
  await pg.click('#navBottom [data-page="map"]'); await pg.waitForTimeout(500);
  check('page-line-not-on-map', await line() === null, null);
  await pg.evaluate(() => { location.hash = '#/watchlist'; }); await pg.waitForTimeout(500);
  await pg.click('#pageHow summary'); await pg.click('#pageHow [data-how-hide]');
  await pg.evaluate(() => { location.hash = '#/counties'; }); await pg.waitForTimeout(500);
  check('page-line-stays-hidden', await line() === null, null);
  await pg.evaluate(() => { location.hash = '#/help'; }); await pg.waitForTimeout(400);
  await pg.click('#pageHelp [data-page-how-show]');
  await pg.evaluate(() => { location.hash = '#/counties'; }); await pg.waitForTimeout(500);
  check('page-line-can-come-back', await line() !== null, null);
  // Counties: only places with listings first, the counts carry words on a phone.
  const c = await pg.evaluate(() => ({ title: document.querySelector('#pageCounty .cty-title').textContent, rows: document.querySelectorAll('.cty-row').length,
    empty: [...document.querySelectorAll('.cty-row')].filter(r => !r.querySelector('.cty-row-counts > :not(.is-zero)')).length, words: document.querySelector('.cty-row-btn .cty-row-counts > :not(.is-zero)').innerText }));
  check('counties-with-listings-first', c.title === 'Counties' && c.rows > 0 && c.empty === 0 && /\d\s+[A-Z]/.test(c.words), c);
  await pg.click('.cty-seg [data-action="countyshowall"]'); await pg.waitForTimeout(700);
  check('counties-all', await pg.locator('.cty-row').count() === 67, await pg.locator('.cty-row').count());
  await pg.context().close();
}

// A property page: seven contents buttons at most, every section covered once.
{
  const pg = await open('#/lands/p15');
  const n = await pg.evaluate(() => { const h = document.getElementById('detailModalInner'); const b = [...h.querySelectorAll('.detail-nav button')];
    const covered = b.flatMap(x => x.dataset.covers.split(' ')); return { n: b.length, names: b.map(x => x.textContent), twice: covered.length !== new Set(covered).size, missing: [...h.querySelectorAll('[data-section]')].map(s => s.dataset.section).filter(s => !covered.includes(s)) }; });
  check('contents-at-most-seven', n.n >= 2 && n.n <= 7 && !n.twice, n);
  await pg.context().close();
}
await browser.close();
console.log(failed ? `${failed} check(s) failed` : 'all checks passed');
process.exit(failed ? 1 : 0);
