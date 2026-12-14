// Facts and search (2026-12-14, audits audit-learn-legal.md + audit-buyer-journey.md):
// a removed / past auction never offers a path to register or bid and never says
// "has passed" for a future date; a question in the search box goes to answers
// (Learn, the Buyer's Guide, Help); "land under 5000 in citrus" is understood;
// the County chip and the County dropdown stay one selection.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errs = [];
async function open(path, vp = { width: 1400, height: 900 }) {
  const ctx = await b.newContext({ viewport: vp });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errs.push(path + ': ' + e.message));
  await pg.goto(root + path, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1300);
  return pg;
}
const text = (pg, sel) => pg.evaluate(s => { const e = document.querySelector(s); return e ? e.innerText.replace(/\s+/g, ' ') : ''; }, sel);

// 1. A removed auction (fixture p2: dropped, sale date in the future).
{
  const pg = await open('index.html?tier=beginner#/auctions/p2');
  const g = await text(pg, '#detailModal .tier-guided, .tier-guided');
  check('removedGuidedStatement', /Removed from the county's sale list/.test(g) && /not open for bidding/i.test(g), g.slice(0, 400));
  check('removedNoRegisterBid', !/\bRegister\b|Place (a|your) bid|bidding starts/i.test(g), g.slice(0, 600));
  check('removedNoPassedForFuture', !/has passed/.test(g), g.slice(0, 400));
  const link = await pg.evaluate(() => { const e = document.querySelector('.tier-guided [data-auction-link]'); return e ? [e.dataset.auctionLink, e.textContent.trim(), e.tagName] : null; });
  check('removedLinkWording', link && link[0] === 'none' && /^Removed from the county's sale list · it was set for /.test(link[1]), link);
  check('removedClosedKey', await pg.evaluate(() => (document.querySelector('[data-auction-closed]') || {}).dataset?.auctionClosed) === 'removed');
  await pg.context().close();
}

// 2. Questions go to answers, never to a property filter.
{
  const pg = await open('index.html#/auctions');
  const r = await pg.evaluate(() => ['what is a tax deed', 'how do I redeem?', 'what is a tax lien certificate', 'citrus', '123 main st', 'land under 5000 in citrus'].map(q => [q, window.__tdwSearchAnswers(q)]));
  const by = Object.fromEntries(r);
  check('questionDetected', by['what is a tax deed'].question && by['how do I redeem?'].question && !by['citrus'].question && !by['123 main st'].question && !by['land under 5000 in citrus'].question, r);
  check('taxDeedAnswers', JSON.stringify(by['what is a tax deed'].answers) === JSON.stringify(['#/learn?lesson=auctions-find', '#/guide?ledger=AUCTIONS&step=find', '#/help?topic=faq']), by['what is a tax deed']);
  check('lienAnswers', by['what is a tax lien certificate'].answers[0] === '#/learn?lesson=liens-find', by['what is a tax lien certificate']);
  check('redeemAnswers', by['how do I redeem?'].answers[0] === '#/learn?lesson=auctions-risks', by['how do I redeem?']);
  await pg.fill('#globalSearchInput', 'what is a tax deed');
  await pg.waitForTimeout(500);
  const dd = await text(pg, '#globalSearchResults');
  check('questionDropdownAnswers', /Answers/i.test(dd) && /How a tax sale auction works/.test(dd) && !/No .* property/.test(dd) && !/Understood as/.test(dd), dd.slice(0, 400));
  await pg.press('#globalSearchInput', 'Enter');
  await pg.waitForTimeout(1500);
  check('questionEnterOpensLesson', /#\/learn\?lesson=auctions-find/.test(await pg.evaluate(() => location.hash)), await pg.evaluate(() => location.hash));
  await pg.context().close();
}

// 3. "land under 5000 in citrus": kind, price and county are all understood.
{
  const pg = await open('index.html#/lands');
  const n = await pg.evaluate(() => window.__tdwParseNaturalQuery('land under 5000 in citrus', ['Citrus', 'Bay', 'Baker']));
  check('landQueryParsed', n.type === 'Vacant Lot' && n.max === 5000 && n.county === 'Citrus' && n.text === '', n);
  const lol = await pg.evaluate(() => window.__tdwParseNaturalQuery("land o' lakes", []));
  check('landOLakesNotAType', !lol.type, lol);
  await pg.fill('#globalSearchInput', 'land under 5000 in citrus');
  await pg.waitForTimeout(500);
  const dd = await text(pg, '#globalSearchResults');
  check('landQueryChips', /Understood as/.test(dd) && /Citrus/.test(dd) && /Vacant Lot/.test(dd), dd.slice(0, 400));
  // The Citrus row (p15) publishes no price, so a price limit leaves it out - the
  // dropdown offers to drop the limit, with the count that would give.
  check('relaxOffered', /Search again without the price limit \(1\)/.test(dd), dd.slice(0, 600));
  await pg.press('#globalSearchInput', 'Enter');
  await pg.waitForTimeout(900);
  const sel = await pg.evaluate(() => { const q = document.getElementById('countyQuick'); return q ? q.value : null; });
  check('countyDropdownFollowsChip', sel === 'Citrus', sel);
  await pg.context().close();
}

check('noPageErrors', !errs.length, errs);
await b.close();
process.exit(fail ? 1 : 0);
