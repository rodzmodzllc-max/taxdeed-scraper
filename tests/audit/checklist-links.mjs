// Owner, 2026-12-28: "There's no purpose of having a checklist if you don't
// have a way of getting to the areas." Every step of the Guided checklist on a
// property page links where to do it: the official page, the office phone, the
// clerk records, the appraiser, FEMA, or a search labelled as a search. The
// title step jumps to "Who can help you finish" on the same page.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (name, ok, info) => { console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${ok ? '' : ' ' + JSON.stringify(info)}`); if (!ok) failed++; };
const b = await chromium.launch();
const pg = await b.newPage({ viewport: { width: 420, height: 900 } });
const errs = []; pg.on('pageerror', e => errs.push(String(e)));
for (const hash of ['#/lands', '#/auctions', '#/certificates']) {
  await pg.goto(BASE + '?tier=beginner' + hash); await pg.waitForTimeout(2500);
  const id = await pg.evaluate(() => (window.__tdwLastRender && window.__tdwLastRender.rows[0] || {}).id);
  await pg.goto(BASE + '?tier=beginner' + hash + '/' + id); await pg.waitForTimeout(2500);
  const r = await pg.evaluate(() => {
    const tasks = [...document.querySelectorAll('.g-task')];
    return {
      n: tasks.length,
      bare: tasks.filter(t => !t.querySelector('.g-task-where a, .g-task-where button')).map(t => (t.querySelector('b') || {}).textContent),
      searchesLabelled: [...document.querySelectorAll('.g-task-where a[href*="google.com/search"]')].every(a => /^Search: /.test(a.textContent.trim())),
      liens: [...document.querySelectorAll('.g-task-where[data-where="liens"] a')].map(a => a.textContent.trim()),
      title: !!document.querySelector('.g-task-where[data-where="title"] [data-jump-section="closinghelp"]')
    };
  });
  check(hash + '-every-step-has-a-link', r.n > 0 && r.bare.length === 0, r);
  check(hash + '-searches-say-search', r.searchesLabelled, r);
  check(hash + '-liens-step-reaches-the-clerk', r.liens.some(t => /clerk/i.test(t)), r.liens);
  check(hash + '-title-step-jumps-to-helpers', r.title, r);
}
check('no-page-errors', errs.length === 0, errs);
await b.close();
console.log(failed ? `${failed} FAILED` : 'ALL PASS');
process.exit(failed ? 1 : 0);
