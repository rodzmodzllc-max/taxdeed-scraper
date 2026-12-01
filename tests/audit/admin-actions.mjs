// Admin area account and source actions (owner, 2026-11-30: "would like the
// admin page to be more inclusive including deleting users or extending trial
// or canceling them ... need a refresh button for sources").
// Stub knobs: ?acctfns=1 = migration 046 applied; ?runjob=ok|notoken = the
// admin-run-job function deployed (with / without its GitHub token).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };

async function open(q) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  const errors = [];
  pg.on('pageerror', e => errors.push(e.message));
  pg.on('dialog', d => d.type() === 'prompt' ? d.accept(pg.__promptAnswer || '') : d.accept());
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'admin.html?profile=admin' + q + '#people', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1500);
  return { pg, errors };
}

// 1. Migration 046 applied: free-period switch, per-account actions.
{
  const { pg, errors } = await open('&acctfns=1');
  const oa = await pg.evaluate(() => ({ hidden: document.getElementById('adminOpenAccess').hidden,
    text: document.getElementById('adminOpenAccessText').textContent, btn: document.getElementById('adminOpenAccessToggle').textContent }));
  check('freePeriodShown', !oa.hidden && /Free period is ON/.test(oa.text) && /Turn off/.test(oa.btn), oa);
  await pg.click('#adminCustomersShow');
  const rows = await pg.evaluate(() => [...document.querySelectorAll('#adminCustomersList tbody tr')].map(tr => ({
    text: tr.innerText, actions: [...tr.querySelectorAll('.admin-acct-btn')].map(x => x.dataset.acctAction + ':' + (x.dataset.days || '')) })));
  const admin = rows.find(r => /test@example\.com/.test(r.text));
  const person = rows.find(r => /newperson@example\.com/.test(r.text));
  check('adminRowHasNoActions', admin && admin.actions.length === 0, admin);
  check('personRowHasEveryAction', person && ['extend_trial:7', 'extend_trial:30', 'approve:', 'cancel:', 'delete:'].every(a => person.actions.includes(a)), person);

  await pg.click('#adminCustomersList .admin-acct-btn[data-acct-action="extend_trial"][data-days="30"]');
  await pg.waitForTimeout(600);
  let st = await pg.textContent('#adminAccountActionStatus');
  const call = await pg.evaluate(() => (window.__stubAcctCalls || []).find(c => c.fn === 'admin_account_action'));
  check('extendTrialCallsTheServer', call && call.args.p_action === 'extend_trial' && call.args.p_days === 30 && call.args.p_user === 'u2', call);
  check('extendTrialReports', /Trial extended by 30 days/.test(st), st);
  const why = await pg.evaluate(() => [...document.querySelectorAll('#adminCustomersList tbody tr')].map(tr => tr.innerText).find(t => /newperson/.test(t)) || '');
  check('listStaysOpenAndShowsTrial', /Trial until/.test(why), why);

  await pg.click('#adminCustomersList .admin-acct-btn[data-acct-action="cancel"]');
  await pg.waitForTimeout(600);
  const after = await pg.evaluate(() => [...document.querySelectorAll('#adminCustomersList tbody tr')].map(tr => ({ text: tr.innerText,
    actions: [...tr.querySelectorAll('.admin-acct-btn')].map(x => x.dataset.acctAction) })).find(r => /newperson/.test(r.text)));
  check('cancelShowsCancelledAndRestore', after && /Cancelled by an administrator/.test(after.text) && after.actions.includes('restore') && !after.actions.includes('cancel'), after);

  // Delete needs the e-mail typed back; a wrong answer deletes nothing.
  pg.__promptAnswer = 'wrong@example.com';
  await pg.click('#adminCustomersList .admin-acct-btn[data-acct-action="delete"]');
  await pg.waitForTimeout(400);
  st = await pg.textContent('#adminAccountActionStatus');
  const deletes0 = await pg.evaluate(() => (window.__stubAcctCalls || []).filter(c => c.fn === 'admin_delete_account').length);
  check('deleteRefusedWithoutTheEmail', deletes0 === 0 && /did not match/.test(st), st);
  pg.__promptAnswer = 'newperson@example.com';
  await pg.click('#adminCustomersList .admin-acct-btn[data-acct-action="delete"]');
  await pg.waitForTimeout(700);
  const gone = await pg.evaluate(() => !document.getElementById('adminCustomersList').innerText.includes('newperson@example.com'));
  check('deleteRemovesTheAccount', gone, null);

  await pg.click('#adminOpenAccessToggle');
  await pg.waitForTimeout(600);
  const off = await pg.textContent('#adminOpenAccessText');
  check('freePeriodTurnsOff', /Free period is OFF/.test(off), off);
  check('noPageErrors1', errors.length === 0, errors);
  await pg.close();
}

// 2. Before 046: no actions run; a click explains what is missing.
{
  const { pg, errors } = await open('');
  check('freePeriodHiddenWithout046', await pg.evaluate(() => document.getElementById('adminOpenAccess').hidden), null);
  await pg.click('#adminCustomersShow');
  await pg.click('#adminCustomersList .admin-acct-btn[data-acct-action="extend_trial"]');
  await pg.waitForTimeout(500);
  const st = await pg.textContent('#adminAccountActionStatus');
  check('actionExplainsMissingMigration', /migration 046/.test(st), st);
  check('noPageErrors2', errors.length === 0, errors);
  await pg.close();
}

// 3. Sources: Refresh, Run a harvest (deployed / no token / not deployed).
for (const [q, expect] of [['&runjob=ok', /Started "Available/], ['&runjob=notoken', /GITHUB_DISPATCH_TOKEN/], ['', /not deployed yet/]]) {
  const { pg, errors } = await open(q);
  await pg.evaluate(() => { location.hash = '#sources'; });
  await pg.waitForTimeout(500);
  const opts = await pg.evaluate(() => [...document.querySelectorAll('#adminRunJob option')].map(o => o.value));
  check('runJobOptions' + q, opts.join() === 'laft,deeds,certificates,texas,expansion,outcomes,publication', opts);
  await pg.click('#adminSourcesRefresh');
  await pg.waitForTimeout(800);
  const rs = await pg.textContent('#adminRunStatus');
  check('refreshReports' + q, /^Refreshed /.test(rs), rs);
  await pg.click('#adminRunStart');
  await pg.waitForTimeout(600);
  const st = await pg.evaluate(() => ({ text: document.getElementById('adminRunStatus').innerText,
    link: (document.querySelector('#adminRunStatus a') || {}).href || '' }));
  check('runJob' + (q || '&notdeployed'), expect.test(st.text) && (q === '&runjob=ok' || /actions\/workflows\/harvest-and-sync\.yml/.test(st.link)), st);
  if (q === '&runjob=ok') {
    const call = await pg.evaluate(() => (window.__stubRunJobCalls || []).find(c => c.action === 'dispatch'));
    check('dispatchSendsOnlyTheJob', call && call.job === 'laft' && Object.keys(call).sort().join() === 'action,job', call);
    const runs = await pg.evaluate(() => document.getElementById('adminRunList').innerText);
    check('recentRunsListed', /Harvest FL tax deed data/.test(runs), runs);
  }
  check('noPageErrors3' + q, errors.length === 0, errors);
  await pg.close();
}
await b.close();
process.exit(fail ? 1 : 0);
