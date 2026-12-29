// 2026-12-07. "Watch a county": asked once of an account with no saved search
// (after the welcome on a first visit), skippable, always reachable from the
// account menu and Alerts. Saving creates ordinary saved searches. The step after
// saving asks how to tell the person (e-mail, push): only what the database offers,
// never ticked for them, and it works there without a trip to Alerts.
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const shot = async (pg, name) => { if (process.env.SHOT_DIR) await pg.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); };
const newCtx = o => b.newContext({ viewport: { width: (o || {}).w || 1280, height: (o || {}).h || 844 } });
const open = async (query, o = {}) => {
  const ctx = o.ctx || await newCtx(o);
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(query + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE + query, { waitUntil: 'load' });
  await pg.waitForFunction(() => document.querySelectorAll('.prop-card').length > 0 || document.querySelector('#dashStats'), null, { timeout: 20000 });
  return pg;
};
const shown = pg => pg.locator('#watchPickerModal').isVisible();
const waitShown = pg => pg.waitForSelector('#watchState', { state: 'visible', timeout: 10000 }).then(() => true, () => false);
const settle = pg => pg.waitForTimeout(2600);                    // longer than two looks of the offer
const searches = pg => pg.evaluate(() => window.__stubMonitorDb.saved_searches.map(s => ({ name: s.name, state: s.state, criteria: s.criteria, alerts: s.alerts_enabled, started: !!s.last_viewed_at })));
const prefs = pg => pg.evaluate(() => window.__stubMonitorDb.alert_preferences[0] || null);
const pick = async (pg, name) => { await pg.fill('#watchCountySearch', name); await pg.check(`[data-watch-county="${name}"]`); };
const save = async pg => { await pg.click('#watchSave'); await pg.waitForSelector('#watchDone'); };

// ---- asked once, after the welcome; skip is remembered ----
{
  const ctx = await newCtx();
  const pg = await open('?picker=1&newuser=1', { ctx });
  await settle(pg);
  check('welcomeComesFirst', await pg.locator('#welcomeIntro').count() === 1 && !(await shown(pg)));
  await pg.click('#welcomeIntro .welcome-go');
  check('shownAfterWelcome', await waitShown(pg));
  check('focusInside', await pg.evaluate(() => document.activeElement.id) === 'watchState', await pg.evaluate(() => document.activeElement.id));
  check('dialogNamed', await pg.getByRole('dialog', { name: 'Pick your counties for free alerts' }).count() === 1);
  await pg.click('#watchSkip');
  check('skipCloses', !(await shown(pg)));
  check('skipSavesNothing', (await searches(pg)).length === 0 && await prefs(pg) === null);
  check('skipIsKeptWithTheAccount', await pg.evaluate(() => (window.__stubUpdateUserCalls || []).filter(c => c.data && c.data.watch_asked_at).length) === 1);
  const again = await open('?picker=1&newuser=1', { ctx });
  await settle(again);
  check('notAskedTwice', !(await shown(again)));
  // 2026-12-09: Saved is in the header / bottom bar, not the avatar menu.
  await again.evaluate(() => [...document.querySelectorAll('[data-page="saved"]')].find(e => e.offsetParent).click()); await again.waitForTimeout(500);
  // 2026-12-14: Saved opens its Properties tab; watched places are on the Searches tab.
  await again.click('#savedTabs [data-saved-tab="saved"]'); await again.waitForTimeout(500);
  await again.click('#watchMenuItem');
  check('stillInTheMenu', await waitShown(again));
  await ctx.close();
}
// Another device: the account itself remembers (the stub's accounts were asked unless ?picker=1).
for (const [name, q] of [['accountRemembersOnAnotherDevice', ''], ['notShownWithASavedSearch', '?picker=1&seededsearch=1'], ['notShownWhenAlertsDoNotExist', '?picker=1&monitor=none'],
  ['notOverAPropertyLink', '?picker=1#/lands/p15']]) {
  const pg = await open(q);
  await settle(pg);
  check(name, !(await shown(pg)));
  await pg.context().close();
}

// ---- an existing account: the close button, Escape and Back all skip ----
for (const how of ['close', 'escape', 'back']) {
  const pg = await open('?picker=1');
  check('existingAccountAsked-' + how, await waitShown(pg));
  if (how === 'close') await pg.click('#watchPickerCloseBtn'); else if (how === 'escape') await pg.keyboard.press('Escape'); else await pg.evaluate(() => history.back());
  await settle(pg);
  check('gone-' + how, !(await shown(pg)) && pg.url().includes('picker=1') && await pg.evaluate(() => Object.keys(localStorage).some(k => k.startsWith('tdw_watch_asked_v1:'))), pg.url());
  await pg.context().close();
}

