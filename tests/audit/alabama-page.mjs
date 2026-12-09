// Alabama (docs/alabama.md, 2026-12-07): al.html is a full state page. The
// State's list gives no address and no price, so the page must say how a price
// is obtained, the year the property was sold to the State, what a buyer
// receives (an assignment under three years, a tax deed over three), that
// neither gives clear title, and the date on the list.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const SHOTS = process.env.SHOTS || '';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function open(viewport, hash) {
  const ctx = await b.newContext({ viewport });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'al.html' + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  return pg;
}
const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: `${SHOTS}/${name}.png` }); };

const pg = await open({ width: 1280, height: 900 }, '#/lands');
const list = await pg.evaluate(() => ({
  state: document.body.dataset.state,
  picker: (document.querySelector('#stateSelect') || {}).value || null,
  cards: document.querySelectorAll('.prop-card').length,
  text: document.body.innerText,
}));
check('bodyIsAlabama', list.state === 'AL' && list.picker === 'AL', [list.state, list.picker]);
check('listCopy', /no street address and no price/.test(list.text), list.text.slice(0, 600));
check('fourFixtureCards', list.cards === 4, list.cards);
const certLines = await pg.evaluate(() => [...document.querySelectorAll('.prop-card [data-al-cert]')].map(e => e.textContent).sort());
check('repeatedParcelCardsNameTheirCertificate', JSON.stringify(certLines) === JSON.stringify(['Certificate 03090001 (one of 2 on this parcel)', 'Certificate 03210004 (one of 2 on this parcel)']), certLines);
if (SHOTS) { await pg.locator('.prop-card [data-al-cert]').first().evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(pg, 'al-desktop-certs'); }
check('noUndefined', !/undefined|NaN/.test(list.text), null);
await shot(pg, 'al-desktop-list');

const detail = async (id, width) => {
  const p = await open(width === 390 ? { width: 390, height: 844 } : { width: 1280, height: 900 }, '#/lands/' + id);
  const text = await p.evaluate(() => {
    const el = [...document.querySelectorAll('#detailModal, #detailPanel')].find(e => e.offsetParent !== null || getComputedStyle(e).position === 'fixed');
    return (el || document.body).textContent.replace(/\s+/g, ' ');
  });
  return { p, text, over: await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) };
};
const old = await detail('pal1', 1280);
check('soldToTheState', /Sold to the State/.test(old.text) && /2009/.test(old.text), old.text.slice(0, 1500));
check('over3IsATaxDeed', /Tax deed \(held over three years\)/.test(old.text), null);
check('receivesIsInTheOpenBlock', await old.p.locator('[data-acq-q]:visible dt', { hasText: 'What you receive' }).count() === 1, null);
check('noClearTitle', /neither one gives clear title/.test(old.text), null);
check('applicationLinkAndPhone', (await old.p.locator('a[href^="https://stateofalabamaalsf.tylerhost.net"]').count()) > 0 && /334-242-1525/.test(old.text), null);
check('onlineApplicationNotADownload', /Start application/.test(old.text) && !/Download application/.test(old.text) && /Multi-step State process/.test(old.text), old.text.slice(0, 1500));
check('listDateShown', /Nov 25, 2026/.test(old.text), old.text.slice(0, 2500));
check('noPriceShown', !/\$\d/.test(old.text.replace(/\$0\b/g, '')), (old.text.match(/.{30}\$\d.{20}/g) || []).slice(0, 4));
await shot(old.p, 'al-desktop-detail');
if (SHOTS) { await old.p.locator('[data-acq-q]:visible dt', { hasText: 'What you receive' }).first().scrollIntoViewIfNeeded(); await shot(old.p, 'al-desktop-detail-2'); }
// One parcel, two certificates (2026-12-08): both stay, and each names the other.
check('otherCertificateNamed', /under 2 certificates\. This one is 03090001; also 03210004 \(sold to the State in 2021\)/.test(old.text), (old.text.match(/Other certificates.{200}/) || [])[0]);
await old.p.locator('[data-acq-q]:visible .link-btn', { hasText: '03210004' }).first().click();
await old.p.waitForTimeout(800);
check('otherCertificateOpens', /This one is 03210004; also 03090001/.test(await old.p.evaluate(() => document.body.textContent.replace(/\s+/g, ' '))), null);
const recent = await detail('pal2', 1280);
check('under3IsAnAssignment', /Assignment of the tax sale certificate, not a deed/.test(recent.text), null);
check('singleCertificateSaysNothing', !/Other certificates/.test(recent.text), null);
const edge = await detail('pal3', 1280);
check('thirdYearSaysEither', /Assignment of the certificate or a tax deed, depending on the date/.test(edge.text), null);

// Phone.
const ph = await open({ width: 390, height: 844 }, '#/lands');
check('phoneNoSideScroll', (await ph.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)) <= 0, null);
await shot(ph, 'al-phone-list');
const phd = await detail('pal1', 390);
check('phoneDetail', /Sold to the State/.test(phd.text) && phd.over <= 0, phd.over);
await shot(phd.p, 'al-phone-detail');
if (SHOTS) { await phd.p.locator('[data-acq-q]:visible dt', { hasText: 'What you receive' }).first().evaluate(e => e.scrollIntoView({ block: 'center' })); await phd.p.waitForTimeout(400); await shot(phd.p, 'al-phone-detail-2'); }

// The basemap is Alabama's own: 67 counties, each with a centroid.
const svg = await (await pg.request.get(root + 'al-counties.svg')).text();
const names = [...new Set([...svg.matchAll(/data-county="([^"]+)"/g)].map(m => m[1]))];
const cents = await (await pg.request.get(root + 'county-centroids.json')).json();
check('basemapAndCentroids67', names.length === 67 && names.every(n => (cents.AL || {})[n]), names.length);
const landing = await (await pg.request.get(root + 'index.html')).text();
check('landingLinksAlabama', landing.includes('<a href="al.html">Alabama</a>'), null);
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
