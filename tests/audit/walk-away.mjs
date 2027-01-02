// "Your walk-away bid" (owner, 2027-01-02): public/walk-away.js.
// Part 1 runs the pure calculation in node (missing value, opening bid above
// the walk-away, percent vs dollar profit, negatives floored, the buyer's
// premium read from the county's own words, storage). Part 2 opens the card
// on the fixture: full record, Guided at phone width, typing, saving, Reset,
// and no card on a certificate.
import { chromium } from 'playwright';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const pub = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got === undefined ? null : got))); if (!ok) fail++; };
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), got);

// ---------------------------------------------------------------- 1. node
// The repository has no "type": "module", so node reads a copy that has.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'walkaway-'));
fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
fs.copyFileSync(path.join(pub, 'walk-away.js'), path.join(dir, 'walk-away.js'));
const m = await import(pathToFileURL(path.join(dir, 'walk-away.js')).href);
fs.rmSync(dir, { recursive: true, force: true });

const base = (o = {}) => Object.assign(m.initialInputs(100000, null), o);
// Defaults: $3,000 title, $500 closing, 20% profit, nothing else.
let r = m.walkAway(base());
same('defaults.walkAway', r.walkAway, 100000 - 3000 - 500 - 20000);
same('defaults.lines', r.lines.map(l => [l.key, l.amount]), [['repairs', 0], ['liens', 0], ['title', 3000], ['closing', 500], ['holding', 0], ['profit', 20000]]);
same('defaults.values', [m.DEFAULTS.title, m.DEFAULTS.closing, m.DEFAULTS.profitPct, m.DEFAULTS.profitMode, m.DEFAULTS.liens], [3000, 500, 20, 'pct', 0]);

// Missing value: no walk-away, no made-up zero.
r = m.walkAway(m.initialInputs(null, null));
same('missing.noResult', [r.ok, r.walkAway, r.value], [false, 0, null]);
same('missing.verdict', m.verdict(r, 8000).key, 'missing');
same('missing.zeroValueIsMissing', m.walkAway(m.initialInputs(0, null)).ok, false);
check('missing.outSaysEnterValue', /Enter the value after repairs/.test(m.outHtml({ esc: String, opening: 8000, openingLabel: 'Opening bid', value: null }, m.initialInputs(null, null))));

// Opening bid above the walk-away.
r = m.walkAway(base({ repairs: 60000 }));
same('over.walkAway', r.walkAway, 16500);
same('over.verdict', m.verdict(r, 20000), { key: 'over', room: -3500 });
same('room.verdict', m.verdict(r, 5000), { key: 'room', room: 11500 });
same('tight.verdict', m.verdict(r, 15000).key, 'tight');        // room 1,500 < 10% of 16,500
same('tight.edge', m.verdict(r, 16500 - 1650).key, 'room');      // exactly 10% is room
same('none.verdict', m.verdict(r, null).key, 'none');
same('none.zeroBidIsNone', m.verdict(r, 0).key, 'none');
check('over.text', /Opening bid already above your walk-away/.test(m.outHtml({ esc: String, value: 100000, valueLabel: 'X', opening: 20000, openingLabel: 'Opening bid' }, base({ repairs: 60000 }))));

// Percent vs dollar profit.
same('profit.pct', m.walkAway(base({ profitPct: 10 })).walkAway, 100000 - 3500 - 10000);
same('profit.usd', m.walkAway(base({ profitMode: 'usd', profitUsd: 7500 })).walkAway, 100000 - 3500 - 7500);
same('profit.usdIgnoresPct', m.walkAway(base({ profitMode: 'usd', profitUsd: 0, profitPct: 50 })).walkAway, 96500);
same('profit.lineNote', m.walkAway(base({ profitMode: 'usd', profitUsd: 7500 })).lines.find(l => l.key === 'profit'), { key: 'profit', amount: 7500, pct: null, usd: true });

// Holding costs: (taxes + insurance) x months.
same('holding.math', m.walkAway(base({ taxesMonthly: 150, insuranceMonthly: 100, months: 8 })).lines.find(l => l.key === 'holding').amount, 2000);

// Negatives floored: a negative cost is not a discount, and there is no negative bid.
same('floor.negativeCosts', m.walkAway(base({ repairs: -5000, liens: '-1', title: -3000, closing: 'abc', profitPct: -20 })).walkAway, 100000);
same('floor.negativeResult', m.walkAway(base({ repairs: 250000 })).walkAway, 0);
const noBid = m.outHtml({ esc: String, value: 2000, valueLabel: 'X', opening: 500, openingLabel: 'Opening bid' }, m.initialInputs(2000, null));
check('floor.noDollarZeroBid', !/\$0\b/.test(noBid) && /No bid/.test(noBid) && /no bid makes sense/.test(noBid), noBid);
same('floor.negativeResultVerdict', m.verdict(m.walkAway(base({ repairs: 250000 })), 1000).key, 'over');
same('parse.typedMoney', [m.toAmount('$12,500'), m.toAmount(''), m.toAmount(null), m.toAmount(-3), m.toValue(''), m.toValue('0'), m.toValue('95,000')], [12500, 0, 0, 0, null, null, 95000]);

