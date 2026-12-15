// Beginner friction (master plan section 2, 2026-12-14):
//  1. one "Saved" place with three tabs and one card verb, Save;
//  2. a Guided tick never creates a research list silently;
//  3. the welcome links Learn and the Buyer's Guide;
//  4. plain words: one name for the county's value, a lot size is a lot,
//     no harvester ids or publication labels for customers;
//  5. one freshness statement per record;
//  6. the free tier shows how to acquire.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const open = async (q, hash, vp = { width: 390, height: 844 }) => {
  const ctx = await browser.newContext({ viewport: vp, serviceWorkers: 'block' });
  const pg = await ctx.newPage();
  pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + q + hash, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(300);
  return pg;
};

// ---- 1. One Saved place ----
for (const vp of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  const t = vp.width + '-';
  const pg = await open('', '#/lands', vp);
  const card = await pg.evaluate(() => {
    const c = document.querySelector('#main .prop-card');
    return { verb: (c.querySelector('.bid-btn') || {}).textContent, hearts: document.querySelectorAll('#main .prop-card .heart-btn:not(.on)').length };
  });
  check(t + 'card-verb-is-save', /^⚐ Save$/.test((card.verb || '').trim()) && card.hearts === 0, card);
  await pg.evaluate(() => document.querySelector('#main .prop-card .bid-btn').click()); await pg.waitForTimeout(500);
  const after = await pg.evaluate(() => ({ verb: document.querySelector('#main .prop-card .bid-btn').textContent.trim(), toast: [...document.querySelectorAll('.tdw-toast-msg')].map(e => e.textContent).join(' ') }));
  check(t + 'save-says-where', after.verb === '⚑ Saved' && /Find it under Saved/.test(after.toast), after);
  await pg.evaluate(() => [...document.querySelectorAll('[data-page="saved"]')].find(e => e.offsetParent).click()); await pg.waitForTimeout(600);
  const props = await pg.evaluate(() => ({ hash: location.hash, shown: !document.getElementById('pageWatchlist').hidden,
    tabs: [...document.querySelectorAll('#pageWatchlist #savedTabs [role="tab"]')].map(b => b.textContent.replace(/\s+/g, ' ').trim()),
    selected: (document.querySelector('#savedTabs [aria-selected="true"]') || {}).dataset?.savedTab, cards: document.querySelectorAll('#pageWatchlist .prop-card').length,
    h1: document.querySelectorAll('#pageWatchlist h1').length, lit: [...document.querySelectorAll('[data-page="saved"].on')].length,
    title: document.title, note: (document.querySelector('#pageWatchlist .watch-changes-note') || {}).textContent || '' }));
  check(t + 'saved-opens-properties-tab', props.hash === '#/watchlist' && props.shown && props.selected === 'watchlist' && props.cards === 1 && props.h1 === 1 && props.lit >= 1 && /^Saved/.test(props.title), props);
  check(t + 'three-tabs', props.tabs.length === 3 && /^Properties 1\/50$/.test(props.tabs[0]) && /^Searches \d+$/.test(props.tabs[1]) && /^Research lists \d+$/.test(props.tabs[2]), props.tabs);
  check(t + 'no-browser-only-contradiction', !/Tracked in this browser only/.test(props.note) && /in this browser/.test(props.note), props.note);
  await pg.click('#savedTabs [data-saved-tab="research"]'); await pg.waitForTimeout(600);
  const res = await pg.evaluate(() => ({ hash: location.hash, here: !!document.querySelector('#pageResearch #savedTabs'), sel: (document.querySelector('#savedTabs [aria-selected="true"]') || {}).dataset?.savedTab, lit: [...document.querySelectorAll('[data-page="saved"].on')].length }));
  check(t + 'research-is-a-tab', res.hash === '#/research' && res.here && res.sel === 'research' && res.lit >= 1, res);
  await pg.focus('#savedTabs [data-saved-tab="research"]'); await pg.keyboard.press('ArrowRight'); await pg.waitForTimeout(500);
  check(t + 'arrow-keys-move-tabs', await pg.evaluate(() => location.hash === '#/watchlist' && document.activeElement && document.activeElement.dataset.savedTab === 'watchlist'), null);
  await pg.click('#savedTabs [data-saved-tab="saved"]'); await pg.waitForTimeout(500);
  const srch = await pg.evaluate(() => ({ hash: location.hash, here: !!document.querySelector('#pageSaved #savedTabs'), rows: [...document.querySelectorAll('#pageSaved .simple-row h3')].map(h => h.textContent.trim()) }));
  check(t + 'searches-tab', srch.hash === '#/saved' && srch.here && srch.rows.length === 3 && srch.rows[0] === 'Saved searches', srch);
  check(t + 'one-tab-strip', await pg.evaluate(() => document.querySelectorAll('#savedTabs').length === 1 && document.querySelectorAll('#gotoWatchlistCount').length === 1), null);
  check(t + 'no-overflow', await pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 1, null);
  check(t + 'no-errors', !pg.errs.length, pg.errs);
  await pg.context().close();
}
// Deep links still land on their tab.
for (const [hash, tab, sec] of [['#/watchlist', 'watchlist', 'pageWatchlist'], ['#/research', 'research', 'pageResearch'], ['#/saved', 'saved', 'pageSaved']]) {
  const pg = await open('', hash);
  const r = await pg.evaluate(sec => ({ in: !!document.querySelector('#' + sec + ' #savedTabs'), sel: (document.querySelector('#savedTabs [aria-selected="true"]') || {}).dataset?.savedTab }), sec);
  check('deep-link-' + tab, r.in && r.sel === tab, r);
  await pg.context().close();
}
// The account menu's entry and its pop-up say Saved.
{
  const pg = await open('', '#/dashboard', { width: 1280, height: 900 });
  await pg.click('#accountBtn'); await pg.waitForTimeout(250);
  const lbl = await pg.evaluate(() => (document.querySelector('#qmWatchlist .qm-label') || document.getElementById('qmWatchlist')).textContent.trim());
  await pg.click('#qmWatchlist'); await pg.waitForTimeout(400);
  await pg.click('#watchPopAll'); await pg.waitForTimeout(600);
  check('menu-points-to-saved', lbl === 'Saved properties' && await pg.evaluate(() => location.hash === '#/watchlist'), lbl);
  await pg.context().close();
}

