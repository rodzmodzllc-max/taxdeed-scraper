// Learn classes with videos, quizzes and the certificate (2026-12-16, migration 068).
// Locked stays locked; with a grant the lesson plays its private video by a signed address, the quiz is graded by the
// server (no answer key in the browser before a pass), the certificate needs every quiz, Spanish works, a phone fits.
// FIXTURE class text only (tests/vendor/supabase-stub.js ?learn=1&learnextra=1).
import { chromium } from 'playwright';
import fs from 'fs';
import os from 'os';
import path from 'path';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
const SHOTS = process.env.SHOTS || '';
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
const open = async (qs, { width = 1280, height = 900, es = false, file = 'index.html', hash = '#/learn' } = {}) => {
  const pg = await b.newPage({ viewport: { width, height } });
  pg.on('pageerror', e => errors.push(e.message));
  if (es) await pg.addInitScript(() => { try { localStorage.setItem('tdw_lang', 'es'); } catch { /* ignore */ } });
  await pg.route('**/stub-signed.mp4*', r => r.fulfill({ status: 200, contentType: 'video/mp4', body: '' }));
  await pg.goto(root + file + '?learn=1&learnextra=1' + qs + hash, { waitUntil: 'networkidle' });
  return pg;
};
const openMoney = async pg => {
  await pg.waitForSelector('#pageLearn [data-learn-class="money"][data-access="unlocked"]', { timeout: 15000 });
  await pg.click('[data-learn-class="money"] [data-learn-class-open]');
  await pg.waitForSelector('[data-learn-quiz="quiz-money"]', { timeout: 10000 });
};
const answer = async (pg, quiz, picks) => {
  for (const [n, k] of Object.entries(picks)) await pg.check(`[data-learn-quiz="${quiz}"] input[name="q${n}"][value="${k}"]`);
  await pg.click(`[data-learn-quiz="${quiz}"] button[type=submit]`);
};
const shot = async (pg, name, sel) => { if (SHOTS) await (sel ? pg.locator(sel).first() : pg).screenshot({ path: path.join(SHOTS, name + '.png') }); };

// 1. locked: no lesson, no video address, no quiz
let pg = await open('');
await pg.waitForSelector('#pageLearn [data-learn-class="money"]');
const locked = await pg.evaluate(() => ({ access: document.querySelector('[data-learn-class="money"]').dataset.access, lessons: document.querySelectorAll('[data-learn-paid] [data-learn-lesson]').length,
  quiz: document.querySelectorAll('[data-learn-quiz]').length, signed: (window.__stubSigned || []).length, rpc: (window.__stubLearnRpc || []).length }));
check('lockedShowsNothing', locked.access === 'locked' && !locked.lessons && !locked.quiz && !locked.signed && !locked.rpc, locked);
await pg.close();

// 2. granted: group heading, worksheet, sources, video
pg = await open('&learngrant=money');
await openMoney(pg);
await pg.click('[data-learn-open="fixture-money-one"]');
const lesson = await pg.evaluate(() => {
  const li = document.querySelector('[data-learn-lesson="fixture-money-one"]');
  return { group: (document.querySelector('[data-learn-group]') || {}).textContent, ws: (li.querySelector('[data-learn-worksheet] li') || {}).textContent,
    sources: [...li.querySelectorAll('[data-learn-lesson-sources] a')].map(a => a.href), checked: (li.querySelector('.lp-src-date') || {}).textContent,
    videos: [...document.querySelectorAll('[data-learn-class-video]')].map(x => x.dataset.learnClassVideo), otherLocked: document.querySelector('[data-learn-class="before-you-buy"]').dataset.access };
});
check('lessonExtras', lesson.group === 'FIXTURE state' && lesson.ws === 'FIXTURE line to fill in' && lesson.sources.join() === 'https://example.gov/fixture' && /Dec 1, 2026/.test(lesson.checked), lesson);
check('videoOnlyWhereThereIsOne', lesson.videos.join() === 'fixture-money-one' && lesson.otherLocked === 'locked', lesson);
await pg.click('[data-learn-class-video="fixture-money-one"]');
await pg.waitForSelector('#learnPlayer[open]');
const video = await pg.evaluate(() => { const v = document.getElementById('learnVideo'), t = v.querySelector('track');
  return { src: v.getAttribute('src'), title: document.getElementById('learnPlayerTitle').textContent, track: t && [t.kind, t.srclang, t.src.slice(0, 5)], signed: window.__stubSigned }; });