// Buyer's premium: only a percentage the county's words state, taken out of the room.
r = m.walkAway(base(), 10);
same('premium.walkAway', [r.left, r.walkAway, r.premium], [76500, Math.floor(76500 / 1.1), 76500 - Math.floor(76500 / 1.1)]);
check('premium.bidPlusPremiumFits', r.walkAway * 1.1 <= r.left);
same('premium.ignoredWhenAbsurd', m.walkAway(base(), 80).walkAway, 76500);
same('premium.read', [
  m.buyerPremiumPct("The total is the winning bid plus a 10% buyer's premium, the current summer taxes, and a $30 deed recording fee."),
  m.buyerPremiumPct('Winning Bid Amount + 10% of Winning Bid Amount (Buyer’s Premium) + Current Taxes = Grand Total'),
  m.buyerPremiumPct("A buyer's premium of 5 percent is added."),
  m.buyerPremiumPct('It is a premium auction: bidders may bid above the minimum; premiums are never returned and draw no interest.'),
  m.buyerPremiumPct('The buyer pays the recording fee and 7% documentary stamps.'),
  m.buyerPremiumPct("A buyer's premium is charged."),
  m.buyerPremiumPct('')
], [10, 10, 5, null, null, null, null]);

// Storage: per property, reset removes it.
const mem = () => { const d = new Map(); return { getItem: k => (d.has(k) ? d.get(k) : null), setItem: (k, v) => d.set(k, String(v)), removeItem: k => d.delete(k), d }; };
const st = mem();
same('storage.key', m.storageKey('p5'), 'tdw-walkaway-p5');
m.save(st, 'p5', base({ repairs: 4000, profitMode: 'usd', profitUsd: 9000, junk: 1 }));
check('storage.keyHasId', st.d.has('tdw-walkaway-p5') && !st.d.has('tdw-walkaway-p6'));
const back = m.initialInputs(100000, m.loadSaved(st, 'p5'));
same('storage.roundTrip', [back.repairs, back.profitMode, back.profitUsd, back.title, 'junk' in back], [4000, 'usd', 9000, 3000, false]);
same('storage.otherProperty', m.initialInputs(50000, m.loadSaved(st, 'p6')).value, 50000);
m.reset(st, 'p5');
same('storage.reset', m.loadSaved(st, 'p5'), null);
st.setItem('tdw-walkaway-bad', '{not json');
same('storage.badJson', m.loadSaved(st, 'bad'), null);
same('storage.noStore', [m.save(null, 'x', base()), m.loadSaved(null, 'x')], [false, null]);

