// Foreclosure & Probate deal sheet (owner, 2026-12-26): an administrator's own page (#/admin/deals),
// reached from a button at the bottom of Home and a link on the admin page. Tabs are the research lists
// whose names start with "Marc - Florida probate" or "Marc - Foreclosure"; each item is a deal card
// (photo, keyless Google Maps embed, Street View / Maps / appraiser / auction / clerk / Zillow buttons,
// pricing, comps, liens, probate, flood, road, sale countdown, notes). Customers see neither the button
// nor the route. Stub: ?deals=1 seeds FIXTURE lists and diligence; nothing here is a real property.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(path, vp) {
  const pg = await b.newPage({ viewport: vp || { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(path + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const sheet = pg => pg.evaluate(() => {
  const sec = document.getElementById('pageDeals');
  return sec && !sec.hidden ? sec.innerText : null;
});

// 1. Admin: the button sits at the bottom of Home and opens the sheet.
{
  const pg = await open('index.html?profile=admin&deals=1#/dashboard');
  const last = await pg.evaluate(() => { const h = document.getElementById('pageDashboard'); const k = h && [...h.children].filter(c => !c.hidden).pop(); return k ? k.id : null; });
  check('adminHomeButtonIsLast', last === 'dealsEntry', last);
  await pg.click('#dealsEntry [data-action="opendeals"]');
  await pg.waitForTimeout(1200);
  check('buttonOpensRoute', (await pg.evaluate(() => location.hash)) === '#/admin/deals', await pg.evaluate(() => location.hash));
  const t = await sheet(pg);
  check('sheetTitle', !!t && /Foreclosure & Probate list/.test(t), t && t.slice(0, 200));
  const tabs = await pg.evaluate(() => [...document.querySelectorAll('[data-dl-tab]')].map(e => e.firstChild.textContent.trim()));
  check('tabsInOwnerOrder', JSON.stringify(tabs) === JSON.stringify(['Available', 'Auctions', 'Liens & certificates', 'Foreclosure - Florida', 'Foreclosure - Texas', 'Probate']), tabs);
  const av = await pg.evaluate(() => { const c = document.querySelector('.dl-card[data-dl-pid="p3"]'); return c ? { text: c.innerText, buy: (c.querySelector('[data-dl-link="buy"]') || {}).href, buy2: (c.querySelector('[data-dl-link="buy2"]') || {}).href } : null; });
  check('availableFirstTab', !!av && /FIXTURE lead sentence for an available lot\./.test(av.text) && /How to buy: FIXTURE apply to the county clerk/.test(av.text) && /Price \(county list price\)\s*\$2,000/.test(av.text), av && av.text);
  check('buyButtons', !!av && /example\.com\/buy$/.test(av.buy || '') && /example\.com\/buy2$/.test(av.buy2 || ''), av);
  await pg.click('[data-dl-tab="dl-li"]');
  const li = await pg.evaluate(() => { const c = document.querySelector('.dl-card[data-dl-pid="p5"]'); return c ? c.innerText : null; });
  check('lienPricing', !!li && /Certificate cost\s*\$1,234/.test(li) && /Lien to value\s*3\.5%/.test(li) && /Interest rate\s*18%/.test(li) && /Max return\s*\$222/.test(li), li);
  check('certificateBox', !!li && /Certificate\s*FIX-CERT-9/.test(li) && /Redemption period\s*24 months/.test(li) && /Expires\s*2032-06-01/.test(li), li);
  check('notCheckedKeepsSummary', !!li && /Not checked yet/.test(li) && /FIXTURE not checked but summarised\./.test(li), li);
  await pg.click('[data-dl-tab="dl-au"]');
  check('emptyAuctionsTab', /No properties in this list yet\./.test(await sheet(pg)), null);
  await pg.click('[data-dl-tab="dl-a"]');
  const counts = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-dl-count]')].map(e => [e.dataset.dlCount, e.querySelector('b').textContent])));
  check('verdictCounts', counts.go === '1' && counts.check === '1' && counts.skip === '1', counts);
  const card = await pg.evaluate(() => { const c = document.querySelector('.dl-card[data-dl-pid="p5"]'); return c ? { text: c.innerText, map: (c.querySelector('iframe.dl-map') || {}).src || null, links: Object.fromEntries([...c.querySelectorAll('[data-dl-link]')].map(a => [a.dataset.dlLink, a.href])) } : null; });
  check('cardHasMapEmbed', !!card && /^https:\/\/www\.google\.com\/maps\?q=26\.9342,-82\.0454&z=18&output=embed$/.test(card.map), card && card.map);
  check('cardButtons', !!card && /map_action=pano&viewpoint=26\.9342,-82\.0454/.test(card.links.street || '') && !!card.links.maps && !!card.links.appraiser && !!card.links.auction && !!card.links.clerk && !!card.links.zillow, card && card.links);
  check('cardPricing', !!card && /Opening bid\s*\$8,000/.test(card.text) && /Zillow estimate\s*\$200,000 \(\$180,000 – \$220,000\)/.test(card.text) && /Bid as % of Zestimate\s*4%/.test(card.text) && /Spread\s*\$192,000/.test(card.text) && /Rent estimate\s*\$1,600 \/ mo/.test(card.text) && /County value\s*\$95,000/.test(card.text), card && card.text);
  check('cardComps', !!card && /FIXTURE 1 Comp Rd/.test(card.text) && /\$195,000/.test(card.text), null);
  check('cardLiensNotChecked', !!card && /Not checked yet/.test(card.text), null);
  check('cardProbate', !!card && /Owner of record\s*FIXTURE Estate of A Person/.test(card.text) && /FIX-PR-1/.test(card.text), null);
  check('cardFloodRoadSale', !!card && /Zone X · Minimal/.test(card.text) && /Paved county road/.test(card.text) && /\d+ days? left/.test(card.text), null);
  check('cardNotes', !!card && /FIXTURE note: roof looks newer\./.test(card.text), null);
  const liens = await pg.evaluate(() => { const c = document.querySelector('.dl-card[data-dl-pid="p12"]'); return c ? c.innerText : null; });
  check('checkedLiensListed', !!liens && /FIXTURE one mortgage/.test(liens) && /Mortgage · FIXTURE Bank · \$40,000/.test(liens), liens);
  check('liensListAmounts', !!liens && /Code lien · FIXTURE City · \$1,250/.test(liens) && /Tax deed file/.test(liens), liens);
  const l12 = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('.dl-card[data-dl-pid="p12"] [data-dl-link]')].map(a => [a.dataset.dlLink, a.href])));
  check('recordsAndProbateButtons', /example\.com\/or/.test(l12.records || '') && /example\.com\/ps/.test(l12.probate || ''), l12);
  // Sort by biggest spread: p5 ($192,000) before p12 ($49,000).
  await pg.selectOption('#dlSort', 'spread');
  const order = await pg.evaluate(() => [...document.querySelectorAll('.dl-card')].map(c => c.dataset.dlPid));
  check('sortBySpread', order[0] === 'p5' && order[1] === 'p12', order);
  await pg.selectOption('#dlVerdict', 'skip');
  check('filterVerdict', (await pg.evaluate(() => [...document.querySelectorAll('.dl-card')].map(c => c.dataset.dlPid))).join() === 'p12', null);
  await pg.selectOption('#dlVerdict', 'all');
  await pg.click('[data-dl-tab="dl-b"]');
  const fc = await pg.evaluate(() => [...document.querySelectorAll('.dl-card')].map(c => c.innerText));
  check('foreclosureTabKindFromList', fc.length === 1 && /Foreclosure/.test(fc[0]), fc.length);
  check('olderItemTopLevelZestimate', fc.length === 1 && /Zillow estimate\s*\$150,000/.test(fc[0]) && /Spread\s*\$145,000/.test(fc[0]), fc[0]);
  check('olderItemSourceAndNote', fc.length === 1 && /Source\s*FIXTURE drive-by/.test(fc[0]) && /FIXTURE older note only\./.test(fc[0]) && !/Comps|Liens/.test(fc[0]), fc[0]);
  await pg.selectOption('#dlKind', 'probate');
  check('kindFilterUsesListKind', (await pg.evaluate(() => document.querySelectorAll('.dl-card').length)) === 0, null);
  await pg.selectOption('#dlKind', 'all');
  await pg.click('[data-dl-tab="dl-t"]');
  check('texasTabEmptyState', /No properties in this list yet\./.test(await sheet(pg)), null);
  await pg.close();
}
// 2. Phone: buttons stay large, nothing wider than the screen.
{
  const pg = await open('index.html?profile=admin&deals=1#/admin/deals', { width: 390, height: 844 });
  check('phoneOpensSheet', !!(await sheet(pg)), null);
  const m = await pg.evaluate(() => ({ over: document.documentElement.scrollWidth > window.innerWidth + 1, h: Math.min(...[...document.querySelectorAll('.dl-btn')].map(a => a.getBoundingClientRect().height)) }));
  check('phoneNoOverflow', !m.over, m);
  check('phoneButtonsTall', m.h >= 44, m);
  await pg.close();
}
// 3. A customer: no button, and the route lands on Home with nothing drawn.
{
  const pg = await open('index.html?deals=1#/dashboard');
  check('customerNoButton', !(await pg.evaluate(() => !!document.getElementById('dealsEntry'))), null);
  await pg.close();
  const pg2 = await open('index.html?deals=1#/admin/deals');
  check('customerRouteRefused', (await sheet(pg2)) === null && !(await pg2.evaluate(() => /Foreclosure & Probate|FIXTURE Estate/.test(document.body.innerText))), await pg2.evaluate(() => location.hash));
  await pg2.close();
}
// 5. Picture ladder for a card with no stored photo: the MapTiler satellite still the property cards use,
// then the USDA aerial, then the plain note (each step on a failed image). The key is a FIXTURE value.
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
async function picPage(serve) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('pictures: ' + e.message));
  await pg.route(/config\.js(\?|$)/, async r => { const res = await r.fetch(); r.fulfill({ response: res, body: (await res.text()) + '\nwindow.TDW_CONFIG.naipLiveImagery = true; window.TDW_CONFIG.maptilerKey = "FIXTUREKEY";\n' }); });
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => (serve.some(h => r.request().url().includes(h)) ? r.fulfill({ status: 200, contentType: 'image/png', body: png }) : r.abort()));
  await pg.goto(root + 'index.html?profile=admin&deals=1#/admin/deals', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  await pg.click('[data-dl-tab="dl-a"]');
  await pg.waitForTimeout(500);
  return pg;
}
const pic = pg => pg.evaluate(() => { const c = document.querySelector('.dl-card[data-dl-pid="p5"]'); const i = c && c.querySelector('img[data-dl-img="aerial"]'); return i ? { src: i.src, cap: c.querySelector('.dl-aerial figcaption').textContent, ok: i.complete && i.naturalWidth > 0 } : (c && /No photo on file/.test(c.innerText) ? 'note' : null); });
{
  const pg = await picPage(['api.maptiler.com', 'imagery.nationalmap.gov']);
  const a = await pic(pg);
  check('satelliteStillFirst', !!a && /api\.maptiler\.com/.test(a.src) && a.cap === 'Satellite · MapTiler' && a.ok, a);
  await pg.close();
}
{
  const pg = await picPage(['imagery.nationalmap.gov']);
  const a = await pic(pg);
  check('usdaAerialWhenSatelliteFails', !!a && /imagery\.nationalmap\.gov/.test(a.src) && a.cap === 'Aerial · USDA' && a.ok, a);
  await pg.close();
}
{
  const pg = await picPage([]);
  check('noteWhenEveryPictureFails', (await pic(pg)) === 'note', await pic(pg));
  await pg.close();
}
// 6. Back from a Google sign-in: the provider returns to the bare page; the route asked for comes back.
{
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('return: ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.addInitScript(() => { try { if (!sessionStorage.getItem('t-seeded')) { sessionStorage.setItem('t-seeded', '1'); sessionStorage.setItem('tdw_return_hash', '#/admin/deals'); } } catch { /* a frame without storage */ } });
  await pg.goto(root + 'index.html?profile=admin&deals=1', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  check('oauthReturnRestoresRoute', (await pg.evaluate(() => location.hash)) === '#/admin/deals' && !!(await sheet(pg)), await pg.evaluate(() => location.hash));
  check('returnHashUsedOnce', await pg.evaluate(() => sessionStorage.getItem('tdw_return_hash') === null), null);
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
