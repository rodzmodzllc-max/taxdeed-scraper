// The free company directory (owner, 2026-12-08): the form page, the group in
// "Who can help you finish" and the admin review. Stub knob: ?companies=1|sponsored
// = migration 055 applied. SHOTS=<folder> also saves screenshots.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const shot = async (pg, name, o) => { if (process.env.SHOTS) await pg.screenshot({ path: `${process.env.SHOTS}/${name}.png`, ...o }); };
const overflow = pg => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const open = async (url, vp, opts = {}) => {
  const ctx = await browser.newContext({ viewport: vp, ...opts });
  const pg = await ctx.newPage();
  pg.errs = []; pg.on('pageerror', e => pg.errs.push(e.message));
  pg.sent = [];
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => {
    if (!/company-listing$/.test(r.request().url())) return r.abort();
    pg.sent.push(r.request().postData());
    return r.fulfill({ status: 200, contentType: 'text/html', body: 'stored' });
  });
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(opts.javaScriptEnabled === false ? 200 : 1600);
  return pg;
};

for (const [size, vp] of [['phone', { width: 360, height: 740 }], ['desktop', { width: 1280, height: 900 }]]) {
  const t = size + '-';
  let pg = await open(root + 'list-your-company.html', vp);
  const words = await pg.innerText('main');
  check(t + 'says-the-terms', /free now/.test(words) && /person reviews each/.test(words) && /not an endorsement/.test(words) && /do not check the quality/.test(words) && /no fee for a customer/.test(words) && !/forever|always free/i.test(words), words.slice(0, 600));
  check(t + 'no-result-shown-yet', await pg.evaluate(() => [...document.querySelectorAll('.lc-result')].every(e => !e.offsetParent)), null);
  check(t + 'page-no-overflow', await overflow(pg) <= 1, await overflow(pg));
  await shot(pg, t + 'form', { fullPage: true });
  await pg.fill('[name=company_name]', 'FIXTURE Title'); await pg.selectOption('[name=service]', 'title');
  await pg.selectOption('#lcState', 'FL'); await pg.waitForTimeout(150);
  check(t + 'county-list', await pg.locator('#lcPickList input').count() === 67 && !(await pg.locator('#lcCounties').isVisible()), null);
  await pg.fill('[name=email]', 'fixture@example.com'); await pg.check('[name=represents]'); await pg.check('[name=terms]');
  await pg.fill('[name=phone]', '555 010 0100');
  await pg.click('#listForm button'); await pg.waitForTimeout(200);
  check(t + 'needs-an-area', pg.sent.length === 0, pg.sent);
  await pg.check('#lcPickList input[value="Citrus"]'); await pg.check('#lcPickList input[value="Bay"]');
  await pg.fill('#lcPhone', '');
  await pg.click('#listForm button'); await pg.waitForTimeout(200);
  check(t + 'needs-a-way-to-reach', pg.sent.length === 0, pg.sent);
  await pg.fill('#lcPhone', '555 010 0100');
  await pg.locator('#lcState').scrollIntoViewIfNeeded(); await shot(pg, t + 'form-filled');
  await pg.click('#listForm button'); await pg.waitForTimeout(700);
  const body = new URLSearchParams(pg.sent[0] || '');
  check(t + 'sends-the-fields', pg.sent.length === 1 && body.get('counties') === 'Bay, Citrus' && body.get('company_fax') === '' && !body.has('status') && !body.has('sponsored'), pg.sent);
  check(t + 'page-no-errors', !pg.errs.length, pg.errs); await pg.context().close();
  pg = await open(root + 'list-your-company.html#sent', vp);
  check(t + 'says-it-arrived', await pg.locator('#sent').isVisible() && !(await pg.locator('#problem').isVisible()), null);
  await shot(pg, t + 'sent'); await pg.context().close();

  for (const [n, tier] of [['guided', 'beginner'], ['full', 'pro']]) {
    pg = await open(`${BASE}?companies=1&tier=${tier}#/lands/p15`, vp);
    await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
    await pg.waitForTimeout(300);
    const box = pg.locator('[data-section="closinghelp"]:visible').first();
    const r = await box.evaluate(b => { const g = b.querySelector('.ch-listed'); return { names: [...g.querySelectorAll('li b')].map(x => x.textContent.trim()), text: g.textContent, hrefs: [...g.querySelectorAll('a')].map(a => a.getAttribute('href')),
      official: b.querySelectorAll('.ch-role .ch-list li').length, mixed: !!b.querySelector('.ch-role [data-listed]') }; });
    check(t + n + '-own-group-for-this-county', r.names.join('|') === 'FIXTURE Alpha Title|FIXTURE Statewide Attorney' && /Companies that listed themselves/.test(r.text) && r.official > 0 && !r.mixed, r);
    check(t + n + '-honest-and-safe', /does not recommend them/.test(r.text) && /not checked their work/.test(r.text) && !/Sponsored|@example/.test(r.text) && !r.hrefs.some(h => /^javascript/i.test(h)), r);
    check(t + n + '-link-to-the-form', r.hrefs.includes('list-your-company.html'), r.hrefs);
    check(t + n + '-no-overflow', await overflow(pg) <= 1, await overflow(pg));
    await box.locator('.ch-listed').evaluate(e => e.scrollIntoView({ block: 'center' })); await pg.waitForTimeout(300); await shot(pg, t + n + '-companies');
    check(t + n + '-no-errors', !pg.errs.length, pg.errs); await pg.context().close();
  }
  pg = await open(root + 'admin.html?profile=admin&companies=1#attention', vp);
  await pg.waitForTimeout(1200);
  await pg.evaluate(() => { window.__asked = 0; window.confirm = () => { window.__asked++; return true; }; });
  const a = await pg.innerText('#adminCompanies');
  check(t + 'admin-one-waiting', /waiting for review \(1\)/.test(a) && /No licence number given/.test(a) && /c1@example\.com/.test(a) && await pg.locator('#adminCompanies img').count() === 0, a);
  await pg.locator('#adminCompanies').evaluate(e => e.scrollIntoView({ block: 'center' })); await shot(pg, t + 'admin');
  const before = Number(await pg.textContent('#adminTabAttention'));
  await pg.click('[data-company="c1"] [data-company-action="approve"]'); await pg.waitForTimeout(300);
  check(t + 'admin-approve', await pg.evaluate(() => window.__stubCompanies.find(c => c.id === 'c1').status) === 'approved' && /now shown/.test(await pg.textContent('#adminCompaniesNote')), null);
  check(t + 'admin-count-goes-down', Number(await pg.textContent('#adminTabAttention') || 0) === before - 1, before);
  await pg.locator('#adminCompanies summary').first().click();
  await pg.click('[data-company="c2"] [data-company-action="decline"]'); await pg.waitForTimeout(300);
  check(t + 'admin-take-down', await pg.evaluate(() => window.__stubCompanies.find(c => c.id === 'c2').status) === 'declined', null);
  await pg.locator('#adminCompanies summary').first().click();
  await pg.click('[data-company="c3"] [data-company-action="remove"]'); await pg.waitForTimeout(300);
  check(t + 'admin-remove-asks-first', await pg.evaluate(() => window.__asked === 1 && !window.__stubCompanies.some(c => c.id === 'c3')), null);
  check(t + 'admin-no-overflow', await overflow(pg) <= 1, await overflow(pg));
  check(t + 'admin-no-errors', !pg.errs.length, pg.errs); await pg.context().close();
}

