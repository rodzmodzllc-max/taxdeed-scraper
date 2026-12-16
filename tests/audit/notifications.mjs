// 2026-12-08. "Notifications" in Alerts: the person picks per type where they
// are told (in the app, e-mail, push), and push on this device (migration 054).
// The push service, the permission question and the device are stubbed here;
// a real push needs a real device. The service worker runs in a small sandbox.
import { chromium } from 'playwright';
import fs from 'fs';
import vm from 'vm';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const shot = async (pg, name) => { if (process.env.SHOT_DIR) await pg.screenshot({ path: `${process.env.SHOT_DIR}/${name}.png` }); };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

// A browser with a push service of its own. `perm` is the permission so far, `answer` what the person says.
const fakePush = ({ perm, answer, support }) => {
  if (support === false) { delete window.PushManager; return; }
  window.__asked = 0;
  const N = window.Notification;
  Object.defineProperty(N, 'permission', { configurable: true, get: () => localStorage.getItem('__perm') || perm });
  N.requestPermission = async () => { window.__asked++; localStorage.setItem('__perm', answer); return answer; };
  const make = n => ({
    endpoint: 'https://fcm.googleapis.com/fcm/send/device' + n, options: {},
    toJSON() { return { endpoint: this.endpoint, keys: { p256dh: 'B'.repeat(87), auth: 'a'.repeat(22) } }; },
    async unsubscribe() { localStorage.removeItem('__sub'); return true; }
  });
  PushManager.prototype.getSubscription = async () => { const n = localStorage.getItem('__sub'); return n ? make(n) : null; };
  PushManager.prototype.subscribe = async o => { window.__subOpts = { visible: o.userVisibleOnly, key: o.applicationServerKey.length }; localStorage.setItem('__sub', '1'); return make('1'); };
};
const open = async (query, o = {}) => {
  const ctx = o.ctx || await b.newContext({ viewport: { width: o.w || 1280, height: 844 }, colorScheme: o.dark ? 'dark' : 'light', ...(o.ua ? { userAgent: o.ua } : {}) });
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push(query + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.addInitScript(fakePush, { perm: 'default', answer: 'granted', ...o.push });
  await pg.goto(BASE + query, { waitUntil: 'load' });
  await pg.waitForFunction(() => document.querySelectorAll('.prop-card').length > 0 || document.querySelector('#dashStats'), null, { timeout: 30000 });
  if (o.dark) await pg.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await pg.waitForTimeout(900);
  return pg;
};
const alerts = async pg => { await pg.evaluate(() => document.querySelector('#alertsMenuItem').click()); await pg.waitForSelector('#alertPrefs'); };
const state = pg => pg.locator('#pushNote').getAttribute('data-state');
const calls = (pg, fn) => pg.evaluate(f => (window.__stubPushCalls || []).filter(c => c[0] === f).map(c => c[1]), fn);
const settle = pg => pg.waitForTimeout(500);

// ---- the grid: phone and desktop, light and dark ----
for (const [w, dark] of [[390, false], [390, true], [1280, false], [1280, true]]) {
  const tag = `-${w}${dark ? 'Dark' : 'Light'}`;
  const pg = await open('?ssemail=on&push=on', { w, dark });
  await alerts(pg);
  check('columns' + tag, (await pg.locator('#alertPrefs thead th').allInnerTexts()).map(t => t.toLowerCase()).join('|') === 'tell me about|in the app|e-mail|push', await pg.locator('#alertPrefs thead th').allInnerTexts());
  check('twoTypes' + tag, await pg.locator('#alertPrefs tbody tr').count() === 2);
  check('nothingPreticked' + tag, await pg.locator('#alertPrefs [id^=prefEmail]:checked, #alertPrefs [id^=prefPush]:checked').count() === 0);
  check('inAppOn' + tag, await pg.isChecked('#prefSavedSearch') && await pg.isChecked('#prefWatchChanges'));
  check('noHowOftenWithoutEmail' + tag, await pg.locator('#prefEmailOften').count() === 0);
  check('accountMailsSeparate' + tag, /sign-up, approval, password\) are separate/.test(await pg.locator('#notifyBody').innerText()));
  await pg.check('#prefEmailChanges'); await settle(pg);
  await pg.selectOption('#prefEmailOften', 'weekly'); await settle(pg);
  const small = await pg.locator('.notify-tick, #prefEmailOften, #notifySettings summary').evaluateAll(els => els.map(e => e.getBoundingClientRect()).filter(r => r.height < 44 || r.width < 44).length);
  check('tapTargets' + tag, small === 0, small);
  check('fits' + tag, await pg.evaluate(() => { const t = document.querySelector('#alertPrefs').getBoundingClientRect(), m = document.querySelector('#alertsBody'); return t.right <= innerWidth && m.scrollWidth <= m.clientWidth + 1 && document.documentElement.scrollWidth <= innerWidth; }));
  await pg.evaluate(() => document.querySelector('#notifySettings').scrollIntoView({ block: 'start' }));
  await shot(pg, 'notify' + tag);
  await pg.keyboard.press('Escape'); await alerts(pg);
  check('choicesKept' + tag, await pg.isChecked('#prefEmailChanges') && !(await pg.isChecked('#prefEmailMatches')) && await pg.inputValue('#prefEmailOften') === 'weekly');
  await pg.uncheck('#prefWatchChanges'); await settle(pg);
  check('offInAppIsOffEverywhere' + tag, await pg.isDisabled('#prefEmailChanges') && !(await pg.isChecked('#prefEmailChanges')) && await pg.isDisabled('#prefPushChanges') && await pg.locator('#notifyNeedsApp').count() === 1);
  check('focusStays' + tag, await pg.evaluate(() => document.activeElement.id) === 'prefWatchChanges', await pg.evaluate(() => document.activeElement.id));
  await pg.check('#prefWatchChanges'); await settle(pg);
  check('notTurnedBackOnByItself' + tag, await pg.isEnabled('#prefEmailChanges') && !(await pg.isChecked('#prefEmailChanges')));
  await pg.context().close();
}
// ---- Profile, Alerts: the same choices on the page itself, one copy at a time ----
for (const w of [390, 1280]) {
  const pg = await open('?ssemail=on&push=on', { w });
  await pg.evaluate(() => { location.hash = '#/profile?tab=alerts'; });
  await pg.waitForSelector('#pageProfile #alertPrefs');
  check('pfNothingPreticked' + w, await pg.locator('#pageProfile [id^=prefEmail]:checked, #pageProfile [id^=prefPush]:checked').count() === 0);
  check('pfFits' + w, await pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('#alertPrefs').getBoundingClientRect().right <= document.querySelector('.pf-notify').getBoundingClientRect().right));
  await shot(pg, 'pf-alerts-' + w);
  await pg.locator('#pageProfile #prefEmailMatches').check(); await settle(pg);
  check('pfEmailKept' + w, await pg.locator('#pageProfile #prefEmailMatches').isChecked() && await pg.locator('#pageProfile #prefEmailOften').count() === 1 && !await pg.locator('#prefEmailChanges').isChecked());
  await pg.locator('#pageProfile #prefPushMatches').check(); await settle(pg);
  check('pfPushOn' + w, await state(pg) === 'on' && await pg.locator('#prefPushMatches').isChecked(), await state(pg));
  await pg.locator('#pageProfile #pushOffHere').click(); await settle(pg);
  check('pfPushOff' + w, await state(pg) === 'ready' && !await pg.locator('#prefPushMatches').isChecked(), await state(pg));
  await pg.locator('#pfAlertsBtn').click(); await pg.waitForSelector('#alertList');
  check('oneCopyBehindTheWindow' + w, await pg.locator('#alertPrefs').count() === 1 && await pg.locator('#alertsBody #alertPrefs').count() === 0);
  await pg.keyboard.press('Escape'); await settle(pg);
  await pg.evaluate(() => { location.hash = '#/auctions'; }); await settle(pg);
  await alerts(pg);
  check('oneCopyInTheWindow' + w, await pg.locator('#alertPrefs').count() === 1 && await pg.locator('#alertsBody #prefEmailMatches').isChecked());
  await pg.context().close();
}