// Markup: labels tied to inputs, the footer line, no NaN, the value's source named.
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ctx = { id: 'p<5>', esc, value: 95000, valueLabel: '2025 County Just Value', opening: 8000, openingLabel: 'Opening bid', premium: null };
const card = m.cardHtml(ctx, m.initialInputs(95000, null));
const ids = [...card.matchAll(/<input id="([^"]+)"/g)].map(x => x[1]);
check('markup.everyInputLabelled', ids.length >= 10 && ids.every(id => card.includes(`for="${id}"`)), ids);
check('markup.footer', card.includes("A planning tool, not investment advice. Check the county's rules and title before bidding."));
check('markup.helpLines', card.includes('Check the county guide: some liens survive a tax deed.') && card.includes('Costs vary by state; check the county guide.'));
check('markup.valueSourceNamed', card.includes("Prefilled from the record&#39;s 2025 County Just Value") || card.includes("Prefilled from the record's 2025 County Just Value"), card.slice(0, 1200));
check('markup.idEscaped', !card.includes('p<5>'));
check('markup.noPremiumWithoutData', !/premium/i.test(card));
check('markup.premiumWithData', /Buyer's premium: 10% of the winning bid/.test(m.cardHtml({ ...ctx, premium: { pct: 10, url: 'https://x.gov', title: 'Tax sale' } }, m.initialInputs(95000, null))));
const out = m.outHtml(ctx, m.initialInputs(95000, null));
check('out.stop', /Stop bidding at<\/span> <b class="wa-stop-n" data-wa-stop>\$72,500<\/b>/.test(out), out);
check('out.opening', /Opening bid on the record<\/span> <b>\$8,000<\/b>/.test(out), out);
check('out.verdictRoom', /data-wa-verdict="room">Room to bid: \$64,500 between the opening bid and your walk-away/.test(out), out);
check('out.mathLineByLine', ['Value after repairs', 'Repairs', 'Liens or back taxes that survive', 'Title work / quiet title', 'Closing and recording fees', 'Holding costs', 'Target profit', 'Left for the bid'].every(t => out.includes(t)) && !/NaN|undefined/.test(out));
check('note.edited', /Your number\. The record's 2025 County Just Value is \$95,000\./.test(m.valueNoteText(ctx, { value: 120000 })));

// ---------------------------------------------------------------- 2. the card
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
const errors = [];
const newPage = async (viewport = { width: 1280, height: 900 }) => {
  const pg = await b.newPage({ viewport });
  pg.on('pageerror', e => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r2 => r2.abort());
  return pg;
};
const CARD = '.wa-card:visible';
const open = async (url, viewport) => {
  const pg = await newPage(viewport);
  await pg.goto(root + url, { waitUntil: 'networkidle' });
  await pg.locator(`${CARD} [data-wa-stop], ${CARD} [data-wa-verdict]`).first().waitFor({ timeout: 20000 });
  return pg;
};
const read = pg => pg.evaluate(() => {
  const c = [...document.querySelectorAll('.wa-card')].find(x => x.getClientRects().length);
  const q = s => (c.querySelector(s) || {}).textContent || '';
  return { stop: q('[data-wa-stop]'), verdict: c.querySelector('[data-wa-verdict]').dataset.waVerdict, verdictText: q('[data-wa-verdict]'),
    open: q('.wa-open b'), value: c.querySelector('[data-wa-field="value"]').value, note: q('[data-wa-value-note]'),
    head: q('.detail-section-head'), foot: q('.wa-foot'), overflow: c.scrollWidth - c.clientWidth,
    rows: [...c.querySelectorAll('.wa-table tr')].length, stored: localStorage.getItem('tdw-walkaway-p5') };
});
const type = async (pg, field, v) => { const i = pg.locator(`${CARD} [data-wa-field="${field}"]`).first(); await i.fill(String(v)); await pg.waitForTimeout(50); };

let pg = await open('index.html?tier=pro#/auctions/p5');
let c = await read(pg);
same('page.heading', c.head.trim(), 'Your walk-away bid');
same('page.sample', [c.stop, c.open, c.verdict, c.value], ['$72,500', '$8,000', 'room', '95000']);
check('page.valueSource', /Prefilled from the record's County Just Value/.test(c.note), c.note);
check('page.mathShown', c.rows >= 9, c.rows);
check('page.footer', /A planning tool, not investment advice/.test(c.foot));
check('page.nothingSavedUntilTyped', c.stored === null, c.stored);
await type(pg, 'repairs', 64000);
c = await read(pg);
same('type.tight', [c.stop, c.verdict], ['$8,500', 'tight']);
await type(pg, 'repairs', 70000);
c = await read(pg);
same('type.over', [c.stop, c.verdict, c.verdictText], ['$2,500', 'over', 'Opening bid already above your walk-away']);
check('type.saved', JSON.parse(c.stored || '{}').repairs === 70000, c.stored);
// Dollars instead of percent.
await pg.locator(`${CARD} input[data-wa-mode][value="usd"]`).first().check();
await type(pg, 'profitUsd', 5000);
c = await read(pg);
same('profit.dollars', [c.stop, c.verdict], ['$16,500', 'room']);
// Kept after a reload.
await pg.reload({ waitUntil: 'networkidle' });
await pg.locator(`${CARD} [data-wa-stop]`).first().waitFor({ timeout: 20000 });
c = await read(pg);
same('reload.kept', [c.stop, JSON.parse(c.stored).profitMode], ['$16,500', 'usd']);
// Reset: back to the record and the defaults, nothing stored.
await pg.locator(`${CARD} [data-wa-reset]`).first().click();
await pg.waitForTimeout(100);
c = await read(pg);
same('reset.defaults', [c.stop, c.verdict, c.stored], ['$72,500', 'room', null]);
check('reset.focusStays', await pg.evaluate(() => !!document.activeElement && document.activeElement.hasAttribute('data-wa-reset')));
await type(pg, 'value', 150000);
check('value.edited', /Your number\. The record's County Just Value is \$95,000\./.test((await read(pg)).note), (await read(pg)).note);
await pg.locator(`${CARD} [data-wa-reset]`).first().click();
await pg.close();

// Guided page at phone width: the card is there and fits.
pg = await open('index.html?tier=beginner#/auctions/p5', { width: 390, height: 844 });
c = await read(pg);
same('guided.sample', [c.stop, c.verdict], ['$72,500', 'room']);
check('guided.noSidewaysScroll', c.overflow <= 0, c.overflow);
check('guided.tapTargets', await pg.evaluate(() => [...document.querySelectorAll('.wa-card input[data-wa-field]')].filter(x => x.getClientRects().length).every(x => x.getBoundingClientRect().height >= 44)));
await pg.close();

// Available: the amount under its own label. Certificate: no card.
pg = await open('index.html?tier=pro#/lands/p3');
c = await read(pg);
check('available.card', /^\$/.test(c.stop) && c.open === '$2,000', c);
await pg.close();
pg = await newPage();
await pg.goto(root + 'index.html?tier=pro#/certificates/p4', { waitUntil: 'networkidle' });
await pg.locator('.detail-address:visible').first().waitFor({ timeout: 20000 });
same('certificate.noCard', await pg.locator('.wa-card').count(), 0);
await pg.close();

same('noPageErrors', errors, []);
await b.close();
console.log(fail ? `\n${fail} FAILED` : '\nALL PASS');
process.exit(fail ? 1 : 0);
