// A deep link #/<ledger>/<id> opens its record while the state is still loading (owner, 2026-12-27:
// a research-list item from another state landed on the bare list and never opened). Each ledger
// here is held back 30 s (stub ?ledgerdelay=); the record must open within a few seconds through the
// direct read by id. FIXTURE rows only: ptx2 (TX auction), pmi_dlba1 (MI Available), pco1 (CO certificate).
import { chromium } from 'playwright';
import fs from 'fs';
const BASE = process.env.BASE_URL || 'http://localhost:8934/index.html';
const root = BASE.replace(/[^/]*$/, '');
const exe = '/opt/pw-browsers/chromium';
const b = await chromium.launch(fs.existsSync(exe) ? { executablePath: exe } : {});
let fail = 0;
const check = (name, ok, got) => { console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : ' -> ' + JSON.stringify(got))); if (!ok) fail++; };
const errors = [];
async function opened(page, hash, pid, ledger) {
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push(page + ': ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + page + '?ledgerdelay=' + ledger + ':30000#/' + hash + '/' + pid, { waitUntil: 'domcontentloaded' });
  const t0 = Date.now();
  let got = null;
  while (Date.now() - t0 < 12000) {
    got = await pg.evaluate(id => {
      const m = document.querySelector('#detailModalInner'); const p = document.getElementById('detailPanel');
      const modal = m && !document.getElementById('detailModal').hidden && m.dataset.pid === id;
      const panel = p && !p.hidden && p.classList.contains('prop-card') && location.hash.endsWith('/' + id);
      return { open: !!(modal || panel), hash: location.hash };
    }, pid).catch(() => null);
    if (got && got.open) break;
    await pg.waitForTimeout(400);
  }
  await pg.close();
  return { ...got, ms: Date.now() - t0 };
}
for (const [name, page, hash, pid, ledger] of [
  ['texasAuction', 'tx.html', 'auctions', 'ptx2', 'auctions'],
  ['michiganAvailable', 'mi.html', 'lands', 'pmi_dlba1', 'buy'],
  ['coloradoCertificate', 'co.html', 'certificates', 'pco1', 'lien'],
]) {
  const r = await opened(page, hash, pid, ledger);
  check(name + 'OpensBeforeTheLedgerLoads', !!r && r.open && r.ms < 12000, r);
}
// When the state's records then arrive, the record stays open on its own link.
{
  const pg = await b.newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('after-load: ' + e.message));
  await pg.route(/^https?:\/\/(?!localhost|127\.0\.0\.1)/, r => r.abort());
  await pg.goto(root + 'tx.html?ledgerdelay=auctions:4000#/auctions/ptx2', { waitUntil: 'domcontentloaded' });
  await pg.waitForTimeout(9000);
  const r = await pg.evaluate(() => ({ open: !document.getElementById('detailModal').hidden || document.getElementById('detailPanel').classList.contains('prop-card'), hash: location.hash, text: (document.getElementById('detailModalInner') || {}).innerText || (document.getElementById('detailPanel') || {}).innerText || '' }));
  check('staysOpenAfterTheLoad', r.open && /4013 Tilden/.test(r.text), { open: r.open, hash: r.hash });
  await pg.close();
}
check('noPageErrors', errors.length === 0, errors);
await b.close();
process.exit(fail ? 1 : 0);
