// Owner, 2026-11-30: "remove the how to acquire stamp if not verified ... only
// stamped verified if we have the final link to the actual property".
// A Lands Available card shows "Verified: property link" only when the record
// carries this property's own page at the source (recordSourceLink scope
// "property"); a county-wide process or nothing verified shows no stamp.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const now = new Date().toISOString();
const lot = (id, extra) => Object.assign({ id, source: 'laft', ledger_type: 'buy', state: 'FL', county: 'Levy', case_no: 'CS-' + id,
  parcel: '09-' + id, address: '12 Oak St', status: 'available', prop_type: 'Vacant Residential', lien_level: 'unscreened', acreage: 1,
  source_id: 'fl_laft_pioneer', inventory_type: 'POST_SALE_FIXED_PRICE', source_authority: 'GOVERNMENT_PLATFORM', purchase_amount: 900,
  purchase_amount_kind: 'OPENING_BID', list_url: 'https://levy.example.gov/list', market: 20000, bid: 900,
  publication_status: 'APPROVED_GRANDFATHERED', last_seen_at: now, updated_at: now }, extra || {});
const rows = [
  lot('cs1', { url_auction: 'https://levy.example.gov/property/09-cs1', url_auction_kind: 'property' }),
  lot('cs2', { url_auction: 'https://levy.example.gov/list', url_auction_kind: 'county' })
];
const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
pg.on('pageerror', e => errors.push(e.message));
await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
await pg.addInitScript(r => { window.__stubExtraRows = r; }, rows);
await pg.goto(root + 'index.html?look=merged#/lands', { waitUntil: 'networkidle' });
await pg.waitForTimeout(2500);
const stampOf = id => pg.evaluate(i => { const c = document.querySelector(`.xt-acard[data-pid="${i}"]`); const s = c && c.querySelector('[data-stamp]'); return { card: !!c, stamp: s ? s.textContent.trim() : '', key: s ? s.dataset.stamp : '' }; }, id);
const withLink = await stampOf('cs1'), without = await stampOf('cs2');
check('propertyLinkCardIsStampedVerified', withLink.card && withLink.stamp === 'Verified: property link' && withLink.key === 'verified', withLink);
check('noPropertyLinkMeansNoStamp', without.card && without.stamp === '', without);
const anyOld = await pg.evaluate(() => /How to buy: (not yet )?confirmed/.test(document.getElementById('xpStage').innerText));
check('oldHowToBuyStampGone', anyOld === false, anyOld);
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
