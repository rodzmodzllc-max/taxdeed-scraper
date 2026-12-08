// "Check before you bid" sheet and "Add to my calendar" (2026-12-07):
// public/bid-sheet.js. Part 1 runs the module in node (dates, RFC 5545);
// part 2 opens the sheet on the fixture for the three ledgers; part 3 takes
// the download under the Content-Security-Policy of public/_headers.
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
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bidsheet-'));
fs.writeFileSync(path.join(dir, 'package.json'), '{"type":"module"}');
for (const f of ['bid-sheet.js', 'buyers-guide.js']) fs.copyFileSync(path.join(pub, f), path.join(dir, f));
const m = await import(pathToFileURL(path.join(dir, 'bid-sheet.js')).href);
fs.rmSync(dir, { recursive: true, force: true });

const TWO = 'Online registration ends at 5:00 PM on Friday, November 20, 2026; in-person registration ends at 4:00 PM on Monday, November 30, 2026. There is no registration on the morning of the sale, and the fee is $25.00.';
const dates = (t, s) => m.registrationDeadlines(t, s).map(x => x.date);
same('deadline.twoPrinted', dates(TWO, '2026-12-07'), ['2026-11-20', '2026-11-30']);
same('deadline.openedDateNotTaken', dates('Registration opened July 10, 2026 and ended at 12:00 PM on October 5, 2026.', '2026-10-06'), ['2026-10-05']);
same('deadline.ruleNeverComputed', dates('Registration closes five business days before the sale.', '2026-12-07'), []);
same('deadline.otherYear', dates(TWO, '2027-12-06'), []);
same('deadline.afterTheSale', dates(TWO, '2026-11-25'), ['2026-11-20']);
same('deadline.impossibleDate', dates('Registration ends on November 31, 2026.', '2026-12-07'), []);
same('deadline.otherSubject', dates('Payment is due by November 30, 2026.', '2026-12-07'), []);
same('deadline.noSaleDate', dates(TWO, ''), []);
const model = (scope, answer, status = 'VERIFIED') => ({ answer: () => ({ status, scope, answer, source_url: 'https://county.example.gov/a,b;c', source_title: 'Tax sale', verified_on: '2026-11-02' }) });
same('registration.countyOnlyDeadline', m.registrationFor(model('state', TWO), 'X', '2026-12-07'), null);
same('registration.unverified', m.registrationFor(model('county', TWO, 'NOT_FOUND'), 'X', '2026-12-07'), null);
same('registration.otherSaleNotShown', m.registrationFor(model('county', TWO), 'X', '2027-12-06'), null);
check('registration.ruleQuoted', m.registrationFor(model('county', 'Register five days before.'), 'X', '2026-12-07')?.deadlines.length === 0);