// ---- 2. A Guided tick says where it saved the property ----
{
  const pg = await open('?tier=beginner', '#/lands/p15', { width: 390, height: 1400 });
  const before = await pg.evaluate(() => window.__tdwResearch().items.length);
  await pg.click('[data-tier-task="price.price"]'); await pg.waitForTimeout(900);
  const t = await pg.evaluate(() => ({ msg: [...document.querySelectorAll('.tdw-toast')].map(e => e.textContent).join(' '), undo: !!document.querySelector('.tdw-toast .tdw-toast-action'), items: window.__tdwResearch().items.length }));
  check('tick-toast-names-the-list', before === 0 && t.items === 1 && /research list “My properties”/.test(t.msg) && /Saved, Research lists/.test(t.msg) && t.undo, t);
  await pg.click('.tdw-toast .tdw-toast-action'); await pg.waitForTimeout(800);
  check('tick-undo-removes-it', await pg.evaluate(() => window.__tdwResearch().items.length) === 0, null);
  await pg.click('[data-tier-task="price.price"]'); await pg.waitForTimeout(900);
  await pg.click('[data-tier-task="price.price"]'); await pg.waitForTimeout(900);
  check('second-tick-no-new-toast', await pg.evaluate(() => [...document.querySelectorAll('.tdw-toast')].filter(e => /research list/.test(e.textContent)).length) <= 2, null);
  check('tick-no-errors', !pg.errs.length, pg.errs);
  await pg.context().close();
}

