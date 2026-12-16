// The signed-in review of 2026-12-15: what a first-time customer reads, on a
// desktop (1366) and a phone (390). One check per finding; facts come from the
// same files the app reads. Run like every file here: BASE_URL, PASS / FAIL.
import fs from 'fs';
import { chromium } from 'playwright';
const BASE = (process.env.BASE_URL || 'http://localhost:8934/index.html').replace(/index\.html$/, '');
const exe = '/opt/pw-browsers/chromium';
const G = '?look=merged&tier=beginner', F = '?look=merged&tier=pro';
let bad = 0;
const ok = (n, v, extra) => { if (!v) bad++; console.log(`${v ? 'PASS' : 'FAIL'} ${n}${v || extra === undefined ? '' : ' ' + JSON.stringify(extra).slice(0, 400)}`); };
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
const errors = [];
async function open(phone, path, es) {
  const c = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 768 }, isMobile: phone, hasTouch: phone });
  if (es) await c.addInitScript(() => { try { localStorage.setItem('tdw_lang', 'es'); } catch { /* storage off */ } });
  const p = await c.newPage();
  p.on('pageerror', e => errors.push(path + ': ' + e.message));
  await p.goto(BASE + path);
  await p.waitForFunction(() => { const a = document.getElementById('app'); return a && !a.hidden; }, null, { timeout: 15000 });
  await p.waitForTimeout(1800);
  return p;
}
const text = (p, sel) => p.evaluate(s => [...document.querySelectorAll(s)].map(e => e.textContent.replace(/\s+/g, ' ').trim()).join(' | '), sel);
const D = '#detailModalInner';

