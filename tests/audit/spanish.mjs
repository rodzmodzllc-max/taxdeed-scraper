// The site in Spanish (lang.js, lang-es.js): the switch, what it changes and what it must not.
// BASE_URL points at a served copy of public/ with the test fixtures.
import { chromium } from 'playwright';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await chromium.launch();
const errs = [], asked = [];
const context = async (w = 1280) => {
  const ctx = await browser.newContext({ viewport: { width: w, height: 860 } });
  await ctx.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  ctx.on('request', r => { if (/lang-es\.js|translat/i.test(r.url())) asked.push(r.url()); });
  return ctx;
};
const open = async (ctx, url) => {
  const pg = await ctx.newPage(); pg.on('pageerror', e => errs.push(e.message));
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(1800);
  await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
  await pg.waitForTimeout(250); return pg;
};
const text = (pg, sel) => pg.evaluate(s => { const e = document.querySelector(s); return e && e.textContent.trim(); }, sel);
const options = pg => pg.evaluate(() => [...document.querySelectorAll('select')].map(s => s.id + ':' + [...s.options].map(o => o.value).join('|')));

// English is the default, whatever the browser's language, and loads no Spanish text.
const ctx = await context();
let pg = await open(ctx, BASE + '#/auctions');
check('english-by-default', await pg.evaluate(() => document.documentElement.lang) === 'en' && asked.length === 0, asked);
const before = await options(pg);
check('menu-offers-spanish', await text(pg, '#accountMenu [data-lang-switch]') === 'Español');
await pg.click('#accountBtn'); await Promise.all([pg.waitForNavigation(), pg.click('#accountMenu [data-lang-switch]')]);
await pg.waitForTimeout(2000);
check('spanish-after-the-click', await pg.evaluate(() => document.documentElement.lang === 'es' && /Subastas/.test(document.body.innerText) && !/Opening bid/i.test(document.body.innerText)));
check('same-page-kept', /#\/auctions/.test(pg.url()), pg.url());
check('menu-offers-english', await text(pg, '#accountMenu [data-lang-switch]') === 'English');
const after = await options(pg);
check('menu-values-stay-english', JSON.stringify(before) === JSON.stringify(after), before.map((x, i) => [x, after[i]]).filter(([a, b]) => a !== b).slice(0, 2));
check('own-text-only', asked.length > 0 && asked.every(u => new URL(u).hostname === new URL(BASE).hostname), asked);
await pg.close();

// Remembered on the next page, on another state's page and on a property.
pg = await open(ctx, BASE.replace('index.html', 'tx.html') + '#/lands');
check('remembered-on-another-state', /Disponibles en Texas/.test(await pg.evaluate(() => document.body.innerText)));
await pg.close();

// The videos switch with the language: the sign-in page's intro and the Learn page's tutorials.
for (const [l, label] of [['es', 'Español'], ['en', 'English']]) {
  const c = await context(), p = await open(c, BASE + '?authtest=1&lang=' + l);
  await p.click('#introVideoCard');
  const i = await p.evaluate(() => ({ src: document.getElementById('introVideo').getAttribute('src'), cap: document.getElementById('introVideoCaptions').getAttribute('src'), label: document.getElementById('introVideoCaptions').label }));
  check('intro-video-' + l, /\/intro\./.test(i.src) && /\.es\.mp4/.test(i.src) === (l === 'es') && i.cap.includes('.' + l + '.vtt') && i.label === label, i);
  await p.close();
  const q = await open(c, BASE + '?lang=' + l + '#/learn');
  await q.waitForSelector('[data-learn-video="AUCTIONS"][data-video-ready]', { timeout: 8000 }).catch(() => {});
  const v = await q.evaluate(() => { document.querySelector('[data-learn-video="AUCTIONS"][data-video-ready]').click(); const x = document.getElementById('learnVideo'), t = x.querySelector('track'); return { src: x.getAttribute('src'), cap: t.getAttribute('src'), label: t.label }; });
  check('tutorial-video-' + l, /\.es\.mp4/.test(v.src) === (l === 'es') && v.cap.includes('.' + l + '.vtt') && v.label === label, v);
  await c.close();
}

// The Buyer's Guide answers: our Spanish, marked unofficial, with the official text left in English.
for (const w of [390, 1280]) {
  const c = await context(w), p = await open(c, BASE + '?lang=es#/guide');
  const g = await p.evaluate(() => ({ note: (document.querySelector('.bg-es') || {}).textContent || '', answers: [...document.querySelectorAll('.bg-answer')].map(x => x.textContent), quotes: [...document.querySelectorAll('.bg-quote')].map(x => x.textContent).join(' '), over: document.documentElement.scrollWidth - innerWidth }));
  if (process.env.SHOT) await p.screenshot({ path: `${process.env.SHOT}/guide-es-${w}.png` });
  check('guide-answers-in-spanish-' + w, /no oficial/.test(g.note) && g.answers.length > 5 && g.answers.every(a => /\b(el|la|los|de|se|una?)\b/.test(a) && !/\bthe\b/i.test(a.replace(/\([^)]*\)|"[^"]*"/g, ''))) && /\bthe\b/.test(g.quotes) && g.over <= 0, [g.note, g.answers.slice(0, 3), g.over]);
  await c.close();
}
{
  const c = await context(), p = await open(c, BASE + '?lang=en#/guide');
  check('guide-english-unchanged', await p.evaluate(() => !document.querySelector('.bg-es') && /\bthe\b/.test(document.querySelector('.bg-answer').textContent)));
  await c.close();
}

// Filters, the watchlist button and a confirm box work in Spanish.
pg = await open(ctx, BASE + '#/auctions');
await pg.selectOption('#sortSelect', { index: 2 }).catch(() => {});
await pg.waitForTimeout(400);
check('sorting-keeps-the-list', await pg.evaluate(() => document.querySelectorAll('#main .prop-card').length) > 0);
await pg.close();
pg = await open(ctx, BASE + '#/auctions/p5');
const W = '[data-action="bidlist"][data-pid="p5"]';
const watch = () => pg.evaluate(s => [...document.querySelectorAll(s)].map(b => b.textContent.trim()), W);
const w0 = await watch();
await pg.evaluate(s => [...document.querySelectorAll(s)].pop().click(), W);
await pg.waitForTimeout(700);
const w1 = await watch();
check('watch-button-changes-in-spanish', w0.length > 0 && w1.length === w0.length && /^⚐ Guardar$/.test(w0.at(-1)) && /^⚑ Guardad/.test(w1.at(-1)), [w0, w1]);
check('delete-word-kept', /DELETE/.test(await pg.evaluate(() => window.tdwLang.translate('Type DELETE to confirm'))));
check('dates-and-numbers-kept', await pg.evaluate(() => window.tdwLang.translate('Next sale Dec 14, 2026')) === 'Próxima venta: 14 dic 2026');
// Text that only looks like a label, and markup, is never turned into HTML.
check('text-stays-text', await pg.evaluate(() => { const d = document.createElement('div'); d.textContent = '<img src=x onerror=alert(1)> County'; document.body.append(d); return new Promise(r => setTimeout(() => r(d.children.length === 0), 100)); }));
check('members-words-stay', await pg.evaluate(() => { const d = document.createElement('b'); d.className = 'ss-name'; d.textContent = 'Auctions'; document.body.append(d); return new Promise(r => setTimeout(() => r(d.textContent === 'Auctions'), 100)); }));
await pg.close();

// A shared link sets it, on the sign-up card too; phone and desktop do not scroll sideways.
for (const w of [390, 1280]) {
  const c = await context(w);
  for (const [n, u] of [['signup', '?authtest=1&signup=1&lang=es'], ['home', '?lang=es#/dashboard'], ['available', '?lang=es#/lands'], ['map', '?lang=es#/map'], ['saved', '?lang=es#/saved'], ['help', '?lang=es#/help']]) {
    const p = await open(c, BASE + u);
    const r = await p.evaluate(() => ({ lang: document.documentElement.lang, over: document.documentElement.scrollWidth - innerWidth }));
    check(`${n}-${w}`, r.lang === 'es' && r.over <= 0, r);
    if (n === 'signup') check(`signup-switch-${w}`, await p.evaluate(() => { const b = document.querySelector('#authGate [data-lang-switch]'), q = b.getBoundingClientRect(); return b.textContent === 'English' && q.height >= 44 && q.right <= innerWidth; }));
    await p.close();
  }
  await c.close();
}
// The signed-in lists, the Guided checklist, the state pages, the map and Saved, as people see them
// (the Merged look, the Guided tier): no visible sentence stays in English. What an office wrote
// (steps, payment), names, addresses and source names may; the fixtures mark those "(fixture)".
{
  const english = pg => pg.evaluate(() => {
    const words = /\b(the|and|of|to|is|are|for|with|not|this|your|you|on|by|from|how|open|read|left|see|yet|across|later|done|bid|list|sale|lot|county|check|learn|buy|pay|deed)\b/i;
    const keep = '[data-no-lang],script,style,svg,.g-steps,.src,.sat-county-bubble,.ch-list,.ss-name';
    const names = /\(fixture\)|FIXTURE|ArcGIS|open data|^(?:Law|State) |Department of|Bar\b|Association|Board of|Title|Abstract|Closing|LLC|L\.L\.C|Inc\.?$|, [A-Z]{2}(?: \d{5})?$|^\d+ [A-Z]|^Bid deposit of at least|^(?:Submit the county's bid form|Bid at the Sheriff's sale|Watch for the property on a future|Pay the quoted amount|Call or e-mail the Tax Deed)|^Advanced costs|Lands Available for Taxes/;
    const out = new Set(), w = document.createTreeWalker(document.body, 4); let n;
    while ((n = w.nextNode())) {
      const whole = n.nodeValue.replace(/\s+/g, ' ').trim(), e = n.parentElement;
      if (!words.test(whole) || !e.getClientRects().length || e.closest(keep) || names.test(whole)) continue;
      for (const t of whole.split(' · ')) {
        if (!words.test(t) || names.test(t) || /[áéíóúñ¿¡]|\b(de|el|la|los|las|en|por|una?|su|para|condado|lista|venta)\b/i.test(t)) continue;
        out.add(t.slice(0, 120));
      }
    }
    return [...out];
  });
  const screens = [
    ['list-available', 'index', '', '#/lands'], ['list-auctions', 'index', '', '#/auctions'], ['list-liens', 'index', '', '#/certificates'],
    ['texas-available', 'tx', '', '#/lands'], ['texas-auctions', 'tx', '', '#/auctions'], ['texas-redeemable-deeds', 'tx', '', '#/certificates'],
    ['louisiana-liens', 'la', '', '#/certificates'], ['colorado-auctions', 'co', '', '#/auctions'],
    ['guided-available', 'index', 'tier=beginner&', '#/lands/p3'], ['guided-auction', 'index', 'tier=beginner&', '#/auctions/p1'],
    ['guided-certificate', 'index', 'tier=beginner&', '#/certificates/p4'], ['guided-texas-auction', 'tx', 'tier=beginner&', '#/auctions/ptx1'],
    ['guided-texas-available', 'tx', 'tier=beginner&', '#/lands/ptx3'], ['guided-past-auction', 'index', 'tier=beginner&', '#/auctions/p13'],
    ['free-preview', 'index', 'tier=free&', '#/lands/p3'],
    ['map-panel', 'index', '', '#/map'], ['counties', 'index', '', '#/counties'],
    ['saved-properties', 'index', '', '#/watchlist'], ['saved-searches', 'index', '', '#/saved'], ['saved-research', 'index', '', '#/research']
  ];
  for (const [n, page, q, h] of screens) {
    const c = await context(1440);   // one per screen: a long-lived page runs the browser out of memory
    const p = await open(c, BASE.replace('index.html', page + '.html') + '?' + q + 'look=merged&lang=es' + h);
    await p.evaluate(() => document.querySelectorAll('.guided details').forEach(d => { d.open = true; }));
    await p.waitForTimeout(300);
    const left = await english(p);
    check('no-english-' + n, left.length === 0, left);
    if (n === 'texas-redeemable-deeds') check('certificates-title', /Gravámenes y certificados en\s+Texas/i.test(await p.evaluate(() => document.body.innerText)));
    if (n === 'guided-auction') {
      const g = await p.evaluate(async () => {
        const t = [...document.querySelectorAll('.guided .g-term[data-term]')].map(x => x.dataset.term + ':' + x.textContent.toLowerCase());
        const b = [...document.querySelectorAll('.guided .g-term[data-term="back"]')].find(x => x.getClientRects().length); if (b) b.click(); await new Promise(r => setTimeout(r, 100));
        const pop = document.querySelector('.g-term-pop');
        return { t, path: document.querySelector('.guided .g-eyebrow').textContent, sentence: window.tdwLang.original(b ? b.parentElement : document.body).slice(0, 60), pop: pop && !pop.hidden && pop.textContent };
      });
      check('guided-path-in-spanish', /Su camino/.test(g.path), g.path);
      check('underlined-words-in-spanish', g.t.includes('back:impuestos atrasados') && g.t.every(x => !/:(deed|back taxes|lien|title search)/.test(x)), g.t);
      check('underlined-sentence-keeps-its-english', /^Add fees, back taxes/.test(g.sentence), g.sentence);
      check('word-bubble-in-spanish', /Impuestos atrasados/.test(g.pop || '') && /dueño no pagó/.test(g.pop || ''), g.pop);
    }
    await c.close();
  }
}
check('no-page-errors', errs.length === 0, errs);
await browser.close();
console.log(failed ? failed + ' FAILED' : 'ALL PASS'); process.exit(failed ? 1 : 0);