// ---- 3. The welcome links Learn and the Buyer's Guide ----
for (const [go, hash] of [['learn', '#/learn'], ['guide', '#/guide']]) {
  const pg = await open('?newuser=1', '', { width: 1280, height: 900 });
  const w = await pg.evaluate(() => ({ shown: !!document.getElementById('welcomeIntro'), links: [...document.querySelectorAll('#welcomeIntro [data-welcome-go]')].map(b => b.dataset.welcomeGo) }));
  await pg.click(`#welcomeIntro [data-welcome-go="${go}"]`); await pg.waitForTimeout(900);
  const at = await pg.evaluate(() => ({ hash: location.hash, gone: !document.getElementById('welcomeIntro') }));
  check('welcome-links-' + go, w.shown && w.links.join() === 'learn,guide' && at.gone && at.hash.startsWith(hash), { w, at });
  await pg.context().close();
}

// ---- 4 / 5. Plain words and one freshness statement ----
{
  const pg = await open('', '#/auctions/p1', { width: 1280, height: 900 });
  const txt = await pg.evaluate(() => document.body.innerText);
  check('no-harvester-id-for-customers', !/Fl Realauction|fl_realauction/i.test(txt) && /county auction site \(RealAuction\)/.test(txt), txt.match(/Data source:[^\n]*/));
  await pg.context().close();
  const pg2 = await open('', '#/lands/p15', { width: 1280, height: 900 });
  const tr = await pg2.evaluate(() => {
    const s = document.querySelector('[data-section="truth"]');
    const rows = s ? [...s.querySelectorAll('dt')].map(e => e.textContent.trim()) : [];
    return { rows, health: s && (s.querySelector('[data-health]') || {}).dataset?.health, text: s ? s.textContent : '' };
  });
  check('publication-status-admins-only', tr.rows.length > 3 && !tr.rows.includes('Publication status'), tr.rows);
  check('one-freshness-statement', tr.health === 'ROW_STALE' && !/\bCurrent\b/.test(tr.text) && /days ago/.test(tr.text), tr);
  await pg2.context().close();
  // The admin keeps both the label and the internal id.
  const pa = await open('?profile=admin', '#/lands/p15', { width: 1280, height: 900 });
  check('publication-status-for-admins', await pa.evaluate(() => [...document.querySelectorAll('[data-section="truth"] dt')].some(e => e.textContent.trim() === 'Publication status')), null);
  await pa.context().close();
  // Guided: county value under one name, the lot named as a lot.
  const pg3 = await open('?tier=beginner', '#/auctions/p1', { width: 390, height: 1400 });
  const g = await pg3.evaluate(() => { const m = document.getElementById('detailModalInner'); return { facts: [...m.querySelectorAll('.tier-facts span')].map(e => e.textContent), text: m.innerText }; });
  check('lot-is-named-a-lot', g.facts.some(f => /^Lot [\d,.]+ (sq ft|acres)$/.test(f)) && !g.facts.some(f => /^[\d,.]+ sq ft$/.test(f)), g.facts);
  check('one-name-for-county-value', !/Just Value/i.test(g.text) && /county value/i.test(g.text), (g.text.match(/[^\n]*[Vv]alue[^\n]*/g) || []).slice(0, 6));
  await pg3.context().close();
}

// ---- 6. The free tier shows how to acquire ----
{
  const pg = await open('?tier=free', '#/lands/p15', { width: 390, height: 1400 });
  const f = await pg.evaluate(() => {
    const m = document.getElementById('detailModalInner');
    const rows = [...m.querySelectorAll('.tier-free-rows dt')].map(dt => [dt.textContent, dt.nextElementSibling]);
    const how = rows.find(r => r[0] === 'How to acquire');
    return { how: how ? how[1].textContent.trim() : null, howBlurred: how ? !!how[1].querySelector('.tier-blur') : null, address: !/Manatee/.test(m.innerHTML), money: !/\$\d/.test(m.innerText), guide: !!m.querySelector('.tier-guide-link [data-action="buyersguide"]') };
  });
  check('free-tier-shows-how-to-acquire', f.how && f.howBlurred === false && f.address && f.money && f.guide, f);
  await pg.context().close();
}

await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