// ---- not offered ----
for (const [q, push] of [['?ssemail=on', 0], ['?ssemail=on&push=off', 0], ['?ssemail=on&push=test', 0], ['?ssemail=on&push=test&ssadmin=1', 2]]) {
  const pg = await open(q);
  await alerts(pg);
  check('pushOffered ' + q, await pg.locator('#alertPrefs [id^=prefPush]').count() === push && await pg.locator('#pushNote').count() === (push ? 1 : 0));
  check('neverAsked ' + q, await pg.evaluate(() => window.__asked) === 0);
  await pg.context().close();
}
// ---- push on this device, start to finish ----
{
  const pg = await open('?push=on', { w: 390 });
  await alerts(pg);
  check('ready', await state(pg) === 'ready' && await pg.locator('#pushInstallTip').count() === 1);
  check('notAskedBeforeATap', await pg.evaluate(() => window.__asked) === 0);
  await pg.check('#prefPushMatches'); await settle(pg);
  check('turnedOn', await state(pg) === 'on' && await pg.isChecked('#prefPushMatches') && !(await pg.isChecked('#prefPushChanges')), await state(pg));
  check('askedOnce', await pg.evaluate(() => window.__asked) === 1);
  const opts = await pg.evaluate(() => window.__subOpts);
  check('subscribedWithTheSiteKey', opts.visible === true && opts.key === 65, opts);
  const saved = await calls(pg, 'save_push_device');
  check('deviceSaved', saved.length === 1 && Object.keys(saved[0]).sort().join() === 'p_auth,p_endpoint,p_p256dh', saved);
  await pg.evaluate(() => document.querySelector('#pushNote').scrollIntoView({ block: 'center' }));
  await shot(pg, 'pushOnPhone');
  // The same device, opened again: kept without a question, and told to the account again.
  const again = await open('?push=on', { ctx: pg.context() });
  await again.waitForFunction(() => (window.__stubPushCalls || []).some(c => c[0] === 'save_push_device'));
  check('resyncedOnSignIn', await again.evaluate(() => window.__asked) === 0);
  // The account menu's Sign out takes this device off.
  await again.evaluate(() => document.querySelector('#signOutBtn').click());
  await again.waitForFunction(() => !localStorage.getItem('__sub'), null, { timeout: 8000 }).catch(() => {});
  check('signOutForgetsTheDevice', await again.evaluate(() => !localStorage.getItem('__sub') && localStorage.getItem('__stub_push') === '[]' && !localStorage.getItem('tdw_push_owner_v1')));
  await pg.context().close();
}
{
  const pg = await open('?push=on');
  await alerts(pg);
  await pg.check('#prefPushChanges'); await settle(pg);
  await pg.click('#pushOffHere'); await settle(pg);
  check('turnedOffHere', await state(pg) === 'ready' && !(await pg.isChecked('#prefPushChanges')) && await pg.evaluate(() => localStorage.getItem('__stub_push')) === '[]');
  await pg.check('#prefPushMatches'); await settle(pg);
  check('oldChoiceNotRevived', await pg.isChecked('#prefPushMatches') && !(await pg.isChecked('#prefPushChanges')));
  await pg.uncheck('#prefPushMatches'); await settle(pg);
  check('lastTypeOffRemovesDevice', await pg.evaluate(() => !localStorage.getItem('__sub') && localStorage.getItem('__stub_push') === '[]'));
  await pg.context().close();
}
// ---- the same question in "Watch a county": no trip to Alerts ----
const watch = async pg => { await pg.evaluate(() => document.querySelector('#watchMenuItem').click()); await pg.waitForSelector('#watchCountySearch'); };
const watchBay = async pg => { await watch(pg); await pg.fill('#watchCountySearch', 'Bay'); await pg.check('[data-watch-county="Bay"]'); await pg.click('#watchSave'); await pg.waitForSelector('#watchDone'); };
const stored = pg => pg.evaluate(() => window.__stubMonitorDb.alert_preferences[0] || null);
{
  const pg = await open('?ssemail=on&push=on', { w: 390 });
  await watch(pg);
  check('watchFirstTimeFormHasNoBoxes', await pg.locator('#watchTell').count() === 0);
  await pg.click('#watchSkip'); await settle(pg);
  await watchBay(pg);
  check('watchAsksBoth', await pg.locator('#watchEmail:not(:checked)').count() === 1 && await pg.locator('#watchPush:not(:checked)').count() === 1 && await pg.evaluate(() => window.__asked) === 0);
  const small = await pg.locator('#watchTell .watch-row').evaluateAll(els => els.filter(e => e.getBoundingClientRect().height < 44).length);
  check('watchTellTapTargets', small === 0, small);
  check('watchTellFits', await pg.evaluate(() => { const i = document.getElementById('watchPickerInner'); return i.scrollWidth <= i.clientWidth && document.getElementById('watchDoneBtn').getBoundingClientRect().bottom <= innerHeight; }));
  await shot(pg, 'watchAskPhone');
  await pg.check('#watchPush'); await settle(pg);
  check('watchPushOnHere', await pg.isChecked('#watchPush') && await pg.evaluate(() => window.__asked) === 1 && (await calls(pg, 'save_push_device')).length === 1);
  await pg.check('#watchEmail'); await settle(pg);
  const p = await stored(pg);
  check('watchBothSaved', !!p && p.push_matches === true && p.email_matches === true && p.saved_search_matches === true && p.push_changes !== true && p.email_changes !== true, p);
  check('watchFocusStays', await pg.evaluate(() => document.activeElement.id) === 'watchEmail');
  await shot(pg, 'watchAnsweredPhone');
  await pg.click('#watchDoneBtn'); await settle(pg);
  // Someone who already watches places finds the question on top of the form.
  await watch(pg);
  check('watchAgainShowsTheAnswer', await pg.isChecked('#watchForm #watchEmail') && await pg.isChecked('#watchForm #watchPush'));
  await shot(pg, 'watchAgainPhone');
  await pg.uncheck('#watchPush'); await settle(pg);
  check('watchPushOffAgain', (await stored(pg)).push_matches === false && await pg.evaluate(() => !localStorage.getItem('__sub')));
  await pg.click('#watchSkip'); await settle(pg);
  await alerts(pg);
  check('watchAndAlertsAgree', await pg.isChecked('#prefEmailMatches') && !(await pg.isChecked('#prefPushMatches')));
  await pg.context().close();
}
for (const [name, q, o, sel, re] of [
  ['watchDenied', '?push=on', { push: { answer: 'denied' } }, '#watchPushNote', /blocked on this device/],
  ['watchDismissed', '?push=on', { push: { answer: 'default' } }, '#watchTellError', /not given permission/],
  ['watchNotSaved', '?push=on&pushfail=1', {}, '#watchTellError', /could not be turned on/]]) {
  const pg = await open(q, o);
  await watchBay(pg);
  await pg.click('#watchPush'); await settle(pg);
  check(name, re.test(await pg.locator(sel).innerText()) && await pg.locator('#watchPush:checked').count() === 0 && !((await stored(pg)) || {}).push_matches, await pg.locator('#watchTellBox').innerText());
  await pg.context().close();
}
{
  const pg = await open('?ssemail=on&push=on', { w: 390, ua: IPHONE, push: { support: false } });
  await watchBay(pg);
  check('watchIphoneSaysHow', await pg.locator('#watchPush').count() === 0 && /Add to Home Screen/.test(await pg.locator('#watchPushNote').innerText()) && await pg.locator('#watchEmail').count() === 1);
  await shot(pg, 'watchIphone');
  await pg.context().close();
}
// ---- every other state ----
{
  const pg = await open('?push=on', { push: { answer: 'denied' } });
  await alerts(pg);
  await pg.click('#prefPushMatches'); await settle(pg);
  check('deniedSaysHow', await state(pg) === 'denied' && /blocked on this device/.test(await pg.locator('#pushNote').innerText()) && await pg.locator('#prefPushMatches').count() === 0);
  await shot(pg, 'pushDenied');
  await pg.context().close();
}
for (const [name, q, push, re] of [['dismissed', '?push=on', { answer: 'default' }, /not given permission/], ['notSaved', '?push=on&pushfail=1', {}, /could not be turned on/]]) {
  const pg = await open(q, { push });
  await alerts(pg);
  await pg.click('#prefPushMatches'); await settle(pg);
  check(name + 'StaysOff', await state(pg) === 'ready' && !(await pg.isChecked('#prefPushMatches')) && re.test(await pg.locator('#pushError').innerText()) && await pg.evaluate(() => !localStorage.getItem('__sub')));
  await pg.context().close();
}
{
  const pg = await open('?push=on', { w: 390, ua: IPHONE, push: { support: false } });
  await alerts(pg);
  check('iphoneNotInstalled', await state(pg) === 'install' && /Add to Home Screen/.test(await pg.locator('#pushNote').innerText()) && /16\.4/.test(await pg.locator('#pushNote').innerText()) && await pg.locator('#prefPushMatches').count() === 0);
  await pg.evaluate(() => document.querySelector('#pushNote').scrollIntoView({ block: 'center' }));
  await shot(pg, 'pushIphone');
  await pg.context().close();
}
{
  const pg = await open('?push=on', { push: { support: false } });
  await alerts(pg);
  check('unsupported', await state(pg) === 'old' && await pg.locator('#prefPushMatches').count() === 0);
  await pg.context().close();
  const other = await open('?push=on&otherdevices=1');
  await alerts(other);
  check('otherDevice', /other device, not to this one/.test(await other.locator('#pushNote').innerText()));
  await other.click('#pushOnHere'); await settle(other);
  check('addedThisDevice', await state(other) === 'on');
  await other.context().close();
}
// ---- a push opens Alerts ----
{
  const pg = await open('?push=on#/alerts');
  check('linkOpensAlerts', await pg.locator('#alertList').isVisible() && !(await pg.locator('#notifySettings').evaluate(e => e.open)));
  await shot(pg, 'alertsFromPush');
  await pg.keyboard.press('Escape'); await settle(pg);
  check('closesAgain', !(await pg.locator('#alertList').isVisible()));
  await pg.evaluate(() => navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'tdw-open-alerts' } })));
  await settle(pg);
  check('openAppIsTold', await pg.locator('#alertList').isVisible());
  await pg.context().close();
}
// ---- the admin area's switch ----
for (const q of ['', '&push=off']) {
  const ctx = await b.newContext();
  const pg = await ctx.newPage();
  pg.on('pageerror', e => errors.push('admin' + q + ': ' + e.message));
  pg.on('dialog', d => d.accept());
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(BASE.replace('index.html', 'admin.html') + '?profile=admin' + q + '#people', { waitUntil: 'load' });
  await pg.waitForTimeout(2500);
  const hidden = await pg.evaluate(() => document.getElementById('adminPushAlerts').hidden);
  check('adminSwitch' + (q ? 'Shown' : 'HiddenWithoutMigration'), hidden === !q, hidden);
  if (q) for (const m of ['test', 'on', 'off']) {
    await pg.evaluate(v => { const s = document.getElementById('adminPushAlertsMode'); s.value = v; s.dispatchEvent(new Event('change')); }, m);
    await pg.waitForTimeout(300);
    check('adminSets-' + m, await pg.evaluate(() => window.__stubPushMode) === m && await pg.inputValue('#adminPushAlertsMode') === m);
  }
  await ctx.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();

// ---- the service worker's push and tap, in a sandbox ----
const ORIGIN = 'https://taxacq.com';
const worker = windows => {
  const on = {}, shown = [], opened = [], posted = [];
  const self = {
    addEventListener: (t, f) => { on[t] = f; }, location: new URL(ORIGIN + '/sw.js'), skipWaiting() {},
    registration: { showNotification: async (title, o) => { shown.push({ title, ...o }); }, pushManager: { subscribe: async o => { posted.push(['subscribe', o.userVisibleOnly]); } } },
    clients: {
      matchAll: async () => (windows || []).map(([url, canFocus]) => ({ url, focused: false, visibilityState: 'hidden', async focus() { if (canFocus === false) throw new Error('no'); return this; }, postMessage: m => posted.push([url, m.type]) })),
      openWindow: async u => { opened.push(u); }, claim() {}
    }
  };
  vm.runInNewContext(fs.readFileSync('public/sw.js', 'utf8'), { self, URL, caches: {}, fetch: async () => { throw new Error('no network'); }, console, Promise, setTimeout, location: self.location, clients: self.clients });
  const fire = async (t, e) => { let p; on[t]({ waitUntil: x => { p = x; }, ...e }); await p; };
  return { fire, shown, opened, posted };
};
const push = d => ({ data: d === undefined ? null : { json: () => JSON.parse(d) } });
for (const [name, data, title, body, url] of [
  ['good', JSON.stringify({ title: 'New listings', body: '3 in Bay County, FL', url: '/index.html#/alerts', tag: 'alerts' }), 'New listings', '3 in Bay County, FL', '#/alerts'],
  ['empty', undefined, 'TAXACQ', 'You have new alerts.', '#/alerts'],
  ['notJson', '{', 'TAXACQ', 'You have new alerts.', '#/alerts'],
  ['otherSite', JSON.stringify({ title: 'x', url: 'https://evil.example/#/alerts' }), 'x', 'You have new alerts.', '#/alerts'],
  ['script', JSON.stringify({ title: 'x', url: 'javascript:alert(1)' }), 'x', 'You have new alerts.', '#/alerts'],
  ['slashes', JSON.stringify({ title: 'x', url: '//evil.example/' }), 'x', 'You have new alerts.', '#/alerts']
]) {
  const w = worker();
  await w.fire('push', push(data));
  const n = w.shown[0] || {};
  check('swPush-' + name, w.shown.length === 1 && n.title === title && n.body === body && new URL(n.data.url, ORIGIN).origin === ORIGIN && n.data.url.endsWith(url), n);
}
const tap = { notification: { close() {}, data: { url: '/index.html#/alerts' } } };
for (const [name, windows, told, opened] of [
  ['noWindow', [], 0, 1], ['appOpen', [[ORIGIN + '/tx.html#/map']], 1, 0], ['appAtRoot', [[ORIGIN + '/']], 1, 0],
  ['onlyPrivacyPage', [[ORIGIN + '/privacy.html']], 0, 1], ['cannotFocus', [[ORIGIN + '/index.html', false]], 0, 1]
]) {
  const w = worker(windows);
  await w.fire('notificationclick', tap);
  check('swTap-' + name, w.posted.length === told && w.opened.length === opened && (!opened || new URL(w.opened[0], ORIGIN).hash === '#/alerts'), [w.posted, w.opened]);
}
{
  const w = worker([[ORIGIN + '/index.html']]);
  await w.fire('pushsubscriptionchange', { oldSubscription: { options: { applicationServerKey: new Uint8Array(65) } }, newSubscription: null });
  check('swRenewsAndTellsTheApp', w.posted.length === 2 && w.posted[0][0] === 'subscribe' && w.posted[1][1] === 'tdw-push-changed', w.posted);
}
process.exit(fail ? 1 : 0);
