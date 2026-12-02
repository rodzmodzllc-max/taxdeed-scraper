// Admin command center (2026-12-01, owner: "organize even better the admin
// area ... I can't really see what's going on ... if there's an issue on one of
// the sources, I want to be able to refresh it. If there's an issue with one of
// the clients, I want to be able to do something").
// Overview is the first, default tab; Needs attention rows carry inline fixes
// (Run refresh for a source, Approve / Extend 30 days for an account); an
// account can be marked as a tester on this device, which leaves it out of the
// Overview counts. Stub knobs: ?profile=admin (one other account, pending),
// ?usage=demo (synthetic product events), ?runjob=ok (admin-run-job deployed).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];

async function open(q, hash = '') {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(e.message));
  pg.on('dialog', d => d.accept());
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'admin.html?profile=admin' + q + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1800);
  return pg;
}

// 1. Overview is the default tab and answers at a glance.
{
  const pg = await open('&usage=demo');
  const r = await pg.evaluate(() => ({
    tabs: [...document.querySelectorAll('#adminTabs [data-tab]')].map(x => x.dataset.tab),
    selected: (document.querySelector('#adminTabs [aria-selected="true"]') || {}).dataset?.tab,
    overviewShown: !document.getElementById('overview').hidden,
    tiles: [...document.querySelectorAll('#adminOverviewTiles .ov-tile span')].map(s => s.textContent),
    links: [...document.querySelectorAll('#adminOverviewTraffic a')].map(a => a.href),
    listings: document.getElementById('adminOverviewListings').textContent,
    noEmail: !/@/.test(document.getElementById('overview').textContent + document.getElementById('adminAttentionPeople').textContent),
    firstCard: (document.querySelector('#adminShell > .admin-card') || {}).id,
  }));
  check('tabOrder', r.tabs.join(',') === 'overview,attention,people,sources,health,inventory,usage', r.tabs);
  check('overviewIsDefault', r.selected === 'overview' && r.overviewShown, r);
  check('overviewTiles', ['Real accounts', 'New sign-ups, 7 days', 'People active, 7 days', 'Visits, 7 days', 'Searches, 7 days',
    'Properties opened, 7 days', 'Sources needing attention', 'Accounts waiting on you'].every(t => r.tiles.includes(t)), r.tiles);
  check('anonymousTrafficLinks', r.links.some(h => /dash\.cloudflare\.com/.test(h)) && r.links.some(h => /search\.google\.com\/search-console/.test(h)), r.links);
  check('listingsPerLedger', /Auctions/.test(r.listings) && /Available/.test(r.listings) && /Liens/.test(r.listings) && /notify me/.test(r.listings), r.listings);
  check('noEmailInOverviewOrAccountFixes', r.noEmail, r);
  check('attentionStaysFirstInMarkup', r.firstCard === 'attention', r.firstCard);
  // A tile opens its tab.
  await pg.click('#adminOverviewTiles .ov-tile[data-goto-tab="attention"]');
  check('tileOpensItsTab', await pg.evaluate(() => !document.getElementById('attention').hidden && location.hash === '#attention'));
  await pg.close();
}

