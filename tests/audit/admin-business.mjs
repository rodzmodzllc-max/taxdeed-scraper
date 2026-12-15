// Admin Business tab (2026-12-14, master plan section 6: "run the business from one
// screen"). Jobs strip from GitHub's public Actions API (routed to fixture JSON here),
// coverage per state, the county list-request tracker (migration 066, ?outreach=1),
// unconfirmed-row flags, the unapplied-changes list, company directory and guide
// alert counts. Without 066 the tracker says so and nothing breaks.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const ago = h => new Date(Date.now() - h * 3600000).toISOString();

const WORKFLOWS = { workflows: [
  { id: 1, name: 'Harvest and sync', path: '.github/workflows/harvest-and-sync.yml', state: 'active', html_url: 'https://github.com/x/y/w1' },
  { id: 2, name: 'Source link check', path: '.github/workflows/source-link-check.yml', state: 'active', html_url: 'https://github.com/x/y/w2' },
  { id: 3, name: 'Playwright tests', path: '.github/workflows/playwright-test.yml', state: 'active', html_url: 'https://github.com/x/y/w3' },
  { id: 4, name: 'Never run', path: '.github/workflows/never.yml', state: 'active', html_url: 'https://github.com/x/y/w4' },
  { id: 5, name: 'Old disabled', path: '.github/workflows/old.yml', state: 'disabled_manually', html_url: 'https://github.com/x/y/w5' },
] };
const RUNS = { workflow_runs: [
  { workflow_id: 1, status: 'completed', conclusion: 'failure', event: 'schedule', created_at: ago(2), run_started_at: ago(2), html_url: 'https://github.com/x/y/actions/runs/11', jobs_url: 'https://api.github.com/repos/rodzmodzllc-max/taxdeed-scraper/actions/runs/11/jobs' },
  { workflow_id: 1, status: 'completed', conclusion: 'success', event: 'schedule', created_at: ago(14), html_url: 'https://github.com/x/y/actions/runs/10' },
  { workflow_id: 2, status: 'in_progress', conclusion: null, event: 'schedule', created_at: ago(0.2), html_url: 'https://github.com/x/y/actions/runs/12' },
  { workflow_id: 3, status: 'completed', conclusion: 'success', event: 'pull_request', created_at: ago(5), html_url: 'https://github.com/x/y/actions/runs/13' },
] };
const JOBS = { jobs: [
  { name: 'deeds', conclusion: 'success', steps: [] },
  { name: 'laft', conclusion: 'failure', steps: [{ name: 'Checkout', conclusion: 'success' }, { name: 'Sync Lands Available', conclusion: 'failure' }] },
] };

async function open(q, hash = '#business', gh = 'ok') {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(e.message));
  pg.on('dialog', d => d.accept());
  const ghCalls = [];
  await pg.route(/^https:\/\/api\.github\.com\//, r => {
    const u = r.request().url();
    ghCalls.push(u);
    if (gh !== 'ok') return r.fulfill({ status: 403, body: '{}' });
    const body = /\/runs\/11\/jobs/.test(u) ? JOBS : /\/actions\/workflows\?/.test(u) ? WORKFLOWS : /\/actions\/runs\?/.test(u) ? RUNS : {};
    return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
  });
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1|api\.github\.com)/, r => r.abort());
  await pg.goto(root + 'admin.html?profile=admin' + q + hash, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1800);
  pg.ghCalls = ghCalls;
  return pg;
}