check('videoSignedUrl', /stub-signed\.mp4\?token=/.test(video.src) && video.signed.length === 1 && video.signed[0].path === 'money/fixture-money-one.mp4' && video.signed[0].seconds === 3600, video);
check('videoCaptions', JSON.stringify(video.track) === '["captions","en","blob:"]' && video.title === 'FIXTURE Money lesson one', video);
await pg.click('#learnPlayerClose');
await pg.waitForTimeout(150); // the dialog's close event is queued
check('playerReturnsFocus', await pg.evaluate(() => document.activeElement.dataset.learnClassVideo === 'fixture-money-one'));

// 3. the quiz: nothing before a pass, graded on the server
await pg.click('[data-learn-quiz-open="quiz-money"]');
await pg.waitForSelector('[data-learn-quiz="quiz-money"] [data-learn-q]');
const before = await pg.evaluate(() => ({ html: document.querySelector('[data-learn-quiz="quiz-money"]').innerHTML, cert: document.querySelector('[data-learn-cert]').dataset.learnCert }));
check('noAnswerKeyInPage', !/why one|correct/i.test(before.html) && before.cert === 'locked', before.html.slice(0, 400));
await pg.check('[data-learn-quiz="quiz-money"] input[name="q1"][value="0"]');
await pg.click('[data-learn-quiz="quiz-money"] button[type=submit]');
check('everyQuestionNeeded', await pg.evaluate(() => /Answer every question first/.test(document.querySelector('[data-learn-quiz-msg]').textContent) && !(window.__stubLearnRpc || []).some(r => r.fn === 'submit_learn_quiz')));
await answer(pg, 'quiz-money', { 1: 0, 2: 0 });
await pg.waitForSelector('[data-learn-quiz="quiz-money"] [data-right]');
const failed = await pg.evaluate(() => { const q = document.querySelector('[data-learn-quiz="quiz-money"]');
  return { score: q.querySelector('[data-learn-score]').textContent, right: [...q.querySelectorAll('[data-learn-q]')].map(x => x.dataset.right), note: q.querySelector('[data-learn-q="1"] [data-learn-q-note]').textContent,
    key: q.querySelectorAll('.lp-opt-right').length, state: q.querySelector('[data-learn-quiz-state]').textContent, why: /why one/.test(q.textContent) }; });
check('failedQuizTeaches', failed.score === '1 of 2 right' && failed.right.join() === '0,1' && /Read this lesson again: FIXTURE Money lesson one/.test(failed.note), failed);
check('failedQuizHidesTheKey', failed.key === 0 && !failed.why && failed.state === 'Not passed yet', failed);
await pg.click('[data-learn-quiz="quiz-money"] [data-learn-quiz-retry]');
await pg.waitForSelector('[data-learn-quiz="quiz-money"] button[type=submit]');
await answer(pg, 'quiz-money', { 1: 1, 2: 0 });
await pg.waitForSelector('[data-learn-quiz="quiz-money"][data-passed]');
const passed = await pg.evaluate(() => { const q = document.querySelector('[data-learn-quiz="quiz-money"]');
  return { key: q.querySelectorAll('.lp-opt-right').length, why: /FIXTURE why one/.test(q.textContent), bar: document.querySelector('[data-learn-quiz-progress]').textContent, cert: document.querySelector('[data-learn-cert]').dataset.learnCert }; });
check('passedOneOfTwo', passed.key === 2 && passed.why && passed.bar === '1 of 2 quizzes passed' && passed.cert === 'locked', passed);
await shot(pg, 'quiz-passed', '[data-learn-extras]');