// 2. Needs attention: source rows get Run refresh, accounts get Approve / Extend.
{
  const pg = await open('&runjob=ok', '#attention');
  const r = await pg.evaluate(() => ({
    runButtons: [...document.querySelectorAll('#adminAttentionList .attn-row[data-job] .attn-fix-btn')].map(x => x.closest('.attn-row').dataset.state + ':' + x.dataset.job),
    people: [...document.querySelectorAll('#adminAttentionPeople .attn-person')].map(li => ({ text: li.textContent.replace(/\s+/g, ' '), fixes: [...li.querySelectorAll('.attn-person-btn')].map(x => x.dataset.fix) })),
    tabCount: document.getElementById('adminTabAttention').textContent,
    head: document.getElementById('adminAttentionLabel').textContent,
  }));
  check('sourceRowsHaveRunRefresh', r.runButtons.length > 0 && r.runButtons.every(x => /^(FL:(laft|deeds|certificates)|TX:texas|LA:laft|[A-Z]{2}:expansion)$/.test(x)), r.runButtons);
  check('pendingAccountHasApprove', r.people.length >= 1 && r.people[0].fixes.includes('approve') && /Waiting for approval/.test(r.people[0].text) && !/@/.test(r.people[0].text), r.people);
  const sourcesN = Number((r.head.match(/\((\d+)\)/) || [])[1]);
  check('tabCountsSourcesAndAccounts', Number(r.tabCount) === sourcesN + r.people.length, r);
  await pg.click('#adminAttentionList .attn-fix-btn');
  await pg.waitForTimeout(800);
  const st = await pg.evaluate(() => { const b = document.querySelector('#adminAttentionList .attn-fix-btn'); return { label: b.textContent, status: b.parentElement.querySelector('.attn-fix-status').textContent }; });
  check('runRefreshStartsTheJob', st.label === 'Started' && /Started/.test(st.status), st);
  await pg.click('#adminAttentionPeople .attn-person-btn[data-fix="approve"]');
  await pg.waitForTimeout(900);
  const after = await pg.evaluate(() => document.querySelectorAll('#adminAttentionPeople .attn-person').length);
  check('approveClearsThePendingAccount', after === 0, after);
  await pg.close();
}

// 3. Without the run-job function deployed, Run refresh says so and links GitHub.
{
  const pg = await open('', '#attention');
  await pg.click('#adminAttentionList .attn-fix-btn');
  await pg.waitForTimeout(800);
  const st = await pg.evaluate(() => { const s = document.querySelector('#adminAttentionList .attn-fix-status'); return { text: s.textContent, link: (s.querySelector('a') || {}).href || '' }; });
  check('runRefreshFallsBackToGitHub', /not deployed yet/.test(st.text) && /harvest-and-sync\.yml/.test(st.link), st);
  await pg.close();
}

// 4. Tester marks: kept on this device, leave the account out of the Overview.
{
  const pg = await open('&usage=demo', '#people');
  const realBefore = await pg.evaluate(() => Number(document.querySelector('#adminOverviewTiles .ov-tile[data-goto-tab="people"] b').textContent));
  await pg.click('#adminCustomersShow');
  await pg.waitForTimeout(300);
  const row = await pg.evaluate(() => { const tr = [...document.querySelectorAll('#adminCustomersList tbody tr')].find(t => t.querySelector('.admin-tester-btn')); return tr ? { activity: tr.querySelector('.acct-activity').textContent, btn: tr.querySelector('.admin-tester-btn').textContent } : null; });
  check('accountRowShowsActivity', row && /(Last seen|No activity|Activity not recorded)/.test(row.activity) && row.btn === 'Mark as tester', row);
  await pg.click('#adminCustomersList .admin-tester-btn');
  await pg.waitForTimeout(300);
  const marked = await pg.evaluate(() => ({
    chip: !!document.querySelector('#adminCustomersList tr.acct-tester .acct-tester-chip'),
    btn: document.querySelector('#adminCustomersList .admin-tester-btn').textContent,
    stored: JSON.parse(localStorage.getItem('tdw_admin_testers_v1') || '[]').length,
    real: Number(document.querySelector('#adminOverviewTiles .ov-tile[data-goto-tab="people"] b').textContent),
  }));
  check('markedAccountIsGreyedAndStored', marked.chip && marked.btn === 'Unmark tester' && marked.stored === 1, marked);
  check('testerLeftOutOfOverview', marked.real === realBefore - 1, { realBefore, marked });
  await pg.click('#adminCustomersList .admin-tester-btn');
  await pg.waitForTimeout(300);
  check('unmarkRestores', await pg.evaluate(() => JSON.parse(localStorage.getItem('tdw_admin_testers_v1') || '[]').length === 0 && !document.querySelector('#adminCustomersList tr.acct-tester')));
  await pg.close();
}

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