const vp = { width: 390, height: 844 };
{ // Without script the plain county box is there.
  const pg = await open(root + 'list-your-company.html', vp, { javaScriptEnabled: false });
  check('works-without-script', await pg.locator('#lcCounties').isVisible() && !(await pg.locator('#lcPick').isVisible()), null);
  await pg.context().close();
}
{ // A sponsored company says so, comes first, and the note says it pays.
  const pg = await open(BASE + '?companies=sponsored#/lands', vp);
  const h = await pg.evaluate(async () => { const d = document.createElement('div'); d.innerHTML = await window.__tdwClosingHelp({ state: 'FL', county: 'Citrus', source: 'laft' }); return { first: d.querySelector('.ch-listed li b').textContent, marks: d.querySelectorAll('.ch-sponsored').length, t: d.querySelector('.ch-listed').textContent }; });
  check('sponsored-is-marked', /Statewide Attorney Sponsored/.test(h.first) && h.marks === 1 && /Sponsored companies pay TAXACQ/.test(h.t), h);
  await pg.context().close();
}
{ // Before migration 055: no group, no link, no admin box, nothing breaks. Four roles in Florida: Money to buy it (finish-partners.json) + title, attorney, surveyor.
  let pg = await open(BASE + '#/lands', vp);
  const h = await pg.evaluate(async () => { const d = document.createElement('div'); d.innerHTML = await window.__tdwClosingHelp({ state: 'FL', county: 'Citrus', source: 'laft' }); return { listed: d.querySelector('.ch-listed').innerHTML, roles: d.querySelectorAll('.ch-role').length }; });
  check('before-the-migration-app', h.listed === '' && h.roles === 4 && !pg.errs.length, h);
  await pg.context().close();
  pg = await open(root + 'admin.html?profile=admin#attention', vp);
  check('before-the-migration-admin', (await pg.innerHTML('#adminCompanies')) === '' && !pg.errs.length, pg.errs);
  await pg.context().close();
}
await browser.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
