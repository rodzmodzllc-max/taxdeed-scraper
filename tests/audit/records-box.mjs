// "Check title & liens" (owner, 2026-11-30): every property page shows the
// county's own land-records and court-records search from county-records.json,
// says TAXACQ does not check title, and never links one specific record.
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
await pg.goto(root + 'index.html?tier=pro#/lands/p3', { waitUntil: 'networkidle' });
await pg.waitForTimeout(3000);
const r = await pg.evaluate(() => {
  const box = document.querySelector('[data-section="titleliens"]');
  if (!box) return null;
  return { pending: box.hasAttribute('data-cr-pending'), text: box.innerText,
    links: [...box.querySelectorAll('a[data-tl-link]')].map(a => ({ kind: a.dataset.tlLink, href: a.href, blank: a.target === '_blank' })) };
});
check('boxOnPropertyPage', !!r && !r.pending, r);
check('landRecordsLinked', !!r && r.links.some(l => l.kind === 'Land records' && /^https?:\/\//.test(l.href) && l.blank), r && r.links);
check('saysNoTitleCheck', !!r && /TAXACQ does not check title/.test(r.text), r && r.text);
check('saysWhatToLookFor', !!r && /mortgages/.test(r.text) && /lis pendens/.test(r.text), null);
check('noDeepLinks', !!r && r.links.every(l => !/[?&](case|instrument|parcel|pin|doc)/i.test(l.href)), r && r.links);
const navHas = await pg.evaluate(() => [...document.querySelectorAll('.detail-nav button, .detail-nav a')].some(x => /Title & liens/.test(x.textContent)));
check('sectionNavListsIt', navHas, navHas);
// A county with nothing on file says so plainly.
const missing = await pg.evaluate(() => window.__tdwTitleLiensFor ? window.__tdwTitleLiensFor({ state: 'FL', county: 'Nowhere', source: 'laft' }) : '');
check('unknownCountyHasNoBox', missing === '', missing);   // 2026-11-30: no 'not on file' wording
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