for (const phone of [false, true]) {
  const at = phone ? '390' : '1366';
  let p = await open(phone, 'al.html' + G + '#/lands/pal1');
  const fit = await p.evaluate(() => { const t = document.querySelector('#detailModalInner .detail-address'), m = document.querySelector('#detailModalInner').getBoundingClientRect(); const r = document.createRange(); r.selectNodeContents(t); return { title: r.getBoundingClientRect().right, box: m.right, page: document.documentElement.scrollWidth - innerWidth }; });
  ok(`01 long parcel number stays on the page (${at})`, fit.title <= fit.box + 1 && fit.page <= 1, fit);
  let t = await text(p, D);
  ok(`02 Alabama names its C/S number and the other certificate (${at})`, /C\/S number \(certificate of sale\)\s*03090001/.test(t) && /under 2 certificates/.test(t) && /03210004/.test(t), t);
  await p.context().close();

  p = await open(phone, 'index.html' + F + '#/auctions/p1');
  await p.waitForSelector('[data-sale-rule="deposit"][data-known="true"]', { timeout: 8000 }).catch(() => {});
  t = await text(p, D);
  ok(`03 the county's verified deposit rule is on the record (${at})`, /\$200/.test(await text(p, '[data-sale-rule="deposit"]')) && !/deposit and payment rules not verified/i.test(t));
  const order = await p.evaluate(() => { const y = s => { const e = document.querySelector('#detailModalInner [data-section="' + s + '"]'); return e ? e.getBoundingClientRect().top : null; }; return [y('decision'), y('closinghelp')]; });
  ok(`20 the sale facts come before who can help (${at})`, order[0] !== null && order[1] !== null && order[0] < order[1], order);
  const notes = await p.evaluate(() => { const a = document.querySelector('.notes-private'), z = document.querySelector('.notes-team'); return a && z && { first: !!(a.compareDocumentPosition(z) & 4), own: a.textContent.includes('Only you can see this'), team: z.textContent.includes('every approved member can read'), closed: !z.open }; });
  ok(`12 the private note is first, the shared one apart and closed (${at})`, notes && notes.first && notes.own && notes.team && notes.closed, notes);
  await p.context().close();

  p = await open(phone, 'index.html' + G + '#/auctions');
  const front = await p.evaluate(() => [...document.querySelectorAll('.front-acts button')].filter(x => x.offsetParent && getComputedStyle(x).visibility !== 'hidden').map(x => x.textContent.trim()));
  ok(`07 the placard front opens the record and saves it (${at})`, front.includes('Open property') && front.includes('Save'), front);
  await p.click('.front-acts [data-xa="open"]');
  await p.waitForTimeout(900);
  ok(`07b Open property opens the record (${at})`, await p.evaluate(() => /^#\/auctions\/.+/.test(location.hash)));
  await p.context().close();
}

let p = await open(false, 'index.html' + G + '#/county/Alachua');
let t = await text(p, '#pageCounty');
ok('03b the county page shows the same rules', /How to sign up and pay the deposit/.test(t) && /\$200/.test(t), t.slice(0, 300));
await p.goto(BASE + 'index.html' + G + '#/auctions/p1'); await p.reload(); await p.waitForTimeout(2000);
t = await text(p, '.g-progress .g-eyebrow');
const contrast = await p.evaluate(() => { const L = c => { const v = c.match(/[\d.]+/g).slice(0, 3).map(x => { x /= 255; return x <= .03928 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4; }); return .2126 * v[0] + .7152 * v[1] + .0722 * v[2]; }; const e = document.querySelector('.g-progress .g-eyebrow'), a = L(getComputedStyle(e).color); let n = e, bg = 'rgba(0, 0, 0, 0)'; while (n && /rgba\(0, 0, 0, 0\)|transparent/.test(bg)) { n = n.parentElement; bg = getComputedStyle(n).backgroundColor; } const z = L(bg); return (Math.max(a, z) + .05) / (Math.min(a, z) + .05); });
ok('20b "Your path to buy" is readable', contrast >= 4.5, contrast);
await p.context().close();

p = await open(false, 'tx.html' + G + '#/lands/ptx3');
t = await text(p, D);
ok('04 a struck-off property waits for the resale and is bid on', /Wait for the resale and bid/.test(t) && /Set your highest bid/.test(t) && !/Get today's total price/.test(t) && !/Start application/.test(t), t.slice(0, 600));
ok('05 three things use plain words and a real first step', /How you buy it\s*Watch for the property on a future Sheriff's resale\./.test(t) && /did not sell at a tax sale/.test(t) && !/process from/.test(t) && !/\.\.(?!\.)/.test(t), t.slice(0, 600));
ok('11 title companies are named as licensed for the county', /\d+ licensed for Galveston County/.test(t) && /office in another city/.test(t) && !/\d+ in Galveston County/.test(t));
await p.goto(BASE + 'tx.html' + G + '#/certificates'); await p.reload(); await p.waitForTimeout(1800);
t = await text(p, '#pageList');
ok('10 Texas certificates: one name, one true answer', /Liens & Certificates in Texas/.test(t) && /Texas does not sell tax lien certificates/.test(t) && /former owner can still buy a property back/.test(t) && !/Redeemable Deeds/i.test(await p.evaluate(() => document.body.innerText)), t.slice(0, 500));
await p.context().close();

p = await open(false, 'mi.html' + G + '#/auctions/pmi1');
const mi = await p.evaluate(() => { const m = document.querySelector('#detailModalInner'); return { t: m.textContent.replace(/\s+/g, ' '), links: [...m.querySelectorAll('a[href^="https"]')].map(a => a.textContent.trim()) }; });
ok('06 a step never points to a page we lack', !/No county listing page on file/.test(mi.t) && (!/on the county's sale page/.test(mi.t) || mi.links.some(x => /County sale page/.test(x))), mi.links);
await p.context().close();

p = await open(false, 'al.html' + G + '#/auctions');
t = await text(p, '#pageList');
ok('08 a list we do not cover says so plainly', /We don't cover Auctions in Alabama yet/.test(t) && /Not covered yet/.test(t) && /Buyer's Guide/.test(t) && !/No source implemented|ledger|currently available/i.test(t), t.slice(0, 500));
await p.goto(BASE + 'al.html' + G + '#/learn'); await p.reload(); await p.waitForTimeout(1800);
t = await text(p, '[data-learn-ledger="AUCTIONS"]');
ok('09 Learn does not deny what its own source says', /yearly public auction/.test(t) && /The official page below describes this sale/.test(t) && !/We have not confirmed from an official source/.test(t), t);
await p.context().close();

p = await open(false, 'index.html' + F + '#/lands/p15');
t = await text(p, D);
ok('13 nothing is "inside" a figure that is not published', !/Already inside the listed figure/.test(t));
await p.goto(BASE + 'index.html' + F + '#/certificates/p4'); await p.reload(); await p.waitForTimeout(1800);
t = await text(p, D);
ok('14 no estimated interest or total on a certificate', t.length > 200 && !/accrued interest/i.test(t), t.slice(0, 300));
await p.goto(BASE + 'index.html' + G + '#/saved'); await p.reload(); await p.waitForTimeout(1500);
t = await text(p, '#pageSaved');
ok('16 Saved promises only the alerts that are on', /how we tell you: in the app\./.test(t) && !/by e-mail or on your phone/.test(t), t);
await p.click('[data-goto="alerts"]'); await p.waitForTimeout(700);
t = await p.evaluate(() => document.body.innerText);
ok('16b an alert shows no raw code', !/\b(phone_mail|direct_property_url|certificate_listed)\b/.test(t));
ok('19 no internal words in customer pages', !/\b(ledgers?|snapshotted|research queue|watchlist)\b/i.test(t), (t.match(/.{30}\b(ledgers?|snapshotted|research queue|watchlist)\b.{30}/i) || [])[0]);
await p.context().close();

const search = async (pg, q) => { await pg.evaluate(() => { const i = document.getElementById('globalSearchInput'); i.value = ''; }); await pg.fill('#globalSearchInput', q); await pg.waitForTimeout(1500); return text(pg, '#globalSearchResults'); };
p = await open(false, 'index.html' + G + '#/dashboard');
await p.fill('#homeSearchInput', '32601'); await p.press('#homeSearchInput', 'Enter'); await p.waitForTimeout(1500);
t = await text(p, '#pageList [data-place-help]');
ok('18d the Home search answers a ZIP code on the empty list too', /ZIP code 32601/.test(t), t);
t = await search(p, '32601');
ok('18 a ZIP code finds its county', /ZIP code 32601/.test(t) && /Alachua County/.test(t), t);
t = await search(p, 'houston');
ok('18b a city in another state offers that state', /Houston, Texas/.test(t) && /Search another state/.test(t), t);
await p.click('#globalSearchResults [data-gs-place="TX"][data-place-county=""]');
await p.waitForURL(/tx\.html/); await p.waitForTimeout(2500);
ok('18c the search is carried over', await p.evaluate(() => /Search: .houston./.test(document.getElementById('pageList').textContent)));
await p.context().close();

p = await open(false, 'index.html' + G + '#/guide?ledger=AUCTIONS&county=Clay', true);
t = await p.evaluate(() => document.body.textContent);
ok('17 county names are never translated', !/Arcilla/.test(t) && /Clay/.test(t));
const es = await p.evaluate(() => ['1 new', '2 new', 'Auctions in Alachua County', 'All of Florida (statewide)', 'A property in Clay County'].map(x => window.tdwLang.translate(x)));
ok('17b Spanish for counts, places and the statewide choice', JSON.stringify(es) === JSON.stringify(['1 nueva', '2 nuevas', 'Subastas en el condado de Alachua', 'Todo Florida (todo el estado)', 'Una propiedad en el condado de Clay']), es);
await p.context().close();

// Sale rules that arrive late never pull the customer back to the property.
{
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  p = await c.newPage();
  await p.route(/buyers-guide\.json/, async r => { await new Promise(z => setTimeout(z, 3500)); await r.continue(); });
  await p.goto(BASE + 'index.html?fields=all#/auctions/p1');
  await p.waitForSelector('#detailPanel [data-action="countypage"]', { state: 'attached', timeout: 10000 });
  await p.evaluate(() => document.querySelector('#detailPanel [data-action="countypage"]').click());
  await p.waitForTimeout(5000);
  ok('03c late rules do not move the customer', await p.evaluate(() => location.hash) === '#/county/Alachua', await p.evaluate(() => location.hash));
  await c.close();
}

// 07d: the buttons on a placard's front never squeeze its text (Michigan's card carries the most lines).
for (const f of ['mi', 'index', 'sc']) {
  const c = await b.newContext({ viewport: { width: 390, height: 844 } });
  p = await c.newPage();
  await p.goto(BASE + f + '.html?look=merged#/auctions');
  await p.waitForSelector('.xpt-placard .ctitle', { timeout: 15000 });
  const r = await p.evaluate(() => {
    const t = document.querySelector('.xpt-placard .ctitle'), face = t.parentElement, acts = document.querySelector('.front-acts').getBoundingClientRect().top;
    return { cut: t.scrollHeight - t.clientHeight, over: Math.max(...[...face.children].filter(e => getComputedStyle(e).position !== 'absolute').map(e => e.getBoundingClientRect().bottom)) - acts };
  });
  ok('07d card text fits ' + f, r.cut <= 1 && r.over <= 0, r);
  await c.close();
}

// 15: the welcome names a heading the Guided page has.
const app = await (await fetch(BASE + 'app.js')).text();
ok('15 the welcome names what is on the page', /\["Follow Your path to buy"/.test(app) && !/Follow How to acquire/.test(app));
ok('no page errors', !errors.length, errors);
await b.close();
console.log(bad ? `${bad} failed` : 'all passed');
process.exit(bad ? 1 : 0);
