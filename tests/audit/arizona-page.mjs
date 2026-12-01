// Arizona (owner, 2026-11-30: "add arizona"; docs/arizona.md): az.html is a
// full state page - its own 15-county basemap, the three ledgers with
// Arizona's own copy (Maricopa State CP, Maricopa tax-deeded land, Navajo
// back-tax auction), the header state picker naming Arizona, and the
// signed-out landing page linking it.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
pg.on('pageerror', e => errors.push(e.message));
await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());

await pg.goto(root + 'az.html#/lands', { waitUntil: 'networkidle' });
await pg.waitForTimeout(2500);
const page = await pg.evaluate(() => ({
  state: document.body.dataset.state,
  title: document.title,
  picker: (document.querySelector('#stateSelect') || {}).value || null,
  pickerHasAz: !!document.querySelector('#stateSelect option[value="AZ"]'),
  text: document.body.innerText,
}));
check('bodyIsArizona', page.state === 'AZ', page.state);
check('pickerSelectsArizona', page.picker === 'AZ' || page.pickerHasAz, page);
check('pageNoticeNamesTheSources', /Maricopa County's State CP lien list and unsold tax-deeded land, and Navajo County's back-tax land auction list/.test(page.text), page.text.slice(0, 400));

await pg.goto(root + 'az.html#/auctions', { waitUntil: 'networkidle' });
await pg.waitForTimeout(1500);
const auc = await pg.evaluate(() => document.body.innerText);
check('auctionCopyNamesNavajo', /Navajo County/.test(auc), auc.slice(0, 400));

await pg.goto(root + 'az.html#/certificates', { waitUntil: 'networkidle' });
await pg.waitForTimeout(1500);
const cert = await pg.evaluate(() => document.body.innerText);
check('certificateCopyNamesStateCp', /State CP/.test(cert) && /not the (land|property)/.test(cert), cert.slice(0, 400));
check('noTaxDeedWordsOnLiens', !/Lands Available/.test(cert), null);

// The basemap is Arizona's own: 15 counties, every name a real Arizona county.
const svg = await (await pg.request.get(root + 'az-counties.svg')).text();
const names = [...svg.matchAll(/data-county="([^"]+)"/g)].map(m => m[1]);
const AZ = ['Apache', 'Cochise', 'Coconino', 'Gila', 'Graham', 'Greenlee', 'La Paz', 'Maricopa', 'Mohave', 'Navajo', 'Pima', 'Pinal',
  'Santa Cruz', 'Yavapai', 'Yuma'];
check('basemapHas15Counties', names.length === 15 && AZ.every(n => names.includes(n)), names);
const cents = await (await pg.request.get(root + 'county-centroids.json')).json();
check('centroidsCoverArizona', cents.AZ && AZ.every(n => cents.AZ[n]), Object.keys(cents.AZ || {}));

// The signed-out landing page lists Arizona with the other states.
const landing = await (await pg.request.get(root + 'index.html')).text();
check('landingLinksArizona', landing.includes('<a href="az.html">Arizona</a>'), null);
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