same('ics.escape', m.icsText('a\\b;c,d\r\ne\tf'), 'a\\\\b\\;c\\,d\\ne f');
const sale = { id: 'abc-1', date: '2026-12-31', today: '2026-11-25', current: true, kind: 'Tax-deed auction', title: '1 Niño St, Unit 2; rear', place: 'Horry County, SC', ident: 'Case 9', amount: 'Opening bid on the list: $1,000', link: 'https://county.example.gov/sale?d=1' };
const reg = { text: 'Registration ends December 20, 2026. ' + 'ñ'.repeat(90), url: 'https://county.example.gov/r', readOn: '2026-11-02', deadlines: [{ date: '2026-12-20', text: 'Registration ends December 20, 2026.' }, { date: '2026-11-20', text: 'Online registration ends November 20, 2026.' }] };
const ev = m.calendarEvents(sale, reg);
same('events.saleAndOpenDeadlineOnly', ev.map(e => e.date), ['2026-12-31', '2026-12-20']);
same('events.noDeadlineOneEvent', m.calendarEvents(sale, null).length, 1);
same('events.past', m.calendarEvents({ ...sale, date: '2026-11-24' }, reg), []);
same('events.today', m.calendarEvents({ ...sale, date: '2026-11-25' }, null).length, 1);
same('events.offTheList', m.calendarEvents({ ...sale, current: false }, reg), []);
same('events.badDate', m.calendarEvents({ ...sale, date: '2026-02-30' }, reg), []);
check('events.scriptLinkDropped', !/javascript/.test(m.buildIcs(m.calendarEvents({ ...sale, link: 'javascript:alert(1)' }, null))));
const ics = m.buildIcs(ev, new Date('2026-11-25T10:11:12.345Z'));
const raw = ics.split('\r\n'), flat = ics.replace(/\r\n /g, '').split('\r\n');
check('ics.crlfOnly', !/[^\r]\n|\r[^\n]/.test(ics) && ics.endsWith('END:VCALENDAR\r\n'));
check('ics.foldedAt75Octets', raw.every(l => Buffer.byteLength(l) <= 75) && raw.some(l => l.startsWith(' ')), raw.map(l => Buffer.byteLength(l)).filter(n => n > 75));
check('ics.foldKeepsCharacters', flat.some(l => l.includes('ñ'.repeat(90))) && !ics.includes('�'));
check('ics.allDay', flat.includes('DTSTART;VALUE=DATE:20261231') && flat.includes('DTEND;VALUE=DATE:20270101') && !/DTSTART(?!;VALUE=DATE)/.test(ics), flat);
check('ics.stamp', flat.filter(l => l === 'DTSTAMP:20261125T101112Z').length === 2, flat);
same('ics.stableUid', flat.filter(l => l.startsWith('UID:')), ['UID:sale-abc-1@taxacq.com', 'UID:registration-2026-12-20-abc-1@taxacq.com']);
check('ics.summaryEscaped', flat.includes('SUMMARY:Tax-deed auction: 1 Niño St\\, Unit 2\\; rear\\, Horry County\\, SC'), flat);
check('ics.linkAndConfirm', flat.filter(l => l.startsWith('DESCRIPTION:') && l.includes('Official source: https://county.example.gov/sale?d=1') && l.includes('Confirm with the county')).length === 2, flat);
for (const k of ['BEGIN:VCALENDAR', 'VERSION:2.0', 'BEGIN:VEVENT', 'END:VEVENT']) check('ics.has.' + k, flat.includes(k));

