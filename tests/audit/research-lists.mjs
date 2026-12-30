// Saved research lists across states (owner, 2026-12-27): every item is read by its property id whatever
// state the page shows, has a picture (or the plain note), opens its record (another state's on that
// state's page), shows the owner's verdict and summary, and switches between a table and cards (cards by
// default on a phone). Stub: ?deals=1 seeds FIXTURE lists; ptx2 is a Texas FIXTURE row.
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
const rowOf = (pg, pid) => pg.evaluate(id => {
  const r = document.querySelector(`#pageResearch .research-row[data-pid="${id}"]`);
  return r ? { text: r.innerText, thumb: !!r.querySelector('.tdw-thumb'), open: r.querySelectorAll('[data-action="researchopen"]').length } : null;
}, pid);

// 1. Desktop, Florida page: the Texas item is resolved by id - address, state, status, price, picture.
{
  const pg = await open('index.html?profile=admin&deals=1#/research');
  await pg.evaluate(() => { try { localStorage.setItem('tdw_research_view_v1', 'table'); } catch {} });
  await pg.click('[data-action="researchlist"][data-list="dl-av"]');
  await pg.waitForTimeout(1500);
  const tx = await rowOf(pg, 'ptx2');
  check('otherStateItemResolved', !!tx && /4013 Tilden St/.test(tx.text) && /Texas/.test(tx.text) && !/not in this state/i.test(tx.text), tx && tx.text);
  check('otherStatePriceShown', !!tx && /\$21,800/.test(tx.text), tx && tx.text);
  check('rowHasPicture', !!tx && tx.thumb, tx);
  check('rowOpens', !!tx && tx.open >= 2, tx);
  check('verdictAndSummary', !!tx && /Check/i.test(tx.text) && /FIXTURE Texas summary\./.test(tx.text), tx && tx.text);
  check('zillowForAdmin', !!tx && /Zillow \$88,000/.test(tx.text), tx && tx.text);
  check('openFullResearchForAdmin', await pg.evaluate(() => !!document.querySelector('#pageResearch .research-row[data-pid="ptx2"] [data-action="researchfull"]')), null);
  const fl = await rowOf(pg, 'p3');
  check('sameStateItemStillShown', !!fl && fl.open >= 1, fl && fl.text);
  // Opening the Texas item goes to the Texas page with its record id.
  await Promise.all([pg.waitForURL(/tx\.html.*#\/auctions\/ptx2/, { timeout: 8000 }).catch(() => null), pg.click('#pageResearch .research-row[data-pid="ptx2"] td:nth-child(2) [data-action="researchopen"]')]);
  check('otherStateOpensOnItsPage', /tx\.html.*#\/auctions\/ptx2/.test(pg.url()), pg.url());
  await pg.close();
}
// 2. Open full research goes to the deal sheet, on the tab that holds the item.
{
  const pg = await open('index.html?profile=admin&deals=1#/research');
  await pg.evaluate(() => { try { localStorage.setItem('tdw_research_view_v1', 'table'); } catch {} });
  await pg.click('[data-action="researchlist"][data-list="dl-av"]');
  await pg.waitForTimeout(1200);
  await pg.click('#pageResearch .research-row[data-pid="ptx2"] [data-action="researchfull"]');
  await pg.waitForTimeout(2500);
  const st = await pg.evaluate(() => ({ hash: location.hash, tab: (document.querySelector('.dl-tab.on') || {}).dataset?.dlTab, focus: !!document.querySelector('.dl-card.dl-focus[data-dl-pid="ptx2"]') }));
  check('fullResearchOpensDealCard', st.hash === '#/admin/deals' && st.tab === 'dl-av' && st.focus, st);
  await pg.close();
}
// 3. Cards: a switch on desktop, the default on a phone.
{
  const pg = await open('index.html?profile=admin&deals=1#/research');
  await pg.click('[data-action="researchlist"][data-list="dl-av"]');
  await pg.waitForTimeout(800);
  await pg.click('[data-action="researchview"][data-view="cards"]');
  await pg.waitForTimeout(800);
  const n = await pg.evaluate(() => document.querySelectorAll('#pageResearch .research-card').length);
  check('cardsViewSwitch', n >= 2, n);
  await pg.close();
  const ph = await open('index.html?profile=admin&deals=1#/research', { width: 390, height: 844 });
  // Phones pick the list from a drop-down (owner live review 2026-12-30), not a row of tabs.
  check('listPickerOnPhone', await ph.locator('#researchListPick').isVisible(), null);
  await ph.selectOption('#researchListPick', 'dl-av');
  await ph.waitForTimeout(1000);
  const m = await ph.evaluate(() => ({ cards: document.querySelectorAll('#pageResearch .research-card').length, table: !!document.querySelector('#pageResearch .research-table'), over: document.documentElement.scrollWidth > window.innerWidth + 1 }));
  check('cardsDefaultOnPhone', m.cards >= 2 && !m.table, m);
  check('noSidewaysScrollOnPhone', !m.over, m);
  await ph.close();
}
// 4. A customer sees no Zillow figure and no deal-sheet link.
{
  const pg = await open('index.html?deals=1#/research');
  await pg.evaluate(() => { try { localStorage.setItem('tdw_research_view_v1', 'table'); } catch {} });
  await pg.click('[data-action="researchlist"][data-list="dl-av"]').catch(() => null);
  await pg.waitForTimeout(1200);
  const t = await pg.evaluate(() => (document.getElementById('pageResearch') || {}).innerText || '');
  check('noZillowForCustomer', !/Zillow/.test(t) && !/Open full research/.test(t), t.slice(0, 300));
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