// 4. the certificate after the last quiz
await pg.click('[data-learn-quiz-open="quiz-money-two"]');
await pg.waitForSelector('[data-learn-quiz="quiz-money-two"] [data-learn-q]');
await answer(pg, 'quiz-money-two', { 1: 1 });
await pg.waitForSelector('[data-learn-cert="ready"]');
await pg.fill('[data-learn-cert-form] input[name=name]', ' x ');
await pg.evaluate(() => document.querySelector('[data-learn-cert-form]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })));
check('certificateNeedsAName', /Type the name to print/.test(await pg.textContent('[data-learn-cert-msg]')));
await pg.fill('[data-learn-cert-form] input[name=name]', 'Ana <b>Fixture</b>');
await pg.click('[data-learn-cert-form] button');
await pg.waitForSelector('#learnCertificate[open]');
const cert = await pg.evaluate(() => ({ name: document.querySelector('[data-learn-cert-name]').textContent, bold: document.querySelectorAll('[data-learn-cert-name] b').length, cls: document.querySelector('[data-learn-cert-class]').textContent,
  date: document.querySelector('[data-learn-cert-date]').textContent, note: document.querySelector('.lp-certificate-note').textContent }));
check('certificateText', cert.name === 'Ana <b>Fixture</b>' && cert.bold === 0 && cert.cls === 'Money' && cert.date === 'Dec 16, 2026' && /not a licence/.test(cert.note), cert);
await shot(pg, 'certificate');
await pg.emulateMedia({ media: 'print' });
const print = await pg.evaluate(() => ({ sheet: document.querySelector('.lp-certificate-sheet').getBoundingClientRect().height > 100, buttons: getComputedStyle(document.querySelector('.lp-certificate-act')).display,
  app: getComputedStyle(document.getElementById('app')).display }));
check('printsTheCertificateAlone', print.sheet && print.buttons === 'none' && print.app === 'none', print);
await pg.emulateMedia({ media: 'screen' });
await pg.click('[data-learn-cert-close]');
check('certificateCloses', await pg.evaluate(() => !document.getElementById('learnCertificate').open));
await pg.close();

// 5. the daily limit is said plainly
pg = await open('&learngrant=money&learnlimit=1');
await openMoney(pg);
await pg.click('[data-learn-quiz-open="quiz-money-two"]');
await pg.waitForSelector('[data-learn-quiz="quiz-money-two"] [data-learn-q]');
await answer(pg, 'quiz-money-two', { 1: 1 });
await pg.waitForTimeout(200);
check('dailyLimit', /enough tries for today/.test(await pg.textContent('[data-learn-quiz="quiz-money-two"] [data-learn-quiz-msg]')));
await pg.close();

// 6. Spanish on a phone
pg = await open('&learngrant=ALL', { width: 390, height: 844, es: true });
await openMoney(pg);
await pg.click('[data-learn-open="fixture-money-one"]');
await pg.click('[data-learn-class-video="fixture-money-one"]');
await pg.waitForSelector('#learnPlayer[open]');
const es = await pg.evaluate(() => ({ path: window.__stubSigned[0].path, lang: document.querySelector('#learnVideo track').srclang, title: document.getElementById('learnPlayerTitle').textContent }));
check('spanishVideo', es.path === 'money/fixture-money-one.es.mp4' && es.lang === 'es' && es.title === 'FIXTURE Lección de dinero uno', es);
await pg.click('#learnPlayerClose');
await pg.click('[data-learn-quiz-open="quiz-money"]');
await pg.waitForSelector('[data-learn-quiz="quiz-money"] [data-learn-q]');
const esq = await pg.evaluate(() => { const x = document.querySelector('[data-learn-extras]'); const w = document.documentElement;
  const english = ['Check what you learned', 'Start the quiz', 'Not passed yet', 'Check my answers', 'Certificate of completion', 'Pass every quiz', 'quizzes passed', 'The certificate says'].filter(t => x.textContent.includes(t));
  return { english, q: x.querySelector('legend').textContent.replace(/\s+/g, ' ').trim(), over: w.scrollWidth - w.clientWidth, small: [...x.querySelectorAll('button,.lp-opt')].filter(b => b.offsetParent && b.getBoundingClientRect().height < 44).length,
    watch: document.querySelector('[data-learn-class-video]').textContent }; });
check('spanishQuiz', !esq.english.length && /¿FIXTURE pregunta uno\?/.test(esq.q) && esq.watch === 'Ver esta lección', esq);
check('phoneFits', esq.over <= 0 && esq.small === 0, esq);
await answer(pg, 'quiz-money', { 1: 0, 2: 1 });
await pg.waitForSelector('[data-right]');
check('spanishResult', /0 de 2 correctas/.test(await pg.textContent('[data-learn-score]')) && /Lea otra vez esta lección: FIXTURE Lección/.test(await pg.textContent('[data-learn-q-note]')), await pg.textContent('[data-learn-quiz-msg]'));
await shot(pg, 'phone-es', '[data-learn-extras]');
await pg.close();

// 7. administrators load the content and the videos from this computer
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'learn-'));
fs.mkdirSync(path.join(dir, 'web', 'money'), { recursive: true });
for (const [f, t] of [['fixture-money-one.mp4', 'mp4mp4'], ['fixture-money-one.en.vtt', 'WEBVTT'], ['notes.txt', 'no']]) fs.writeFileSync(path.join(dir, 'web', 'money', f), t);
fs.writeFileSync(path.join(dir, 'content.json'), JSON.stringify({ lessons: [{ id: 'x' }], quizzes: [{ id: 'q', questions: [{}, {}] }] }));
pg = await open('&profile=admin', { file: 'admin.html', hash: '' });
await pg.waitForSelector('#adminLearnImportFile', { state: 'attached', timeout: 15000 });
await pg.waitForTimeout(1500);
await pg.setInputFiles('#adminLearnImportFile', path.join(dir, 'content.json'));
await pg.waitForFunction(() => /Loaded 1 lessons, 1 quizzes and 2 questions/.test(document.getElementById('adminLearnFilesStatus').textContent), null, { timeout: 5000 }).catch(() => {});
check('adminImport', /Loaded 1 lessons.*still locked/.test(await pg.textContent('#adminLearnFilesStatus')), await pg.textContent('#adminLearnFilesStatus'));
await pg.setInputFiles('#adminLearnVideoFolder', path.join(dir, 'web'));
await pg.waitForFunction(() => /connected/.test(document.getElementById('adminLearnFilesStatus').textContent), null, { timeout: 5000 }).catch(() => {});
const up = await pg.evaluate(() => ({ text: document.getElementById('adminLearnFilesStatus').textContent, up: window.__stubUploads, set: (window.__stubLearnRpc || []).filter(r => r.fn === 'admin_learn_video_set').map(r => r.args) }));
check('adminUpload', up.up.map(u => u.path + ' ' + u.blobType).sort().join() === 'money/fixture-money-one.en.vtt text/vtt,money/fixture-money-one.mp4 video/mp4' && /2 files uploaded, 0 already there, 1 videos connected/.test(up.text), up);
check('adminConnects', up.set.length === 1 && up.set[0].p_captions === 'money/fixture-money-one.en.vtt' && up.set[0].p_lang === 'en', up.set);
await pg.close();
pg = await open('&profile=admin&learnuploaded=1', { file: 'admin.html', hash: '' });
await pg.waitForSelector('#adminLearnVideoFolder', { state: 'attached', timeout: 15000 });
await pg.setInputFiles('#adminLearnVideoFolder', path.join(dir, 'web'));
await pg.waitForFunction(() => /connected/.test(document.getElementById('adminLearnFilesStatus').textContent), null, { timeout: 5000 }).catch(() => {});
check('adminUploadResumes', /1 files uploaded, 1 already there, 1 videos connected/.test(await pg.textContent('#adminLearnFilesStatus')), await pg.textContent('#adminLearnFilesStatus'));
await pg.close();
fs.rmSync(dir, { recursive: true, force: true });

check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