// ---------------------------------------------------------------- 2. the sheet
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
const errors = [];
const newPage = async (viewport = { width: 1280, height: 900 }) => {
  const pg = await b.newPage({ viewport, acceptDownloads: true });
  pg.on('pageerror', e => errors.push(e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  return pg;
};
const BTN = '[data-action="bidsheet"]:visible', CAL = '[data-action="addcal"]:visible';
const open = async (url, viewport) => {
  const pg = await newPage(viewport);
  await pg.goto(root + url, { waitUntil: 'networkidle' });
  await pg.locator(BTN).first().waitFor({ timeout: 20000 });
  return pg;
};
const openSheet = async pg => { await pg.locator(BTN).first().click(); await pg.waitForSelector('#bidSheet .bs-foot'); };
const read = pg => pg.evaluate(() => {
  const s = document.querySelector('#bidSheet'), body = s.querySelector('.bs-body');
  return { text: body.innerText, sections: [...s.querySelectorAll('[data-bs-section]')].map(x => x.dataset.bsSection),
    heading: s.querySelector('#bsTitle').textContent, overflow: body.scrollWidth - body.clientWidth,
    boxes: s.querySelectorAll('input[data-bs-key]').length,
    links: [...s.querySelectorAll('[data-bs-section="identity"] a')].map(a => a.href), focusIn: s.contains(document.activeElement) };
});
const ORDER = ['identity', 'money', 'records', 'map', 'gaps', 'office'];

// Auction, full record.
let pg = await open('index.html?tier=pro#/auctions/p5');
same('auction.button', await pg.locator(BTN).first().innerText(), 'Check before you bid');
check('auction.calendarButton', await pg.locator(CAL).count() === 1);
await openSheet(pg);
let r = await read(pg);
same('auction.order', r.sections, ORDER);
check('auction.facts', /500 Elm Way/.test(r.text) && /Opening Bid/i.test(r.text) && /\$8,000/.test(r.text) && /Sale date/.test(r.text) && /Registration/.test(r.text), r.text.slice(0, 900));
check('auction.officialLink', r.links.length === 1 && /charlotte\.realforeclose\.com/.test(r.links[0]), r.links);
check('auction.titleStatement', /TAXACQ does not check title/.test(r.text) && /Land records search/.test(r.text));
check('auction.gapsDoNotContradict', !/Registration, deposit and payment rules not verified/.test(r.text) || !/Is a deposit required[^\n]*\nPublished by the county/.test(r.text), r.text);
check('sheet.focusInside', r.focusIn);
// Tab stays in the dialog.
await pg.keyboard.press('Shift+Tab');
check('sheet.tabTrapped', (await read(pg)).focusIn);
// Ticks: counted, kept, and shared with the Guided checklist.
await pg.locator('#bidSheet input[data-bs-key="risks.liens"]').check();
await pg.locator('#bidSheet input[data-bs-key="sheet.identity"]').check();
await pg.waitForTimeout(900);
check('ticks.counted', /^2 of \d+ checked by you/.test(await pg.locator('#bidSheet .bs-meta').innerText()), await pg.locator('#bidSheet .bs-meta').innerText());
check('ticks.saysWhereKept', /saved to your account|this browser only/.test(await pg.locator('#bidSheet .bs-meta').innerText()));
const hash = await pg.evaluate(() => location.hash);
await pg.keyboard.press('Escape');
await pg.waitForTimeout(400);
const after = () => pg.evaluate(() => ({ sheet: !!document.querySelector('#bidSheet'), hash: location.hash, focus: document.activeElement?.dataset?.action, page: [...document.querySelectorAll('.detail-address')].some(x => x.getClientRects().length), locked: document.documentElement.classList.contains('bs-lock') }));
same('escape.closesOnlyTheSheet', await after(), { sheet: false, hash, focus: 'bidsheet', page: true, locked: false });
await openSheet(pg);
same('ticks.keptOnReopen', await pg.evaluate(() => [...document.querySelectorAll('#bidSheet input:checked')].map(x => x.dataset.bsKey).sort()), ['risks.liens', 'sheet.identity']);
await pg.goBack(); await pg.waitForTimeout(500);
same('back.closesOnlyTheSheet', await after(), { sheet: false, hash, focus: 'bidsheet', page: true, locked: false });
// Printed: the sheet alone, black on white, addresses written out.
await openSheet(pg);
await pg.emulateMedia({ media: 'print' });
const pr = await pg.evaluate(() => {
  const a = document.querySelector('#bidSheet [data-bs-section="identity"] a'), body = document.querySelector('#bidSheet .bs-body');
  return { others: [...document.body.children].filter(x => x.id !== 'bidSheet' && x.getClientRects().length).length, bar: document.querySelector('#bidSheet .bs-bar').getClientRects().length,
    url: getComputedStyle(a, '::after').content, color: getComputedStyle(body).color, bg: getComputedStyle(body).backgroundColor, overflow: getComputedStyle(body).overflowY };
});
check('print.onlyTheSheet', pr.others === 0 && pr.bar === 0 && pr.overflow === 'visible', pr);
check('print.urlsVisible', /https:\/\/charlotte\.realforeclose\.com/.test(pr.url), pr.url);
check('print.blackOnWhite', pr.color === 'rgb(0, 0, 0)' && pr.bg === 'rgb(255, 255, 255)', pr);
await pg.close();

// The same auction on the Guided page at phone width.
pg = await open('index.html?tier=beginner#/auctions/p5', { width: 390, height: 844 });
same('guided.buttonsOnOneRow', await pg.evaluate(() => new Set([...document.querySelectorAll('.bs-actions .bs-btn')].filter(x => x.getClientRects().length).map(x => Math.round(x.getBoundingClientRect().top))).size), 1);
await openSheet(pg);
r = await read(pg);
check('guided.noSidewaysScroll', r.overflow === 0, r.overflow);
await pg.locator('#bidSheet input[data-bs-key="risks.liens"]').check();
await pg.waitForTimeout(900);
await pg.locator('#bidSheet .bs-close').click();
await pg.waitForTimeout(500);
const guided = await pg.evaluate(() => { const t = document.querySelector('[data-tier-task="risks.liens"]'); return t && { pressed: t.getAttribute('aria-pressed') || t.getAttribute('aria-checked'), checked: t.checked, cls: t.className }; });
check('ticks.sharedWithGuided', !!guided && (guided.pressed === 'true' || guided.checked === true || /\b(on|done)\b/.test(guided.cls)), guided);
await pg.close();

// Available and certificate: "buy", never our own "bid", and no calendar.
for (const [name, url, no] of [['available', 'index.html?tier=beginner#/lands/p15', /\bbid(ding|der)?\b/i], ['certificate', 'index.html?tier=pro#/certificates/p4', /before you bid|opening bid|highest bid/i]]) {
  pg = await open(url, { width: 390, height: 844 });
  same(name + '.button', await pg.locator(BTN).first().innerText(), 'Check before you buy');
  same(name + '.noCalendar', await pg.locator(CAL).count(), 0);
  await openSheet(pg);
  r = await read(pg);
  same(name + '.order', r.sections, ORDER);
  // A statute's own sentence may say "opening bid"; our words may not.
  const own = r.text.split('\n').filter(l => !/^(Statewide rule|Published by the county):/.test(l)).join('\n');
  check(name + '.neverSaysBid', !no.test(own), own.match(no));
  check(name + '.titleStatement', /TAXACQ does not check title/.test(r.text));
  check(name + '.noSidewaysScroll', r.overflow === 0, r.overflow);
  await pg.close();
}

// Another state: its own county's page, no Florida wording.
pg = await open('tx.html?tier=pro#/auctions/ptx5');
await openSheet(pg);
r = await read(pg);
check('texas.sheet', /Atascosa County, TX/.test(r.text) && !/Florida/.test(r.text), r.text.slice(0, 400));
await pg.close();

// A sale that has passed has neither button.
pg = await newPage();
await pg.goto(root + 'index.html?tier=pro#/auctions/p13', { waitUntil: 'networkidle' });
await pg.waitForTimeout(3000);
same('past.noButtons', await pg.evaluate(() => document.querySelectorAll('[data-action="bidsheet"][data-pid="p13"], [data-action="addcal"][data-pid="p13"]').length), 0);
await pg.close();

// ---------------------------------------------------------------- 3. download under the real CSP
const csp = /Content-Security-Policy:\s*(.+)/.exec(fs.readFileSync(path.join(pub, '_headers'), 'utf8'))[1].trim();
pg = await newPage();
const blocked = [];
pg.on('console', c => { if (/Content Security Policy/i.test(c.text()) && /blob:|bid-sheet|\.ics/.test(c.text())) blocked.push(c.text()); });
await pg.route(u => /\/index\.html$/.test(u.pathname), async route => {
  const res = await route.fetch();
  // 'unsafe-inline' only for the fixture's inline import map.
  await route.fulfill({ response: res, headers: { ...res.headers(), 'content-security-policy': csp.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'") } });
});
await pg.goto(root + 'index.html?tier=pro#/auctions/p5', { waitUntil: 'networkidle' });
await pg.locator(CAL).first().waitFor({ timeout: 20000 });
check('csp.applied', await pg.evaluate(() => { try { const i = document.createElement('iframe'); let hit = false; document.addEventListener('securitypolicyviolation', () => { hit = true; }); i.src = 'https://example.com/'; document.body.appendChild(i); return new Promise(r => setTimeout(() => { i.remove(); r(hit); }, 500)); } catch { return false; } }));
const [dl] = await Promise.all([pg.waitForEvent('download', { timeout: 15000 }), pg.locator(CAL).first().click()]);
const file = fs.readFileSync(await dl.path(), 'utf8'), lines = file.replace(/\r\n /g, '').split('\r\n');
const day = (/DTSTART;VALUE=DATE:(\d{8})/.exec(file) || [])[1] || '';
check('download.name', dl.suggestedFilename() === `taxacq-sale-${day.replace(/(\d{4})(\d\d)(\d\d)/, '$1-$2-$3')}.ics`, dl.suggestedFilename());
check('download.oneSaleEvent', lines.filter(l => l === 'BEGIN:VEVENT').length === 1 && lines.includes('UID:sale-p5@taxacq.com'), lines);
check('download.content', lines.some(l => /^SUMMARY:.*500 Elm Way.*Charlotte County/.test(l)) && lines.some(l => /^DESCRIPTION:.*charlotte\.realforeclose\.com.*Confirm with the county/.test(l)), lines);
same('csp.nothingBlocked', blocked, []);
same('noPageErrors', errors, []);
await b.close();
console.log(fail ? `${fail} failed` : 'all passed');
process.exit(fail ? 1 : 0);