// 1. With migration 066 applied: every part of the tab.
{
  const pg = await open('&outreach=1&companies=1');
  const r = await pg.evaluate(() => ({
    shown: !document.getElementById('jobs').hidden && !document.getElementById('outreach').hidden,
    tab: (document.querySelector('#adminTabs [aria-selected="true"]') || {}).dataset?.tab,
    jobs: [...document.querySelectorAll('#adminJobsList .biz-job')].map(li => ({ state: li.dataset.state, name: li.querySelector('a').textContent, href: li.querySelector('a').href, why: (li.querySelector('.biz-why') || {}).textContent || '' })),
    jobsStatus: document.getElementById('adminJobsStatus').textContent,
    covHead: [...document.querySelectorAll('#adminCoverageList th')].map(t => t.textContent),
    covStates: [...document.querySelectorAll('#adminCoverageList tbody tr')].map(t => t.dataset.state),
    covFL: [...document.querySelectorAll('#adminCoverageList tr[data-state="FL"] > td')].map(td => td.firstChild ? (td.querySelector('summary') || td).textContent.trim() : ''),
    covStatus: document.getElementById('adminCoverageStatus').textContent,
    flags: [...document.querySelectorAll('#adminFlagsList li')].map(li => li.dataset.ledger + '=' + li.querySelector('b').textContent),
    unapplied: document.getElementById('adminUnappliedList').textContent,
    tiles: [...document.querySelectorAll('#adminOutreachTiles .ua-tile')].map(t => t.querySelector('span').textContent + '=' + t.querySelector('b').textContent),
    outreachRows: [...document.querySelectorAll('#adminOutreachList tbody tr')].map(t => t.textContent.replace(/\s+/g, ' ').trim()),
    growth: document.getElementById('adminGrowthList').textContent,
  }));
  check('businessTabOpensFromHash', r.tab === 'business' && r.shown, r);
  check('jobsOnlyActiveWorkflows', r.jobs.length === 4 && !r.jobs.some(j => j.name === 'Old disabled'), r.jobs);
  check('failedJobFirstWithWhy', r.jobs[0].state === 'red' && r.jobs[0].name === 'Harvest and sync' && /laft: Sync Lands Available/.test(r.jobs[0].why) && /runs\/11$/.test(r.jobs[0].href), r.jobs[0]);
  check('runningAndGreenAndNone', ['running', 'green', 'none'].every(s => r.jobs.some(j => j.state === s)), r.jobs.map(j => j.state));
  check('jobsStatusCountsFailures', /4 workflows; 1 failed/.test(r.jobsStatus), r.jobsStatus);
  check('coverageColumns', ['State', 'Counties on map', 'In registry', 'With current rows', 'Available', 'Auctions', 'Liens & certificates', 'Last read', 'No source'].every(h => r.covHead.includes(h)), r.covHead);
  check('coverageHasEveryMapState', ['FL', 'TX', 'LA', 'MI', 'AL'].every(s => r.covStates.includes(s)), r.covStates);
  check('coverageFromServer', /admin_coverage\(\)/.test(r.covStatus) && r.covFL[1] === '67' && !r.covFL[3].includes('*') && Number(r.covFL[3]) > 0, { s: r.covStatus, fl: r.covFL });
  check('flagsPerLedger', r.flags.length === 3 && r.flags.every(f => /^(buy|auctions|lien)=\d/.test(f)), r.flags);
  check('unappliedList', ['027', '031', '032', '033', '066', 'admin-run-job', 'stripe-webhook'].every(x => r.unapplied.includes(x)), r.unapplied);
  check('outreachTiles', r.tiles.includes('Sent=2') && r.tiles.includes('Replied=1') && r.tiles.includes('Waiting=1') && r.tiles.includes('Reminders due=1'), r.tiles);
  check('outreachDefaultShowsWaiting', r.outreachRows.length === 1 && /Gilchrist, FL/.test(r.outreachRows[0]) && /Reminder due/.test(r.outreachRows[0]), r.outreachRows);
  check('growthCounts', /Company directory/.test(r.growth) && /\d+ request/.test(r.growth) && /notify me/.test(r.growth), r.growth);

  // Add a request: sent with no reminder gets sent + 10 days.
  await pg.click('#adminOutreachNew');
  await pg.fill('#adminOutreachForm [name=state]', 'mn');
  await pg.fill('#adminOutreachForm [name=county]', 'Hubbard');
  await pg.selectOption('#adminOutreachForm [name=status]', 'sent');
  await pg.fill('#adminOutreachForm [name=sent_on]', '2026-12-12');
  await pg.click('#adminOutreachForm button[type=submit]');
  await pg.waitForTimeout(500);
  const added = await pg.evaluate(() => ({ db: window.__stubOutreachDb().find(r => r.county === 'Hubbard'), hidden: document.getElementById('adminOutreachForm').hidden, status: document.getElementById('adminOutreachStatus').textContent }));
  check('addRequest', added.db && added.db.state === 'MN' && added.db.next_reminder_on === '2026-12-22' && added.hidden && /Saved Hubbard, MN/.test(added.status), added);
  // Edit: a reply date flips sent -> replied.
  await pg.click('#adminOutreachList [data-outreach-edit="1"]');
  await pg.fill('#adminOutreachForm [name=replied_on]', '2026-12-13');
  await pg.click('#adminOutreachForm button[type=submit]');
  await pg.waitForTimeout(500);
  const edited = await pg.evaluate(() => window.__stubOutreachDb().find(r => r.id === 1));
  check('editRequestMarksReplied', edited.status === 'replied' && edited.replied_on === '2026-12-13', edited);
  const ops = await pg.evaluate(() => window.__stubOutreachOps || []);
  check('neverDeletes', !ops.includes('delete'), ops);
  // Three reads (workflows, runs, the failed run's jobs); Refresh reads again.
  const before = pg.ghCalls.length;
  check('jobsReadThreeTimes', before === 3, pg.ghCalls);
  await pg.click('#adminJobsRefresh');
  await pg.waitForTimeout(800);
  check('refreshReadsAgain', pg.ghCalls.length > before, pg.ghCalls.length);
  await pg.close();
}

// 2. Without 066 and with GitHub refusing: honest messages, nothing breaks.
{
  const pg = await open('', '#business', 'limit');
  const r = await pg.evaluate(() => ({
    jobs: document.getElementById('adminJobsStatus').textContent + ' ' + document.getElementById('adminJobsList').textContent,
    outreach: document.getElementById('adminOutreachStatus').textContent,
    newDisabled: document.getElementById('adminOutreachNew').disabled,
    cov: document.getElementById('adminCoverageStatus').textContent,
    covRows: document.querySelectorAll('#adminCoverageList tbody tr').length,
    flags: document.querySelectorAll('#adminFlagsList li').length,
    growth: document.getElementById('adminGrowthList').textContent,
  }));
  check('jobsFailSaysWhy', /hourly limit/.test(r.jobs) && /Open the runs on GitHub/.test(r.jobs), r.jobs);
  check('outreachNeeds066', /migration 066/.test(r.outreach) && r.newDisabled, r);
  check('coverageFallback', /migration 066/.test(r.cov) && r.covRows > 3, r);
  check('flagsFallback', r.flags === 3, r.flags);
  check('growthNotSetUp', /not set up/.test(r.growth), r.growth);
  await pg.close();
}

// 3. Not an admin: sent back to the app, no GitHub read, no tracker read.
{
  const pg = await b.newPage();
  let gh = 0;
  await pg.route(/^https:\/\/api\.github\.com\//, r => { gh++; r.abort(); });
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'admin.html?outreach=1#business', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1200);
  const r = await pg.evaluate(() => ({ url: location.pathname, ops: window.__stubOutreachOps || [] }));
  check('nonAdminLeaves', !/admin\.html$/.test(r.url) && gh === 0, { ...r, gh });
  await pg.close();
}

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