// ---- saving, desktop and phone; e-mail not offered ----
for (const o of [{ w: 1280, h: 844 }, { w: 390, h: 844 }]) {
  const tag = o.w === 390 ? 'Phone' : '';
  const pg = await open('?picker=1', o);
  await waitShown(pg);
  check('noEmailInTheForm' + tag, !/e-?mail/i.test(await pg.locator('#watchPickerBody').innerText()));
  await pg.click('#watchSave');
  check('asksForACounty' + tag, (await pg.locator('#watchError').innerText()) === 'Choose at least one county.' && (await searches(pg)).length === 0);
  await pick(pg, 'Gulf'); await pick(pg, 'Bay');
  const chips = await pg.locator('.watch-chip').allInnerTexts();
  check('chips' + tag, chips.map(t => t.split(/\s/)[0]).join() === 'Bay,Gulf', chips);
  for (const k of ['auction', 'laft']) await pg.uncheck(`[data-watch-kind="${k}"]`);
  await pg.click('#watchSave');
  check('asksForAKind' + tag, (await pg.locator('#watchError').innerText()) === 'Choose at least one kind.');
  for (const k of ['auction', 'laft']) await pg.check(`[data-watch-kind="${k}"]`);
  await pg.fill('#watchCountySearch', '');
  const wide = await pg.evaluate(() => { const i = document.getElementById('watchPickerInner'); return [document.documentElement.scrollWidth - innerWidth, i.scrollWidth - i.clientWidth]; });
  check('noSidewaysScroll' + tag, wide.every(n => n <= 0), wide);
  const small = await pg.evaluate(() => [...document.querySelectorAll('#watchForm .watch-row, #watchForm select, #watchCountySearch, .watch-actions button')].filter(e => e.getBoundingClientRect().height < 43.5).map(e => [e.id || e.textContent.trim(), e.getBoundingClientRect().height]));
  check('tapTargets' + tag, small.length === 0, small);
  await pg.evaluate(() => { document.getElementById('watchPickerInner').scrollTop = 0; });
  const inView = await pg.evaluate(() => ['watchSave', 'watchSkip'].every(id => { const r = document.getElementById(id).getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight; }));
  check('bothAnswersInViewWithoutScrolling' + tag, inView);
  await shot(pg, tag ? 'pickerPhone' : 'pickerDesktop');
  await pg.locator('.watch-later').scrollIntoViewIfNeeded();
  if (tag) await shot(pg, 'pickerPhoneEnd');
  await save(pg);
  const rows = await searches(pg);
  check('oneSearchPerKind' + tag, JSON.stringify(rows) === JSON.stringify(['auction:Auctions', 'laft:Available'].map(x => x.split(':')).map(([ledger, name]) => (
    { name: `Bay and Gulf counties, FL: ${name}`, state: 'FL', criteria: { ledger, counties: ['Bay', 'Gulf'], available_only: true }, alerts: true, started: true }))), rows);
  check('theSharedMatcherUnderstandsIt' + tag, await pg.evaluate(() => {
    const c = window.__stubMonitorDb.saved_searches[1].criteria, m = window.__tdwSavedSearchMatches;
    return m(c, { source: 'laft', county: 'Bay', status: 'active' }) && !m(c, { source: 'laft', county: 'Clay', status: 'active' }) && !m(c, { source: 'auction', county: 'Bay', status: 'active' });
  }));
  check('noPreferenceWritten' + tag, await prefs(pg) === null, await prefs(pg));
  check('nothingToAskWhenNotOffered' + tag, await pg.locator('#watchTell').count() === 0 && (await pg.locator('#watchPickerHead').innerText()) === 'You are all set');
  const done = await pg.locator('#watchPickerBody').innerText();
  check('confirmationPromisesNoEmail' + tag, /Bay and Gulf counties, FL/.test(done) && /show up in Alerts/.test(done) && !/e-?mail/i.test(done), done);
  await shot(pg, tag ? 'savedPhone' : 'savedDesktop');
  // The same choice again adds nothing.
  await pg.click('#watchMore');
  await pick(pg, 'Bay'); await pick(pg, 'Gulf');
  await save(pg);
  check('noDuplicates' + tag, (await searches(pg)).length === 2);
  await pg.click('#watchDoneBtn');
  await pg.waitForTimeout(500);
  await pg.evaluate(() => document.querySelector('#navSavedSearchesBtn').click());
  check('listedInSavedSearches' + tag, await pg.locator('.saved-search').count() === 2);
  check('nothingOldIsNew' + tag, (await pg.locator('.saved-search .ss-new').allInnerTexts()).every(t => t === '0 new'));
  await pg.context().close();
}

