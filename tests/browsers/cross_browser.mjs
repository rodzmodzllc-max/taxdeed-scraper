// The main walk through the app and the public pages on an engine other than Chromium.
// ENGINE = webkit (Safari) | firefox | chromium; BASE_URL points at the throwaway serve directory.
import { webkit, firefox, chromium, devices } from 'playwright';
const ENGINE = process.env.ENGINE || 'webkit';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const ROOT = BASE.replace(/index\.html$/, '');
let failed = 0;
const check = (n, ok, d) => { if (!ok) failed++; console.log((ok ? 'PASS ' : 'FAIL ') + n + (ok ? '' : ' ' + JSON.stringify(d))); };
const browser = await { webkit, firefox, chromium }[ENGINE].launch();
const shapes = { desktop: { viewport: { width: 1280, height: 900 } } };
// Firefox has no phone emulation; a narrow window still shows the phone layout.
shapes.phone = ENGINE === 'firefox' ? { viewport: { width: 390, height: 844 } } : { ...devices[ENGINE === 'webkit' ? 'iPhone 13' : 'Pixel 7'] };
const wide = pg => pg.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const open = async (ctx, url) => {
  const pg = await ctx.newPage();
  // WebKit reports a request this test blocks, or one cut off by a reload, as a page error.
  pg.errs = []; pg.on('pageerror', e => { if (!/due to access control checks/.test(e.message)) pg.errs.push(e.message); });
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(url, { waitUntil: 'load' }); await pg.waitForTimeout(2500);
  return pg;
};
for (const [shape, opts] of Object.entries(shapes)) {
  const tag = `${ENGINE}-${shape}-`;
  const ctx = await browser.newContext(opts);
  const step = async (name, fn) => { try { await fn(); } catch (e) { check(tag + name, false, String(e.message).slice(0, 300)); } };
  await step('app', async () => {
    const pg = await open(ctx, BASE + '#/lands');
    await pg.evaluate(() => { const b = document.getElementById('watchSkip'); if (b && b.offsetParent) b.click(); });
    await pg.waitForTimeout(400);
    const n = await pg.locator('#main .prop-card').count();
    check(tag + 'list-has-cards', n > 0, n);
    check(tag + 'list-fits', await wide(pg) <= 1, await wide(pg));
    await pg.click('#filtersToggle'); await pg.waitForTimeout(400);
    check(tag + 'filters-open', await pg.isVisible('#filtersPanel'), null);
    check(tag + 'filters-fit', await wide(pg) <= 1, await wide(pg));
    const nav = shape === 'phone' ? '.nav-bottom-item' : '.nav-item';
    await pg.goto(BASE + '#/lands'); await pg.reload({ waitUntil: 'load' }); await pg.waitForTimeout(2500);
    const items = { ledger2: `${nav}:visible >> text=/^Auctions/`, map: `${nav}[data-page="map"]:visible`, saved: `${nav}[data-page="saved"]:visible` };
    for (const [page, sel] of Object.entries(items)) {
      await pg.locator(sel).first().click({ timeout: 8000 }); await pg.waitForTimeout(800);
      check(tag + page + '-fits', await wide(pg) <= 1, await wide(pg));
    }
    await pg.evaluate(() => { location.hash = '#/map'; }); await pg.waitForTimeout(1200);
    const box = await pg.locator('#mapStage').boundingBox();
    check(tag + 'map-has-size', !!box && box.width > 200 && box.height > 200, box);
    check(tag + 'no-app-errors', !pg.errs.length, pg.errs);
    await pg.close();
  });
  await step('property', async () => {
    const pg = await open(ctx, BASE + '#/lands/p15');
    const text = await pg.evaluate(() => [...document.querySelectorAll('#detailModal, #detailPanel')].filter(e => e.offsetParent || getComputedStyle(e).position === 'fixed').map(e => e.innerText).join(' '));
    check(tag + 'property-opens', /Manatee/.test(text), text.slice(0, 200));
    check(tag + 'property-fits', await wide(pg) <= 1, await wide(pg));
    check(tag + 'no-property-errors', !pg.errs.length, pg.errs);
    await pg.close();
  });
  for (const path of ['tx.html', 'al.html', 'listings/index.html', 'guides/start.html', 'guides/fl/walton.html', 'guides/tx/victoria.html', 'list-your-company.html']) await step(path, async () => {
    const pg = await open(ctx, ROOT + path);
    check(tag + path + '-ok', !pg.errs.length && await wide(pg) <= 1 && (await pg.evaluate(() => document.body.innerText.length)) > 200, { errs: pg.errs, wide: await wide(pg) });
    await pg.close();
  });
  await ctx.close();
}
await browser.close();
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
