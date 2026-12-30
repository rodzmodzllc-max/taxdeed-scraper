// Few filters, a short Sort menu and "Who can help you finish" (owner, 2026-12-08).
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const TX = BASE.replace(/index\.html.*$/, 'tx.html');
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const open = async (url, vp, init) => {
  const ctx = await browser.newContext({ viewport: vp });
  const pg = await ctx.newPage();
  if (init) await pg.addInitScript(init);
  pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(300);
  return pg;
};
const visible = pg => pg.evaluate(() => [...document.querySelectorAll('#filtersPanel input, #filtersPanel select')].filter(e => e.offsetParent && !e.closest('details:not([open])') && e.type !== 'range').map(e => e.id));
const sorts = pg => pg.evaluate(() => [...document.querySelectorAll('#sortBy option')].map(o => o.value));
const overflow = pg => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

for (const vp of [{ width: 360, height: 740 }, { width: 1280, height: 900 }]) {
  const t = vp.width + '-';
  let pg = await open(BASE + '#/lands', vp);
  check(t + 'sort-available', (await sorts(pg)).join() === 'county,bidAsc,bidDesc', await sorts(pg));
  await pg.click('#filtersToggle'); await pg.waitForTimeout(300);
  let v = await visible(pg);
  // 2026-12-24: "What is on it" and "Accessible" were added on purpose (+2 each).
  // 2026-12-28: "Has a picture" was asked for by the owner (+1 each).
  check(t + 'available-few-filters', v.length <= 9 && v.includes('picOnly') && v.includes('propertyKindFilter') && v.includes('accessibleOnly') && v.includes('bidMinInput') && v.includes('bidMaxInput') && v.includes('acreageMin') && v.includes('acqStateFilter') && !v.includes('saleFromFilter'), v);
  check(t + 'filters-no-overflow', await overflow(pg) <= 1, await overflow(pg));
  // The handles sit on the line (they hung below it), and both can be dragged.
  const drag = async (id, from, to) => {
    const b = await pg.locator('#' + id).boundingBox(), y = b.y + b.height / 2, at = f => b.x + 12 + (b.width - 24) * f;
    const hit = await pg.evaluate(([x, y]) => document.elementFromPoint(x, y).id, [at(from), y]);
    await pg.mouse.move(at(from), y); await pg.mouse.down(); await pg.mouse.move(at(to), y, { steps: 4 }); await pg.mouse.up(); await pg.waitForTimeout(600);
    return hit;
  };
  const hits = [await drag('bidMin', 0, 0.2), await drag('bidMax', 1, 0.7)];
  const typed = [await pg.inputValue('#bidMinInput'), await pg.inputValue('#bidMaxInput')].map(Number);
  const look = await pg.evaluate(() => ['bidMin', 'bidMax'].map(i => getComputedStyle(document.getElementById(i)).backgroundColor + getComputedStyle(document.getElementById(i), '::-webkit-slider-thumb').marginTop));
  check(t + 'price-slider-drags', hits.join() === 'bidMin,bidMax' && [1500, 2000, 2500].includes(Number(typed[0])) && [40000, 50000, 75000].includes(Number(typed[1])), { hits, typed });
  check(t + 'price-slider-no-box-over-it', look.every(x => x.startsWith('rgba(0, 0, 0, 0)')), look);
  await pg.click('#filtersResetAll'); await pg.waitForTimeout(600);
  const before = await pg.textContent('#filtersDone');
  await pg.fill('#bidMinInput', '900000'); await pg.press('#bidMinInput', 'Enter'); await pg.waitForTimeout(700);
  const after = await pg.textContent('#filtersDone');
  check(t + 'button-counts-the-list', /^Show \d/.test(before) && after !== before, { before, after });
  await pg.click('#filtersResetAll'); await pg.waitForTimeout(700);
  check(t + 'clear-all', (await pg.textContent('#filtersDone')) === before, await pg.textContent('#filtersDone'));
  await pg.click('#filtersDone'); await pg.waitForTimeout(400);
  check(t + 'done-closes-the-panel', await pg.getAttribute('#filtersToggle', 'aria-expanded') === 'false', null);
  // A hidden filter that something else set is still seen, and can be removed.
  await pg.evaluate(() => { const e = document.getElementById('taxableMin'); e.value = '5'; e.dispatchEvent(new Event('input', { bubbles: true })); e.dispatchEvent(new Event('change', { bubbles: true })); });
  await pg.waitForTimeout(900);
  const chips = await pg.evaluate(() => { const b = document.getElementById('filterChips'); return b && b.offsetParent ? b.textContent : ''; });
  check(t + 'a-hidden-filter-shows-as-a-chip', /taxable/i.test(chips), chips);
  check(t + 'no-errors', !pg.errs.length, pg.errs); await pg.context().close();

  pg = await open(BASE + '#/auctions', vp);
  // The sale days are one low row on a phone; a day's counties open on a tap, close on the next.
  const strip = () => pg.evaluate(() => ({ h: document.getElementById('saleStrip').offsetHeight, panel: !!document.getElementById('upcomingSales').offsetParent }));
  const s0 = await strip();
  await pg.click('#saleStrip .ss-day:nth-child(2)'); await pg.waitForTimeout(300); const s1 = await strip();
  await pg.click('#saleStrip .ss-day:nth-child(2)'); await pg.waitForTimeout(300); const s2 = await strip();
  check(t + 'sale-days-short-on-a-phone', vp.width < 761 ? s0.h <= 150 && !s0.panel && s1.panel && !s2.panel : s0.panel && s1.panel && s2.panel, [s0, s1, s2]);
  check(t + 'sort-auctions', (await sorts(pg)).join() === 'county,dateAsc,bidAsc,bidDesc', await sorts(pg));
  await pg.selectOption('#sortBy', 'bidDesc'); await pg.waitForTimeout(600);
  check(t + 'sort-still-sorts', await pg.inputValue('#sortBy') === 'bidDesc', null);
  await pg.click('#filtersToggle'); await pg.waitForTimeout(300); v = await visible(pg);
  // "Has a price" leaves out every listing with no published amount, shows as a chip and clears.
  await pg.evaluate(() => { const r = (window.__tdwLastRender || {}).rows; if (r && r[0]) { r[0].bid = 0; r[0].min_bid = null; r[0].purchase_amount = null; r[0].purchase_amount_kind = null; } });
  const n0 = await pg.evaluate(() => window.__tdwLastRender.rows.length);
  await pg.check('#hasPriceOnly'); await pg.waitForTimeout(500);
  const n1 = await pg.evaluate(() => window.__tdwLastRender.rows.length), chip = await pg.evaluate(() => document.getElementById('filterChips').textContent);
  await pg.click('#filtersResetAll'); await pg.waitForTimeout(500);
  check(t + 'has-a-price', n1 < n0 && n1 > 0 && /Has a price/.test(chip) && !(await pg.isChecked('#hasPriceOnly')) && await pg.evaluate(() => window.__tdwLastRender.rows.length) === n0, { n0, n1, chip });
  check(t + 'auction-filters', v.includes('saleFromFilter') && v.includes('soonOnly') && v.includes('propertyKindFilter') && v.includes('accessibleOnly') && !v.includes('acqStateFilter') && v.includes('picOnly') && v.length <= 11, v);
  await pg.context().close();

  // A lien costs far less than a property, so its handles stand on smaller amounts.
  pg = await open(BASE + '#/auctions', vp);
  const top = () => pg.getAttribute('#bidMax', 'max');
  const a1 = await top(); await pg.evaluate(() => { location.hash = '#/certificates'; }); await pg.waitForTimeout(900);
  await pg.evaluate(() => { const e = document.getElementById('bidMax'); e.value = '4'; e.dispatchEvent(new Event('input', { bubbles: true })); }); await pg.waitForTimeout(300);
  check(t + 'liens-have-their-own-amounts', a1 === '23' && await top() === '17' && await pg.inputValue('#bidMaxInput') === '100', { a1, l: await top(), v: await pg.inputValue('#bidMaxInput') });
  // A typed amount between two stops survives a move of the other handle.
  await pg.click('#filtersToggle'); await pg.fill('#bidMaxInput', '130'); await pg.press('#bidMaxInput', 'Enter');
  await pg.evaluate(() => { const e = document.getElementById('bidMin'); e.value = '1'; e.dispatchEvent(new Event('input', { bubbles: true })); }); await pg.waitForTimeout(300);
  check(t + 'typed-amount-stays-exact', await pg.inputValue('#bidMaxInput') === '130' && await pg.inputValue('#bidMinInput') === '25', null);
  await pg.context().close();

  // The helper section: Florida links to the official search, names nobody.
  for (const [n, tier] of [['guided', '?tier=beginner'], ['full', '?tier=pro']]) {
    pg = await open(BASE + tier + '#/lands/p15', vp);
    const box = pg.locator('[data-section="closinghelp"]:visible').first();
    await box.locator('summary').first().click(); await pg.waitForTimeout(150);
    // Owner 2026-12-30: Florida also names firms whose own sites say they do the work
    // (finish-partners.json), listed free with that said; the official links rule
    // applies to everything outside that list.
    const r = await box.evaluate(b => ({ roles: [...b.querySelectorAll('.ch-role')].map(x => x.dataset.role).join(), links: [...b.querySelectorAll('a')].filter(a => !a.closest('.ch-partners')).map(a => a.href), partnerNotes: [...b.querySelectorAll('.ch-partners .ch-note')].filter(x => /do not pay TAXACQ/.test(x.textContent)).length, partners: b.querySelectorAll('.ch-partners').length, text: b.textContent }));
    check(t + n + '-roles-and-official-links', r.roles === 'money,title,attorney,surveyor' && r.links.length >= 3 && r.links.every(h => /^https:\/\//.test(h) && !/google\./.test(h)) && /does not recommend/.test(r.text) && r.partners > 0 && r.partnerNotes === r.partners, { ...r, text: undefined });
    check(t + n + '-no-overflow', await overflow(pg) <= 1, await overflow(pg));
    await pg.context().close();
  }
  pg = await open(BASE + '#/county/Citrus', vp);
  const c = await pg.evaluate(() => ({ box: !!document.querySelector('#pageCounty [data-section="closinghelp"] .ch-role'), fold: document.querySelector('#pageCounty .cty-fold').open }));
  check(t + 'county-page', c.box && !c.fold, c);
  const words = await pg.evaluate(() => document.getElementById('pageCounty').textContent);
  const jargon = (words.match(/\((?:AUCTIONS|AVAILABLE|LIENS & CERTIFICATES)\)|Waiting|harvest|enrichment|intelligence|authoritative|coordinates|provenance|Source truth|production-verified|publication/gi) || []);
  check(t + 'county-page-in-plain-words', !jargon.length, jargon); await pg.context().close();
}

// Texas names the licensed agencies for the county, and says how they are ordered.
{
  const pg = await open(TX + '#/auctions', { width: 390, height: 844 });
  const h = await pg.evaluate(async () => { const d = document.createElement('div'); d.innerHTML = await window.__tdwClosingHelp({ state: 'TX', county: 'Harris', source: 'auction' }); return { n: d.querySelectorAll('[data-role="title"] .ch-list li').length, first: d.querySelectorAll('[data-role="title"] > .ch-list li').length, t: d.textContent }; });
  check('texas-names-agencies', h.n > 20 && h.first === 5 && /not a ranking/.test(h.t) && /Texas Department of Insurance/.test(h.t), { n: h.n, first: h.first });
  const cert = await pg.evaluate(async () => { const d = document.createElement('div'); d.innerHTML = await window.__tdwClosingHelp({ state: 'FL', county: 'Citrus', source: 'certificate' }); return [...d.querySelectorAll('.ch-role')].map(x => x.dataset.role).join(); });
  check('a-lien-needs-no-surveyor', cert === 'title,attorney', cert);
  const none = await pg.evaluate(() => window.__tdwClosingHelp({ state: 'ZZ', county: 'Nowhere', source: 'laft' }));
  check('no-official-link-no-box', none === '' || !/ch-list/.test(none), none);
  await pg.context().close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