// ---- another state, and a county whose lists are not read ----
{
  const pg = await open('?picker=1');
  await waitShown(pg);
  await pg.selectOption('#watchState', 'LA');
  await pg.waitForSelector('[data-watch-county="Acadia"]', { state: 'attached' });
  check('parishes', /Pick your parishes for free alerts/.test(await pg.locator('#watchPickerHead').innerText()));
  await pick(pg, 'Acadia');
  check('saysWhenThereIsNoList', /We do not read these lists yet: .*Available in Acadia/.test(await pg.locator('.watch-missing').innerText()));
  await pg.uncheck('[data-watch-kind="auction"]');
  await save(pg);
  const rows = await searches(pg);
  check('savedForTheOtherState', rows.length === 1 && rows[0].state === 'LA' && rows[0].name === 'Acadia Parish, LA: Available' && rows[0].started === false, rows);
  await pg.context().close();
}
// A search saved from another state's page gets its starting point on its own
// page: what was already listed is not reported as new.
{
  const pg = await open('');
  await pg.goto(BASE.replace('index.html', 'tx.html') + '?picker=1&seededsearch=1', { waitUntil: 'load' });
  const ok = await pg.waitForFunction(() => window.__stubMonitorDb && window.__stubMonitorDb.saved_searches[0].last_viewed_at, null, { timeout: 15000 }).then(() => true, () => false);
  check('startingPointSetOnItsOwnPage', ok && await pg.evaluate(() => window.__stubMonitorDb.saved_searches[0].last_match_ids.length > 0));
  await pg.context().close();
}

// ---- e-mail offered: asked right after saving, never ticked for the person, written only when ticked ----
for (const tick of [false, true]) {
  const pg = await open('?picker=1&ssemail=on', tick ? { w: 390, h: 844 } : {});
  if (tick) await pg.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await waitShown(pg);
  await pick(pg, 'Bay');
  await save(pg);
  check('emailBoxUnticked-' + tick, await pg.locator('#watchEmail').count() === 1 && !(await pg.locator('#watchEmail').isChecked()) && (await pg.locator('#watchPickerHead').innerText()) === 'Saved. One more question');
  if (tick) { await pg.check('#watchEmail'); await pg.waitForFunction(() => !document.getElementById('watchEmail').disabled); }
  await shot(pg, tick ? 'askEmailPhoneDark' : 'askEmailDesktop');
  const p = await prefs(pg);
  check('emailChoiceSaved-' + tick, tick ? !!p && p.email_matches === true && p.saved_search_matches === true : p === null, p);
  check('titleFollowsTheAnswer-' + tick, ((await pg.locator('#watchPickerHead').innerText()) === 'You are all set') === tick);
  check('saysWhereAndHowOften-' + tick, /To test@example\.com, at most once a day/.test(await pg.locator('#watchTell').innerText()));
  if (tick) { await pg.uncheck('#watchEmail'); await pg.waitForTimeout(300); check('emailOffAgain', (await prefs(pg)).email_matches === false); }
  await pg.context().close();
}
for (const [q, n] of [['?picker=1&ssemail=off', 0], ['?picker=1&ssemail=test', 0], ['?picker=1&ssemail=test&ssadmin=1', 1]]) {
  const pg = await open(q);
  await waitShown(pg);
  await pick(pg, 'Bay'); await save(pg);
  check('emailBox ' + q, await pg.locator('#watchEmail').count() === n);
  await pg.context().close();
}

// ---- a failed save says so, keeps the choice, and a second try adds each search once ----
{
  const pg = await open('?picker=1&ssfail=1');
  await waitShown(pg);
  await pick(pg, 'Bay');
  await pg.click('#watchSave');
  await pg.waitForFunction(() => /could not be saved/.test(document.getElementById('watchError').textContent));
  check('failureKeepsTheChoice', await pg.locator('.watch-chip').count() === 1 && await pg.locator('#watchSave').isEnabled());
  await save(pg);
  check('secondTrySaves', (await searches(pg)).length === 2);
  await pg.context().close();
}

// ---- from Alerts ----
{
  const pg = await open('');
  await settle(pg);
  await pg.evaluate(() => document.querySelector('#alertsMenuItem').click());
  await pg.click('#alertsWatchBtn');
  check('openedFromAlerts', await waitShown(pg) && !(await pg.locator('#alertsModal').isVisible()));
  await pg.waitForTimeout(700);
  check('staysOpen', await shown(pg));
  await pg.context().close();
}
// ---- the admin area: the switch is hidden before migration 053, and sets the mode after it ----
for (const q of ['', '&ssemail=off']) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('admin' + q + ': ' + e.message));
  pg.on('dialog', d => d.accept());
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE.replace('index.html', 'admin.html') + '?profile=admin' + q + '#people', { waitUntil: 'load' });
  await pg.waitForTimeout(2500);
  if (!q) check('adminHiddenWithoutMigration', await pg.evaluate(() => document.getElementById('adminSearchEmail').hidden));
  else {
    check('adminShowsTheMode', await pg.evaluate(() => !document.getElementById('adminSearchEmail').hidden && document.getElementById('adminSearchEmailMode').value === 'off'));
    for (const m of ['test', 'on', 'off']) {
      await pg.selectOption('#adminSearchEmailMode', m);
      await pg.waitForTimeout(300);
      if (m === 'test') await shot(pg, 'adminEmailMode');
      check('adminSets-' + m, await pg.evaluate(() => window.__stubEmailMode) === m);
    }
  }
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
