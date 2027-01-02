// Regression test for the FL Tax Deed Watchlist front end.
//
// Runs the app against a mocked Supabase client (vendor/supabase-stub.js,
// fixture data seeded via futureDate() offsets so it never goes stale) and
// asserts the DOM behaves the way it's supposed to. Exits 1 on any mismatch
// so this can gate CI. Point PORT/BASE_URL at wherever the built serve dir
// is being hosted (see .github/workflows/playwright-test.yml).
//
// A few fields are inherently date-relative (calendar-formatted "Auction
// Mon D, YYYY" labels, the CSV export filename) - those are checked with a
// pattern instead of a frozen string so the test doesn't rot day to day.

import { chromium } from 'playwright';
import fs from 'node:fs';

const BASE_URL = process.env.BASE_URL || 'http://localhost:8934/index.html';
// Source-status chips (source review, Detroit subset, acquisition gate, source
// program) render on the PROPERTY PAGE, not the card face (2026-10-11). This
// opens each listed card's property page in turn and reads them there.
async function cardDetailChips(pg) {
  const cards = pg.locator('#main .prop-card[data-pid]');
  const n = await cards.count();
  const out = [];
  for (let i = 0; i < n; i++) {
    const pid = await cards.nth(i).getAttribute('data-pid');
    // Groups can start collapsed: open the card's own county group first.
    await cards.nth(i).evaluate(el => { const g = el.closest('details'); if (g && !g.open) g.open = true; });
    await cards.nth(i).locator('.detail-btn').click();
    await pg.waitForTimeout(250);
    const r = await pg.evaluate(() => {
      const m = document.getElementById('detailModal');
      const s = (m && !m.hidden) ? document.getElementById('detailModalInner') : document.getElementById('detailPanel');
      const t = sel => [...s.querySelectorAll(sel)].map(e => e.textContent.replace(/\s+/g, ' ').trim());
      return { review: t('.source-review-chip'), subset: [...s.querySelectorAll('.source-subset-chip')].map(e => e.dataset.subset),
        subsetText: t('.source-subset-chip'), gate: t('.acq-gate-chip'), gateCls: [...s.querySelectorAll('.acq-gate-chip')].map(e => e.dataset.acqGate), program: t('.source-program') };
    });
    out.push({ pid, ...r });
    // A modal covers the list; the desktop side panel does not need closing.
    const close = pg.locator('#detailModal:not([hidden]) #detailModalInner [data-action="closedetail"]');
    if (await close.count()) { await close.first().click(); await pg.waitForTimeout(150); }
  }
  return out;
}
// This sandbox ships Chromium at a fixed path outside Playwright's normal
// cache; CI installs its own via `npx playwright install chromium` and
// should just use Playwright's default resolution.
const SANDBOX_CHROMIUM = '/opt/pw-browsers/chromium';
const launchOpts = fs.existsSync(SANDBOX_CHROMIUM) ? { executablePath: SANDBOX_CHROMIUM } : {};

// Console/page errors that are known pre-existing noise from this fixture
// setup (not real app bugs) - anything NOT matching one of these fails the
// build instead of being silently ignored.
const ALLOWED_ERROR_SUBSTRINGS = [
  'net::ERR_TUNNEL_CONNECTION_FAILED', // sandboxed egress proxy artifact
  'A bad HTTP response code (404) was received', // no icons/ in the fixture serve dir
  'the server responded with a status of 404', // same
  '<path> attribute d: Expected number', // fl-counties.svg path-parsing quirk
  'net::ERR_CERT_AUTHORITY_INVALID', // sandboxed egress proxy's own CA on the esm.sh/fonts fetches - not the app
];

const errors = [];
const browser = await chromium.launch(launchOpts);
// Phase 67: fixture rows p5 and p12 carry coordinates, so a full property
// page for either renders the GIS card's OpenStreetMap <iframe>
// (osmEmbedUrl() in app.js). On a runner with real network access that is a
// live request to a third party for a fixture row, which this suite has
// never made: every page it opens serves a blank document for that host
// instead. (This is hygiene, not the fix for the CI timeout this branch
// hit - see the cold-load note by the #/certificates check further down.)
const THIRD_PARTY_EMBED = /:\/\/(www\.)?openstreetmap\.org\//;
// Remediation (2026-10-10): an open property is shown in ONE surface per
// width - the full-page modal on phones (and off the List), the side panel
// on the List at desktop widths. Tests that address the property page by its
// modal selector (#detailModalInner ...) therefore match whichever surface is
// visible: the selector is widened to both containers, each restricted with
// :visible so the hidden one never matches. Selectors without the modal
// container are passed through untouched.
const DETAIL_MODAL_SEL = '#detailModalInner';
function detailSurfaceSelector(sel) {
  if (typeof sel !== 'string' || !sel.includes(DETAIL_MODAL_SEL)) return sel;
  return sel.split(',').map(part => part.trim()).flatMap(part => part.includes(DETAIL_MODAL_SEL)
    ? [`${part}:visible`, `${part.split(DETAIL_MODAL_SEL).join('#detailPanel')}:visible`]
    : [part]).join(', ');
}
// The open property surface for in-page readers (the same rule as the
// selector above): the modal when it is visible, else the List's side panel
// once it shows a property (its empty placeholder is not a property).
const OPEN_DETAIL_SEL = '#detailModal:not([hidden]) #detailModalInner, #detailPanel.prop-card:not(:has(.detail-panel-empty))';
async function waitDetailOpen(pg, ms = 4000) {
  await pg.waitForSelector(OPEN_DETAIL_SEL, { state: 'attached', timeout: ms }).catch(() => {});
}
// Remediation (2026-10-10): the Map no longer prints a separate "Ledger · County"
// line; its toolbar controls are the display. This reads them back in the same
// "Ledger: X · County: Y" form the old line used, so each check compares the
// same meaning.
async function mapSelectionText(pg) {
  return pg.evaluate(() => {
    const pill = document.querySelector('#mapLedgerPills button.on');
    const sel = document.getElementById('mapCountySelect');
    const opt = sel && sel.selectedOptions[0];
    const ledger = pill ? pill.textContent.trim() : 'All lists';
    const county = !opt || opt.value === 'ALL' ? 'All counties' : opt.textContent.replace(/\s*\(\d+\)\s*$/, '').trim();
    return `Ledger: ${ledger} · County: ${county}`;
  });
}
async function newPage(opts) {
  const raw = await browser.newPage(opts);
  // Free tier (2026-10-25): the property page groups its research sections in
  // one "Research" disclosure that starts closed. Checks written against those
  // sections read them as a reader would after opening it, so the harness
  // opens it as it appears - unless a check sets window.__suiteKeepResearchClosed
  // to read the default state (the "Research group" block below).
  // Full record cleanup (2026-10-27): the checks written against the record's
  // sections read the complete record ("Show every field"); the cleaned
  // default is checked with ?fields=clean in the "Property page tiers" block.
  await raw.addInitScript(() => { window.__tdwFullFieldsDefault = true; });
  // Few filters (2026-12-08): this file tests each filter one by one, so it opens
  // the full panel. The short panel is covered by tests/audit/few-filters-and-help.mjs.
  await raw.addInitScript(() => { try { localStorage.setItem('tdw_all_filters', '1'); } catch { /* storage off */ } });
  await raw.addInitScript(() => {
    const openAll = () => { if (window.__suiteKeepResearchClosed) return; document.querySelectorAll('details.detail-more:not([open])').forEach(d => { d.open = true; }); };
    new MutationObserver(openAll).observe(document, { childList: true, subtree: true });
  });
  await raw.route(THIRD_PARTY_EMBED, route => route.fulfill({
    status: 200, contentType: 'text/html', body: '<!doctype html><title>embed stubbed by the suite</title>' }));
  // Cloudflare Web Analytics beacon (2026-12-02): the sandbox cannot reach it, so serve an empty script.
  await raw.route(/static\.cloudflareinsights\.com/, route => route.fulfill({ status: 200, contentType: 'application/javascript', body: '' }));
  // Sign-in page moving cards (back 2026-12-27): no public example file in the fixture, so the strip stays off.
  await raw.route(/\/storage\/v1\/object\/public\/public-listings\//, route => route.fulfill({ status: 404, body: '' }));
  const pg = new Proxy(raw, {
    get(target, prop) {
      const v = Reflect.get(target, prop, target);
      if (typeof v !== 'function') return v;
      // On a phone the property page's secondary sections sit in a disclosure
      // that starts closed (identity.css / app.js). A reader opens it to reach
      // them, so the harness does the same before waiting for or clicking one.
      const opensFirst = prop === 'waitForSelector' || prop === 'click';
      return (...args) => {
        if (typeof args[0] === 'string') args[0] = detailSurfaceSelector(args[0]);
        if (opensFirst && typeof args[0] === 'string' && /#detail(ModalInner|Panel)/.test(args[0])) {
          return raw.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }))
            .catch(() => {}).then(() => v.apply(target, args));
        }
        return v.apply(target, args);
      };
    }
  });
  return pg;
}
// Ledger choice on the List: the desktop rail (.nav-ledger) when it is shown,
// otherwise the inner ledger strip (.ledger-tab), which is what phones and
// tablets use. The strip is hidden from 1024px, where the rail repeats it.
async function clickLedger(pg, key) {
  const rail = pg.locator(`.nav-ledger[data-nav-ledger="${key}"]`);
  if (await rail.first().isVisible().catch(() => false)) return rail.first().click();
  // Below 1024px the phone bar is the ledger switch and #ledgerTabs is hidden
  // (html.has-bottombar, 2026-11-09). A tap on the bar's entry for the ledger
  // already open keeps the reader's place, exactly as the tab did.
  const bar = pg.locator(`#navBottom .nav-bottom-ledger[data-nav-ledger="${key}"]`);
  if (await bar.first().isVisible().catch(() => false)) return bar.first().click();
  return pg.click(`.ledger-tab[data-ledger="${key}"]`);
}
// Header revision (2026-10-25): Export and Table live inside Filters; the
// panel is opened for the click (and closed again if this helper opened it).
async function clickInFilters(pg, sel) {
  if (await pg.locator(sel).isVisible().catch(() => false)) return pg.click(sel);
  await pg.click('#filtersToggle'); await pg.waitForTimeout(250);
  await pg.click(sel);
  if (await pg.locator('#filtersPanel').evaluate(el => el.classList.contains('open')).catch(() => false)) { await pg.click('#filtersToggle').catch(() => {}); await pg.waitForTimeout(150); }
}
// Account redesign (2026-12-09): the avatar menu keeps only "you", "learn" and
// settings; Saved is in the header (desktop) or the bottom bar (phone), and
// the county pages are reached from Help & contact > Data sources.
async function gotoVia(pg, go) {
  const kept = ['searches', 'research', 'watchlist', 'watch'].includes(go);
  if (kept || go === 'saved') {
    // One Saved place (2026-12-14): Saved opens its Properties tab; the
    // Searches and Research lists tabs sit beside it.
    await pg.evaluate(() => { const b = [...document.querySelectorAll('[data-page="saved"]')].find(e => e.offsetParent); b.click(); });
    // Saved opens on the tab that holds your items (owner live review 2026-12-30):
    // Properties when there are saved properties, else Research lists, else Searches.
    await pg.waitForSelector('#pageWatchlist:not([hidden]), #pageResearch:not([hidden]), #pageSaved:not([hidden])'); await pg.waitForTimeout(150);
    if (go === 'watchlist') { if (await pg.isHidden('#pageWatchlist')) { await pg.click('#savedTabs [data-saved-tab="watchlist"]'); await pg.waitForSelector('#pageWatchlist:not([hidden])'); } }
    if (go === 'research') await pg.click('#savedTabs [data-saved-tab="research"]');
    else if (go !== 'watchlist') {
      await pg.click('#savedTabs [data-saved-tab="saved"]');
      await pg.waitForSelector('#pageSaved:not([hidden])'); await pg.waitForTimeout(150);
      if (go !== 'saved') await pg.click(`#pageSaved [data-goto="${go}"]`);
    }
  } else {
    await pg.click('#accountBtn'); await pg.click('#qmHelp');
    await pg.waitForSelector('#pageHelp:not([hidden])'); await pg.waitForTimeout(150);
    await pg.click(`#helpSources [data-goto="${go}"]`);
  }
  await pg.waitForTimeout(500);
}
// Phone: the header search sits behind a search button (2026-10-25).
async function openSearch(pg) {
  if (await pg.locator('#globalSearchInput').isVisible().catch(() => false)) return;
  const b = pg.locator('#hdrSearchBtn');
  if (await b.isVisible().catch(() => false)) { await b.click(); await pg.waitForTimeout(100); }
}
// A card's "Record details" disclosure (2026-10-25). A first click can be
// spent closing an open Filters sheet on a phone, so the state is checked.
async function openCardDetails(card) {
  for (let i = 0; i < 3; i++) {
    if (await card.locator('.card-details').evaluate(d => d.open).catch(() => false)) return;
    await card.locator('.card-details > summary').click();
    await card.page().waitForTimeout(150);
  }
}
// The List itself: the header entry of the ledger in force (desktop) or the
// phone bar's entry for that ledger (2026-10-29: the phone bar carries the
// three ledgers; its Properties entry is gone). The rail's "Search" entry is gone.
async function openListPage(pg) {
  const k = await pg.evaluate(() => document.documentElement.dataset.ledger || 'auction');
  const h = pg.locator(`.hdr-nav .nav-item[data-nav-ledger="${k}"]`);
  if (await h.isVisible().catch(() => false)) return h.click();
  return pg.click(`.nav-bottom-item[data-nav-ledger="${k}"]`);
}
const page = await newPage({ viewport: { width: 390, height: 844 } });
page.on('pageerror', e => errors.push('pageerror: ' + e.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push('console.error: ' + msg.text()); });
// The "hide" action now confirms before it does anything (a real user would
// click OK) - Playwright auto-dismisses unhandled dialogs, which silently
// no-ops every hide in this test and cascades into wrong counts everywhere
// downstream. Auto-accept so hide behaves the way a real click would.
page.on('dialog', dialog => dialog.accept());

await page.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);

const results = {};

results.appVisible = await page.locator('#app').isVisible();

// --- filter-dropdown <details> elements are collapsed by default on load ---
results.typeDropdownOpenOnLoad = await page.locator('#typeChips').first().evaluate(el => el.closest('details').open);
results.countyDropdownOpenOnLoad = await page.locator('#countyChips').first().evaluate(el => el.closest('details').open);

// --- county groups are also collapsed by default on load (native <details>,
// state.expandedCounties starts empty) ---
results.countyGroupOpenOnLoad = await page.locator('.county-group').first().evaluate(el => el.open);
// Auctions are grouped by county+date (see groupKeyOf in app.js), not just
// county - Duval/Escambia/Marion each have two live fixture properties on
// two different sale dates, so each contributes two groups here: Alachua(1)
// + Brevard(1) + Charlotte(1) + Duval(2) + Escambia(2) + Marion(2) = 9.
results.countyGroupCount = await page.locator('.county-group').count();

// --- ledger tabs: default view is Auctions only (p1/p5-p12 live, p2 auction
// gone/expired so excluded); Lands Available (p3) and Certificates (p4) are
// separate tabs now, not stacked below on the same page. ---
results.ledgerTabCounts = await page.locator('#ledgerTabs .ledger-tab').allTextContents();
results.auctionTabOnByDefault = await page.locator('.ledger-tab[data-ledger="auction"]').evaluate(el => el.classList.contains('on'));
results.cardCount = await page.locator('.prop-card').count();

// --- county chips (in Advanced Filters) still carry a "(n)" count and sort busiest-first ---
results.countyChipLabels = await page.locator('#countyChips .chipx').allTextContents();

// --- filters toggle ---
await page.click('#filtersToggle');
await page.waitForTimeout(100);
results.filtersOpenAfterClick = await page.locator('#filtersPanel').evaluate(el => el.classList.contains('open'));

// --- county group header content: name, "Auction {date}" meta line (or the
// county_calendar-driven date for Brevard specifically), and "N/M active" count.
// Brevard and Alachua each have exactly one live auction property in this
// fixture, so data-county still resolves to a single element for them. ---
results.brevardGroupMeta = await page.locator('.county-group[data-county="Brevard"] .county-meta').textContent();
// Header revision (2026-10-25): the per-county "N/M active" count is gone - only current listings show.
results.brevardGroupCount = await page.locator('.county-group[data-county="Brevard"] .county-count').count();
results.alachuaGroupMeta = await page.locator('.county-group[data-county="Alachua"] .county-meta').textContent();

// --- expand all: makes every county group's cards actually visible/clickable
// (native <details> keeps cards in the DOM either way, but click actions
// require visibility, so this has to happen before any card-level click) ---
// Header revision (2026-10-25): "Expand / Collapse all" is gone - every county opens by default.
results.expandAllLabelBeforeClick = await page.locator('#expandAllBtn').isVisible();
results.expandAllLabelAfterClick = await page.locator('#expandAllBtn').isVisible();
results.allCountyGroupsOpenAfterExpandAll = await page.locator('.county-group').evaluateAll(els => els.every(el => el.open));
results.brevardCardVisibleAfterExpandAll = await page.locator('.county-group[data-county="Brevard"] .prop-card').first().isVisible();

// --- Phase 72: the Florida card CTA reads url_auction_kind off the row
// (migration 013) and says what the link opens. p1 = RealAuction sale-date
// preview (kind "sale"), p7 = a Collier per-notice page (kind "property"),
// p8 = a county information page (kind "info"), p9 = a URL with no kind
// (written before the column existed) - neutral "View listing", never a
// guessed kind. ---
const flCtaOf = async pid => {
  const a = page.locator(`.prop-card[data-pid="${pid}"] .cta-btn`).first();
  return { text: ((await a.textContent()) || '').replace(/\s+/g, ' ').trim(), kind: await a.getAttribute('data-auction-link') };
};
results.flCardCtaSale = await flCtaOf('p1');
results.flCardCtaSaleText = results.flCardCtaSale.text;
results.flCardCtaSale = { kind: results.flCardCtaSale.kind };
results.flCardCtaProperty = await flCtaOf('p7');
results.flCardCtaInfo = await flCtaOf('p8');
results.flCardCtaNoKind = await flCtaOf('p9');

// --- county-info banner: short-tag shape (Brevard: "Online" + note) and the
// long-freeform-fmt shape with no note (Charlotte - must not dump the whole
// sentence into the small pill; falls back to a generic "Note" pill instead) ---
results.brevardBannerPill = (await page.locator('.county-group[data-county="Brevard"] .fmt-pill').textContent() || '').trim();
results.brevardBannerText = (await page.locator('.county-group[data-county="Brevard"] .county-info span:not(.fmt-pill)').textContent() || '').trim();
results.charlotteBannerPill = (await page.locator('.county-group[data-county="Charlotte"] .fmt-pill').textContent() || '').trim();
results.charlotteBannerText = (await page.locator('.county-group[data-county="Charlotte"] .county-info span:not(.fmt-pill)').textContent() || '').trim();
// Baker has no COUNTY_INFO entry at all - no banner should render for it.
results.bakerBannerCount = await page.locator('.county-group[data-county="Baker"] .county-info').count();

// --- collapse a single group by clicking its summary, then re-expand ---
const brevardSummary = page.locator('.county-group[data-county="Brevard"] summary.county-head');
await brevardSummary.click();
await page.waitForTimeout(100);
results.brevardOpenAfterManualCollapse = await page.locator('.county-group[data-county="Brevard"]').evaluate(el => el.open);
await brevardSummary.click();
await page.waitForTimeout(100);
results.brevardOpenAfterManualReopen = await page.locator('.county-group[data-county="Brevard"]').evaluate(el => el.open);

// --- bid min filter ---
// #bidMin is a range slider (Phase 2) - Playwright's page.fill() does not
// support input[type=range] ("Malformed value"), so the value has to be set
// directly and an 'input' event dispatched by hand to trigger the same
// listener bindBidRangeSliders() wires up in app.js. '0' (the slider's min)
// is the range-slider equivalent of the old empty-string "no filter" state.
const beforeBidFilter = await page.locator('.prop-card').count();
await page.locator('#bidMin').evaluate(el => {
  el.value = '11';   // 2026-12-08: a handle's value is its place in bidStops(); place 11 is $10,000
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(150);
results.bidMinCardCountAfter = await page.locator('.prop-card').count();
results.bidMinBeforeCount = beforeBidFilter;
await page.locator('#bidMin').evaluate(el => {
  el.value = '0';
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(100);

// --- Phase 65: typed min/max price, synced with the sliders ---
// The old read-only $ labels under the sliders are real number fields now.
// Dragging a slider fills the field; typing moves the slider and filters as
// you type (debounced) with no Search button; Enter commits at once.
await page.locator('#bidMin').evaluate(el => {
  el.value = '11';   // 2026-12-08: a handle's value is its place in bidStops(); place 11 is $10,000
  el.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.waitForTimeout(100);
results.priceMinInputFollowsSlider = await page.locator('#bidMinInput').inputValue();
results.priceMaxInputBlankWhenUncapped = await page.locator('#bidMaxInput').inputValue();
// Typing a max of $9,000 with the min still at $10,000 is a crossing: the
// control the user did NOT touch (min) snaps down to match, same rule the
// sliders have had since Phase 63, so the filter can never be min > max.
// Since 2026-12-08 that happens when the amount is finished (Enter or leaving
// the field), not between two keys.
await page.fill('#bidMaxInput', '9000');
await page.locator('#bidMaxInput').press('Enter');
await page.waitForTimeout(400); // > the 250ms field debounce
results.priceMinSnappedToTypedMax = await page.locator('#bidMinInput').inputValue();
// The handle stands on a list of amounts, so a typed $9,000 goes to the
// nearest notch - the FILTER keeps the exact typed value (the card count
// below proves that); the handle just sits within one step of it.
results.priceSliderMaxWithinStepOfTypedMax = await page.locator('#bidMax').evaluate(el => el.value === '11' && el.getAttribute('aria-valuetext') === '$9,000');
// Fixture bids: 2000, 3000, 4500, 5000, 5000, 6000, 7000, 8000, 9000 ... -
// a $9,000 cap on both ends leaves exactly the one $9,000 row.
results.priceCardCountAtTypedNineThousandBoth = await page.locator('.prop-card').count();
// Enter commits immediately (no debounce wait) and leaves the field.
await page.fill('#bidMinInput', '0');
await page.locator('#bidMinInput').press('Enter');
await page.waitForTimeout(50);
results.priceCardCountAfterEnterMinZero = await page.locator('.prop-card').count();
results.priceMinInputBlurredAfterEnter = await page.evaluate(() => document.activeElement && document.activeElement.id !== 'bidMinInput');
// Clearing the max field means "no cap" again - every fixture row is back.
await page.fill('#bidMaxInput', '');
await page.waitForTimeout(400);
results.priceCardCountAfterClearingMax = await page.locator('.prop-card').count();
results.priceSliderMaxBackToTrackEnd = await page.locator('#bidMax').inputValue();
results.priceSearchButtonAbsent = (await page.locator('#filtersPanel button:has-text("Search")').count()) === 0;

// --- sort by ---
await page.selectOption('#sortBy', 'bidDesc');
await page.waitForTimeout(150);
const firstMeta = await page.locator('.prop-card .card-stat-val.bid').first().textContent();
results.sortByBidDescFirst = firstMeta.trim();
// Phase 71: every deed/LAFT card headline bid is a whole dollar - no "."
// anywhere in the figure (certificate cards keep cents via bidDisplay()
// and are excluded by the :not(.cert-card) filter).
results.deedCardBidsWithCents = await page.evaluate(() =>
  [...document.querySelectorAll('.prop-card:not(.cert-card) .card-stat-val.bid')]
    .map(el => el.textContent.trim()).filter(t => t.startsWith('$') && t.includes('.')).length);
results.deedCardBidsChecked = await page.locator('.prop-card:not(.cert-card) .card-stat-val.bid').count();
// New yield-desk sort options exist and don't error out when applied (only
// one certificate fixture row exists, so there's nothing to prove about
// ordering here - see tests/vendor/supabase-stub.js - just that selecting
// either doesn't throw and the list still renders).
results.sortByHasInterestOption = (await page.locator('#sortBy option[value="interestDesc"]').count()) === 1;
results.sortByHasExpSoonOption = (await page.locator('#sortBy option[value="expSoonAsc"]').count()) === 1;
await page.selectOption('#sortBy', 'interestDesc');
await page.waitForTimeout(100);
results.cardCountAfterInterestSort = await page.locator('.prop-card').count();
await page.selectOption('#sortBy', 'county');

// --- status chips ---
// Header revision (2026-10-25): the status chip row is gone; a customer sees
// current listings only and the listing-view select is for administrators.
results.goneChipOn = await page.locator('.summary-strip').isVisible();
results.cardsUnderGoneView = await page.evaluate(() => document.getElementById('statusViewRow').hidden ? 0 : -1);

// --- favorite click (mocked insert) - needs its county group expanded, done above ---
// Favourite lives in the card's "Record details" disclosure (2026-10-25).
// One Saved place (2026-12-14): Save is the one card verb - no heart on a card
// for a property that is not already a favorite.
results.heartOnCards = await page.locator('#main .prop-card .heart-btn:not(.on)').count();

// --- theme toggle ---
// Theme, password, install and sign out moved out of the header into the
// account badge's menu, so it has to be opened before the toggle is
// clickable. The assertions below are unchanged.
const themeBefore = await page.locator('#themeLabel').textContent();
await page.click('#accountBtn');
await page.waitForTimeout(150);
await page.click('#themeBtn');
await page.waitForTimeout(150);
const themeAfter = await page.locator('#themeLabel').textContent();
const dataTheme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
results.themeBefore = themeBefore;
results.themeAfter = themeAfter;
results.dataThemeAttr = dataTheme;

// --- group mini buttons (types none/all) ---
// Property Type chips now live inside a collapsed <details> dropdown; open it first.
await page.click('#typeDropdown > summary');
await page.waitForTimeout(100);
results.typeDropdownOpenForMiniBtnTest = await page.locator('#typeChips').first().evaluate(el => el.closest('details').open);
await page.click('.mini-btn[data-group="types"][data-mode="none"]');
await page.waitForTimeout(150);
results.cardsAfterTypesNone = await page.locator('.prop-card').count();
await page.click('.mini-btn[data-group="types"][data-mode="all"]');
await page.waitForTimeout(150);
results.cardsAfterTypesAll = await page.locator('.prop-card').count();

// --- county map ---
// County chips still live inside a collapsed <details> dropdown; open it
// first (this part of the panel is unrelated to the map and still applies).
await page.click('#countyDropdown > summary');
await page.waitForTimeout(100);
results.countyDropdownOpenForMapTest = await page.locator('#countyChips').first().evaluate(el => el.closest('details').open);

// Phase 19 (reconciliation with origin/main's app-shell rebuild): the map
// is no longer a toggle nested inside this same County filter dropdown -
// origin/main's rebuild promoted it to its own full-page destination,
// reached via the bottom nav. #mapBtn no longer exists.
//
// Phase 53 (one map, not two): folded the dedicated Map page and explore.js's
// richer "Where these are" bubble map into one - nav Map became a virtual
// route into the Auctions page with that map view active.
//
// Phase 54 (Map is its own page again): Marc's explicit feedback rejected
// Phase 53's approach - switching to Map didn't feel like going anywhere
// (same masthead/ledger-tabs/toolbar, just the panel swapped), and Auctions
// needed to go back to being just the list. So Map is a real top-level page
// (#pageMap) again, but unlike the old pre-Phase-53 page it's explore.js's
// actual bubble map (real per-county counts, one-tap zoom+filter, a floating
// preview card, real geocoded pins once zoomed in) - just with its OWN
// toolbar (search, county select, ledger pills, a Watchlist-only pill) that
// is deliberately independent of the Auctions page's own filters (see
// mapFilter/computeMapRows() in app.js). TEST_OBSOLETE, not a regression,
// same as the Phase 19/53 rewrites above: verify the actual current
// behavior rather than asserting old selectors that no longer exist.
results.auctionsPageVisibleBeforeMapNav = await page.locator('#pageList').isVisible();
await page.click('.nav-bottom-item[data-page="map"]');
await page.waitForTimeout(400); // ensureMap() fetches + parses the basemap SVG
results.auctionsPageVisibleOnMapNav = await page.locator('#pageList').isVisible();
results.mapPageVisibleOnMapNav = await page.locator('#pageMap').isVisible();
results.navMapBtnOnAfterMapNav = await page.locator('.nav-bottom-item[data-page="map"]').evaluate(el => el.classList.contains('on'));
// Phase 67: the workspace layout dropped the Map page's subtitle ("...across
// Florida"), which was its only state cue. The toolbar title now carries the
// state, filled by applyLedgerChrome() from PAGE_STATE (never from a row's
// county). Whitespace-normalised: the h1 is "Map" + a span " · Florida".
// Unified navigation (2026-09-30): the title is "Map" over a context line
// (state from PAGE_STATE, ledger pill, county select) - renderMapContext().
results.mapPageTitle = ((await page.locator('#pageMap .map-page-title').textContent()) || '').trim();
// Remediation (2026-10-10): the "Ledger: · County:" line duplicated the
// toolbar's ledger pills and county select, so it is gone; the controls are
// the one authoritative display of the Map's selection.
results.mapContextRemoved = (await page.locator('#mapContext').count()) === 0;
results.mapHashOnMapNav = await page.evaluate(() => location.hash);
results.mapPathCount = await page.locator('#exploreMapCanvas path[data-county]').count();
// Portfolio-wide (every ledger, not just whatever ledger tab Auctions
// happens to be on) - see computeMapRows()'s comment in app.js for why the
// Map page deliberately does not inherit the Auctions page's own filters.
results.mapClusterBubbleCount = await page.locator('#exploreMapCanvas .cluster-bubble').count();

// One tap on a county's bubble zooms in AND filters in the same gesture -
// through the Map page's OWN county select (#mapCountySelect), a wholly
// separate control from the Auctions page's #countyChips/state.counties now
// that Map is its own page (see applyCounty() in explore.js).
const alachuaBubble = page.locator('#exploreMapCanvas .cluster-bubble[data-county="Alachua"]');
await alachuaBubble.click({ force: true });
await page.waitForTimeout(500); // the zoom viewBox tween runs ~320ms
results.mapCountySelectValueAfterBubbleTap = await page.locator('#mapCountySelect').inputValue();
results.mapCanvasZoomedAfterTap = await page.locator('#exploreMapCanvas').evaluate(el => el.classList.contains('zoomed'));
results.exploreMapResetVisibleAfterTap = await page.locator('#exploreMapReset').isVisible();

// --- Phase 65: selected property <-> strip card <-> pin linkage ---
// Zoomed into Alachua, the strip lists that county's rows. Clicking a strip
// card selects the property everywhere at once: the card gets .sel, the
// preview opens on that property, and (when the row is geocoded) its pin
// gets .sel too. Hovering a strip card mirrors .hover onto its pin.
const stripCards = page.locator('#exploreStrip .strip-card');
results.stripCardCountForAlachua = await stripCards.count();
await stripCards.first().click();
await page.waitForTimeout(150);
results.stripCardSelCountAfterClick = await page.locator('#exploreStrip .strip-card.sel').count();
results.previewVisibleAfterStripClick = await page.locator('#explorePreview').isVisible();
results.previewTitleMatchesStripCard = await page.evaluate(() => {
  const card = document.querySelector('#exploreStrip .strip-card.sel');
  const title = document.querySelector('#explorePreview .preview-title');
  return !!card && !!title && card.querySelector('.strip-title').textContent.trim() === title.textContent.trim();
});
results.pinSelMatchesStripSel = await page.evaluate(() => {
  const card = document.querySelector('#exploreStrip .strip-card.sel');
  if (!card) return false;
  const pins = document.querySelectorAll(`#exploreMapCanvas .map-pin[data-pid="${card.dataset.pid}"]`);
  // No pin for an un-geocoded row is fine; a pin that exists must be .sel.
  return pins.length === 0 || Array.from(pins).every(g => g.classList.contains('sel'));
});
await stripCards.nth(1).hover();
await page.waitForTimeout(50);
results.stripHoverLinksToPinWhenPresent = await page.evaluate(() => {
  const hovered = document.querySelector('#exploreStrip .strip-card.hover');
  if (!hovered) return false;
  const pins = document.querySelectorAll(`#exploreMapCanvas .map-pin[data-pid="${hovered.dataset.pid}"]`);
  return pins.length === 0 || Array.from(pins).every(g => g.classList.contains('hover'));
});
// Clicking the selected card again deselects (toggle), closing the preview.
await page.locator('#exploreStrip .strip-card.sel').click();
await page.waitForTimeout(150);
results.previewHiddenAfterSecondStripClick = await page.locator('#explorePreview').isHidden();
// AVAILABLE commercialization: the Available row (p3, Bay) is not geocoded,
// so it has a strip card and NO pin (mapping unavailable is stated, never a
// guessed point); its preview leads with availability, purchase path and the
// amount kind - every one a stored field or its stated absence.
await page.selectOption('#mapCountySelect', 'Bay');
await page.waitForTimeout(400);
results.bayStripCardCount = await page.locator('#exploreStrip .strip-card').count();
results.bayPinCount = await page.locator('#exploreMapCanvas .pin').count();
await page.locator('#exploreStrip .strip-card').first().click();
await page.waitForTimeout(250);
results.bayPreviewText = ((await page.locator('#explorePreview').textContent()) || '').replace(/\s+/g, ' ');
// Map peek card (2026-10-29): the card's Status fact is the row's own phase
// (app.js kickerParts - "Lands Available list · over the counter"); the
// "Availability" / "Amount kind" rows of the old panel are on the property
// page. The amount kind is the amount's own label (the list's "Opening bid").
results.bayPreviewHasAvailability = results.bayPreviewText.includes('Status') && results.bayPreviewText.includes('over the counter');
// Acquisition sprint: the preview names the acquisition path, and an unverified one says so - never "no link".
// Acquisition-path sprint: an unverified Available row never reaches the map (acquisition gate), so the preview names a verified path.
results.bayPreviewHasPurchasePath = results.bayPreviewText.includes('How to acquire') && !results.bayPreviewText.includes('Not yet verified') && !results.bayPreviewText.includes('No online purchase link');
results.bayPreviewHasAmountKind = ((await page.locator('#explorePreview .mp-fact.bid dt').textContent()) || '').trim().startsWith('Opening bid');
delete results.bayPreviewText;
await page.locator('#exploreStrip .strip-card').first().click();
await page.waitForTimeout(150);
results.stripCardSelCountAfterToggleOff = await page.locator('#exploreStrip .strip-card.sel').count();

// "Clear county filter" undoes both halves of that one gesture at once -
// the select back to "ALL", the map back out to statewide.
await page.click('#exploreMapReset');
await page.waitForTimeout(500);
results.mapCountySelectValueAfterMapReset = await page.locator('#mapCountySelect').inputValue();
results.mapCanvasZoomedAfterReset = await page.locator('#exploreMapCanvas').evaluate(el => el.classList.contains('zoomed'));

// The Map page's own toolbar - search, ledger pills, watchlist-only - all
// independent of the Auctions page's filters/ledger tabs.
// Remediation (2026-10-10): the Map has no search box of its own; the header
// search is the one search, and on the Map it filters the map (Enter).
await openSearch(page); await page.fill('#globalSearchInput', 'nonexistentxyz123');
await page.press('#globalSearchInput', 'Enter');
await page.waitForTimeout(150);
results.mapBubbleCountAfterDeadSearch = await page.locator('#exploreMapCanvas .cluster-bubble').count();
await openSearch(page); await page.fill('#globalSearchInput', '');
await page.press('#globalSearchInput', 'Enter');
await page.waitForTimeout(150);
await page.click('#mapLedgerPills [data-ledger="laft"]');
await page.waitForTimeout(150);
results.mapLaftPillOnAfterClick = await page.locator('#mapLedgerPills [data-ledger="laft"]').evaluate(el => el.classList.contains('on'));
results.mapAllPillOffAfterLedgerClick = await page.locator('#mapLedgerPills [data-ledger="all"]').evaluate(el => el.classList.contains('on'));
// Bay is the fixture's Lands Available county - switching the Map page's
// own ledger pill to "laft" should leave exactly that county on the map,
// same "structural" reasoning as the bubble-count comment above.
results.mapClusterBubbleCountLaftOnly = await page.locator('#exploreMapCanvas .cluster-bubble').count();
await page.click('#mapLedgerPills [data-ledger="all"]');
await page.waitForTimeout(150);

// --- Phase 55/56/57/60: three-way satellite/terrain basemap toggle ---
// tests/config.js deliberately carries neither googleMapsApiKey nor
// maptilerKey (see its own comment), so this exercises the "not configured
// yet" path for BOTH providers independently - the one every real deploy
// hits until a given provider's key is present. Neither provider's loader
// may be installed in this state: clicking either button with no key
// is just a DOM swap and a message, zero network/CSP surface, and clicking
// one must never touch the other provider's state.
results.mapStyleOutlineOnByDefault = await page.locator('#mapStyleOutline').evaluate(el => el.classList.contains('on'));
// Phase 61: each provider now has its own canvas (see satellite-map.js's
// header for the shared-canvas bug this replaced), so both must be hidden.
results.satelliteCanvasHiddenByDefault =
  await page.locator('#satelliteMapCanvasGoogle').isHidden() &&
  await page.locator('#satelliteMapCanvasMaptiler').isHidden();

// Customer basemaps (owner 2026-11-03): the default fixture user is not an
// admin, so the Google button is hidden and a forced click does nothing; the
// Google checks below run on an admin page (?profile=admin).
results.googleBasemapHiddenForCustomer = await page.locator('#mapStyleGoogle').isHidden();
results.viewerMarkedCustomer = await page.evaluate(() => document.documentElement.dataset.viewer);
await page.locator('#mapStyleGoogle').evaluate(el => el.click());
await page.waitForTimeout(150);
results.googleRefusedForCustomer = await page.locator('#satelliteMapCanvasGoogle').isHidden() &&
  await page.locator('#mapStyleOutline').evaluate(el => el.classList.contains('on'));

// Same three checks again for the MapTiler button - independent provider,
// independent state, same "not configured yet" path.
await page.click('#mapStyleMaptiler');
await page.waitForTimeout(150);
results.mapStyleMaptilerOnAfterClick = await page.locator('#mapStyleMaptiler').evaluate(el => el.classList.contains('on'));
results.outlineCanvasHiddenAfterMaptilerClick = await page.locator('#exploreMapCanvas').isHidden();
results.satelliteCanvasVisibleAfterMaptilerClick = await page.locator('#satelliteMapCanvasMaptiler').isVisible();
results.satelliteSetupMessageShownWithNoMaptilerKey = await page.locator('#satelliteMapCanvasMaptiler .satellite-map-setup').isVisible();
results.maplibreGlNotLoadedWithNoKey = await page.evaluate(() => typeof window.maplibregl === 'undefined');

await page.click('#mapStyleOutline');
await page.waitForTimeout(150);
results.outlineCanvasVisibleAfterMaptilerSwitchBack = await page.locator('#exploreMapCanvas').isVisible();
results.mapClusterBubbleCountAfterMaptilerSwitchBack = await page.locator('#exploreMapCanvas .cluster-bubble').count();

// Phase 61 regression guard: Google and MapTiler used to share one canvas
// node, which meant activating one after the other had already claimed it
// silently orphaned the first (see satellite-map.js's header for the full
// bug). tests/config.js ships no keys, so this can't exercise real map
// instances, but it does exercise the exact click sequence that surfaced
// the bug (Google, then MapTiler, then back to Google) against the DOM-
// level contract: each provider must own a visible/hidden state completely
// independent of the other's.
// Admins keep all three basemaps (owner 2026-11-03).
const gadm = await newPage({ viewport: { width: 390, height: 844 } });
await gadm.goto(BASE_URL + '?profile=admin', { waitUntil: 'networkidle' });
await gadm.waitForTimeout(400);
await gadm.click('.nav-bottom-item[data-page="map"]');
await gadm.waitForTimeout(300);
results.googleBasemapVisibleForAdmin = await gadm.locator('#mapStyleGoogle').isVisible();
results.viewerMarkedAdmin = await gadm.evaluate(() => document.documentElement.dataset.viewer);
await gadm.click('#mapStyleGoogle');
await gadm.waitForTimeout(150);
results.mapStyleGoogleOnAfterClick = await gadm.locator('#mapStyleGoogle').evaluate(el => el.classList.contains('on'));
results.outlineCanvasHiddenAfterGoogleClick = await gadm.locator('#exploreMapCanvas').isHidden();
results.satelliteCanvasVisibleAfterGoogleClick = await gadm.locator('#satelliteMapCanvasGoogle').isVisible();
// Scoped to Google's own canvas: with separate canvases per provider
// (Phase 61), each keeps its own setup message once shown, so a bare
// '.satellite-map-setup' locator matches both providers' (one hidden) once
// both have been clicked at least once in this test run.
results.satelliteSetupMessageShownWithNoGoogleKey = await gadm.locator('#satelliteMapCanvasGoogle .satellite-map-setup').isVisible();
results.googleMapsNotLoadedWithNoKey = await gadm.evaluate(() => typeof window.google === 'undefined' || !(window.google.maps && window.google.maps.importLibrary));

// Switching back restores the outline map exactly as it was - explore.js
// never re-measures (centroidsOk stays true across the hide/show, see
// satellite-map.js's header note), so this is really testing that hiding it
// didn't corrupt anything, not that it recomputed.
await gadm.click('#mapStyleOutline');
await gadm.waitForTimeout(150);
results.outlineCanvasVisibleAfterGoogleSwitchBack = await gadm.locator('#exploreMapCanvas').isVisible();
results.mapClusterBubbleCountAfterGoogleSwitchBack = await gadm.locator('#exploreMapCanvas .cluster-bubble').count();

await gadm.click('#mapStyleOutline');
await gadm.waitForTimeout(150);
await gadm.click('#mapStyleGoogle');
await gadm.waitForTimeout(150);
await gadm.click('#mapStyleMaptiler');
await gadm.waitForTimeout(150);
await gadm.click('#mapStyleGoogle');
await gadm.waitForTimeout(150);
results.googleCanvasVisibleAfterGoogleMaptilerGoogleSequence = await gadm.locator('#satelliteMapCanvasGoogle').isVisible();
results.maptilerCanvasHiddenAfterGoogleMaptilerGoogleSequence = await gadm.locator('#satelliteMapCanvasMaptiler').isHidden();
results.mapStyleGoogleOnAfterReturningFromMaptiler = await gadm.locator('#mapStyleGoogle').evaluate(el => el.classList.contains('on'));
await gadm.click('#mapStyleOutline');
await gadm.waitForTimeout(150);
await gadm.close();

// Return to the Auctions page - just the card list now, no embedded map and
// no List/Split view-toggle (Marc: "auctions shoild be just the list").
await openListPage(page);   // the phone bar's ledger entry (2026-10-29)
await page.waitForTimeout(200);
results.auctionsPageVisibleAfterReturnFromMap = await page.locator('#pageList').isVisible();
results.viewToggleGoneFromAuctions = await page.locator('#viewToggle').count();
results.exploreMapPanelGoneFromAuctions = await page.locator('#exploreMapPanel').count();

// --- reset button: also collapses every county group back to closed ---
await page.click('#resetBtn');
await page.waitForTimeout(150);
results.cardsAfterReset = await page.locator('.prop-card').count();
results.alachuaSelAfterReset = await page.locator('#exploreMapCanvas path[data-county="Alachua"]').evaluate(el => el.classList.contains('sel'));
results.countyGroupsClosedAfterReset = await page.locator('.county-group').evaluateAll(els => els.every(el => !el.open));
results.expandAllLabelAfterReset = await page.locator('#expandAllBtn').isVisible();

// --- restore hidden button visibility toggling via hide action ---
// The old #hiddenInfo counter text was replaced by the Hidden Properties
// feature's #hiddenListBtn (a "N hidden - view & recover" button that stays
// hidden until HIDDEN.size > 0, opening the recover modal on click).
const removeCard = page.locator('#main .prop-card:has(.remove-btn)').first();
await openCardDetails(removeCard);
const removeBtn = removeCard.locator('.remove-btn');
await removeBtn.click();
await page.waitForTimeout(200);
results.cardsAfterHide = await page.locator('.prop-card').count();
results.hiddenListBtnVisible = await page.locator('#hiddenListBtn').isVisible();

// --- switch to Lands Available tab (fixture p3, Bay county) ---
// AVAILABLE commercialization: the Available-only filter row is hidden on Auctions.
results.availFiltersHiddenOnAuctions = await page.locator('#availableFilters').evaluate(el => el.hidden);
await clickLedger(page, 'laft');
await page.waitForTimeout(150);
results.availFiltersShownOnAvailable = await page.locator('#availableFilters').evaluate(el => !el.hidden);
// p14's source is RESTRICTED: withheld from the list and counted on the ledger page.
// Header revision (2026-10-25): the withheld note is for administrators only.
results.ledgerWithheldText = (await page.locator('#ledgerWithheld').count()) ? ((await page.locator('#ledgerWithheld').textContent()) || '').replace(/\s+/g, ' ').trim() : null;
results.withheldRowNeverRendered = await page.locator('.prop-card[data-pid="p14"]').count();
results.laftTabOnAfterClick = await page.locator('.ledger-tab[data-ledger="laft"]').evaluate(el => el.classList.contains('on'));
results.auctionTabOffAfterLaftClick = await page.locator('.ledger-tab[data-ledger="auction"]').evaluate(el => el.classList.contains('on'));
results.laftCardCount = await page.locator('.prop-card').count();
// County is shown on the group header now, not a per-card tag.
results.laftCountyGroupName = (await page.locator('.county-group .county-name').first().textContent() || '').trim();
results.laftGroupMeta = (await page.locator('.county-group .county-meta').first().textContent() || '').trim();
// The card face is lean (remediation 2026-10-11): kicker, identity, one
// price, the CTA and the View button. Lot size, purchase path and the other
// facts moved to the full property page, so the card is checked for what it
// still shows, and the property page for the rest.
// Groups open by default when there are three or fewer counties (2026-10-11), so expand only a closed one.
await page.locator('.county-group[data-county="Bay"]').evaluate(el => { if (!el.open) el.querySelector('summary.county-head').click(); });
await page.waitForTimeout(200);
results.laftCardFaceParts = await page.locator('.prop-card').first().evaluate(el => ({
  photo: !!el.querySelector('.prop-card-photo'),
  price: !!el.querySelector('.card-price'),
  cta: !!el.querySelector('.detail-btn'),
  // The removed face elements must stay removed.
  legacySpec: el.querySelectorAll('.prop-spec').length,
  legacyLedgerLine: el.querySelectorAll('.prop-ledger-line').length,
  legacyStatGrid: el.querySelectorAll('.card-stat-grid').length,
  legacyPrimary: el.querySelectorAll('.prop-links').length,
}));
results.laftValueLabel = (await page.locator('.prop-card').first().locator('.card-price .card-stat-label').first().textContent() || '').trim();
// Lot size sits right under the card's price (owner's request 2026-10-27): p3's own acreage (1.0).
results.cardLotUnderPrice = await page.locator('.prop-card').first().evaluate(el => { const l = el.querySelector('.card-lot'); return l ? [l.previousElementSibling && l.previousElementSibling.classList.contains('card-price'), l.textContent.trim()] : null; });
// Phase 65: a Lands Available row's first line names the ledger and says it
// is a fixed-price listing, not a bidding event.
results.laftKicker = await page.locator('.prop-card').first().locator('.prop-kicker').evaluate(el => Array.from(el.children).map(c => c.textContent.trim()).join(' '));
// Available filters (each reads a stored field): purchase path, amount kind,
// availability status, acreage, recency. p3: no purchase_url, OPENING_BID,
// available_otc, 1.0 acre, last read 2026-08-11 (older than 14 days).
const availCounts = {};
await page.selectOption('#availPathFilter', 'none'); await page.waitForTimeout(150);
availCounts.pathNone = await page.locator('.prop-card').count();
await page.selectOption('#availPathFilter', 'online'); await page.waitForTimeout(150);
availCounts.pathOnline = await page.locator('.prop-card').count();
await page.selectOption('#availPathFilter', 'any');
await page.selectOption('#availAmountKindFilter', 'published'); await page.waitForTimeout(150);
availCounts.amountPublished = await page.locator('.prop-card').count();
await page.selectOption('#availAmountKindFilter', 'unpublished'); await page.waitForTimeout(150);
availCounts.amountUnpublished = await page.locator('.prop-card').count();
await page.selectOption('#availAmountKindFilter', 'any');
await page.selectOption('#availStatusFilter', 'available_otc'); await page.waitForTimeout(150);
availCounts.statusAvailable = await page.locator('.prop-card').count();
await page.selectOption('#availStatusFilter', 'closed'); await page.waitForTimeout(150);
availCounts.statusClosed = await page.locator('.prop-card').count();
await page.selectOption('#availStatusFilter', 'any');
await page.fill('#acreageMin', '0.5'); await page.waitForTimeout(150);
availCounts.acreageHalf = await page.locator('.prop-card').count();
await page.fill('#acreageMin', '2'); await page.waitForTimeout(150);
availCounts.acreageTwo = await page.locator('.prop-card').count();
await page.fill('#acreageMin', ''); await page.waitForTimeout(150);
await page.check('#availSeenRecently'); await page.waitForTimeout(150);
availCounts.seenRecently = await page.locator('.prop-card').count();
await page.uncheck('#availSeenRecently'); await page.waitForTimeout(150);
availCounts.afterReset = await page.locator('.prop-card').count();
results.availFilterCounts = availCounts;
// p3 is the one fixture row with homestead:true - the badge should show up
// right on the card, not just buried in the detail page, since it's exactly
// the kind of risk flag a bidder needs before clicking into anything.
// The bare-land branch (p3) is checked later, in the detail-modal section -
// #detailModalInner picks up a permanent "prop-card" class the first time
// ANY detail page is opened (see openDetail's className assignment, never
// reset by closeDetail), which would otherwise inflate every .prop-card
// count assertion between here and there.

// --- switch to Certificates tab (fixture p4) ---
await clickLedger(page, 'certificate');
await page.waitForTimeout(150);
results.certCardCount = await page.locator('.cert-card').count();
results.certCardTitle = await page.locator('.cert-card .prop-address').first().textContent();
// Cert cards were pared down to a 3-box stat grid (Amount / Account # /
// Expires) - everything else (tax year, issued date, interest rate, the
// account-# copy button) moved to the full property page. Read the stat
// boxes by position instead of the old .prop-meta/.meta-bid text lines,
// which no longer exist on the card.
// Essentials-first (2026-10-25): the amount is the card's one figure; the grid keeps the rest.
results.certCardAmount = (await page.locator('.cert-card .card-price').first().locator('.card-stat-val').textContent() || '').trim();
results.certCardAccount = (await page.locator('.cert-card .card-stat-grid .card-stat').nth(0).locator('.card-stat-val').textContent() || '').trim();
results.certCardExpires = (await page.locator('.cert-card .card-stat-grid .card-stat').nth(1).locator('.card-stat-val').textContent() || '').trim();
results.certCardCta = await page.locator('.cert-card .cta-btn').first().textContent();
results.certCardExpiresCountdown = await page.locator('.cert-card .countdown').count();
// Three ledgers (2026-09-30): the certificate card leads with the
// instrument's own status lines - list presence, redemption (never
// tracked, so "Not published"), and the underlying parcel with its
// records in the other ledgers (p4 shares parcel 111 with auction p1).
results.certStatusLines = await page.locator('.cert-card .cert-status-line').evaluateAll(els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));

// --- "yield desk" additions: the stat grid grows from 3 to 6 boxes
// (Interest Rate / Est. Accrued Interest / TDA Eligibility appended after
// the original three), plus a redemption-status pill next to the
// expiration countdown. p4's issued_date (2023-06-01) is fixed and more
// than CERT_TDA_WAIT_YEARS in the past, so "Eligible now" never drifts.
// The accrued-interest dollar figure IS time-relative (simple interest
// accrues every day), so it's checked against an independently-computed
// expectation with a small tolerance rather than a frozen string - same
// pattern this suite already uses for other date-relative fields.
//
// No detail modal opens here - opening one anywhere before the .prop-card
// exact-count assertions further down (cardCountBackOnAuctionTab, the
// search/county-quick counts, archive counts) would permanently add
// #detailModalInner's own .prop-card class to the page and throw every one
// of them off by +1 (the exact bug the LAFT bare-land check hit last
// phase). The cert detail-page assertions live later in this file instead,
// grouped with that same relocated block. ---
results.certCardStatCount = await page.locator('.cert-card .card-stat-grid .card-stat').count();
results.certCardInterestRate = (await page.locator('.cert-card .card-stat-grid .card-stat').nth(2).locator('.card-stat-val').textContent() || '').trim();
results.certCardTdaEligibility = (await page.locator('.cert-card .card-stat-grid .card-stat').nth(4).locator('.card-stat-val').textContent() || '').trim();
results.certCardStatusPill = (await page.locator('.cert-card .pill').textContent() || '').trim();
// 2026-12-15: no estimated interest anywhere - the box holds the issue date.
results.certCardIssued = (await page.locator('.cert-card .card-stat-grid .card-stat').nth(3).textContent() || '').replace(/\s+/g, ' ').trim();

// --- switch back to Auctions tab - expandedCounties from before should still hold ---
await clickLedger(page, 'auction');
await page.waitForTimeout(150);
results.cardCountBackOnAuctionTab = await page.locator('.prop-card').count();

// --- past-due auction (p13, sale_date 6 days ago, status still "active") must
// never render, in any status view - it's excluded in passes() regardless of
// the statusView toggle, not just filtered out of the default "live" view ---
results.pastDueCardVisibleDefault = await page.locator('.prop-card:has-text("Past Due Ln")').count();
// The status chips are gone (2026-10-25); the administrators' listing-view
// select drives the same statusView, set directly here.
const setStatusView = async v => { await page.evaluate(v => { const el = document.getElementById('statusViewSelect'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, v); await page.waitForTimeout(150); };
await setStatusView('all');
results.pastDueCardVisibleAllView = await page.locator('.prop-card:has-text("Past Due Ln")').count();
await setStatusView('gone');
results.pastDueCardVisibleGoneView = await page.locator('.prop-card:has-text("Past Due Ln")').count();

// --- Archive view: the inverse - shows ONLY the past-due auction, with a
// "Nd ago" badge instead of the usual countdown.
//
// Archive is no longer a chip in the summary strip; it is a toggle inside
// Filters & Sort, so the panel has to be opened first. The behaviour it
// gates is unchanged, and #chipArchive still carries the count (it moved
// into the toggle's label), so every assertion below is as it was. ---
// The panel was already opened further up this file and never closed, so a
// bare click on #filtersToggle here would CLOSE it and every locator below
// would resolve to a hidden element. Ask for its state instead of assuming.
const ensureFiltersOpen = async () => {
  const open = await page.locator('#filtersPanel').evaluate(el => el.classList.contains('open'));
  if (!open) { await page.click('#filtersToggle'); await page.waitForTimeout(200); }
};
await ensureFiltersOpen();
results.archiveToggleInFilters = await page.locator('#archiveToggle').isVisible();
results.archiveChipNotInStrip = await page.locator('.summary-strip .chip[data-status="archive"]').count();
await page.click('#archiveToggle');
await page.waitForTimeout(250);
results.archiveChipCount = (await page.locator('#chipArchive').textContent()).trim();
results.pastDueCardVisibleArchiveView = await page.locator('.prop-card:has-text("Past Due Ln")').count();
results.archiveViewOtherCardsCount = await page.locator('.prop-card').count(); // should be 1 - archive is exclusive
results.archiveCardAgoBadge = (await page.locator('.prop-card:has-text("Past Due Ln") .countdown.past').textContent().catch(() => '')) || '';
// The page header has to say the list is showing past auctions only - with
// the always-visible Archive chip gone, this notice is the only thing on
// screen explaining why every current listing has vanished.
results.archiveModeNoteShown = await page.locator('#archiveModeNote').isVisible();
// ...and offer the way out of it.
await page.click('#exitArchiveBtn');
await page.waitForTimeout(200);
results.archiveNoteGoneAfterExit = await page.locator('#archiveModeNote').count();
results.archiveToggleUntickedAfterExit = await page.locator('#archiveToggle').isChecked();

// --- stale-data warning: every fixture's updated_at is days old relative to
// "today", so the newest-row calc should already be past STALE_DATA_HOURS ---
results.staleWarningClassPresent = await page.locator('#generatedAt.stale').count();
results.staleWarningText = (await page.locator('#generatedAt').textContent()) || '';

await setStatusView('live');

// ============================================================
// Phase 8: search, county quick-select, CSV export, card cleanup, detail
// modal. Fixture now has 9 live auction properties (p1, p5-p12; p2 is
// gone/expired) across Alachua, Brevard, Charlotte, Duval(x2), Escambia(x2),
// Marion(x2) - minus whichever one got hidden earlier.
// ============================================================

// --- card cleanup: cards were pared down to header + a quiet parcel-#
// reference line + a 2-box headline stat grid (Opening Bid / the county's
// own just value for a stated roll year, falling back to assessed value -
// these two are the actual "cost vs. worth" pitch of the listing) + 3
// reference links (Street View / Appraiser / Zillow) + an optional CTA + a
// small "view full property page" link. Potential equity (the old
// .spread-badge), the full title-status banner, owner/parcel copy buttons,
// and notes all moved to the detail modal only - .spread-badge no longer
// exists anywhere on a card, confirmed by asserting its count is now 0. ---
results.cardStatLabelsFirst = await page.locator('.prop-card').first().locator('.card-stat-label').allTextContents();
results.cardParcelLineFirst = (await page.locator('.prop-card').first().locator('.prop-parcel-line').textContent() || '').trim();
results.spreadBadgeCount = await page.locator('.spread-badge').count();
// --- Phase 65: kicker line, identifier row, facts row ---
// p1 (1 Main St): an open auction 3 days out -> "Auction · Sale <date>" with
// the within-14-days phase colour; parcel AND case on one row; facts row
// says plainly what is not known yet (no coordinates, flood never checked)
// and shows the market ÷ bid ratio (90,000 / 5,000 = 18.0×) that isTopPick()
// already screens on. Nothing on this row is invented - see cardFactsHtml().
{
  const first = page.locator('.prop-card').first();
  // The kicker/facts are sibling <span>s with no whitespace text between
  // them (CSS gap does the spacing), so join the pieces explicitly.
  const spanText = el => Array.from(el.children).map(c => c.textContent.trim()).join(' ');
  results.cardKickerFirst = await first.locator('.prop-kicker').evaluate(spanText);
  results.cardKickerPhaseClassFirst = await first.locator('.kicker-phase').evaluate(el => Array.from(el.classList).find(c => c.startsWith('phase-')));
  // No case number on the card face (owner, 2026-11-25); the record has it.
  results.cardCaseLineFirst = await first.locator('.prop-case-line').count();
  // Three ledgers: an auction card leads with its RESULT - p1's sale is
  // upcoming, so "Sale not yet held"; never an inferred outcome.
}

// --- county tax-roll facts on the card ---
// scripts/enrich_property_details.py fills these from Florida's statewide
// cadastral layer. The fixture carries three deliberately different states,
// because that is what production looks like.
//
// p1 is fully enriched WITH a building.
const p1Card = page.locator('.prop-card').first();
// The legal description is a paragraph of surveyor's shorthand. On the card
// it is one clamped line - the full text lives in the title attribute and on
// the full property page.

// A row the enrichment script has NOT matched must still render the lean
// card it always was - no empty spec line, no orphan "Last sold" label.
// p5 (500 Elm Way, Charlotte) is deliberately left unenriched in the fixture.
const p5Card = page.locator('.prop-card:has-text("500 Elm Way")').first();
results.unenrichedCardExtras = await p5Card.evaluate(el => [
  el.querySelectorAll('.prop-spec').length,
  el.querySelectorAll('.prop-lastsale').length,
  el.querySelectorAll('.prop-legal').length
].join(','));

// --- collapse everything first, so the next search test genuinely proves a
// search auto-opens a matching county rather than finding it already open
// from earlier in this run ---
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Collapse all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(150);
}
// Duval renders as two county-groups now (one per sale date - see
// countyGroupCount above), so this can't be a single-element .evaluate()
// the way it could when every county was guaranteed exactly one group;
// .evaluateAll(...).some(...) degrades to the same boolean a single-match
// .evaluate() would have returned when there's only one match, and stays
// correct now that there are two.
results.duvalGroupClosedBeforeSearch = await page.locator('.county-group[data-county="Duval"]').evaluateAll(els => els.some(el => el.open));

// --- search: "Searchable" should isolate p7 (12 Searchable Blvd, Duval) and
// auto-expand its county group even though it was just collapsed ---
await openSearch(page); await page.fill('#globalSearchInput', 'Searchable');
await page.press('#globalSearchInput', 'Enter');
await page.waitForTimeout(200);
results.searchFilteredCardCount = await page.locator('.prop-card').count();
results.searchFilteredAddress = (await page.locator('.prop-card .prop-address').first().textContent() || '').trim();
results.searchAutoExpandsMatch = await page.locator('.county-group[data-county="Duval"]').evaluateAll(els => els.some(el => el.open));
await openSearch(page); await page.fill('#globalSearchInput', '');
await page.press('#globalSearchInput', 'Enter');
await page.waitForTimeout(150);
results.cardCountAfterClearingSearch = await page.locator('.prop-card').count();

// --- county quick-select dropdown: pick Duval (p6 + p7) - should auto-expand
// both of its date-groups (see the countyQuick change handler in app.js,
// which adds every groupKeyOf() for the picked county to expandedCounties,
// not just one) ---
await page.selectOption('#countyQuick', 'Duval');
await page.waitForTimeout(150);
results.cardCountAfterCountyQuickDuval = await page.locator('.prop-card').count();
results.duvalChipOnAfterQuickSelect = await page.locator('#countyChips .chipx[data-value="Duval"]').evaluate(el => el.classList.contains('on')).catch(() => null);
results.duvalGroupOpenAfterQuickSelect = await page.locator('.county-group[data-county="Duval"]').evaluateAll(els => els.some(el => el.open));
await page.selectOption('#countyQuick', 'ALL');
await page.waitForTimeout(150);
results.cardCountAfterCountyQuickAll = await page.locator('.prop-card').count();

// --- filter-dropdown <details> elements: toggle closed/open, badge reflects selection ---
const typeDetails = page.locator('#typeChips').first().locator('xpath=ancestor::details[1]');
results.typeDropdownOpenBeforeToggle = await typeDetails.evaluate(el => el.open);
await page.click('#typeDropdown > summary');
await page.waitForTimeout(100);
results.typeDropdownOpenAfterToggle = await typeDetails.evaluate(el => el.open);
if (!(await typeDetails.evaluate(el => el.open))) {
  await page.click('#typeDropdown > summary');
  await page.waitForTimeout(100);
}
results.typeCountBadgeTextBefore = (await page.locator('#typeCount').textContent() || '').trim();
await page.click('.mini-btn[data-group="types"][data-mode="none"]');
await page.waitForTimeout(150);
results.typeCountBadgeTextAfterNone = (await page.locator('#typeCount').textContent() || '').trim();
await page.click('.mini-btn[data-group="types"][data-mode="all"]');
await page.waitForTimeout(150);
results.typeCountBadgeTextAfterAll = (await page.locator('#typeCount').textContent() || '').trim();

// --- CSV export: verify download fires with expected filename pattern ---
const downloadPromise = page.waitForEvent('download');
await clickInFilters(page, '#exportCsvBtn');
const download = await downloadPromise;
results.csvDownloadFilename = download.suggestedFilename();

// The export's column list is a second, parallel copy of the card's field
// list, and the two can drift apart silently - a column added to the card
// and forgotten here exports a spreadsheet that is quietly missing the
// thing the user filtered on. So read the file back and check the tax-roll
// columns are there, in order, and that the enriched row's cells line up
// under them.
{
  const csvText = fs.readFileSync(await download.path(), 'utf8');
  const parseCsvLine = line => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '\"') { if (line[i + 1] === '\"') { cur += '\"'; i++; } else q = false; } else cur += c; }
      else if (c === '\"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  };
  const lines = csvText.split('\r\n').filter(Boolean);
  const hdr = parseCsvLine(lines[0]);
  const TAXROLL = ['Year Built', 'Living Area (sq ft)', 'Lot Size (sq ft)', 'Buildings',
                   'Land Value', 'Building / Improvement Value', 'Last Sale Price',
                   'Last Sale Year', 'Legal Description'];
  results.csvTaxRollColumns = TAXROLL.every(c => hdr.includes(c))
    && TAXROLL.map(c => hdr.indexOf(c)).every((n, i, a) => i === 0 || n === a[i - 1] + 1);
  // The just-value year travels as its own column rather than being baked
  // into the heading, so a sheet mixing roll years is still readable.
  results.csvValueYearColumn = hdr[hdr.indexOf('County Just Value') + 1] === 'Just Value Year';
  // Every data row must have exactly as many cells as the header - the
  // legal description contains commas, so an escaping slip shows up here.
  results.csvRowsWellFormed = lines.slice(1).every(l => parseCsvLine(l).length === hdr.length);
  // A blank-by-default column that only ever asserts a positive - "" (not
  // "No") for a row without a confirmed exemption on file.
  results.csvHomesteadColumn = hdr.includes('Homestead Exemption');
  const enriched = lines.slice(1).map(parseCsvLine)
    .find(c => c[hdr.indexOf('Address')] === '1 Main St');
  results.csvHomesteadBlankForP1 = !!enriched && enriched[hdr.indexOf('Homestead Exemption')] === '';
  // The two yield-desk columns are shared across all three ledgers' exports
  // (one cols array, filtered by row - see the note on the tax-roll columns
  // above about drift) - blank for a non-certificate row, not "N/A" or "0".
  results.csvAccruedInterestColumn = hdr.includes('Est. Accrued Interest');
  results.csvTdaEligibilityColumn = hdr.includes('TDA Eligibility Date');
  results.csvYieldColumnsBlankForP1 = !!enriched
    && enriched[hdr.indexOf('TDA Eligibility Date')] === '';
  // Raw numbers, not the card's display strings: 43,560 sq ft reads as
  // "1.00 acres" on a card but has to stay sortable in a spreadsheet.
  const ENRICHED_KEYS = ['County Just Value', 'Just Value Year', 'Year Built', 'Living Area (sq ft)',
    'Lot Size (sq ft)', 'Buildings', 'Land Value', 'Building / Improvement Value',
    'Last Sale Price', 'Last Sale Year'];
  results.csvEnrichedCells = ENRICHED_KEYS.map(c => enriched ? enriched[hdr.indexOf(c)] : '?').join('|');
  results.csvLegalUnclamped = !!enriched
    && enriched[hdr.indexOf('Legal Description')].endsWith('S 50 FT TO POB');
}

// --- detail modal: needs a visible "View full property page" link, so
// make sure everything is expanded again first (county quick-select above
// only guarantees Duval). ---
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(150);
}
// County groups sort by nearest sale date first, not alphabetically by
// county, so the nearest-date card would normally be Brevard's p12 (2 days
// out) rather than Alachua's p1 - but the remove-btn hide test above this
// already hid that exact card (it always hides whichever card is currently
// first), so by the time we get here the first remaining card is p1
// (Alachua, 3 days out), which has all 6 link types set in the fixture.
const firstDetailBtn = page.locator('.detail-btn[data-action="viewdetails"]').first();
await firstDetailBtn.click();
await page.waitForTimeout(150);
results.detailModalVisibleAfterOpen = await page.locator('#detailModal').isVisible();
results.detailModalHasAddress = await page.locator('#detailModalInner .detail-address').count();
results.detailModalHasLinks = await page.locator('#detailModalInner .detail-links a').count();
// --- Phase 35: provenance block (data source + last-synced line). p1 has
// harvester_source set and every real url_* link populated, so this is the
// "everything present, nothing estimated" baseline - the TX phase near the
// end of this file covers the opposite (missing harvester link -> estimated
// suffix; the fixture there also covers the no-harvester_source omission
// case for a *different* field, since p1 always has one set). ---
results.detailProvenanceText = ((await page.locator('#detailModalInner .detail-provenance').textContent()) || '').trim();
results.detailLinksHaveNoEstimatedSuffix = !(await page.locator('#detailModalInner .detail-links').textContent()).includes('estimated search');

// The summary block and the section tabs are hidden on phones by design
// (identity.css, 2026-10-23), so these checks read them on a desktop-width
// page, where the detail opens in #detailPanel.
const glancePage = await newPage({ viewport: { width: 1280, height: 900 } });
await glancePage.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
await glancePage.waitForTimeout(800);
// --- Phase 66: "At a glance" summary + section nav on the full page ---
// p1: FL auction, real address, parcel + case, published bid, just value
// AND assessed on file, no photo (NULL), no coordinates, flood never
// checked -> exactly those three gaps listed, nothing invented.
// 2026-10-24: the At-a-glance block is no longer rendered - Decision, Financial and
// the title carry every cell of it once. The block's absence is the check, and the
// registration-gap contradiction fix is read from Decision's own gap list.
results.glanceBlockRemoved = await glancePage.locator('#detailPanel .opp-summary').count();
results.decGapNamesRegistration = (await glancePage.locator('#detailPanel .decision-card .dec-gaps li').allTextContents()).includes('Registration, deposit and payment rules not verified');
results.detailNavLabels = await glancePage.locator('#detailPanel .detail-nav button').allTextContents();
// Jumping to Risk & Legal scrolls the modal's own scroll box, and marks the pill.
const scrollBefore = await glancePage.locator('#detailPanel').evaluate(el => el.scrollTop);
await glancePage.click('#detailPanel .detail-nav button[data-covers~="risk"]');
await page.waitForTimeout(500);
results.detailNavJumpScrolled = (await glancePage.locator('#detailPanel').evaluate(el => el.scrollTop)) > scrollBefore;
results.detailNavJumpMarksPill = await glancePage.locator('#detailPanel .detail-nav button[data-covers~="risk"]').evaluate(el => el.classList.contains('on'));
results.showOnMapBtnText = ((await glancePage.locator('#detailPanel .show-on-map-btn').textContent()) || '').trim();
await glancePage.locator('#detailPanel').evaluate(el => { el.scrollTop = 0; });
await glancePage.close();

// --- the tax-roll facts on the full property page ---
// The card carries the three-fact summary; the page carries the rest,
// including the whole legal description rather than one clamped line.
await page.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }));
results.detailStatLabels = await page.locator('#detailModalInner .detail-stat-label').allTextContents();
results.detailStatValues = await page.evaluate(() => {
  // Phase 35: a stat label can now carry a trailing infoTip() "i" glyph
  // (e.g. "Building / Improvement Value i") - strip the .info-tip node
  // before reading label text so this keys on the same label text as
  // before, regardless of whether that particular label happens to have a
  // tooltip today.
  const labelOf = el => {
    const clone = el.querySelector('.detail-stat-label').cloneNode(true);
    const tip = clone.querySelector('.info-tip');
    if (tip) tip.remove();
    return clone.textContent.trim();
  };
  const out = {};
  document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-stat').forEach(el => {
    out[labelOf(el)] = el.querySelector('.detail-stat-val').textContent.trim();
  });
  return ['Year Built', 'Living Area', 'Lot Size', 'Buildings', 'Last Sale', 'Land Value', 'Building / Improvement Value'].map(k => out[k] || '-').join(' | ');
});
// Full text here, not the clamped card version.
results.detailLegalIsFull = ((await page.locator('#detailModalInner .detail-legal p').textContent()) || '').trim().endsWith('S 50 FT TO POB');
// "County Assessed Value" is always pushed, so the assessed figure is still
// named and distinguishable from the just value above it - the two are
// different numbers and the old page called one of them "Market Value".
results.detailNamesBothValues = await page.evaluate(() => {
  const labels = [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-stat-label')].map(e => e.textContent.trim());
  return labels.includes('2025 County Just Value') && labels.includes('County Assessed Value');
});
// p1 has no homestead exemption on file - the stat should not appear at
// all (not "No"), since absence of the field is "not confirmed", never a
// confirmed negative.
results.homesteadStatAbsentForP1 = !(await page.evaluate(() =>
  [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-stat-label')].some(e => e.textContent.trim() === 'Homestead Exemption')));
// Florida-law reminder that survives every property, not just risky ones -
// code/utility/IRS liens are never screened for by this app.
await page.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }));
results.muniLienNoteVisible = await page.locator('#detailModalInner .muni-lien-note').count();

// --- Bid & profit calculator: the existing Fees/Walk-Away-Above math made
// visible and interactive, rather than a second parallel calculator. ---
results.calcDrawerPresent = await page.locator('#detailModalInner .calc-drawer').count();
await page.click('#detailModalInner .calc-drawer summary');
await page.waitForTimeout(150);
// With no repair/lien-buffer entered yet, the ceiling and net figures match
// what Walk Away Above and Gross Equity Spread already show elsewhere on
// the same page - the drawer doesn't invent a second set of numbers.
//
// Phase 20 regression coverage: "viewdetails" populates BOTH #detailModalInner
// (this full-screen modal) and #detailPanel (the desktop persistent panel,
// see the dedicated desktop-viewport check below) with their own copy of
// detailHtml(p) - including their own #calcNetResult/#calcMaxBidResult pair -
// at the same time, regardless of viewport. Every locator below is scoped to
// #detailModalInner so it unambiguously targets the copy inside the modal
// that's actually visible right now; before the Phase 20 fix (scoping the
// input handler's own DOM lookup to the edited drawer via
// drawer.querySelector instead of a bare document.getElementById), a bare
// '#calcMaxBidResult'/'#calcNetResult'/'.calc-drawer ...' locator here hit
// Playwright's strict-mode violation (two matching elements) - the exact
// crash Phase 19 reproduced - and even once scoped to avoid that violation,
// the modal's own result text never updated because the global listener was
// always writing into the OTHER (panel) copy. So this block, once scoped,
// fails against the unfixed app.js and passes against the fixed one.
results.calcInitialMaxBid = (await page.locator('#detailModalInner #calcMaxBidResult').textContent() || '').trim();
results.calcInitialNet = (await page.locator('#detailModalInner #calcNetResult').textContent() || '').trim();
await page.fill('#detailModalInner .calc-drawer input[data-calc-field="repair"]', '5000');
await page.fill('#detailModalInner .calc-drawer input[data-calc-field="muni"]', '1000');
await page.waitForTimeout(150);
results.calcNetAfterInput = (await page.locator('#detailModalInner #calcNetResult').textContent() || '').trim();
results.calcMaxBidAfterInput = (await page.locator('#detailModalInner #calcMaxBidResult').textContent() || '').trim();
// The repair estimate and lien buffer are the bidder's own numbers, not
// server state - closing and reopening the SAME property's page should
// find them still there (localStorage), not reset to blank.
//
// Phase 20: every "✕" close button below is scoped to #detailModalInner for
// the same reason the calculator locators above are - detailHtml(p) (data-
// action="closedetail" button included) renders into #detailPanel too the
// moment any property has ever been viewed, and that copy stays in the DOM
// (just CSS-hidden below the desktop breakpoint) for the rest of the page's
// life. A bare '[data-action="closedetail"]' selector is therefore
// ambiguous from here on - Playwright picks "the first" match in document
// order, which is #detailPanel's copy, then hangs forever waiting for an
// element CSS hides to become visible. This never affects a real user (a
// mouse click only ever targets the one element actually under the
// pointer); it's a pre-existing gap in the test's own selectors, only
// reachable once the calculator crash above it is fixed, so it's addressed
// here alongside that fix rather than left to block this regression test.
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
await firstDetailBtn.click();
await page.waitForTimeout(150);
await page.click('#detailModalInner .calc-drawer summary');
await page.waitForTimeout(150);
results.calcInputPersistsAfterReopen = await page.locator('#detailModalInner .calc-drawer input[data-calc-field="repair"]').inputValue();

// Phase 20: explicit no-leakage check. The persistence check just above
// only proves the SAME property keeps its own repair estimate after being
// closed and reopened - it doesn't prove a DIFFERENT property stays clean.
// Every calc input is read/written through calcInputsFor(p.id) /
// saveCalcInput(pid, ...), a per-property localStorage key, so this is
// expected to already hold; this makes it an explicit, checked assertion
// instead of an unverified assumption.
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
const secondDetailBtn = page.locator('.detail-btn[data-action="viewdetails"]').nth(1);
await secondDetailBtn.click();
await page.waitForTimeout(150);
await page.click('#detailModalInner .calc-drawer summary');
await page.waitForTimeout(150);
results.calcInputNoLeakToOtherProperty = await page.locator('#detailModalInner .calc-drawer input[data-calc-field="repair"]').inputValue();
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
await firstDetailBtn.click();
await page.waitForTimeout(150);

// close via the close button
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
results.detailModalHiddenAfterCloseBtn = await page.locator('#detailModal').isHidden();

// reopen, close via backdrop click
await firstDetailBtn.click();
await page.waitForTimeout(150);
await page.click('#detailModal', { position: { x: 5, y: 5 } });
await page.waitForTimeout(150);
results.detailModalHiddenAfterBackdropClick = await page.locator('#detailModal').isHidden();

// reopen, close via Escape key
await firstDetailBtn.click();
await page.waitForTimeout(150);
await page.keyboard.press('Escape');
await page.waitForTimeout(150);
results.detailModalHiddenAfterEscape = await page.locator('#detailModal').isHidden();


// --- redesign: brand mark / topbar, disclaimer badge, card stat grid,
// lien-status pill, info tooltip, top-pick badge, icon-prefixed links ---
results.topbarBrandVisible = await page.locator('.topbar .brand-mark').isVisible();
// The title-search warning used to be a permanent badge in the header. It is
// now behind a Terms button in the footer, so this checks the button is there
// AND that the warning survived the move - which the old assertion could not
// tell you, since it only looked at whether a badge was on screen.
results.termsButtonVisible = await page.locator('#termsBtn').isVisible();
await page.click('#termsBtn');
await page.waitForTimeout(250);
results.termsModalOpens = await page.locator('#termsModal').isVisible();
results.termsCarryTitleWarning =
  /not a certified title search/i.test(await page.locator('#termsModal').textContent());
// Launch-readiness honesty pass: notes are readable by every approved member
// (noteHtml renders other authors' notes), so the Terms must say they are
// shared - they used to call them private.
results.termsSayNotesShared = /Team notes are shared/.test(await page.locator('#termsModal').textContent());
results.termsNoNotesPrivateClaim = !/notes[^.]*visible only to you/i.test(await page.locator('#termsModal').textContent());
await page.click('#termsCloseBtn');
await page.waitForTimeout(200);
results.termsModalCloses = await page.locator('#termsModal').isHidden();
results.cardStatGridCount = await page.locator('.prop-card .card-stat-grid').count();
results.homesteadBadgeAbsentForP1 = await page.locator('.prop-card').first().locator('.lien-pill.homestead').count();
// Phase 20: scoped to #detailModalInner for the same reason as the
// calculator and closedetail locators above - by this point in the file a
// property has already been viewed, so detailHtml(p)'s own .info-tip
// elements exist in BOTH #detailModalInner and #detailPanel's copies at
// once, and a bare '.info-tip' selector was silently counting both (8
// instead of the real, single-render count of 4).
// Open a property here so the count reads a populated property page (the
// earlier steps may have closed it); count the surface that shows it.
await page.evaluate(() => document.querySelector('[data-action="viewdetails"]').click());
await page.waitForTimeout(400);
results.infoTipCount = await page.evaluate(() => (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner')).querySelectorAll('.info-tip').length);
// Close the property again so the steps below start from the list.
await page.evaluate(() => { const b = document.querySelector('#detailModal [data-action="closedetail"]'); if (b && !document.getElementById('detailModal').hidden) b.click(); });
await page.waitForTimeout(200);
// --- bare-land branch (p3, LAFT ledger): land_value equal to market means
// the derived Building/Improvement stat should read as bare land, not a
// misleading "$0". Safe to open a second property's detail page here -
// every exact .prop-card count assertion in this file runs before this
// point (see the note left where this check used to live, up on the LAFT
// tab, before it turned out to inflate cardCountBackOnAuctionTab and
// friends by counting the now-permanently-"prop-card"-classed
// #detailModalInner shell as a ninth card).
await clickLedger(page, 'laft');
await page.waitForTimeout(150);
// "Bay" was already expanded by the earlier LAFT-tab check and that state
// persists across ledger switches - a blind click on its summary would
// TOGGLE it closed again. Ask #expandAllBtn's own label instead of assuming.
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}

// --- "junk land" quick filters: laft-only row, checked against the one
// LAFT fixture (p3), which land_value===market makes bare land (see the
// isBareLand branch this reuses) but is NOT a sliver (lot_sqft 43560 = 1
// full acre) - so hideBareLandOnly should remove it and a small-strip rule should
// not. No new fixture row needed, and no detail modal opens here either. ---
results.junkLandRowVisibleOnLaft = await page.locator('#junkLandRow').isVisible();
// Scoped to #main, not bare .prop-card - #detailModalInner permanently
// gains the .prop-card class after the very first detail-modal open
// anywhere in this file (see the note further up), and by this point in
// the suite one has already happened. #main never contains that shell.
const mainCards = () => page.locator('#main .prop-card');
results.laftCountBeforeJunkFilters = await mainCards().count();
// Small strips and easements (2026-12-10): the fixture has none by default,
// so the "Show small strips and easements" choice is not offered.
results.laftCountAfterHideSlivers = await mainCards().count();
results.remnantToggleHiddenWithNone = await page.locator('#showRemnantsRow').isHidden();
await page.click('#hideBareLandOnly');
await page.waitForTimeout(150);
results.laftCountAfterHideBareLand = await mainCards().count();
await page.click('#hideBareLandOnly');
await page.waitForTimeout(150);
results.laftCountAfterUncheckingFilters = await mainCards().count();

await page.locator('.prop-card').first().locator('.detail-btn').first().click();
await page.waitForTimeout(300);
results.laftBareLandStat = await page.evaluate(() => {
  // Phase 35: same trailing-tooltip-glyph handling as detailStatValues above.
  const labelOf = e => {
    const clone = e.querySelector('.detail-stat-label').cloneNode(true);
    const tip = clone.querySelector('.info-tip');
    if (tip) tip.remove();
    return clone.textContent.trim();
  };
  const el = [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-stat')]
    .find(e => labelOf(e) === 'Building / Improvement Value');
  return el ? el.querySelector('.detail-stat-val').textContent.trim() : null;
});
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
await clickLedger(page, 'auction');
await page.waitForTimeout(150);
// p1 (Alachua, clean/12x+ ratio potential) should be a top pick - confirm the
// upgraded pill-style banner renders with its ratio callout.

// --- junk-land row is laft-only; the CSV export button and auction cards'
// equity-spread bar are per-ledger too. Auction ledger is active here. ---
results.junkLandRowHiddenOnAuction = await page.locator('#junkLandRow').isHidden();
results.exportBtnLabelAuction = (await page.locator('#exportCsvBtn').textContent() || '').trim();
// p1 (bid 5000, market 90000) clears the bidPublished/marketVal>0 guard, so
// its card should carry the bar; p2 (dropped/closed) shouldn't, since a
// closed auction's bid-vs-value comparison stopped being the point.
results.spreadBarPresentP1 = await page.locator('.prop-card:has-text("1 Main St") .spread-bar').count();

// --- Certificates: the full property page carries two more derived
// figures than the card (Est. Total Return needs the extra room), both
// with an explanation tooltip. Safe to open here - every exact .prop-card
// count assertion in this file has already run. ---
await clickLedger(page, 'certificate');
await page.waitForTimeout(150);
results.exportBtnLabelCertificate = (await page.locator('#exportCsvBtn').textContent() || '').trim();

// The certificate export is where the two yield columns actually carry a
// value - re-download here (filename is ledger-scoped: taxdeed-certificate-
// ...) and check p4's row instead of trusting the auction export above to
// prove both branches.
{
  const certDownloadPromise = page.waitForEvent('download');
  await clickInFilters(page, '#exportCsvBtn');
  const certDownload = await certDownloadPromise;
  const csvText = fs.readFileSync(await certDownload.path(), 'utf8');
  const parseCsvLine = line => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '\"') { if (line[i + 1] === '\"') { cur += '\"'; i++; } else q = false; } else cur += c; }
      else if (c === '\"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  };
  const lines = csvText.split('\r\n').filter(Boolean);
  const hdr = parseCsvLine(lines[0]);
  const row = parseCsvLine(lines[1]);
  results.csvCertTdaDate = row[hdr.indexOf('TDA Eligibility Date')];
}

if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
await page.locator('.cert-card').first().locator('.detail-btn').first().click();
await page.waitForTimeout(300);
const certDetailText = await page.locator('#detailModalInner').textContent();
results.certDetailHasAccrued = /Est\. Accrued Interest/.test(certDetailText);
results.certDetailHasTotalReturn = /Amount \+ est\. accrued interest/.test(certDetailText);
results.certDetailTdaEligibleNow = /TDA Eligibility[\s\S]{0,40}Eligible now/.test(certDetailText);
results.certDetailYieldInfoTips = await page.locator(
  '#detailModalInner .detail-stat:has-text("Est. Accrued Interest") .info-tip, ' +
  '#detailModalInner .detail-stat:has-text("TDA Eligibility") .info-tip'
).count();
await page.click('#detailModalInner [data-action="closedetail"]');
await page.waitForTimeout(150);
await clickLedger(page, 'laft');
await page.waitForTimeout(150);
results.exportBtnLabelLaft = (await page.locator('#exportCsvBtn').textContent() || '').trim();
results.laftPurchasePriceLabel = (await page.locator('.prop-card .card-stat-label').first().textContent() || '').trim();
// Available cards lead with "How to acquire" (the property page), not a list link (2026-10-25).
results.laftCtaText = (await page.locator('.prop-card .detail-btn-primary').first().textContent() || '').trim();
await clickLedger(page, 'auction');
await page.waitForTimeout(150);

// --- My Bid List: a small capped shortlist (⚐/⚑), separate from the
// uncapped ♥ Favorites - add from a card, open the modal, remove from
// inside the modal, close it. Nothing above this point touches bid_list,
// so it should still read 0/10 going in. ---
results.bidListChipTextInitial = (await page.locator('#bidListCount').textContent() || '').trim();
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(150);
}
const firstBidBtn = page.locator('.prop-card .bid-btn').first();
await firstBidBtn.scrollIntoViewIfNeeded();
results.bidBtnIconBefore = (await firstBidBtn.textContent() || '').trim();
await firstBidBtn.click();
await page.waitForTimeout(150);
results.bidBtnIconAfterAdd = (await firstBidBtn.textContent() || '').trim();
results.bidListChipTextAfterAdd = (await page.locator('#gotoWatchlistCount').textContent() || '').trim();

// The Watchlist is a page (remediation, 2026-10-10): the List's chip opens
// it, its own "Back" returns to the List, and no modal is involved.
// Reached from the Saved page (2026-12-08).
await gotoVia(page, 'watchlist');
await page.waitForTimeout(200);
results.bidListModalVisible = await page.locator('#pageWatchlist').isVisible();
results.bidListPageHash = await page.evaluate(() => location.hash);
results.bidListModalCardCount = await page.locator('#pageWatchlist .prop-card').count();

await page.locator('#pageWatchlist .bid-btn').first().click();
await page.waitForTimeout(200);
results.bidListModalCardCountAfterRemove = await page.locator('#pageWatchlist .prop-card').count();
results.bidListChipTextAfterRemove = (await page.locator('#gotoWatchlistCount').textContent() || '').trim();

await page.click('[data-action="closebidlist"]');
await page.waitForTimeout(150);
results.bidListModalHiddenAfterClose = await page.locator('#pageWatchlist').isHidden();
results.bidListBackShowsList = await page.locator('#pageList').evaluate(el => !el.hidden);

// ============================================================
// Each ledger is its own page: own URL, own colour, own header, own set of
// filters. These run last because two of them navigate.
// ============================================================

// Freshness is admin-only now. This account is a normal approved user
// (PROFILE_MODE "default"), so no county group may carry the badge - and
// there ARE county groups on screen, so this isn't passing on an empty page.
results.freshnessBadgesForNormalUser = await page.locator('.freshness-badge').count();
results.countyGroupsPresentForThatCheck = (await page.locator('.county-group').count()) > 0;

// The watchlist rename reaches the chip, not just the modal.
results.watchlistChipLabel = ((await page.locator('#savedTabs [data-saved-tab="watchlist"]').textContent()) || '').replace(/\s+/g, ' ').trim();

// Walk the three ledgers and record what makes each one a distinct page.
const ledgerPages = {};
for (const key of ['auction', 'laft', 'certificate']) {
  await clickLedger(page, key);
  await page.waitForTimeout(400);
  ledgerPages[key] = await page.evaluate(() => ({
    hash: location.hash,
    docLedger: document.documentElement.dataset.ledger,
    accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
    heading: (document.querySelector('.ledger-head h2') || {}).textContent || '',
    hasHow: !!document.querySelector('.ledger-how'),
    hasFacts: !!document.querySelector('.ledger-facts'),
    titled: document.title,
    typeHidden: !!(document.getElementById('typeDropdown') || {}).hidden,
    lienHidden: !!(document.getElementById('lienDropdown') || {}).hidden,
    assessedHidden: !!(document.getElementById('assessedField') || {}).hidden,
    archiveRowHidden: !!(document.getElementById('archiveToggleRow') || {}).hidden
  }));
  // The DOM property alone isn't proof of anything ON SCREEN - it's exactly
  // what missed the .filters-row[hidden]/author-CSS-specificity bug fixed in
  // the ledger-layout phase (see #junkLandRow's own fix). #archiveToggleRow
  // is a `.tog`, same "own display:flex beats the UA [hidden] rule on a
  // specificity tie" bug class, and had never been checked visually before -
  // read with Playwright's own visibility check, not page.evaluate, so a
  // regression here can't hide behind the property alone again.
  ledgerPages[key].archiveRowVisuallyHidden = await page.locator('#archiveToggleRow').isHidden();
}
results.ledgerHashes = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].hash);
results.ledgerDocAttr = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].docLedger);
results.ledgerHeadings = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].heading);
results.ledgerTitles = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].titled);
results.everyLedgerHasHowLine = ['auction', 'laft', 'certificate'].every(k => ledgerPages[k].hasHow);
results.everyLedgerHasFactsLine = ['auction', 'laft', 'certificate'].every(k => ledgerPages[k].hasFacts);
// Three different accents, not three copies of one - this is what actually
// makes the pages feel different, so assert they really do differ rather
// than only that the attribute changed.
results.ledgerAccentsAllDifferent =
  new Set(['auction', 'laft', 'certificate'].map(k => ledgerPages[k].accent)).size === 3;
// A certificate is a lien: no property type, no title screening, no assessed
// value. passes() already ignores those filters there, so the controls have
// to go too or they invite setting a filter that does nothing.
results.certHidesTypeLienAssessed = [
  ledgerPages.certificate.typeHidden,
  ledgerPages.certificate.lienHidden,
  ledgerPages.certificate.assessedHidden
];
results.auctionKeepsTypeLienAssessed = [
  ledgerPages.auction.typeHidden,
  ledgerPages.auction.lienHidden,
  ledgerPages.auction.assessedHidden
];
// Archive is auction-only - isPastDue() is false for everything else, so on
// the other two the toggle could only ever produce an empty page.
results.archiveRowHiddenPerLedger = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].archiveRowHidden);
results.archiveRowVisuallyHiddenPerLedger = ['auction', 'laft', 'certificate'].map(k => ledgerPages[k].archiveRowVisuallyHidden);

// --- the basemap is a map, not a silhouette ---
// fl-counties.svg used to be 67 county paths and nothing else, which is why
// Florida read as a grey smudge on a white page. It now ships the water, the
// three neighbouring states and the orientation labels. All of it is
// same-origin static geometry - if any of these counts go to zero, either
// the basemap was regenerated without them or something is fetching the old
// file.
// Earlier sections leave a county selected, which would reduce the rail to
// one row and prove nothing about ranking. #countyQuick is the Auctions
// page's own quick-select and doesn't touch the Map page's independent
// #mapCountySelect (already back to "ALL" from the earlier Map section's
// #exploreMapReset click) - reset here anyway so the Auctions page itself
// isn't left county-filtered for whatever runs after this section.
await page.selectOption('#countyQuick', 'ALL');
await page.waitForTimeout(300);
// Phase 54: Map is its own top-level page (#pageMap) again - the nav bar is
// still the only entry point into it, and it reaches the exact same
// explore.js view this section exercises.
await page.click('.nav-bottom-item[data-page="map"]');
await page.waitForTimeout(700);
results.basemapLayers = await page.evaluate(() => {
  const svg = document.querySelector('#exploreMapCanvas svg');
  if (!svg) return 'no svg';
  return [
    svg.querySelectorAll('.map-sea').length,
    svg.querySelectorAll('.neighbor-land').length,
    svg.querySelectorAll('.map-context text').length,
    svg.querySelectorAll('path[data-county]').length
  ].join(',');
});
// The projection is pinned to the fit's own 1000x960 basis, so the basemap
// can be reframed without moving a single pin. This is the frame it was
// reframed TO - if it changes again, projectLatLng has to be re-checked.
results.basemapViewBox = await page.getAttribute('#exploreMapCanvas svg', 'viewBox');

// --- the county rail ---
// Bubbles cannot be ranked by eye: an 8-property county and a 12-property
// one are circles of almost the same size. The rail is the ranking, and it
// fills the dead space Florida's nearly-square outline leaves beside a
// wide map.
// Deliberately structural rather than a fixed list of counties: whatever
// filters earlier sections have left set, the rail must hold exactly one row
// per county the map is drawing a bubble for, and the counts must agree with
// the bubbles. Pinning the actual county names here would just re-assert the
// fixture and would break every time an unrelated section changed a filter.
results.railMatchesBubbles = await page.evaluate(() => {
  const rail = [...document.querySelectorAll('#exploreMapRail .rail-row')]
    .map(r => r.querySelector('.rail-name').textContent.trim() + ':' + r.querySelector('.rail-n').textContent.trim())
    .sort();
  const bubbles = [...document.querySelectorAll('#exploreMapCanvas .cluster-bubble')]
    .map(g => g.dataset.county + ':' + g.querySelector('text').textContent.trim())
    .sort();
  return rail.length > 0 && JSON.stringify(rail) === JSON.stringify(bubbles);
});
results.railIsSortedDescending = await page.evaluate(() => {
  const n = [...document.querySelectorAll('#exploreMapRail .rail-n')].map(e => +e.textContent);
  return n.every((v, i) => i === 0 || n[i - 1] >= v);
});
// Zoomed into one county the rail would be a list of that one county, and
// the strip of property cards under the map is already the better list.
await page.click('.cluster-bubble circle');
await page.waitForTimeout(1100);
results.railHiddenWhenZoomed = await page.locator('#exploreMapRail').isHidden();
// Scoped to the explore canvas on purpose (harmless now that #mapHost's
// standalone-page clone of this same basemap is gone with Phase 53, but
// there is no reason for this query to stop being explicit about which
// map it means).
results.contextLabelsHiddenWhenZoomed = await page.evaluate(() => {
  const g = document.querySelector('#exploreMapCanvas .map-context');
  return !!g && getComputedStyle(g).display === 'none';
});
await page.click('#exploreZoomOut');
await page.waitForTimeout(1100);
await openListPage(page);   // the phone bar's ledger entry (2026-10-29)
await page.waitForTimeout(400);

// --- the header is the logo and the title, and nothing else ---
// The eyebrow ("FIELD LEDGER - N COUNTIES TRACKED"), the tagline and the
// "Data updated" line are all out of the masthead. Asserting they are absent
// FROM THE MASTHEAD specifically, not from the page - #generatedAt still
// exists, it moved into Terms & disclaimer.
results.mastheadLeftovers = await page.evaluate(() => {
  const m = document.querySelector('.masthead');
  if (!m) return 'no masthead';
  return ['#eyebrow', '.tagline', '#generatedAt'].filter(sel => m.querySelector(sel)).join(',');
});
// The header is one bar: the sticky .topbar, holding the brand and the
// account badge. The masthead below it is now just the dark ground the tabs
// and chips sit on - if the brand or the badge ever reappears in it, that is
// the old two-tier header creeping back.
results.topbarHasBrandAndAccount = await page.evaluate(() => {
  const t = document.querySelector('.topbar');
  return !!(t && t.querySelector('.brand-name') && t.querySelector('#accountBtn'));
});
results.mastheadHasNoBrandOrAccount = await page.evaluate(() => {
  const m = document.querySelector('.masthead');
  if (!m) return 'no masthead';
  return ['.brand-lockup', '.brand-name', '#accountBtn'].filter(sel => m.querySelector(sel)).join(',');
});
// The sync time is not deleted, just relocated to where provenance is
// discussed - and it still carries the stale warning when the data is behind.
results.generatedLivesInTerms = await page.evaluate(() =>
  !!document.querySelector('#termsModal #generatedAt'));

// --- card status edges replace the per-county freshness badge ---
// Every card carries exactly one status, never two - the precedence in
// cardStatus() (closed > stale > active) has to actually resolve, not stack.
results.cardsWithoutExactlyOneStatus = await page.evaluate(() =>
  [...document.querySelectorAll('.prop-card')].filter(el => {
    const n = ['status-active', 'status-stale', 'status-closed'].filter(c => el.classList.contains(c)).length;
    return n !== 1;
  }).length);
results.cardsOnScreenForThatCheck = (await page.locator('.prop-card').count()) > 0;
// Every fixture row's updated_at is weeks behind its fixed "today", so the
// whole list should read as not-synced-recently. If this ever comes back 0,
// isRowStale() has stopped working rather than the data having improved.
results.staleCardsPresent = (await page.locator('.prop-card.status-stale').count()) > 0;
// And there is a key for the colours where the list starts.
results.legendSwatchCount = await page.locator('.ledger-legend .lgd').count();

// A ledger URL is a real entry point, not just a label the app writes after
// the fact: a cold load on #/certificates must come up on Certificates.
// A real cold load - a fresh page - not a goto on the page above: that page
// is already on index.html, so a hash-only goto is a same-document
// navigation (the Phase 58 note further down explains why that never
// exercises a cold start). It also hung CI on this branch: the page above
// has opened a geocoded row's full page (p5 / p12 carry coordinates since
// Phase 67), whose GIS card attaches two lazy OpenStreetMap iframes and
// detaches them on the next render. On Playwright's headless-shell build
// the second, never-navigated frame never reports "networkidle", so
// Playwright drops the flag on the main frame while the frames exist and,
// with no further request to restart its idle timer, never restores it -
// the next same-document goto with waitUntil: 'networkidle' then waits the
// full 30 s (main never hit this: its fixture has no geocoded row). The
// full Chromium build the sandbox suite runs on does not reproduce it.
const certColdPage = await newPage({ viewport: { width: 390, height: 844 } });
await certColdPage.goto(BASE_URL + '#/certificates', { waitUntil: 'networkidle' });
await certColdPage.waitForTimeout(1200);
results.deepLinkLandsOnCertificates = await certColdPage.locator('.ledger-tab[data-ledger="certificate"]').evaluate(el => el.classList.contains('on'));
results.deepLinkHeading = ((await certColdPage.locator('.ledger-head h2').textContent()) || '').trim();
await certColdPage.close();

// The badge is now gone for EVERYONE, admin included - it was a number
// nobody acted on, repeated once per county down the page. Checking the
// admin view too, because that is the one place it survived last time.
await page.goto(BASE_URL + '?profile=admin' + '#/auctions', { waitUntil: 'networkidle' });
await page.waitForTimeout(1400);
results.freshnessBadgesForAdmin = await page.locator('.freshness-badge').count();

// --- Desktop-width layout check (>=1024px breakpoint) ---
// Everything above ran at the 390x844 mobile viewport, where the three
// ledgers deliberately look identical (a single-column list) - the whole
// point of the CSS in this phase only exists at desktop widths. Rather than
// trust the stylesheet by reading selectors, read the actual computed
// layout the browser produces, the same way the earlier flexbox
// min-size-0 bug was only caught by checking getComputedStyle for real
// instead of assuming the rule fired.
await page.setViewportSize({ width: 1280, height: 900 });
await page.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await page.waitForTimeout(600);
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
results.desktopAuctionListSingleColumn = await page.locator('.prop-list').first().evaluate(el =>
  getComputedStyle(el).gridTemplateColumns.trim().split(' ').length === 1);
await page.locator('.prop-card').first().locator('.detail-btn').first().click();
await page.waitForTimeout(300);
// Remediation (2026-10-10): one detail surface per width. On the List at a
// desktop width the property opens in the side panel ONLY - the modal stays
// hidden, so the same property is never shown twice.
results.desktopViewdetailsSingleSurface = {
  modalHidden: await page.locator('#detailModal').evaluate(el => el.hidden),
  panelShows: await page.locator('#detailPanel .calc-drawer').count() > 0,
  hashNamesProperty: /^#\/auctions\/\w+$/.test(await page.evaluate(() => location.hash))
};

// Historical note: when a property opened in both surfaces at once, the modal
// overlay swallowed clicks on the panel, so the modal had to be closed first.
// the modal is a fixed-position overlay that sits on top of #detailPanel in
// the stacking order, so its own subtree intercepts every pointer event
// over the panel (Playwright confirmed this concretely - a click on the
// panel's calc-drawer <summary> kept getting swallowed by #detailModalInner
// until the modal was closed first). This is normal overlay behavior, not a
// defect: a real user can't interact with anything the modal is covering
// either, they'd close it first too.

// Phase 20: the SAME viewdetails click above also called selectProperty(p),
// which renders this property's own copy of detailHtml(p) - complete with
// its own #calcNetResult/#calcMaxBidResult pair - into #detailPanel, the
// persistent desktop panel that's visible at this >=1024px width (CSS-hides
// it below that width, but it's still present and populated in the DOM at
// every width - see the mobile-viewport calculator block above, which
// exercises the #detailModalInner copy). This checks the panel surface
// independently of the modal: its own calculator drawer opens, accepts its
// own repair/lien-buffer input, and its own result elements update -
// proving the Phase 20 fix (scoping the input handler's DOM lookup to the
// specific drawer being edited, via drawer.querySelector instead of a bare
// document.getElementById) works for BOTH places detailHtml(p) can be
// rendered at once, not just the modal.
results.detailPanelCalcDrawerPresent = await page.locator('#detailPanel .calc-drawer').count();
await page.click('#detailPanel .calc-drawer summary');
await page.waitForTimeout(150);
results.detailPanelCalcInitialMaxBid = (await page.locator('#detailPanel #calcMaxBidResult').textContent() || '').trim();
results.detailPanelCalcInitialNet = (await page.locator('#detailPanel #calcNetResult').textContent() || '').trim();
await page.fill('#detailPanel .calc-drawer input[data-calc-field="repair"]', '5000');
await page.fill('#detailPanel .calc-drawer input[data-calc-field="muni"]', '1000');
await page.waitForTimeout(150);
results.detailPanelCalcNetAfterInput = (await page.locator('#detailPanel #calcNetResult').textContent() || '').trim();
results.detailPanelCalcMaxBidAfterInput = (await page.locator('#detailPanel #calcMaxBidResult').textContent() || '').trim();

await clickLedger(page, 'laft');
await page.waitForTimeout(400);
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
results.desktopLaftListIsMultiColumn = await page.locator('.prop-list').first().evaluate(el =>
  getComputedStyle(el).gridTemplateColumns.trim().split(' ').length > 1);

await clickLedger(page, 'certificate');
await page.waitForTimeout(400);
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
results.desktopCertListSingleColumn = await page.locator('.prop-list').first().evaluate(el =>
  getComputedStyle(el).gridTemplateColumns.trim().split(' ').length === 1);
// A row: flex, or (identity redesign, 2026-10-05) a grid with the instrument
// on the left and its figures in a second column.
results.desktopCertCardIsRow = await page.locator('.cert-card').first().evaluate(el => {
  const cs = getComputedStyle(el);
  return cs.display === 'flex' || (cs.display === 'grid' && cs.gridTemplateColumns.trim().split(/\s+/).length >= 2);
});

// ============================================================
// Phase 34: state-aware external links. fallbackZillowUrl()/
// fallbackStreetviewUrl() (app.js) used to hardcode "County, FL" for every
// property's search-link fallback regardless of its actual state - wrong
// for Texas. Fixture row "ptx1" (state: "TX", no url_zillow/url_streetview,
// no lat/long) forces both fallback builders to run for a real TX row, so
// this actually exercises the fix rather than just re-asserting the FL
// fixture (which would pass either way). Navigates to tx.html - a separate
// static entry point, not a route change - reusing the same mocked stub.
// ============================================================
const TX_BASE_URL = BASE_URL.replace(/index\.html$/, 'tx.html');
await page.goto(TX_BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await page.waitForTimeout(500);
// Auction cards are grouped by county+date inside collapsed <details>
// (state.expandedCounties starts empty, same as the FL phases above) -
// ptx1's card exists in the DOM but isn't click-visible until its group is
// expanded.
if ((await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
const txCard = page.locator('.prop-card[data-pid="ptx1"]');
// ptx1 has neither url_streetview nor url_zillow (both null in the
// fixture), so both are fallback/"estimated" links - the detail modal's
// link labels should say so, and its harvester_source ("tx_lgbs") should
// surface as the provenance line's data-source text.
await txCard.locator('.detail-btn').click();
await page.waitForTimeout(300);
results.txDetailLinksText = (await page.locator('#detailModalInner .detail-links').textContent()) || '';
results.txDetailProvenanceText = ((await page.locator('#detailModalInner .detail-provenance').textContent()) || '').trim();
// Launch-readiness honesty pass: the Texas page must not carry Florida fee or
// statute copy, or the Florida-only filter-match / quiet-title toggles.
{
  const txHtml = await page.content();
  results.txNoFloridaStatuteCopy = !/197\.502|197\.542|doc stamps|documentary stamps/i.test(await page.locator('footer, #termsModal').allTextContents().then(t => t.join(' ')));
  results.txNoFilterMatchToggle = (await page.locator('#topOnly').count()) === 0 && (await page.locator('#qtToggle').count()) === 0;
}

// Phase 36: fees(p) (app.js) used to apply Florida's statutory fee formula
// (doc stamps, recording fee, homestead surcharge under FS 197.502(6)(c))
// to every property regardless of state, including Texas rows - producing
// Florida-law dollar figures on Texas properties. Reusing the same open
// ptx1 detail modal above (bid: 5000, a published bid, so the old code
// would have shown a "Fees" stat and a calculator drawer here) to confirm
// both are now correctly absent for a non-FL row, and that the assessed-
// value stat is labeled through assessedSourceLabel() (Phase 14A) rather
// than the hardcoded FL label a second, unguarded call site used to push.
const txStatLabels = (await page.locator('#detailModalInner .detail-stat-label').allTextContents())
  .map(s => s.replace(/\s+/g, ' ').trim());
results.txDetailHasFeesStat = txStatLabels.some(l => l.startsWith('Fees'));
results.txDetailHasCalcDrawer = await page.locator('#detailModalInner .calc-drawer').count();
results.txDetailAssessedLabel = txStatLabels.find(l => l.includes('Assessed') || l.includes('CAD') || l.includes('Adjudged')) || '';

// ============================================================
// Phase 72: the auction link says what it is (url_auction_kind, read from
// the row - migration 013), and Texas rows only link where a verified URL
// exists. ptx1 is an LGBS auction row: no URL, "Auction link not published",
// no anchor, and the gap named in the summary's Missing list. ptx2 is a
// RealAuction row: the county's sale-date listing, labelled as such, with
// the exact host + MM/DD/YYYY AuctionDate the harvester fetched, and never
// worded as a property page. ptx5 has no URL (host not on the verified
// roster): no link. ptx4's sale date has passed: no current link. ptx3/ptx6
// are LGBS struck-off / future-sale rows: resale wording, no link.
// ============================================================
// Essentials-first (2026-10-25): an Available card carries "How to acquire",
// not a list link, so a card scope may have none - recorded as nulls.
const txAuctionLinkOf = async scope => (await scope.locator('.cta-btn, .auction-link-none, .detail-cta').count()) === 0 ? { text: null, kind: null, anchors: 0 } : ({
  text: ((await scope.locator('.cta-btn, .auction-link-none, .detail-cta').first().textContent()) || '').replace(/\s+/g, ' ').trim(),
  kind: await scope.locator('[data-auction-link]').first().getAttribute('data-auction-link'),
  anchors: await scope.locator('a.cta-btn, a.detail-cta').count()
});
// Labels that carry a fixture-relative sale date are checked as their own
// RegExp-matched string; the kind/anchor pair stays an exact object.
const splitLinkText = key => { results[key + 'Text'] = results[key].text; results[key] = { kind: results[key].kind, anchors: results[key].anchors }; };
// The ptx1 modal is still open from the checks above.
results.txLgbsDetailLink = await txAuctionLinkOf(page.locator('#detailModalInner'));
results.txLgbsDetailGapsNameTheLink = ((await page.locator('#detailModalInner .decision-card .dec-gaps').textContent()) || '').includes('Auction link not published');
// The full page's "When" cell carries the vendor's raw status verbatim.
results.txLgbsDetailWhen = ((await page.locator('#detailModalInner .dossier-status .source-status-raw').first().textContent()) || '').replace(/\s+/g, ' ').trim();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
results.txLgbsCardLink = await txAuctionLinkOf(txCard);
results.txLgbsCardKicker = ((await txCard.locator('.kicker-phase').textContent()) || '').trim();
const txRaCard = page.locator('.prop-card[data-pid="ptx2"]');
results.txRaCardLink = await txAuctionLinkOf(txRaCard);
results.txRaCardHref = await txRaCard.locator('a.cta-btn').getAttribute('href');
results.txRaCardScopeNote = ((await txRaCard.locator('a.cta-btn').getAttribute('title')) || '').includes('not a page for this property alone');
results.txRaCardLabelNotPropertySpecific = !/property|bid on/i.test(results.txRaCardLink.text);
splitLinkText('txRaCardLink');
await txRaCard.locator('.detail-btn').click();
await page.waitForTimeout(300);
results.txRaDetailLink = await txAuctionLinkOf(page.locator('#detailModalInner'));
splitLinkText('txRaDetailLink');
results.txRaDetailHref = await page.locator('#detailModalInner a.detail-cta').getAttribute('href');
results.txRaDetailHrefMatchesCard = results.txRaDetailHref === results.txRaCardHref;
results.txRaDetailProvenanceText = ((await page.locator('#detailModalInner .detail-provenance, #detailModalInner .provenance-card').first().textContent()) || '').replace(/\s+/g, ' ').trim();
await page.keyboard.press('Escape');
await page.waitForTimeout(300);
results.txRaNoHostCardLink = await txAuctionLinkOf(page.locator('.prop-card[data-pid="ptx5"]'));
// The RPC row itself carries the kind and the raw status - the UI reads
// them, it does not derive them.
results.txRpcRowsExposeKindAndStatus = await page.evaluate(() => {
  const rows = (window.__tdwLastRender && window.__tdwLastRender.rows) || [];
  const ra = rows.find(r => r.id === 'ptx2'), lg = rows.find(r => r.id === 'ptx1');
  return !!ra && ra.url_auction_kind === 'sale' && !!lg && lg.tx_sale_status === 'Scheduled for Online Auction' && lg.url_auction == null;
});
// CSV on the Texas auctions ledger: the URL column says what it holds, the
// kind travels beside it, and LGBS rows export an empty URL, not a guess.
{
  const txDownloadPromise = page.waitForEvent('download');
  await clickInFilters(page, '#exportCsvBtn');
  const txDownload = await txDownloadPromise;
  const csvText = fs.readFileSync(await txDownload.path(), 'utf8');
  const parseCsvLine = line => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q) { if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
      else if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
    out.push(cur); return out;
  };
  const lines = csvText.split('\r\n').filter(Boolean);
  const hdr = parseCsvLine(lines[0]);
  const iCase = hdr.indexOf('Case/Account #'), iUrl = hdr.indexOf('Auction Listing URL'), iKind = hdr.indexOf('Auction URL Type'), iStatus = hdr.indexOf('TX Sale Status');
  const rowsByCase = Object.fromEntries(lines.slice(1).map(parseCsvLine).map(c => [c[iCase], c]));
  results.txCsvHeadersPresent = iUrl > 0 && iKind === iUrl + 1 && iStatus > 0 && !hdr.includes('Auction/LAFT Listing');
  results.txCsvRealauctionRow = rowsByCase['9377-0051-0100'] ? [rowsByCase['9377-0051-0100'][iUrl] === results.txRaCardHref, rowsByCase['9377-0051-0100'][iKind]] : null;
  results.txCsvLgbsRow = rowsByCase['TX-1'] ? [rowsByCase['TX-1'][iUrl], rowsByCase['TX-1'][iKind], rowsByCase['TX-1'][iStatus]] : null;
}
// Struck-off / future-sale LGBS rows live on the laft ledger.
await clickLedger(page, 'laft');
await page.waitForTimeout(200);
if ((await page.locator('#expandAllBtn').count()) && (await page.locator('#expandAllBtn').isVisible()) && (await page.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await page.click('#expandAllBtn');
  await page.waitForTimeout(200);
}
results.txStruckOffKicker = ((await page.locator('.prop-card[data-pid="ptx3"] .kicker-phase').textContent()) || '').trim();
results.txStruckOffLink = await txAuctionLinkOf(page.locator('.prop-card[data-pid="ptx3"]'));
results.txFutureSaleKicker = ((await page.locator('.prop-card[data-pid="ptx6"] .kicker-phase').textContent()) || '').trim();
results.txFutureSaleLink = await txAuctionLinkOf(page.locator('.prop-card[data-pid="ptx6"]'));
await clickLedger(page, 'auction');
await page.waitForTimeout(200);
// A RealAuction row whose sale date has passed is excluded from the live
// list (isPastDue), so it is reached the way a saved link would reach it: a
// cold load of its own property page.
{
  const pastPage = await newPage({ viewport: { width: 390, height: 844 } });
  await pastPage.goto(TX_BASE_URL + '#/auctions/ptx4', { waitUntil: 'networkidle' });
  await pastPage.waitForTimeout(800);
  results.txRaPastDetailVisible = await pastPage.locator('#detailModal').isVisible();
  results.txRaPastDetailLink = await txAuctionLinkOf(pastPage.locator('#detailModalInner'));
  splitLinkText('txRaPastDetailLink');
  await pastPage.close();
}

// Phase 67: the same state cue on the Texas page, reached the way a user
// would - a cold load of tx.html#map (a fresh page, not a same-document
// hash change, per the Phase 58 note below) - so the Map page itself, its
// "Map · Texas" title and the 254-county Texas outline are all asserted on
// the deployed-shape entry point, not inferred from the Florida page.
const txMapPage = await newPage({ viewport: { width: 1280, height: 900 } });
await txMapPage.goto(TX_BASE_URL + '#map', { waitUntil: 'networkidle' });
await txMapPage.waitForTimeout(600);
results.txMapPageVisibleOnColdLoad = await txMapPage.locator('#pageMap').isVisible();
results.txMapContextTexas = await mapSelectionText(txMapPage);
results.txMapStateValue = await txMapPage.locator('#stateSelect').inputValue();
results.txMapPathCount = await txMapPage.locator('#exploreMapCanvas path[data-county]').count();
await txMapPage.close();

// ============================================================
// Phase 58: property deep-linking. openDetail() (app.js) writes
// "#/<ledger-slug>/<id>" via history.replaceState onto the SAME history
// entry pushBackLayer() already creates (never a second entry, so Android
// back-button behavior is untouched), so that coming back to the app -
// even after a full cold reload, e.g. a mobile OS evicting the
// backgrounded PWA tab after the user tapped an outbound target="_blank"
// link - reopens the exact same property card. Simulated with a brand-new
// page/context navigated straight at the captured URL: a page.goto() that
// only changes the current document's fragment is a same-document
// navigation in real browsers (same as clicking an in-page anchor) and
// would NOT exercise the cold-start reopen path at all, so this uses two
// separate browser.newPage() contexts (each gets its own isolated storage)
// rather than reusing the page above.
// ============================================================
const dlPage1 = await newPage({ viewport: { width: 390, height: 844 } });
dlPage1.on('dialog', d => d.accept());
await dlPage1.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await dlPage1.waitForTimeout(500);
await dlPage1.waitForTimeout(150);
if ((await dlPage1.locator('#expandAllBtn').isVisible()) && (await dlPage1.locator('#expandAllBtn').textContent()) === 'Expand all') {
  await dlPage1.click('#expandAllBtn');
  await dlPage1.waitForTimeout(150);
}
const dlPid = await dlPage1.locator('.prop-card[data-pid]').first().getAttribute('data-pid');
await dlPage1.locator('.detail-btn[data-action="viewdetails"]').first().click();
await dlPage1.waitForTimeout(300);
const dlHash = await dlPage1.evaluate(() => location.hash);
results.deepLinkHashHasPid = dlHash.includes('/' + dlPid);
const dlAddress1 = ((await dlPage1.locator('#detailModalInner .detail-address').textContent()) || '').trim();
await dlPage1.close();

const dlPage2 = await newPage({ viewport: { width: 390, height: 844 } });
dlPage2.on('dialog', d => d.accept());
await dlPage2.goto(BASE_URL + dlHash, { waitUntil: 'networkidle' });
await dlPage2.waitForTimeout(1000);
results.deepLinkModalVisibleOnColdStart = await dlPage2.locator('#detailModal').isVisible();
const dlAddress2 = ((await dlPage2.locator('#detailModalInner .detail-address').textContent()) || '').trim();
// Real content-equality check (not just "a modal appeared") - the cold
// start has to reopen the SAME property, not just any property.
results.deepLinkAddressMatchesAcrossColdStart = dlAddress1.length > 0 && dlAddress1 === dlAddress2;

// Back from a cold-started deep link should close the modal and land on
// the bare ledger hash - not leave the app, and not leave the pid behind.
await dlPage2.goBack();
await dlPage2.waitForTimeout(400);
results.deepLinkModalHiddenAfterBack = await dlPage2.locator('#detailModal').isVisible();
results.deepLinkHashClearedAfterBack = !(await dlPage2.evaluate(() => location.hash)).includes('/' + dlPid);
await dlPage2.close();

// --- Phase 66: photo states, card disclosure, and "Show on the Map page" ---
// A fresh page so this block owns its own state: nothing hidden, nothing
// filtered, no modal open. p6 (77 Pine Ct) is the fixture's one row WITH a
// photo (a labelled placard, not a real Street View still); p3 (3 Oak Ave,
// Lands Available) carries photo_url '' = checked, no coverage; p1 (1 Main
// St) has no photo_url at all = not checked yet.
const p66 = await newPage({ viewport: { width: 390, height: 844 } });
p66.on('pageerror', e => errors.push('pageerror: ' + e.message));
p66.on('console', msg => { if (msg.type() === 'error') errors.push('console.error: ' + msg.text()); });
await p66.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await p66.waitForTimeout(500);
if ((await p66.locator('#expandAllBtn').isVisible()) && (await p66.locator('#expandAllBtn').textContent()) === 'Expand all') { await p66.click('#expandAllBtn'); await p66.waitForTimeout(200); }
const p6Card = p66.locator('.prop-card:has-text("77 Pine Ct")').first();
results.photoCardHasPhoto = await p6Card.locator('.prop-card-photo.has-photo img').count();
results.photoCardCaption = ((await p6Card.locator('.photo-caption').textContent()) || '').trim();
// The banner is capped so the address and both headline figures still sit
// on the first phone screen under it.
results.photoCardBannerHeightCapped = await p6Card.locator('.prop-card-photo.has-photo').evaluate(el => { const r = el.getBoundingClientRect(); return r.width > 0 && Math.abs(r.width / r.height - 4 / 3) < 0.05; });
// Phase 67: the placeholder names both absences (photo state, then the
// location state) in two spans - read the photo one here.
// 2026-10-27: a record with no coordinates shows the location panel (what is
// not known + one official lookup link) instead of the photo-state captions.
results.photoNotCheckedText = ((await p66.locator('.prop-card:has-text("1 Main St") .prop-card-photo.loc-panel .loc-main').first().textContent()) || '').trim();
results.placeholderLocationText = await p66.locator('.prop-card:has-text("1 Main St") .prop-card-photo.loc-panel .loc-link').first().evaluate(a => ({ text: a.textContent.trim(), https: a.href.startsWith('https://'), newTab: a.target === '_blank' })).catch(() => null);
// No horizontal overflow at phone width, and the icon buttons have a real hit area.
results.noHorizontalOverflowMobile = await p66.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
results.iconBtnHitAreaMobile = await p66.locator('.prop-card .icon-btn').first().evaluate(el => { const r = el.getBoundingClientRect(); return r.width >= 32 && r.height >= 32; });
await clickLedger(p66, 'laft');
await p66.waitForTimeout(200);
if ((await p66.locator('#expandAllBtn').isVisible()) && (await p66.locator('#expandAllBtn').textContent()) === 'Expand all') { await p66.click('#expandAllBtn'); await p66.waitForTimeout(200); }
results.photoNoCoverageText = ((await p66.locator('.prop-card:has-text("3 Oak Ave") .prop-card-photo.loc-panel .loc-main').first().textContent()) || '').trim();
await clickLedger(p66, 'auction');
await p66.waitForTimeout(200);
if ((await p66.locator('#expandAllBtn').isVisible()) && (await p66.locator('#expandAllBtn').textContent()) === 'Expand all') { await p66.click('#expandAllBtn'); await p66.waitForTimeout(200); }
// Full page -> "Show county on the Map page": modal closes, Map page opens
// filtered to Alachua, and p1 is the selected property there (strip card
// .sel + preview open on it). p1 has no coordinates, so no pin is expected.
await p66.locator('.prop-card:has-text("1 Main St") .detail-btn[data-action="viewdetails"]').first().click();
await p66.waitForTimeout(200);
// On a phone the GIS card sits in the closed "Property, history, risk..." disclosure; open it as a reader would.
await p66.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }));
await p66.click('#detailModalInner .show-on-map-btn');
await p66.waitForTimeout(900); // county zoom tween + redraw
results.showOnMapClosesModal = await p66.locator('#detailModal').isHidden();
results.showOnMapOpensMapPage = await p66.locator('#pageMap').isVisible();
results.showOnMapCountySelect = await p66.locator('#mapCountySelect').inputValue();
results.showOnMapCanvasZoomed = await p66.locator('#exploreMapCanvas').evaluate(el => el.classList.contains('zoomed'));
results.showOnMapPreviewVisible = await p66.locator('#explorePreview').isVisible();
results.showOnMapPreviewTitle = ((await p66.locator('#explorePreview .preview-title').textContent()) || '').trim();
results.showOnMapStripSelCount = await p66.locator('#exploreStrip .strip-card.sel').count();
await p66.close();

// --- Phase 67: the map workspace, pin selection, imagery hierarchy ---
// Desktop first: the Map page is [toolbar] over [stage | side panel]; the
// stage has real height and the outline map fills it; the strip is a
// vertical list in the panel; a geocoded row (p5, Charlotte) gets a real
// pin whose click selects it everywhere (pin .sel + halo, strip .sel, the
// preview with its coordinates) and tells the other basemaps
// (tdw:mapselection). Closing clears every one of those.
const p67d = await newPage({ viewport: { width: 1400, height: 900 } });
p67d.on('pageerror', e => errors.push('pageerror: ' + e.message));
p67d.on('console', msg => { if (msg.type() === 'error') errors.push('console.error: ' + msg.text()); });
await p67d.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await p67d.waitForTimeout(500);
await p67d.evaluate(() => { window.__selEvents = []; window.addEventListener('tdw:mapselection', e => window.__selEvents.push(e.detail)); });
await p67d.click('.nav-item[data-page="map"]');
await p67d.waitForTimeout(600);
results.mapToolbarHoldsBasemapToggle = await p67d.locator('#mapToolbar #mapStyleToggle').count();
results.mapWorkspaceTwoColumns = await p67d.locator('#mapWorkspace').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length === 2);
results.mapStageTallDesktop = await p67d.locator('#mapStage .explore-map-stage').evaluate(el => el.getBoundingClientRect().height >= 500);
results.mapSvgFillsStageHeight = await p67d.locator('#exploreMapCanvas svg').evaluate(el => { const s = el.getBoundingClientRect().height, st = el.closest('.explore-map-stage').getBoundingClientRect().height; return s >= st * 0.95; });
results.mapSidePanelVisible = await p67d.locator('#mapSidePanel').isVisible();
results.mapImageryToggleHiddenOnOutline = await p67d.locator('#mapImageryToggle').isHidden();
results.mapOldCardHeadGone = await p67d.locator('#pageMap .explore-map-head').count();
await p67d.selectOption('#mapCountySelect', 'Charlotte');
await p67d.waitForTimeout(700);
results.charlottePinCount = await p67d.locator('#exploreMapCanvas .map-pin').count();
results.stripVerticalOnDesktop = await p67d.locator('#exploreStrip .strip-rail').evaluate(el => getComputedStyle(el).flexDirection === 'column');
results.stripInSidePanel = await p67d.locator('#mapSidePanel #exploreStrip').count();
await p67d.locator('#exploreMapCanvas .map-pin[data-pid="p5"]').click({ force: true });
await p67d.waitForTimeout(300);
results.pinClickPreviewTitle = ((await p67d.locator('#explorePreview .preview-title').textContent()) || '').trim();
// Map peek card (2026-10-29): the preview floats over the map stage (bottom-
// left) instead of the top of the side panel, so the strip list stays on
// screen - pinClickPreviewInSidePanel is now 0 (pinned below with a note).
results.pinClickPreviewInSidePanel = await p67d.locator('#mapSidePanel #explorePreview').count();
results.pinClickPinSel = await p67d.locator('#exploreMapCanvas .map-pin.sel').count();
results.pinClickHalo = await p67d.locator('#exploreMapCanvas .map-pin.sel .pin-halo').count();
results.pinClickStripSel = await p67d.locator('#exploreStrip .strip-card.sel[data-pid="p5"]').count();
// The peek card replaced the tall panel: kicker, coordinates, ids, flood and
// the "More" list moved to the full property page (all already there). These
// keys now read the card's new structure: the ledger chip + Status fact, the
// county locator's position claim, the amount under its own label, the
// value label, the fact labels (app.js previewFacts), and the absence of
// the moved rows.
results.previewKicker = await p67d.evaluate(() => (document.querySelector('#explorePreview .mp-ledger') || {}).textContent + ' · ' + (document.querySelector('#explorePreview .mp-fact.status dd') || {}).textContent);
results.previewCoords = ((await p67d.locator('#explorePreview .mp-locator-text').textContent()) || '').trim();
results.previewBid = ((await p67d.locator('#explorePreview .mp-fact.bid dd').textContent()) || '').trim();
results.previewValueLabel = ((await p67d.locator('#explorePreview .mp-fact.value dt').textContent()) || '').trim();
results.previewIds = await p67d.locator('#explorePreview .mp-fact dt').allTextContents();
results.previewFlood = (await p67d.locator('#explorePreview').textContent()).includes('Flood') ? 'on the card' : 'on the property page';
results.previewMoreClosed = (await p67d.locator('#explorePreview details, #explorePreview .pv-more, #explorePreview .pv-expand').count()) === 0;
// Phase 72: the same kind-driven auction link as the card and the full page
// (p5: a sale-date page, kind 'sale'). The peek card carries no link row of
// its own (it named every list "Auction link" - wrong for certificates and
// Available); the link is one tap away on the full property page.
await p67d.click('#explorePreview .preview-open');
await p67d.waitForTimeout(500);
const p67AuctionLink = p67d.locator('#detailModal a[data-auction-link]').first();
results.previewAuctionLinkText = ((await p67AuctionLink.textContent()) || '').trim();
results.previewAuctionLinkKind = await p67AuctionLink.getAttribute('data-auction-link');
results.previewAuctionLinkHref = await p67AuctionLink.getAttribute('href');
await p67d.keyboard.press('Escape');
await p67d.waitForTimeout(400);
results.selectionEventPid = await p67d.evaluate(() => { const e = window.__selEvents; return e.length ? e[e.length - 1].pid : null; });
results.selectionEventHasCoords = await p67d.evaluate(() => { const e = window.__selEvents; const d = e[e.length - 1]; return !!d && typeof d.lat === 'number' && typeof d.lng === 'number'; });
// Close via the preview's own close button: pin highlight, strip highlight
// and the cross-basemap selection all clear together; the map stays zoomed.
await p67d.click('#explorePreview .preview-close');
await p67d.waitForTimeout(250);
results.previewHiddenAfterClose = await p67d.locator('#explorePreview').isHidden();
results.pinSelClearedAfterClose = await p67d.locator('#exploreMapCanvas .map-pin.sel').count();
results.stripSelClearedAfterClose = await p67d.locator('#exploreStrip .strip-card.sel').count();
results.selectionEventClearedPid = await p67d.evaluate(() => { const e = window.__selEvents; return e.length ? e[e.length - 1].pid : 'none'; });
results.stillZoomedAfterClose = await p67d.locator('#exploreMapCanvas').evaluate(el => el.classList.contains('zoomed'));
// Switching properties: Brevard's p12 is the other geocoded row.
await p67d.selectOption('#mapCountySelect', 'Brevard');
await p67d.waitForTimeout(700);
await p67d.locator('#exploreMapCanvas .map-pin[data-pid="p12"]').click({ force: true });
await p67d.waitForTimeout(300);
results.switchPreviewTitle = ((await p67d.locator('#explorePreview .preview-title').textContent()) || '').trim();
results.switchPinSelPid = await p67d.locator('#exploreMapCanvas .map-pin.sel').getAttribute('data-pid');
// Imagery ladder, no key configured: a geocoded card gets the county
// context mini-map (rung 3), built from the app's own basemap once it
// scrolls into view; an un-geocoded card gets the two-part placeholder.
await openListPage(p67d);
await p67d.waitForTimeout(400);
if ((await p67d.locator('#expandAllBtn').isVisible()) && (await p67d.locator('#expandAllBtn').textContent()) === 'Expand all') { await p67d.click('#expandAllBtn'); await p67d.waitForTimeout(200); }
// One county selection (remediation 2026-10-10): the county picked on the Map
// is the List's county too, so Brevard is still selected here. Record it,
// then clear it so the Charlotte card below is on screen.
results.countySharedMapToList = await p67d.inputValue('#countyQuick');
await p67d.selectOption('#countyQuick', 'ALL');
await p67d.waitForTimeout(300);
const p5Vis = p67d.locator('.prop-card:has-text("500 Elm Way") .prop-card-photo');
results.geocodedCardVisualClass = await p5Vis.evaluate(el => el.classList.contains('minimap'));
await p5Vis.scrollIntoViewIfNeeded();
await p67d.waitForTimeout(600);
results.minimapHydrated = await p5Vis.locator('svg .mm-county').count();
results.minimapHasDot = await p5Vis.locator('svg .mm-dot').count();
results.minimapCaption = ((await p5Vis.locator('.photo-caption').textContent()) || '').trim();
results.minimapNeighborsDrawn = (await p5Vis.locator('svg .mm-neighbor').count()) > 0;
// The static-image URL builders (rung 2), checked without a key in the
// fixture: MapTiler is preferred, Google second, neither without coords.
// Coordinates are fixed to six decimals in the URL (26.934200), so the
// same row always yields the same URL - cacheable by the browser.
results.staticUrlMaptiler = await p67d.evaluate(() => { const r = window.__tdwImagery.staticImageUrl({ latitude: 26.9342, longitude: -82.0454 }, { maptilerKey: 'TESTKEY' }); return r && r.provider + '|' + /^https:\/\/api\.maptiler\.com\/maps\/hybrid\/static\/-82\.045400,26\.934200,17\/640x320\.png\?markers=-82\.045400,26\.934200,red&key=TESTKEY$/.test(r.url); });
results.staticUrlGoogle = await p67d.evaluate(() => { const r = window.__tdwImagery.staticImageUrl({ latitude: 26.9342, longitude: -82.0454 }, { googleMapsApiKey: 'GKEY' }); return r && r.provider + '|' + /^https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?center=26\.934200,-82\.045400&zoom=17&size=640x320&scale=2&maptype=hybrid&markers=color:red%7C26\.934200,-82\.045400&key=GKEY$/.test(r.url); });
// Google static imagery is admin-only (owner 2026-11-03); a customer gets null above.
results.staticUrlGoogleAdmin = await p67d.evaluate(() => { window.__tdwIsAdmin = true; const r = window.__tdwImagery.staticImageUrl({ latitude: 26.9342, longitude: -82.0454 }, { googleMapsApiKey: 'GKEY' }); window.__tdwIsAdmin = false; return r && r.provider + '|' + /^https:\/\/maps\.googleapis\.com\/maps\/api\/staticmap\?center=26\.934200,-82\.045400&zoom=17&size=640x320&scale=2&maptype=hybrid&markers=color:red%7C26\.934200,-82\.045400&key=GKEY$/.test(r.url); });
results.staticUrlPrefersMaptiler = await p67d.evaluate(() => window.__tdwImagery.staticImageUrl({ latitude: 1, longitude: 2 }, { googleMapsApiKey: 'G', maptilerKey: 'M' })?.provider ?? null);
results.staticUrlNoCoords = await p67d.evaluate(() => window.__tdwImagery.staticImageUrl({ latitude: null, longitude: -82 }, { maptilerKey: 'M' }));
results.staticUrlNoKey = await p67d.evaluate(() => window.__tdwImagery.staticImageUrl({ latitude: 1, longitude: 2 }, {}));
await p67d.close();

// Phone: the stage is still large, the preview is a sheet over the stage's
// lower edge (not over the list under the map), collapsed by default with
// a Details button that expands it, and nothing overflows sideways.
const p67m = await newPage({ viewport: { width: 360, height: 780 } });
p67m.on('pageerror', e => errors.push('pageerror: ' + e.message));
p67m.on('console', msg => { if (msg.type() === 'error') errors.push('console.error: ' + msg.text()); });
await p67m.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await p67m.waitForTimeout(500);
await p67m.click('.nav-bottom-item[data-page="map"]');
await p67m.waitForTimeout(600);
results.mapStageTallMobile = await p67m.locator('#mapStage .explore-map-stage').evaluate(el => el.getBoundingClientRect().height >= 320);
results.mapNoOverflowMobile = await p67m.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
await p67m.selectOption('#mapCountySelect', 'Charlotte');
await p67m.waitForTimeout(700);
await p67m.locator('#exploreMapCanvas .map-pin[data-pid="p5"]').click({ force: true });
await p67m.waitForTimeout(300);
results.mobilePreviewInStage = await p67m.locator('#mapStage .explore-map-stage > #explorePreview').count();
// Map peek card (2026-10-29): the phone sheet has no collapsed / expanded
// states any more - one fixed-height sheet with the picture and "Open
// property" on it. These keys now check that: no expand state and no old
// body (Collapsed / BodyHiddenCollapsed), under half the stage, the picture
// never collapsed to 0px (Expanded) and the open button on screen
// (BodyVisibleExpanded).
results.mobilePreviewCollapsed = await p67m.locator('#explorePreview').evaluate(el => !el.classList.contains('expanded') && !el.querySelector('.pv-expand'));
results.mobilePreviewBodyHiddenCollapsed = await p67m.locator('#explorePreview .pv-body').isHidden();
results.mobilePreviewCoversLessThanHalfStage = await p67m.locator('#explorePreview').evaluate(el => el.getBoundingClientRect().height < el.closest('.explore-map-stage').getBoundingClientRect().height * 0.5);
results.mobilePreviewExpanded = await p67m.locator('#explorePreview .mp-media').evaluate(el => el.getBoundingClientRect().height > 60);
results.mobilePreviewBodyVisibleExpanded = await p67m.locator('#explorePreview .preview-open').isVisible();
results.mobileStripStillReachable = await p67m.locator('#exploreStrip .strip-card').first().isVisible();
results.mapNoOverflowMobileSelected = await p67m.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1);
await p67m.close();

// ==================== SaaS hardening (2026-09-29) ====================
// Account lifecycle, support/help, sale-event history, dataset health,
// watchlist change signals, and the customer-facing claim fixes. Each block
// uses its own page so the main page's state above is untouched.

// --- Sale event history on the full property page (Phase B tables via the
// stub): p1 has one scheduled event whose opening bid changed between two
// observations; p13 (past-due, reachable only by deep link) has a
// completed event and an older superseded one. Outcome is always "Not
// tracked" - the section must never say sold/redeemed/winner. ---
const evPage = await newPage({ viewport: { width: 1200, height: 900 } });
await evPage.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
await evPage.waitForTimeout(600);
results.eventSectionPresent = await evPage.locator('#detailModalInner [data-section="events"]').count();
results.eventItemsP1 = await evPage.locator('#detailModalInner .event-item').count();
results.eventLifecycleP1 = ((await evPage.locator('#detailModalInner .event-item .ev-life').first().textContent()) || '').trim();
results.eventOutcomeP1 = ((await evPage.locator('#detailModalInner .event-item .ev-outcome').first().textContent()) || '').replace(/\s+/g, ' ').trim();
results.eventBidChangeP1 = ((await evPage.locator('#detailModalInner .event-item .ev-meta').nth(1).textContent()) || '').trim();
results.eventNavPill = await evPage.locator('#detailModalInner .detail-nav button[data-covers~="events"]').count();
await evPage.close();
const evPage2 = await newPage({ viewport: { width: 1200, height: 900 } });
await evPage2.goto(BASE_URL + '#/auctions/p13', { waitUntil: 'networkidle' });
await evPage2.waitForTimeout(600);
results.eventItemsP13 = await evPage2.locator('#detailModalInner .event-item').evaluateAll(els => els.map(e => e.dataset.lifecycle));
results.eventLifecycleP13First = ((await evPage2.locator('#detailModalInner .event-item .ev-life').first().textContent()) || '').trim();
// The event entries themselves (not the explanatory note, which names the
// words it forbids) must never contain an outcome claim.
const evItemsText = (await evPage2.locator('#detailModalInner [data-section="events"] .event-item').allTextContents()).join(' ').toLowerCase();
// ("Purchaser identity and bidder count are not recorded" is the
// disclaimer every provenance line carries - it states the opposite.)
results.eventSectionNeverClaimsOutcome = !/\bsold\b|redeemed|winning bid|purchaser|struck off/.test(evItemsText.replace(/purchaser identity and bidder count are not recorded/g, ''));
results.eventSectionSaysNotPublished = (evItemsText.match(/outcome not published|outcome not yet verified/g) || []).length;
await evPage2.close();
// --- Production-readiness: an event whose result the SOURCE published
// (ev4 on p10: outcome struck_off with the vendor's own wording) is shown
// with that wording and the observation date - never for an event whose
// outcome is 'unknown' (p1 / p13 above stay "Not published by the source").
const evPage3 = await newPage({ viewport: { width: 1200, height: 900 } });
await evPage3.goto(BASE_URL + '#/auctions/p10', { waitUntil: 'networkidle' });
await evPage3.waitForTimeout(600);
results.eventOutcomeSourcePublished = ((await evPage3.locator('#detailModalInner .event-item .ev-outcome').first().textContent()) || '').replace(/\s+/g, ' ').trim();
results.eventNoteSaysSourceOnly = ((await evPage3.locator('#detailModalInner [data-section="events"] .event-note').textContent()) || '').includes('only when the source itself published one');
await evPage3.close();

// --- Dashboard: dataset health (five stub rows, one per derived state)
// and the watchlist change signals (first visit in a fresh browser). ---
const dashPage = await newPage({ viewport: { width: 1200, height: 900 } });
await dashPage.goto(BASE_URL + '?profile=admin#/auctions', { waitUntil: 'networkidle' });
await dashPage.waitForTimeout(500);
await dashPage.click('#hdrHomeBtn');
await dashPage.waitForTimeout(200);
results.dashHealthRows = await dashPage.locator('#dashSourceRows .health-row').evaluateAll(els => els.map(e => e.dataset.source + ':' + e.dataset.health));
// Customer wording (remediation): one plain status per source; the schedule and counts are admin-only.
results.dashHealthBadgeTexas = ((await dashPage.locator('#dashSourceRows .health-row[data-source="tx_sales"] .health-badge').textContent()) || '').trim() === 'Partly updated';
results.dashHealthIncompleteNames = ((await dashPage.locator('#dashSourceRows .health-row[data-source="fl_certificates"] .health-badge').textContent()) || '').trim() === 'Partly updated';
// Per-county freshness (county_source_registry + migration 021): FL rows
// with a recorded read only (Bradford, never attempted, is omitted; the
// Texas row belongs to tx.html), Current vs Stale by the last attempt.
results.dashUnitRows = await dashPage.locator('#dashUnitRows .unit-row').evaluateAll(els => els.map(e => e.dataset.county + ':' + e.dataset.fresh));
results.dashUnitStaleText = ((await dashPage.locator('#dashUnitRows .unit-row[data-county="Bay"] .health-sub').textContent()) || '').replace(/\s+/g, ' ').trim();
results.dashUnitCurrentText = ((await dashPage.locator('#dashUnitRows .unit-row[data-county="Alachua"] .health-sub').textContent()) || '').replace(/\s+/g, ' ').trim();
results.dashWatchFirstVisit = ((await dashPage.locator('#dashWatchChanges').textContent()) || '').includes('No earlier visit recorded in this browser yet');
results.dashWatchNoNotificationsClaim = ((await dashPage.locator('#dashWatchChanges').textContent()) || '').includes('set under Saved, Searches, Alerts');
// Three ledgers (2026-09-30): per-county freshness is grouped under one
// heading per ledger; the fixture's registry rows feed Available only, so
// the Auctions and Liens & Certificates groups say so rather than borrowing
// Available's rows - a failed read in one ledger never reads as another's.
results.dashUnitLedgerHeads = await dashPage.locator('#dashUnitRows .unit-head').evaluateAll(els => els.map(e => e.dataset.ledgerHead));
results.dashUnitRowsUnderAvailable = await dashPage.locator('#dashUnitRows .unit-head[data-ledger-head="laft"] ~ .unit-row').evaluateAll(els => els.map(e => e.dataset.county));
results.dashUnitEmptyGroups = await dashPage.locator('#dashUnitRows .unit-empty').count();
// Remediation (2026-10-10): the "By Ledger" panel repeated the ledger tiles
// above it, so it is removed; the withheld count is stated once, on the tile.
results.dashLedgerPanelRemoved = (await dashPage.locator('#dashLedgerRows').count()) === 0;
// Remediation (2026-10-10): the ledger totals - and the withheld count - are
// shown once, on the Home ledger cards; the operating view's tiles are gone.
// dashPage reads the operating view, which is admin-only (2026-11-09); the
// withheld count is a customer's figure, read on a customer page.
{
  const custHome = await newPage({ viewport: { width: 1200, height: 900 } });
  await custHome.goto(BASE_URL + '#/dashboard', { waitUntil: 'networkidle' });
  await custHome.waitForTimeout(500);
  results.dashWithheldShownOnce = ((await custHome.locator('#homeLedgers').textContent()) || '').includes('1 withheld') && (await custHome.locator('#dashStats').count()) === 0;
  await custHome.close();
}
results.dashUnitBayUnavailable = await dashPage.locator('#dashUnitRows .unit-row[data-county="Bay"]').getAttribute('data-unavailable');
// Unified navigation (2026-09-30): exactly four destinations - Dashboard,
// List, Map, Watchlist - in the rail and the bottom bar, no per-ledger
// entries; the ledger is picked inside the List page (#ledgerTabs) and the
// nav entry stays on "list" whichever ledger is showing.
results.navRailItems = await dashPage.locator('.nav-list .nav-item[data-page]').evaluateAll(els => els.map(e => e.dataset.page + ':' + e.textContent.replace(/\s+/g, ' ').trim()));
results.navBottomItems = await dashPage.locator('#navBottom .nav-bottom-item[data-page]').evaluateAll(els => els.map(e => e.dataset.page));
// Phone ledger bar (2026-10-29): the three ledgers, in the header's order.
results.navBottomLedgerEntries = await dashPage.locator('#navBottom .nav-bottom-item[data-nav-ledger]').evaluateAll(els => els.map(e => e.dataset.navLedger));
results.navLedgerEntriesGone = await dashPage.locator('.nav-item[data-ledger], .nav-bottom-item[data-ledger]').count();
results.navDashboardLit = await dashPage.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.navDashboardHash = await dashPage.evaluate(() => location.hash);
await openListPage(dashPage);
await dashPage.waitForTimeout(300);
results.navListClickShowsListPage = await dashPage.locator('#pageList').evaluate(el => !el.hidden);
results.navListClickLit = await dashPage.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.navListClickHash = await dashPage.evaluate(() => location.hash);
await clickLedger(dashPage, 'certificate');
await dashPage.waitForTimeout(300);
results.tabCertHash = await dashPage.evaluate(() => location.hash);
results.tabCertNavLit = await dashPage.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.tabCertHeading = ((await dashPage.locator('.ledger-head h2').textContent()) || '').trim();
await clickLedger(dashPage, 'laft');
await dashPage.waitForTimeout(300);
results.tabLaftHash = await dashPage.evaluate(() => location.hash);
results.tabLaftHeading = ((await dashPage.locator('.ledger-head h2').textContent()) || '').trim();
// Shell redesign (2026-10-04): each ledger has its own sidebar entry, and
// its count is the same number as that ledger's tab (the old single List
// entry carried their sum).
// Remediation (2026-10-10): the List's ledger tabs no longer repeat the count;
// each ledger's count is shown once, on its primary-nav entry.
results.navLedgerCountsOnce = await dashPage.evaluate(() => ({
  tabCountsRemoved: document.querySelectorAll('#ledgerTabs .ledger-tab b').length === 0,
  navCountEachLedger: ['laft', 'auction', 'certificate'].every(k => !!document.querySelector(`.nav-item[data-nav-ledger="${k}"] .nav-count`))
}));
// The List page no longer carries its own state tabs: the state is the
// header's #stateSelect (see the global state context block below).
results.listHasNoStateTabs = (await dashPage.locator('#regionTabs, a[data-state-link]').count()) === 0;
// Watchlist: a page with its own hash, lit while open; its "Back" returns
// to the page it was opened from (the List here) and that page's hash.
await gotoVia(dashPage, 'watchlist');
await dashPage.waitForTimeout(300);
results.navWatchlistOpen = await dashPage.locator('#pageWatchlist').evaluate(el => !el.hidden);
results.navWatchlistListHidden = await dashPage.locator('#pageList').evaluate(el => el.hidden);
results.navWatchlistLit = await dashPage.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.navWatchlistHash = await dashPage.evaluate(() => location.hash);
await dashPage.click('#pageWatchlist [data-action="closebidlist"]');
await dashPage.waitForTimeout(400);
results.navWatchlistClosedLit = await dashPage.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.navWatchlistClosedHash = await dashPage.evaluate(() => location.hash);
results.navWatchlistClosedListVisible = await dashPage.locator('#pageList').evaluate(el => !el.hidden);
await clickLedger(dashPage, 'auction');
await dashPage.waitForTimeout(300);
// Shared property layer: the certificate (p4) and the auction row (p1) are
// the same Alachua parcel 111 - each full page lists the other, and a
// parcel with no match says so in words rather than showing nothing.
await clickLedger(dashPage, 'certificate');
await dashPage.waitForTimeout(300);
await dashPage.locator('.county-group').first().evaluate(el => { if (!el.open) el.querySelector('summary.county-head').click(); });   // open by default when few counties
await dashPage.waitForTimeout(200);
await dashPage.locator('.cert-card [data-action="viewdetails"]').first().click();
await dashPage.waitForTimeout(400);
// At this width the page renders the detail into the modal AND the desktop
// side panel; read the modal only so nothing is counted twice.
const detailScope = '#detailModalInner';
results.certDetailRelated = await dashPage.locator(`${detailScope} .related-record`).evaluateAll(els => els.map(e => e.dataset.source + ':' + e.dataset.pid + ':' + e.querySelector('.related-ledger').textContent.trim()));
results.certDetailStatusLines = await dashPage.locator(`${detailScope} .cert-status-line`).count();
// The "Open" button sits deep in the modal's scroll box; a DOM click reaches
// the same delegated data-action handler without depending on scroll position.
await dashPage.locator(`${detailScope} .related-open`).first().evaluate(el => el.click());
await dashPage.waitForTimeout(400);
results.relatedOpenLandsOnAuctionRow = ((await dashPage.locator(`${detailScope} .detail-address`).first().textContent()) || '').trim();
results.auctionDetailRelated = await dashPage.locator(`${detailScope} .related-record`).evaluateAll(els => els.map(e => e.dataset.source + ':' + e.dataset.pid));
await dashPage.close();
const noHealthPage = await newPage({ viewport: { width: 1200, height: 900 } });
await noHealthPage.goto(BASE_URL + '?health=none&profile=admin' + '#/auctions', { waitUntil: 'networkidle' });
await noHealthPage.waitForTimeout(500);
await noHealthPage.click('#hdrHomeBtn');
await noHealthPage.waitForTimeout(200);
results.dashHealthMissingTable = ((await noHealthPage.locator('#dashSourceRows').textContent()) || '').includes('not reported yet');
results.dashHealthMissingTableNoBadges = await noHealthPage.locator('#dashSourceRows .health-badge').count();
await noHealthPage.close();
const noRegPage = await newPage({ viewport: { width: 1200, height: 900 } });
await noRegPage.goto(BASE_URL + '?registry=none&profile=admin' + '#/auctions', { waitUntil: 'networkidle' });
await noRegPage.waitForTimeout(500);
await noRegPage.click('#hdrHomeBtn');
await noRegPage.waitForTimeout(200);
results.dashUnitMissingColumns = ((await noRegPage.locator('#dashUnitRows').textContent()) || '').includes('not reported yet');
results.dashUnitMissingColumnsNoRows = await noRegPage.locator('#dashUnitRows .unit-row').count();
await noRegPage.close();

// --- Watchlist change signals: seed the snapshot a previous visit would
// have written (p1 with a lower bid, and a row that no longer exists) and
// check the diff is reported from the rows the app actually loaded. ---
const wcPage = await newPage({ viewport: { width: 1200, height: 900 } });
const wcSaleDate = (() => { const d = new Date(); d.setDate(d.getDate() + 3); return d.toISOString().slice(0, 10); })();
await wcPage.addInitScript(snap => { localStorage.setItem('tdw_watch_snapshot_v1', JSON.stringify(snap)); }, {
  savedAt: '2026-09-20T12:00:00Z', state: 'FL',
  rows: { p1: { sale_date: wcSaleDate, bid: 4000, status: 'active', label: '1 Main St', county: 'Alachua' },
          gone1: { sale_date: null, bid: 100, status: 'active', label: 'Vanished Parcel', county: 'Baker' } }
});
await wcPage.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await wcPage.waitForTimeout(500);
await wcPage.click('#hdrHomeBtn');
await wcPage.waitForTimeout(200);
results.watchChangeItems = await wcPage.locator('#dashWatchChanges .watch-change').evaluateAll(els => els.map(e => e.dataset.pid));
results.watchChangeBidLine = ((await wcPage.locator('#dashWatchChanges .watch-change[data-pid="p1"] li').first().textContent()) || '').trim();
results.watchChangeGoneLine = ((await wcPage.locator('#dashWatchChanges .watch-change[data-pid="gone1"] li').first().textContent()) || '').trim();
results.watchChangeSnapshotRewritten = await wcPage.evaluate(() => { const s = JSON.parse(localStorage.getItem('tdw_watch_snapshot_v1')); return s.savedAt !== '2026-09-20T12:00:00Z' && !('gone1' in s.rows); });
await wcPage.close();

// --- Support and help modals. supportEmail is blank in tests/config.js, so
// the unconfigured path renders first; then a configured address is set on
// the live config object and the mailto links appear. ---
const spPage = await newPage({ viewport: { width: 1200, height: 900 } });
await spPage.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await spPage.waitForTimeout(500);
await spPage.click('#supportBtn');
await spPage.waitForTimeout(150);
results.supportModalVisible = await spPage.locator('#supportModal').isVisible();
results.supportUnconfiguredShown = await spPage.locator('#supportUnconfigured').count();
results.supportTopicsDisabled = await spPage.locator('#supportBody .support-topic[disabled]').count();
results.supportContextHasPage = ((await spPage.locator('#supportContext').textContent()) || '').includes('Page: FL');
results.supportTopicLabels = await spPage.locator('#supportBody .support-topic').evaluateAll(els => els.map(e => e.firstChild.textContent.trim()));
await spPage.click('#supportCloseBtn');
await spPage.waitForTimeout(100);
await spPage.click('#helpBtn');
await spPage.waitForTimeout(150);
results.helpModalVisible = await spPage.locator('#helpModal').isVisible();
const helpText = (await spPage.locator('#helpBody').textContent()) || '';
results.helpCoversRequiredTopics = ['Not published', 'Not checked', 'Not tracked', 'source of sale is authoritative', 'does not mean the property sold', 'not a title search', 'Before you bid'].every(t => helpText.includes(t));
results.helpHasNoEmoji = !/[\u{1F300}-\u{1FAFF}]/u.test(helpText);
await spPage.close();
// "Report a data problem" from a property page (deep link opens the modal
// at any width) with a configured address: the context names the property
// and every topic is a mailto: link to that address.
const spPage2 = await newPage({ viewport: { width: 1200, height: 900 } });
await spPage2.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
await spPage2.waitForTimeout(500);
await spPage2.evaluate(() => { window.TDW_CONFIG.supportEmail = 'help@example.test'; });
await spPage2.locator('#detailModalInner [data-action="support"][data-topic="data"]').click();
await spPage2.waitForTimeout(150);
results.supportFromPropertyHasContext = ((await spPage2.locator('#supportContext').textContent()) || '').includes('Property: Alachua County, FL');
results.supportMailtoLinks = await spPage2.locator('#supportBody a.support-topic').count();
results.supportMailtoHref = ((await spPage2.locator('#supportBody a.support-topic[data-topic="data"]').getAttribute('href')) || '').split('?')[0];
results.supportSourceReportButton = await spPage2.locator('#detailModalInner [data-action="support"][data-topic="source"]').count();
await spPage2.close();

// --- Forgot password (supported Supabase pattern): empty e-mail is refused
// locally; a real request goes to resetPasswordForEmail with redirectTo
// = this page; the confirmation never reveals whether the address exists;
// a provider error is shown as-is. ---
const fpPage = await newPage({ viewport: { width: 390, height: 844 } });
await fpPage.goto(BASE_URL + '?authtest=1' + '#/auctions', { waitUntil: 'networkidle' });
await fpPage.waitForTimeout(300);
await fpPage.click('#forgotPasswordBtn');
await fpPage.waitForTimeout(100);
results.forgotNeedsEmail = ((await fpPage.locator('#authMsg').textContent()) || '').includes('Enter your email above first');
await fpPage.fill('#email', 'someone@example.com');
await fpPage.click('#forgotPasswordBtn');
await fpPage.waitForTimeout(200);
results.forgotResetCall = await fpPage.evaluate(() => (window.__stubResetCalls || []).map(c => [c.email, c.redirectTo.endsWith('/index.html')]));
results.forgotMessage = ((await fpPage.locator('#authMsg').textContent()) || '').trim();
await fpPage.close();
const fpFailPage = await newPage({ viewport: { width: 390, height: 844 } });
await fpFailPage.goto(BASE_URL + '?authtest=1&resetfail=1' + '#/auctions', { waitUntil: 'networkidle' });
await fpFailPage.waitForTimeout(300);
await fpFailPage.fill('#email', 'someone@example.com');
await fpFailPage.click('#forgotPasswordBtn');
await fpFailPage.waitForTimeout(200);
results.forgotErrorShown = ((await fpFailPage.locator('#authMsg').textContent()) || '').trim();
await fpFailPage.close();

// --- See listings before you sign up (2026-12-29, migration 075): a signed-out visitor
// picks a state and county and sees up to 12 safe cards and the county total; one button
// turns the card into Create account. Without the function (075 not applied, the stub's
// default) or on any error, the block stays hidden and sign-in is untouched. ---
{
  const open = async (q, vp) => {
    const pg = await newPage({ viewport: vp || { width: 360, height: 780 } });
    await pg.goto(BASE_URL + '?authtest=1' + q + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    return pg;
  };
  const read = pg => pg.evaluate(() => {
    const b = document.getElementById('countyPreview');
    if (!b) return null;
    const sel = id => { const s = document.getElementById(id); return s ? [...s.options].map(o => o.value) : null; };
    return {
      hidden: b.hidden,
      visible: !!(b.offsetWidth || b.offsetHeight),
      title: (b.querySelector('.cp-title') || {}).textContent || null,
      states: sel('cpState'), state: (document.getElementById('cpState') || {}).value || null,
      county: (document.getElementById('cpCounty') || {}).value || null,
      cards: b.querySelectorAll('.cp-card').length,
      // the fixture's sale dates are relative to today: compare the card without its date
      first: b.querySelector('.cp-card') ? b.querySelector('.cp-card').innerText.replace(/\s+/g, ' ').trim().replace(/Sale [A-Z][a-z]{2} \d{1,2}, \d{4}/, 'Sale <date>') : null,
      count: (document.getElementById('cpCount') || {}).textContent || null,
      button: (document.getElementById('cpSignup') || {}).textContent || null,
      noLinksOrImages: !b.querySelector('a, img, iframe'),
      signInShown: !document.getElementById('authForm').hidden && (document.getElementById('signInBtn') || {}).textContent === 'Sign in',
      pageFits: document.documentElement.scrollWidth <= window.innerWidth
    };
  });
  const absent = await open('');
  results.countyPreviewAbsent = await read(absent);
  results.countyPreviewAbsentCalls = await absent.evaluate(() => (window.__stubPublicPreviewLog || []).map(c => [c.fn, c.res.error && c.res.error.code]));
  await absent.close();
  const on = await open('&publicpreview=1');
  results.countyPreviewOn = await read(on);
  results.countyPreviewColumns = await on.evaluate(() => [...new Set((window.__stubPublicPreviewLog || []).filter(c => c.fn === 'get_public_preview')
    .flatMap(c => (c.res.data || []).map(r => Object.keys(r).join(','))))]);
  results.countyPreviewArgs = await on.evaluate(() => (window.__stubPublicPreviewLog || []).filter(c => c.fn === 'get_public_preview').map(c => c.args));
  // another state: its own counties, its own cards
  const other = (results.countyPreviewOn && results.countyPreviewOn.states || []).find(s => s !== 'FL');
  if (other) {
    await on.selectOption('#cpState', other);
    await on.waitForTimeout(300);
    const r = await read(on);
    results.countyPreviewOtherState = { state: r.state, county: r.county, cards: r.cards, count: r.count };
  } else results.countyPreviewOtherState = null;
  await on.click('#cpSignup');
  await on.waitForTimeout(300);
  results.countyPreviewSignup = await on.evaluate(() => ({
    button: document.getElementById('signInBtn').textContent,
    firstNameShown: !document.getElementById('firstName').hidden,
    focused: document.activeElement && document.activeElement.id,
    tab: (document.querySelector('.auth-tab[aria-pressed="true"]') || {}).textContent || null
  }));
  await on.close();
  for (const [key, q] of [['countyPreviewError', '&publicpreview=error'], ['countyPreviewListError', '&publicpreview=listerror']]) {
    const pg = await open(q);
    const r = await read(pg);
    results[key] = { hidden: r.hidden, visible: r.visible, signInShown: r.signInShown };
    await pg.close();
  }
}

// --- Sign-up hooks (2026-12-29, migrations 076 / 077): a real past county sale above the
// preview (hidden before 076, on an error or with no row), "Email me new listings in
// <County>" kept through sign-up and turned into that county's alert right after the
// account exists, one tap on the List, e-mail "right away" in the Alerts settings. ---
{
  const open = async (q, signedOut = true) => {
    const pg = await newPage({ viewport: { width: 360, height: 780 } });
    await pg.goto(BASE_URL + (signedOut ? '?authtest=1' : '?x=1') + q + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(500);
    return pg;
  };
  const readResult = pg => pg.evaluate(() => {
    const b = document.getElementById('recentResult');
    return b ? { hidden: b.hidden, line: document.getElementById('rrLine').textContent, note: (b.querySelector('.rr-note') || {}).textContent,
      beforePreview: !!document.getElementById('countyPreview') && b.nextElementSibling === document.getElementById('countyPreview') } : null;
  });
  for (const [key, q] of [['recentResultAbsent', ''], ['recentResultError', '&publicresults=error'], ['recentResultEmpty', '&publicresults=empty']]) {
    const pg = await open(q);
    const r = await readResult(pg);
    results[key] = r && r.hidden;
    await pg.close();
  }
  const on = await open('&publicresults=1&publicpreview=1');
  results.recentResultOn = await readResult(on);
  results.recentResultPlain = await on.evaluate(() => !/profit|flip|you'll make|guarantee|%/i.test(document.getElementById('recentResult').textContent));
  results.countyAlertButton = await on.evaluate(() => document.getElementById('cpAlert').textContent);
  await on.click('#cpAlert');
  await on.waitForTimeout(300);
  results.countyAlertPending = await on.evaluate(() => {
    const v = JSON.parse(localStorage.getItem('tdw_pending_county_alert_v1') || 'null');
    return { st: v && v.st, county: v && v.county, button: document.getElementById('signInBtn').textContent,
      note: document.getElementById('cpAlertNote').textContent, fits: document.documentElement.scrollWidth <= window.innerWidth };
  });
  // The same browser, now signed in (the Google redirect / e-mail confirmation lands here):
  // the county's alert is saved with no setup screen and the e-mail is on, daily.
  await on.goto(BASE_URL + '?ssemail=on&picker=1#/auctions', { waitUntil: 'networkidle' });
  await on.waitForTimeout(1200);
  results.countyAlertApplied = await on.evaluate(() => {
    const db = window.__stubMonitorDb;
    return { searches: db.saved_searches.map(s => [s.state, s.criteria.ledger, s.criteria.counties.join('|'), s.alerts_enabled]),
      email: (db.alert_preferences[0] || {}).email_matches === true, pending: localStorage.getItem('tdw_pending_county_alert_v1'),
      picker: !!document.querySelector('#watchPickerModal:not([hidden])') };
  });
  results.countyAlertToast = await on.evaluate(() => [...document.querySelectorAll('.tdw-toast-msg')].map(e => e.textContent).find(t => /^Done\./.test(t)) || null);
  // One tap from the List's county filter: shown for one county, "on" once saved.
  await on.selectOption('#countyQuick', 'Bay').catch(() => {});
  await on.waitForTimeout(400);
  // The List's own "Want to know ... ?" asks first; the button stands in once it is answered "Not now".
  results.countyAlertListWhileAsking = await on.evaluate(() => !!document.querySelector('#watchHere:not([hidden])') && !document.querySelector('#listCountyAlert .county-alert-btn'));
  await on.evaluate(() => { const n = document.getElementById('watchHereNo'); if (n) n.click(); });
  await on.waitForTimeout(300);
  results.countyAlertListButton = await on.evaluate(() => { const b = document.querySelector('#listCountyAlert .county-alert-btn'); return b ? b.textContent : null; });
  await on.evaluate(() => { const b = document.querySelector('#listCountyAlert .county-alert-btn'); if (b) b.click(); });
  await on.waitForTimeout(600);
  results.countyAlertListAfter = await on.evaluate(() => {
    const b = document.querySelector('#listCountyAlert .county-alert-btn');
    return { text: b && b.textContent, disabled: b && b.disabled, bay: window.__stubMonitorDb.saved_searches.filter(s => s.criteria.counties.join() === 'Bay').length };
  });
  // Alerts settings: "Right away, after each update" is a frequency, saved as instant.
  await on.locator('#alertsMenuItem').evaluate(el => el.click());
  await on.waitForTimeout(300);
  results.alertFrequencyOptions = await on.evaluate(() => [...document.querySelectorAll('#prefEmailOften option')].map(o => o.value));
  await on.selectOption('#prefEmailOften', 'instant');
  await on.waitForTimeout(300);
  results.alertFrequencySaved = await on.evaluate(() => (window.__stubMonitorDb.alert_preferences[0] || {}).email_frequency);
  await on.close();
  // Somebody who signs up without a county: "Pick your counties for free alerts" (the e-mail question follows the save, unticked).
  const fresh = await open('&ssemail=on&picker=1', false);
  await fresh.waitForTimeout(800);
  results.firstAlertPrompt = await fresh.evaluate(() => ({
    head: (document.getElementById('watchPickerHead') || {}).textContent || null
  }));
  await fresh.close();
}

// --- Multi-state product branding (2026-10-02): the sign-in, sign-up and
// reset screens and the generic shell never claim a single state; the
// selected state's own wording appears only in that state's context; a
// registered state with no rows says so and is never called unsupported. ---
{
  const STATE_WORDS = /Florida|Texas|Louisiana|Michigan|Wyoming|South Carolina|Colorado|Wisconsin/;
  const gateText = pg => pg.evaluate(() => document.getElementById('authGate').innerText.replace(/\s+/g, ' '));
  results.brandGate = {};
  for (const file of ['index.html', 'tx.html', 'la.html', 'mi.html', 'wy.html']) {
    const bp = await newPage({ viewport: { width: 390, height: 844 } });
    await bp.goto(BASE_URL.replace(/index\.html$/, file) + '?authtest=1', { waitUntil: 'networkidle' });
    await bp.waitForTimeout(300);
    const login = await gateText(bp);
    const title = await bp.title();
    await bp.click('.auth-tab[aria-pressed="false"]');
    await bp.waitForTimeout(150);
    const signup = await gateText(bp);
    await bp.click('.auth-tab[aria-pressed="false"]');
    await bp.click('#forgotPasswordBtn');
    await bp.waitForTimeout(150);
    const reset = await gateText(bp);
    results.brandGate[file] = {
      tagline: ((await bp.locator('#authGate .auth-tagline').first().textContent()) || '').trim(),
      sub: file === 'index.html' ? !/follow each county's steps to buy/.test(login) : /follow each county's steps to buy\. Free to use today\./.test(login), // owner 2026-12-27: home page keeps the one-line promise only
      loginNoState: !STATE_WORDS.test(login),
      signupNoState: !STATE_WORDS.test(signup),
      resetNoState: !STATE_WORDS.test(reset),
      // 2026-12-14: a state page's title names its own state (search results); index.html's names none.
      titleOwnStateOnly: [...title.matchAll(new RegExp(STATE_WORDS.source, 'g'))].every(m => m[0] === ({ 'tx.html': 'Texas', 'la.html': 'Louisiana', 'mi.html': 'Michigan', 'wy.html': 'Wyoming' })[file])
    };
    await bp.close();
  }
  // Service-worker-controlled reload: once sw.js controls the page, a fresh
  // load of the sign-in screen is still the neutral product shell. Since 2026-12-16 a
  // first signed-out visit installs no worker (it downloads the whole app); signing in does.
  const swp = await newPage({ viewport: { width: 390, height: 844 } });
  await swp.goto(BASE_URL + '?authtest=1' + '#/auctions', { waitUntil: 'networkidle' });
  const swBefore = await swp.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length);
  await swp.goto(BASE_URL + '?signedin=1#/auctions', { waitUntil: 'networkidle' });
  const swReady = await swp.evaluate(() => Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise(r => setTimeout(() => r(false), 4000))]));
  await swp.goto(BASE_URL + '?authtest=1' + '#/auctions', { waitUntil: 'networkidle' });
  await swp.waitForTimeout(300);
  const swLogin = await gateText(swp);
  results.brandSwReload = {
    signedOutInstalls: swBefore,
    ready: swReady,
    controlled: await swp.evaluate(() => !!navigator.serviceWorker.controller),
    tagline: ((await swp.locator('#authGate .auth-tagline').first().textContent()) || '').trim(),
    noState: !STATE_WORDS.test(swLogin) && !STATE_WORDS.test(await swp.title()),
    cache: await swp.evaluate(async () => (await caches.keys()).filter(k => k.startsWith('tdw-shell-')))
  };
  await swp.close();
  // --- Boot resilience (2026-10-03: production showed a black page with no
  // request ever reaching Supabase). (1) When the esm.sh supabase-js import
  // fails, supabase-loader.js falls back to this site's own copy and the
  // sign-in screen still appears. (2) When the app script never runs, boot.js
  // replaces the blank page with a visible explanation. (3) A normal start
  // never shows that panel.
  {
    const fb = await newPage({ viewport: { width: 390, height: 844 } });
    await fb.route(/\/index\.html(\?.*)?$/, async route => {
      const res = await route.fetch();
      const body = (await res.text()).replace('./vendor/supabase-stub.js', './vendor/no-such-module.js');
      await route.fulfill({ response: res, body });
    });
    await fb.goto(BASE_URL + '?authtest=1#/auctions', { waitUntil: 'networkidle' });
    await fb.waitForTimeout(500);
    results.bootFallback = await fb.evaluate(() => ({
      authGate: !document.getElementById('authGate').hidden,
      source: window.__tdwSupabaseSource || null,
      noted: (window.__tdwBootErrors || []).some(e => /esm\.sh failed/.test(e)),
      panel: !!document.getElementById('bootFailure')
    }));
    await fb.close();
    const st = await newPage({ viewport: { width: 390, height: 844 } });
    await st.addInitScript(() => { window.__tdwBootTimeoutMs = 1200; });
    await st.route(/\/app\.js(\?.*)?$/, route => route.abort());
    await st.goto(BASE_URL + '#/auctions', { waitUntil: 'load' });
    await st.waitForTimeout(2000);
    results.bootStalled = await st.evaluate(() => ({
      panel: !!document.getElementById('bootFailure'),
      buttons: [...document.querySelectorAll('#bootFailure button')].map(b => b.textContent),
      mentionsAppJs: /Could not load .*app\.js/.test((document.getElementById('bootErrors') || {}).textContent || '')
    }));
    await st.close();
    const ok = await newPage({ viewport: { width: 390, height: 844 } });
    await ok.addInitScript(() => { window.__tdwBootTimeoutMs = 1200; });
    await ok.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await ok.waitForTimeout(2000);
    results.bootNormalNoPanel = await ok.evaluate(() => !document.getElementById('bootFailure') && !document.getElementById('app').hidden);
    await ok.close();
  }
  // Generic shell (signed in): brand, nav and footer name no state; the
  // header's state selector is the state context and is excluded.
  const sh = await newPage({ viewport: { width: 1200, height: 900 } });
  await sh.goto(BASE_URL.replace(/index\.html$/, 'mi.html') + '#/auctions', { waitUntil: 'networkidle' });
  await sh.waitForTimeout(500);
  results.brandShell = await sh.evaluate(() => {
    const words = /Florida|Texas|Louisiana|Wyoming|South Carolina|Colorado|Wisconsin/;
    const parts = ['.nav-rail', '.bottom-nav', '.topbar .brand'].flatMap(sel => [...document.querySelectorAll(sel)]).map(e => e.innerText).join(' ');
    return { shellNoOtherState: !words.test(parts), dataSourcesHead: [...document.querySelectorAll('.dash-panel-head')].some(e => e.textContent.trim() === 'Data sources (all states)') };
  });
  results.brandShell.title = await sh.title();
  await sh.close();
  // A Michigan auction is a Michigan tax sale auction - never a Florida one.
  // (A fresh page: a goto that only changes the hash is a same-document navigation.)
  const mw = await newPage({ viewport: { width: 1200, height: 900 } });
  await mw.goto(BASE_URL.replace(/index\.html$/, 'mi.html') + '#/auctions/pmi1', { waitUntil: 'networkidle' });
  await mw.waitForTimeout(600);
  const what = ((await mw.locator('#detailModalInner').innerText().catch(() => '')) || '');
  results.brandMiWhat = { michigan: /Michigan tax sale auction/.test(what), noFlorida: !/Florida tax deed auction/.test(what) };
  await mw.close();
  // Selected-state context keeps its own wording.
  const fl = await newPage({ viewport: { width: 1200, height: 900 } });
  await fl.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await fl.waitForTimeout(500);
  results.brandFlContext = { title: await fl.title(), floridaCopy: /in Florida/.test(await fl.locator('#pageList').innerText()) };  // the count line sits in the list header, not in #main
  await fl.close();
  const tx = await newPage({ viewport: { width: 1200, height: 900 } });
  await tx.goto(BASE_URL.replace(/index\.html$/, 'tx.html') + '#/lands', { waitUntil: 'networkidle' });
  await tx.waitForTimeout(500);
  results.brandTxContext = {
    title: await tx.title(),
    ledgerTab: await tx.evaluate(() => (document.querySelector('#ledgerTabs .on, #ledgerTabs [aria-selected="true"]') || {}).dataset?.ledger || null),
    hash: await tx.evaluate(() => location.hash)
  };
  // The global state selector navigates to the chosen state's page, keeping the ledger route.
  await Promise.all([tx.waitForNavigation({ waitUntil: 'networkidle' }), tx.selectOption('#stateSelect', 'WY')]);
  await tx.waitForTimeout(500);
  results.brandStateSwitch = { file: await tx.evaluate(() => location.pathname.split('/').pop()), hash: await tx.evaluate(() => location.hash), state: await tx.locator('#stateSelect').inputValue() };
  await tx.close();
  // A registered state with no rows at all: plain wording, still selectable.
  const em = await newPage({ viewport: { width: 1200, height: 900 } });
  await em.goto(BASE_URL.replace(/index\.html$/, 'wi.html') + '?emptystate=1#/auctions', { waitUntil: 'networkidle' });
  await em.waitForTimeout(500);
  const emptyText = ((await em.locator('#main .empty-state').first().textContent().catch(() => '')) || '').trim();
  results.brandEmptyState = {
    says: emptyText.startsWith('No properties currently available for this state.'),
    neverUnsupported: !/unsupported|not supported/i.test(await em.locator('body').innerText()),
    stillListed: (await em.locator('#stateSelect option[value="WI"]').count()) === 1,
    selected: await em.locator('#stateSelect').inputValue()
  };
  await em.close();
}

// --- AVAILABLE coverage (2026-10-02): an empty Available ledger names WHICH
// zero it is, from public/available-coverage.json; a state with Available
// rows never shows the line. Nothing here creates or hides a row. ---
{
  results.availCoverage = {};
  for (const [file, code] of [['mi.html', 'MI'], ['co.html', 'CO'], ['wy.html', 'WY'], ['index.html', 'FL']]) {
    const ac = await newPage({ viewport: { width: 1200, height: 900 } });
    await ac.goto(BASE_URL.replace(/index\.html$/, file) + '#/lands', { waitUntil: 'networkidle' });
    await ac.waitForTimeout(500);
    const line = ac.locator('#main .available-coverage');
    results.availCoverage[code] = {
      status: (await line.count()) ? await line.first().getAttribute('data-coverage') : null,
      text: (await line.count()) ? ((await line.first().textContent()) || '').replace(/\s+/g, ' ').trim() : '',
      cards: await ac.locator('#main .prop-card').count()
    };
    await ac.close();
  }
}

// --- Arriving from the reset link: PASSWORD_RECOVERY opens the new-password
// form, which calls updateUser({ password }). ---
const rcPage = await newPage({ viewport: { width: 390, height: 844 } });
await rcPage.goto(BASE_URL + '?recovery=1' + '#/auctions', { waitUntil: 'networkidle' });
await rcPage.waitForTimeout(600);
results.recoveryModalOpens = await rcPage.locator('#recoveryModal').isVisible();
await rcPage.fill('#rcNew', 'newpass123');
await rcPage.fill('#rcConfirm', 'different');
await rcPage.click('#rcSubmitBtn');
await rcPage.waitForTimeout(100);
results.recoveryMismatchRefused = ((await rcPage.locator('#rcMsg').textContent()) || '').includes("don't match");
await rcPage.fill('#rcConfirm', 'newpass123');
await rcPage.click('#rcSubmitBtn');
await rcPage.waitForTimeout(200);
results.recoveryUpdateCall = await rcPage.evaluate(() => (window.__stubUpdateUserCalls || []).map(c => c.password));
results.recoveryMessage = ((await rcPage.locator('#rcMsg').textContent()) || '').trim();
await rcPage.close();

// --- Delete my account: typed confirmation, the RPC, and the honest
// "not available yet" message when migration 015 is not applied. ---
const daPage = await newPage({ viewport: { width: 1200, height: 900 } });
await daPage.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await daPage.waitForTimeout(500);
await daPage.click('#accountBtn');
await daPage.waitForTimeout(100);
await daPage.click('#qmProfile');
await daPage.waitForSelector('#pageProfile:not([hidden])');
await daPage.click('#deleteAccountBtn');
await daPage.waitForTimeout(150);
results.deleteModalVisible = await daPage.locator('#deleteAccountModal').isVisible();
results.deleteModalStatesScope = (await daPage.locator('#deleteAccountModal').textContent() || '').includes('Not affected');
await daPage.fill('#daConfirm', 'nope');
await daPage.click('#daSubmitBtn');
await daPage.waitForTimeout(100);
results.deleteWrongWordRefused = ((await daPage.locator('#daMsg').textContent()) || '').includes('Type DELETE');
results.deleteNotCalledYet = await daPage.evaluate(() => window.__stubDeleteCalls || 0);
await daPage.fill('#daConfirm', 'DELETE');
await daPage.click('#daSubmitBtn');
await daPage.waitForTimeout(1200);
// The success path signs out and reloads; sessionStorage survives the
// reload, and the stub's auto-session means the gate never clears it.
results.deleteSignedOutReason = await daPage.evaluate(() => sessionStorage.getItem('tdw_signout_reason'));
await daPage.close();
const daMissingPage = await newPage({ viewport: { width: 1200, height: 900 } });
await daMissingPage.goto(BASE_URL + '?rpcmissing=1' + '#/auctions', { waitUntil: 'networkidle' });
await daMissingPage.waitForTimeout(500);
await daMissingPage.click('#accountBtn');
await daMissingPage.waitForTimeout(100);
await daMissingPage.click('#qmProfile');
await daMissingPage.waitForSelector('#pageProfile:not([hidden])');
await daMissingPage.click('#deleteAccountBtn');
await daMissingPage.waitForTimeout(150);
await daMissingPage.fill('#daConfirm', 'DELETE');
await daMissingPage.click('#daSubmitBtn');
await daMissingPage.waitForTimeout(300);
results.deleteMissingRpcMessage = ((await daMissingPage.locator('#daMsg').textContent()) || '').trim();
results.deleteMissingRpcNoSignOut = await daMissingPage.evaluate(() => sessionStorage.getItem('tdw_signout_reason'));
await daMissingPage.close();

// --- Claim fixes: the raw pipeline status word is no longer shown as a
// customer word; the notes editor says notes are shared; a Texas
// struck-off row is never called "Lands Available". ---
const clPage = await newPage({ viewport: { width: 1200, height: 900 } });
await clPage.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
await clPage.waitForTimeout(500);
results.detailStatusPill = ((await clPage.locator('#detailModalInner .prop-top-actions .pill').textContent()) || '').trim();
results.detailStatusPillClass = await clPage.locator('#detailModalInner .prop-top-actions .pill').evaluate(el => el.className);
results.notesVisibilityText = ((await clPage.locator('#detailModalInner .notes-team .notes-visibility').textContent()) || '').trim();
results.tableHeaderValue = ((await clPage.locator('.data-table-wrap thead th').nth(3).textContent()) || '').trim();
await clPage.close();
const txClPage = await newPage({ viewport: { width: 1200, height: 900 } });
await txClPage.goto(TX_BASE_URL + '#/lands/ptx3', { waitUntil: 'networkidle' });
await txClPage.waitForTimeout(500);
results.txStruckOffDetailTag = ((await txClPage.locator('#detailModalInner .prop-county-tag').textContent()) || '').trim();
results.txStruckOffWhat = ((await txClPage.locator('#detailModalInner .dossier-status .record-kind').textContent()) || '').replace(/\s+/g, ' ').trim();
results.txStruckOffNeverLandsAvailable = !((await txClPage.locator('#detailModalInner').textContent()) || '').includes('Lands Available for Taxes');
// Residual from the final review of PR #35: the county-group header on the
// Texas struck-off ledger used the Florida "Lands Available - fixed price,
// available now" line. It must describe the inventory without claiming it
// is purchasable today; the Florida page keeps the statutory wording.
const txGroupMeta = await txClPage.locator('.county-group .county-meta').allTextContents();
results.txStruckOffGroupMetaCount = txGroupMeta.length;
results.txStruckOffGroupMetaText = txGroupMeta[0] ? txGroupMeta[0].trim() : null;
results.txStruckOffGroupMetaNeverLandsAvailable = txGroupMeta.every(tx => !/Lands Available|available now/i.test(tx));
// --- Enrichment phase: Inventory & Purchase card on a Texas struck-off row
// (ptx3: STRUCK_OFF_HELD_IN_TRUST, no list/document/purchase URL, no
// purchase_amount, legacy bid). Every line is a stored column or an honest
// "not published"; the vendor list is never presented as a purchase path.
// Rows are located by their label, not by index: the card is grouped
// (Inventory / Property / Purchase path) and a group's rows depend on which
// columns the row carries.
const invVal = (page, label) => page.locator('#detailModalInner .inventory-card .kv-row')
  .filter({ has: page.locator('.kv-label', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) })
  .first().locator('.kv-val').evaluate(el => el.innerText.replace(/\s+/g, ' ').trim(), null, { timeout: 4000 }).catch(() => null);
const invHref = (page, label) => page.locator('#detailModalInner .inventory-card .kv-row')
  .filter({ has: page.locator('.kv-label', { hasText: new RegExp('^' + label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$') }) })
  .first().locator('a').first().getAttribute('href');
results.txInventoryLabels = await txClPage.locator('#detailModalInner .inventory-card .kv-label').allTextContents();
results.txInventoryGroups = await txClPage.locator('#detailModalInner .inventory-card .kv-group-head').allTextContents();
results.txInventoryType = await invVal(txClPage, 'Inventory');
results.txInventoryStatus = await invVal(txClPage, 'Status');
results.txProvenanceHasNoTable = await txClPage.locator('#detailModalInner .provenance-card .prov-table').count();
results.txInventoryAmount = await invVal(txClPage, 'Minimum bid (vendor listing)');
results.txInventorySourceList = await invVal(txClPage, 'Source list');
results.txInventoryPurchase = await invVal(txClPage, 'Purchase link');
results.txInventoryAcquire = await invVal(txClPage, 'How to acquire');
results.txInventoryOwner = await invVal(txClPage, 'Owner of record');
results.txInventoryParcel = await invVal(txClPage, 'Parcel #');
results.txInventoryCause = await invVal(txClPage, 'Tax suit cause #');
results.txInventoryAnchors = await txClPage.locator('#detailModalInner .inventory-card a').count();
// Acquisition sprint: the gap is the UNVERIFIED process, never a missing hyperlink.
results.txInventoryGapNamesAcquisition = !((await txClPage.locator('#detailModalInner .decision-card .dec-gaps').textContent()) || '').includes('Acquisition path not yet verified');   // verified county process (fixture)
results.txInventoryGapNeverNamesLink = !((await txClPage.locator('#detailModalInner .decision-card .dec-gaps').textContent()) || '').includes('Purchase link not on file');
await txClPage.close();
// --- Enrichment phase: the same card on a Florida Lands Available row
// (p3: every 017/019 column the lifecycle + laft_source_fields write, no
// purchase_url). Opened by deep link (cold start, Phase 58) so this page
// is independent of the lands-list state above.
const flInvPage = await newPage({ viewport: { width: 1200, height: 900 } });
await flInvPage.goto(BASE_URL + '#/lands/p3', { waitUntil: 'networkidle' });
await flInvPage.waitForTimeout(500);
results.flInventoryLabels = await flInvPage.locator('#detailModalInner .inventory-card .kv-label').allTextContents();
// AVAILABLE commercialization: the provenance card says what the availability
// evidence is, when the row was last verified, the source date, where the
// purchase path comes from - and carries the published / derived / not
// published legend. p3's otc_provenance mode is "unknown" (nothing verified).
results.flAvailabilityEvidence = await flInvPage.locator('#detailModalInner .prov-available .prov-line').evaluateAll(els => els.map(e => e.querySelector('.prov-k').textContent.trim() + ' | ' + e.querySelector('.prov-v').textContent.replace(/\s+/g, ' ').trim()));
results.flProvLegendCount = await flInvPage.locator('#detailModalInner .prov-legend').count();
results.flPurchaseModeLine = await flInvPage.locator('#detailModalInner .prov-lines:not(.prov-available) .prov-line').evaluateAll(els => (els.map(e => e.querySelector('.prov-k').textContent.trim() + ' | ' + e.querySelector('.prov-v').textContent.trim()).find(t => t.startsWith('How to purchase')) || ''));
// Production-readiness: the normalized status row (migration 021) and the
// per-field / per-row provenance table on the same page.
results.flInventoryStatus = await invVal(flInvPage, 'Status');
results.flProvenanceRows = await flInvPage.locator('#detailModalInner .provenance-card .prov-row:not(.prov-head)').evaluateAll(els => els.map(e => e.dataset.field + '|' + e.querySelector('.prov-source').innerText.replace(/\s+/g, ' ').trim() + '|' + e.querySelector('.prov-method').innerText.trim() + '|' + e.querySelector('.prov-when').innerText.trim()));
results.flProvenanceLines = await flInvPage.locator('#detailModalInner .provenance-card .prov-line .prov-k').allTextContents();
results.flProvenancePurchaseLine = ((await flInvPage.locator('#detailModalInner .provenance-card .prov-line').filter({ hasText: 'Purchase path' }).locator('.prov-v').textContent()) || '').trim();
results.flProvenanceFresh = ((await flInvPage.locator('#detailModalInner .provenance-card .prov-fresh').textContent()) || '').trim();
results.flProvenanceNoScoreWords = !/confidence score|ai score|investment score|quality badge|probability|verified label/i.test(((await flInvPage.locator('#detailModalInner .provenance-card').textContent()) || '').replace(/Data Quality & Provenance|Report a data problem/g, ''));
results.flInventoryGroups = await flInvPage.locator('#detailModalInner .inventory-card .kv-group-head').allTextContents();
results.flInventoryType = await invVal(flInvPage, 'Inventory');
results.flInventoryPrice = await invVal(flInvPage, 'Opening bid');
results.flInventoryCertificate = await invVal(flInvPage, 'Certificate #');
results.flInventoryAvailable = await invVal(flInvPage, 'Available for purchase');
results.flInventoryEscheat = await invVal(flInvPage, 'Escheats to county');
results.flInventorySourceListHref = await invHref(flInvPage, 'Source list');
results.flInventoryDocumentHref = await invHref(flInvPage, 'Source document');
results.flInventoryPurchase = await invVal(flInvPage, 'Purchase link');
results.flInventoryPublishedBy = await invVal(flInvPage, 'Published by');
results.flInventoryLastRead = await invVal(flInvPage, 'Last read from source');
results.flInventoryListAsOf = await invVal(flInvPage, 'List as of');
results.flInventoryDocDated = await invVal(flInvPage, 'Source document dated');
// Property group: stored columns or an explicit "not on file" - p3 carries
// parcel/owner/assessed/homestead and no legal description, taxable value
// or acreage.
results.flInventoryParcel = await invVal(flInvPage, 'Parcel #');
results.flInventoryLegal = await invVal(flInvPage, 'Legal description');
results.flInventoryOwner = await invVal(flInvPage, 'Name in which assessed');
results.flInventoryAssessed = await invVal(flInvPage, 'Assessed value');
results.flInventoryTaxable = await invVal(flInvPage, 'Taxable value');
results.flInventoryAcreage = await invVal(flInvPage, 'Acreage');
results.flInventoryLandUse = await invVal(flInvPage, 'Land use');
results.flInventoryHomestead = await invVal(flInvPage, 'Homestead');
results.flInventoryPurchaseActionCount = await flInvPage.locator('#detailModalInner .inventory-card a.purchase-action').count();
// Purchase-path rendering is kind-driven. The fixture ships no row with a
// purchase_url (no Florida county has a verified one), so the other states
// are exercised through the module's own renderer on synthetic rows: a
// PROPERTY-level kind is the one prominent action; an instructions kind is
// an ordinary link labelled as instructions; a URL with no recognised kind
// is never promoted to an action; no URL says so; a list page is never
// turned into a purchase link.
const purchaseUi = await flInvPage.evaluate(() => {
  const base = { source: 'laft', state: 'FL', county: 'Bay', case_no: 'C-9', parcel: '9', inventory_type: 'POST_SALE_FIXED_PRICE',
                 purchase_amount_kind: 'NOT_PUBLISHED', list_url: 'https://x', url_auction: 'https://x', url_auction_kind: 'county' };
  const render = p => {
    const d = document.createElement('div');
    d.innerHTML = window.__tdwInventoryCardHtml(p);
    const buy = d.querySelector('.kv-list[data-group="purchase"]');
    return {
      action: buy.querySelectorAll('a.purchase-action').length,
      anchors: [...buy.querySelectorAll('a')].map(a => [a.textContent.trim(), a.getAttribute('href')]),
      text: [...buy.querySelectorAll('.kv-row')].find(r => r.querySelector('.kv-label').textContent === 'Purchase link').querySelector('.kv-val').textContent.replace(/\s+/g, ' ').trim(),
      acquire: [...buy.querySelectorAll('.kv-row')].find(r => r.querySelector('.kv-label').textContent === 'How to acquire').querySelector('.kv-val').textContent.replace(/\s+/g, ' ').trim(),
      groups: [...d.querySelectorAll('.kv-group-head')].map(e => e.textContent),
      allAnchors: d.querySelectorAll('a').length
    };
  };
  return {
    property: render({ ...base, purchase_url: 'https://x/buy/C-9', purchase_url_kind: 'online_purchase' }),
    offer: render({ ...base, purchase_url: 'https://x/offer/C-9', purchase_url_kind: 'offer_form' }),
    instructions: render({ ...base, purchase_url: 'https://x/how-to-buy', purchase_url_kind: 'purchase_instructions' }),
    application: render({ ...base, purchase_url: 'https://x/apply', purchase_url_kind: 'application_form' }),
    unknownKind: render({ ...base, purchase_url: 'https://x/legacy', purchase_url_kind: null }),
    none: render({ ...base })
  };
});
results.purchasePathPropertyLevelShowsOneAction = purchaseUi.property.action === 1 && purchaseUi.offer.action === 1;
results.purchasePathPropertyLevelAnchor = purchaseUi.property.anchors[0];
results.purchasePathPropertyLevelCaption = /Property-level link published by the source/.test(purchaseUi.property.text) && !/instructions/i.test(purchaseUi.property.text);
results.purchasePathInstructionsAnchor = purchaseUi.instructions.anchors[0];
results.purchasePathInstructionsNeverAction = purchaseUi.instructions.action === 0 && purchaseUi.application.action === 0
  && /not a link for this specific property/.test(purchaseUi.instructions.text) && /Application \/ purchase instructions/.test(purchaseUi.application.text);
results.purchasePathUnknownKindNeverAction = purchaseUi.unknownKind.action === 0 && purchaseUi.unknownKind.anchors.length === 1 && /Application \/ purchase instructions/.test(purchaseUi.unknownKind.text);
results.purchasePathNoneText = purchaseUi.none.text;
results.purchasePathNoneHasNoAnchorInPurchaseGroup = purchaseUi.none.anchors.length === 0;
results.purchasePathListPageIsOnlySourceListLink = purchaseUi.none.allAnchors === 1;
results.inventoryCardGroups = purchaseUi.none.groups;
results.purchasePathNoneAcquire = purchaseUi.none.acquire;
results.flInventoryNavHasInventory = (await flInvPage.locator('#detailModalInner .detail-nav button[data-covers~="inventory"]').count()) === 1;
results.flInventoryNoAiBadge = !/score|confidence|AI /i.test((await flInvPage.locator('#detailModalInner .inventory-card').textContent()) || '');
await flInvPage.close();
const flLandsPage = await newPage({ viewport: { width: 1200, height: 900 } });
await flLandsPage.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
await flLandsPage.waitForTimeout(400);
results.flLandsGroupMetaText = ((await flLandsPage.locator('.county-group .county-meta').first().textContent()) || '').trim();
// Migration 017 amount semantics in hasPublishedBid(): purchase_amount_kind
// is authoritative when present; the legacy bid sentinel rule is unchanged
// for rows without it. Exercised through the module's test hook because the
// fixture deliberately adds no card for each branch.
results.bidKindNotPublishedWinsOverSentinel = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: 2000, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED' }));
results.bidKindPublishedAmountWinsOverZeroSentinel = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: 0, purchase_amount: 500, purchase_amount_kind: 'OPENING_BID' }));
results.bidLegacyZeroSentinelNotPublished = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: 0 }));
results.bidLegacyNullNotPublished = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: null }));
results.bidLegacyPositiveStillPublished = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: 2000 }));
results.bidTxVendorRowWithoutKindUsesLegacyRule = await flLandsPage.evaluate(() => window.__tdwHasPublishedBid({ bid: 4451.95, purchase_amount: null, purchase_amount_kind: null }));
await flLandsPage.close();

// ============================================================
// Available commercial release (2026-09-30, migration 023)
// ============================================================
// The decision page: eleven questions, each answered from a stored field or
// its honest absence. p3 has NO typed purchase path (the engine established
// nothing) - "How do I buy it?" must say so; p15 has a source-level
// county-instructions page with evidence and an observed date.
const decA = async (pg, id) => ((await pg.locator(`#detailModalInner .decision-card .dec-row[data-q="${id}"] .dec-a`).innerText()) || '').replace(/\s+/g, ' ').trim();
const decPage = await newPage({ viewport: { width: 1200, height: 900 } });
await decPage.goto(BASE_URL + '#/lands/p3', { waitUntil: 'networkidle' });
await decPage.waitForTimeout(700);
results.decQuestions = await decPage.locator('#detailModalInner .decision-card .dec-q').allTextContents();
results.decNavHasDecision = await decPage.locator('#detailModalInner .detail-nav button[data-covers~="decision"]').count();
results.decP3How = await decA(decPage, 'how');
results.decP3HowLinkCount = await decPage.locator('#detailModalInner .decision-card .dec-row[data-q="how"] a').count();
results.decP3Available = await decA(decPage, 'available');
results.decP3Where = await decA(decPage, 'where');
// The fixture's last complete read is "now - 3 days", so the absolute date in
// parentheses changes every day; the relative part is what the check pins.
results.decP3Fresh = (await decA(decPage, 'fresh')).replace(/\((\w{3} \d{1,2}, \d{4})\)/, '(<date>)');
results.decP3History = await decA(decPage, 'history');
results.decP3Related = await decA(decPage, 'related');
results.decP3Contact = await decA(decPage, 'contact');
results.decP3Why = await decA(decPage, 'why');
results.decP3Glance = ((await decPage.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .dec-a').innerText()) || '').replace(/\s+/g, ' ').trim();
results.decP3GapNamesAcquisition = !(await decPage.locator('#detailModalInner .decision-card .dec-gaps').innerText()).includes('Acquisition path not yet verified');   // p3 now carries a verified county process
results.decP3PathEvidenceLine = await decPage.locator('#detailModalInner .prov-available .prov-line').filter({ hasText: 'Path evidence' }).locator('.prov-v').innerText();
// No score / badge / recommendation vocabulary anywhere on the block.
results.decNoScoreWords = !/\b(score|badge|recommend|opportunity rating|confidence|AI)\b/i.test(await decPage.locator('#detailModalInner .decision-card').innerText());
await decPage.close();
const dec2 = await newPage({ viewport: { width: 1200, height: 900 } });
await dec2.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
await dec2.waitForTimeout(700);
results.decP15What = await decA(dec2, 'what');
results.decP15Available = await decA(dec2, 'available');
results.decP15How = await decA(dec2, 'how');
// Acquisition sprint: the "how" row is the acquisition record - mode, the
// published steps in order, the documents; "contact" is the published office /
// address / phone / e-mail; "why" names the listing, its date and the
// deterministic identifier that ties the row to it.
results.decP15HowHrefs = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] a').evaluateAll(els => els.map(e => e.getAttribute('href')));
results.decP15HowMode = ((await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .acq-mode').textContent()) || '').trim();
results.decP15HowSteps = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .acq-steps li').allTextContents();
results.decP15Contact = await decA(dec2, 'contact');
results.decP15ContactLinks = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="contact"] a').evaluateAll(els => els.map(e => e.getAttribute('href')));
results.decP15Why = await decA(dec2, 'why');
results.decP15SourceDocHrefs = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="source"] a').evaluateAll(els => els.map(e => e.getAttribute('href')));
results.decP15Glance = ((await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .dec-a').innerText()) || '').replace(/\s+/g, ' ').trim();
results.decP15InvAcquire = await invVal(dec2, 'How to acquire');
// Acquisition sprint 2: scope labels, the first step, and the last-verified
// line - including a verified county process whose county source could not
// be read at the last attempt (Bay's fixture unit is SOURCE_UNAVAILABLE):
// the process stays, dated, with a retry note; it is never withdrawn.
results.decP15Scope = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .acq-scope').getAttribute('data-scope');
results.decP15First = ((await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .acq-first').textContent()) || '').trim();
results.decP15Verified = ((await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="how"] .acq-verified').textContent()) || '').trim();
results.acqUnavailableKeepsPath = await dec2.evaluate(() => {
  const d = document.createElement('div');
  d.innerHTML = window.__tdwAcquisitionHtml({ source: 'laft', state: 'FL', county: 'Bay', source_id: 'fl_laft_pioneer', case_no: 'X-1',
    purchase_path_type: 'phone_mail', purchase_path_scope: 'source', purchase_path_evidence: 'e', purchase_path_observed_on: '2026-09-30',
    otc_provenance: { acquisition: { mode: 'phone', channels: ['phone'], phone: '(000) 000-0001', steps: ['Call the Tax Deed Division'] } } });
  return { mode: d.querySelector('.acq-mode').textContent, verified: d.querySelector('.acq-verified').textContent.replace(/\s+/g, ' ').trim(),
           notVerified: /Not yet verified/.test(d.textContent) };
});
results.acqPropertyScopeLabel = await dec2.evaluate(() => {
  const d = document.createElement('div');
  d.innerHTML = window.__tdwAcquisitionHtml({ source: 'laft', state: 'FL', county: 'Citrus', source_id: 'fl_laft_html', case_no: 'X-2', purchase_path_type: 'direct_property_url',
    purchase_path_scope: 'property', purchase_path_evidence: 'e', purchase_path_observed_on: '2026-09-30', purchase_url: 'https://clerk.example.gov/buy/X-2' });
  return d.querySelector('.acq-scope').textContent;
});
results.decP15Cost = await decA(dec2, 'cost');
results.decP15Where = await decA(dec2, 'where');
results.decP15Known = await decA(dec2, 'known');
results.decP15Unknown = await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="unknown"] li').allTextContents();
results.decP15Source = await decA(dec2, 'source');
results.decP15Fresh = await decA(dec2, 'fresh');
// The append-only lifecycle history: first observed, removed, reactivated,
// last read - in date order, with the removal never worded as a sale.
results.decP15History = await dec2.locator('#detailModalInner .decision-card .dec-history li').evaluateAll(els => els.map(e => e.dataset.kind + '|' + e.querySelector('.dec-when').textContent.trim() + '|' + e.querySelector('.dec-what').firstChild.textContent.trim()));
results.decP15HistoryNote = ((await dec2.locator('#detailModalInner .decision-card .dec-row[data-q="history"] .dec-history-note').innerText()) || '').trim();
results.decP15PathEvidenceLine = await dec2.locator('#detailModalInner .prov-available .prov-line').filter({ hasText: 'Path evidence' }).locator('.prov-v').innerText();
results.decP15GapsNamePathKind = !/Purchase link not on file|Acquisition path not yet verified/.test(await dec2.locator('#detailModalInner .decision-card .dec-gaps').innerText());
await dec2.close();
// The history table missing (migration 021 not applied on a deployment).
const dec3 = await newPage({ viewport: { width: 1200, height: 900 } });
await dec3.goto(BASE_URL + '?history=none#/lands/p15', { waitUntil: 'networkidle' });
await dec3.waitForTimeout(700);
results.decHistoryMissing = await decA(dec3, 'history');
await dec3.close();

// Acquisition-path sprint (2026-10-01): the acquisition path is ENRICHMENT.
// An Available row with no verified process (ptx6, Liberty TX) is still published and
// opens on HOW TO ACQUIRE with "Not yet verified" and its official source;
// a verified row (p3, ptx3) shows one truthful primary action, method,
// instructions, official source and last-verified date.
const acqPage = await newPage({ viewport: { width: 1200, height: 900 } });
await acqPage.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
await acqPage.waitForTimeout(600);
results.acqWithheldLineCount = await acqPage.locator('#ledgerWithheldAcq').count();
await acqPage.close();
const acqP16 = await newPage({ viewport: { width: 1200, height: 900 } });
await acqP16.goto(TX_BASE_URL + '#/lands/ptx6', { waitUntil: 'networkidle' });
await acqP16.waitForTimeout(600);
const acq16 = acqP16.locator('#detailModalInner .acquire-card');
results.acqP16State = await acq16.locator('.acq-block').getAttribute('data-acq-state');
results.acqP16Rows = await acq16.locator('.acq-dl:not(.acq-cost) dt').evaluateAll(els => els.map(dt => dt.textContent.trim() + ' | ' + dt.nextElementSibling.textContent.trim()));
results.acqP16SourceHref = await acq16.locator('.acq-dl dd a').first().getAttribute('href');
results.acqP16NoCta = await acq16.locator('.acq-cta').count();
results.acqP16PendingNotError = await acq16.locator('.acq-pending').evaluate(e => !e.closest('.bad, .warn, .err'));
await acqP16.close();
// A separate page: a hash-only goto is a same-document navigation and would
// never run the cold-start deep link (see CLAUDE.md, Phase 58).
const acqP3 = await newPage({ viewport: { width: 1200, height: 900 } });
await acqP3.goto(BASE_URL + '#/lands/p3', { waitUntil: 'networkidle' });
await acqP3.waitForTimeout(600);
const acqBlock = acqP3.locator('#detailModalInner .acquire-card');
results.acqP3Heads = await acqBlock.locator('.acq-h').allTextContents();
results.acqP3Cta = await acqBlock.locator('.acq-cta').evaluate(a => a.textContent.trim() + ' | ' + a.getAttribute('href'));
results.acqP3Labels = await acqBlock.locator('.acq-dl:not(.acq-cost) dt').allTextContents();
// 2026-10-05: the cost breakdown is its own list ('What it costs').
results.acqP3CostLabels = await acqBlock.locator('.acq-cost dt').allTextContents();
results.acqP3CostText = (await acqBlock.locator('.acq-cost').innerText()).replace(/\s+/g, ' ').trim();
results.acqP3Forms = await acqBlock.locator('.acq-forms li').evaluateAll(els => els.map(li => li.innerText.replace(/\s+/g, ' ').trim()));
results.acqP3NeverPurchasePrice = !/purchase price/i.test(await acqP3.locator('#detailModalInner').innerText());
results.acqP3Availability = await acqBlock.locator('.acq-why-link a').evaluate(a => a.textContent.trim() + ' | ' + a.getAttribute('href'));
results.acqP3FirstSection = await acqP3.locator('#detailModalInner .detail-section').first().getAttribute('data-section');
results.acqP3NoScoreWords = !/\b(score|badge|recommend|rating|AI)\b/.test(await acqBlock.innerText());
await acqP3.close();
const acqTx = await newPage({ viewport: { width: 1200, height: 900 } });
await acqTx.goto(TX_BASE_URL + '#/lands/ptx3', { waitUntil: 'networkidle' });
await acqTx.waitForTimeout(600);
const acqTxBlock = acqTx.locator('#detailModalInner .acquire-card');
results.acqTxWhy = ((await acqTxBlock.locator('.acq-why-text').textContent()) || '').trim();
results.acqTxCta = await acqTxBlock.locator('.acq-cta').evaluate(a => a.textContent.trim() + ' | ' + a.getAttribute('href'));
results.acqTxAvailability = await acqTxBlock.locator('.acq-why-link a').evaluate(a => a.textContent.trim() + ' | ' + a.getAttribute('href'));
results.acqTxOfficial = await acqTxBlock.locator('.acq-dl dt', { hasText: /^Official source$/ }).locator('xpath=following-sibling::dd[1]//a').first().evaluate(a => a.textContent.trim() + ' | ' + a.getAttribute('href'));
results.acqTxVerified = await acqTxBlock.locator('.acq-dl dt', { hasText: 'Last verified' }).locator('xpath=following-sibling::dd[1]').innerText();
await acqTx.close();

// Customer-value sprint: the Auction decision block (seven questions) on an
// upcoming auction whose parcel is ALSO under a certificate (p1 / p4), and
// on a past-due auction (p13) whose result the source never published;
// the Certificate decision block (six questions) on p4; the cross-ledger
// line says "currently" / "previously" from stored status only.
const aucDec = await newPage({ viewport: { width: 1200, height: 900 } });
await aucDec.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
await aucDec.waitForTimeout(600);
results.aucDecQuestions = await aucDec.locator('#detailModalInner .decision-card .dec-q').allTextContents();
results.aucDecP1When = await decA(aucDec, 'when');
results.aucDecP1Bid = await decA(aucDec, 'bid');
results.aucDecP1Related = await decA(aucDec, 'related');
results.aucDecP1Result = await decA(aucDec, 'result');
results.aucDecP1Source = await decA(aucDec, 'source');
results.aucRelatedWhen = await aucDec.locator('#detailModalInner .related-record').evaluateAll(els => els.map(e => e.dataset.source + ':' + e.dataset.when + ':' + e.querySelector('.related-when').textContent.trim()));
results.aucDecNoScoreWords = !/\b(score|badge|recommend|deal quality|rating|confidence)\b/i.test(await aucDec.locator('#detailModalInner .decision-card').innerText());
await aucDec.close();
const aucPast = await newPage({ viewport: { width: 1200, height: 900 } });
await aucPast.goto(BASE_URL + '#/auctions/p13', { waitUntil: 'networkidle' });
await aucPast.waitForTimeout(600);
results.aucDecP13Result = await decA(aucPast, 'result');
results.aucDecP13ResultNeverSold = !/\bsold\b|\bredeemed\b/i.test(await decA(aucPast, 'result').then(t => t.replace(/whether it sold, was redeemed, cancelled or postponed is not recorded/i, '')));
await aucPast.close();
const certDec = await newPage({ viewport: { width: 1200, height: 900 } });
await certDec.goto(BASE_URL + '#/certificates/p4', { waitUntil: 'networkidle' });
await certDec.waitForTimeout(600);
results.certDecQuestions = await certDec.locator('#detailModalInner .decision-card .dec-q').allTextContents();
results.certDecWhat = await decA(certDec, 'what');
results.certDecAmount = await decA(certDec, 'amount');
results.certDecTerms = await decA(certDec, 'terms');
results.certDecRedemption = await decA(certDec, 'redemption');
results.certDecRelated = await decA(certDec, 'related');
results.certDecNavHasDecision = await certDec.locator('#detailModalInner .detail-nav button[data-covers~="decision"]').count();
await certDec.close();
// The certificate export: the certificate's own published facts plus the
// two app-computed figures the card shows, and nothing internal.
const certExp = await newPage({ viewport: { width: 1200, height: 900 } });
await certExp.goto(BASE_URL + '#/certificates', { waitUntil: 'networkidle' });
await certExp.waitForTimeout(500);
const certDl = certExp.waitForEvent('download');
await clickInFilters(certExp, '#exportCsvBtn');
const certCsv = await certDl;
{
  const text = fs.readFileSync(await certCsv.path(), 'utf8');
  const header = text.split(/\r?\n/)[0].split(',');
  results.certCsvHeader = header;
  results.certCsvHeaderLacks = ['publication', 'provenance', 'basis', 'harvester_source', 'Lien Notes', 'Opening Bid', 'Fees', 'Year Built'].every(h => !header.some(c => c.toLowerCase().includes(h.toLowerCase())));
}
await certExp.close();

// --- Auction-outcome evidence sprint: every outcome state from the same
// rules the page uses (window.__tdwOutcome), on synthetic events; p13's
// real decision row ("Outcome not published", from its closed-feed
// observation); the auction export's outcome columns; the auction ->
// Available relationship only with BOTH facts verified. ---
const outPage = await newPage({ viewport: { width: 1200, height: 900 } });
await outPage.goto(BASE_URL + '#/auctions/p13', { waitUntil: 'networkidle' });
await outPage.waitForTimeout(600);
results.outcomeP13Result = await decA(outPage, 'result');
results.outcomeP13Kicker = await outPage.evaluate(() => window.__tdwAuctionOutcomeState({ id: 'p13', source: 'auction', sale_date: '2020-01-01' }).label);
results.outcomeStates = await outPage.evaluate(() => {
  const O = window.__tdwOutcome;
  const url = 'https://jackson.realtaxdeed.com/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=09/29/2026';
  const closed = (raw, outcome, lifecycle) => ({ feed: 'closed', raw_status: raw, outcome, lifecycle, observed_at: '2026-09-30T15:00:00Z', evidence_url: url });
  const ev = (o) => Object.assign({ id: 'x', case_no: '2024 TD 0001', scheduled_sale_date: '2026-09-29', lifecycle: 'completed', outcome: 'unknown', outcome_raw: null, outcome_observed_at: null, winning_bid: null, event_url: url }, o);
  const st = (e, c) => O.eventOutcomeState(e, c, null);
  const sold = st(ev({ outcome: 'sold', outcome_raw: 'Auction Sold', outcome_observed_at: '2026-09-30T15:00:00Z', winning_bid: 12300 }), closed('Auction Sold', 'sold', 'completed'));
  const soldNoAmount = st(ev({ outcome: 'sold', outcome_raw: 'Auction Sold', outcome_observed_at: '2026-09-30T15:00:00Z' }), closed('Auction Sold', 'sold', 'completed'));
  return {
    sold: sold.label, soldProv: O.outcomeProvenanceText(sold, null).replace(/<[^>]+>/g, ''),
    soldNoAmount: O.outcomeProvenanceText(soldNoAmount, null).replace(/<[^>]+>/g, '').includes('Sale amount: not published'),
    struck: st(ev({ outcome: 'struck_off', outcome_raw: 'Struck Off' }), null).label,
    withdrawn: st(ev({ lifecycle: 'withdrawn', outcome_raw: 'Withdrawn' }), null).label,
    cancelled: st(ev({ lifecycle: 'cancelled', outcome_raw: 'Canceled per County' }), null).label,
    redeemed: st(ev({ outcome: 'redeemed', lifecycle: 'cancelled', outcome_raw: 'Redeemed' }), null).label,
    // a cancelled lifecycle WITHOUT the source's wording is not verified
    cancelledNoWording: st(ev({ lifecycle: 'cancelled' }), null).label,
    notPublished: st(ev({}), closed(null, 'unknown', 'completed')).label,
    notVerified: st(ev({}), null).label,
    unreviewedWording: st(ev({}), closed('Canceled per Bankruptcy', 'unknown', 'completed')),
    passedDateOnly: st(ev({ lifecycle: 'completed' }), null).verified,
    scheduled: st(ev({ scheduled_sale_date: '2999-01-01', lifecycle: 'scheduled' }), null).label
  };
});
results.outcomeRelation = await outPage.evaluate(() => {
  const O = window.__tdwOutcome;
  const auc = { id: 'a1', source: 'auction', state: 'FL', county: 'Jackson', parcel: '21-4N', case_no: '2024 TD 0001', sale_date: '2026-09-29' };
  const laft = { id: 'l1', source: 'laft', state: 'FL', county: 'Jackson', parcel: '21-4N', case_no: 'L-9', status: 'available' };
  const unsold = () => ({ key: 'struck_off', verified: true, raw: 'Struck Off' });
  const unknown = () => ({ key: 'outcome_not_verified', verified: false });
  return {
    both: O.relation(auc, [laft], unsold),
    auctionOnly: O.relation(auc, [], unsold),
    availableOnly: O.relation(auc, [laft], unknown),
    fromAvailable: O.relation(laft, [auc], p => p.source === 'auction' ? unsold() : null),
    availableNoAuctionResult: O.relation(laft, [auc], () => unknown())
  };
});
const aucOutDl = outPage.waitForEvent('download');
await outPage.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await outPage.waitForTimeout(400);
await clickInFilters(outPage, '#exportCsvBtn');
{
  const text = fs.readFileSync(await (await aucOutDl).path(), 'utf8');
  const header = text.split(/\r?\n/)[0].split(',');
  results.aucExportOutcomeCols = ['Auction Outcome', 'Outcome Source Wording', 'Outcome Observed', 'Outcome Evidence URL', 'Published Sale Amount'].every(c => header.includes(c));
  results.aucExportNoGovernance = !header.some(h => /publication|provenance|harvester|governance|bidder|purchaser|winning_bidder/i.test(h));
  results.aucExportNeverSoldWithoutEvidence = !/Sold - verified/.test(text);
}
await outPage.close();

// The three new Available filters (land use, coordinates on file, county
// value on file) - each on a stored field; reset clears them.
const filtPage = await newPage({ viewport: { width: 1200, height: 900 } });
await filtPage.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
await filtPage.waitForTimeout(500);
if ((await filtPage.locator('#expandAllBtn').isVisible()) && (await filtPage.locator('#expandAllBtn').textContent()) === 'Expand all') { await filtPage.click('#expandAllBtn'); await filtPage.waitForTimeout(150); }
if (!(await filtPage.locator('#filtersPanel').evaluate(el => el.classList.contains('open')))) { await filtPage.click('#filtersToggle'); await filtPage.waitForTimeout(250); }
const filtCards = () => filtPage.locator('#main .prop-card');
results.availLandUseOptions = await filtPage.locator('#availLandUseFilter option').allTextContents();
await filtPage.selectOption('#availLandUseFilter', 'Vacant residential'); await filtPage.waitForTimeout(200);
results.availAfterLandUse = await filtCards().count();
await filtPage.selectOption('#availLandUseFilter', 'any'); await filtPage.waitForTimeout(200);
await filtPage.check('#availGeocoded'); await filtPage.waitForTimeout(200);
results.availAfterGeocoded = await filtCards().count();
results.availGeocodedCardAddress = ((await filtCards().first().locator('.prop-address, .detail-address, h3').first().textContent()) || '').trim();
await filtPage.uncheck('#availGeocoded'); await filtPage.waitForTimeout(200);
await filtPage.check('#availValues'); await filtPage.waitForTimeout(200);
results.availAfterValues = await filtCards().count();
await filtPage.click('#resetBtn'); await filtPage.waitForTimeout(250);
results.availAfterResetAll = await filtCards().count();
results.availResetClearsNew = (await filtPage.locator('#availGeocoded').isChecked()) === false && (await filtPage.locator('#availValues').isChecked()) === false && (await filtPage.inputValue('#availLandUseFilter')) === 'any';
// The Available export: published fields only, no governance / provenance
// internals, the withheld row (p14) absent, the typed path present.
const availDl = filtPage.waitForEvent('download');
await clickInFilters(filtPage, '#exportCsvBtn');
const availCsv = await availDl;
results.availCsvFilename = availCsv.suggestedFilename();
{
  const text = fs.readFileSync(await availCsv.path(), 'utf8');
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(',');
  results.availCsvHeaderHas = ['Purchase Path', 'Purchase Path Scope', 'Purchase Link', 'Availability Status', 'Latitude', 'Last Read From Source', 'Acquisition Path', 'Acquisition Steps (published by the source)', 'County Office', 'County Phone', 'County E-mail', 'County Address (in person)', 'County Mailing Address', 'Application / Instructions Document', 'Matched To Source By'].every(h => header.includes(h));
  results.availCsvHeaderLacks = ['publication_status', 'Publication Status', 'Provenance', 'Basis', 'harvester_source', 'Data Source'].every(h => !header.some(c => c.toLowerCase().includes(h.toLowerCase())));
  results.availCsvRowCount = lines.length - 1;
  results.availCsvNoWithheld = !text.includes('Restricted Rd');
  const p15Line = lines.find(l => l.includes('15 Manatee Ln')) || '';
  results.availCsvP15Path = p15Line.includes('County purchase-instructions page (published by the source)') && p15Line.includes('https://www.citrusclerk.example.gov/lands-available/how-to-purchase');
  results.availCsvP15Acquisition = p15Line.includes('Multi-step county process') && p15Line.includes('taxdeeds@example.gov') && p15Line.includes('case_no CI-7') && p15Line.includes('application.pdf');
}
await filtPage.close();

// The Map preview for an Available row leads with availability, then the
// purchase path, then freshness (last verified / source date).
// (bayPreviewText above already covers the Bay row; this checks the labels.)

// Admin publication governance panel: admins only; lists the state's
// registry sources with status / restrictions / latest decision; the form
// refuses RESTRICTED without a reason and an approval without evidence,
// then records an append-only review row.
// (2026-09-30: the panel lives in its own admin-only view - account menu
// "Source Publication Governance" or #/governance - never inline on the main
// workspace. The checks below open it the way an admin does, then exercise
// the unchanged panel.)
const adminPub = await newPage({ viewport: { width: 1200, height: 900 } });
await adminPub.goto(BASE_URL + '?profile=admin' + '#/auctions', { waitUntil: 'networkidle' });
await adminPub.waitForTimeout(900);
results.govWorkspace = {
  inlinePanelVisible: await adminPub.locator('#adminPublication').isVisible(),
  panelInsideView: await adminPub.evaluate(() => !!document.querySelector('#governanceModal #adminPublication')),
  panelOnWorkspace: await adminPub.evaluate(() => !!document.querySelector('#app > #adminPublication, main #adminPublication, .page #adminPublication')),
  approvalsVisible: await adminPub.locator('#adminApprovals').isVisible(),
  approvalRows: (await adminPub.locator('#adminApprovalsList > *').count()) > 0
};
await adminPub.click('#accountBtn'); await adminPub.waitForTimeout(200);
// Account redesign (2026-12-09): governance left the avatar menu; an admin
// reaches it from admin.html (#adminGovernanceLink) or the #/governance route.
results.govMenu = {
  itemVisible: await adminPub.locator('#governanceMenuItem').isVisible(),
  inMenu: await adminPub.evaluate(() => !!document.querySelector('#accountMenu #governanceMenuItem')),
  adminVisible: await adminPub.locator('#adminAreaLink').isVisible(),
  order: await adminPub.locator('#accountMenu .account-item:not([hidden])').evaluateAll(els => els.map(e => e.id).filter(Boolean))
};
await adminPub.keyboard.press('Escape'); await adminPub.waitForTimeout(200);
// The in-app opener (the parked entry's own handler, as admin tools use it).
await adminPub.evaluate(() => document.getElementById('governanceMenuItem').click()); await adminPub.waitForTimeout(700);
results.govOpened = {
  viewVisible: await adminPub.locator('#governanceModal').isVisible(),
  hash: await adminPub.evaluate(() => location.hash),
  menuClosed: await adminPub.locator('#accountMenu').isHidden(),
  title: ((await adminPub.locator('#governanceTitle').textContent()) || '').trim()
};
results.adminPubVisible = await adminPub.locator('#adminPublication').isVisible();
results.adminPubSources = await adminPub.locator('#adminPublicationList .admin-pub-row').evaluateAll(els => els.map(e => e.dataset.source + ':' + e.querySelector('.admin-pub-status').textContent.trim()));
results.adminPubBrowardMeta = ((await adminPub.locator('#adminPublicationList .admin-pub-row[data-source="fl_laft_broward_candidate"] .admin-pub-meta').textContent()) || '').replace(/\s+/g, ' ').trim();
results.adminPubPioneerReview = ((await adminPub.locator('#adminPublicationList .admin-pub-row[data-source="fl_laft_pioneer"] .admin-pub-review').innerText()) || '').replace(/\s+/g, ' ').trim();
const pdfForm = adminPub.locator('#adminPublicationList .admin-pub-form[data-source="fl_laft_pdfs"]');
await pdfForm.locator('select[name="publication_status"]').selectOption('RESTRICTED');
await pdfForm.locator('input[name="restrictions"]').fill('');
await pdfForm.locator('button[type="submit"]').click(); await adminPub.waitForTimeout(150);
results.adminPubRefusesRestrictedWithoutReason = ((await pdfForm.locator('.admin-pub-msg').textContent()) || '').trim();
results.adminPubInsertsAfterRefusal = await adminPub.evaluate(() => (window.__stubReviewInserts || []).length);
await pdfForm.locator('input[name="restrictions"]').fill('vendor terms forbid redistribution - under review');
await pdfForm.locator('input[name="decision_note"]').fill('pending counsel');
await pdfForm.locator('input[name="next_review"]').fill('2026-12-01');
await pdfForm.locator('button[type="submit"]').click(); await adminPub.waitForTimeout(400);
results.adminPubInserted = await adminPub.evaluate(() => (window.__stubReviewInserts || []).map(r => [r.state, r.source_id, r.publication_status, r.restrictions, r.decision_note, r.next_review, r.evidence]));
results.adminPubPdfsReviewAfter = ((await adminPub.locator('#adminPublicationList .admin-pub-row[data-source="fl_laft_pdfs"] .admin-pub-review').innerText()) || '').replace(/\s+/g, ' ').trim();
const htmlForm = adminPub.locator('#adminPublicationList .admin-pub-form[data-source="fl_laft_html"]');
await htmlForm.locator('select[name="publication_status"]').selectOption('APPROVED');
await htmlForm.locator('button[type="submit"]').click(); await adminPub.waitForTimeout(150);
results.adminPubRefusesApprovalWithoutEvidence = ((await htmlForm.locator('.admin-pub-msg').textContent()) || '').trim();
// Back closes the view (its own history layer) and returns to the workspace.
await adminPub.goBack(); await adminPub.waitForTimeout(400);
results.govClosedByBack = { hidden: await adminPub.locator('#governanceModal').isHidden(), hash: await adminPub.evaluate(() => location.hash) };
await adminPub.close();
// An admin can open the view straight from its route (cold start).
const govRoute = await newPage({ viewport: { width: 1200, height: 900 } });
await govRoute.goto(BASE_URL + '?profile=admin#/governance', { waitUntil: 'networkidle' });
await govRoute.waitForTimeout(900);
results.govAdminRoute = { visible: await govRoute.locator('#governanceModal').isVisible(), rows: await govRoute.locator('#adminPublicationList .admin-pub-row').count(), hash: await govRoute.evaluate(() => location.hash) };
await govRoute.close();
// Phone width: the account menu entry and the view both fit at 360px.
const govPhone = await newPage({ viewport: { width: 360, height: 780 } });
await govPhone.goto(BASE_URL + '?profile=admin' + '#/auctions', { waitUntil: 'networkidle' });
await govPhone.waitForTimeout(900);
await govPhone.click('#accountBtn'); await govPhone.waitForTimeout(200);
const phoneItem = await govPhone.locator('#adminAreaLink').isVisible();
await govPhone.keyboard.press('Escape'); await govPhone.waitForTimeout(200);
await govPhone.evaluate(() => { location.hash = '#/governance'; }); await govPhone.waitForTimeout(700);
results.govPhone = {
  itemVisible: phoneItem,
  viewVisible: await govPhone.locator('#governanceModal').isVisible(),
  noHorizontalScroll: await govPhone.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
  formFits: await govPhone.evaluate(() => { const f = document.querySelector('#adminPublicationList .admin-pub-form'); return !!f && f.getBoundingClientRect().right <= window.innerWidth + 1; })
};
await govPhone.close();
// A non-admin never sees the panel; a deployment without the reviews table
// disables the form but still shows the registry state.
const nonAdmin = await newPage({ viewport: { width: 1200, height: 900 } });
await nonAdmin.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await nonAdmin.waitForTimeout(700);
results.adminPubHiddenForCustomer = await nonAdmin.locator('#adminPublication').isHidden();
await nonAdmin.click('#accountBtn'); await nonAdmin.waitForTimeout(200);
results.govCustomerMenu = { itemVisible: await nonAdmin.locator('#governanceMenuItem').isVisible(), accountMenuOpen: await nonAdmin.locator('#accountMenu').isVisible() };
await nonAdmin.keyboard.press('Escape'); await nonAdmin.waitForTimeout(200);
// Typing the route into an open app: refused - view stays closed, hash rewritten, nothing fetched.
await nonAdmin.evaluate(() => { location.hash = '#/governance'; }); await nonAdmin.waitForTimeout(500);
results.govCustomerTypedRoute = { viewHidden: await nonAdmin.locator('#governanceModal').isHidden(), hash: await nonAdmin.evaluate(() => location.hash), rows: await nonAdmin.locator('#adminPublicationList .admin-pub-row').count() };
await nonAdmin.close();
// Cold start at the route as a normal user: refused the same way.
const custRoute = await newPage({ viewport: { width: 1200, height: 900 } });
await custRoute.goto(BASE_URL + '#/governance', { waitUntil: 'networkidle' });
await custRoute.waitForTimeout(900);
results.govCustomerColdRoute = { viewHidden: await custRoute.locator('#governanceModal').isHidden(), hash: await custRoute.evaluate(() => location.hash), rows: await custRoute.locator('#adminPublicationList .admin-pub-row').count(), menuItemHidden: await custRoute.locator('#governanceMenuItem').isHidden() };
await custRoute.close();
const noReviews = await newPage({ viewport: { width: 1200, height: 900 } });
await noReviews.goto(BASE_URL + '?profile=admin&reviews=none#/governance', { waitUntil: 'networkidle' });
await noReviews.waitForTimeout(900);
results.adminPubNoTableReviewText = ((await noReviews.locator('#adminPublicationList .admin-pub-row[data-source="fl_laft_pdfs"] .admin-pub-review').innerText()) || '').replace(/\s+/g, ' ').trim();
results.adminPubNoTableFormDisabled = await noReviews.locator('#adminPublicationList .admin-pub-form[data-source="fl_laft_pdfs"] button[type="submit"]').isDisabled();
await noReviews.close();


// Every generated state page (scripts/build_state_page.py) carries the same
// governance navigation: admin menu entry + #/governance view; refused for a
// normal user; never inline on the workspace.
results.govStatePages = {};
for (const file of ['mi', 'wy', 'sc', 'co', 'wi']) {
  const url = BASE_URL.replace(/index\.html$/, `${file}.html`);
  const adm = await newPage({ viewport: { width: 1200, height: 900 } });
  await adm.goto(url + '?profile=admin#/governance', { waitUntil: 'networkidle' });
  await adm.waitForTimeout(800);
  const admView = await adm.locator('#governanceModal').isVisible();
  const admHash = await adm.evaluate(() => location.hash);
  const onWorkspace = await adm.evaluate(() => !document.querySelector('#governanceModal #adminPublication'));
  await adm.close();
  const usr = await newPage({ viewport: { width: 1200, height: 900 } });
  await usr.goto(url + '#/governance', { waitUntil: 'networkidle' });
  await usr.waitForTimeout(800);
  results.govStatePages[file] = { admView, admHash, onWorkspace,
    userView: await usr.locator('#governanceModal').isVisible(), userItem: await usr.locator('#governanceMenuItem').isVisible(),
    userHashRewritten: (await usr.evaluate(() => location.hash)) !== '#/governance' };
  await usr.close();
}

// ==================== Unified navigation (2026-09-30) ====================
// Routes, the Map page's state / ledger / county context, the scoped county
// select, the operating Dashboard, and the compatibility of every existing
// hash. Each cold start is its own newPage() (see the Phase 58 note above).
const navMap = await newPage({ viewport: { width: 1200, height: 900 } });
await navMap.goto(BASE_URL + '#/map?ledger=laft&county=Bay', { waitUntil: 'networkidle' });
await navMap.waitForTimeout(600);
results.navMapDeepVisible = await navMap.locator('#pageMap').evaluate(el => !el.hidden);
results.navMapDeepLit = await navMap.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
results.navMapDeepLaftPill = await navMap.locator('#mapLedgerPills [data-ledger="laft"]').evaluate(el => el.classList.contains('on'));
results.navMapDeepCounty = await navMap.locator('#mapCountySelect').inputValue();
results.navMapDeepContext = await mapSelectionText(navMap);
results.navMapDeepHash = await navMap.evaluate(() => location.hash);
results.navMapStateOptions = await navMap.locator('#stateSelect option').evaluateAll(els => els.map(e => e.value + ':' + e.textContent));
results.navMapStateValue = await navMap.locator('#stateSelect').inputValue();
results.navMapHasNoOwnStateSelect = (await navMap.locator('#pageMap select[aria-label="State"], #mapStateSelect').count()) === 0;
results.navMapAllLedgersLabel = ((await navMap.locator('#mapLedgerPills [data-ledger="all"]').textContent()) || '').trim();
results.navMapCertPillLabel = ((await navMap.locator('#mapLedgerPills [data-ledger="certificate"]').textContent()) || '').trim();
// The county select lists only counties with inventory in the selected
// ledger, with that ledger's count - and a county that has none in the
// newly chosen ledger falls back to All Counties.
results.navMapLaftCountyOptions = await navMap.locator('#mapCountySelect option').evaluateAll(els => els.map(e => e.textContent));
await navMap.click('#mapLedgerPills [data-ledger="certificate"]');
await navMap.waitForTimeout(300);
results.navMapCertCountyOptions = await navMap.locator('#mapCountySelect option').evaluateAll(els => els.map(e => e.textContent));
results.navMapCertCountyValue = await navMap.locator('#mapCountySelect').inputValue();
results.navMapCertContext = await mapSelectionText(navMap);
results.navMapCertHash = await navMap.evaluate(() => location.hash);
results.navMapCertBubbleCount = await navMap.locator('#exploreMapCanvas .cluster-bubble').count();
await navMap.click('#mapLedgerPills [data-ledger="all"]');
await navMap.waitForTimeout(300);
results.navMapAllCountyOptions = await navMap.locator('#mapCountySelect option').evaluateAll(els => els.map(e => e.textContent));
results.navMapAllHash = await navMap.evaluate(() => location.hash);
await openSearch(navMap); await navMap.fill('#globalSearchInput', 'Oak');
await navMap.press('#globalSearchInput', 'Enter');
await navMap.waitForTimeout(300);
results.navMapSearchHash = await navMap.evaluate(() => location.hash);
// The ledger picked on the Map page does not leak into the List page's
// own ledger and back.
await openListPage(navMap);
await navMap.waitForTimeout(300);
results.navMapToListHash = await navMap.evaluate(() => location.hash);
results.navMapToListLit = await navMap.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
await navMap.click('.nav-item[data-page="map"]');
await navMap.waitForTimeout(300);
results.navListToMapHashKeepsContext = await navMap.evaluate(() => location.hash);
await navMap.close();

// ============================================================
// Admin area (/admin, 2026-09-30). ?stubauth=1 switches the stub to its
// stand-in for Supabase Auth + row-level security (a server-held user table,
// a password check, a session, own-row profile reads - see the stub). The
// passwords typed here are the stub's FIXTURE passwords for fake accounts.
// admin.html decides only from the server's answer; the shell is hidden
// until then, and anyone else is sent to the normal application.
// ============================================================
{
  const ADMIN_URL = BASE_URL.replace(/index\.html$/, 'admin.html') + '?stubauth=1';
  const APP_URL = BASE_URL + '?stubauth=1';
  const signIn = async (pg, email, password) => {
    await pg.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg.fill('#email', email);
    await pg.fill('#password', password);
    await pg.click('#signInBtn');
    await pg.waitForTimeout(600);
  };
  const onAdminShell = async pg => pg.evaluate(() => /admin\.html/.test(location.pathname) && !document.getElementById('adminShell').hidden);
  const openAdmin = async pg => { await pg.goto(ADMIN_URL, { waitUntil: 'networkidle' }); await pg.waitForTimeout(600); };

  // No session at all: /admin sends you to the normal sign-in flow.
  const anon = await newPage({ viewport: { width: 1000, height: 800 } });
  await openAdmin(anon);
  results.adminAnonRedirected = await anon.evaluate(() => /index\.html$/.test(location.pathname));
  results.adminAnonShellShown = (await anon.locator('#adminShell').count()) > 0 && await anon.locator('#adminShell').isVisible();
  await anon.close();

  // 1. A normal user signs in normally and sees the normal application.
  const normal = await newPage({ viewport: { width: 1000, height: 800 } });
  await signIn(normal, 'normal@example.com', 'fixture-normal-pass');
  results.adminNormalAppVisible = await normal.locator('#app').isVisible();
  results.adminNormalMenuLinkHidden = await normal.locator('#adminAreaLink').isHidden();
  // 3. ... and cannot open /admin by typing it.
  await openAdmin(normal);
  results.adminNormalRedirected = await normal.evaluate(() => /index\.html$/.test(location.pathname));
  // 7. Client state cannot grant admin: every flag a page could set is ignored.
  await normal.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  await normal.evaluate(() => {
    for (const store of [localStorage, sessionStorage]) {
      store.setItem('is_admin', 'true'); store.setItem('IS_ADMIN', 'true'); store.setItem('role', 'admin'); store.setItem('tdw-admin', '1');
    }
    window.IS_ADMIN = true;
  });
  await openAdmin(normal);
  results.adminTamperRedirected = await normal.evaluate(() => /index\.html$/.test(location.pathname));
  results.adminTamperShellShown = await onAdminShell(normal);
  await normal.close();

  // 9. Wrong admin credentials are rejected: an error, no session, no admin area.
  const bad = await newPage({ viewport: { width: 1000, height: 800 } });
  await signIn(bad, 'admin@example.com', 'not-the-password');
  results.adminBadCredsError = ((await bad.locator('#authMsg').textContent()) || '').trim().length > 0;
  results.adminBadCredsAppHidden = await bad.locator('#app').isHidden();
  await openAdmin(bad);
  results.adminBadCredsRedirected = await bad.evaluate(() => /index\.html$/.test(location.pathname));
  await bad.close();

  // 4-5. The admin signs in, sees the Admin link, and opens /admin.
  const adm = await newPage({ viewport: { width: 1000, height: 800 } });
  await signIn(adm, 'admin@example.com', 'fixture-admin-pass');
  results.adminAppVisible = await adm.locator('#app').isVisible();
  results.adminMenuLinkShown = await adm.locator('#adminAreaLink').isVisible() || !(await adm.locator('#adminAreaLink').evaluate(el => el.hidden));
  await openAdmin(adm);
  results.adminShellShown = await onAdminShell(adm);
  results.adminIdentityText = ((await adm.locator('#adminIdentity').textContent()) || '').trim();
  results.adminShellShowsNoEmail = !/@/.test((await adm.locator('#adminShell').textContent()) || '');
  // Admin source panel (all-sources enrichment engine): the unified inventory
  // with the three governance states kept apart, filterable by state / type.
  // (2026-11-25: the admin page shows one tab at a time - open Sources first.)
  await adm.click('#adminTabs [data-tab="sources"]');
  await adm.waitForSelector('#adminSourcesList tr[data-source]', { timeout: 5000 }).catch(() => {});
  // 2026-12-07: the first 40 rows are drawn; "Show all" draws the rest.
  results.adminSourcesFirstRows = await adm.locator('#adminSourcesList tr[data-source]').count();
  await adm.click('#adminSourcesShowAll');
  results.adminSourcesRows = await adm.locator('#adminSourcesList tr[data-source]').count();
  results.adminSourcesGovernanceKinds = await adm.evaluate(() => [...new Set([...document.querySelectorAll('#adminSourcesList tr[data-governance]')].map(r => r.dataset.governance))].sort().join(','));
  results.adminSourcesStatusText = ((await adm.locator('#adminSourcesStatus').textContent()) || '').trim();
  await adm.selectOption('#adminSourcesGov', 'REVIEW_REQUIRED');
  await adm.click('#adminSourcesShowAll');
  results.adminSourcesReviewOnly = await adm.evaluate(() => [...document.querySelectorAll('#adminSourcesList tr[data-governance]')].every(r => r.dataset.governance === 'REVIEW_REQUIRED'));
  results.adminSourcesLgbsReason = await adm.evaluate(() => { const r = document.querySelector('#adminSourcesList tr[data-source="tx_lgbs_statewide_api"]'); return !!r && /lgbs-rights-audit/.test(r.textContent); });
  await adm.selectOption('#adminSourcesGov', '');
  await adm.selectOption('#adminSourcesState', 'LA');
  results.adminSourcesLaOnly = await adm.evaluate(() => { const rows = [...document.querySelectorAll('#adminSourcesList tr[data-source]')]; return rows.length > 0 && rows.every(r => r.firstElementChild.textContent === 'LA'); });
  await adm.selectOption('#adminSourcesState', '');
  await adm.selectOption('#adminSourcesType', 'PUBLIC_NOTICE');
  results.adminSourcesNoticeRows = await adm.locator('#adminSourcesList tr[data-source]').count();
  await adm.selectOption('#adminSourcesType', '');
  // Operator diagnostics (remediation, 2026-10-10): the per-dataset health
  // detail and per-county freshness detail that used to be rendered for
  // admins on the customer Dashboard are here now, and the collected
  // inventory by source is read on request for a chosen state.
  await adm.click('#adminTabs [data-tab="health"]');
  await adm.waitForSelector('#adminUnitList tr.unit-row', { timeout: 5000 }).catch(() => {});
  results.adminFreshnessHealthRows = await adm.locator('#adminFreshnessList tr.health-row').count();
  results.adminFreshnessUnitDetail = await adm.evaluate(() => { const r = document.querySelector('#adminUnitList tr.unit-row[data-county="Bay"]'); return r ? r.textContent.replace(/\s+/g, ' ').trim() : null; });
  await adm.click('#adminTabs [data-tab="inventory"]');
  await adm.selectOption('#adminInventoryState', 'MI');
  await adm.click('#adminInventoryLoad');
  await adm.waitForSelector('#adminInventoryList tr[data-source-id]', { timeout: 8000 }).catch(() => {});
  results.adminInventoryMi = await adm.evaluate(() => {
    const row = id => { const e = document.querySelector(`#adminInventoryList tr[data-source-id="${id}"]`); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
    return { status: (document.getElementById('adminInventoryStatus') || {}).textContent, lots: row('mi_detroit_landbank_lots'), programs: row('mi_detroit_landbank_programs') };
  });
  // Needs attention (2026-10-29): the first card, one row per (state, county,
  // source) unit, from recorded fields only. Default fixture registry: Bay's
  // pioneer read FAILED with a 403 category, Bradford's production source has
  // no read on record, Galveston's LGBS read is INCOMPLETE with no category;
  // ?brokenlinks=1 adds Citrus' list page BROKEN on two checks (p15 carries
  // it), ?unconfirmed=1 leaves Bay's p3 never confirmed and Citrus' p15 ten
  // days old. Current units (Alachua, Citrus' read, Dixie) and the never-read
  // candidate (Broward) are not listed.
  results.adminAttentionFirstCard = await adm.evaluate(() => { const c = document.querySelector('#adminShell > .admin-card'); return c ? c.id : null; });
  await adm.goto(BASE_URL.replace(/index\.html$/, 'admin.html') + '?stubauth=1&brokenlinks=1&unconfirmed=1', { waitUntil: 'networkidle' });
  await adm.waitForSelector('#adminAttentionList .attn-row', { timeout: 8000 }).catch(() => {});
  results.adminAttention = await adm.evaluate(() => {
    const rows = [...document.querySelectorAll('#adminAttentionList .attn-row')];
    const row = c => rows.find(r => r.dataset.county === c);
    const txt = c => { const r = row(c); return r ? r.textContent.replace(/\s+/g, ' ').trim() : null; };
    return {
      head: document.getElementById('adminAttentionLabel').textContent.trim(),
      states: [...document.querySelectorAll('#adminAttentionList .attn-state')].map(s => s.dataset.state),
      units: rows.map(r => `${r.dataset.state}|${r.dataset.county}|${r.dataset.source}|${r.dataset.kinds}`).sort(),
      flOrder: rows.filter(r => r.dataset.state === 'FL').map(r => r.dataset.county),
      bay403: /site blocks automated reads/.test(txt('Bay') || '') && /3 failed reads in a row/.test(txt('Bay') || ''),
      bayNever: /1 Available record withheld from customers: never confirmed by the source/.test(txt('Bay') || '') && /successful read of this county's list/.test(txt('Bay') || ''),
      bayHead: (row('Bay') || { querySelector: () => null }).querySelector('.attn-where') ? row('Bay').querySelector('.attn-where').textContent : null,
      citrusLink: /list page link is dead \(HTTP 404 since Oct 26\): https:\/\/x\/citrus-list/.test(txt('Citrus') || '') && /the current link \(the page or file moved\)/.test(txt('Citrus') || ''),
      citrusUnconfirmed: /1 Available record withheld from customers: not confirmed by the source since/.test(txt('Citrus') || ''),
      galvestonUnrecorded: /List read incomplete: reason not recorded/.test(txt('Galveston') || '') && /check the latest job log/.test(txt('Galveston') || ''),
      bradfordNoRead: /No read recorded for this source in this county/.test(txt('Bradford') || ''),
      status: document.getElementById('adminAttentionStatus').textContent.trim(),
      noIdentity: !/Oak Ave|Manatee Ln|\b333\b|\b1515\b|Bob|Lee Park/.test(document.getElementById('adminAttentionList').textContent)
    };
  });
  // A read that fails is named, never read as "Nothing needs attention".
  await adm.goto(BASE_URL.replace(/index\.html$/, 'admin.html') + '?stubauth=1&registry=none', { waitUntil: 'networkidle' });
  await adm.waitForTimeout(600);
  results.adminAttentionGapNamed = await adm.evaluate(() => ({
    status: document.getElementById('adminAttentionStatus').textContent.trim(),
    saysNothing: /^Nothing needs attention\.$/.test(document.getElementById('adminAttentionStatus').textContent.trim())
  }));
  // 8. Signing out removes admin access: redirected now, and on a revisit.
  await adm.click('#adminSignOut');
  await adm.waitForTimeout(600);
  results.adminSignOutRedirected = await adm.evaluate(() => /index\.html$/.test(location.pathname));
  await openAdmin(adm);
  results.adminAfterSignOutRedirected = await adm.evaluate(() => /index\.html$/.test(location.pathname));
  await adm.close();
}

// ============================================================
// Public sign-up with mandatory admin approval (2026-09-30). One browser
// context = one "server": a sign-up in one tab is seen by the admin in
// another (the stub keeps its user table as the server's database - see
// the stub). Lifecycle A-E.
// ============================================================
{
  const ctx = await browser.newContext({ viewport: { width: 1000, height: 800 } });
  const APP_URL = BASE_URL + '?stubauth=1';
  const ADMIN_URL = BASE_URL.replace(/index\.html$/, 'admin.html') + '?stubauth=1';
  const openAdmin = async pg => { await pg.goto(ADMIN_URL, { waitUntil: 'networkidle' }); await pg.waitForTimeout(600); };
  const onAdminShell = async pg => pg.evaluate(() => /admin\.html/.test(location.pathname) && !document.getElementById('adminShell').hidden);
  const fillSignUp = async (pg, email, password) => {
    await pg.click('.auth-tab[aria-pressed="false"]');
    await pg.fill('#firstName', 'Pat'); await pg.fill('#lastName', 'Example');
    await pg.fill('#email', email); await pg.fill('#password', password); await pg.fill('#passwordConfirm', password);
    await pg.click('#signInBtn');
    await pg.waitForTimeout(700);
  };
  const signIn = async (pg, email, password) => {
    await pg.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg.fill('#email', email); await pg.fill('#password', password);
    await pg.click('#signInBtn'); await pg.waitForTimeout(700);
  };

  // A. Anonymous visitor: the sign-up form is offered; /admin is refused.
  const visitor = await ctx.newPage();
  await visitor.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  await visitor.click('.auth-tab[aria-pressed="false"]');
  results.signupFormOffered = await visitor.locator('#passwordConfirm').isVisible() && await visitor.locator('#firstName').isVisible();
  results.signupButtonText = ((await visitor.locator('#signInBtn').textContent()) || '').trim();
  await openAdmin(visitor);
  results.signupAnonAdminRedirected = await visitor.evaluate(() => /index\.html$/.test(location.pathname));

  // B. A new user signs up: account created, profile pending (not admin),
  // the pending screen instead of the app, and /admin refused.
  await visitor.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(visitor, 'newcomer@example.com', 'fixture-newcomer-pass');
  results.signupPendingShown = await visitor.locator('#pendingGate').isVisible();
  results.signupPendingText = ((await visitor.locator('#pendingGate .auth-lead').textContent()) || '').trim();
  results.signupAppHidden = await visitor.locator('#app').isHidden();
  results.signupAuthMsgNotSignupsDisabled = !/signups? not allowed/i.test((await visitor.locator('#authMsg').textContent()) || '');
  results.signupProfile = await visitor.evaluate(async () => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const { data } = await createClient().from('profiles').select('approved,is_admin').maybeSingle();
    return data && { approved: data.approved, is_admin: data.is_admin };
  });
  results.signupNoLedgerRowsRendered = (await visitor.locator('#main .prop-card').count()) === 0;
  await openAdmin(visitor);
  results.signupPendingAdminRedirected = await visitor.evaluate(() => /index\.html$/.test(location.pathname));

  // E. Security: tampering grants nothing. The pending user tries to make
  // itself admin / approved through the API, and to approve itself with
  // is_admin smuggled in sign-up metadata - the server (RLS) changes nothing.
  await visitor.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  results.signupSelfPromote = await visitor.evaluate(async () => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const c = createClient();
    const { data: sess } = await c.auth.getSession();
    const id = sess.session.user.id;
    await c.from('profiles').update({ is_admin: true, approved: true }).eq('id', id);
    const { data } = await c.from('profiles').select('approved,is_admin').eq('id', id).maybeSingle();
    return { rowsChanged: (window.__stubProfileUpdates || []).slice(-1)[0].rows, after: data && { approved: data.approved, is_admin: data.is_admin } };
  });
  results.signupPendingSeesOnlyOwnRow = await visitor.evaluate(async () => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const { data } = await createClient().from('profiles').select('id,email').eq('approved', false);
    return (data || []).map(r => r.email);
  });
  await visitor.evaluate(() => {
    for (const store of [localStorage, sessionStorage]) { store.setItem('is_admin', 'true'); store.setItem('approved', 'true'); store.setItem('role', 'admin'); }
    window.IS_ADMIN = true;
  });
  await visitor.goto(APP_URL + '&approved=1&admin=1' + '#/auctions', { waitUntil: 'networkidle' });
  await visitor.waitForTimeout(600);
  results.signupTamperStillPending = await visitor.locator('#pendingGate').isVisible() && await visitor.locator('#app').isHidden();
  await openAdmin(visitor);
  results.signupTamperAdminRedirected = await visitor.evaluate(() => /index\.html$/.test(location.pathname));
  const sneaky = await ctx.newPage();
  await sneaky.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  results.signupMetadataIgnored = await sneaky.evaluate(async ([email, password]) => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const c = createClient();
    await c.auth.signUp({ email, password, options: { data: { is_admin: true, approved: true } } });
    const { data } = await c.from('profiles').select('approved,is_admin').maybeSingle();
    return data && { approved: data.approved, is_admin: data.is_admin };
  }, ['sneaky@example.com', 'fixture-sneaky-pass']);
  await sneaky.close();

  // C. The admin signs in, is recognised from the server-read profile,
  // opens /admin, sees the pending accounts and approves one.
  const admin = await ctx.newPage();
  await signIn(admin, 'admin@example.com', 'fixture-admin-pass');
  results.signupAdminAppVisible = await admin.locator('#app').isVisible();
  await openAdmin(admin);
  results.signupAdminShellShown = await onAdminShell(admin);
  results.signupAdminIdentityNoEmail = !/@/.test((await admin.locator('#adminIdentity').textContent()) || '');
  results.signupAdminPendingList = await admin.locator('#adminPendingList .admin-approval-row').evaluateAll(els => els.map(e => e.querySelector('.admin-approval-name').textContent.trim()));
  results.signupAdminPendingStatus = ((await admin.locator('#adminPendingStatus').textContent()) || '').trim();
  const row = admin.locator('#adminPendingList .admin-approval-row', { hasText: 'newcomer@example.com' });
  await admin.click('#adminTabs [data-tab="people"]');
  await row.locator('.admin-approve-btn').click();
  await admin.waitForTimeout(500);
  results.signupAdminPendingAfterApprove = await admin.locator('#adminPendingList .admin-approval-row').evaluateAll(els => els.map(e => e.querySelector('.admin-approval-name').textContent.trim()));
  results.signupAdminApproveRowsChanged = await admin.evaluate(() => (window.__stubProfileUpdates || []).slice(-1)[0].rows);
  // Approval e-mail (migration 030 + notify-approval): the admin page asks the
  // server to send what the approval queued - once on load (retry sweep) and
  // once after the approve - and never names a recipient (empty body).
  results.signupApproveNotifyCalls = await admin.evaluate(() => (window.__stubFnCalls || [])
    .filter(c => c.name === 'notify-approval').map(c => c.fields.join(',') || 'no-body-fields'));

  // D. The approved user signs in and uses the app; /admin is still refused.
  const member = await ctx.newPage();
  await signIn(member, 'newcomer@example.com', 'fixture-newcomer-pass');
  results.signupApprovedAppVisible = await member.locator('#app').isVisible();
  results.signupApprovedPendingHidden = await member.locator('#pendingGate').isHidden();
  results.signupApprovedLedgerRows = (await member.locator('#main .prop-card').count()) > 0;
  results.signupApprovedAdminLinkHidden = await member.locator('#adminAreaLink').evaluate(el => el.hidden);
  results.signupApprovedProfile = await member.evaluate(async () => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const { data } = await createClient().from('profiles').select('approved,is_admin').maybeSingle();
    return data && { approved: data.approved, is_admin: data.is_admin };
  });
  await openAdmin(member);
  results.signupApprovedAdminRedirected = await member.evaluate(() => /index\.html$/.test(location.pathname));
  results.signupApprovedAdminShellShown = await onAdminShell(member);
  await ctx.close();

  // "Signups not allowed for this instance": the visitor gets a clear
  // message, not Supabase's raw wording, and no account or session.
  const closed = await newPage({ viewport: { width: 1000, height: 800 } });
  await closed.goto(APP_URL + '&signupdisabled=1' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(closed, 'late@example.com', 'fixture-late-pass');
  results.signupDisabledMsg = ((await closed.locator('#authMsg').textContent()) || '').trim();
  results.signupDisabledNoSession = await closed.locator('#app').isHidden() && await closed.locator('#pendingGate').isHidden();
  await closed.close();

  // 2026-10-04 investor testing: the project's e-mail sender over its hourly
  // limit. The visitor is told plainly that NO account was created and what
  // to do; the form keeps what they typed.
  const limited = await newPage({ viewport: { width: 1000, height: 800 } });
  await limited.goto(APP_URL + '&emaillimit=1' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(limited, 'investor@example.com', 'fixture-investor-pass');
  results.signupRateLimitMsg = ((await limited.locator('#authMsg').textContent()) || '').trim();
  results.signupRateLimitKeepsForm = { email: await limited.inputValue('#email'), first: await limited.inputValue('#firstName'), mode: ((await limited.locator('#signInBtn').textContent()) || '').trim() };
  results.signupRateLimitNoSession = await limited.locator('#app').isHidden() && await limited.locator('#pendingGate').isHidden();
  await limited.close();

  // Signing in before confirming: a plain message and a Resend button that
  // calls auth.resend for the typed address.
  const unconf = await newPage({ viewport: { width: 1000, height: 800 } });
  await unconf.goto(APP_URL + '&unconfirmed=1' + '#/auctions', { waitUntil: 'networkidle' });
  results.resendHiddenInitially = await unconf.locator('#resendConfirmBtn').isHidden();
  await unconf.fill('#email', 'new@example.com');
  await unconf.fill('#password', 'fixture-new-pass');
  await unconf.click('#signInBtn');
  await unconf.waitForTimeout(300);
  results.signinUnconfirmedMsg = ((await unconf.locator('#authMsg').textContent()) || '').trim();
  results.resendVisibleAfterUnconfirmed = await unconf.locator('#resendConfirmBtn').isVisible();
  await unconf.click('#resendConfirmBtn');
  await unconf.waitForTimeout(300);
  results.resendCall = await unconf.evaluate(() => (window.__stubResendCalls || []).map(c => ({ type: c.type, email: c.email, redirect: !!(c.options && c.options.emailRedirectTo) })));
  results.resendMsg = ((await unconf.locator('#authMsg').textContent()) || '').trim();
  await unconf.close();

  // Server-side sign-up (self-signup Edge Function): the account is created
  // with no e-mail, the app signs in and lands on the pending-approval screen.
  const fnUp = await newPage({ viewport: { width: 1000, height: 800 } });
  await fnUp.goto(APP_URL + '&selfsignup=1' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(fnUp, 'client@example.com', 'fixture-client-pass');
  await fnUp.waitForTimeout(500);
  results.selfSignupCall = await fnUp.evaluate(() => (window.__stubFnCalls || []).map(c => ({ name: c.name, email: c.email, fields: c.fields })));
  results.selfSignupPending = { pending: await fnUp.locator('#pendingGate').isVisible(), app: await fnUp.locator('#app').isVisible(), gate: await fnUp.locator('#authGate').isVisible() };
  await fnUp.close();
  // "Verify your e-mail" (migration 081 on): no sign-in, a "check your e-mail" line, and
  // "Send the link again" goes to our own sender (self-signup action resend_verify).
  const vUp = await newPage({ viewport: { width: 1000, height: 800 } });
  await vUp.goto(APP_URL + '&selfsignup=verify' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(vUp, 'verify@example.com', 'fixture-verify-pass');
  await vUp.waitForTimeout(500);
  results.verifySignup = { almostDone: /^Almost done\. We sent a link to verify@example\.com/.test(((await vUp.locator('#authMsg').textContent()) || '').trim()),
    resendShown: await vUp.locator('#resendConfirmBtn').isVisible(), app: await vUp.locator('#app').isVisible(), pending: await vUp.locator('#pendingGate').isVisible() };
  await vUp.click('#resendConfirmBtn');
  await vUp.waitForTimeout(300);
  const vCalls = await vUp.evaluate(() => (window.__stubFnCalls || []).filter(c => c.fields.includes('action')));
  results.verifyResend = { action: vCalls.length === 1 ? 'resend_verify' : vCalls.length, msg: /we sent a new link/.test(((await vUp.locator('#authMsg').textContent()) || '')) };
  await vUp.close();
  // The same address again: the function's own refusal, shown as is.
  const fnDup = await newPage({ viewport: { width: 1000, height: 800 } });
  await fnDup.goto(APP_URL + '&selfsignup=1' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(fnDup, 'normal@example.com', 'fixture-dup-pass');
  results.selfSignupDuplicateMsg = ((await fnDup.locator('#authMsg').textContent()) || '').trim();
  await fnDup.close();
  const fnBad = await newPage({ viewport: { width: 1000, height: 800 } });
  await fnBad.goto(APP_URL + '&selfsignup=bad' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(fnBad, 'short@example.com', 'fixture-refused-pass');
  results.selfSignupRefusalMsg = ((await fnBad.locator('#authMsg').textContent()) || '').trim();
  results.selfSignupRefusalNoFallback = await fnBad.evaluate(() => (window.__stubFnCalls || []).length);
  await fnBad.close();

  // Password required (2026-10-09). A TAXACQ account is a password account:
  // a missing, empty or whitespace-only password - or one under 8 characters -
  // is refused in the browser before ANY request (no self-signup call, no
  // auth.signUp), even when the submit skips the input's own validation
  // (a scripted submit event). The stub's self-signup applies the server's
  // rule too (supabase/functions/_shared/signup_password.js).
  const pwReq = await newPage({ viewport: { width: 1000, height: 800 } });
  await pwReq.goto(APP_URL + '&selfsignup=1' + '#/auctions', { waitUntil: 'networkidle' });
  await pwReq.click('.auth-tab[aria-pressed="false"]');
  results.signupPasswordField = await pwReq.evaluate(() => {
    const pw = document.getElementById('password');
    return { label: pw.closest('label').querySelector('span').textContent, required: pw.required, minLength: pw.minLength,
      autocomplete: pw.autocomplete, confirmRequired: document.getElementById('passwordConfirm').required,
      live: document.getElementById('authMsg').getAttribute('aria-live') };
  });
  const fillProfile = async () => {
    await pwReq.fill('#firstName', 'Pat'); await pwReq.fill('#lastName', 'Example');
    await pwReq.fill('#email', 'nopass@example.com');
  };
  await fillProfile();
  // (a) Missing password, ordinary click: the browser's own required check stops it.
  await pwReq.fill('#password', ''); await pwReq.fill('#passwordConfirm', '');
  await pwReq.click('#signInBtn'); await pwReq.waitForTimeout(300);
  results.signupMissingPasswordNativeBlocked = await pwReq.evaluate(() => !document.getElementById('password').validity.valid);
  // (b)-(e) The same with the input's validation skipped (scripted submit).
  const scripted = async (pw, confirm) => {
    await pwReq.fill('#password', pw); await pwReq.fill('#passwordConfirm', confirm);
    await pwReq.evaluate(() => document.getElementById('authForm').dispatchEvent(new Event('submit', { cancelable: true, bubbles: true })));
    await pwReq.waitForTimeout(300);
    return pwReq.evaluate(() => ({ msg: document.getElementById('authMsg').textContent.trim(),
      invalid: document.getElementById('password').getAttribute('aria-invalid'),
      focused: document.activeElement && document.activeElement.id }));
  };
  results.signupMissingPasswordScripted = await scripted('', '');
  results.signupWhitespacePassword = await scripted('          ', '          ');
  results.signupShortPassword = await scripted('abc', 'abc');
  results.signupPasswordRequestsSent = await pwReq.evaluate(() => ({ fn: (window.__stubFnCalls || []).length, signUp: (window.__stubSignUpCalls || []).length }));
  results.signupPendingNotShownWithoutPassword = await pwReq.locator('#pendingGate').isHidden() && await pwReq.locator('#app').isHidden();
  // The server rule (stub mirror): a direct call that skips the page is refused too.
  results.signupServerRefusesBlank = await pwReq.evaluate(async () => {
    const { createClient } = await import('https://esm.sh/@supabase/supabase-js@2');
    const c = createClient();
    const out = {};
    for (const [k, pw] of [['missing', undefined], ['empty', ''], ['spaces', '          '], ['short', 'abc']]) {
      const body = { email: k + '@example.com', first_name: 'P', last_name: 'E', company: 'I', address: 'A', phone: '1' };
      if (pw !== undefined) body.password = pw;
      const { error } = await c.functions.invoke('self-signup', { body });
      out[k] = error ? (await error.context.json()).error : 'created';
    }
    return out;
  });
  // A valid password then goes through self-signup (one call, with a password
  // field) and lands on the pending-approval screen - approval still required.
  await pwReq.fill('#password', 'fixture-valid-pass'); await pwReq.fill('#passwordConfirm', 'fixture-valid-pass');
  await pwReq.click('#signInBtn'); await pwReq.waitForTimeout(700);
  results.signupValidAfterRefusals = await pwReq.evaluate(() => ({
    fnCalls: (window.__stubFnCalls || []).filter(c => c.email === 'nopass@example.com').map(c => c.fields.includes('password')),
    signUpCalls: (window.__stubSignUpCalls || []).length }));
  results.signupValidPending = await pwReq.locator('#pendingGate').isVisible() && await pwReq.locator('#app').isHidden();
  await pwReq.close();
  // Sign-up -> back to sign-in: the field is a plain password field again (no minimum).
  const pwBack = await newPage({ viewport: { width: 1000, height: 800 } });
  await pwBack.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  await pwBack.click('.auth-tab[aria-pressed="false"]'); await pwBack.click('.auth-tab[aria-pressed="false"]');
  results.signupPasswordFieldSignin = await pwBack.evaluate(() => {
    const pw = document.getElementById('password');
    return { label: pw.closest('label').querySelector('span').textContent, minLength: pw.minLength, autocomplete: pw.autocomplete };
  });
  await pwBack.close();

  // Sign in with Google / Apple / Microsoft (2026-10-10). No buttons unless
  // config.js lists the provider; listed, each calls signInWithOAuth with
  // Supabase's id, the exact allowlisted return page, and (Microsoft) the
  // email scope. The email form stays, and a refused start says so.
  const oaOff = await newPage({ viewport: { width: 1000, height: 800 } });
  await oaOff.goto(APP_URL + '#/auctions', { waitUntil: 'networkidle' });
  results.oauthButtonsHiddenByDefault = await oaOff.locator('#oauthBlock, [data-oauth]').count();
  await oaOff.close();
  const oaOn = await newPage({ viewport: { width: 390, height: 844 } });
  await oaOn.goto(APP_URL + '&oauth=google,apple,azure,bogus' + '#/auctions', { waitUntil: 'networkidle' });
  results.oauthButtons = await oaOn.evaluate(() => [...document.querySelectorAll('[data-oauth]')].map(b => [b.getAttribute('data-oauth'), b.textContent.trim()]));
  results.oauthBeforeEmailForm = await oaOn.evaluate(() => !!(document.getElementById('oauthBlock').compareDocumentPosition(document.getElementById('authForm')) & Node.DOCUMENT_POSITION_FOLLOWING));
  results.oauthButtonMinHeight = await oaOn.evaluate(() => Math.min(...[...document.querySelectorAll('[data-oauth]')].map(b => Math.round(b.getBoundingClientRect().height))) >= 44);
  for (const p of ['google', 'azure']) { await oaOn.click(`[data-oauth="${p}"]`); await oaOn.waitForTimeout(150); }
  results.oauthCalls = await oaOn.evaluate(() => (window.__stubOAuthCalls || []).map(c => [c.provider, c.redirectTo.endsWith('/index.html'), c.scopes]));
  await oaOn.click('.auth-tab[aria-pressed="false"]');
  results.oauthShownInSignup = await oaOn.locator('[data-oauth]').count();
  await oaOn.close();
  const oaFail = await newPage({ viewport: { width: 1000, height: 800 } });
  await oaFail.goto(APP_URL + '&oauth=apple&oauthfail=1' + '#/auctions', { waitUntil: 'networkidle' });
  await oaFail.click('[data-oauth="apple"]'); await oaFail.waitForTimeout(200);
  results.oauthFailMsg = ((await oaFail.locator('#authMsg').textContent()) || '').trim();
  results.oauthFailButtonEnabled = await oaFail.locator('[data-oauth="apple"]').isEnabled();
  await oaFail.close();
  // A cancelled provider sign-in returns with ?error=...; the message names the provider.
  const oaBack = await newPage({ viewport: { width: 1000, height: 800 } });
  await oaBack.goto(APP_URL + '&oauth=google' + '#/auctions', { waitUntil: 'networkidle' });
  await oaBack.evaluate(() => sessionStorage.setItem('tdw_oauth_provider', 'google'));
  await oaBack.goto(APP_URL + '&oauth=google&error=access_denied&error_description=User+cancelled', { waitUntil: 'networkidle' });
  results.oauthReturnError = { msg: ((await oaBack.locator('#authMsg').textContent()) || '').trim(), urlClean: !/error/.test(await oaBack.evaluate(() => location.search)) };
  await oaBack.close();
  // An account a provider created has no sign-up details: the pending screen
  // asks for them, pre-filled from the provider's name, saves them to the
  // account and still waits for approval. A password account never sees it.
  const oaUser = await newPage({ viewport: { width: 390, height: 844 } });
  await oaUser.goto(APP_URL + '&provideruser=1' + '#/auctions', { waitUntil: 'networkidle' });
  await oaUser.fill('#email', 'provider-user@example.com'); await oaUser.fill('#password', 'fixture-provider-pass');
  await oaUser.click('#signInBtn'); await oaUser.waitForTimeout(600);
  results.oauthPendingDetailsShown = await oaUser.locator('#pendingDetails').isVisible();
  results.oauthPendingPrefill = await oaUser.evaluate(() => { const f = document.getElementById('pendingDetails'); return f ? [f.elements.first_name.value, f.elements.last_name.value, !f.elements.address, !f.elements.company, !f.elements.phone] : null; });
  // Blank fields are refused before any request (the browser's required check).
  await oaUser.fill('#pendingDetails input[name="last_name"]', '');
  await oaUser.click('#pendingDetails button[type="submit"]'); await oaUser.waitForTimeout(150);
  results.oauthPendingIncomplete = await oaUser.evaluate(() => ({ valid: document.getElementById('pendingDetails').checkValidity(), calls: (window.__stubUpdateUserCalls || []).length }));
  await oaUser.fill('#pendingDetails input[name="last_name"]', 'Q Tester');
  await oaUser.click('#pendingDetails button[type="submit"]'); await oaUser.waitForTimeout(300);
  results.oauthPendingSaved = await oaUser.evaluate(() => ({
    fields: (window.__stubUpdateUserCalls || []).map(c => Object.keys(c.data || {}).sort()),
    text: (document.getElementById('pendingDetails') || {}).textContent || '',
    stillPending: !document.getElementById('pendingGate').hidden && document.getElementById('app').hidden }));
  await oaUser.close();
  const pwUser = await newPage({ viewport: { width: 1000, height: 800 } });
  await pwUser.goto(APP_URL + '&selfsignup=1' + '#/auctions', { waitUntil: 'networkidle' });
  await fillSignUp(pwUser, 'detailed@example.com', 'fixture-detailed-pass');
  await pwUser.waitForTimeout(600);
  results.passwordSignupNoDetailsForm = await pwUser.locator('#pendingGate').isVisible() && await pwUser.locator('#pendingDetails').count() === 0;
  await pwUser.close();

  // An expired / already-used confirmation link lands with an error hash.
  const expired = await newPage({ viewport: { width: 1000, height: 800 } });
  await expired.goto(APP_URL + '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired', { waitUntil: 'networkidle' });
  results.expiredLinkMsg = ((await expired.locator('#authMsg').textContent()) || '').trim();
  results.expiredLinkHashCleared = await expired.evaluate(() => !/error/.test(location.hash));
  await expired.close();
}

// ============================================================
// Louisiana (2026-09-30, state-expansion sprint): la.html is a third state
// page. Its one source is East Baton Rouge's DATED adjudicated-property list:
// the Available card and page say "list as of" the Parish's own date and
// never "available now"; the unit is a parish; no price, no purchase path.
// ============================================================
{
  const laPage = await newPage({ viewport: { width: 1200, height: 900 } });
  const LA_BASE_URL = BASE_URL.replace(/index\.html$/, 'la.html');
  await laPage.goto(LA_BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await laPage.waitForTimeout(500);
  if (await laPage.locator('#expandAllBtn').isVisible() && (await laPage.locator('#expandAllBtn').isVisible()) && (await laPage.locator('#expandAllBtn').textContent()) === 'Expand all') {
    await laPage.click('#expandAllBtn');
    await laPage.waitForTimeout(200);
  }
  results.laBodyState = await laPage.evaluate(() => document.body.dataset.state);
  results.laTitle = await laPage.title();
  results.laStateSelect = { value: await laPage.locator('#stateSelect').inputValue(), options: await laPage.locator('#stateSelect option').evaluateAll(els => els.map(e => e.value)) };
  results.laNoStateTabs = (await laPage.locator('#regionTabs, #mapStateSelect').count()) === 0;
  const laCard = laPage.locator('.prop-card[data-pid="pla1"]');
  results.laCardCount = await laCard.count();
  const laCardText = ((await laCard.textContent()) || '').replace(/\s+/g, ' ');
  results.laCardSaysListAsOf = /list as of Feb 27, 2024/.test(laCardText);
  results.laCardSaysAvailableNow = /available now/i.test(laCardText.replace(/not verified available now/ig, ''));
  // 2026-10-27: one fact one place - a card inside its parish group no longer repeats the parish; the group says it.
  const laGroupText = ((await laCard.evaluate(el => { const g = el.closest('.county-group'); return g ? g.querySelector(':scope > summary').textContent + ' ' + (g.querySelector('.county-intel-row') || {}).textContent : ''; })) || '').replace(/\s+/g, ' ');
  results.laCardSaysParish = /East Baton Rouge Parish/.test(laGroupText) && !/East Baton Rouge, LA/.test(laCardText);
  results.laCardValueLabel = /2023 Fair Market Value \(tax roll\)/.test(laCardText) && !/Just Value/.test(laCardText);
  results.laCardNoUndefined = !/undefined/.test(laCardText);
  results.laCardSaysCounty = /East Baton Rouge County/.test(laCardText);
  await laCard.locator('.detail-btn').click();
  await laPage.waitForTimeout(300);
  const laDetail = ((await laPage.locator('#detailModalInner').textContent()) || '').replace(/\s+/g, ' ');
  results.laDetailNotVerifiedAvailable = /Not verified as available now - on the Parish's adjudicated-property list as of Feb 27, 2024/.test(laDetail);
  results.laDetailInventoryLabel = /Adjudicated to the parish after no one bought it at the tax sale \(Louisiana\)/.test(laDetail);
  results.laDetailCostNotPublished = /Not published by the source/.test(laDetail);
  results.laDetailNoFixedPrice = !/fixed price/i.test(laDetail);
  await laPage.close();
  // Property-enrichment sprint: the Parish Attorney's process and the assessor's land value,
  // each named with its source; the list stays dated.
  const la2 = await newPage({ viewport: { width: 1200, height: 900 } });
  await la2.goto(BASE_URL.replace(/index\.html$/, 'la.html') + '#/lands/pla2', { waitUntil: 'networkidle' });
  await la2.waitForTimeout(600);
  const la2d = ((await la2.locator('#detailModalInner').textContent()) || '').replace(/\s+/g, ' ');
  const landProv = ((await la2.locator('#detailModalInner .provenance-card .prov-row[data-field="land_value"]').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  results.laEnriched = {
    office: /Office of the Parish Attorney/.test(la2d),
    confirmFirst: /remains adjudicated/.test(la2d),
    noVendor: !/CivicSource/i.test(la2d),
    stillDated: /Not verified as available now/.test(la2d),
    landSource: /Government parcel \/ tax-roll record - Tax Parcel \(data\.brla\.gov ei2c-krsr\)/.test(landProv),
    landMethod: /attached by an exact identifier match \(parcel # = assessment_num\)/.test(landProv),
    noUndefined: !/undefined/.test(la2d)
  };
  await la2.close();
  // Investor beta (2026-10-05): a row whose otc_provenance lost its acquisition
  // record (production: 3,500 East Baton Rouge rows after an adapter sync
  // replaced it wholesale) still shows the county's VERIFIED process from
  // acquisition-evidence.json - same source, county and path type only.
  const la3 = await newPage({ viewport: { width: 1200, height: 900 } });
  await la3.goto(BASE_URL.replace(/index\.html$/, 'la.html') + '?stripacq=1#/lands/pla2', { waitUntil: 'networkidle' });
  await la3.waitForTimeout(600);
  const la3acq = ((await la3.locator('#detailModalInner [data-section="acquire"]').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  results.laStrippedAcquisition = {
    multiStep: /Multi-step county process/.test(la3acq),
    office: /Office of the Parish Attorney/.test(la3acq),
    confirmFirst: /Confirm the property is still adjudicated/.test(la3acq),
    requestForm: /Request to Purchase/.test(la3acq),
    evidenceLink: (await la3.locator('#detailModalInner [data-section="acquire"] a[href*="brla.gov"]').count()) > 0,
    notPending: !/Not yet verified/.test(la3acq),
    noBuyNow: !/buy now/i.test(la3acq),
    noUndefined: !/undefined/.test(la3acq)
  };
  // A row of a source / county with no verified record never borrows one.
  results.acqEvidenceNoBorrow = await la3.evaluate(() => {
    const rec = (window.__tdwAcqEvidenceFor || (() => 'missing'))({ state: 'LA', county: 'Orleans', source_id: 'la_ebr_adjudicated', purchase_path_type: 'county_instructions' });
    const rec2 = (window.__tdwAcqEvidenceFor || (() => 'missing'))({ state: 'LA', county: 'East Baton Rouge', source_id: 'la_ebr_adjudicated', purchase_path_type: 'in_person' });
    const rec3 = (window.__tdwAcqEvidenceFor || (() => 'missing'))({ state: 'LA', county: 'East Baton Rouge', source_id: 'la_ebr_adjudicated', purchase_path_type: 'county_instructions' });
    return { otherCounty: rec, otherType: rec2, same: !!(rec3 && rec3.acquisition && rec3.acquisition.mode === 'multi_step') };
  });
  // Investor-conversion sprint (2026-10-05): the same stripped row answers all
  // seven "How to acquire" questions from the county's verified record -
  // the Request to Purchase form, the mailing address, the office phone, the
  // official page - and says plainly there is no online purchase link.
  const la3q = await la3.evaluate(() => Array.from(document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="acquire"] .acq-q'))
    .map(q => [q.dataset.acqQ, (q.querySelector('.acq-h') || {}).textContent, q.textContent.replace(/\s+/g, ' ')]));
  const qText = n => ((la3q.find(x => x[0] === String(n)) || [])[2]) || '';
  results.laSevenQuestions = {
    order: la3q.map(x => x[1]),
    pay: /Not published by the source/.test(qText(2)) && !/Purchase price \$/.test(qText(2)),
    form: /Application \/ request form|Request/.test(qText(4)) &&
      (await la3.locator('#detailModalInner .acq-q[data-acq-q="4"] a[href*="DocumentCenter/View/9351"]').count()) === 1,
    formMarked: (await la3.locator('#detailModalInner .acq-q[data-acq-q="4"] a[data-acq-link="form"]').count()) >= 1,
    submitByMail: /By mail\s*Parish Attorney's Office, Property Section, P\.O\. Box 1471/.test(qText(5)),
    contactPhone: /Phone\s*\(225\) 389-3114/.test(qText(6)),
    official: /Official source/.test(qText(7)) && /No online purchase link on file/.test(qText(7)),
    noBuyNow: !/buy now|purchase online/i.test(la3q.map(x => x[2]).join(' '))
  };
  await la3.close();
  // Save -> return (2026-10-05): a watched Available property keeps its way
  // back to the official path on the watchlist, and "How to acquire" reopens
  // the property page at that section. The existing watchlist, not a new list.
  const sv = await newPage({ viewport: { width: 1200, height: 900 } });
  await sv.goto(BASE_URL.replace(/index\.html$/, 'la.html') + '?bidlist=pla2&stripacq=1#/lands', { waitUntil: 'networkidle' });
  await sv.waitForTimeout(600);
  await sv.evaluate(() => { const b = document.querySelector('.nav-item[data-page="watchlist"], .nav-bottom-item[data-page="watchlist"]'); if (b) b.click(); });
  await sv.waitForTimeout(400);
  const box = sv.locator('#bidListRows .bidlist-acq[data-pid="pla2"]');
  const boxText = ((await box.textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
  results.savedAcquisition = {
    shown: (await box.count()) === 1,
    method: /Multi-step county process/.test(boxText),
    amount: /Price: Application required/.test(boxText),   // 2026-10-05: LA's offer process, named
    formLink: (await box.locator('a[data-acq-link="form"][href*="DocumentCenter/View/9351"]').count()) === 1,
    listing: (await box.locator('a[data-acq-link="source"]').count()) === 1,
    oneList: (await sv.locator('#bidListRows .bidlist-acq').count()) === 1
  };
  await box.locator('[data-action="openacq"]').click();
  await sv.waitForTimeout(500);
  results.savedReopen = await sv.evaluate(() => {
    const modal = document.getElementById('detailModal');
    const sec = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="acquire"]');
    const host = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
    if (!sec || !host) return { open: false };
    const r = sec.getBoundingClientRect(), h = host.getBoundingClientRect();
    return { open: !!host && host.getBoundingClientRect().height > 0, hash: /#\/lands\/pla2$/.test(location.hash), atAcquire: r.top >= h.top - 4 && r.top < h.top + 200 };
  });
  await sv.close();
}

// ============================================================
// Six-state expansion (2026-09-30): mi / wy / sc / co / wi pages. Each is its
// own page (body data-state), lists every production state in the one header
// selector, carries its own county basemap, and shows no Florida wording.
// The CO certificate row carries its statewide-parcel value and the Treasurer's
// verified acquisition steps; the MI auction row the county's published fields.
// ============================================================
{
  // Release visibility gate: rows from a REVIEW_REQUIRED source (LGBS) say so on
  // the property page and in their provenance - observed, never presented as an
  // approved source.
  {
    const txUrl = BASE_URL.replace(/index\.html$/, 'tx.html');
    const a = await newPage({ viewport: { width: 1200, height: 900 } });
    await a.goto(txUrl + '#/auctions/ptx1', { waitUntil: 'networkidle' });
    await a.waitForTimeout(600);
    const ar = ((await a.locator('#detailModalInner .dec-row[data-q="review"]').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
    results.txReviewAuction = { reviewRow: /Source under review/.test(ar), text: /not yet approved/.test(ar) };
    await a.close();
    const l = await newPage({ viewport: { width: 1200, height: 900 } });
    await l.goto(txUrl + '#/lands/ptx6', { waitUntil: 'networkidle' });
    await l.waitForTimeout(600);
    results.txReviewLaft = {
      reviewRow: (await l.locator('#detailModalInner .dec-row[data-q="review"] .prov-review').count()) === 1,
      provenanceLabel: /Source under review/.test(((await l.locator('#detailModalInner .prov-row[data-field="legal_desc"]').textContent().catch(() => '')) || ''))
    };
    await l.close();
  }
  const NEW_STATES = [['MI', 'mi', 'Michigan'], ['WY', 'wy', 'Wyoming'], ['SC', 'sc', 'South Carolina'], ['CO', 'co', 'Colorado'], ['WI', 'wi', 'Wisconsin'],
    ['MO', 'mo', 'Missouri'], ['OK', 'ok', 'Oklahoma'], ['PA', 'pa', 'Pennsylvania'], ['MN', 'mn', 'Minnesota'], ['TN', 'tn', 'Tennessee']];
  // ---- Load resilience + landing ledger (2026-10-04) ----
  // landingLedger(): a state opens on the first ledger with visible records.
  {
    const land = async (file) => {
      const pg = await newPage({ viewport: { width: 1200, height: 900 } });
      await pg.goto(BASE_URL.replace(/index\.html$/, file), { waitUntil: 'networkidle' });
      await pg.waitForTimeout(400);
      const r = { hash: await pg.evaluate(() => location.hash), cards: await pg.locator('#main .prop-card').count(),
                  issue: await pg.locator('#loadIssue').count() };
      await pg.close();
      return r;
    };
    results.landCO = await land('co.html');   // liens only -> Liens & Certificates, never an empty Auctions tab
    results.landWY = await land('wy.html');   // auctions only -> Auctions
    results.landLA = await land('la.html');   // Available present -> Available
    results.landWI = await land('wi.html');   // nothing collected -> default ledger, empty, nothing invented
    results.landWIAvailable = results.landWI.hash === '#/lands';
  }
  // One page failing must never blank the state; retries are bounded.
  {
    const open = async (qs, hash = '') => {
      const pg = await newPage({ viewport: { width: 1200, height: 900 } });
      await pg.addInitScript(() => { window.__tdwRetryScale = 0.01; });
      await pg.goto(BASE_URL + qs + hash, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      return pg;
    };
    // Auctions page at offset 4 always times out (pages of 2 rows via maxrows=2).
    let pg = await open('?maxrows=2&failpage=auctions:4', '#/auctions');
    results.partialFail = {
      cards: await pg.locator('#main .prop-card').count(),
      banner: ((await pg.locator('#loadIssue').textContent()) || '').replace(/\s+/g, ' ').trim(),
      retryButton: await pg.locator('#loadIssue [data-action="retryload"]').count(),
      attempts: await pg.evaluate(() => window.__stubPageCalls['auctions:4']),
      errorState: await pg.locator('#main .error-state').count()
    };
    await pg.close();
    // The same failure seen from another ledger: its rows are complete, the notice names the affected ledger.
    pg = await open('?maxrows=2&failpage=auctions:4', '#/lands');
    results.partialOtherLedger = {
      cards: await pg.locator('#main .prop-card').count(),
      banner: ((await pg.locator('#loadIssue').textContent()) || '').replace(/\s+/g, ' ').trim()
    };
    await pg.close();
    // A page that fails once is retried and recovers: no notice, all rows.
    pg = await open('?maxrows=2&flakypage=auctions:2:1', '#/auctions');
    results.flakyRecovered = {
      issue: await pg.locator('#loadIssue').count(),
      attempts: await pg.evaluate(() => window.__stubPageCalls['auctions:2']),
      cardsMatchFull: null
    };
    await pg.close();
    // Retry button: the page fails through every attempt; once the source recovers, Retry loads the rest.
    pg = await open('?maxrows=2&failpage=auctions:4', '#/auctions');
    const before = await pg.locator('#main .prop-card').count();
    const hadIssue = await pg.locator('#loadIssue').count();
    await pg.evaluate(() => { window.__stubHealPages = true; });   // the database recovers
    await pg.click('#loadIssue [data-action="retryload"]');
    await pg.waitForTimeout(800);
    results.retryRecovers = { hadIssue, issueAfter: await pg.locator('#loadIssue').count(),
                              grew: (await pg.locator('#main .prop-card').count()) > before };
    await pg.close();
    // Every ledger's first page failing is the full error state (not "no properties").
    pg = await open('?failpage=auctions:0,buy:0,lien:0', '#/auctions');
    results.allFail = { errorState: await pg.locator('#main .error-state').count(), cards: await pg.locator('#main .prop-card').count() };
    await pg.close();
    // Bounded concurrency: with every page delayed, at most 2 pages per ledger are in flight (3 ledgers).
    pg = await open('?maxrows=1&pagedelay=40', '#/auctions');
    await pg.waitForTimeout(1500);
    results.peakInflight = await pg.evaluate(() => window.__stubPeakInflight);
    results.peakInflightBounded = results.peakInflight <= 6 && results.peakInflight >= 2;
    await pg.close();
  }
  // ---- Independent ledger loading + list payload (2026-10-05) ----
  // A ledger renders from its own first page; another ledger downloading
  // (Louisiana / Michigan Available) never holds it back. The list RPC
  // (migration 028) carries no detail-only provenance; opening a property
  // loads the full pair once.
  {
    const html = (f) => BASE_URL.replace(/index\.html$/, f);
    const openAt = async (url, vp = { width: 1440, height: 900 }) => {
      const pg = await newPage({ viewport: vp });
      pg.on('pageerror', e => errors.push('ledgerload pageerror: ' + e.message));
      const t0 = Date.now();
      await pg.goto(url, { waitUntil: 'domcontentloaded' });
      return { pg, t0 };
    };
    // 1. Louisiana Auctions (empty) while Louisiana Available takes 4 s per page.
    for (const [label, vp] of [['Desktop', { width: 1440, height: 900 }], ['Mobile', { width: 390, height: 844 }]]) {
      const { pg, t0 } = await openAt(html('la.html') + '?ledgerdelay=buy:4000#/auctions', vp);
      await pg.waitForSelector('#main [data-ledger-empty="1"]', { timeout: 3800 }).catch(() => {});
      const ms = Date.now() - t0;
      results['laAuctionsEmpty' + label] = {
        beforeAvailable: ms < 4000,
        text: ((await pg.locator('#main [data-ledger-empty="1"]').first().textContent().catch(() => '')) || '').split('.')[0] + '.',
        stateEmptyClaim: await pg.locator('#main [data-state-empty]').count(),
        skeleton: await pg.locator('#main .skel').count(),
        availableTab: ((await pg.locator('#navCountLaft').textContent().catch(() => '')) || '').trim()
      };
      // Available finishes in the background: its count becomes final, Auctions stays empty.
      await pg.waitForFunction(() => /^\d[\d,]*$/.test((document.getElementById('navCountLaft') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      results['laAvailableArrives' + label] = {
        availableTab: ((await pg.locator('#navCountLaft').textContent()) || '').trim(),
        stillEmpty: await pg.locator('#main [data-ledger-empty="1"]').count(),
        hash: await pg.evaluate(() => location.hash)
      };
      await pg.close();
    }
    // 2. Switching to a ledger still downloading shows a loading line - never "empty" - then its rows.
    {
      const { pg } = await openAt(html('la.html') + '?ledgerdelay=buy:3500#/auctions');
      await pg.waitForSelector('#main [data-ledger-empty="1"]', { timeout: 3400 }).catch(() => {});
      await pg.evaluate(() => document.querySelector('#ledgerTabs .ledger-tab[data-ledger="laft"]').click());
      await pg.waitForTimeout(150);
      const loadingLine = await pg.locator('#main [data-ledger-loading="1"]').count();
      const loadingText = ((await pg.locator('#main [data-ledger-loading="1"]').first().textContent().catch(() => '')) || '').trim();
      const claimedEmpty = await pg.locator('#main [data-ledger-empty="1"], #main [data-state-empty]').count();
      await pg.waitForSelector('#main .prop-card', { timeout: 8000, state: 'attached' }).catch(() => {});
      results.laLandsLoadingThenRows = { loadingLine, loadingText, claimedEmpty, cards: await pg.locator('#main .prop-card').count(),
        loadingGone: (await pg.locator('#main [data-ledger-loading="1"]').count()) === 0 };
      await pg.close();
    }
    // 3. Michigan Auctions renders its card while a 3,000-row Available ledger is still paging slowly.
    {
      const { pg } = await openAt(html('mi.html') + '?bigcounty=3000&ledgerdelay=buy:3000#/auctions');
      await pg.waitForSelector('#main .prop-card', { timeout: 8000, state: 'attached' }).catch(() => {});
      // painted while Available was still downloading (its tab not final yet)
      results.miAuctionsNotBlocked = { cards: await pg.locator('#main .prop-card').count(),
        availablePendingAtPaint: /…$/.test(((await pg.locator('#navCountLaft').textContent()) || '').trim()) };
      await pg.waitForFunction(() => /^\d[\d,]*$/.test((document.getElementById('navCountLaft') || {}).textContent || ''), null, { timeout: 30000 }).catch(() => {});
      results.miAvailableArrives = { availableTab: ((await pg.locator('#navCountLaft').textContent()) || '').trim(),
        auctionCards: await pg.locator('#main .prop-card').count(), hash: await pg.evaluate(() => location.hash) };
      await pg.close();
    }
    // 4. Florida: the auction-outcome lookup answering late never delays the list.
    {
      const { pg } = await openAt(BASE_URL + '?tabledelay=auction_events:6000#/auctions');
      await pg.waitForSelector('#main .prop-card', { timeout: 8000, state: 'attached' }).catch(() => {});
      results.flOutcomesNotGating = { cards: (await pg.locator('#main .prop-card').count()) > 0,
        outcomesDoneAtPaint: await pg.evaluate(() => !!(window.__stubTableDone || {}).auction_events) };
      await pg.close();
    }
    // 5. One list call per (ledger, page); the list RPC carries list-scope provenance only.
    {
      const { pg } = await openAt(BASE_URL + '#/auctions');
      await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(400);
      results.listCallsOnce = await pg.evaluate(() => {
        const log = (window.__stubRpcLog || []).filter(r => r.fn === 'get_properties_list');
        const keys = log.map(r => `${r.ledger}:${r.offset}`);
        return { calls: log.length, unique: new Set(keys).size, ledgers: [...new Set(log.map(r => r.ledger))].sort(),
                 fullRpcCalls: (window.__stubRpcLog || []).filter(r => r.fn === 'get_properties').length };
      });
      await pg.close();
    }
    // 6. Louisiana Available: list rows are slim; opening one loads the full pair once and
    //    "How to acquire" / forms / provenance are intact.
    {
      const { pg } = await openAt(html('la.html') + '#/lands');
      await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(400);
      results.laListSlim = await pg.evaluate(() => {
        const rows = (window.__tdwLastRender || {}).rows || [];
        const heavy = rows.filter(r => r.otc_provenance && 'purchase_instructions' in r.otc_provenance).length;
        const fpDetail = rows.filter(r => r.field_provenance && Object.values(r.field_provenance).some(v => v && (v.evidence || v.list_url || v.recorded_at))).length;
        return { rows: rows.length, heavy, fpDetail, scoped: rows.every(r => r.provenance_scope === 'list'),
                 acquisitionKept: rows.some(r => r.otc_provenance && r.otc_provenance.acquisition) };
      });
      const clickView = () => pg.evaluate(() => { const b = document.querySelector('#main [data-action="viewdetails"][data-pid="pla2"]'); if (b) b.click(); return !!b; });
      results.laDetailButton = await clickView();
      await pg.waitForTimeout(700);
      const m = pg.locator('#detailModalInner');
      results.laDetailFullProvenance = {
        calls: await pg.evaluate(() => window.__stubProvenanceCalls || 0),
        loadingGone: (await m.locator('#provLoading').count()) === 0,
        provRows: (await m.locator('.provenance-card .prov-row, .provenance-card tr, .provenance-card .prov-lines > *').count()) > 0,
        acquire: (await m.locator('[data-section="acquire"]').count()) === 1,
        acqLinks: (await m.locator('[data-section="acquire"] a[data-acq-link]').count()) > 0,
        scopeAfter: await pg.evaluate(() => ((window.__tdwLastRender || {}).rows || []).find(r => r.id === 'pla2')?.provenance_scope || null)
      };
      // Re-opening the same property does not fetch again.
      await pg.keyboard.press('Escape'); await pg.waitForTimeout(200);
      await clickView(); await pg.waitForTimeout(500);
      results.laDetailFetchedOnce = await pg.evaluate(() => window.__stubProvenanceCalls || 0);
      await pg.close();
    }
    // 7. Migration 028 not applied: the app falls back to get_properties() (full rows), no detail fetch.
    {
      const { pg } = await openAt(html('la.html') + '?nolistrpc=1#/lands/pla2');
      await pg.waitForLoadState('networkidle'); await pg.waitForTimeout(600);
      results.laFallbackFullRpc = await pg.evaluate(() => {
        const log = window.__stubRpcLog || [];
        const rows = (window.__tdwLastRender || {}).rows || [];
        return { fullCalls: log.filter(r => r.fn === 'get_properties').length > 0, listCalls: log.filter(r => r.fn === 'get_properties_list').length,
                 scoped: rows.some(r => r.provenance_scope), provenanceCalls: window.__stubProvenanceCalls || 0,
                 modal: !document.getElementById('detailModal').hidden, loadingNote: !!document.getElementById('provLoading') };
      });
      await pg.close();
    }
  }
  // ---- Saved properties + saved searches + per-state county filter (2026-10-05) ----
  {
    const html = (f) => BASE_URL.replace(/index\.html$/, f);
    const open = async (url, vp = { width: 1440, height: 900 }) => {
      const pg = await newPage({ viewport: vp });
      pg.on('pageerror', e => errors.push('savedflow pageerror: ' + e.message));
      pg.on('dialog', d => d.accept());
      await pg.goto(url, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      return pg;
    };
    // County picker is the state's own counties, and it filters outside Florida too.
    {
      const pg = await open(html('tx.html') + '#/auctions');
      const opts = await pg.evaluate(() => [...document.getElementById('countyQuick').options].map(o => o.value));
      const before = await pg.locator('#main .prop-card').count();
      await pg.selectOption('#countyQuick', 'Harris');
      await pg.waitForTimeout(300);
      const after = await pg.locator('#main .prop-card').count();
      const counties = await pg.evaluate(() => [...new Set([...document.querySelectorAll('#main .county-group')].map(g => g.dataset.county))]);
      await pg.selectOption('#countyQuick', 'ALL');
      await pg.waitForTimeout(300);
      results.txCountyFilter = { hasFloridaCounty: opts.includes('Alachua'), hasHarris: opts.includes('Harris'), narrowed: after < before && after > 0,
        onlyHarris: counties.length === 1 && counties[0] === 'Harris', restored: (await pg.locator('#main .prop-card').count()) === before };
      await pg.close();
      const la = await open(html('la.html') + '#/lands');
      results.laCountyOptions = await la.evaluate(() => [...document.getElementById('countyQuick').options].map(o => o.value));
      await la.close();
    }
    // Source filter: options from the loaded rows; filtering narrows; saved into a search.
    {
      const pg = await open(BASE_URL + '#/auctions');
      const opts = await pg.evaluate(() => [...document.getElementById('sourceFilter').options].map(o => o.value).filter(v => v !== 'any'));
      const before = await pg.locator('#main .prop-card').count();
      const pick = opts[0];
      await pg.evaluate(v => { const el = document.getElementById('sourceFilter'); el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, pick);
      await pg.waitForTimeout(300);
      const after = await pg.locator('#main .prop-card').count();
      const allFromSource = await pg.evaluate(v => ((window.__tdwLastRender || {}).rows || []).every(r => (r.source_id || r.harvester_source) === v), pick);
      results.sourceFilter = { options: opts.length > 0, narrowedOrEqual: after <= before && after > 0, allFromSource };
      // Saved search keeps the source and the county; rename; replace with current filters.
      await gotoVia(pg, 'searches');
      await pg.waitForTimeout(200);
      results.ssCriteriaHasSource = /source:/.test(((await pg.locator('#saveSearchCriteria').textContent()) || ''));
      await pg.fill('#saveSearchName', 'Source check');
      await pg.click('#saveSearchSubmit');
      await pg.waitForTimeout(300);
      const item = pg.locator('.saved-search').filter({ hasText: 'Source check' }).first();
      await item.locator('[data-ss-rename]').click();
      await item.locator('.ss-rename-input').fill('Source check renamed');
      await item.locator('.ss-rename button[type="submit"]').click();
      await pg.waitForTimeout(300);
      const renamed = await pg.locator('.saved-search .ss-name').filter({ hasText: 'Source check renamed' }).count();
      // Change the filters, then replace the saved criteria with them.
      await pg.keyboard.press('Escape'); await pg.waitForTimeout(150);
      await pg.evaluate(() => { const el = document.getElementById('sourceFilter'); el.value = 'any'; el.dispatchEvent(new Event('change', { bubbles: true })); });
      await pg.evaluate(() => { location.hash = '#/auctions'; }); await pg.waitForTimeout(400);   // the searches open from the Saved page
      await pg.selectOption('#countyQuick', { index: 1 });
      const countyPicked = await pg.evaluate(() => document.getElementById('countyQuick').value);
      await pg.waitForTimeout(200);
      await gotoVia(pg, 'searches'); await pg.waitForTimeout(200);
      const item2 = pg.locator('.saved-search').filter({ hasText: 'Source check renamed' }).first();
      await item2.locator('[data-ss-update]').click();
      await pg.waitForTimeout(300);
      const crit = ((await pg.locator('.saved-search').filter({ hasText: 'Source check renamed' }).first().locator('.ss-criteria').textContent()) || '');
      results.ssRenameReplace = { renamed, replacedHasCounty: crit.includes(countyPicked), replacedNoSource: !/source:/.test(crit) };
      // Show in list restores the saved county.
      await pg.evaluate(() => { const el = document.getElementById('countyQuick'); el.value = 'ALL'; el.dispatchEvent(new Event('change', { bubbles: true })); });
      await pg.locator('.saved-search').filter({ hasText: 'Source check renamed' }).first().locator('[data-ss-apply]').click();
      await pg.waitForTimeout(300);
      results.ssApplyRestoresCounty = (await pg.evaluate(() => document.getElementById('countyQuick').value)) === countyPicked;
      await pg.close();
    }
    // Saved properties: status line per card; a saved property that left the data stays named.
    {
      const pg = await open(html('la.html') + '?bidlist=pla2#/lands');
      await pg.evaluate(() => { const b = document.querySelector('[data-page="watchlist"], #navWatchlistBtn, #bidListBtn'); if (b) b.click(); });
      await pg.waitForTimeout(400);
      results.savedStatusActive = await pg.evaluate(() => { const el = document.querySelector('#bidListRows .saved-status[data-pid="pla2"]'); return el ? el.dataset.savedStatus : null; });
      results.savedAcqStillShown = (await pg.locator('#bidListRows .bidlist-acq[data-pid="pla2"]').count()) === 1;
      await pg.close();
      // Same account later: pla2 is no longer in the data (?emptystate=1 serves no rows). It stays listed by name.
      const pg2 = await newPage({ viewport: { width: 390, height: 844 } });
      pg2.on('pageerror', e => errors.push('savedflow pageerror: ' + e.message));
      await pg2.goto(html('la.html') + '?bidlist=pla2#/lands', { waitUntil: 'networkidle' });
      await pg2.waitForTimeout(400);
      // Simulate the earlier visit's snapshot (what saveWatchSnapshot wrote there), then reload without the row.
      await pg2.evaluate(() => localStorage.setItem('tdw_watch_snapshot_v1', JSON.stringify({ savedAt: '2026-10-01T00:00:00Z', state: 'LA', rows: { pla2: { label: '12 FIXTURE AVE', county: 'East Baton Rouge', status: 'active' } } })));
      await pg2.goto(html('la.html') + '?bidlist=pla2&emptystate=1#/lands', { waitUntil: 'networkidle' });
      await pg2.waitForTimeout(400);
      await pg2.evaluate(() => { const b = document.querySelector('[data-page="watchlist"], #navWatchlistBtn, #bidListBtn'); if (b) b.click(); });
      await pg2.waitForTimeout(400);
      results.savedMissingNamed = {
        row: await pg2.locator('#savedMissing .saved-missing-row[data-pid="pla2"]').count(),
        text: (((await pg2.locator('#savedMissing .saved-missing-row[data-pid="pla2"]').textContent().catch(() => '')) || '').includes('does not mean it sold')),
        removeBtn: await pg2.locator('#savedMissing [data-action="bidlist"][data-pid="pla2"]').count()
      };
      await pg2.close();
    }
  }
  // ---- First-run guide + viewport sweep (2026-10-05) ----
  {
    const html = (f) => BASE_URL.replace(/index\.html$/, f);
    // Guide: five steps from real data; hide / show persists per browser; actions route.
    {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('guide pageerror: ' + e.message));
      await pg.goto(html('la.html') + '#/dashboard', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      // Remediation (2026-10-10): the "How this works" guide repeated the nav,
      // the counts and the ledger cards. It is removed, not hidden: Home has
      // one search, one set of ledger tiles and nothing to dismiss.
      results.homeGuide = { guideAbsent: (await pg.locator('#homeGuide').count()) === 0,
        homeHeroSearch: (await pg.locator('#homeSearchInput').count()) === 1 };
      await pg.close();
    }
    // Global search while a ledger is still loading: says so, never a final "no match"; refreshes when it arrives.
    {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      await pg.goto(html('la.html') + '?ledgerdelay=buy:3000#/auctions', { waitUntil: 'domcontentloaded' });
      await pg.waitForSelector('#main [data-ledger-empty="1"]', { timeout: 2900 }).catch(() => {});
      await openSearch(pg); await pg.fill('#globalSearchInput', 'FIXTURE AVE');
      await pg.waitForTimeout(300);
      const during = { partial: await pg.locator('#gsEmpty, #gsPartial').count(), text: ((await pg.locator('#gsEmpty, #gsPartial').first().textContent().catch(() => '')) || '').trim() };
      await pg.waitForFunction(() => /^\d[\d,]*$/.test((document.getElementById('navCountLaft') || {}).textContent || ''), null, { timeout: 15000 }).catch(() => {});
      await pg.waitForTimeout(400);
      results.searchWhileLoading = { during, afterRows: await pg.locator('#globalSearchResults [data-gs-pid]').count() > 0, afterNote: await pg.locator('#gsPartial, #gsEmpty').count() };
      await pg.close();
    }
    // Viewport sweep: no horizontal page overflow on Home / List / Map / property page, 390-1920px.
    {
      const widths = [390, 430, 768, 1024, 1280, 1440, 1920];
      const pagesToCheck = [['home', 'la.html#/dashboard'], ['listFL', 'index.html#/auctions'], ['listLA', 'la.html#/lands'], ['map', 'la.html#/map'], ['detail', 'la.html#/lands/pla2']];
      const overflow = [];
      for (const w of widths) for (const [k, u] of pagesToCheck) {
        const pg = await newPage({ viewport: { width: w, height: 900 } });
        await pg.goto(html(u.split('#')[0]) + '#' + u.split('#')[1], { waitUntil: 'networkidle' });
        await pg.waitForTimeout(350);
        const over = await pg.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
        if (over > 0) overflow.push(`${w}:${k}:${over}`);
        if ((w === 390 || w === 430) && (k === 'listLA' || k === 'detail' || k === 'map' || k === 'home')) {
          const small = await pg.evaluate(() => {
            const sel = ['#stateSelect', '#accountBtn', '#ledgerTabs .ledger-tab', '#mapCountySelect', '.map-ledger-pills button',
              '#detailModal:not([hidden]) [data-section="acquire"] a'];
            return sel.flatMap(q => [...document.querySelectorAll(q)].filter(e => e.offsetParent !== null).map(e => [q, Math.round(e.getBoundingClientRect().height)]))
              .filter(([, h]) => h > 0 && h < 44).map(([q, h]) => q + ':' + h);
          });
          if (small.length) overflow.push(`${w}:${k}:small:${[...new Set(small)].join('|')}`);
        }
        await pg.close();
      }
      results.viewportSweep = overflow;
    }
  }
  // ---- Financial honesty across states (2026-10-05) ----
  // Every amount shape production holds (read-only census, 2026-10-05), per
  // state: the label never calls an opening / minimum bid a purchase price,
  // an estimate is an estimate, a vendor figure is a vendor figure, and a
  // source that sets the price by application says so.
  {
    const pg = await newPage({ viewport: { width: 1280, height: 900 } });
    await pg.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    const shapes = {
  FL_hills_opening: { source: 'laft', state: 'FL', county: 'Hillsborough', source_id: 'fl_laft_hillsborough', purchase_amount: 1234.5, bid: 1234.5, purchase_amount_kind: 'OPENING_BID' },
  FL_html_estimate: { source: 'laft', state: 'FL', county: 'Bay', source_id: 'fl_laft_html', purchase_amount: 900, bid: 900, purchase_amount_kind: 'ESTIMATED_PURCHASE_PRICE' },
  FL_html_orig_open: { source: 'laft', state: 'FL', county: 'Bay', source_id: 'fl_laft_html', purchase_amount: 900, bid: 900, purchase_amount_kind: 'ORIGINAL_OPENING_BID' },
  FL_orange_min: { source: 'laft', state: 'FL', county: 'Orange', source_id: 'fl_laft_orange', purchase_amount: 800, bid: 800, purchase_amount_kind: 'MINIMUM_PURCHASE_AMOUNT', purchase_path_type: 'amount_plus_costs' },
  FL_pdfs_none: { source: 'laft', state: 'FL', county: 'Volusia', source_id: 'fl_laft_pdfs', purchase_amount: null, bid: 0, purchase_amount_kind: 'NOT_PUBLISHED', purchase_path_type: 'quoted_amount' },
  FL_pdfs_unspec: { source: 'laft', state: 'FL', county: 'Marion', source_id: 'fl_laft_pdfs', purchase_amount: 500, bid: 500, purchase_amount_kind: 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED' },
  FL_realtdm_fixed: { source: 'laft', state: 'FL', county: 'Alachua', source_id: 'fl_laft_realtdm', purchase_amount: 3000, bid: 3000, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' },
  FL_pioneer_open: { source: 'laft', state: 'FL', county: 'Citrus', source_id: 'fl_laft_pioneer', purchase_amount: 1500, bid: 1500, purchase_amount_kind: 'OPENING_BID', purchase_path_type: 'phone_mail' },
  LA_ebr: { source: 'laft', state: 'LA', county: 'East Baton Rouge', source_id: 'la_ebr_adjudicated', purchase_amount: null, bid: 0, purchase_amount_kind: 'NOT_PUBLISHED', purchase_path_type: 'county_instructions' },
  TX_lgbs_laft: { source: 'laft', state: 'TX', county: 'Galveston', source_id: 'tx_lgbs', harvester_source: 'tx_lgbs', bid: 4500, min_bid: 4500, purchase_amount_kind: null, purchase_path_type: 'county_instructions' },
  TX_lgbs_laft_nobid: { source: 'laft', state: 'TX', county: 'Harris', source_id: 'tx_lgbs', harvester_source: 'tx_lgbs', bid: 0, min_bid: null, purchase_amount_kind: null },
  MI_dlba: { source: 'laft', state: 'MI', county: 'Wayne', source_id: 'mi_detroit_landbank_lots', purchase_amount_kind: 'NOT_PUBLISHED', bid: 0, inventory_status_raw: 'Side Lot For Sale' },
  MI_oceana: { source: 'laft', state: 'MI', county: 'Oceana', source_id: 'mi_oceana_landbank', purchase_amount_kind: 'NOT_PUBLISHED', bid: 0, purchase_path_type: 'application_download' },
  SC_horry: { source: 'laft', state: 'SC', county: 'Horry', source_id: 'sc_horry_forfeited_land', purchase_amount: 1500, bid: 1500, purchase_amount_kind: 'OPENING_BID', purchase_path_type: 'direct_property_url' },
  SC_georgetown: { source: 'laft', state: 'SC', county: 'Georgetown', source_id: 'sc_georgetown_forfeited_land', purchase_amount: 1500, bid: 1500, purchase_amount_kind: 'OPENING_BID', purchase_path_type: 'application_page' },
};
    results.amountShapes = await pg.evaluate(sh => Object.fromEntries(Object.entries(sh).map(([k, p]) => { const i = window.__tdwAmountInfo(p); return [k, `${i.label} | ${i.display}`]; })), shapes);
    results.amountNeverPriceForBids = await pg.evaluate(sh => Object.entries(sh).filter(([, p]) => /OPENING_BID|MINIMUM|ORIGINAL/.test(p.purchase_amount_kind || '') || p.min_bid)
      .every(([, p]) => !/purchase price/i.test(window.__tdwAmountInfo(p).label)), shapes);
    await pg.close();
    // Auction cards (TX vendor minimum bids, MI minimum bids, FL opening bids): the headline label is the bid, never a price.
    const labels = {};
    for (const [f, k] of [['tx.html', 'TX'], ['mi.html', 'MI'], ['index.html', 'FL'], ['sc.html', 'SC']]) {
      const ap = await newPage({ viewport: { width: 900, height: 900 } });
      await ap.goto(BASE_URL.replace(/index\.html$/, f) + '#/auctions', { waitUntil: 'networkidle' });
      await ap.waitForTimeout(400);
      labels[k] = await ap.evaluate(() => [...new Set([...document.querySelectorAll('#main .prop-card .card-price .card-stat-label')].map(e => e.textContent.trim()))].slice(0, 3));
      await ap.close();
    }
    results.auctionHeadlineLabels = labels;
    results.auctionNoPriceLabel = Object.values(labels).flat().every(l => !/price/i.test(l));
  }
  // ---- Acquisition checklist, source truth, county intelligence (2026-10-05) ----
  {
    const pg = await newPage({ viewport: { width: 900, height: 900 } });
    pg.on('pageerror', e => errors.push('truth pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await pg.waitForSelector('#detailModal:not([hidden]) [data-section="acquire"]', { timeout: 8000 });
    await pg.waitForTimeout(300);
    const m = '#detailModal:not([hidden]) ';
    results.acqChecklist = await pg.evaluate(m => {
      const items = [...document.querySelectorAll(m + '.acq-checklist li')];
      return { keys: items.map(li => li.dataset.check), states: Object.fromEntries(items.map(li => [li.dataset.check, li.dataset.checkState])),
        method: (document.querySelector(m + '[data-check="method"] .ck-val') || {}).textContent || '',
        head: ((document.querySelector(m + '.acq-checklist-head span') || {}).textContent || '').trim(),
        firstInAcquire: !!document.querySelector(m + '[data-section="acquire"] > .acq-checklist-wrap') };
    }, m);
    results.acqChecklistNoInference = await pg.evaluate(() => {
      // A bare row with nothing on file: every item is a gap, nothing defaulted.
      const p = { id: 'x1', source: 'laft', state: 'FL', county: 'Nowhere', bid: 0, purchase_amount_kind: 'NOT_PUBLISHED' };
      const c = window.__tdwAcquireChecklist(p);
      return { n: c.length, known: c.filter(x => x.state === 'known').map(x => x.key), summary: c[c.length - 1].state };
    });
    results.sourceTruth = await pg.evaluate(m => {
      const s = document.querySelector(m + '[data-section="truth"]');
      if (!s) return null;
      return { labels: [...s.querySelectorAll('dt')].map(e => e.textContent.trim()), health: (s.querySelector('[data-health]') || {}).dataset?.health || null,
        dossierBtn: !!s.querySelector('[data-action="countyintel"][data-county="Citrus"]'), navPill: !!document.querySelector(m + '.detail-nav [data-covers~="truth"]') };
    }, m);
    // Shared vectors: the same function as scripts/unit_freshness.customer_health().
    const hv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/source_health_cases.json', import.meta.url), 'utf8'));
    results.sourceHealthVectors = await pg.evaluate(hv => hv.cases.filter(c => {
      const r = window.__tdwSourceHealthState(c.unit, { review: c.review, now: hv.now });
      return r.state !== c.state || r.checkedZero !== c.checked_zero;
    }).map(c => c.name), hv);
    // Dossier for p15's county from the Source truth button.
    await pg.click(m + '[data-section="truth"] [data-action="countyintel"]');
    await pg.waitForSelector('#countyModal:not([hidden]) .dossier', { timeout: 5000 });
    results.dossierCitrus = await pg.evaluate(() => {
      const d = document.querySelector('#countyModal .dossier');
      return { title: document.getElementById('countyModalTitle').textContent, intel: d.dataset.intel,
        ledgers: Object.fromEntries([...d.querySelectorAll('.dossier-ledger')].map(l => [l.dataset.ledger, l.dataset.coverage])),
        acq: /Verified from an official page/.test(d.textContent), terms: /Read from the source/.test(d.textContent),
        listBtn: !!d.querySelector('[data-action="dossierlist"][data-ledger="laft"]') };
    });
    await pg.click('#countyModal [data-action="dossierlist"][data-ledger="laft"]');
    await pg.waitForTimeout(300);
    results.dossierToList = await pg.evaluate(() => ({ modal: document.getElementById('countyModal').hidden, hash: location.hash,
      counties: [...new Set([...document.querySelectorAll('#main .county-group')].map(g => g.dataset.county))] }));
    // Checked zero vs unreachable: Dixie's source listed nothing; Bay's could not be read.
    const dossierOf = async county => {
      await pg.evaluate(c => { const b = document.createElement('button'); b.dataset.action = 'countyintel'; b.dataset.county = c; b.id = 'tmpIntel'; document.body.appendChild(b); b.click(); b.remove(); }, county);
      await pg.waitForFunction(c => { const d = document.querySelector('#countyModal:not([hidden]) .dossier'); return d && d.dataset.county === c; }, county, { timeout: 5000 });
      const r = await pg.evaluate(() => {
        const l = document.querySelector('#countyModal .dossier-ledger[data-ledger="laft"]');
        const chip = l.querySelector('[data-health]');
        return { coverage: l.dataset.coverage, health: chip && chip.dataset.health, checkedZero: !!(chip && chip.dataset.checkedZero), text: (chip && chip.textContent) || '' };
      });
      await pg.click('#countyCloseBtn');
      return r;
    };
    results.dossierDixie = await dossierOf('Dixie');
    results.dossierBay = await dossierOf('Bay');
    results.dossierUnresearched = await (async () => {
      await pg.evaluate(() => { const b = document.createElement('button'); b.dataset.action = 'countyintel'; b.dataset.county = 'Nowhere'; document.body.appendChild(b); b.click(); b.remove(); });
      await pg.waitForSelector('#countyModal:not([hidden]) .dossier', { timeout: 5000 });
      const r = await pg.evaluate(() => { const d = document.querySelector('#countyModal .dossier'); return { intel: d.dataset.intel, notClaim: /not a statement that nothing is for sale/.test(d.textContent) }; });
      await pg.click('#countyCloseBtn');
      return r;
    })();
    // Every county group in the List links to its dossier.
    await pg.close();
    const pg2 = await newPage({ viewport: { width: 1280, height: 900 } });
    await pg2.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg2.waitForTimeout(300);
    results.countyGroupIntel = await pg2.evaluate(() => {
      const g = [...document.querySelectorAll('#main .county-group')];
      return g.length > 0 && g.every(x => x.querySelector('.county-intel-row [data-action="countyintel"]'));
    });
    await pg2.close();
  }
  // ---- Understood search, saved-search duplicate, research queue, coverage explorer, why (2026-10-05) ----
  {
    const pg = await newPage({ viewport: { width: 1280, height: 900 } });
    pg.on('pageerror', e => errors.push('workflow pageerror: ' + e.message));
    // Audit F97 (2026-11-03): Home hides the header search (its hero search
    // is the one box there), so the header-search checks start on the List.
    await pg.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    results.nqParse = await pg.evaluate(() => {
      const c = ['Citrus', 'St. Lucie', 'Bay', 'East Baton Rouge'];
      const f = q => { const r = window.__tdwParseNaturalQuery(q, c); return [r.ledger, r.county, r.min, r.max, r.verified, r.text]; };
      return {
        a: f('available in Citrus under $5,000'),
        b: f('auctions st. lucie county between 1k and 10k'),
        c: f('verified lands available'),
        d: f('123 Main St'),
        e: f('certificates over 2,500 Bay'),
        f: f('adjudicated East Baton Rouge parish'),
      };
    });
    // Global search: understood chips, then the List's own filters.
    await openSearch(pg); await pg.fill('#globalSearchInput', 'available in Citrus');
    await pg.waitForSelector('#gsNq', { timeout: 3000 });
    const chips = await pg.evaluate(() => [...document.querySelectorAll('#gsNq .gs-nq-chip')].map(e => e.textContent));
    await pg.click('#gsNq .gs-nq-apply');
    await pg.waitForTimeout(400);
    results.nqApply = { chips, ...(await pg.evaluate(() => ({ hash: location.hash,
      counties: [...new Set([...document.querySelectorAll('#main .county-group')].map(g => g.dataset.county))],
      chip: [...document.querySelectorAll('#filterChips .filter-chip')].map(e => e.dataset.chip) }))) };
    // A plain query keeps the old behaviour (no understood block).
    await openSearch(pg); await pg.fill('#globalSearchInput', '15 Manatee');
    await pg.waitForTimeout(300);
    results.nqPlain = { understood: await pg.locator('#gsNq').count(), rows: await pg.locator('#globalSearchResults [data-gs-pid]').count() > 0 };
    await pg.keyboard.press('Escape');
    // "verified" maps to the List's Acquisition path filter.
    await openSearch(pg); await pg.fill('#globalSearchInput', 'verified available');
    await pg.waitForSelector('#gsNq', { timeout: 3000 });
    await pg.keyboard.press('Enter');
    await pg.waitForTimeout(400);
    results.nqVerified = await pg.evaluate(() => ({ acq: (document.getElementById('acqStateFilter') || {}).value || null,
      allVerified: ((window.__tdwLastRender || {}).rows || []).every(r => r.purchase_path_type && r.purchase_path_type !== 'none_published') }));
    // Saved search: duplicate keeps the criteria under a new name.
    await gotoVia(pg, 'searches'); await pg.waitForTimeout(200);
    await pg.fill('#saveSearchName', 'Dup me');
    await pg.click('#saveSearchSubmit'); await pg.waitForTimeout(300);
    const orig = await pg.locator('.saved-search').filter({ hasText: 'Dup me' }).first().locator('.ss-criteria').textContent();
    await pg.locator('.saved-search').filter({ hasText: 'Dup me' }).first().locator('[data-ss-duplicate]').click();
    await pg.waitForTimeout(300);
    const copy = pg.locator('.saved-search').filter({ hasText: 'Dup me (copy)' });
    results.ssDuplicate = { copies: await copy.count(), sameCriteria: (await copy.first().locator('.ss-criteria').textContent()) === orig };
    await pg.keyboard.press('Escape');
    await pg.close();
    // Research queue: the watched Available fixture's open checklist items.
    const wq = await newPage({ viewport: { width: 1280, height: 900 } });
    await wq.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await wq.waitForTimeout(300);
    results.researchItemsP15 = await wq.evaluate(() => { const p = (window.__tdwLastRender || {}).rows.find(r => r.id === 'p15'); return p ? window.__tdwResearchItems(p) : null; });
    await wq.close();
    // Coverage explorer in the state picker.
    const sp = await newPage({ viewport: { width: 1280, height: 900 } });
    await sp.goto(BASE_URL + '#/dashboard', { waitUntil: 'networkidle' });
    await sp.waitForTimeout(300);
    await sp.click('#homeAllStates'); // Remediation: the header States button is gone; the Home states card opens the same sheet
    await sp.waitForSelector('#coverageExplorer .cov-list li', { timeout: 5000 });
    results.coverageExplorer = await sp.evaluate(() => {
      const ex = document.getElementById('coverageExplorer');
      const counts = Object.fromEntries([...ex.querySelectorAll('.cov-count')].map(e => [e.dataset.intel, Number(e.querySelector('b').textContent)]));
      return { heading: ex.querySelector('h3').textContent, total: Object.values(counts).reduce((a, b) => a + b, 0), hasVerified: (counts.VERIFIED || 0) > 0,
        note: /not a statement that nothing is for sale/.test(ex.textContent) || !ex.querySelector('.cov-note') };
    });
    await sp.click('#coverageExplorer [data-action="countyintel"][data-county="Citrus"]');
    await sp.waitForSelector('#countyModal:not([hidden]) .dossier', { timeout: 5000 });
    results.coverageToDossier = await sp.evaluate(() => ({ picker: document.getElementById('statePicker').hidden, county: document.querySelector('#countyModal .dossier').dataset.county }));
    await sp.click('#countyCloseBtn');
    // Why TAXACQ (About).
    await sp.evaluate(() => document.getElementById('navAboutBtn').click()); await sp.waitForTimeout(200);
    results.whySection = await sp.evaluate(() => {
      const l = document.getElementById('whyList');
      return { items: l ? l.querySelectorAll('li').length : 0, noCompetitor: !/handson|parcelfair|taxsale\.com|realauction is worse/i.test(l ? l.textContent : ''),
        noScoreClaim: /No scores, no predictions/.test(l ? l.textContent : '') };
    });
    await sp.close();
  }
  // ---- Identity redesign (2026-10-05): every main screen at seven widths ----
  {
    const widths = [390, 430, 768, 1024, 1280, 1440, 1920];
    const problems = [];
    const overflow = async pg => pg.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
    const layout = {};
    for (const w of widths) {
      // Sign in and sign up: the editorial split from 900px, a single sheet below.
      const a = await newPage({ viewport: { width: w, height: 900 } });
      await a.goto(BASE_URL + '?authtest=1', { waitUntil: 'networkidle' });
      await a.waitForTimeout(250);
      const login = await a.evaluate(() => ({ visual: !!(document.querySelector('.auth-visual') && document.querySelector('.auth-visual').offsetParent),
        brand: document.querySelector('#authGate h1').textContent.trim(), tagline: document.querySelector('#authGate .auth-tagline').textContent.trim(),
        bg: getComputedStyle(document.body).backgroundColor }));
      if ((await overflow(a)) > 0) problems.push(`${w}:login:overflow`);
      await a.click('.auth-tab[aria-pressed="false"]'); await a.waitForTimeout(150);
      if ((await overflow(a)) > 0) problems.push(`${w}:signup:overflow`);
      const signupFields = await a.locator('#authGate .auth-field:visible').count();
      await a.close();
      if (login.visual !== (w >= 900)) problems.push(`${w}:login:visual=${login.visual}`);
      // Signed in: masthead on desktop, bottom bar below; home workstation; dossier.
      const pg = await newPage({ viewport: { width: w, height: 900 } });
      pg.on('pageerror', e => errors.push('identity pageerror: ' + e.message));
      await pg.goto(BASE_URL + '#/dashboard', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(350);
      const shell = await pg.evaluate(() => {
        // Header revision (2026-10-25): the masthead is the one top bar -
        // brand, the ledgers and Map in a row (#hdrNav), search, state, account.
        const prim = document.getElementById('hdrNav');
        const rail = document.querySelector('.topbar');
        const r = rail ? rail.getBoundingClientRect() : null;
        return { railTop: !!r && r.width >= window.innerWidth - 2 && r.height < 160 && rail.offsetParent !== null,
          primaryRow: !!prim && getComputedStyle(prim).display !== 'none' && getComputedStyle(prim).flexDirection === 'row',
          bottom: !!document.getElementById('navBottom') && getComputedStyle(document.getElementById('navBottom')).display !== 'none',
          desk: ['homeAvailableNow', 'homeUpcomingSales', 'homeCountyIntel', 'homeSaved'].every(id => !!document.getElementById(id)) };
      });
      if (w >= 1024 && !(shell.railTop && shell.primaryRow)) problems.push(`${w}:masthead`);
      if (w < 1024 && !shell.bottom) problems.push(`${w}:bottombar`);
      if (!shell.desk) problems.push(`${w}:homeDesk`);
      if ((await overflow(pg)) > 0) problems.push(`${w}:home:overflow`);
      for (const h of ['#/certificates', '#/auctions', '#/lands']) {
        await pg.evaluate(hh => { location.hash = hh; }, h); await pg.waitForTimeout(250);
        if ((await overflow(pg)) > 0) problems.push(`${w}:${h}:overflow`);
      }
      await pg.evaluate(() => { const b = document.createElement('button'); b.dataset.action = 'countyintel'; b.dataset.county = 'Citrus'; document.body.appendChild(b); b.click(); b.remove(); });
      await pg.waitForSelector('#countyModal:not([hidden]) .dossier', { timeout: 5000 }).catch(() => problems.push(`${w}:dossier:missing`));
      if ((await overflow(pg)) > 0) problems.push(`${w}:dossier:overflow`);
      const closeH = await pg.evaluate(() => Math.round(document.getElementById('countyCloseBtn').getBoundingClientRect().height));
      if (w <= 430 && closeH < 32) problems.push(`${w}:dossierClose:${closeH}`);
      await pg.close();
      layout[w] = { login, signupFields };
    }
    results.identityViewports = problems;
    results.identityLogin = { brand: layout[1440].login.brand, tagline: layout[1440].login.tagline, bg: layout[1440].login.bg, signupFields: layout[1440].signupFields };
    // The palette: no navy chrome left on the main surfaces.
    const pc = await newPage({ viewport: { width: 1440, height: 900 } });
    await pc.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await pc.waitForTimeout(300);
    results.identityPalette = await pc.evaluate(() => {
      const bg = sel => { const e = document.querySelector(sel); return e ? getComputedStyle(e).backgroundColor : null; };
      const navy = c => /rgb\((1[0-9]|[0-9]), (1[0-9]|2[0-9]|3[0-9]), (3[0-9]|4[0-9]|5[0-9])\)/.test(c || '');
      const surfaces = { body: bg('body'), rail: bg('#navRail'), topbar: bg('.topbar'), masthead: bg('.masthead') };
      return { noNavy: Object.values(surfaces).every(c => !navy(c)), body: surfaces.body,
        ledgerAccent: getComputedStyle(document.documentElement).getPropertyValue('--led-accent').trim(),
        // TAXACQ brand (2026-11-03): display type is Montserrat (was Source Serif).
        display: getComputedStyle(document.querySelector('.list-title, .detail-address, h1') || document.body).fontFamily.includes('Montserrat') };
    });
    // TAXACQ (2026-10-06): the signed-in app names the product TAXACQ and never
    // shows the repository's technical name - visible text, the tab title, the
    // About guide and every accessible label.
    results.taxacqBrand = await pc.evaluate(() => {
      const old = /tax\s*-?\s*deed\s*-?\s*scraper/i;
      const labels = [...document.querySelectorAll('[aria-label],[title],[alt]')]
        .map(e => [e.getAttribute('aria-label'), e.getAttribute('title'), e.getAttribute('alt')].join(' ')).join(' ');
      const about = (document.getElementById('helpModal') || {}).textContent || '';
      return { title: /TAXACQ — /.test(document.title), rail: (document.querySelector('.brand-title') || {}).textContent,
        sub: (document.querySelector('.brand-sub') || {}).textContent, topbar: (document.querySelector('.topbar .brand-name') || {}).textContent,
        noOldText: !old.test(document.body.innerText) && !old.test(document.title) && !old.test(labels),
        aboutWhy: about.includes('Why TAXACQ') && !old.test(about) };
    });
    await pc.close();
  }
  // ---- Off the county's current sale list (2026-10-06) ----
  // A future-dated auction that is missing from its county's latest read
  // must not read as an upcoming sale (production: 338 FL rows on 2026-10-06).
  {
    const pg = await newPage({ viewport: { width: 1440, height: 900 } });
    pg.on('pageerror', e => errors.push('offlist pageerror: ' + e.message));
    await pg.goto(BASE_URL + '?offlist=1' + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    results.offListCards = await pg.evaluate(() => {
      const phase = id => { const e = document.querySelector(`#main .prop-card[data-pid="${id}"] .kicker-phase`); return e ? e.textContent : null; };
      const cc = document.getElementById('upcomingSales');
      return { p9: /^Not on the county's current sale list · was scheduled /.test(phase('p9') || ''),
        p8Upcoming: /^Sale /.test(phase('p8') || ''),
        p9Line: !!document.querySelector('#main .prop-card[data-pid="p9"] [data-off-list="1"]'),
        p9Flag: !!window.__tdwOffList('p9'), p8Flag: window.__tdwOffList('p8'),
        neverReadCounty: window.__tdwOffList('p1'),
        commandCenter: cc ? !/Harbor Ln/.test(cc.textContent) : true };
    });
    await pg.close();
    const d = await newPage({ viewport: { width: 1440, height: 900 } });
    await d.goto(BASE_URL + '?offlist=1' + '#/auctions/p9', { waitUntil: 'networkidle' });
    await d.waitForTimeout(500);
    results.offListDetail = await d.evaluate(() => {
      const st = document.querySelector('.dossier-status');
      return st ? /Not on the county list read /.test(st.textContent) && !!st.querySelector('dd.warn') : null;
    });
    await d.close();
    const n = await newPage({ viewport: { width: 1440, height: 900 } });
    await n.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await n.waitForTimeout(300);
    results.offListDefault = await n.evaluate(() => window.__tdwOffList('p9'));
    await n.close();
  }
  // ---- Small strips and easements (2026-12-10) ----
  // Customers do not see remnants unless they ask; a normal small lot stays;
  // admins see every one, labelled. Plus the 1+ / 5+ / 10+ acres choices and
  // the "Size, largest first" sort.
  {
    const pg = await newPage({ viewport: { width: 1440, height: 900 } });
    pg.on('pageerror', e => errors.push('remnants pageerror: ' + e.message));
    await pg.goto(BASE_URL + '?remnants=1' + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForFunction(() => window.__tdwRemnant && document.querySelector('#main .prop-card[data-pid="pr3"]'), null, { timeout: 15000 });
    await pg.waitForTimeout(300);
    const ids = () => pg.evaluate(() => Array.from(document.querySelectorAll('#main .prop-card[data-pid]')).map(e => e.dataset.pid).filter(id => /^(p3|pr\d)$/.test(id)).sort());
    const r = {};
    r.before = await ids();
    r.count = await pg.evaluate(() => String(window.__tdwRemnant.count().laft));
    r.toggleText = ((await pg.locator('#showRemnantsText').textContent()) || '').trim();
    await pg.click('#showRemnantsOnly');
    await pg.waitForTimeout(300);
    r.after = await ids();
    r.labels = await pg.evaluate(() => Array.from(document.querySelectorAll('#main .prop-card[data-pid] [data-stamp="remnant"]')).map(e => e.closest('[data-pid]').dataset.pid).sort());
    r.normalLotUnlabelled = await pg.evaluate(() => !document.querySelector('#main .prop-card[data-pid="pr3"] [data-stamp="remnant"]'));
    await pg.click('#showRemnantsOnly');
    await pg.waitForTimeout(300);
    r.afterOff = await ids();
    await pg.click('#acreQuick [data-acres="5"]');
    await pg.waitForTimeout(300);
    r.acres5 = (await ids()).filter(id => id !== 'p3');
    r.acres5Pressed = await pg.getAttribute('#acreQuick [data-acres="5"]', 'aria-pressed');
    await pg.click('#acreQuick [data-acres="5"]');
    await pg.waitForTimeout(300);
    r.acresCleared = (await ids()).length;
    await pg.selectOption('#sortBy', 'sizeDesc');
    await pg.waitForTimeout(300);
    r.largestFirst = await pg.evaluate(() => { const c = document.querySelector('#main .prop-card[data-pid]'); return c ? c.dataset.pid : null; });
    await pg.close();
    const ad = await newPage({ viewport: { width: 1440, height: 900 } });
    await ad.goto(BASE_URL + '?remnants=1&profile=admin' + '#/lands', { waitUntil: 'networkidle' });
    await ad.waitForFunction(() => document.querySelector('#main .prop-card[data-pid="pr3"]'), null, { timeout: 15000 });
    await ad.waitForTimeout(300);
    r.adminSees = await ad.evaluate(() => Array.from(document.querySelectorAll('#main .prop-card[data-pid]')).map(e => e.dataset.pid).filter(id => /^(p3|pr\d)$/.test(id)).sort());
    r.adminLabels = await ad.evaluate(() => Array.from(document.querySelectorAll('#main .prop-card[data-pid] [data-stamp="remnant"]')).map(e => e.closest('[data-pid]').dataset.pid).sort());
    r.adminToggleHidden = await ad.locator('#showRemnantsRow').isHidden();
    await ad.close();
    results.remnantList = r;
  }
  // ---- Unconfirmed Available records (2026-10-27) ----
  // An Available row its own source has not confirmed (last_seen_at NULL, or
  // older than 7 days) is withheld from customers with the reason named,
  // shown to admins labelled; nothing is closed (production: Hendry).
  {
    const u = await newPage({ viewport: { width: 1440, height: 900 } });
    u.on('pageerror', e => errors.push('unconfirmed pageerror: ' + e.message));
    await u.goto(BASE_URL + '?unconfirmed=1' + '#/lands', { waitUntil: 'networkidle' });
    await u.waitForTimeout(500);
    results.unconfirmedCustomer = await u.evaluate(() => {
      const ids = [...document.querySelectorAll('#main .prop-card[data-pid]')].map(c => c.dataset.pid);
      return { p3: ids.includes('p3'), p15: ids.includes('p15'), p14: ids.includes('p14'),
        total: window.__tdwUnconfirmed().total, byCounty: window.__tdwUnconfirmed().byCounty,
        noStamp: !document.querySelector('.pc-stamp[data-stamp="unconfirmed"]') };
    });
    // The ledger (every Florida Available record here is unconfirmed or
    // withheld) and a county never read as having no properties.
    results.unconfirmedEmpty = await u.evaluate(() => {
      const e = document.querySelector('#main .unconfirmed-empty');
      const st = e && e.closest('.empty-state');
      const why = document.querySelector('.ls-why[data-zero-why]');
      return { ledger: e ? e.dataset.unconfirmedEmpty + '|' + e.textContent : null,
        noNoneClaim: st ? !/No properties currently|No available properties|nothing currently available/.test(st.textContent) : null,
        zeroCase: why ? why.dataset.zeroWhy : null,
        whyNamesIt: why ? !!why.querySelector('[data-unconfirmed-withheld="2"]') : null,
        county: window.__tdwUnconfirmed().countyText('Bay'), otherCounty: window.__tdwUnconfirmed().countyText('Alachua') };
    });
    await u.close();
    const a = await newPage({ viewport: { width: 1440, height: 900 } });
    a.on('pageerror', e => errors.push('unconfirmed admin pageerror: ' + e.message));
    await a.goto(BASE_URL + '?unconfirmed=1&profile=admin' + '#/lands', { waitUntil: 'networkidle' });
    await a.waitForTimeout(500);
    results.unconfirmedAdmin = await a.evaluate(() => {
      const stamp = id => { const e = document.querySelector(`#main .prop-card[data-pid="${id}"] .pc-stamp[data-stamp="unconfirmed"]`); return e ? e.textContent + '|' + /^(Never confirmed by the source - source unavailable|Not confirmed by the source since [A-Z][a-z]{2} \d{1,2}, \d{4} - source unavailable) · withheld from customers$/.test(e.title) : null; };
      return { p3: stamp('p3'), p15: stamp('p15'), p14: stamp('p14'), withheldCount: window.__tdwUnconfirmed().total };
    });
    await a.close();
    const ad = await newPage({ viewport: { width: 1440, height: 900 } });
    await ad.goto(BASE_URL + '?unconfirmed=1&profile=admin' + '#/lands/p3', { waitUntil: 'networkidle' });
    await ad.waitForTimeout(600);
    results.unconfirmedAdminDetail = await ad.evaluate(() => {
      const b = document.getElementById('unconfirmedBanner');
      return b ? b.dataset.unconfirmed + '|' + /Never confirmed by the source - source unavailable\..*Nothing was closed\./.test(b.textContent) : null;
    });
    await ad.close();
    const n = await newPage({ viewport: { width: 1440, height: 900 } });
    await n.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await n.waitForTimeout(300);
    results.unconfirmedDefaultOff = await n.evaluate(() => ({ counted: window.__tdwUnconfirmed().total,
      p3: !!document.querySelector('#main .prop-card[data-pid="p3"]') }));
    await n.close();
  }
  // ---- Broken source links (2026-10-27, migration 036) ----
  // A link BROKEN on 2+ separate daily checks renders its label with "Link
  // broken at source (checked <date>)" and no href; once-broken and BLOCKED
  // links stay links; without the table nothing changes.
  {
    const b = await newPage({ viewport: { width: 1440, height: 900 } });
    b.on('pageerror', e => errors.push('brokenlinks pageerror: ' + e.message));
    await b.goto(BASE_URL + '?brokenlinks=1' + '#/lands/p15', { waitUntil: 'networkidle' });
    await b.waitForTimeout(600);
    results.brokenLinks = await b.evaluate(() => {
      const spans = [...document.querySelectorAll('[data-link-broken]')];
      return { loaded: window.__tdwBrokenLinks(),
        anchorsLeft: document.querySelectorAll('a[href="https://x/citrus-list"]').length,
        spans: spans.length > 0,
        note: spans.every(s => /· Link broken at source \(checked Oct 2[67], 2026\)$/.test(s.textContent) && !s.querySelector('a')),
        onceBrokenStillLink: document.querySelectorAll('a[href="https://www.citrusclerk.example.gov/lands-available/how-to-purchase"]').length > 0,
        blockedStillLink: document.querySelectorAll('a[href="https://x"]').length > 0 };
    });
    await b.close();
    const o = await newPage({ viewport: { width: 1440, height: 900 } });
    await o.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await o.waitForTimeout(500);
    results.brokenLinksTableAbsent = await o.evaluate(() => ({ loaded: window.__tdwBrokenLinks() ? window.__tdwBrokenLinks().length : null,
      spans: document.querySelectorAll('[data-link-broken]').length,
      anchors: document.querySelectorAll('a[href="https://x/citrus-list"]').length > 0, reads: window.__stubLinkCheckReads || 0 }));
    await o.close();
  }
  // ---- Card facts never show a stored zero as a size (2026-10-22) ----
  {
    const z = await newPage({ viewport: { width: 1440, height: 900 } });
    z.on('pageerror', e => errors.push('zerosize pageerror: ' + e.message));
    await z.goto(BASE_URL + '?zerosize=1' + '#/auctions', { waitUntil: 'networkidle' });
    await z.waitForTimeout(400);
    results.cardZeroSizeStats = await z.evaluate(() => {
      const c = document.querySelector('#main .prop-card[data-pid="p1"]');
      if (!c) return null;
      return { stats: [...c.querySelectorAll('.prop-stats .pc-stat')].map(s => s.textContent.trim()),
        sizeOverlay: !!c.querySelector('.pc-size'), zero: /\b0 sq ft\b/.test(c.textContent) };
    });
    await z.close();
  }
  // ---- Texas cause numbers are never parcel identity (2026-10-10) ----
  // ptx3 and ptx8 (?txcause=1) share one LGBS tax-suit cause but are two CAD
  // accounts - two parcels. Neither is "the same parcel" as the other, and the
  // cause is labelled as a cause, never as "Parcel #".
  {
    const pg = await newPage({ viewport: { width: 1440, height: 900 } });
    pg.on('pageerror', e => errors.push('txcause pageerror: ' + e.message));
    await pg.goto(TX_BASE_URL + '?txcause=1' + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    results.txCauseCardParcel = await pg.evaluate(() => ['ptx3', 'ptx8'].map(id => {
      const e = document.querySelector(`#main .prop-card[data-pid="${id}"] .prop-parcel-line`);
      return e ? e.textContent.trim() : null;
    }));
    await pg.close();
    const d = await newPage({ viewport: { width: 1440, height: 900 } });
    await d.goto(TX_BASE_URL + '?txcause=1' + '#/lands/ptx3', { waitUntil: 'networkidle' });
    await waitDetailOpen(d);
    await d.waitForTimeout(300);
    results.txCauseDetail = await d.evaluate((sel) => {
      // the open detail surface: the side panel from 1280px (remediation 2026-10-10), else the modal
      const m = document.querySelector(sel);
      const txt = m ? m.innerText.replace(/\s+/g, ' ') : '';
      return { related: m ? m.querySelectorAll('.related-record').length : null,
        sameParcelClaim: /ptx8|6600 BLOCK/.test(m ? m.innerHTML : ''),
        causeAsParcel: /Parcel #? ?23-TX-0644/.test(txt),
        causeShown: /Cause 23-TX-0644/.test(txt) || /Tax suit cause # 23-TX-0644/.test(txt) };
    }, OPEN_DETAIL_SEL);
    await d.close();
  }
  // ---- Opportunity finder + auction command center (2026-10-05) ----
  {
    const pg = await newPage({ viewport: { width: 1440, height: 900 } });
    pg.on('pageerror', e => errors.push('finder pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    results.finderSortOptions = await pg.evaluate(() => ['sortBy', 'sortSecondary'].map(id => Array.from(document.getElementById(id).options).map(o => o.value).filter(v => ['pathFirst', 'amountFirst', 'readRecent'].includes(v))));
    results.finderBadges = await pg.evaluate(() => {
      return { p3: window.__tdwRecordBadges('p3'), p15: window.__tdwRecordBadges('p15'),
        auctionAmountBadges: document.querySelectorAll('#main .prop-card .rb-amount').length,
        noScoreWords: !/score|rank|grade|rating/i.test(Array.from(document.querySelectorAll('.record-badge')).map(e => e.textContent + ' ' + e.title).join(' ')) };
    });
    results.finderSortPath = await pg.evaluate(() => {
      const ids = window.__tdwEvidenceSort('pathFirst', 'laft');
      const has = ids.map(id => (window.__tdwRecordBadges(id) || []).includes('path'));
      return { n: ids.length, verifiedFirst: has.every((h, i) => i === 0 || !h || has[i - 1]) && has.some(Boolean) };
    });
    results.finderReadRecent = await pg.evaluate(() => {
      const ids = window.__tdwEvidenceSort('readRecent', 'laft');
      return ids.length > 1;
    });
    results.commandCenter = await pg.evaluate(() => {
      const cc = document.getElementById('upcomingSales');
      if (!cc) return null;
      const links = Array.from(cc.querySelectorAll('.cc-link')).map(a => a.getAttribute('href'));
      return { events: Number(cc.dataset.events), shown: cc.querySelectorAll(':scope > ol.sales-timeline > .cc-event').length, rest: cc.querySelectorAll('.cc-rest .cc-event').length,
        head: (document.querySelector('#saleStrip .ss-head .eyebrow') || {}).textContent,
        firstFacts: Array.from(cc.querySelectorAll('.cc-event')[0].querySelectorAll('.cc-facts span')).map(s => s.textContent),
        linksFromRows: links.length > 0 && links.every(h => /^https?:\/\//.test(h)),
        noInvented: !/deposit|registration deadline|bidder/i.test(cc.textContent) };
    });
    // The calendar sits in a closed fold by default (identity.css / app.js, 2026-10-23).
    await pg.evaluate(() => { const d = document.querySelector('.upcoming-fold'); if (d) d.open = true; });
    await pg.click('#upcomingSales .cc-dossier');
    results.commandCenterDossier = await pg.waitForSelector('#countyModal:not([hidden]) .dossier', { timeout: 5000 }).then(() => true).catch(() => false);
    await pg.close();
    const m = await newPage({ viewport: { width: 390, height: 844 } });
    await m.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await m.waitForTimeout(400);
    // The calendar is a closed fold by default; a reader opens it before the events count.
    await m.evaluate(() => { const d = document.querySelector('.upcoming-fold'); if (d) d.open = true; });
    // Phone (2026-12-08): the selected day's counties open on a tap.
    await m.click('#saleStrip .ss-day.on');
    await m.waitForTimeout(250);
    results.commandCenterMobile = await m.evaluate(() => ({
      visible: Array.from(document.querySelectorAll('#upcomingSales .cc-event')).filter(e => !e.closest('details:not([open])') && e.getClientRects().length > 0).length,
      overflow: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth,
      minTap: Math.min(...Array.from(document.querySelectorAll('#upcomingSales .cc-event')).filter(e => !e.closest('details:not([open])') && e.getClientRects().length > 0).flatMap(e => Array.from(e.querySelectorAll('.cc-link,.cc-dossier'))).map(a => Math.round(a.getBoundingClientRect().height))) }));
    await m.close();
  }
  // ---- Financial position + documents & links, every Available state (2026-10-05) ----
  {
    const fpv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/financial_position_cases.json', import.meta.url), 'utf8'));
    const dcv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/acquisition_documents_cases.json', import.meta.url), 'utf8'));
    const pg = await newPage({ viewport: { width: 1280, height: 900 } });
    pg.on('pageerror', e => errors.push('fp pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(300);
    results.financialPositionVectors = await pg.evaluate(v => v.cases.filter(c => JSON.stringify(window.__tdwFinancialPositionCore(c.amount, c.terms, c.statement)) !== JSON.stringify(c.expected)).map(c => c.name), fpv);
    results.acquisitionDocumentVectors = await pg.evaluate(v => v.cases.filter(c => window.__tdwClassifyAcquisitionLink(c.url, c.role, c.kind) !== c.expected).map(c => c.name), dcv);
    await pg.close();
    const states = {};
    for (const [page, pid] of [['index.html', 'p15'], ['index.html', 'p3'], ['tx.html', 'ptx3'], ['la.html', 'pla1'], ['mi.html', 'pmi_dlba1'], ['sc.html', 'psc_horry1']]) {
      const d = await newPage({ viewport: { width: 900, height: 900 } });
      d.on('pageerror', e => errors.push('fp detail pageerror: ' + e.message));
      // Unreviewed sources (MI, SC) are admin-visible only.
      await d.goto(BASE_URL.replace(/index\.html$/, page) + (/^(pmi|psc)/.test(pid) ? '?profile=admin' : '') + '#/lands/' + pid, { waitUntil: 'networkidle' });
      await d.waitForTimeout(500);
      states[pid] = await d.evaluate(() => {
        const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
        if (!m) return null;
        const money = m.querySelector('[data-section="money"]'), docs = m.querySelector('[data-section="documents"]');
        const order = [...m.querySelectorAll('[data-section]')].map(e => e.dataset.section);
        return { money: !!money, acqBasis: money ? money.querySelector('.fp-acq').dataset.fpBasis : null,
          total: money ? money.querySelector('.fp-total').dataset.fpTotal : null,
          totalText: money ? money.querySelector('.fp-total .fp-acq-val').textContent.trim() : null,
          docs: docs ? [...docs.querySelectorAll('[data-doc-class]')].map(e => e.dataset.docClass) : null,
          order: order.indexOf('acquire') >= 0 && order.indexOf('money') === order.indexOf('acquire') + 1 && order.indexOf('documents') === order.indexOf('truth') + 1,
          noScore: !/\b(score|ROI|undervalued|great investment|hot property)\b/i.test(money ? money.textContent : '') };
      });
      await d.close();
    }
    results.financialPositionStates = states;
  }
  // ---- County Intelligence page (2026-10-06) ----
  {
    const cv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/county_research_cases.json', import.meta.url), 'utf8')).cases;
    let cp = await newPage({ viewport: { width: 1280, height: 900 } });
    cp.on('pageerror', e => errors.push('county pageerror: ' + e.message));
    await cp.goto(BASE_URL + '#/county/Alachua', { waitUntil: 'networkidle' });
    await cp.waitForSelector('#pageCounty .cty[data-county="Alachua"]', { timeout: 10000 });
    results.countyVectors = await cp.evaluate(cases => cases.filter(c => {
      const o = window.__tdwCountyResearch(c.facts);
      return JSON.stringify(o.steps.map(s => s.state)) !== JSON.stringify(c.states) || o.reached !== c.reached;
    }).map(c => c.name), cv);
    const pageFacts = cp => cp.evaluate(() => {
      const a = document.querySelector('#pageCounty .cty');
      return {
        hash: location.hash, pageVisible: !document.getElementById('pageCounty').hidden, listHidden: document.getElementById('pageList').hidden,
        title: a.querySelector('.cty-title').textContent,
        reached: a.querySelector('.cty-ladder').dataset.reached,
        steps: [...a.querySelectorAll('.cty-step')].map(s => s.dataset.step + '=' + s.dataset.state),
        sections: [...a.querySelectorAll('[data-county-section]')].map(s => s.dataset.countySection),
        nextSale: !!a.querySelector('[data-next-sale]'),
        outcomes: [...a.querySelectorAll('.cty-outcomes li')].map(l => l.dataset.outcome),
        gaps: [...a.querySelectorAll('.cty-gaps li')].map(l => l.dataset.gap),
        acqUnits: [...a.querySelectorAll('.cty-unit')].map(u => u.dataset.source + '=' + u.dataset.acqStatus),
        noScore: !/\bscore\b|\d+\s*%\s*(confidence|likely)|recommend/i.test(a.textContent.replace(/does not recommend (one|them)/g, '')),   // the helper box's own disclaimers
        navOn: document.getElementById('navStatesBtn').classList.contains('on')
      };
    });
    results.countyAlachua = await pageFacts(cp);
    // County -> property (2026-10-06): each ledger lists its records, and a record opens its own page.
    results.countyRecords = await cp.evaluate(() => Object.fromEntries([...document.querySelectorAll('#pageCounty .cty-records')].map(u => [u.dataset.ledger, [...u.querySelectorAll('.cty-record')].map(li => li.dataset.pid)])));
    await cp.evaluate(() => document.querySelector('#pageCounty .cty-records[data-ledger="auction"] .cty-record-btn').click());
    await cp.waitForFunction(() => !document.getElementById('detailModal').hidden, null, { timeout: 5000 });
    results.countyRecordOpens = await cp.evaluate(() => location.hash);
    await cp.evaluate(() => document.querySelector('[data-action="closedetail"]').click());
    await cp.waitForTimeout(300);
    // A county with an Available unit and a verified path but no certificates: no Liens section.
    await cp.evaluate(() => window.__tdwOpenCountyPage('Citrus', 'FL'));
    await cp.waitForSelector('#pageCounty .cty[data-county="Citrus"]', { timeout: 5000 });
    results.countyCitrus = await pageFacts(cp);
    // Audit F102 (2026-11-03): a name the state does not have is never a
    // county page - the index opens with a notice naming it.
    await cp.evaluate(() => window.__tdwOpenCountyPage('Nowhere', 'FL'));
    await cp.waitForSelector('#pageCounty .cty-notfound', { timeout: 5000 });
    results.countyUnknown = await cp.evaluate(() => ({ hash: location.hash, page: !!document.querySelector('#pageCounty .cty[data-county="Nowhere"]'),
      index: !!document.querySelector('#pageCounty .cty-index'), notice: /"Nowhere"/.test(document.querySelector('#pageCounty .cty-notfound').textContent) }));
    // Index from the County Intelligence nav entry; a row opens the county page.
    await gotoVia(cp, 'counties');
    await cp.waitForSelector('#pageCounty .cty-index', { timeout: 5000 });
    results.countyIndex = await cp.evaluate(() => ({ hash: location.hash, rows: document.querySelectorAll('.cty-row').length,
      hasCitrus: !!document.querySelector('.cty-row[data-county-row="Citrus"]'), navOn: document.getElementById('navStatesBtn').classList.contains('on') }));
    await cp.fill('#countyIndexSearch', 'citr');
    await cp.waitForTimeout(250);
    results.countyIndexFilter = await cp.evaluate(() => [...document.querySelectorAll('.cty-row')].map(r => r.dataset.countyRow));
    await cp.click('.cty-row[data-county-row="Citrus"] .cty-row-btn');
    await cp.waitForSelector('#pageCounty .cty[data-county="Citrus"]', { timeout: 5000 });
    results.countyIndexToPage = await cp.evaluate(() => location.hash);
    // County -> List (filtered to the county and ledger).
    await cp.click('#pageCounty [data-county-section="available"] [data-action="dossierlist"]');
    await cp.waitForTimeout(400);
    results.countyToList = await cp.evaluate(() => ({ hash: location.hash, listVisible: !document.getElementById('pageList').hidden,
      counties: ((window.__tdwLastRender || {}).rows || []).map(p => p.county).filter((v, i, a) => a.indexOf(v) === i) }));
    // Property -> county page (Source truth link). A fresh page: a hash-only
    // goto is a same-document navigation and would not reopen the property.
    await cp.close();
    cp = await newPage({ viewport: { width: 1280, height: 900 } });
    await cp.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await cp.waitForSelector('#detailModalInner .county-page-link', { timeout: 10000, state: 'attached' });
    await cp.evaluate(() => (document.querySelector('#detailPanel .county-page-link') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.county-page-link')).click());
    await cp.waitForSelector('#pageCounty .cty[data-county="Citrus"]', { timeout: 5000 });
    results.propertyToCounty = await cp.evaluate(() => ({ hash: location.hash, detailClosed: document.getElementById('detailModal').hidden }));
    // The quick dossier modal links to the full page.
    await cp.evaluate(() => { const b = document.querySelector('#pageCounty [data-action="countyindex"]'); if (b) b.click(); });
    await cp.close();
    cp = await newPage({ viewport: { width: 1280, height: 900 } });
    await cp.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await cp.waitForSelector('#detailModalInner [data-action="countyintel"]', { timeout: 10000, state: 'attached' });
    await cp.evaluate(() => (document.querySelector('#detailPanel [data-action="countyintel"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="countyintel"]')).click());
    await cp.waitForSelector('#countyModal:not([hidden]) .dossier-full [data-action="countypage"]', { timeout: 5000 });
    await cp.click('#countyModal .dossier-full [data-action="countypage"]');
    await cp.waitForSelector('#pageCounty .cty[data-county="Citrus"]', { timeout: 5000 });
    results.dossierToCountyPage = await cp.evaluate(() => ({ hash: location.hash, modalClosed: document.getElementById('countyModal').hidden }));
    await cp.close();
    cp = await newPage({ viewport: { width: 1280, height: 900 } });
    await cp.goto(BASE_URL + '#/auctions/p10', { waitUntil: 'networkidle' });
    await cp.waitForSelector('#detailModalInner .county-page-link', { timeout: 10000, state: 'attached' });
    results.auctionCountyLinkText = await cp.locator('#detailModalInner .county-page-link').textContent();
    await cp.evaluate(() => (document.querySelector('#detailPanel .county-page-link') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.county-page-link')).click());
    await cp.waitForSelector('#pageCounty .cty[data-county="Marion"]', { timeout: 5000 });
    results.countyMarionHistory = await cp.evaluate(() => { const sec = document.querySelector('[data-county-section="auctions"]');
      const h = [...sec.querySelectorAll('h4')].find(x => /Past sales/i.test(x.textContent)); return h && h.nextElementSibling ? h.nextElementSibling.textContent.trim() : null; });
    await cp.close();
    // Mobile and desktop widths: no horizontal overflow on the page or the index.
    const ov = [];
    for (const w of [390, 430, 768, 1024, 1440, 1920]) {
      const mp = await newPage({ viewport: { width: w, height: 900 } });
      for (const h of ['#/county/Alachua', '#/counties']) {
        await mp.goto(BASE_URL + h, { waitUntil: 'networkidle' });
        await mp.waitForSelector('#pageCounty .cty, #pageCounty .cty-index', { timeout: 10000 });
        const o = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (o > 1) ov.push(w + h + ':' + o);
      }
      await mp.close();
    }
    results.countyOverflow = ov;
  }
  // ---- My Research: research lists + customer workflow state (2026-10-06) ----
  {
    const rp = await newPage({ viewport: { width: 1280, height: 900 } });
    rp.on('pageerror', e => errors.push('research pageerror: ' + e.message));
    await rp.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await rp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
    const officialBefore = await rp.evaluate(() => { const p = window.__tdwLastRender ? null : null; return document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-official-status]').textContent; });
    await rp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'October Florida Auction'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await rp.waitForFunction(() => (window.__tdwResearch().items || []).length === 1, null, { timeout: 5000 });
    await rp.evaluate(() => { const s = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + 'select.research-state'); s.value = 'DUE_DILIGENCE'; s.dispatchEvent(new Event('change', { bubbles: true })); });
    await rp.waitForTimeout(250);
    await rp.evaluate(() => { const t = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + 'textarea.research-note'); t.value = 'Ask the clerk about recording fees'; (document.querySelector('#detailPanel [data-action="researchnote"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnote"]')).click(); });
    await rp.waitForTimeout(250);
    const refused = await rp.evaluate(async () => { const it = window.__tdwResearch().items[0]; return [await window.__tdwResearchApi.update(it.id, { research_state: 'SOLD' }), await window.__tdwResearchApi.update(it.id, { research_state: 'available' })]; });
    results.researchServer = await rp.evaluate(([before, refused]) => {
      const r = window.__tdwResearch(), db = window.__stubResearchDb();
      const it = db.research_items[0];
      return { mode: r.mode, lists: db.research_lists.map(l => l.name), state: it.research_state, note: it.note, refused,
        officialUnchanged: document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-official-status]').textContent === before,
        noStateOnProperty: !Object.keys((window.__tdwLastRender || { rows: [] }).rows.find(p => p.id === 'p15') || {}).some(k => /research/i.test(k)),
        storageNote: document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-storage').dataset.researchMode };
    }, [officialBefore, refused]);
    // A second list, then the My Research page: tabs, rows, the state filter, separate official / research columns.
    await rp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Watch'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await rp.waitForFunction(() => window.__tdwResearch().items.length === 2, null, { timeout: 5000 });
    await rp.evaluate(() => document.querySelector('[data-action="closedetail"]').click());
    await rp.waitForTimeout(250);
    await gotoVia(rp, 'research');
    await rp.waitForSelector('#pageResearch .research-table', { timeout: 5000 });
    results.researchPage = await rp.evaluate(() => ({ hash: location.hash, navOn: document.getElementById('navResearchBtn').classList.contains('on'),
      tabs: [...document.querySelectorAll('.research-tab')].map(t => t.textContent.trim().replace(/\s+/g, ' ')),
      head: [...document.querySelectorAll('.research-table th')].map(t => t.textContent.trim()).filter(Boolean),
      rows: [...document.querySelectorAll('.research-row')].map(r => r.dataset.pid + ':' + r.dataset.state + ':' + r.querySelector('[data-official-status]').textContent.trim()) }));
    results.researchPipeline = await rp.evaluate(() => [...document.querySelectorAll('#pageResearch .research-step')].map(b => b.dataset.state + '=' + b.querySelector('b').textContent));
    await rp.click('#pageResearch .research-step[data-state="DUE_DILIGENCE"]');
    await rp.waitForTimeout(250);
    results.researchPipelineFilter = await rp.evaluate(() => [...document.querySelectorAll('#pageResearch .research-row')].map(r => r.dataset.state));
    await rp.click('#pageResearch .research-step[data-state="DUE_DILIGENCE"]');
    await rp.waitForTimeout(250);
    await rp.selectOption('#researchStateFilter', 'DUE_DILIGENCE');
    await rp.waitForTimeout(200);
    results.researchFilter = await rp.evaluate(() => [...document.querySelectorAll('.research-row')].map(r => r.dataset.state));
    await rp.selectOption('#researchStateFilter', 'all');
    await rp.waitForTimeout(200);
    await rp.click('.research-row [data-action="researchremove"]');
    await rp.waitForTimeout(250);
    results.researchAfterRemove = await rp.evaluate(() => ({ items: window.__stubResearchDb().research_items.length, rows: document.querySelectorAll('.research-row').length, navCount: document.getElementById('navResearchCount').textContent }));
    // Research row -> county page; Home -> My Research.
    await rp.click('.research-row [data-action="countypage"]');
    await rp.waitForSelector('#pageCounty .cty', { timeout: 5000 });
    results.researchToCounty = await rp.evaluate(() => location.hash);
    await rp.close();
    // Migration 029 not applied: the same workspace in this browser, labelled, and kept across a reload.
    const lp = await newPage({ viewport: { width: 1280, height: 900 } });
    await lp.goto(BASE_URL.replace('index.html', 'index.html?research=none') + '#/lands/p3', { waitUntil: 'networkidle' });
    await lp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
    await lp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Due Diligence'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await lp.waitForFunction(() => window.__tdwResearch().items.length === 1, null, { timeout: 5000 });
    const localFirst = await lp.evaluate(() => ({ mode: window.__tdwResearch().mode, note: document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-storage').dataset.researchMode }));
    await lp.goto(BASE_URL.replace('index.html', 'index.html?research=none') + '#/research', { waitUntil: 'networkidle' });
    await lp.waitForSelector('#pageResearch .research-table', { timeout: 10000 });
    results.researchLocal = Object.assign(localFirst, await lp.evaluate(() => ({ afterReload: document.querySelectorAll('.research-row').length,
      pageNote: document.querySelector('#pageResearch .research-storage').dataset.researchMode })));
    await lp.close();
    const ov = [];
    for (const w of [390, 430, 768, 1024, 1440, 1920]) {
      const mp = await newPage({ viewport: { width: w, height: 900 } });
      await mp.goto(BASE_URL.replace('index.html', 'index.html?research=none') + '#/lands/p15', { waitUntil: 'networkidle' });
      await mp.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }));
      await mp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
      await mp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Mobile list'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
      await mp.waitForTimeout(300);
      // A full load (different query) - the saved list lives in this browser in this mode.
      await mp.goto(BASE_URL.replace('index.html', 'index.html?research=none&v=2') + '#/research', { waitUntil: 'networkidle' });
      await mp.waitForSelector('#pageResearch .research-row', { timeout: 10000, state: 'attached' });
      const o = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (o > 1) ov.push(w + ':' + o);
      await mp.close();
    }
    results.researchOverflow = ov;
    // Verification pass (2026-10-06): the research state sits in the property's
    // status band beside - never instead of - the official status; the
    // section follows the property intelligence; My Research shows a
    // pipeline and, when empty, how to start.
    {
      const vp = await newPage({ viewport: { width: 1280, height: 900 } });
      await vp.goto(BASE_URL.replace('index.html', 'index.html?research=none&v=verify') + '#/lands/p15', { waitUntil: 'networkidle' });
      await vp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
      const cellOf = () => vp.evaluate(() => { const c = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-research-cell]');
        return c ? { state: c.dataset.researchState, own: /not an official status/.test(c.textContent), besideOfficial: !!c.parentElement.querySelector('dd') && c.parentElement.children.length } : null; });
      results.researchCellBefore = await cellOf();
      results.researchSectionOrder = await vp.evaluate(() => { const ids = [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section]')].map(e => e.dataset.section);
        return { afterProperty: ids.indexOf('research') > ids.indexOf('property') && ids.indexOf('property') > -1, afterAcquire: ids.indexOf('research') > ids.indexOf('acquire') }; });
      await vp.evaluate(() => (document.querySelector('#detailPanel [data-research-cell] button') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-research-cell] button')).click());
      results.researchCellJump = await vp.waitForFunction(() => { const r = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="research"]').getBoundingClientRect(); return r.top < innerHeight && r.bottom > 0; }, null, { timeout: 4000 }).then(() => true, () => false);
      await vp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Verify'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
      await vp.waitForTimeout(500);
      results.researchCellAfter = await cellOf();
      await vp.close();
      const ep = await newPage({ viewport: { width: 1280, height: 900 } });
      await ep.goto(BASE_URL.replace('index.html', 'index.html?research=none&v=empty') + '#/research', { waitUntil: 'networkidle' });
      await ep.waitForSelector('#pageResearch .research-start', { timeout: 10000 });
      results.researchEmptyStart = await ep.evaluate(() => ({ steps: document.querySelectorAll('#pageResearch .research-start-steps li').length,
        browse: !!document.querySelector('#pageResearch [data-action="researchbrowse"]'), counties: !!document.querySelector('#pageResearch [data-action="countyindex"]') }));
      await ep.click('#pageResearch [data-action="countyindex"]');
      await ep.waitForSelector('#pageCounty .cty-index', { timeout: 5000 });
      results.researchEmptyToCounties = await ep.evaluate(() => location.hash);
      await ep.close();
      const hp = await newPage({ viewport: { width: 1280, height: 900 } });
      await hp.goto(BASE_URL.replace('index.html', 'index.html?v=guide') + '#/dashboard', { waitUntil: 'networkidle' });
      await hp.close();
    }
  }
  // ---- Phone reach: Account sheet "Go to" (2026-10-06) ----
  // The bottom bar has no My Research / County Intelligence entry; the Account
  // sheet carries them on a phone and hides them where the rail shows.
  {
    const mp = await newPage({ viewport: { width: 390, height: 844 } });
    mp.on('pageerror', e => errors.push('account goto pageerror: ' + e.message));
    await mp.goto(BASE_URL.replace('index.html', 'index.html?v=goto') + '#/dashboard', { waitUntil: 'networkidle' });
    await mp.waitForSelector('#accountBtn', { timeout: 10000 });
    // 2026-12-09: the avatar menu is "you / learn / settings"; Saved is in the
    // bottom bar and the county pages are under Help & contact > Data sources.
    const viaGoto = async (go, sel) => {
      if (go === 'research') { await mp.click('.nav-bottom-item[data-page="saved"]'); await mp.waitForSelector('#pageWatchlist:not([hidden])'); await mp.waitForTimeout(150); await mp.click('#savedTabs [data-saved-tab="research"]'); }
      else { await mp.click('#accountBtn'); await mp.click('#qmHelp'); await mp.waitForSelector('#pageHelp:not([hidden])'); await mp.waitForTimeout(150); await mp.click(`#helpSources [data-goto="${go}"]`); }
      return mp.waitForSelector(sel, { timeout: 5000 }).then(async () => ({ hash: await mp.evaluate(() => location.hash), menuClosed: await mp.evaluate(() => document.getElementById('accountMenu').hidden) }), () => null);
    };
    await mp.click('#accountBtn');
    const labels = await mp.evaluate(() => [...document.querySelectorAll('#accountMenu .qm-item .qm-label')].filter(b => b.offsetParent).map(b => b.textContent.trim()));
    await mp.keyboard.press('Escape'); await mp.evaluate(() => { const m = document.getElementById('accountMenu'); if (!m.hidden) document.getElementById('accountBtn').click(); });
    await mp.waitForTimeout(450);
    const research = await viaGoto('research', '#pageResearch:not([hidden])');
    await mp.waitForTimeout(450);
    const counties = await viaGoto('counties', '#pageCounty .cty-index');
    await mp.close();
    results.accountGotoPhone = { labels, research, counties };
  }
  // ---- Record origins: what each key fact is based on (2026-10-10) ----
  // In-page reads use bare ids: the record opens in #detailPanel on desktop
  // and #detailModalInner on a phone (detailSurfaceSelector maps only the
  // harness's own selector arguments).
  {
    const rv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/record_origin_cases.json', import.meta.url), 'utf8')).cases;
    const ro = pg => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll('#recordOrigins .ro-row')].map(r => [r.dataset.field, r.dataset.origin])));
    const rp = await newPage({ viewport: { width: 1280, height: 900 } });
    rp.on('pageerror', e => errors.push('record origins pageerror: ' + e.message));
    await rp.goto(BASE_URL + '#/auctions/p1', { waitUntil: 'networkidle' });
    await rp.waitForSelector('#detailModalInner #recordOrigins .ro-row', { timeout: 10000, state: 'attached' });
    results.recordOriginVectors = await rp.evaluate(cases => cases.filter(c => {
      const got = window.__tdwRecordOrigins.fromFacts(c.facts);
      return Object.entries(c.expect).some(([k, v]) => got[k] !== v);
    }).map(c => c.name), rv);
    results.recordOriginsAuction = await ro(rp);
    results.recordOriginsTitle = await rp.evaluate(() => document.querySelector('#recordOrigins .ro-title').textContent);
    results.recordOriginsStatusNote = await rp.evaluate(() => document.querySelector('#recordOrigins .ro-row[data-field="status"] .ro-note').textContent);
    await rp.close();
    // Each record on a fresh page (a deep link opens the record at load).
    const ra = await newPage({ viewport: { width: 1280, height: 900 } });
    await ra.goto(BASE_URL + '#/lands/p3', { waitUntil: 'networkidle' });
    await ra.waitForSelector('#detailModalInner #recordOrigins .ro-row', { timeout: 10000, state: 'attached' });
    results.recordOriginsAvailable = await ro(ra);
    await ra.close();
    const rc = await newPage({ viewport: { width: 1280, height: 900 } });
    await rc.goto(BASE_URL + '#/certificates/p4', { waitUntil: 'networkidle' });
    await rc.waitForSelector('#detailModalInner #recordOrigins .ro-row', { timeout: 10000, state: 'attached' });
    results.recordOriginsCertificate = await ro(rc);
    results.certificateOwnership = await rc.evaluate(() => {
      const r = document.querySelector('.dec-row[data-q="ownership"]');
      return r ? r.textContent.replace(/\s+/g, ' ').trim() : null;
    });
    await rc.close();
  }
  // ---- Due diligence: evidence state per checklist item (2026-10-06) ----
  {
    const dv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/due_diligence_cases.json', import.meta.url), 'utf8')).cases;
    const ddState = pg => pg.evaluate(() => Object.fromEntries([...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item')].map(i => [i.dataset.ddKey, i.dataset.ddState])));
    const dp = await newPage({ viewport: { width: 1280, height: 900 } });
    dp.on('pageerror', e => errors.push('diligence pageerror: ' + e.message));
    await dp.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await dp.waitForSelector('#detailModalInner [data-section="diligence"] .dd-item', { timeout: 10000, state: 'attached' });
    results.diligenceVectors = await dp.evaluate(cases => cases.filter(c => {
      const got = Object.fromEntries(window.__tdwDiligence.fromFacts(c.facts).map(i => [i.key, i.state]));
      return Object.entries(c.expect).some(([k, v]) => got[k] !== v);
    }).map(c => c.name), dv);
    results.diligenceAvailable = await ddState(dp);
    // Populated is not verified: every item whose row value exists but has no recorded origin reads NOT_VERIFIED.
    results.diligencePopulatedNotVerified = await dp.evaluate(() => {
      const p = (window.__tdwLastRender || { rows: [] }).rows.find(r => r.id === 'p15') || null;
      const f = window.__tdwDiligence.facts(p);
      const st = Object.fromEntries([...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item')].map(i => [i.dataset.ddKey, i.dataset.ddState]));
      return ['legal', 'acreage', 'land_use', 'values'].filter(k => f[k] === 'unsourced').map(k => k + '=' + st[k]);
    });
    results.diligenceRuleText = await dp.evaluate(() => /A populated value without evidence is “Not verified”/.test(document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-rule').textContent));
    // Verification pass (2026-10-06): the five-state key comes first, and the
    // status band's research cell carries the checklist's evidence count.
    results.diligenceKeyFirst = await dp.evaluate(() => { const dd = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd');
      const key = dd.querySelector('.dd-key'), firstGroup = dd.querySelector('.dd-group');
      return { states: [...key.querySelectorAll('[data-dd-state]')].map(d => d.dataset.ddState), beforeItems: !!(key.compareDocumentPosition(firstGroup) & Node.DOCUMENT_POSITION_FOLLOWING) }; });
    results.diligenceCellCount = await dp.evaluate(() => { const b = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-research-cell] .dossier-dd');
      const items = [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item')];
      return b ? { verified: Number(b.dataset.ddVerified), applicable: Number(b.dataset.ddApplicable), matchesChecklist: Number(b.dataset.ddVerified) === items.filter(i => i.dataset.ddState === 'VERIFIED').length && Number(b.dataset.ddApplicable) === items.length } : null; });
    results.diligenceAmountDateWording = await dp.evaluate(() => { const i = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item[data-dd-key="acq_amount_date"]');
      return i ? i.dataset.ddState + ':' + i.querySelector('.dd-evidence').textContent : null; });
    // 2026-12-28 owner: checklist items can be ticked before the property is saved (ticking saves it).
    results.diligenceSaveHint = await dp.evaluate(() => !!document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd') && !!document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-reviewed'));
    // Save to research, then mark an item reviewed: the mark persists and the evidence state does not move.
    await dp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Due Diligence'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await dp.waitForSelector('#detailModalInner .dd-reviewed[data-key="acq_amount"]', { timeout: 5000, state: 'attached' });
    const before = await dp.evaluate(() => document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item[data-dd-key="acq_amount"]').dataset.ddState);
    await dp.evaluate(() => { const c = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-reviewed[data-key="acq_amount"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
    await dp.waitForTimeout(400);
    results.diligenceMark = await dp.evaluate(before => {
      const it = window.__stubResearchDb().research_items[0];
      return { stored: !!(it.diligence.acq_amount && it.diligence.acq_amount.reviewed), stateBefore: before,
        stateAfter: document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-item[data-dd-key="acq_amount"]').dataset.ddState,
        checked: document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-reviewed[data-key="acq_amount"]').checked };
    }, before);
    // The My Research row summarises the same checklist.
    await dp.evaluate(() => document.querySelector('[data-action="closedetail"]').click());
    await dp.waitForTimeout(250);
    await gotoVia(dp, 'research');
    await dp.waitForSelector('#pageResearch .research-row .dd-summary', { timeout: 5000 });
    results.diligenceResearchSummary = await dp.evaluate(() => { const s = document.querySelector('.research-row .dd-summary'); return { verified: Number(s.dataset.verified), applicable: Number(s.dataset.applicable), sub: s.nextElementSibling.textContent.trim().replace(/\d+/g, 'N') }; });
    await dp.close();
    // Auction (past, no published result), auction (upcoming) and certificate: ledger-scoped items.
    const per = {};
    for (const [hash, id] of [['#/auctions/p13', 'p13'], ['#/auctions/p10', 'p10'], ['#/certificates/p4', 'p4']]) {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      await pg.goto(BASE_URL + hash, { waitUntil: 'networkidle' });
      await pg.waitForSelector('#detailModalInner [data-section="diligence"] .dd-item', { timeout: 10000, state: 'attached' });
      const st = await ddState(pg);
      per[id] = { keys: Object.keys(st).length, groups: await pg.evaluate(() => [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-group')].map(g => g.dataset.ddGroup)),
        pick: Object.fromEntries(['result', 'sale_date', 'bid', 'auction_source', 'cert_number', 'cert_face', 'cert_interest', 'cert_redemption', 'acq_path', 'coords'].filter(k => st[k]).map(k => [k, st[k]])) };
      await pg.close();
    }
    results.diligenceLedgers = per;
    // Browser-only research (029 not applied): marks survive a reload.
    const lp = await newPage({ viewport: { width: 1280, height: 900 } });
    await lp.goto(BASE_URL.replace('index.html', 'index.html?research=none') + '#/lands/p3', { waitUntil: 'networkidle' });
    await lp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
    await lp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Watch'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await lp.waitForSelector('#detailModalInner .dd-reviewed[data-key="parcel"]', { timeout: 5000, state: 'attached' });
    await lp.evaluate(() => { const c = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-reviewed[data-key="parcel"]'); c.checked = true; c.dispatchEvent(new Event('change', { bubbles: true })); });
    await lp.waitForTimeout(300);
    await lp.goto(BASE_URL.replace('index.html', 'index.html?research=none&v=3') + '#/lands/p3', { waitUntil: 'networkidle' });
    await lp.waitForSelector('#detailModalInner .dd-reviewed[data-key="parcel"]', { timeout: 10000, state: 'attached' });
    results.diligenceLocalPersist = await lp.evaluate(() => document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.dd-reviewed[data-key="parcel"]').checked);
    await lp.close();
    const ov = [];
    for (const w of [390, 430, 768, 1024, 1440, 1920]) {
      const mp = await newPage({ viewport: { width: w, height: 900 } });
      await mp.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
      await mp.waitForSelector('#detailModalInner [data-section="diligence"] .dd-item', { timeout: 10000, state: 'attached' });
      const o = await mp.evaluate(() => { const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner')); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); });
      if (o > 1) ov.push(w + ':' + o);
      await mp.close();
    }
    results.diligenceOverflow = ov;
  }
  // ---- Grouped search, cross-links, parcel timeline (2026-10-06) ----
  {
    const sp = await newPage({ viewport: { width: 1280, height: 900 } });
    sp.on('pageerror', e => errors.push('search groups pageerror: ' + e.message));
    // Audit F97: the header search is hidden on Home - start on the List.
    await sp.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await sp.waitForFunction(() => typeof window.__tdwSearchGroups === 'function' && (window.__tdwLastRender || { rows: [] }).rows.length > 0, null, { timeout: 10000 });
    results.searchGroupVectors = await sp.evaluate(() => Object.fromEntries(['citrus', 'Alachua County', 'texas', 'tx', 'Florida', '15 Manatee', 'zz'].map(q => [q, window.__tdwSearchGroups(q)])));
    // A county name routes to the county page (first option, keyboard).
    await openSearch(sp); await sp.fill('#globalSearchInput', 'citrus');
    await sp.waitForSelector('#globalSearchResults .gs-row', { timeout: 5000 });
    results.searchGroupDropdown = await sp.evaluate(() => [...document.querySelectorAll('#globalSearchResults > *')].map(e => e.classList.contains('gs-group') ? 'group:' + e.textContent.trim()
      : e.dataset.gsCounty ? 'county:' + e.dataset.gsCounty : e.dataset.gsPid ? 'property:' + e.dataset.gsPid : e.classList.contains('gs-nq') ? 'understood' : e.classList.contains('gs-all') ? 'all' : e.className));
    results.searchGroupOptionIds = await sp.evaluate(() => [...document.querySelectorAll('#globalSearchResults .gs-row')].map(e => e.id));
    await sp.press('#globalSearchInput', 'ArrowDown');
    await sp.press('#globalSearchInput', 'Enter');
    await sp.waitForSelector('#pageCounty:not([hidden])', { timeout: 5000 });
    // The page shows "Loading county intelligence..." while it fetches its data
    // file; read it once that has finished (it raced on slower CI runs).
    await sp.waitForFunction(() => !document.querySelector('#pageCounty .cty-loading'), null, { timeout: 10000 }).catch(() => {});
    results.searchCountyRoute = await sp.evaluate(() => ({ hash: location.hash, named: /Citrus/.test(document.getElementById('pageCounty').textContent) }));
    // A saved research list routes to My Research, on that list.
    await sp.goto(BASE_URL.replace('index.html', 'index.html?v=sg') + '#/lands/p15', { waitUntil: 'networkidle' });
    await sp.waitForSelector('#detailModalInner .research-panel .research-add', { timeout: 10000, state: 'attached' });
    await sp.evaluate(() => { document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.research-new-name').value = 'Gulf Lots'; (document.querySelector('#detailPanel [data-action="researchnewsave"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-action="researchnewsave"]')).click(); });
    await sp.waitForTimeout(400);
    await sp.evaluate(() => document.querySelector('[data-action="closedetail"]').click());
    await sp.waitForTimeout(300);
    results.searchResearchGroups = await sp.evaluate(() => ({ list: window.__tdwSearchGroups('gulf').research, item: window.__tdwSearchGroups('Manatee').research }));
    await openSearch(sp); await sp.fill('#globalSearchInput', 'gulf');
    await sp.waitForSelector('#globalSearchResults [data-gs-research]', { timeout: 5000 });
    await sp.click('#globalSearchResults [data-gs-research]');
    await sp.waitForSelector('#pageResearch:not([hidden]) .research-tab.on', { timeout: 5000 });
    results.searchResearchRoute = await sp.evaluate(() => ({ hash: location.hash, tab: document.querySelector('#pageResearch .research-tab.on').textContent.trim() }));
    await sp.close();
    // A state name opens that state.
    const ss = await newPage({ viewport: { width: 1280, height: 900 } });
    await ss.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await ss.waitForFunction(() => (window.__tdwLastRender || { rows: [] }).rows.length > 0, null, { timeout: 10000 });
    await openSearch(ss); await ss.fill('#globalSearchInput', 'texas');
    await ss.waitForSelector('#globalSearchResults [data-gs-state="TX"]', { timeout: 5000 });
    await Promise.all([ss.waitForNavigation({ timeout: 10000 }), ss.click('#globalSearchResults [data-gs-state="TX"]')]);
    results.searchStateRoute = await ss.evaluate(() => location.pathname.split('/').pop() + location.hash);
    await ss.close();
    // Parcel timeline: one dated list across ledgers, a result only where published.
    const tp = await newPage({ viewport: { width: 1280, height: 900 } });
    await tp.goto(BASE_URL + '#/certificates/p4', { waitUntil: 'networkidle' });
    await tp.waitForSelector('#detailModalInner [data-section="timeline"] .parcel-timeline li', { timeout: 10000, state: 'attached' });
    results.timelineVectors = await tp.evaluate(() => Object.fromEntries(['p1', 'p2', 'p3', 'p4', 'p13', 'p15'].map(id => [id, (window.__tdwParcelTimeline(id) || []).map(e => `${e.ledger}:${e.kind}${e.self ? ':self' : ''}`)])));
    results.timelineCert = await tp.evaluate(() => ({
      items: [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.parcel-timeline li')].map(li => `${li.dataset.ledger}:${li.dataset.kind}${li.dataset.self ? ':self' : ''}`),
      note: /appears on 2 lists/.test(document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="timeline"]').textContent),
      neverSold: /never a sale, a redemption or a forfeiture/.test(document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="timeline"]').textContent),
      navPill: [...document.querySelectorAll((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-nav button')].some(b => (b.dataset.covers || '').split(' ').includes('timeline')),
      countyLink: !!document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.related-county [data-action="countypage"]')
    }));
    // Certificate -> the same parcel's auction record, from the timeline.
    await tp.click('#detailModalInner .parcel-timeline li[data-ledger="auction"] [data-action="viewdetails"]');
    await tp.waitForFunction(() => /#\/auctions\/p1$/.test(location.hash), null, { timeout: 5000 });
    results.timelineCrossLink = await tp.evaluate(() => location.hash);
    // Property -> county page, from the same-parcel section.
    await tp.waitForSelector('#detailModalInner .related-county [data-action="countypage"]', { timeout: 5000, state: 'attached' });
    await tp.evaluate(() => (document.querySelector('#detailPanel .related-county [data-action="countypage"]') || document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.related-county [data-action="countypage"]')).click());
    await tp.waitForSelector('#pageCounty:not([hidden])', { timeout: 5000 });
    results.timelineCountyRoute = await tp.evaluate(() => location.hash);
    await tp.close();
    const ov = [];
    for (const w of [390, 430, 768, 1024, 1440, 1920]) {
      const mp = await newPage({ viewport: { width: w, height: 900 } });
      await mp.goto(BASE_URL + '#/certificates/p4', { waitUntil: 'networkidle' });
      await mp.waitForSelector('#detailModalInner .parcel-timeline li', { timeout: 10000, state: 'attached' });
      const o = await mp.evaluate(() => { const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner')); return Math.max(document.documentElement.scrollWidth - document.documentElement.clientWidth, m ? m.scrollWidth - m.clientWidth : 0); });
      if (o > 1) ov.push(w + ':timeline:' + o);
      await mp.evaluate(() => document.querySelector('[data-action="closedetail"]').click());
      await mp.waitForTimeout(250);
      const gs = await mp.$('#globalSearchInput');
      if (gs && await gs.isVisible()) {
        await openSearch(mp); await mp.fill('#globalSearchInput', 'citrus');
        await mp.waitForSelector('#globalSearchResults .gs-row', { timeout: 5000 });
        const o2 = await mp.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        if (o2 > 1) ov.push(w + ':search:' + o2);
      }
      await mp.close();
    }
    results.searchTimelineOverflow = ov;
  }
  // ---- Phone in "Desktop site" mode (2026-10-06) ----
  // A phone whose browser ignores the mobile viewport lays the page out ~980px
  // wide and shrinks it (production report: every font unreadable). The notice
  // appears only for that case: a touch-only phone screen with a far wider page.
  {
    const ds = {};
    for (const [name, opt] of [
      ['desktopSite', { viewport: { width: 980, height: 2170 }, screen: { width: 412, height: 915 }, hasTouch: true }],
      ['phone', { viewport: { width: 412, height: 915 }, screen: { width: 412, height: 915 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2.625 }],
      ['laptop', { viewport: { width: 1280, height: 800 }, screen: { width: 1280, height: 800 } }]
    ]) {
      const pg = await newPage(opt);
      pg.on('pageerror', e => errors.push('desktop-site pageerror: ' + e.message));
      await pg.goto(BASE_URL.replace('index.html', 'index.html?ds=' + name) + '#/lands', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(300);
      ds[name] = await pg.evaluate(() => { const n = document.getElementById('desktopSiteNotice');
        return n ? { shown: true, readable: parseFloat(getComputedStyle(n).fontSize) >= 30, first: document.body.firstElementChild === n } : { shown: false }; });
      if (name === 'desktopSite') {
        await pg.click('#desktopSiteNoticeClose');
        await pg.reload({ waitUntil: 'networkidle' });
        ds.dismissedStaysHidden = await pg.evaluate(() => !document.getElementById('desktopSiteNotice'));
      }
      await pg.close();
    }
    results.desktopSiteNotice = ds;
  }
  // ---- Imagery without coordinates (2026-10-06) ----
  // A record with neither a stored image nor coordinates shows its county in
  // context (the app's own basemap, no point) instead of a grey box.
  {
    const ip = await newPage({ viewport: { width: 412, height: 915 } });
    ip.on('pageerror', e => errors.push('county-only imagery pageerror: ' + e.message));
    await ip.goto(BASE_URL.replace('index.html', 'index.html?v=countyonly') + '#/lands/p3', { waitUntil: 'networkidle' });
    await ip.waitForFunction(() => !!document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-hero-photo'), null, { timeout: 10000 });
    await ip.waitForFunction(() => !!document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-hero-photo svg'), null, { timeout: 8000 }).catch(() => {});
    results.countyOnlyImagery = await ip.evaluate(() => { const h = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '.detail-hero-photo');
      return { countyOnly: h.classList.contains('loc-panel') && !!h.querySelector('.loc-thumb.minimap-county'), drawn: !!h.querySelector('svg .mm-county'), noPoint: !h.querySelector('.mm-dot, .mm-halo'), caption: [...h.querySelectorAll('.loc-main, .loc-county, .loc-link')].map(x => x.textContent.trim()) }; });
    await ip.close();
  }
  // ---- Current acquisition amounts: semantic type + currency (2026-10-06) ----
  {
    const av = JSON.parse(fs.readFileSync(new URL('./python/fixtures/amount_semantics_cases.json', import.meta.url), 'utf8'));
    const am = {};
    for (const [st, id] of [['pa', 'ppa1'], ['ok', 'pok1'], ['mo', 'pmo1'], ['mn', 'pmn1']]) {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      pg.on('pageerror', e => errors.push('amount pageerror: ' + e.message));
      await pg.goto(BASE_URL.replace(/index\.html$/, st + '.html') + '?profile=admin#/lands/' + id, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      if (st === 'pa') results.amountVectors = await pg.evaluate(v => v.rows.filter(c => {
        const S = window.__tdwAmountSemantics;
        return S.amountSemanticType(c.row) !== c.semantic || S.amountTemporal(c.row, v.today).status !== c.temporal;
      }).map(c => c.name), av);
      am[st] = await pg.evaluate(() => {
        const m = document.querySelector('#detailModal:not([hidden]) [data-section="money"] .fp-meta');
        if (!m) return null;
        const dd = [...m.querySelectorAll('dt')].map(d => d.textContent + ': ' + d.nextElementSibling.textContent.split(' - ')[0]);
        // "Amount status" depends on today's date vs the fixture's last read, so it is
        // checked against the shared rule's own label rather than pinned as text.
        const st = dd.find(r => r.startsWith('Amount status: '));
        const label = window.__tdwAmountSemantics.AMOUNT_TEMPORAL_LABELS[m.dataset.amountTemporal];
        return { semantic: m.dataset.amountSemantic, rows: dd.filter(r => r !== st), statusMatchesRule: !!st && !!label && st === 'Amount status: ' + label };
      });
      await pg.close();
    }
    results.amountMeta = am;
  }
  // ---- Authoritative coordinates: provenance in GIS & Location (2026-10-06) ----
  {
    const cv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/coordinate_cases.json', import.meta.url), 'utf8'));
    const co = {};
    for (const [st, id] of [['mn', 'pmn1'], ['la', 'pla1'], ['mo', 'pmo1']]) {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      pg.on('pageerror', e => errors.push('coord pageerror: ' + e.message));
      await pg.goto(BASE_URL.replace(/index\.html$/, st + '.html') + '?profile=admin#/lands/' + id, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      if (st === 'mn') results.coordVectors = await pg.evaluate(v => v.provenance.filter(c => {
        const r = window.__tdwCoordinates.coordinateProvenance(c.row);
        return r.method !== c.method || r.geometry !== c.geometry || r.authoritative !== c.authoritative;
      }).map(c => c.name), cv);
      co[st] = await pg.evaluate(() => {
        const m = document.querySelector('#detailModal:not([hidden]) [data-section="map"]');
        if (!m) return null;
        const row = k => { const l = [...m.querySelectorAll('.kv-label')].find(x => x.textContent === k); return l ? l.nextElementSibling.textContent.trim() : null; };
        const r = m.querySelector('[data-coord-method]');
        return { method: r ? r.dataset.coordMethod : null, source: row('Coordinate source'), type: row('Location type') };
      });
      await pg.close();
    }
    results.coordGisRows = co;
  }
  // ---- Tennessee visibility: land-bank inventory labelled as such (2026-10-09) ----
  {
    const TN_URL = BASE_URL.replace(/index\.html$/, 'tn.html');
    const tn = {};
    for (const [who, q] of [['admin', '?profile=admin'], ['customer', '']]) {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('tn pageerror: ' + e.message));
      await pg.goto(TN_URL + q + '#/lands', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(600);
      const r = await pg.evaluate(() => {
        const t = s => { const e = document.querySelector(s); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
        return {
          stateOption: [...document.querySelectorAll('#stateSelect option')].some(o => o.value === 'TN'),
          stateSelected: (document.querySelector('#stateSelect') || {}).value || null,
          tabs: [...document.querySelectorAll('#ledgerTabs .ledger-tab')].map(b => b.textContent.replace(/\s+/g, ' ').replace(/[\d…]+\s*$/, '').trim()),
          countLaft: t('#navCountLaft'),
          cardRendered: !!document.querySelector('.prop-card[data-pid="ptn1"]') || [...document.querySelectorAll('[data-pid="ptn1"]')].length > 0,
          withheld: t('#ledgerWithheld'),
          emptyHead: !!document.querySelector('[data-ledger-empty]'),
          redeemable: document.body.innerHTML.includes('Redeemable Deeds'),
        };
      });
      await pg.locator('[data-page="map"]').first().click().catch(() => {});
      await pg.waitForTimeout(500);
      r.mapCount = await pg.evaluate(() => { const e = document.querySelector('#exploreMapCount'); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; });
      if (who === 'admin') {
        // A fresh page: a hash-only goto on the same page is a same-document navigation.
        const dp = await newPage({ viewport: { width: 900, height: 900 } });
        dp.on('pageerror', e => errors.push('tn detail pageerror: ' + e.message));
        await dp.goto(TN_URL + q + '#/lands/ptn1', { waitUntil: 'networkidle' });
        await dp.waitForTimeout(600);
        r.detail = await dp.evaluate(() => {
          const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
          if (!m) return null;
          const txt = m.textContent.replace(/\s+/g, ' ');
          return {
            program: txt.includes('Land bank inventory'),
            sourceStatus: txt.includes('FOR SALE'),
            noTaxDeedWords: !/tax deed|tax lien|Lands Available|Redeemable/i.test(txt.replace(/Liens & Certificates/g, '')),
            // 2026-10-10: the Land Bank's list page is a list, never a purchase link.
            noPurchaseLink: txt.includes('No online purchase link on file'),
            listNotPurchase: ![...m.querySelectorAll('a[data-acq-link="purchase"], a.acq-cta:not([data-acq-link="source"])')].some(a => /epropertyplus\.com/.test(a.getAttribute('href') || '')),
            noAuctionDate: !/Sale date|Auction date|Sale (Mon|Tue|Wed|Thu|Fri|Sat|Sun)/.test(txt),
          };
        });
        await dp.close();
      }
      tn[who] = r;
      await pg.close();
    }
    results.tnVisibility = tn;
  }
  // ---- State rules page (#/rules, 2026-10-10) ----
  // Every rule shows its kind and status; nothing unverified reads as
  // verified; a county rule appears only for its own county; untracked
  // ledgers say so rather than looking empty.
  {
    const rulesOf = async (url) => {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('rules pageerror: ' + e.message));
      await pg.goto(url, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      const r = await pg.evaluate(() => {
        const root = document.getElementById('rulesPage');
        if (!root) return null;
        const items = [...root.querySelectorAll('.rule-item')];
        return {
          title: (root.querySelector('h1') || {}).textContent || '',
          ledgers: Object.fromEntries([...root.querySelectorAll('.rules-ledger')].map(li => [li.dataset.ledger, li.dataset.status])),
          items: items.length,
          verifiedWithoutStatus: items.filter(i => i.dataset.status !== 'VERIFIED' && /Verified \w/.test(i.querySelector('.rule-meta') ? i.querySelector('.rule-meta').textContent : '')).length,
          // A superseded version (history) has no status of its own: it names the old one.
          unverifiedLabelled: items.filter(i => !i.dataset.historyTopic && i.dataset.status !== 'VERIFIED').every(i => /Not verified/.test(i.textContent)),
          countyScoped: items.filter(i => i.dataset.scope === 'county').map(i => (i.querySelector('.rule-scope') || {}).textContent),
          noScores: !/score|confidence|rating/i.test(root.textContent),
          hash: location.hash,
          visible: !document.getElementById('pageRules').hidden,
        };
      });
      await pg.close();
      return r;
    };
    const TNR = BASE_URL.replace(/index\.html$/, 'tn.html'), SCR = BASE_URL.replace(/index\.html$/, 'sc.html');
    const tn = await rulesOf(TNR + '#/rules');
    results.rulesTn = tn && { title: tn.title.trim(), ledgers: tn.ledgers, verifiedWithoutStatus: tn.verifiedWithoutStatus,
      unverifiedLabelled: tn.unverifiedLabelled, noScores: tn.noScores, hash: tn.hash, visible: tn.visible, hasItems: tn.items > 0 };
    const gt = await rulesOf(SCR + '#/rules?county=Georgetown');
    const hy = await rulesOf(SCR + '#/rules?county=Horry');
    results.rulesCounty = { georgetown: gt && [...new Set(gt.countyScoped)].sort(), horry: hy && [...new Set(hy.countyScoped)].sort(),
      gtTitle: gt && gt.title.trim() };
    const fl = await rulesOf(BASE_URL + '#/rules');
    results.rulesFl = fl && { ledgers: fl.ledgers, unverifiedLabelled: fl.unverifiedLabelled, verifiedWithoutStatus: fl.verifiedWithoutStatus };
    // Reached from a property page's Source truth and from the state picker.
    const d = await newPage({ viewport: { width: 1280, height: 900 } });
    await d.goto(TNR + '?profile=admin#/lands/ptn1', { waitUntil: 'networkidle' });
    await waitDetailOpen(d);
    await d.waitForTimeout(300);
    results.rulesFromProperty = await d.evaluate((sel) => {
      const s = document.querySelector(sel);
      const b = s && s.querySelector('[data-action="staterules"]');
      return b ? { county: b.dataset.county, text: b.textContent.trim() } : null;
    }, OPEN_DETAIL_SEL);
    await d.locator('#detailModalInner [data-action="staterules"]').first().click().catch(() => {});
    await d.waitForTimeout(500);
    results.rulesFromPropertyLanded = await d.evaluate(() => ({ hash: location.hash, shown: !!document.querySelector('#rulesPage[data-county="Shelby"]'),
      modalClosed: document.getElementById('detailModal').hidden }));
    await d.close();
  }
  // ---- Ledger eligibility and zero-count semantics (2026-10-10) ----
  // Eligibility (public/state-rules.json), tracking, the current count, the
  // last known count and read health are separate facts on every ledger
  // head, and a zero names which zero it is. A failed load never prints a
  // bare zero. Stub knobs: ?emptyledger=<type>, ?unitstatus=<source>:<STATUS>.
  {
    const stripOf = async (url, kind, settle) => {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('zero pageerror: ' + e.message));
      await pg.addInitScript(() => { window.__tdwRetryScale = 0.01; });
      await pg.goto(url, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(settle || 600);
      const r = await pg.evaluate(k => {
        const el = document.querySelector(`.ledger-status[data-ledger-status="${k}"]`);
        if (!el) return null;
        const why = el.querySelector('.ls-why');
        return { eligibility: el.dataset.eligibility, zeroCase: el.dataset.zeroCase, tracked: el.dataset.tracked, health: el.dataset.health,
          elig: el.querySelector('[data-ls-eligibility]').textContent,
          // 2026-10-27: one fact one place - the count item is dropped when it equals the List title count ('title').
          count: el.querySelector('[data-ls-count]') ? el.querySelector('[data-ls-count]').textContent : 'title',
          read: el.querySelector('[data-ls-read]').textContent.replace(/\d+[hdm] ago/g, 'N ago'),
          whyLabel: why ? why.querySelector('b').textContent : null, whyText: why ? why.textContent : '',
          links: [...el.querySelectorAll('.ls-links a, .ls-links button')].map(a => a.textContent.trim()) };
      }, kind);
      await pg.close();
      return r;
    };
    const TNZ = BASE_URL.replace(/index\.html$/, 'tn.html'), TXZ = BASE_URL.replace(/index\.html$/, 'tx.html');
    const MIZ = BASE_URL.replace(/index\.html$/, 'mi.html'), WYZ = BASE_URL.replace(/index\.html$/, 'wy.html');
    // B. Offered (statute read), no current inventory after a complete read.
    const b = await stripOf(BASE_URL + '?emptyledger=lien&certunit=1#/certificates', 'certificate');
    results.zeroOfferedNoInventory = b && { eligibility: b.eligibility, zeroCase: b.zeroCase, tracked: b.tracked, count: b.count, whyLabel: b.whyLabel, read: b.read,
      saysExists: /This kind of sale exists in this state/.test(b.whyText), links: b.links };
    // Rows present: no zero case, the same facts stay on the strip.
    const n = await stripOf(BASE_URL + '#/certificates', 'certificate');
    results.zeroNoneWhenRows = n && { zeroCase: n.zeroCase, eligibility: n.eligibility, whyLabel: n.whyLabel, countEndsWith: n.count.replace(/^\d+ /, '') };
    // F. The load failed: never a bare zero, the last known count labelled as such.
    const f = await stripOf(BASE_URL + '?failpage=lien:0&certunit=1#/certificates', 'certificate', 2500);
    results.zeroLoadFailure = f && { zeroCase: f.zeroCase, eligibility: f.eligibility, count: f.count, whyLabel: f.whyLabel,
      lastKnown: /Last known count: 9 instruments/.test(f.whyText), bareZero: /^0 instruments$/.test(f.count) };
    // F. A partial source read with no rows: last known count, nothing closed.
    const fp = await stripOf(TXZ + '?emptyledger=buy#/lands', 'laft');
    results.zeroPartialRead = fp && { zeroCase: fp.zeroCase, eligibility: fp.eligibility, health: fp.health, lastKnown: /Last known count: 120 properties/.test(fp.whyText), count: fp.count };
    // D. Tracked, read completely, rules not verified: the zero is not authoritative.
    const d = await stripOf(TXZ + '?emptyledger=buy&unitstatus=tx_lgbs:COMPLETE:0#/lands', 'laft');
    results.zeroNotVerified = d && { zeroCase: d.zeroCase, eligibility: d.eligibility, health: d.health, whyLabel: d.whyLabel,
      notAuthoritative: /not a statement that the state does not offer it/.test(d.whyText), read: d.read };
    // E. No source implemented (not tracked) - eligibility stays its own fact.
    const e1 = await stripOf(TNZ + '#/auctions', 'auction');
    results.zeroNotImplemented = e1 && { zeroCase: e1.zeroCase, eligibility: e1.eligibility, tracked: e1.tracked, whyLabel: e1.whyLabel, notProof: /not proof that no properties exist/.test(e1.whyText) };
    const wy = await stripOf(WYZ + '#/certificates', 'certificate');
    results.zeroEligibleButUntracked = wy && { zeroCase: wy.zeroCase, eligibility: wy.eligibility, tracked: wy.tracked, coverage: /Albany/.test(wy.whyText) };
    // E. Source awaiting review: customers see the zero explained, admins see the rows.
    const e2 = await stripOf(TNZ + '#/lands', 'laft');
    const e2a = await stripOf(TNZ + '?profile=admin#/lands', 'laft');
    results.zeroPendingReview = e2 && e2a && { customer: { zeroCase: e2.zeroCase, eligibility: e2.eligibility, count: e2.count, whyLabel: e2.whyLabel }, admin: { zeroCase: e2a.zeroCase, count: e2a.count } };
    // C. County-dependent product with no rows names the covered counties.
    const c = await stripOf(MIZ + '?emptyledger=auctions#/auctions', 'auction');
    results.zeroCountyDependent = c && { zeroCase: c.zeroCase, eligibility: c.eligibility, whyLabel: c.whyLabel, counties: (c.whyText.match(/verified procedure: ([^.]+)\./) || [])[1] || null };
    // A. Nothing is NOT_OFFERED: no evidence of that was read, so no page may say it.
    const pgA = await newPage({ viewport: { width: 1280, height: 900 } });
    await pgA.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    results.zeroNotOfferedUnclaimed = await pgA.evaluate(() => ({ notOffered: !!document.querySelector('.ledger-status[data-eligibility="NOT_OFFERED"]'),
      offered: document.querySelector('.ledger-status[data-ledger-status="auction"]').dataset.eligibility }));
    // The strip's rules link opens the State rules page at that ledger's block.
    // The status strip sits in a closed fold once a ledger has rows (2026-10-13).
    await pgA.evaluate(() => document.querySelectorAll('.ledger-status-fold').forEach(d => { d.open = true; }));
    await pgA.locator('.ledger-status[data-ledger-status="auction"] [data-action="staterules"]').click();
    await pgA.waitForTimeout(500);
    results.zeroStripToRules = await pgA.evaluate(() => ({ hash: location.hash, block: !!document.querySelector('#rulesLedgerAUCTIONS'),
      blocks: [...document.querySelectorAll('.rules-ledger')].map(l => [l.dataset.ledger, l.dataset.eligibility, l.dataset.status]),
      strips: document.querySelectorAll('#rulesPage .ledger-status').length, noScores: !/\b(score|confidence)\b/i.test(document.getElementById('rulesPage').textContent) }));
    await pgA.close();
    // ==================== Certificate read health on the card (2026-11-04) ====================
    // p4 (Alachua certificate): no stamp while its county source has no read on
    // record; "Source unavailable" when the last attempt was refused (403);
    // "Not recently read" when the last complete read is 9 days old.
    const certStamp = async (q) => {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      await pg.goto(BASE_URL + q + '#/certificates', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(700);
      const out = await pg.evaluate(() => { const e = document.querySelector('#main .prop-card[data-pid="p4"] .pc-stamp');
        return e ? { key: e.dataset.stamp, label: e.textContent, keptNotClosed: /nothing was closed|check the source before acting/.test(e.title) } : null; });
      await pg.close();
      return out;
    };
    results.certStampNoRecord = await certStamp('');
    results.certStampBlocked = await certStamp('?certunit=blocked');
    results.certStampStale = await certStamp('?certunit=stale');
    // ==================== Mandatory acquisition-path gate (2026-10-10, migration 031, ?pubgate=1) ====================
    // The stub plays the SERVER: a customer's property RPCs return only
    // CUSTOMER_PUBLISHED rows, an admin's return every row, and the two RPCs
    // (count_publication_states / get_withheld_states) answer as the real
    // functions do. Withheld fixture rows: p2 (auction, homepage link), p3
    // (Available, no acquisition page found), p4 (lien, stale observation),
    // p13 (auction, sale date passed), p14 (restricted source).
    const gateSurfaces = async (q) => {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      const out = {};
      for (const [kind, hash] of [['auction', '#/auctions'], ['laft', '#/lands'], ['certificate', '#/certificates']]) {
        await pg.goto(BASE_URL + q + hash, { waitUntil: 'networkidle' });
        await pg.waitForTimeout(900);
        out[kind] = await pg.evaluate((k) => {
          const el = document.querySelector(`.ledger-status[data-ledger-status="${k}"]`);
          const w = el && el.querySelector('[data-ls-withheld]');
          const para = document.getElementById('ledgerPublicationWithheld');
          return { cards: [...document.querySelectorAll('.prop-card')].map(c => c.dataset.pid).sort(), zero: el ? el.dataset.zeroCase : null,
            count: el ? (el.querySelector('[data-ls-count]') ? el.querySelector('[data-ls-count]').textContent : 'title') : null, withheld: w ? w.textContent : null, withheldN: w ? w.dataset.lsWithheld : null,
            // admin chips: the lean deed / Available card (PR #137) carries none - they live on the property page; the certificate card still does
            chips: [...document.querySelectorAll('.pub-state-chip')].map(c => c.dataset.pubState).sort(),
            para: para ? para.textContent.replace(/^(\d+ records? withheld pending verification \([^)]*\))\. .*$/, '$1 · ' + (/Shown to you as an admin/.test(para.textContent) ? 'admin' : /Counted, not shown/.test(para.textContent) ? 'customer' : '?')) : null };
        }, kind);
      }
      // global search, Map and the Home tile all derive from the same gated rows
      await pg.goto(BASE_URL + q + '#/lands', { waitUntil: 'networkidle' });
      await pg.waitForTimeout(600);
      await openSearch(pg); await pg.fill('#globalSearchInput', 'Oak');
      await pg.waitForTimeout(600);
      out.searchHits = await pg.evaluate(() => document.querySelectorAll('#globalSearchResults .gs-row').length);
      await pg.evaluate(() => { location.hash = '#/map?ledger=laft'; });
      await pg.waitForTimeout(1500);
      out.map = await pg.evaluate(() => ({ head: (document.querySelector('.map-side-head') || {}).textContent.replace(/\s+/g, ' ').trim(), pins: document.querySelectorAll('.explore-map .pin, .explore-map .cluster-bubble').length }));
      await pg.evaluate(() => { location.hash = '#/dashboard'; });
      await pg.waitForTimeout(800);
      // the per-ledger totals live on the Home ledger card since PR #137 (the operating-view tiles are gone)
      out.tile = await pg.evaluate(() => ({ val: document.querySelector('#homeLedgers [data-home-ledger="laft"] .home-ledger-count').textContent.trim(), sub: document.querySelector('#homeLedgers [data-home-ledger="laft"] .home-ledger-unit').textContent.replace(/\s+/g, ' ').trim() }));
      // the Available export carries the gated rows only
      await pg.evaluate(() => { location.hash = '#/lands'; });
      await pg.waitForTimeout(600);
      const dl = pg.waitForEvent('download');
      await clickInFilters(pg, '#exportCsvBtn');
      const csvPath = await (await dl).path();
      out.csvRows = fs.readFileSync(csvPath, 'utf8').trim().split('\n').length - 1;
      await pg.close();
      return out;
    };
    results.gateCustomer = await gateSurfaces('?pubgate=1');
    results.gateAdmin = await gateSurfaces('?pubgate=1&profile=admin');
    // Off (031 not applied): no withheld item, no chips, today's behaviour.
    const gateOff = await gateSurfaces('');
    results.gateOff = { withheld: [gateOff.auction.withheld, gateOff.laft.withheld, gateOff.certificate.withheld], chips: gateOff.laft.chips, cards: gateOff.laft.cards, para: gateOff.laft.para };
    // Property page: an admin sees the decision, its reasons, the path evidence and the remediation; a customer's published row says every gate passed; a customer deep link to a withheld row opens nothing.
    const gatePage = async (q, pid) => {
      const pg = await newPage({ viewport: { width: 1280, height: 900 } });
      await pg.goto(BASE_URL + q + '#/lands/' + pid, { waitUntil: 'networkidle' });
      await waitDetailOpen(pg, 3000);
      await pg.waitForTimeout(600);
      const r = await pg.evaluate((sel) => {
        const row = document.querySelector('.pub-gate-row');
        const b = document.getElementById('publicationGateBanner');
        // open = the property page is showing in whichever surface this width uses (side panel at 1280px since PR #137)
        return { open: !!document.querySelector(sel), hash: location.hash, gate: row ? row.dataset.pubState : null,
          reached: row ? (row.textContent.match(/reached: ([^·]+)/) || [])[1]?.trim() || null : null,
          reasons: [...document.querySelectorAll('.pub-reason')].map(x => x.dataset.reason), path: (document.querySelector('.pub-gate-path') || {}).textContent || null,
          remediation: (document.querySelector('.pub-gate-remediation') || {}).textContent || null, banner: b ? b.dataset.pubState : null,
          visibleNo: /Customer-visible: No/.test((document.querySelector('.source-review-row') || {}).textContent || ''),
          allPassed: /source approved, state rules verified, record valid, acquisition path documented, observation current/.test((document.querySelector('.pub-gate-row') || {}).textContent || '') };
      }, OPEN_DETAIL_SEL);
      await pg.close();
      return r;
    };
    results.gatePageAdminWithheld = await gatePage('?pubgate=1&profile=admin', 'p3');
    results.gatePageCustomerPublished = await gatePage('?pubgate=1', 'p15');
    results.gatePageCustomerWithheldDeepLink = await gatePage('?pubgate=1', 'p3');
    results.gatePageOff = await gatePage('', 'p15');
    // County coverage and rule history on the rules page.
    const pgC = await newPage({ viewport: { width: 1280, height: 900 } });
    await pgC.goto(BASE_URL.replace(/index\.html$/, 'sc.html') + '#/rules?county=Georgetown', { waitUntil: 'networkidle' });
    await pgC.waitForTimeout(500);
    results.rulesCoverage = await pgC.evaluate(() => Object.fromEntries([...document.querySelectorAll('.rules-ledger')].map(l => [l.dataset.ledger, {
      cov: [...l.querySelectorAll('.rules-cov li')].map(x => x.textContent.trim()), here: (l.querySelector('.rules-county-line') || {}).textContent || null,
      covered: (l.querySelector('.rules-county-line') || { dataset: {} }).dataset.countyCovered }])));
    await pgC.goto(TXZ + '#/rules', { waitUntil: 'networkidle' });
    await pgC.waitForTimeout(500);
    results.rulesHistory = await pgC.evaluate(() => ({ entries: [...document.querySelectorAll('.rules-history .rule-item')].map(x => [x.dataset.historyTopic, x.dataset.historyVersion]),
      versions: [...document.querySelectorAll('#rulesPage .rule-item .rule-meta')].filter(m => /Version 2/.test(m.textContent)).length,
      notFixedPrice: /not automatically for sale/.test(document.getElementById('rulesPage').textContent) }));
    await pgC.close();
  }
  // ---- Acquisition-evidence status per unit (2026-10-06) ----
  {
    const ev = {};
    for (const [st, id] of [['mo', 'pmo1'], ['pa', 'ppa1'], ['mn', 'pmn1'], ['ok', 'pok1']]) {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      pg.on('pageerror', e => errors.push('acqev pageerror: ' + e.message));
      await pg.goto(BASE_URL.replace(/index\.html$/, st + '.html') + '?profile=admin#/lands/' + id, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(500);
      ev[st] = await pg.evaluate(() => {
        const m = document.querySelector('#detailModal:not([hidden]) [data-section="acquire"]');
        if (!m) return null;
        const st = m.querySelector('.acq-ev-status');
        const cands = [...m.querySelectorAll('[data-acq-link="candidate"]')];
        const row = k => { const d = [...m.querySelectorAll('[data-acq-q="3"] dt')].find(x => x.textContent === k); return d ? d.nextElementSibling.textContent.trim() : null; };
        return { status: st ? st.dataset.acqEvidence : null, authority: row('Acquisition authority'),
          candidates: cands.length, allMarked: cands.every(a => a.parentElement.textContent.includes('not yet verified')),
          httpsOnly: cands.every(a => a.href.startsWith('https://')), method: row('Method') };
      });
      await pg.close();
    }
    results.acqEvidenceStatus = ev;
  }
  // ---- Acquisition method filter + Map uses the List's filters (2026-10-05) ----
  {
    const pg = await newPage({ viewport: { width: 1280, height: 900 } });
    pg.on('pageerror', e => errors.push('acqmode pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    const setMode = v => pg.evaluate(v => { const e = document.getElementById('acqModeFilter'); e.value = v; e.dispatchEvent(new Event('change')); }, v);
    const ids = () => pg.evaluate(() => [...document.querySelectorAll('#main .prop-card')].map(c => c.dataset.pid).sort());
    const modes = {};
    for (const v of ['phone', 'multi_step', 'online', 'unverified']) { await setMode(v); await pg.waitForTimeout(150); modes[v] = await ids(); }
    results.acqModeFilter = modes;
    await setMode('phone'); await pg.waitForTimeout(150);
    results.acqModeChip = await pg.evaluate(() => { const c = document.querySelector('[data-chip="ctl:acqModeFilter"]'); return c ? c.firstChild.textContent.trim() : null; });
    const mapRows = () => pg.evaluate(() => ((window.__tdwMapLastRender || {}).rows || []).map(p => p.id).sort());
    await pg.evaluate(() => { location.hash = '#/map'; });
    await pg.waitForTimeout(500);
    const shared = await mapRows();
    const toggle = await pg.evaluate(() => { const e = document.getElementById('mapListFilters'); return e ? { on: e.classList.contains('on'), pressed: e.getAttribute('aria-pressed'), text: (e.querySelector('.mlf-label').textContent + e.querySelector('.mlf-count').textContent).trim() } : null; });
    await pg.click('#mapListFilters');
    await pg.waitForTimeout(300);
    const off = await mapRows();
    results.mapSharedFilters = { shared, toggle, offCount: off.length, offHash: await pg.evaluate(() => location.hash) };
    await setMode('any');
    await pg.close();
    const cold = await newPage({ viewport: { width: 900, height: 900 } });
    await cold.goto(BASE_URL + '#/map?lf=0', { waitUntil: 'networkidle' });
    await cold.waitForTimeout(400);
    results.mapListFiltersColdOff = await cold.evaluate(() => { const e = document.getElementById('mapListFilters'); return e ? e.getAttribute('aria-pressed') : null; });
    await cold.close();
    const ov = [];
    for (const w of [390, 430, 768, 1024, 1280, 1440, 1920]) {
      const v = await newPage({ viewport: { width: w, height: 844 } });
      await v.goto(BASE_URL + '#/map', { waitUntil: 'networkidle' });
      await v.waitForTimeout(300);
      const r = await v.evaluate(() => { const a = document.getElementById('mapListFilters'), w = document.getElementById('mapWatchlistOnly');
        return { ov: document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth, btn: !!a, row: !!a && Math.abs(a.getBoundingClientRect().top - w.getBoundingClientRect().top) < 2 }; });
      if (r.ov > 0 || !r.btn || (w <= 640 && !r.row)) ov.push(`${w}:${r.ov}:${r.btn}:${r.row}`);
      await v.close();
    }
    results.mapListFiltersViewports = ov;
  }
  // ---- Live NAIP imagery: deterministic match, rights, lazy, fallback (2026-10-05) ----
  {
    const iv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/imagery_cases.json', import.meta.url), 'utf8'));
    // The fixture config switches live imagery off; these pages switch it on
    // and answer USGS with a 1x1 image (or a failure), never the real host.
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const naipPage = async (url, vp, fail) => {
      const pg = await newPage({ viewport: vp || { width: 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('naip pageerror: ' + e.message));
      const requested = [];
      await pg.route('**/config.js', async route => {
        const r = await route.fetch(); const body = (await r.text()).replace('naipLiveImagery: false', 'naipLiveImagery: true');
        await route.fulfill({ response: r, body });
      });
      await pg.route('https://imagery.nationalmap.gov/**', route => { requested.push(route.request().url()); return fail ? route.abort() : route.fulfill({ status: 200, contentType: 'image/png', body: PNG }); });
      await pg.goto(url, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(300);
      // The cards sit inside county groups that start collapsed. Open them the
      // way a reader does (the summary click records the county as expanded,
      // so a later render keeps it open). Under content-visibility a collapsed
      // group's children keep a stale layout box, which is the only reason
      // these checks ever hydrated anything before 2026-10-10 - and why a
      // taller ledger head (PR #134) pushed the second card past the
      // observer's margin on CI.
      for (const sm of await pg.$$('details.county-group:not([open]) > summary')) { await sm.click().catch(() => {}); }
      await pg.waitForTimeout(300);
      // Lazy images load only in view: bring each one into view.
      // Hydration is observer-driven (rootMargin 300px) and, with `fail`,
      // each image then steps down a rung. The list can re-render after
      // networkidle (a background ledger page arriving), which detaches any
      // element handle taken before it, and the ledger status strip (PR #134)
      // pushes the second card past the observer's margin, so: re-query and
      // scroll every live host into view on each pass, until every image
      // has its src (or, with `fail`, no live host is left) - never a fixed
      // pause and never a stale handle (the fixed 500ms and a single
      // pre-render scroll both failed on CI, 2026-10-10).
      const naipDeadline = Date.now() + 10000;
      while (Date.now() < naipDeadline) {
        await pg.evaluate(() => document.querySelectorAll('.naip-live').forEach(h => h.scrollIntoView({ block: 'center' })));
        await pg.waitForTimeout(250);
        if (await pg.evaluate(() => [...document.querySelectorAll('.naip-live img')].every(i => i.src))) break;
      }
      await pg.waitForTimeout(300);
      return { pg, requested };
    };
    let { pg, requested } = await naipPage(BASE_URL.replace(/index\.html$/, 'la.html') + '#/lands');
    results.naipVectors = await pg.evaluate(v => v.cases.filter(c => {
      const I = window.__tdwImagery;
      if (I.imageryMatchMethod(c.row) !== c.match || I.imageryState(c.row) !== c.state || I.imageryBasis(c.row) !== c.basis) return true;
      return c.url ? I.naipExportUrl(c.row.latitude, c.row.longitude, c.size) !== c.url : false;
    }).map(c => c.name), iv);
    results.naipCards = await pg.evaluate(() => {
      const hosts = [...document.querySelectorAll('#main .prop-card .naip-live')];
      const imgs = hosts.map(h => h.querySelector('img'));
      return { n: hosts.length, deferred: imgs.every(i => /^https:\/\/imagery\.nationalmap\.gov\//.test(i.dataset.naipSrc || '')),
        thumb: imgs.every(i => /size=400,300/.test(i.src)), caption: hosts.length ? hosts[0].querySelector('.photo-caption').textContent : null,
        match: hosts.map(h => h.dataset.match).sort(), noStreetView: !document.querySelector('img[src*="streetview"]') };
    });
    results.naipRequestedOnlyUsgs = requested.length > 0 && requested.every(u => u.startsWith('https://imagery.nationalmap.gov/arcgis/rest/services/USGSNAIPImagery/ImageServer/exportImage?'));
    await pg.close();
    ({ pg } = await naipPage(BASE_URL.replace(/index\.html$/, 'la.html') + '#/lands/pla1'));
    results.naipDetail = await pg.evaluate(() => {
      const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
      const hero = m && m.querySelector('.detail-hero-photo.naip-live');
      const truth = m && m.querySelector('[data-section="truth"]');
      const row = truth && [...truth.querySelectorAll('dt')].find(d => d.textContent.trim() === 'Imagery');
      return { hero: !!hero, big: !!hero && /size=800,600/.test(hero.querySelector('img').src),
        basis: hero ? hero.dataset.basis : null,
        contextNote: !!hero && /context only: it does not show parcel boundaries, ownership, current condition or title/.test(hero.querySelector('.photo-caption').title),
        caption: hero ? hero.querySelector('.photo-caption').textContent : null,
        truth: row ? row.nextElementSibling.textContent.trim() : null };
    });
    await pg.close();
    // USGS unreachable: the image steps down to the county context, never a broken image.
    ({ pg } = await naipPage(BASE_URL.replace(/index\.html$/, 'la.html') + '#/lands', null, true));
    for (let i = 0; i < 40 && await pg.evaluate(() => !!document.querySelector('#main .naip-live')); i++) {
      await pg.evaluate(() => document.querySelectorAll('.naip-live').forEach(h => h.scrollIntoView({ block: 'center' })));
      await pg.waitForTimeout(250);
    }
    results.naipFallback = await pg.evaluate(() => ({ live: document.querySelectorAll('#main .naip-live').length,
      broken: [...document.querySelectorAll('#main .prop-card img')].filter(i => i.complete && i.naturalWidth === 0 && /nationalmap/.test(i.src)).length,
      minimap: document.querySelectorAll('#main .prop-card .minimap').length > 0,
      // A failed live image says so (2026-10-06), never just "Location in ...".
      saysUnavailable: [...document.querySelectorAll('#main .prop-card .minimap .photo-caption')].some(c => /^Aerial image unavailable · Location in /.test(c.textContent)),
      marked: document.querySelectorAll('#main .prop-card [data-imagery="naip_failed"]').length > 0 }));
    await pg.close();
    // Off by default in the fixture: no request to USGS at all.
    const off = await newPage({ viewport: { width: 1280, height: 900 } });
    let offRequests = 0;
    await off.route('https://imagery.nationalmap.gov/**', route => { offRequests++; return route.abort(); });
    await off.goto(BASE_URL.replace(/index\.html$/, 'la.html') + '#/lands', { waitUntil: 'networkidle' });
    await off.waitForTimeout(300);
    results.naipOffNoRequests = offRequests;
    await off.close();
  }
  // ---- Three-ledger record contract on the read path (2026-10-14) ----
  // app.js ledgerRecordView() must equal harvesters/ledgers/records.py
  // customer_view() on the shared cases, and the property page's status band
  // names the record's ledger (AUCTIONS / AVAILABLE / LIENS_CERTIFICATES).
  {
    const lv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/ledger_record_cases.json', import.meta.url), 'utf8'));
    const band = {};
    for (const [h, k] of [['#/auctions/p1', 'auction'], ['#/lands/p15', 'laft'], ['#/certificates/p4', 'certificate']]) {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      pg.on('pageerror', e => errors.push('ledger record pageerror: ' + e.message));
      await pg.goto(BASE_URL + h, { waitUntil: 'networkidle' });
      await pg.waitForSelector('#detailModal:not([hidden]) .dossier-status', { timeout: 8000 });
      if (k === 'auction') {
        results.ledgerRecordVectors = await pg.evaluate(v => v.cases.filter(c => {
          const got = window.__tdwLedgerRecord(c.row) || {};
          return Object.keys(c.expect).some(key => JSON.stringify(got[key] === undefined ? null : got[key]) !== JSON.stringify(c.expect[key]));
        }).map(c => c.name), lv);
        results.ledgerRecordCaseCount = lv.cases.length;
      }
      band[k] = await pg.evaluate(() => {
        const st = document.querySelector('#detailModal:not([hidden]) .dossier-status');
        const dd = st.querySelector('dd');
        // The ledger-name sub only; the record-kind sub ("Florida tax deed auction") is a separate line since 2026-10-24.
        const sub = dd.querySelector('.dossier-sub:not(.record-kind)');
        return { ledger: st.dataset.ledgerRecord || null, sub: sub ? sub.textContent.trim() : null };
      });
      await pg.close();
    }
    results.ledgerRecordBand = band;
  }
  // ---- Acquisition-path gate for customer actionability (2026-10-10) ----
  // The browser verdict (app.js acquisitionVerificationWith) must equal the
  // Python gate (harvesters/sources/acquisition_gate.py) on the shared
  // vectors; the gate ships OFF (config.js availableGate) and withholds
  // unverified Available rows from non-admins only when set to "enforce".
  {
    const gv = JSON.parse(fs.readFileSync(new URL('./python/fixtures/acquisition_gate_cases.json', import.meta.url), 'utf8'));
    const gatePage = async (url, enforce, width) => {
      const pg = await newPage({ viewport: { width: width || 1280, height: 900 } });
      pg.on('pageerror', e => errors.push('gate pageerror: ' + e.message));
      if (enforce) await pg.route('**/config.js', async route => {
        const r = await route.fetch(); await route.fulfill({ response: r, body: (await r.text()) + '\nwindow.TDW_CONFIG.availableGate = "enforce";\n' });
      });
      await pg.goto(url, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(400);
      return pg;
    };
    const cards = pg => pg.evaluate(() => [...document.querySelectorAll('#main .prop-card[data-pid]')].map(e => e.dataset.pid).sort());
    let pg = await gatePage(BASE_URL + '#/lands', false);
    results.gateVectors = await pg.evaluate(v => v.cases.filter(c => {
      const ref = x => (typeof x === 'string' ? v[x] : x || null);
      const got = window.__tdwAcquisitionGate.verifyWith(c.row, ref(c.unit), ref(c.record), v.today);
      return got.verified !== c.expect.verified || got.classification !== c.expect.classification || JSON.stringify(got.reasons) !== JSON.stringify(c.expect.reasons);
    }).map(c => c.name), gv);
    results.gateOffByDefault = await pg.evaluate(() => ({ mode: window.__tdwAcquisitionGate.mode(), gateNotice: !!document.getElementById('ledgerGateWithheld') }));
    results.gateOffCards = (await cards(pg)).length;
    await pg.close();
    // Enforced, customer: every fixture Available row fails for a documented
    // reason, so the ledger shows the withholding notice and no card.
    pg = await gatePage(BASE_URL + '#/lands', true);
    results.gateEnforcedCustomer = await pg.evaluate(() => {
      const n = document.getElementById('ledgerGateWithheld');
      return { mode: window.__tdwAcquisitionGate.mode(), cards: document.querySelectorAll('#main .prop-card[data-pid]').length,
        notice: n ? n.textContent.replace(/\s+/g, ' ').trim() : null, chips: document.querySelectorAll('.acq-gate-chip').length };
    });
    await pg.close();
    // Enforced, customer, Home: the Available card counts the withheld rows.
    pg = await gatePage(BASE_URL + '#/dashboard', true);
    results.gateEnforcedHome = await pg.evaluate(() => { const e = document.querySelector('#homeLedgers [data-gate-withheld="laft"]'); return e ? e.textContent.trim() : null; });
    await pg.close();
    // Enforced, customer, one row that passes (?gatefresh=1): only that row shows.
    pg = await gatePage(BASE_URL + '?gatefresh=1#/lands', true);
    results.gateEnforcedFreshCustomer = { cards: await cards(pg), notice: await pg.evaluate(() => { const n = document.getElementById('ledgerGateWithheld'); return n ? n.textContent.replace(/\s+/g, ' ').trim() : null; }) };
    await pg.close();
    // Enforced, admin: every row stays, withheld ones carry the chip.
    pg = await gatePage(BASE_URL + '?profile=admin&gatefresh=1#/lands', true);
    const gateDet = await cardDetailChips(pg);
    results.gateEnforcedAdmin = {
      cards: await pg.evaluate(() => document.querySelectorAll('#main .prop-card[data-pid]').length),
      chipped: gateDet.filter(d => d.gate.length).map(d => d.pid).sort(),
      chip: (() => { const d = gateDet.find(x => x.pid === 'p15'); return d && d.gate.length ? { cls: d.gateCls[0], text: d.gate[0] } : null; })(),
      // pgate1 is not on the list (the gate fixture row is not a listed card), so the list-level flag stays false.
      freshChip: await pg.evaluate(() => !!document.querySelector('.prop-card[data-pid="pgate1"] .acq-gate-chip')) };
    await pg.close();
    // Source truth row (gate off, default config): verdict + every reason.
    // 900px: the modal is the detail surface (the side panel takes over at 1280px).
    pg = await gatePage(BASE_URL + '#/lands/p15', false, 900);
    await pg.waitForSelector('#detailModal:not([hidden]) [data-section="truth"]', { timeout: 8000 });
    results.gateTruthRow = await pg.evaluate(() => {
      const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
      const truth = m.querySelector('[data-section="truth"]');
      const row = [...truth.querySelectorAll('dt')].find(d => d.textContent.trim() === 'Customer actionability');
      const dd = row && row.nextElementSibling, v = dd && dd.querySelector('.acq-gate-verdict');
      return { cls: v ? v.dataset.acqGate : null, verdict: v ? v.textContent.trim() : null, subs: dd ? [...dd.querySelectorAll('.kv-sub')].map(e => e.textContent.trim()) : null };
    });
    await pg.close();
  }
  // ---- Final visual refinement (2026-10-05) ----
  {
    const q = {};
    for (const [h, k] of [['#/lands', 'laft'], ['#/auctions', 'auction'], ['#/certificates', 'certificate']]) {
      const pg = await newPage({ viewport: { width: 900, height: 900 } });
      pg.on('pageerror', e => errors.push('refine pageerror: ' + e.message));
      await pg.goto(BASE_URL + h, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(300);
      q[k] = await pg.evaluate(k => { const e = document.querySelector(`[data-ledger-question="${k}"]`); return e ? e.textContent.trim() : null; }, k);
      await pg.close();
    }
    results.refineLedgerQuestions = q;
    const pg = await newPage({ viewport: { width: 900, height: 900 } });
    await pg.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
    await pg.waitForSelector('#detailModal:not([hidden]) .dossier-status', { timeout: 8000 });
    results.refineDossier = await pg.evaluate(() => {
      const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
      const st = m.querySelector('.dossier-status');
      const order = [...m.querySelectorAll('.dossier-status, [data-section="acquire"], [data-section="truth"], .lien-banner, [data-section="risk"], [data-section="sources"]')].map(e => e.dataset.section || e.className.split(' ')[0]);
      const truth = m.querySelector('[data-section="truth"]');
      return { status: [...st.querySelectorAll('dt')].map(e => e.textContent.trim()), lastRead: st.querySelectorAll('dd')[2].textContent.trim(), order,
        lede: !!truth.querySelector('.truth-lede'), noScoreWords: !/\b(score|confidence|AI verified|AI confidence|great investment|ROI|undervalued)\b/i.test(truth.textContent) };
    });
    await pg.close();
    const vp = [];
    for (const w of [390, 430, 768]) {
      const d = await newPage({ viewport: { width: w, height: 844 } });
      await d.goto(BASE_URL + '#/lands/p15', { waitUntil: 'networkidle' });
      await d.waitForTimeout(400);
      const ov = await d.evaluate(() => document.scrollingElement.scrollWidth - document.scrollingElement.clientWidth);
      if (ov > 0) vp.push(`${w}:detail:overflow`);
      await d.close();
      const a = await newPage({ viewport: { width: w, height: 844 } });
      await a.goto(BASE_URL + '?authtest=1', { waitUntil: 'networkidle' });
      await a.waitForTimeout(250);
      const f = await a.evaluate(() => { const vis = [...document.querySelectorAll('#authGate .auth-field')].filter(e => e.offsetParent !== null);
        return { n: vis.length, minH: Math.min(...vis.map(e => Math.round(e.querySelector('input').getBoundingClientRect().height))) }; });
      if (f.n !== 2) vp.push(`${w}:signin:fields=${f.n}`);
      if (f.minH < 44) vp.push(`${w}:signin:h=${f.minH}`);
      await a.close();
    }
    // Wide screens: a property row's identity column never runs under its figures.
    for (const w of [1440, 1920]) {
      const r = await newPage({ viewport: { width: w, height: 900 } });
      await r.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
      await r.waitForTimeout(400);
      const bad = await r.evaluate(() => [...document.querySelectorAll('#main .prop-card[data-pid]')].filter(c => c.offsetParent !== null).some(c => {
        const cols = getComputedStyle(c).gridTemplateColumns.split(' ').filter(Boolean);
        return cols.length === 3 && parseFloat(cols[1]) < 200;   // the identity column squeezed out
      }));
      if (bad) vp.push(`${w}:row:overlap`);
      await r.close();
    }
    results.refineViewports = vp;
  }
  // ---- Shell redesign (2026-10-04): Home, global search, state picker,
  // filter chips, county panel, property page chrome, mobile nav ----
  {
    const open = async (qs, hash, vp = { width: 1440, height: 900 }) => {
      const pg = await newPage({ viewport: vp });
      pg.on('pageerror', e => errors.push('redesign pageerror: ' + e.message));
      await pg.goto(BASE_URL + qs + hash, { waitUntil: 'networkidle' });
      await pg.waitForTimeout(400);
      return pg;
    };
    const txt = async (pg, sel) => ((await pg.locator(sel).first().textContent()) || '').replace(/\s+/g, ' ').trim();
    // Home: the search hero, three ledger cards with the same counts as the
    // ledger tabs, browse-by-state, and recently added from first_seen_at.
    let pg = await open('', '#/dashboard');
    results.rdHome = {
      title: await txt(pg, '.home-title'),
      cards: await pg.locator('#homeLedgers [data-home-ledger]').evaluateAll(els => els.map(e => e.dataset.homeLedger + ':' + e.querySelector('.home-ledger-count').textContent)),
      statesCard: await pg.locator('#homeAllStates').count(),
      recentHasFirstSeen: await pg.locator('#homeRecent .home-recent-when').evaluateAll(els => els.length > 0 && els.every(e => /^First observed /.test(e.textContent))),
      noScoreWords: await pg.locator('#homeHero, #homeLedgers, #homeRecentSection').evaluateAll(els => els.every(e => !/\b(score|ranking|recommend|AI)\b/i.test(e.textContent)))
    };
    // Home search submits to the List, filtered, on the ledger that has matches.
    await pg.fill('#homeSearchInput', 'Manatee');
    await pg.press('#homeSearchInput', 'Enter');
    await pg.waitForTimeout(400);
    results.rdHomeSearch = { hash: await pg.evaluate(() => location.hash), listSearch: await pg.inputValue('#globalSearchInput'),
      cards: await pg.locator('#main .prop-card').count(), chip: await txt(pg, '#filterChips .filter-chip') };
    // Removing the search chip clears the search; Clear all resets everything.
    await pg.click('#filterChips [data-chip-remove="search"]');
    await pg.waitForTimeout(300);
    results.rdChipRemoved = { listSearch: await pg.inputValue('#globalSearchInput'), chips: await pg.locator('#filterChips .filter-chip').count(), hidden: await pg.locator('#filterChips').evaluate(el => el.hidden) };
    // A control chip: the Available purchase-path filter.
    await pg.selectOption('#availPathFilter', 'none');
    await pg.waitForTimeout(300);
    results.rdPathChip = await pg.locator('#filterChips .filter-chip').allTextContents();
    await pg.click('#filterChipsClear');
    await pg.waitForTimeout(300);
    results.rdClearAll = { chips: await pg.locator('#filterChips .filter-chip').count(), path: await pg.inputValue('#availPathFilter') };
    // List head names the ledger and its count; the sidebar lights the ledger entry.
    results.rdListHead = { title: await txt(pg, '#listTitle'), sub: await txt(pg, '#listSubtitle'),
      lit: await pg.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger)) };
    // County panel (wide desktop, nothing selected): counties with rows are
    // shaded and clicking one filters the list to it.
    await pg.waitForSelector('#lcpMap path.has', { timeout: 5000 }).catch(() => {});
    const shaded = await pg.locator('#lcpMap path.has').evaluateAll(els => els.map(e => e.dataset.county).sort());
    results.rdCountyPanel = { shaded };
    if (shaded.length) {
      await pg.locator(`#lcpMap path.has[data-county="${shaded[0]}"]`).dispatchEvent('click');
      await pg.waitForTimeout(400);
      results.rdCountyPanel.after = { quick: await pg.inputValue('#countyQuick'), chip: await txt(pg, '#filterChips .filter-chip'), cards: await pg.locator('#main .prop-card').count() };
    }
    // Sidebar ledger entries open that ledger.
    await pg.click('.nav-item[data-nav-ledger="certificate"]');
    await pg.waitForTimeout(300);
    results.rdNavCert = { hash: await pg.evaluate(() => location.hash), title: await txt(pg, '#listTitle') };
    await pg.click('.nav-item[data-nav-ledger="auction"]');
    await pg.waitForTimeout(300);
    results.rdNavAuction = { hash: await pg.evaluate(() => location.hash), title: await txt(pg, '#listTitle') };
    await pg.close();

    // Global search: results from loaded rows, ledger-badged; a row opens the
    // property; Enter opens the List filtered; a miss says so.
    pg = await open('', '#/lands');
    await openSearch(pg); await pg.fill('#globalSearchInput', 'Manatee');
    await pg.waitForTimeout(300);
    // Grouped search (2026-10-06): "Manatee" also names a county, so a county
    // route row precedes the property rows; it is pinned on its own.
    results.rdGlobalAux = await pg.locator('#globalSearchResults .gs-row-aux').evaluateAll(els => els.map(e => e.dataset.gsCounty ? 'county:' + e.dataset.gsCounty : e.dataset.gsState ? 'state:' + e.dataset.gsState : 'research'));
    results.rdGlobal = { rows: await pg.locator('#globalSearchResults .gs-row[data-gs-pid]').evaluateAll(els => els.map(e => e.dataset.gsPid + ':' + e.querySelector('.ledger-badge').textContent)),
      all: await txt(pg, '#globalSearchResults .gs-all'), expanded: await pg.getAttribute('#globalSearchInput', 'aria-expanded') };
    for (let i = 0, n = results.rdGlobalAux.length + 1; i < n; i++) await pg.press('#globalSearchInput', 'ArrowDown');
    await pg.press('#globalSearchInput', 'Enter');
    await pg.waitForTimeout(500);
    results.rdGlobalOpen = { modal: await pg.locator('#detailModal').evaluate(el => !el.hidden), crumbs: await pg.locator('#detailModalInner .detail-crumbs').allTextContents() };
    // Property page chrome: breadcrumb, tabs, "Why am I seeing this?", acquisition section.
    results.rdDetail = {
      tabs: await pg.locator('#detailModalInner .detail-nav button').allTextContents(),
      // The fixture's last-read date is fixed while the clock moves, so the
      // relative age ("14d ago", "15d ago", ...) is normalised to "Nd ago".
      why: await pg.evaluate(() => [...(document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner')).querySelectorAll('#whySeeing li')].map(e => e.textContent.trim().replace(/\b\d+([dhm]) ago\b/, 'N$1 ago'))),
      acquire: await pg.locator('#detailModalInner [data-section="acquire"]').count()
    };
    await pg.click('#detailModalInner .crumb[data-action="crumbhome"]');
    await pg.waitForTimeout(400);
    results.rdCrumbHome = { modalHidden: await pg.locator('#detailModal').evaluate(el => el.hidden), dashVisible: await pg.locator('#pageDashboard').evaluate(el => !el.hidden) };
    // Audit F97: Home has its own search box and hides the header one, so
    // the miss is checked from the List.
    await pg.evaluate(() => { location.hash = '#/lands'; }); await pg.waitForTimeout(400);
    await openSearch(pg); await pg.fill('#globalSearchInput', 'zzzz-no-such');
    await pg.waitForTimeout(300);
    results.rdGlobalEmpty = await txt(pg, '#gsEmpty');
    await pg.press('#globalSearchInput', 'Escape');
    results.rdGlobalEscape = await pg.locator('#globalSearchResults').evaluate(el => el.hidden);
    await pg.close();

    // Card acquisition badge never claims an online purchase for an unverified path.
    pg = await open('', '#/lands');
    await pg.waitForTimeout(300);
    // Badge text, and whether the card as a whole states the missing online
    // link exactly once (on the badge or the Purchase path line, never both).
    results.rdCardAcq = await pg.locator('#main .prop-card[data-pid] .card-acq').evaluateAll(els => els.map(e => {
      const card = e.closest('.prop-card');
      return card.dataset.pid + ':' + e.querySelector('.acq-badge').textContent.trim() + ':' + (card.textContent.split('No online purchase link on file').length - 1);
    }));
    await pg.close();

    // State picker: every production state; the current state with counts,
    // others with the ledgers that have rows this viewer may see. Customer
    // mode probes customer-published rows only (Michigan's Available sources
    // are unreviewed in the fixture, so a customer sees no Available badge
    // there and an admin does).
    const picker = async (qs) => {
      const p2 = await open(qs, '#/dashboard');
      await p2.click('#homeAllStates');
      await p2.waitForFunction(() => !document.querySelector('#statePickerBody .ledger-badge.pending'), null, { timeout: 8000 }).catch(() => {});
      const rows = await p2.locator('#statePickerBody .state-row').evaluateAll(els => els.map(e => e.dataset.stateRow + '=' +
        Array.from(e.querySelectorAll('.ledger-badge')).map(b => b.dataset.ledger).join('|') + (e.querySelector('.state-row-none') ? '!' + (e.querySelector('.state-row-none').textContent.startsWith('No listings') ? 'none' : 'unchecked') : '')));
      const groups = await p2.locator('#statePickerBody .state-group-head').allTextContents();
      return { p2, rows, groups };
    };
    let pk = await picker('');
    results.rdPicker = { rows: pk.rows.sort(), groups: pk.groups, visible: await pk.p2.locator('#statePicker').evaluate(el => !el.hidden),
      coHref: await pk.p2.locator('.state-row[data-state-row="CO"] a.ledger-badge').first().getAttribute('href'),
      flCounts: await pk.p2.locator('.state-row[data-state-row="FL"] .ledger-badge').allTextContents() };
    await pk.p2.fill('#statePickerSearch', 'wyo');
    await pk.p2.waitForTimeout(150);
    results.rdPickerSearch = await pk.p2.locator('#statePickerBody .state-row').evaluateAll(els => els.map(e => e.dataset.stateRow));
    await pk.p2.keyboard.press('Escape');
    await pk.p2.waitForTimeout(200);
    results.rdPickerEscape = await pk.p2.locator('#statePicker').evaluate(el => el.hidden);
    await pk.p2.close();
    pk = await picker('?profile=admin');
    results.rdPickerAdminMI = pk.rows.find(r => r.startsWith('MI=')) || null;
    await pk.p2.close();
    pk = await picker('?probefail=1');
    results.rdPickerProbeFail = pk.rows.find(r => r.startsWith('WY=')) || null;
    await pk.p2.close();

    // Phone: five bottom entries, Account opens the account menu, and the
    // global search sits in the top bar.
    pg = await open('', '#/lands', { width: 390, height: 844 });
    results.rdPhoneBottom = await pg.locator('#navBottom .nav-bottom-item').allTextContents();
    await pg.click('#accountBtn');
    await pg.waitForTimeout(200);
    results.rdPhoneAccount = await pg.locator('#accountMenu').evaluate(el => !el.hidden);
    results.rdPhoneSearchVisible = await pg.locator('#globalSearchInput').isVisible();
    await pg.close();

  }
  results.xsPages = {};
  for (const [code, file, name] of NEW_STATES) {
    const pg = await newPage({ viewport: { width: 1200, height: 900 } });
    await pg.goto(BASE_URL.replace(/index\.html$/, `${file}.html`) + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(400);
    const body = ((await pg.locator('body').textContent()) || '').replace(/\s+/g, ' ');
    results.xsPages[code] = {
      state: await pg.evaluate(() => document.body.dataset.state),
      title: await pg.title(),
      select: await pg.locator('#stateSelect').inputValue(),
      options: await pg.locator('#stateSelect option').evaluateAll(els => els.map(e => e.value)),
      // The Dashboard's global Data sources panel names Florida's sources AS Florida's; only
      // unqualified Florida wording on a new state's page is a defect.
      floridaWording: /(?<!Florida )Lands Available for Taxes|Fla\. Stat|County Just Value/.test(body),
      basemapOk: (await pg.evaluate(async f => (await fetch(f)).ok, `${file}-counties.svg`))
    };
    if (code === 'MI') {
      const card = pg.locator('.prop-card[data-pid="pmi1"]');
      const t = ((await card.textContent()) || '').replace(/\s+/g, ' ');
      results.xsMiCard = { count: await card.count(), county: /Eaton/.test(await card.evaluate(el => { const g = el.closest('.county-group'); return g ? g.querySelector(':scope > summary').textContent : ''; })) && !/Eaton( County)?, MI/.test(t), // 2026-10-27: one fact one place - the county group names the county, the card does not repeat it
        sev: /State Equalized Value/.test(t), noJustValue: !/Just Value/.test(t) };
    }
    if (code === 'SC') {
      // Release visibility gate: an auction row's verified county sale process is
      // shown as a SALE process ("How do I register and bid?"), county-level, with
      // the published contact - never as a purchase path.
      const cold = await newPage({ viewport: { width: 1200, height: 900 } });
      await cold.goto(BASE_URL.replace(/index\.html$/, 'sc.html') + '#/auctions/psc1', { waitUntil: 'networkidle' });
      await cold.waitForTimeout(600);
      const row = ((await cold.locator('#detailModalInner .dec-row[data-q="process"]').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
      results.xsScProcess = {
        question: /How do I register and bid\?/.test(row),
        mode: /In-person sale/.test(row),
        steps: /register as a bidder before the sale/.test(row),
        phone: (await cold.locator('#detailModalInner .dec-row[data-q="process"] a[href^="tel:"]').count()) === 1,
        countyLevel: /County-level guidance/.test(row),
        notPurchasePath: !/purchase path/i.test(row),
        page: /Tax Sale Fact Sheet and Disclaimer/.test(row),
        noReviewRow: (await cold.locator('#detailModalInner .dec-row[data-q="review"]').count()) === 0
      };
      await cold.close();
      const ex = await newPage({ viewport: { width: 1200, height: 900 }, acceptDownloads: true });
      await ex.goto(BASE_URL.replace(/index\.html$/, 'sc.html') + '#/auctions', { waitUntil: 'networkidle' });
      await ex.waitForTimeout(400);
      const dl = ex.waitForEvent('download');
      await clickInFilters(ex, '#exportCsvBtn');
      const csv = fs.readFileSync(await (await dl).path(), 'utf8');
      const [head, ...lines] = csv.split(/\r?\n/).filter(Boolean);
      const line = lines.find(l => l.includes('FIXTURE-SC-1')) || '';
      results.xsScExport = {
        processCol: head.includes('Sale Process (county-level)'), reviewCol: head.includes('Source Review Status'),
        processCell: line.includes('In-person sale'), phoneCell: line.includes('803-000-0000'), approvedCell: line.includes('Approved')
      };
      await ex.close();
    }
    if (code === 'CO') {
      // Deep link straight to the certificate - a REAL cold start in a fresh page
      // (a goto that only changes the hash is a same-document navigation).
      const cold = await newPage({ viewport: { width: 1200, height: 900 } });
      await cold.goto(BASE_URL.replace(/index\.html$/, 'co.html') + '#/certificates/pco1', { waitUntil: 'networkidle' });
      await cold.waitForTimeout(600);
      results.xsCoCardCount = (await cold.locator('[data-pid="pco1"]').count()) > 0;
      const d = ((await cold.locator('#detailModalInner').textContent()) || '').replace(/\s+/g, ' ');
      const coMarket = ((await cold.locator('#detailModalInner .provenance-card .prov-row[data-field="market"]').textContent().catch(() => '')) || '').replace(/\s+/g, ' ');
      results.xsCoMarketProvenance = {
        label: /Parcel Total Value \(Colorado Public Parcels\)/.test(coMarket) && !/Just value/i.test(coMarket),
        source: /Government parcel \/ tax-roll record - Colorado Public Parcels/.test(coMarket),
        method: /attached by an exact identifier match \(parcel # = account\)/.test(coMarket)
      };
      results.xsCoDetail = {
        treasurer: /Morgan County Treasurer/.test(d),
        steps: /Purchase the certificate from the Morgan County Treasurer for the amount shown/.test(d),
        noStreetView: !/Street View/.test(d),
        noUndefined: !/undefined/.test(d),
        sourceNamed: /Morgan County Treasurer - County Held Tax Lien Sale Certificates/.test(d)
      };
      await cold.close();
      // Five-state sprint: a Douglas County lien (CC BY-SA 4.0) names its source WITH the
      // attribution the licence requires, and shows the county's assignment steps.
      const dg = await newPage({ viewport: { width: 1200, height: 900 } });
      await dg.goto(BASE_URL.replace(/index\.html$/, 'co.html') + '#/certificates/pco2', { waitUntil: 'networkidle' });
      await dg.waitForTimeout(600);
      const dd = ((await dg.locator('#detailModalInner').textContent()) || '').replace(/\s+/g, ' ');
      results.xsCoDouglas = {
        attribution: /Douglas County, Colorado/.test(dd) && /CC BY-SA 4\.0/.test(dd),
        assignment: /Request for Assignment of County-Held Tax Lien/.test(dd),
        noStreetView: !/Street View/.test(dd), noUndefined: !/undefined/.test(dd)
      };
      await dg.close();
      // The Colorado Auctions ledger copy says why it is empty instead of showing last year's list.
      const ca = await newPage({ viewport: { width: 1200, height: 900 } });
      await ca.goto(BASE_URL.replace(/index\.html$/, 'co.html') + '#/auctions', { waitUntil: 'networkidle' });
      await ca.waitForTimeout(500);
      const cb = ((await ca.locator('body').textContent()) || '').replace(/\s+/g, ' ');
      results.xsCoAuctionCopy = /November 5, 2026/.test(cb) && /CC BY-SA 4\.0/.test(cb);
      await ca.close();
    }
    await pg.close();
  }
}

// ============================================================
// Global state context (2026-09-30): ONE state selector, in the shared
// header beside the account badge, built from STATE_META. The state is the
// page (index.html = FL, tx.html = TX) whose rows come from
// get_properties(p_state); choosing a state navigates there carrying the
// route. ?bidlist= seeds one account's watchlist with a Florida row (p1) and
// a Texas row (ptx1).
// ============================================================
{
  const gs = await newPage({ viewport: { width: 1200, height: 900 } });
  const WL = '?bidlist=p1,ptx1';
  const cardPids = pg => pg.locator('#main .prop-card').evaluateAll(els => els.map(e => e.dataset.pid));
  const snap = async pg => ({
    file: await pg.evaluate(() => location.pathname.split('/').pop()),
    hash: await pg.evaluate(() => location.hash),
    state: await pg.locator('#stateSelect').inputValue()
  });
  // Header revision (2026-10-25): the desktop header carries Home (the brand),
  // the three ledgers and Map; Watchlist lives in the account menu. A reader
  // reaches each page through whichever of those is on screen.
  const go = async (pg, page) => {
    const tryClick = async sel => { const l = pg.locator(sel).first(); if (await l.isVisible().catch(() => false)) { await l.click(); return true; } return false; };
    const done = await tryClick(`.nav-list .nav-item[data-page="${page}"]`)
      || await tryClick(`#hdrNav .nav-item[data-page="${page}"]`)
      || (page === 'dashboard' && await tryClick('#hdrHomeBtn'))
      || (page === 'list' && await tryClick('#hdrNav .nav-item[data-nav-ledger="laft"]'))
      || (page === 'watchlist' && await tryClick('[data-page="saved"]:visible'));   // 2026-12-14: Saved opens its Properties tab // 2026-12-08: on the Saved page; 2026-12-09: Saved is in the header / bottom bar
    if (!done) throw new Error('no visible route to ' + page);
    await pg.waitForTimeout(350);
  };
  const switchState = async (pg, st) => {
    await Promise.all([pg.waitForNavigation({ waitUntil: 'networkidle' }), pg.selectOption('#stateSelect', st)]);
    await pg.waitForTimeout(600);
  };
  await gs.goto(BASE_URL + WL + '#/dashboard', { waitUntil: 'networkidle' });
  await gs.waitForTimeout(600);

  // A. Header: one selector, next to the account control, options from STATE_META.
  results.gsSelectInHeader = await gs.locator('.topbar .header-btns #stateSelect').count();
  results.gsSelectBesideAccount = await gs.evaluate(() => document.getElementById('stateSelect').closest('.state-switch').nextElementSibling.id);
  results.gsOptions = await gs.locator('#stateSelect option').evaluateAll(els => els.map(e => e.value + ':' + e.textContent));
  results.gsStateSelectCount = await gs.locator('select[aria-label="State"]').count();
  await gs.click('#accountBtn');
  await gs.waitForTimeout(200);
  results.gsAccountMenuOpens = await gs.locator('#accountMenu').isVisible();
  await gs.keyboard.press('Escape');
  await gs.click('#accountBtn').catch(() => {});
  await gs.waitForTimeout(150);
  if (await gs.locator('#accountMenu').isVisible()) await gs.click('#accountBtn');

  // F. Florida -> Dashboard / List / Map / Watchlist.
  const fl = {};
  fl.dash = await snap(gs);
  fl.dashAuctionTile = ((await gs.locator('#homeCount_auction').textContent()) || '').trim();
  fl.dashCountiesSub = ((await gs.locator('#homeLedgers [data-ledger="auction"] .home-ledger-unit').textContent()) || '').replace(/\s+/g, ' ').trim();
  await go(gs, 'list');
  fl.list = await snap(gs);
  const flPids = await cardPids(gs);
  fl.listOnlyFlorida = flPids.length > 0 && flPids.every(id => !id.startsWith('ptx'));
  await clickLedger(gs, 'laft');
  await gs.waitForTimeout(300);
  await go(gs, 'map');
  fl.map = await snap(gs);
  fl.mapPaths = await gs.locator('#exploreMapCanvas path[data-county]').count();
  await go(gs, 'watchlist');
  fl.watch = await snap(gs);
  fl.watchPids = await gs.locator('#bidListRows .prop-card').evaluateAll(els => els.map(e => e.dataset.pid));
  fl.watchElsewhere = ((await gs.locator('#bidListElsewhere').textContent()) || '').trim();
  await gs.click('[data-action="closebidlist"]');
  await gs.waitForTimeout(250);
  results.gsFlorida = fl;

  // Switch to Texas from the List page: the ledger (Available) comes along.
  await go(gs, 'list');
  await switchState(gs, 'TX');
  const tx = {};
  tx.list = await snap(gs);
  tx.listLedgerOn = await gs.locator('.ledger-tab.on').getAttribute('data-ledger');
  const txPids = await cardPids(gs);
  tx.listOnlyTexas = txPids.every(id => id.startsWith('ptx'));
  await clickLedger(gs, 'auction');
  await gs.waitForTimeout(300);
  const txAuctionPids = await cardPids(gs);
  tx.listAuctionOnlyTexas = txAuctionPids.length > 0 && txAuctionPids.every(id => id.startsWith('ptx'));
  await go(gs, 'dashboard');
  tx.dash = await snap(gs);
  tx.dashAuctionTile = ((await gs.locator('#homeCount_auction').textContent()) || '').trim();
  tx.dashCountiesSub = ((await gs.locator('#homeLedgers [data-ledger="auction"] .home-ledger-unit').textContent()) || '').replace(/\s+/g, ' ').trim();
  await go(gs, 'map');
  tx.map = await snap(gs);
  tx.mapPaths = await gs.locator('#exploreMapCanvas path[data-county]').count();
  await go(gs, 'watchlist');
  tx.watch = await snap(gs);
  tx.watchPids = await gs.locator('#bidListRows .prop-card').evaluateAll(els => els.map(e => e.dataset.pid));
  tx.watchElsewhere = ((await gs.locator('#bidListElsewhere').textContent()) || '').trim();
  tx.watchCount = ((await gs.locator('#navWatchlistCount').textContent()) || '').trim();
  tx.watchDeletes = await gs.evaluate(() => window.__stubBidListDeletes || 0);
  await gs.click('[data-action="closebidlist"]');
  await gs.waitForTimeout(250);
  results.gsTexas = tx;

  // G. Refresh keeps Texas (the state is the URL), on the page it was on.
  await gs.goto(TX_BASE_URL + WL + '#/map?ledger=auction&county=Harris', { waitUntil: 'networkidle' });
  await gs.waitForTimeout(600);
  const beforeReload = await snap(gs);
  results.gsTexasMapCounty = await gs.locator('#mapCountySelect').inputValue();
  await gs.reload({ waitUntil: 'networkidle' });
  await gs.waitForTimeout(600);
  const afterReload = await snap(gs);
  results.gsReloadKeepsTexas = afterReload.state === 'TX' && afterReload.file === 'tx.html' && afterReload.hash === beforeReload.hash;
  results.gsReloadMapVisible = await gs.locator('#pageMap').evaluate(el => !el.hidden);

  // D. Map follows the header: switching back to Florida on the Map page
  // lands on Florida's map with the same map route (a Texas county the
  // Florida map does not have falls back to All Counties).
  await switchState(gs, 'FL');
  results.gsMapBackToFlorida = await snap(gs);
  results.gsMapBackPaths = await gs.locator('#exploreMapCanvas path[data-county]').count();
  results.gsMapBackCounty = await gs.locator('#mapCountySelect').inputValue();
  await gs.close();

  // Property deep link: a Texas property URL opens in the Texas context; a
  // state switch from an open property drops the id (it belongs to Texas)
  // and keeps the ledger.
  const dl = await newPage({ viewport: { width: 1200, height: 900 } });
  await dl.goto(TX_BASE_URL + '#/auctions/ptx1', { waitUntil: 'networkidle' });
  await dl.waitForTimeout(700);
  results.gsDeepLinkTexas = { state: await dl.locator('#stateSelect').inputValue(), modal: await dl.locator('#detailModal').isVisible() };
  await Promise.all([dl.waitForNavigation({ waitUntil: 'networkidle' }), dl.selectOption('#stateSelect', 'FL')]);
  await dl.waitForTimeout(600);
  results.gsDeepLinkSwitch = { ...(await snap(dl)), modal: await dl.locator('#detailModal').isVisible() };
  await dl.close();

  // H. Phone: one compact header row - state selector and account badge both
  // on screen, selector first; the bottom bar keeps exactly four entries.
  const ph = await newPage({ viewport: { width: 360, height: 780 } });
  await ph.goto(TX_BASE_URL + '#/list', { waitUntil: 'networkidle' });
  await ph.waitForTimeout(600);
  results.gsPhone = await ph.evaluate(() => {
    const sel = document.getElementById('stateSelect').getBoundingClientRect();
    const acc = document.getElementById('accountBtn').getBoundingClientRect();
    const bar = document.querySelector('.topbar').getBoundingClientRect();
    return {
      bothVisible: sel.width > 0 && acc.width > 0,
      inViewport: sel.left >= 0 && acc.right <= window.innerWidth,
      sameRow: Math.abs((sel.top + sel.bottom) / 2 - (acc.top + acc.bottom) / 2) < 4,
      selectorFirst: sel.right <= acc.left,
      // Shell redesign (2026-10-04): the phone header is two rows by design -
      // brand / state / account, then the global search across the full
      // width. Each row stays compact.
      headerCompact: (() => { const gsr = document.getElementById('globalSearch').getBoundingClientRect();
        // Header revision (2026-10-25): one row on a phone - the search
        // field sits behind a button and takes no row until opened.
        return Math.max(sel.bottom, acc.bottom) - bar.top <= 64 && (gsr.height === 0 || (gsr.top >= Math.max(sel.bottom, acc.bottom) && gsr.height <= 48)) && bar.height <= 72; })(),
      noHorizontalScroll: document.documentElement.scrollWidth <= window.innerWidth,
      value: document.getElementById('stateSelect').value
    };
  });
  results.gsPhoneBottomNav = await ph.locator('.nav-bottom .nav-bottom-item').evaluateAll(els => els.map(e => e.dataset.page || e.dataset.navLedger));
  await ph.close();
}

// Legacy deep links keep working: #map (old Map link), #/lands (ledger
// slug), #/dashboard, #/watchlist, #/list.
const navLegacy = await newPage({ viewport: { width: 1200, height: 900 } });
await navLegacy.goto(BASE_URL + '#map', { waitUntil: 'networkidle' });
await navLegacy.waitForTimeout(500);
results.navLegacyMapVisible = await navLegacy.locator('#pageMap').evaluate(el => !el.hidden);
results.navLegacyMapHash = await navLegacy.evaluate(() => location.hash);
await navLegacy.close();
const navLands = await newPage({ viewport: { width: 1200, height: 900 } });
await navLands.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
await navLands.waitForTimeout(500);
results.navLandsListVisible = await navLands.locator('#pageList').evaluate(el => !el.hidden);
results.navLandsHeading = ((await navLands.locator('.ledger-head h2').textContent()) || '').trim();
results.navLandsLit = await navLands.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
// Editing the address bar to another route switches pages without a reload.
await navLands.evaluate(() => { location.hash = '#/dashboard'; });
await navLands.waitForTimeout(400);
results.navHashEditDashboardVisible = await navLands.locator('#pageDashboard').evaluate(el => !el.hidden);
await navLands.evaluate(() => { location.hash = '#/certificates'; });
await navLands.waitForTimeout(400);
results.navHashEditCertHeading = ((await navLands.locator('.ledger-head h2').textContent()) || '').trim();
results.navHashEditCertListVisible = await navLands.locator('#pageList').evaluate(el => !el.hidden);
await navLands.close();
const navWl = await newPage({ viewport: { width: 1200, height: 900 } });
await navWl.goto(BASE_URL + '#/watchlist', { waitUntil: 'networkidle' });
await navWl.waitForTimeout(500);
results.navWatchlistDeepOpen = await navWl.locator('#pageWatchlist').evaluate(el => !el.hidden);
results.navWatchlistDeepOnlyPage = await navWl.locator('.page:not([hidden])').evaluateAll(els => els.map(e => e.id));
results.navWatchlistDeepLit = await navWl.locator('.nav-list .nav-item.on, #hdrNav .nav-item.on').evaluateAll(els => els.map(e => e.dataset.page || 'ledger:' + e.dataset.navLedger));
await navWl.close();
const navList = await newPage({ viewport: { width: 1200, height: 900 } });
await navList.goto(BASE_URL + '#/list', { waitUntil: 'networkidle' });
await navList.waitForTimeout(500);
results.navListRouteVisible = await navList.locator('#pageList').evaluate(el => !el.hidden);
results.navListRouteHash = await navList.evaluate(() => location.hash);
await navList.close();

// Dashboard as an operating view: one tile per ledger (opens the List on
// that ledger), attention / recent / verified-path panels - counts only,
// "Not tracked" where the data holds none.
const navDash = await newPage({ viewport: { width: 1200, height: 900 } });
await navDash.goto(BASE_URL + '?profile=admin#/dashboard', { waitUntil: 'networkidle' });
await navDash.waitForTimeout(500);
results.navDashDeepVisible = await navDash.locator('#pageDashboard').evaluate(el => !el.hidden);
// Remediation (2026-10-10): one place for the ledger totals - the Home
// ledger cards; the operating view's own tiles (#dashStats) are gone.
results.navDashTiles = await navDash.locator('#homeLedgers .home-ledger-card[data-ledger]').evaluateAll(els => els.map(e => e.dataset.ledger + ':' + e.querySelector('.home-ledger-count').textContent.trim()));
results.navDashNoTiles = (await navDash.locator('#dashStats, .stat-tile').count()) === 0;
results.navDashNoValueTile = await navDash.locator('#pageDashboard').evaluate(el => !/Sum of county values/.test(el.textContent));
results.navDashAttention = await navDash.locator('#dashAttentionRows .dash-row').evaluateAll(els => els.map(e => e.dataset.att + ':' + e.querySelector('.dash-row-vals').textContent.replace(/\s+/g, ' ').trim()));
results.navDashRecentPanelRemoved = (await navDash.locator('#dashRecentRows').count()) === 0; // Remediation: the Recent panel duplicated Home's recent changes
results.navDashPaths = await navDash.locator('#dashPathRows .dash-row').evaluateAll(els => els.map(e => (e.dataset.path || e.dataset.pathType) + ':' + e.querySelector('.dash-row-vals').textContent.replace(/\s+/g, ' ').trim()));
results.navDashNoScoreWords = await navDash.locator('#pageDashboard').evaluate(el => !/\b(score|ranking|recommend|AI)\b/i.test(el.textContent));
results.navDashSubtitle = ((await navDash.locator('#dashSubtitle').textContent()) || '').trim();
await navDash.click('#homeLedgers [data-home-ledger="laft"]');
await navDash.waitForTimeout(300);
results.navDashTileOpensList = await navDash.locator('#pageList').evaluate(el => !el.hidden);
results.navDashTileHash = await navDash.evaluate(() => location.hash);
results.navDashTileHeading = ((await navDash.locator('.ledger-head h2').textContent()) || '').trim();
await navDash.close();

// Phone: the four-item bottom bar fits a 320px screen without scrolling.
const navPhone = await newPage({ viewport: { width: 320, height: 640 } });
await navPhone.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await navPhone.waitForTimeout(500);
results.navPhoneBottomItems = await navPhone.locator('#navBottom .nav-bottom-item').count();
results.navPhoneBottomFits = await navPhone.locator('#navBottom').evaluate(el => el.scrollWidth <= el.clientWidth && Array.from(el.children).every(c => c.getBoundingClientRect().right <= window.innerWidth + 1));
// The visible name (a ledger entry also shows its count under the name).
results.navPhoneBottomLabels = await navPhone.locator('#navBottom .nav-bottom-item').evaluateAll(els => els.map(e => (e.querySelector('.nb-name') || e).textContent.trim()));
await navPhone.close();

// Watchlist: the same parcel watched in two ledgers (p1 auction + p4
// certificate share Alachua parcel 111) shows one card and a fold-in line,
// not two cards.
const navWl2 = await newPage({ viewport: { width: 1200, height: 900 } });
await navWl2.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
await navWl2.waitForTimeout(500);
await navWl2.locator('.prop-card[data-pid="p1"] [data-action="bidlist"]').dispatchEvent('click');
await navWl2.waitForTimeout(300);
await clickLedger(navWl2, 'certificate');
await navWl2.waitForTimeout(300);
await navWl2.locator('.prop-card[data-pid="p4"] [data-action="bidlist"]').dispatchEvent('click');
await navWl2.waitForTimeout(300);
await gotoVia(navWl2, 'watchlist');
await navWl2.waitForTimeout(400);
results.navWlCards = await navWl2.locator('#bidListRows .prop-card').evaluateAll(els => els.map(e => e.dataset.pid));
results.navWlRelated = await navWl2.locator('#bidListRows .bidlist-related li').evaluateAll(els => els.map(e => e.textContent.replace(/\s+/g, ' ').trim()));
results.navWlCount = ((await navWl2.locator('#navWatchlistCount').textContent()) || '').trim();
await navWl2.close();


// ============================================================
// Customer monitoring sprint (2026-10-01)
// ============================================================
// 1. Paged loading: PostgREST caps every call (RPCs included) at max-rows.
// With the cap forced to 2 the app must page each ledger and end up with the
// same rows it gets in one call.
async function ledgerCardCounts(url) {
  const pg = await newPage({ viewport: { width: 1200, height: 900 } });
  await pg.goto(url, { waitUntil: 'networkidle' });
  await pg.waitForTimeout(500);
  const out = {};
  for (const l of ['auction', 'laft', 'certificate']) {
    await clickLedger(pg, l);
    await pg.waitForTimeout(200);
    out[l] = (await pg.locator('#main .prop-card').evaluateAll(els => els.map(e => e.dataset.pid).sort())).join(',');
  }
  out.calls = await pg.evaluate(() => window.__stubGetPropertiesCalls || 0);
  await pg.close();
  return out;
}
{
  const full = await ledgerCardCounts(BASE_URL + '#/auctions');
  const paged = await ledgerCardCounts(BASE_URL.replace('index.html', 'index.html?maxrows=2') + '#/auctions');
  // Auctions holds 9 fixture rows, so with a cap of 2 it takes 5 pages.
  results.monPagedSameCards = full.auction === paged.auction && full.laft === paged.laft && full.certificate === paged.certificate && full.auction.split(',').length > 2;
  results.monPagedMoreCalls = paged.calls > full.calls;
}

// 2. Saved-search parity: the same shared cases scripts/saved_search_match.py
// is tested against, run through the browser's implementation.
const monPage = await newPage({ viewport: { width: 1200, height: 900 } });
monPage.on('pageerror', e => errors.push('pageerror: ' + e.message));
await monPage.goto(BASE_URL.replace('index.html', 'index.html?bidlist=p15,p3') + '#/lands', { waitUntil: 'networkidle' });
await monPage.waitForTimeout(600);
{
  const cases = JSON.parse(fs.readFileSync(new URL('./python/fixtures/saved_search_cases.json', import.meta.url), 'utf8'));
  results.monParityMismatches = await monPage.evaluate(c => c.cases.map((k, i) => (window.__tdwSavedSearchMatches(k.criteria, c.rows[k.row], c.now) === k.match ? null : i)).filter(x => x !== null), cases);
  // Small strips and easements: app.js remnantReason() = scripts/remnant_rule.py.
  const rc = JSON.parse(fs.readFileSync(new URL('./python/fixtures/remnant_cases.json', import.meta.url), 'utf8'));
  results.remnantParityMismatches = await monPage.evaluate(c => c.map(k => (window.__tdwRemnant.reason(Object.assign({}, k.row)) === k.reason ? null : k.name)).filter(x => x !== null), rc.cases);
}
// 3. Server saved search: save, storage wording, apply.
results.monAlertsBadge = ((await monPage.locator('#alertsUnread').textContent()) || '').trim();
await gotoVia(monPage, 'searches');
await monPage.waitForTimeout(200);
results.monSsStorage = ((await monPage.locator('#savedSearchStorage').textContent()) || '').trim().slice(0, 28);
await monPage.fill('#saveSearchName', 'Available Florida');
await monPage.click('#saveSearchSubmit');
await monPage.waitForTimeout(300);
results.monSsItems = await monPage.locator('#savedSearchList .saved-search').count();
results.monSsCounts = ((await monPage.locator('#savedSearchList .saved-search .ss-counts').first().textContent()) || '').replace(/\s+/g, ' ').trim();
results.monSsAlertsToggle = await monPage.locator('#savedSearchList [data-ss-alerts]').count();
await monPage.click('#savedSearchesCloseBtn');
await clickLedger(monPage, 'auction');
await monPage.waitForTimeout(200);
await gotoVia(monPage, 'searches');
await monPage.waitForTimeout(200);
await monPage.locator('#savedSearchList [data-ss-apply]').first().click();
await monPage.waitForTimeout(300);
results.monSsAppliedLedger = await monPage.locator('#ledgerTabs .ledger-tab.on').first().getAttribute('data-ledger');
// 4. Monitoring filters on the Available ledger.
await monPage.click('#filtersToggle');
await monPage.waitForTimeout(150);
results.monFiltersRow = await monPage.locator('#monitorFilters select, #monitorFilters input').count();
await monPage.selectOption('#watchStatusFilter', 'watched');
await monPage.waitForTimeout(200);
results.monWatchedCards = await monPage.locator('#main .prop-card').evaluateAll(els => els.map(e => e.dataset.pid).sort());
await monPage.selectOption('#watchStatusFilter', 'any');
await monPage.selectOption('#acqStateFilter', 'verified');
await monPage.waitForTimeout(200);
results.monAcqVerifiedCards = await monPage.locator('#main .prop-card').evaluateAll(els => els.map(e => e.dataset.pid).sort());
await monPage.click('#resetBtn');
await monPage.waitForTimeout(200);
results.monResetClearsAcq = await monPage.locator('#acqStateFilter').inputValue();
// 5. Available export carries acquisition status / imagery / freshness.
{
  const dl = monPage.waitForEvent('download');
  await clickInFilters(monPage, '#exportCsvBtn');
  const header = fs.readFileSync(await (await dl).path(), 'utf8').split(/\r?\n/)[0].split(',');
  results.monCsvHas = ['Acquisition Status', 'Acquisition Last Verified', 'Imagery On File', 'Days Since Last Read', 'Taxable Value'].every(h => header.includes(h));
}
// 6. Property page: Watch & changes with server change history.
const monDetail = await newPage({ viewport: { width: 390, height: 844 } });
await monDetail.goto(BASE_URL.replace('index.html', 'index.html?bidlist=p15') + '#/lands/p15', { waitUntil: 'networkidle' });
await monDetail.waitForTimeout(700);
// The monitor section sits in the phone's closed disclosure; a reader opens it to read it.
await monDetail.evaluate(() => document.querySelectorAll('details.detail-more').forEach(d => { d.open = true; }));
results.monDetailSection = await monDetail.locator('#detailModalInner [data-section="monitor"]').count();
results.monDetailStatus = ((await monDetail.locator('#detailModalInner .monitor-status').textContent()) || '').trim();
results.monDetailHistory = await monDetail.locator('#detailModalInner .change-history li').evaluateAll(els => els.map(e => e.dataset.kind));
results.monDetailNeverSold = await monDetail.locator('#detailModalInner [data-section="monitor"]').evaluate(el => /never as a sale/.test(el.textContent) && !/\bsold\b/i.test(el.textContent.replace(/never as a sale|not a sale/g, '')));
// The section nav is hidden on phones by design (identity.css), and newPage()
// rewrites locator selectors to :visible, so count the pill in the DOM directly.
results.monDetailNavPill = await monDetail.evaluate(() => document.querySelectorAll('#detailModalInner .detail-nav [data-covers~="monitor"]').length);
// 7. Alerts inbox: two alerts, one unread; mark read clears the badge.
await monDetail.evaluate(() => { document.getElementById('detailModal').hidden = true; });
await monDetail.locator('#alertsMenuItem').evaluate(el => el.click());
await monDetail.waitForTimeout(200);
results.monAlertItems = await monDetail.locator('#alertList .alert-item').count();
results.monAlertEmailNotOffered = await monDetail.locator('#notifyNoEmail').count() === 1 && await monDetail.locator('#prefEmailMatches').count() === 0;
await monDetail.click('#alertsMarkRead');
await monDetail.waitForTimeout(200);
results.monAlertsBadgeAfterRead = await monDetail.locator('#alertsUnread').isHidden();
await monDetail.click('#alertsCloseBtn');
// 8. Watchlist modal lists server-detected changes for watched rows.
await gotoVia(monDetail, 'watchlist');   // the phone bar no longer carries Watchlist (2026-10-29)
await monDetail.waitForTimeout(300);
results.monWatchServerChanges = await monDetail.locator('#watchServerChanges li').count();
// 9. Analytics: session_start + property_viewed; a search never sends its text.
await monDetail.goto(BASE_URL.replace('index.html', 'index.html?an=1') + '#/lands', { waitUntil: 'networkidle' });
await monDetail.waitForTimeout(600);
await openSearch(monDetail); await monDetail.fill('#globalSearchInput', 'Manatee');
await monDetail.press('#globalSearchInput', 'Enter');
await monDetail.waitForTimeout(1900);
{
  const evs = await monDetail.evaluate(() => window.__stubProductEvents || []);
  results.monAnalyticsEvents = Array.from(new Set(evs.map(e => e.event))).sort();
  results.monAnalyticsNoText = !JSON.stringify(evs).includes('Manatee');
}
// 9b. Investor usage events (2026-10-05): state / county / map / property /
// acquisition section / acquisition link - names and coarse props only.
{
  await monDetail.evaluate(() => { try { sessionStorage.setItem('tdw_state_switch', JSON.stringify({ from: 'TX', to: 'FL' })); } catch {} });
  await monDetail.goto(BASE_URL.replace('index.html', 'index.html?an=2') + '#/lands/p15', { waitUntil: 'networkidle' });
  // Wait for the deep-linked property's acquisition section itself, then for
  // the event - fixed sleeps raced the slower CI runner (the modal was hidden
  // below before the section had ever been on screen).
  await monDetail.waitForSelector('#detailModalInner [data-section="acquire"]', { timeout: 15000 }).catch(() => {});
  await monDetail.evaluate(() => { const el = document.querySelector((document.getElementById('detailModal').hidden ? '#detailPanel ' : '#detailModalInner ') + '[data-section="acquire"]'); if (el) el.scrollIntoView(); });
  await monDetail.waitForFunction(() => (window.__stubProductEvents || []).some(e => e.event === 'acquisition_section_viewed'), null, { timeout: 10000 }).catch(() => {});
  // Links are followed for real by investors; here the navigation is suppressed
  // after the (capture-phase) analytics listener has seen the click.
  await monDetail.evaluate(() => document.addEventListener('click', e => { if (e.target.closest('a[href]')) e.preventDefault(); }));
  const acqLinks = monDetail.locator('#detailModalInner [data-section="acquire"] a[href^="http"]');
  if (await acqLinks.count()) await acqLinks.first().click();
  await monDetail.evaluate(() => { document.getElementById('detailModal').hidden = true; });
  const cq = monDetail.locator('#countyQuick');
  if (await cq.count()) {
    const opt = await cq.evaluate(el => Array.from(el.options).map(o => o.value).find(v => v && v !== 'ALL'));
    if (opt) await cq.selectOption(opt);
  }
  await monDetail.evaluate(() => { const b = document.querySelector('.nav-item[data-page="map"], .nav-bottom-item[data-page="map"]'); if (b) b.click(); });
  await monDetail.waitForTimeout(400);
  const evs = await monDetail.evaluate(() => window.__stubProductEvents || []);
  const names = new Set(evs.map(e => e.event));
  results.investorEvents = ['state_selected', 'property_viewed', 'acquisition_section_viewed', 'county_selected', 'map_used']
    .filter(n => names.has(n));
  results.investorAcqLinkEvent = evs.some(e => ['application_opened', 'acquisition_instructions_opened', 'acquisition_source_opened'].includes(e.event));
  results.investorEventsNoUrls = !/https?:\/\//.test(JSON.stringify(evs.map(e => e.props || {})));
}
await monDetail.close();
await monPage.close();
// 10. Without migration 024: browser-only saved searches, honest alerts and
// change-history wording, the NEW / CHANGED / NO LONGER MATCHING diff.
const monNone = await newPage({ viewport: { width: 1200, height: 900 } });
monNone.on('pageerror', e => errors.push('pageerror: ' + e.message));
await monNone.addInitScript(() => {
  if (sessionStorage.getItem('mon-seeded')) return;
  sessionStorage.setItem('mon-seeded', '1');
  localStorage.setItem('tdw_saved_searches_v1', JSON.stringify([{ id: 'ss-local-1', name: 'Local Available', state: 'FL', criteria: { ledger: 'laft', available_only: true }, alerts_enabled: false, last_viewed_at: '2026-09-01T00:00:00Z', last_match_ids: ['p15', 'gone-row'] }]));
  localStorage.setItem('tdw_ss_fp_ss-local-1', JSON.stringify({ p15: { f: 'stale-fingerprint', l: '15 Manatee Ln', c: 'Citrus' }, 'gone-row': { f: 'x', l: '9 Gone Rd', c: 'Bay' } }));
});
await monNone.goto(BASE_URL.replace('index.html', 'index.html?monitor=none') + '#/lands/p15', { waitUntil: 'networkidle' });
await monNone.waitForTimeout(700);
results.monNoneHistory = ((await monNone.locator('#detailModalInner [data-changes-for="p15"]').textContent()) || '').trim();
await monNone.evaluate(() => { document.getElementById('detailModal').hidden = true; });
await gotoVia(monNone, 'searches');
await monNone.waitForTimeout(200);
results.monNoneStorage = ((await monNone.locator('#savedSearchStorage').textContent()) || '').trim().slice(0, 30);
results.monNoneCounts = await monNone.locator('.saved-search[data-ss="ss-local-1"] .ss-count').evaluateAll(els => els.map(e => e.textContent.trim()));
results.monNoneRemovedWording = ((await monNone.locator('.saved-search[data-ss="ss-local-1"] .ss-removed').first().textContent()) || '').replace(/\s+/g, ' ').trim();
results.monNoneAlertsToggle = await monNone.locator('[data-ss-alerts]').count();
await monNone.click('[data-ss-seen="ss-local-1"]');
await monNone.waitForTimeout(200);
results.monNoneCountsAfterSeen = await monNone.locator('.saved-search[data-ss="ss-local-1"] .ss-count').evaluateAll(els => els.map(e => e.textContent.trim()));
await monNone.click('#savedSearchesCloseBtn');
await monNone.locator('#alertsMenuItem').evaluate(el => el.click());
await monNone.waitForTimeout(200);
results.monNoneAlerts = await monNone.locator('#alertsUnavailable').count();
await monNone.locator('#alertsCloseBtn').click();
await monNone.click('#hdrHomeBtn');
await monNone.waitForTimeout(300);
results.monNoneRuns = await monNone.locator('#dashRunsUnavailable').count();
await monNone.close();
// 11. Dashboard: latest change-detection run per source.
const monDash = await newPage({ viewport: { width: 1200, height: 900 } });
await monDash.goto(BASE_URL + '?profile=admin#/dashboard', { waitUntil: 'networkidle' });
await monDash.waitForTimeout(700);
results.monDashRuns = await monDash.locator('#dashRunRows .run-row').evaluateAll(els => els.map(e => e.dataset.source + ':' + Array.from(e.querySelectorAll('.dash-row-vals span')).map(x => x.textContent.trim()).join(' / ')));
await monDash.close();

// Storage-optimization sprint: stored imagery is now WebP. A WebP produced by
// scripts/image_storage.py must render in the app page under its own CSP.
{
  const webp = fs.readFileSync(new URL('./python/fixtures/aerial_sample.webp', import.meta.url)).toString('base64');
  const imgPage = await newPage({ viewport: { width: 800, height: 600 } });
  await imgPage.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
  results.webpImageRenders = await imgPage.evaluate(src => new Promise(res => {
    const img = new Image();
    img.onload = () => res(img.naturalWidth + 'x' + img.naturalHeight);
    img.onerror = () => res('error');
    img.src = 'data:image/webp;base64,' + src;
  }), webp);
  await imgPage.close();
}

// --- Collection vs customer publication (2026-10-02) ---
// A source awaiting customer-publication review is collected and synced; its
// rows carry publication_status. Admins always see them, labelled; every user
// sees them in publicationMode "preview"; customers in the default enforced
// mode do not (counted as withheld). Source review is never availability.
{
  const STATE_URL = st => BASE_URL.replace(/index\.html$/, st + '.html');
  async function ledgerFacts(pg) {
    const btn = pg.locator('#expandAllBtn');
    if (await btn.isVisible() && (await btn.getAttribute('data-mode')) === 'expand') { await btn.click(); await pg.waitForTimeout(300); }
    // List facts first: opening a property page adds related cards to the DOM.
    const facts = await pg.evaluate(() => {
      const t = sel => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
      const cards = [...document.querySelectorAll('.prop-card')];
      return {
        cards: cards.length,
        reviewChips: null,
        programs: null,
        pending: t('#ledgerReviewPending'),
        withheld: t('#ledgerWithheld')
      };
    });
    const detail = await cardDetailChips(pg);
    const fromDetail = key => detail.flatMap(d => d[key]);
    facts.reviewChips = fromDetail('review');
    facts.programs = fromDetail('program').sort();
    return facts;
  }
  const adminMi = await newPage({ viewport: { width: 1200, height: 900 } });
  await adminMi.goto(STATE_URL('mi') + '?profile=admin#/lands', { waitUntil: 'networkidle' });
  await adminMi.waitForTimeout(600);
  results.devVisAdminMiLands = await ledgerFacts(adminMi);
  await adminMi.close();

  const adminDetail = await newPage({ viewport: { width: 1200, height: 900 } });
  await adminDetail.goto(STATE_URL('mi') + '?profile=admin#/lands/pmi_dlba1', { waitUntil: 'networkidle' });
  await adminDetail.waitForTimeout(700);
  results.devVisAdminDetail = await adminDetail.evaluate(() => {
    const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
    const txt = m ? m.innerText.replace(/\s+/g, ' ') : '';
    const row = m && m.querySelector('.source-review-row');
    const banner = m && m.querySelector('#sourceReviewBanner');
    return {
      banner: banner ? banner.textContent.replace(/\s+/g, ' ').trim() : null,
      reviewRow: row ? row.textContent.replace(/\s+/g, ' ').trim() : null,
      identifier: txt.includes('99000001.'),
      program: txt.includes('Side Lot For Sale'),
      lastRead: /Last read from the source/.test(txt),
      neverApproved: !/Source publication review: Approved/.test(txt)
    };
  });
  await adminDetail.close();

  const adminDash = await newPage({ viewport: { width: 1200, height: 900 } });
  await adminDash.goto(STATE_URL('mi') + '?profile=admin#/dashboard', { waitUntil: 'networkidle' });
  await adminDash.waitForTimeout(600);
  results.devVisAdminDash = await adminDash.evaluate(() => {
    const panel = document.querySelector('#dashSourceReview');
    if (!panel) return null;
    const row = id => { const e = panel.querySelector(`[data-source-id="${id}"]`); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
    return { mode: (document.querySelector('#dashPublicationMode') || {}).textContent, lots: row('mi_detroit_landbank_lots'), programs: row('mi_detroit_landbank_programs') };
  });
  await adminDash.close();

  const custMi = await newPage({ viewport: { width: 1200, height: 900 } });
  await custMi.goto(STATE_URL('mi') + '#/lands', { waitUntil: 'networkidle' });
  await custMi.waitForTimeout(600);
  results.devVisCustomerMiLands = await ledgerFacts(custMi);
  results.devVisCustomerDashPanel = await custMi.evaluate(() => { location.hash = '#/dashboard'; return !!document.querySelector('#dashSourceReview'); });
  await custMi.close();

  // Customer preview: config.js with publicationMode "preview", default profile.
  const previewCfg = fs.readFileSync(new URL('./config.js', import.meta.url), 'utf8') + '\nwindow.TDW_CONFIG.publicationMode = "preview";\n';
  const prev = await newPage({ viewport: { width: 1200, height: 900 } });
  await prev.route(/\/config\.js(\?|$)/, route => route.fulfill({ status: 200, contentType: 'application/javascript', body: previewCfg }));
  await prev.goto(STATE_URL('sc') + '#/lands', { waitUntil: 'networkidle' });
  await prev.waitForTimeout(600);
  results.devVisPreviewScLands = await ledgerFacts(prev);
  await prev.close();

  // Detroit customer subset (2026-10-03). Fixture: pmi_dlbs1/2 = offered
  // structure + IN the ~50% selection; pmi_dlbs3/4 = offered structure, NOT
  // selected; pmi_dlba1 (Side Lot) / pmi_dlba2 (program) = no structure field.
  const listIds = pg => pg.evaluate(() => (window.__tdwLastRender ? window.__tdwLastRender.rows.map(r => String(r.id)) : []).filter(id => /^pmi_dlb|^pmi_oce|^psc_/.test(id)).sort());
  const detAdmin = await newPage({ viewport: { width: 1200, height: 900 } });
  await detAdmin.goto(STATE_URL('mi') + '?profile=admin#/lands', { waitUntil: 'networkidle' });
  await detAdmin.waitForTimeout(600);
  const detAdminChips = await cardDetailChips(detAdmin);
  results.detroitSubsetAdmin = {
    ids: await listIds(detAdmin),
    reasons: await detAdmin.evaluate(() => Object.fromEntries((window.__tdwLastRender ? window.__tdwLastRender.rows : [])
      .filter(r => /^pmi_dlb/.test(String(r.id))).map(r => [r.id, window.__tdwDetroitSubset.status(r)]).sort())),
    chips: detAdminChips.flatMap(d => d.subset).sort(),
    chipText: (detAdminChips.find(d => d.subsetText.length) || { subsetText: [null] }).subsetText[0],
    note: await detAdmin.evaluate(() => { const e = document.querySelector('#ledgerDetroitSubset'); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }),
    statusesUntouched: await detAdmin.evaluate(() => (window.__tdwLastRender ? window.__tdwLastRender.rows : []).filter(r => /^pmi_dlb/.test(String(r.id))).every(r => r.status === 'active'))
  };
  await detAdmin.close();
  const detPrevCfg = fs.readFileSync(new URL('./config.js', import.meta.url), 'utf8') + '\nwindow.TDW_CONFIG.publicationMode = "preview";\n';
  const detPrev = await newPage({ viewport: { width: 1200, height: 900 } });
  await detPrev.route(/\/config\.js(\?|$)/, route => route.fulfill({ status: 200, contentType: 'application/javascript', body: detPrevCfg }));
  await detPrev.goto(STATE_URL('mi') + '#/lands', { waitUntil: 'networkidle' });
  await detPrev.waitForTimeout(600);
  const detPrevChips = await cardDetailChips(detPrev);
  results.detroitSubsetPreview = {
    ids: await listIds(detPrev),
    note: await detPrev.evaluate(() => { const e = document.querySelector('#ledgerDetroitSubset'); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }),
    reviewChips: detPrevChips.flatMap(d => d.review).length,
    subsetChips: detPrevChips.flatMap(d => d.subset).length
  };
  // Map -> Available, same session: only the customer subset reaches the map.
  await detPrev.evaluate(() => { location.hash = '#/map?ledger=laft&county=Wayne'; });
  await detPrev.waitForTimeout(900);
  results.detroitSubsetPreviewMap = await detPrev.evaluate(() => (window.__tdwMapLastRender ? window.__tdwMapLastRender.rows : [])
    .map(r => String(r.id)).filter(id => /^pmi_dlb/.test(id)).sort());
  await detPrev.close();
  // The JS rule and the Python rule (harvesters/otc/detroit_subset.py) give the
  // same answer for every shared vector.
  const detCases = JSON.parse(fs.readFileSync(new URL('./python/fixtures/detroit_subset_cases.json', import.meta.url), 'utf8'));
  const detVec = await newPage({ viewport: { width: 900, height: 700 } });
  await detVec.goto(STATE_URL('mi') + '?profile=admin#/lands', { waitUntil: 'networkidle' });
  results.detroitSubsetVectors = await detVec.evaluate(cases => {
    const bad = [];
    for (const c of cases) {
      const row = { source_id: c.source_id, parcel: c.parcel, inventory_status_raw: c.inventory_status_raw };
      const got = window.__tdwDetroitSubset.status(row);
      const h = window.__tdwDetroitSubset.fnv1a32(`${c.source_id}|${c.parcel}`);
      if (got !== c.expected || h !== c.hash) bad.push(c.parcel);
    }
    return { cases: cases.length, mismatches: bad };
  }, detCases);
  await detVec.close();
  // AVAILABLE is the default inventory: with no ledger in the URL the List lands
  // on Available where the state has Available rows (FL, LA), Auctions where it
  // has none (WY).
  const landing = async (file) => {
    const pg = await newPage({ viewport: { width: 1200, height: 900 } });
    // The bare URL opens Home (remediation); the List's default ledger is what this checks.
    await pg.goto(BASE_URL.replace(/index\.html$/, file) + '#/list', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(500);
    const out = await pg.evaluate(() => ({
      hash: location.hash,
      activeTab: (() => { const t = document.querySelector('#ledgerTabs .ledger-tab.on'); return t ? t.dataset.ledger : null; })(),
      cards: document.querySelectorAll('.prop-card').length > 0,
      ledgers: [...new Set((window.__tdwLastRender ? window.__tdwLastRender.rows : []).map(r => r.source))]
    }));
    await pg.close();
    return out;
  };
  results.availDefaultLanding = { FL: await landing('index.html'), LA: await landing('la.html'), WY: await landing('wy.html') };
  // Acquisition-path semantics (2026-10-03): Horry SC's county-wide FLC bid-form
  // PDF is the county's process - never "Purchase or apply online", never a
  // property-level purchase link, and still offered as the process document.
  const horry = await newPage({ viewport: { width: 1200, height: 900 } });
  await horry.goto(STATE_URL('sc') + '?profile=admin#/lands/psc_horry1', { waitUntil: 'networkidle' });
  await horry.waitForTimeout(700);
  results.acqPathHorryDetail = await horry.evaluate(() => {
    const m = (document.getElementById('detailModal').hidden ? document.getElementById('detailPanel') : document.getElementById('detailModalInner'));
    const txt = m ? m.innerText.replace(/\s+/g, ' ') : '';
    const pdf = 'https://horrycountysc.gov/media/sinbmsz5/horrycountyflcguidelines.pdf';
    const links = m ? [...m.querySelectorAll('a')].filter(a => a.href === pdf).map(a => a.textContent.replace(/\s+/g, ' ').trim()) : [];
    const modes = m ? [...new Set([...m.querySelectorAll('.acq-mode')].map(e => e.dataset.mode))] : [];
    return {
      modes,
      saysOnline: /Purchase or apply online/.test(txt),
      saysPropertyLink: /Property-level link published by the source|a link the source published for this property/.test(txt),
      saysBid: txt.includes('Bid application required - purchase process not online'),
      pdfLinks: links,
      pathEvidence: /Application form to download \(published by the source\) · source-level/.test(txt)
    };
  });
  await horry.close();

  const custSc = await newPage({ viewport: { width: 1200, height: 900 } });
  await custSc.goto(STATE_URL('sc') + '#/lands', { waitUntil: 'networkidle' });
  await custSc.waitForTimeout(600);
  results.devVisCustomerScLands = await ledgerFacts(custSc);
  await custSc.close();
}

// --- Scale regression (2026-10-02): a 30,000+ row county ---
// ?bigcounty=30000 adds 30,000 SYNTHETIC geocoded Available rows in Wayne MI
// (stub). The List must page them (never 30,000 cards), the table too, search
// must still find one, and the Map must cluster them (never 30,000 pins) with
// every in-view row counted in a cluster or a pin.
{
  const big = await newPage({ viewport: { width: 1300, height: 900 } });
  big.on('pageerror', e => errors.push('pageerror(bigcounty): ' + e.message));
  await big.goto(BASE_URL.replace(/index\.html$/, 'mi.html') + '?profile=admin&bigcounty=30000#/lands', { waitUntil: 'networkidle' });
  await big.waitForFunction(() => document.querySelectorAll('.county-group').length > 0, null, { timeout: 60000 });
  results.scaleListInitial = await big.evaluate(() => ({
    cardsInDocument: document.querySelectorAll('.prop-card').length,
    wayneCount: (document.querySelector('.county-group[data-county="Wayne"] .county-count') || {}).textContent,
    groupMore: (document.querySelector('.county-group[data-county="Wayne"] .group-more') || {}).textContent,
    tableRows: document.querySelectorAll('#dataTableBody tr:not(.table-more-row)').length,
    tableMore: (document.getElementById('tableMoreBtn') || {}).textContent,
    domUnder15k: document.getElementsByTagName('*').length < 15000
  }));
  // Open the group the way a reader does: the summary click records the
  // county as expanded, so a render triggered by a background ledger page
  // arriving keeps it open (setting .open directly was undone by such a
  // render under load, 2026-10-10, and the Show-next button then stayed
  // hidden).
  if (!(await big.evaluate(() => document.querySelector('.county-group[data-county="Wayne"]').open))) await big.click('.county-group[data-county="Wayne"] > summary');
  await big.waitForSelector('.county-group[data-county="Wayne"] .group-more', { state: 'visible', timeout: 15000 });
  await big.click('.county-group[data-county="Wayne"] .group-more');
  results.scaleListAfterMore = await big.evaluate(() => ({
    cards: document.querySelectorAll('.county-group[data-county="Wayne"] .prop-card').length,
    groupMore: (document.querySelector('.county-group[data-county="Wayne"] .group-more') || {}).textContent
  }));
  await openSearch(big); await big.fill('#globalSearchInput', '90012345');
await big.press('#globalSearchInput', 'Enter');
  await big.waitForTimeout(700);
  results.scaleSearch = await big.evaluate(() => [...document.querySelectorAll('.prop-card .prop-parcel-line, .prop-card')].length > 0 && document.querySelectorAll('.prop-card').length);
  await openSearch(big); await big.fill('#globalSearchInput', '');
await big.press('#globalSearchInput', 'Enter');
  await big.waitForTimeout(500);
  await big.evaluate(() => { location.hash = '#/map'; });
  await big.waitForTimeout(1200);
  await big.selectOption('#mapCountySelect', 'Wayne');
  await big.waitForTimeout(1500);
  results.scaleMapCounty = await big.evaluate(() => {
    const c = document.getElementById('exploreMapCanvas');
    const clusters = [...c.querySelectorAll('.pin-cluster')];
    const sum = clusters.reduce((a, g) => a + Number(g.dataset.count), 0);
    const pins = c.querySelectorAll('.map-pin').length;
    const strip = document.getElementById('exploreStrip');
    return { mode: c.dataset.pinMode, inView: Number(c.dataset.pinsInView), everyRowCounted: sum + pins === Number(c.dataset.pinsInView),
      nodesUnder500: clusters.length + pins < 500, strip: strip ? strip.dataset.listed + '/' + strip.dataset.total : null,
      stripCards: document.querySelectorAll('.strip-card').length };
  });
  await big.click('#exploreMapCanvas .pin-cluster');
  await big.waitForTimeout(1200);
  results.scaleMapClusterZoom = await big.evaluate(() => {
    const c = document.getElementById('exploreMapCanvas');
    return { fewerInView: Number(c.dataset.pinsInView) < 30001, back: (document.getElementById('exploreZoomOut') || {}).textContent };
  });
  await big.close();
}

// --- Available price honesty (2026-10-05, Citrus 2024-0075TD) ---
// An opening bid is never called the purchase price; a county purchase
// statement is shown with its valid-through date and flagged once expired.
{
  const pp = await newPage({ viewport: { width: 1000, height: 800 } });
  await pp.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await pp.waitForFunction(() => typeof window.__tdwPriceWording === 'function', null, { timeout: 30000 });
  results.priceWording = await pp.evaluate(() => {
    const base = { source: 'laft', state: 'FL', county: 'Citrus', parcel: '1', bid: 2606.7 };
    const w = p => { const r = window.__tdwPriceWording(p); return { label: r.label, partial: r.partial, note: r.note, total: r.statement ? r.statement.total : null, expired: r.statement ? r.statement.expired : null, gap: r.gaps.find(g => /purchase total|statement/.test(g)) || null }; };
    return {
      openingBid: w({ ...base, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID' }),
      fixed: w({ ...base, purchase_amount: 1500, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' }),
      expiredStatement: w({ ...base, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID', otc_provenance: { purchase_statement: { total_due: 27689.42, valid_through: '2026-08-31', document_url: 'https://example.invalid/statement.pdf' } } }),
      currentStatement: w({ ...base, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID', otc_provenance: { purchase_statement: { total_due: 27689.42, valid_through: '2099-12-31' } } })
    };
  });
  await pp.close();
}

// --- Available amount semantics + acquisition cost (2026-10-05) ---
// One synthetic row per case, rendered through the real renderers
// (window.__tdwCardHtml / __tdwAcquireBlockHtml) - the customer's markup.
{
  const fl54 = JSON.parse(fs.readFileSync(new URL('./python/fixtures/fl_available_partial_rows.json', import.meta.url), 'utf8'));
  const sp = await newPage({ viewport: { width: 1100, height: 900 } });
  await sp.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await sp.waitForFunction(() => typeof window.__tdwAmountInfo === 'function' && typeof window.__tdwAcquireBlockHtml === 'function', null, { timeout: 30000 });
  results.amountSemantics = await sp.evaluate((fl54) => {
    const txt = html => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;left:-9999px;width:900px'; d.innerHTML = html; document.body.appendChild(d); const t = d.innerText.replace(/\s+/g, ' ').trim(); d.remove(); return t; };
    const base = { source: 'laft', state: 'FL', county: 'Citrus', parcel: '1', case_no: '2024-0075TD', status: 'active', inventory_type: 'POST_SALE_FIXED_PRICE' };
    const ai = p => window.__tdwAmountInfo(p);
    // textContent, not innerText: the price note now lives in an info bubble, which is hidden until opened.
    const card = p => { const d = document.createElement('div'); d.innerHTML = window.__tdwCardHtml(p).replace(/></g, '> <'); return (d.textContent || '').replace(/\s+/g, ' ').trim(); };
    const block = p => txt(window.__tdwAcquireBlockHtml(p));
    const out = {};
    // 13 + 1: every one of the 54 production rows' (county, source, kind).
    out.fl54 = fl54.groups.map(g => {
      const p = { ...base, county: g.county, source_id: g.source_id, bid: 2606.7, purchase_amount: 2606.7, purchase_amount_kind: g.kind };
      const i = ai(p); const c = card(p);
      return { county: g.county, state: i.state, label: i.label, current: i.current, cardSaysPurchasePrice: /purchase price/i.test(c), cardSaysNotPriceToBuy: /Not the price to buy now/i.test(c) };
    });
    out.fl54Total = fl54.groups.reduce((s, g) => s + g.n, 0);
    // 2: minimum bid (Orange kind; Horry's own 'MINIMUM BID' column).
    out.minimum = ai({ ...base, county: 'Orange', source_id: 'fl_laft_orange', bid: 900, purchase_amount: 900, purchase_amount_kind: 'MINIMUM_PURCHASE_AMOUNT' }).label;
    out.horryColumn = ai({ ...base, state: 'SC', county: 'Horry', source_id: 'sc_horry_forfeited_land', bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'OPENING_BID', otc_provenance: { amount: "column 'MINIMUM BID' = OPENING_BID" } }).label;
    // 3 / 4: the Citrus case - opening bid 2607, clerk total 27,689.42 valid through 2026-08-31 (expired).
    const citrus = { ...base, source_id: 'fl_laft_pioneer', bid: 2607, purchase_amount: 2607, purchase_amount_kind: 'OPENING_BID',
      otc_provenance: { purchase_statement: { total_due: 27689.42, valid_through: '2026-08-31', document_url: 'https://example.invalid/lol.pdf', observed_on: '2026-09-29', publisher: 'Citrus County Clerk of the Circuit Court and Comptroller' } } };
    const ci = ai(citrus); const cc = card(citrus); const cb = block(citrus);
    out.citrusExpired = { state: ci.state, label: ci.label, value: ci.value, display: ci.display, current: ci.current,
      cardShowsExpired: /Total due\s*Expired/i.test(cc), cardShows27689AsHeadline: /Total due from purchaser/i.test(cc), cardExpiredNote: /Last clerk statement \$27,689\.42, valid through Aug 31, 2026 - that date has passed\. Request an updated statement from the clerk\./i.test(cc),
      blockOpeningBid: /Opening bid \$2,607\.00/.test(cb), blockOfficialExpired: /Official clerk total Expired Last statement \$27,689\.42, valid through Aug 31, 2026/.test(cb),
      blockSource: /Source: Citrus County Clerk of the Circuit Court and Comptroller · read Sep 29, 2026/.test(cb) };
    // 5: the same statement with a future valid-through date is current.
    const cur = { ...citrus, otc_provenance: { purchase_statement: { ...citrus.otc_provenance.purchase_statement, valid_through: '2099-12-31' } } };
    const cu = ai(cur); const cub = block(cur);
    out.citrusCurrent = { state: cu.state, label: cu.label, value: cu.value, current: cu.current,
      card: /Total due from purchaser \$27,689/i.test(card(cur)), block: /Official clerk total \$27,689\.42 Valid if received by Dec 31, 2099/.test(cub),
      // 12: provenance stays attached to the clerk-derived amount.
      provenance: /Source: Citrus County Clerk of the Circuit Court and Comptroller · read Sep 29, 2026/.test(cub) && /Clerk statement →/.test(cub) };
    // 6: an earlier statement is historical, never current.
    const hist = { ...cur, otc_provenance: { ...cur.otc_provenance, purchase_statement_history: [{ total_due: 26900.11, valid_through: '2026-08-31', observed_on: '2026-08-01' }] } };
    const hb = block(hist);
    out.history = { count: ai(hist).history, current: ai(hist).value, line: /Earlier statements \(historical\) \$26,900\.11 · valid through Aug 31, 2026 · read Aug 1, 2026 \(historical - not current\)/.test(hb) };
    // 7: assessed / taxable value never under a price label; no tax figure invented from a value.
    const valued = { ...base, source_id: 'fl_laft_pioneer', bid: 2607, purchase_amount: 2607, purchase_amount_kind: 'OPENING_BID', assessed: 50000, taxable_value: 40000, market: 61000 };
    const vb = block(valued);
    out.values = { headline: ai(valued).value, taxNotOnFile: /Known tax obligation Not on file/.test(vb), never40000AsTax: !/Known tax obligation \$40,000/.test(vb), never50000AsPrice: !/(Opening bid|Price|Purchase price) \$50,000/.test(vb) };
    const unpub = { ...base, source_id: 'fl_laft_pdfs', bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED', assessed: 50000 };
    out.unpublishedWithValue = { label: ai(unpub).label, display: ai(unpub).display, value: ai(unpub).value };
    // 8: a certificate amount is never a property price.
    out.certificate = window.__tdwAmountShort({ source: 'certificate', state: 'FL', county: 'Bay', bid: 1234 }).label;
    // 9 + double counting: only the clerk's ADDED items count; application fees,
    // deposits, delinquent taxes and certificates (inside the opening bid) never do.
    const comps = { ...base, source_id: 'fl_laft_pioneer', bid: 2606.7, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID',
      otc_provenance: { purchase_statement: { total_due: 22916.7, valid_through: '2026-08-31', components: { interest: 100, omitted_taxes: 20000, doc_stamps: 200, recording_fees: 10, delinquent_taxes: 999, certificates: 888, application_fee: 75, deposit: 500 } } } };
    const b = window.__tdwCostBreakdown(comps);
    out.noDoubleCount = { known: b.known, complete: b.knownComplete, additions: b.additions.map(a => a.key + '=' + a.amount), officialState: b.officialState, official: b.official, headlineIsNotKnown: ai(comps).value !== b.known };
    const partialComps = window.__tdwCostBreakdown({ ...comps, otc_provenance: { purchase_statement: { total_due: 1, valid_through: '2026-08-31', components: { interest: 100 } } } });
    out.partialKnown = { known: partialComps.known, complete: partialComps.knownComplete };
    const plain = window.__tdwCostBreakdown({ ...base, source_id: 'fl_laft_pioneer', bid: 2606.7, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID' });
    const pb = block({ ...base, source_id: 'fl_laft_pioneer', bid: 2606.7, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID' });
    out.noData = { known: plain.known, knownAdditions: plain.additions.filter(a => a.amount !== null).length, cannotCalc: /Known amount Cannot be calculated/.test(pb), included: /Already inside the opening bid \(F\.S\. 197\.502\(6\)\)/.test(pb),
      noYearCount: !/two years|2 years|two-year/i.test(pb), officialNotOnFile: /Official clerk total Not on file/.test(pb), neverPurchasePrice: !/purchase price/i.test(pb) };
    // Two-year logic is never applied outside Florida's statute, nor to non-partial kinds.
    out.additionsScope = {
      sc: window.__tdwCostBreakdown({ ...base, state: 'SC', county: 'Horry', source_id: 'sc_horry_forfeited_land', bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'OPENING_BID' }).additions.length,
      realtdm: window.__tdwCostBreakdown({ ...base, county: 'Polk', source_id: 'fl_laft_realtdm', bid: 4774.04, purchase_amount: 4774.04, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' }).additions.length
    };
    // Other sources: named for what they are.
    out.otherSources = {
      realtdm: ai({ ...base, county: 'Polk', source_id: 'fl_laft_realtdm', bid: 4774.04, purchase_amount: 4774.04, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' }).label,
      putnam: ai({ ...base, county: 'Putnam', source_id: 'fl_laft_html', bid: 800, purchase_amount: 800, purchase_amount_kind: 'ESTIMATED_PURCHASE_PRICE' }).label,
      tx: ai({ source: 'laft', state: 'TX', county: 'Liberty', source_id: 'tx_lgbs', bid: 900, min_bid: 900, purchase_amount: null, purchase_amount_kind: null }).label,
      ok: ai({ source: 'laft', state: 'OK', county: 'Oklahoma', source_id: 'ok_oklahoma_county_owned', bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED', otc_provenance: { amount: "column 'Suggested Initial Bid Amount' = PUBLISHED_AMOUNT_KIND_UNSPECIFIED" } }).note,
      mi: ai({ source: 'laft', state: 'MI', county: 'Wayne', source_id: 'mi_detroit_landbank_lots', bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED' }).display
    };
    // Forms: a Duval-style verified process with the clerk's request form (PDF).
    const duval = { ...base, county: 'Duval', source_id: 'fl_laft_pioneer', bid: 3100, purchase_amount: 3100, purchase_amount_kind: 'OPENING_BID',
      purchase_path_type: 'phone_mail', purchase_path_scope: 'source', purchase_path_observed_on: '2026-10-01', purchase_path_evidence: 'county FAQ',
      otc_provenance: { purchase_evidence_url: 'https://www.duvalclerk.example/faq.pdf', purchase_evidence_title: 'LANDS AVAILABLE FOR TAXES - Frequently Asked Questions',
        acquisition: { mode: 'application', application_url: 'https://www.duvalclerk.example/request-form.pdf', office: 'Duval County Clerk - Tax Deeds', email: 'ask@example.invalid',
          steps: ['Complete the Statement Request for Lands Available form (at a minimum your name, phone number, the Tax Deed number and the real estate number)', 'Submit it by e-mail', 'The Clerk calculates the purchase amount on a purchase statement'] } } };
    const forms = window.__tdwAcquisitionForms(duval);
    const db = block(duval);
    out.forms = { list: forms.map(f => [f.name, f.requirement, f.channel, f.url]), shown: /What form do I need\? Statement request form → Required by the county's published steps/i.test(db),
      statementRequest: /Current Lands Available statement Request from the clerk/.test(db), applicationLinkKept: window.__tdwAcquireBlockHtml(duval).includes('https://www.duvalclerk.example/request-form.pdf'),
      onlyRowUrls: forms.every(f => ['https://www.duvalclerk.example/request-form.pdf'].includes(f.url)) };
    // A published form whose steps do not say it is needed is not called required.
    out.formNotRequired = window.__tdwAcquisitionForms({ ...duval, otc_provenance: { ...duval.otc_provenance, acquisition: { ...duval.otc_provenance.acquisition, steps: ['Call the Tax Deed Division'] } } }).map(f => f.requirement);
    // 10: no verified path - honest fallback, no fabricated link.
    const nopath = { ...base, county: 'Gadsden', source_id: 'fl_laft_html', bid: 2000, purchase_amount: 2000, purchase_amount_kind: 'OPENING_BID', list_url: 'https://example.invalid/gadsden-list' };
    const npHtml = window.__tdwAcquireBlockHtml(nopath);
    out.noPath = { notYet: /Acquisition path Not yet verified/.test(txt(npHtml)), cta: npHtml.includes('acq-cta'), hrefs: [...npHtml.matchAll(/href="([^"]+)"/g)].map(m => m[1]) };
    // 11: an application / bid-form source is never "Buy now".
    const horry = { source: 'laft', state: 'SC', county: 'Horry', source_id: 'sc_horry_forfeited_land', bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'OPENING_BID',
      purchase_url: 'https://horrycountysc.gov/media/sinbmsz5/horrycountyflcguidelines.pdf', purchase_url_kind: 'bid_form', purchase_path_type: 'application_download', purchase_path_scope: 'source', purchase_path_observed_on: '2026-10-02',
      otc_provenance: { amount: "column 'MINIMUM BID' = OPENING_BID" } };
    const hh = window.__tdwAcquireBlockHtml(horry) + window.__tdwCardHtml(horry);
    out.horryNotBuyNow = { buyNow: /buy now|buy online|purchase online/i.test(txt(hh)), purchaseFor: /purchase for \$|available for \$/i.test(txt(hh)), bidForm: /Download bid form/.test(txt(hh)) };
    // ---- Every state / source type, from the source-aware terms table.
    const row = (st, county, sid, extra) => ({ source: 'laft', state: st, county, source_id: sid, parcel: '1', case_no: 'X-1', status: 'active', ...extra });
    // The card's own headline label / figure, read from its markup.
    const headline = p => { const d = document.createElement('div'); d.innerHTML = window.__tdwCardHtml(p); const l = d.querySelector('.card-price .card-stat-label'); const v = d.querySelector('.card-price .card-stat-val'); return [l ? l.textContent.trim() : null, v ? v.textContent.trim() : null]; };
    const sem = p => { const i = ai(p); const b = block(p); return { state: i.state, label: i.label, value: i.value, display: i.display || null, current: i.current,
      headline: headline(p), basis: (b.match(/How the price is set (.+?) Source wording/) || [])[1] || null }; };
    const la = row('LA', 'East Baton Rouge', 'la_ebr_adjudicated', { bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED', assessed: 50000, market: 52000, inventory_type: 'ADJUDICATED_PROPERTY' });
    const lab = block(la);
    out.louisiana = { ...sem(la), advancedCosts: /Application \/ advanced costs Advanced costs, per parcel, paid by certified check or money order/.test(lab),
      notInPrice: /The source says these are not part of the purchase price - shown separately, never added to it\./.test(lab), assessedNeverPrice: !/(Price|Purchase price|Opening bid|Minimum bid) \$50,000/.test(lab) };
    const tx = row('TX', 'Liberty', 'tx_lgbs', { bid: 900, min_bid: 900, purchase_amount: null, purchase_amount_kind: null });
    const txg = row('TX', 'Galveston', 'tx_lgbs', { bid: 4451.95, min_bid: 4451.95, purchase_amount: null, purchase_amount_kind: null });
    const txgb = block(txg);
    out.texas = { liberty: sem(tx), galveston: sem(txg), deposit: /Deposit Bid deposit of at least 5% of the total amount of your bids/.test(txgb),
      depositSeparate: /A deposit requirement - shown separately, never added to a price\./.test(txgb), depositNotAdded: !/Known amount/.test(txgb) };
    const side = row('MI', 'Wayne', 'mi_detroit_landbank_lots', { bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED', inventory_status_raw: 'Side Lot For Sale' });
    const nbh = { ...side, inventory_status_raw: 'Neighborhood Lot For Sale' };
    const mkt = { ...side, inventory_status_raw: 'Marketed Lot For Sale' };
    out.michigan = { side: sem(side), sideDated: /Published program price \$100\.00 DLBA Vacant Land Policy \(Oct 2023\)/.test(block(side)), neighborhood: sem(nbh), marketed: sem(mkt),
      oceana: sem(row('MI', 'Oceana', 'mi_oceana_landbank', { bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED' })) };
    const gt = row('SC', 'Georgetown', 'sc_georgetown_forfeited_land', { bid: 3200, purchase_amount: 3200, purchase_amount_kind: 'OPENING_BID' });
    const gtb = block(gt);
    out.southCarolina = { georgetown: sem(gt), totalAfterDecision: /Official total due Not on file Stated by the county after the Forfeited Land Commission's Committee decides/.test(gtb),
      noStatementRequest: !/Request from the office/.test(gtb), noAdditions: !/Added on top/.test(gtb),
      horry: sem(row('SC', 'Horry', 'sc_horry_forfeited_land', { bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'OPENING_BID', otc_provenance: { amount: "column 'MINIMUM BID' = OPENING_BID" } })) };
    out.otherStates = {
      mo: sem(row('MO', 'St. Louis City', 'mo_stl_lra_inventory', { bid: 0, purchase_amount: null, purchase_amount_kind: 'NOT_PUBLISHED' })),
      ok: sem(row('OK', 'Oklahoma', 'ok_oklahoma_county_owned', { bid: 1500, purchase_amount: 1500, purchase_amount_kind: 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED', otc_provenance: { amount: "column 'Suggested Initial Bid Amount' = PUBLISHED_AMOUNT_KIND_UNSPECIFIED" } })),
      pa: sem(row('PA', 'Fayette', 'pa_fayette_repository', { bid: 700, purchase_amount: 700, purchase_amount_kind: 'OPENING_BID', otc_provenance: { amount: "column 'Min. Bid' = OPENING_BID" } })),
      mn: sem(row('MN', 'Ramsey', 'mn_ramsey_tax_forfeit', { bid: 9000, purchase_amount: 9000, purchase_amount_kind: 'OPENING_BID', otc_provenance: { amount: "attribute 'MinimumBid' = OPENING_BID" } })),
      realtdm: sem(row('FL', 'Polk', 'fl_laft_realtdm', { bid: 4774.04, purchase_amount: 4774.04, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' })),
      putnam: sem(row('FL', 'Putnam', 'fl_laft_html', { bid: 800, purchase_amount: 800, purchase_amount_kind: 'ESTIMATED_PURCHASE_PRICE' }))
    };
    // A source with no terms: kind wording only, no additions, no calculation.
    const unk = row('ZZ', 'Nowhere', 'zz_unknown_source', { bid: 1234, purchase_amount: 1234, purchase_amount_kind: 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED' });
    out.unknownSemantics = { ...sem(unk), noAdditions: !/Added on top|Known amount/.test(block(unk)) };
    const fixedNoTerms = row('ZZ', 'Nowhere', 'zz_unknown_source', { bid: 5000, purchase_amount: 5000, purchase_amount_kind: 'FIXED_PURCHASE_PRICE' });
    out.publishedPriceNoTerms = sem(fixedNoTerms);
    // Florida opening bid + a known additional tax amount (from a statement's components).
    const flTax = { ...base, source_id: 'fl_laft_pioneer', bid: 2606.7, purchase_amount: 2606.7, purchase_amount_kind: 'OPENING_BID',
      otc_provenance: { purchase_statement: { total_due: 27689.42, valid_through: '2099-12-31', components: { omitted_taxes: 24010.98 } } } };
    const ftb = block(flTax);
    out.flKnownTax = { tax: /Known tax obligation \$24,010\.98/.test(ftb), partialKnown: /Known amount so far \(calculated, incomplete\) \$26,617\.68/.test(ftb), officialSeparate: /Official total due \$27,689\.42/.test(ftb) };
    return out;
  }, fl54);
  await sp.close();
}

// ============================================================
// Paid beta (2026-10-05): access / entitlement / plan / billing. Production
// has no migration 027 yet, so the default (no ?entitlement=) path is the
// approval record exactly as before - every other check in this file runs on
// it. These checks exercise the 027 path through the stub's my_entitlement().
// ============================================================
{
  const STATE_URL = st => BASE_URL.replace(/index\.html$/, st + '.html');
  const baseCfg = fs.readFileSync(new URL('./config.js', import.meta.url), 'utf8');
  const prevCfg = baseCfg + '\nwindow.TDW_CONFIG.publicationMode = "preview";\n';
  const billCfg = prevCfg + 'window.TDW_CONFIG.billing = { enabled: true, planName: "Paid beta - monthly", priceDisplay: "TEST PRICE / month" };\n';
  const billIncompleteCfg = prevCfg + 'window.TDW_CONFIG.billing = { enabled: true, planName: "", priceDisplay: "" };\n';
  const cfgPage = async (cfg, url, init) => {
    const pg = await newPage({ viewport: { width: 1200, height: 900 } });
    pg.on('pageerror', e => errors.push('pageerror: ' + e.message));
    if (init) await pg.addInitScript(init);
    await pg.route(/\/config\.js(\?|$)/, r => r.fulfill({ status: 200, contentType: 'application/javascript', body: cfg }));
    await pg.goto(url, { waitUntil: 'networkidle' });
    await pg.waitForTimeout(700);
    return pg;
  };
  const shown = pg => pg.evaluate(() => (window.__tdwLastRender ? window.__tdwLastRender.rows.map(r => String(r.id)) : []).sort());
  const screens = pg => pg.evaluate(() => ({ app: !document.getElementById('app').hidden, pending: !document.getElementById('pendingGate').hidden,
    plan: !document.getElementById('planGate').hidden, auth: !document.getElementById('authGate').hidden }));
  const vis = pg => pg.evaluate(() => {
    const f = window.__tdwVisibility;
    const row = (pub, sid) => ({ id: 'x', source: 'laft', publication_status: pub, source_id: sid, parcel: '1' });
    return { approvedPaidBeta: f(row('APPROVED', 'la_ebr_adjudicated')), approvedNotPaidBeta: f(row('APPROVED', 'wy_albany_tax_sale')),
      grandfathered: f(row('APPROVED_GRANDFATHERED', 'fl_laft_pioneer')), undecided: f(row(null, 'fl_realauction')),
      unreviewed: f(row('UNREVIEWED', 'mo_stl_lra_inventory')), blocked: f(row('BLOCKED', 'tx_mvba')) };
  });
  const menuBilling = async pg => {
    await pg.click('#accountBtn'); await pg.waitForTimeout(100);
    await pg.click('#qmProfile'); await pg.waitForSelector('#pageProfile:not([hidden])');
    await pg.click('#pfTab-plan'); await pg.waitForTimeout(150);
    await pg.click('#billingBtnMenu'); await pg.waitForTimeout(150);
    return pg.evaluate(() => [...document.querySelectorAll('#billingList .billing-row')].map(r => r.querySelector('dt').textContent + ': ' + r.querySelector('dd').textContent.replace(/\s+/g, ' ').trim().replace(/[A-Z][a-z]{2} \d{1,2}, \d{4}/g, '<date>')));
  };

  // 1. Today's production path (no 027): the approval record decides; an
  //    approved account is a tester and sees the preview inventory.
  const legacy = await cfgPage(prevCfg, BASE_URL + '#/list');
  results.paidLegacyAccess = await legacy.evaluate(() => { const a = window.__tdwAccess(); return [a.role, a.state, a.source, a.scope]; });
  results.paidLegacyVisibility = await vis(legacy);
  results.paidLegacyBilling = await menuBilling(legacy);
  await legacy.close();

  // 2. Tester entitlement (027 applied): identical preview inventory, labelled.
  const tester = await cfgPage(prevCfg, STATE_URL('sc') + '?entitlement=tester#/lands');
  results.paidTesterAccess = await tester.evaluate(() => { const a = window.__tdwAccess(); return [a.role, a.state, a.source, a.scope]; });
  results.paidTesterScLands = await shown(tester);
  results.paidTesterReviewChips = (await cardDetailChips(tester)).flatMap(d => d.review);
  results.paidTesterVisibility = await vis(tester);
  await tester.close();

  // 3. Paying customer - even with the tester preview switched on, a
  //    customer sees the paid-beta sources only.
  const paidLa = await cfgPage(prevCfg, STATE_URL('la') + '?entitlement=customer#/lands');
  results.paidCustomerAccess = await paidLa.evaluate(() => { const a = window.__tdwAccess(); return [a.role, a.state, a.source, a.scope, a.paidBetaSources.length]; });
  results.paidCustomerLaShown = await shown(paidLa);
  results.paidCustomerVisibility = await vis(paidLa);
  results.paidCustomerBilling = await menuBilling(paidLa);
  results.paidCustomerPortalButton = await paidLa.locator('#billingPortalBtn').count();
  await paidLa.close();
  const paidScL = await cfgPage(prevCfg, STATE_URL('sc') + '?entitlement=customer#/lands');
  results.paidCustomerScLands = { shown: await shown(paidScL), chips: await paidScL.locator('.prop-card .source-review-chip').count() };
  await paidScL.close();
  const paidScA = await cfgPage(prevCfg, STATE_URL('sc') + '?entitlement=customer#/auctions');
  results.paidCustomerScAuctions = await shown(paidScA);
  await paidScA.close();
  const paidFl = await cfgPage(prevCfg, BASE_URL + '?entitlement=customer#/auctions');
  results.paidCustomerFlShown = (await shown(paidFl)).length;
  await paidFl.close();
  const manual = await cfgPage(prevCfg, STATE_URL('la') + '?entitlement=manual#/lands');
  results.paidManualCustomer = { access: await manual.evaluate(() => window.__tdwAccess().scope), shown: await shown(manual) };
  await manual.close();
  const grace = await cfgPage(billCfg, STATE_URL('la') + '?entitlement=grace&billingfn=ok#/lands');
  results.paidGraceBilling = await menuBilling(grace);
  await grace.click('#billingPortalBtn'); await grace.waitForTimeout(200);
  results.paidGracePortal = await grace.evaluate(() => ({ calls: window.__stubBillingCalls, redirects: window.__tdwBillingRedirects }));
  await grace.close();
  const canc = await cfgPage(prevCfg, STATE_URL('la') + '?entitlement=cancelling#/lands');
  results.paidCancellingBilling = await menuBilling(canc);
  await canc.close();

  // 4. No access, billing switched off (today's config): pending screen, no checkout.
  const offPg = await cfgPage(prevCfg, BASE_URL + '?entitlement=inactive#/list');
  results.paidInactiveBillingOff = await screens(offPg);
  await offPg.close();

  // 5. No access, billing on: the plan screen; Subscribe asks the server for
  //    a checkout and sends nothing that could set a price or an account.
  const planPg = await cfgPage(billCfg, BASE_URL + '?entitlement=inactive&billingfn=ok#/list');
  results.paidPlanScreens = await screens(planPg);
  results.paidPlanCard = ((await planPg.locator('#planCard').textContent()) || '').replace(/\s+/g, ' ').trim();
  results.paidPlanRowsLoaded = await planPg.evaluate(() => (window.__tdwLastRender ? window.__tdwLastRender.rows.length : 0));
  await planPg.click('#planSubscribeBtn'); await planPg.waitForTimeout(300);
  results.paidCheckoutCall = await planPg.evaluate(() => ({ calls: window.__stubBillingCalls, redirects: window.__tdwBillingRedirects }));
  await planPg.close();
  const downPg = await cfgPage(billCfg, BASE_URL + '?entitlement=inactive&billingfn=down#/list');
  await downPg.click('#planSubscribeBtn'); await downPg.waitForTimeout(300);
  results.paidCheckoutUnavailable = ((await downPg.locator('#planMsg').textContent()) || '').trim();
  await downPg.close();
  const incPg = await cfgPage(billIncompleteCfg, BASE_URL + '?entitlement=inactive#/list');
  results.paidPlanIncomplete = { subscribe: await incPg.locator('#planSubscribeBtn').count(), text: ((await incPg.locator('#planUnconfigured').textContent()) || '').replace(/\s+/g, ' ').trim() };
  await incPg.close();

  // 6. Payment failed beyond grace / cancelled: plan screen with the reason.
  const failPg = await cfgPage(billCfg, BASE_URL + '?entitlement=payment_failed#/list');
  results.paidPaymentFailed = { screens: await screens(failPg), state: await failPg.locator('#planState').getAttribute('data-state'),
    text: ((await failPg.locator('#planState').textContent()) || '').trim(), manage: await failPg.locator('#planManageBtn').count() };
  await failPg.close();
  const cancPg = await cfgPage(billCfg, BASE_URL + '?entitlement=cancelled#/list');
  results.paidCancelled = { app: (await screens(cancPg)).app, text: ((await cancPg.locator('#planState').textContent()) || '').trim() };
  await cancPg.close();

  // 7. Back from Stripe: the redirect alone never opens the app ...
  const noHook = await cfgPage(billCfg, BASE_URL + '?entitlement=inactive#/billing?checkout=success', () => { window.__tdwEntitlementPollMs = 50; });
  await noHook.waitForTimeout(400);
  results.paidRedirectAloneNoAccess = { app: (await screens(noHook)).app, plan: (await screens(noHook)).plan };
  await noHook.close();
  // ... the app opens once the SERVER reports the subscription (webhook landed).
  const hook = await cfgPage(billCfg, BASE_URL + '?entitlement=activating#/billing?checkout=success', () => { window.__tdwEntitlementPollMs = 50; });
  await hook.waitForTimeout(800);
  results.paidActivatedAfterWebhook = { app: (await screens(hook)).app, billingOpen: await hook.locator('#billingModal').isVisible(),
    role: await hook.evaluate(() => window.__tdwAccess().role) };
  await hook.close();

  // 8. Support: account, billing, data / source and technical topics.
  const sup = await cfgPage(prevCfg, BASE_URL + '#/list');
  await sup.click('#accountBtn'); await sup.waitForTimeout(100);
  await sup.click('#qmHelp'); await sup.waitForSelector('#pageHelp:not([hidden])');
  await sup.click('#helpTopicBtn'); await sup.waitForTimeout(150);
  results.paidSupportTopics = await sup.locator('#supportBody .support-topic').evaluateAll(els => els.map(e => e.dataset.topic));
  results.paidSupportUnconfigured = await sup.locator('#supportUnconfigured').isVisible();
  await sup.close();

  // 9. Legal pages are reachable and say what is not configured yet.
  results.paidLegalPages = {};
  for (const f of ['terms', 'privacy', 'acceptable-use', 'source-disclaimer']) {
    const lp = await cfgPage(baseCfg, BASE_URL.replace(/index\.html$/, f + '.html'));
    results.paidLegalPages[f] = { h1: ((await lp.locator('h1').textContent()) || '').trim(), unconfigured: await lp.locator('#legalUnconfigured').isVisible(),
      missing: await lp.evaluate(() => document.documentElement.getAttribute('data-legal-missing')) };
    await lp.close();
  }
  const legalCfg = baseCfg + '\nwindow.TDW_CONFIG.legal = { operatorName: "Fixture Operator LLC", governingLaw: "Fixture law", effectiveDate: "2026-10-05", contactEmail: "fixture@example.com" };\nwindow.TDW_CONFIG.billing = { priceDisplay: "TEST PRICE / month" };\n';
  const lpc = await cfgPage(legalCfg, BASE_URL.replace(/index\.html$/, 'terms.html'));
  results.paidLegalConfigured = { unconfigured: await lpc.locator('#legalUnconfigured').isVisible(), operator: ((await lpc.locator('[data-legal="operatorName"]').first().textContent()) || '').trim(),
    contactHref: await lpc.locator('[data-legal="contactEmail"] a').first().getAttribute('href') };
  await lpc.close();
  const authLinks = await cfgPage(baseCfg, BASE_URL + '?authtest=1');
  // 2026-12-10: the sign-in card's legal line moved into the signed-out page's footer (Legal column).
  results.paidAuthLegalLinks = await authLinks.locator('#landingFooter .sf-legal a').evaluateAll(els => els.map(e => e.getAttribute('href')));
  await authLinks.close();

  // 10. Admin: who can use the product and why.
  const ADMIN_URL = BASE_URL.replace(/index\.html$/, 'admin.html') + '?stubauth=1';
  const adm = await newPage({ viewport: { width: 1200, height: 900 } });
  await adm.goto(BASE_URL + '?stubauth=1#/auctions', { waitUntil: 'networkidle' });
  await adm.fill('#email', 'admin@example.com'); await adm.fill('#password', 'fixture-admin-pass');
  await adm.click('#signInBtn'); await adm.waitForTimeout(700);
  await adm.goto(ADMIN_URL + '&entitlement=admin', { waitUntil: 'networkidle' }); await adm.waitForTimeout(700);
  results.paidAdminNoEmailBeforeReveal = !/@/.test((await adm.locator('#adminShell').textContent()) || '');
  await adm.click('#adminTabs [data-tab="people"]');
  await adm.click('#adminCustomersShow'); await adm.waitForTimeout(150);
  results.paidAdminCustomers = {
    status: ((await adm.locator('#adminCustomersStatus').textContent()) || '').trim(),
    rows: await adm.locator('#adminCustomersList tbody tr').evaluateAll(trs => trs.map(t => [t.dataset.role, t.dataset.state, t.children[5] ? t.children[5].textContent.trim() : ''].join('|')))
  };
  await adm.goto(ADMIN_URL, { waitUntil: 'networkidle' }); await adm.waitForTimeout(700);
  results.paidAdminCustomersLegacy = ((await adm.locator('#adminCustomersStatus').textContent()) || '').trim();
  await adm.close();
}

// ---- Parcel boundary over the live aerial (2026-10-20, migration 034) -----
// Deterministic fixture geometry from tests/vendor/supabase-stub.js only, behind
// ?boundary=<mode>. Live imagery is switched on for these pages (the fixture
// config switches it off) and USGS answers with a 1x1 PNG, never the real host.
{
  const BPNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const boundaryPage = async (query, hash, vp, early) => {
    const pg = await newPage({ viewport: vp || { width: 1280, height: 900 } });
    pg.on('pageerror', e => errors.push('boundary pageerror: ' + e.message));
    const usgs = [];
    await pg.route('**/config.js', async route => {
      const r = await route.fetch(); const body = (await r.text()).replace('naipLiveImagery: false', 'naipLiveImagery: true');
      await route.fulfill({ response: r, body });
    });
    await pg.route('https://imagery.nationalmap.gov/**', route => { usgs.push(route.request().url()); return route.fulfill({ status: 200, contentType: 'image/png', body: BPNG }); });
    await pg.goto(BASE_URL + (query ? '?' + query : '') + hash, { waitUntil: early ? 'domcontentloaded' : 'networkidle' });
    await pg.waitForTimeout(early ? 150 : 400);
    return { pg, usgs };
  };
  const hostState = pg => pg.evaluate(() => {
    const h = document.querySelector('.detail-hero-photo.naip-live') || document.querySelector('#detailModalInner .naip-live, #detailPanel .naip-live');
    if (!h) return { host: false };
    const img = h.querySelector('img.naip-live-img');
    const src = img ? (img.getAttribute('src') || img.dataset.naipSrc || '') : '';
    const bb = (src.match(/bbox=([^&]+)/) || [])[1];
    const c = bb ? bb.split(',').map(Number) : null;
    const path = h.querySelector('.parcel-boundary .pb-line');
    return { host: true, pid: h.dataset.boundaryPid || null,
      outline: !!path, rings: path ? (path.getAttribute('d').match(/Z/g) || []).length : 0,
      attrib: (h.querySelector('.pb-attrib') || {}).textContent || null,
      state: (h.querySelector('.pb-state') || {}).textContent || null,
      bboxCenter: c ? [Number(((c[0] + c[2]) / 2).toFixed(3)), Number(((c[1] + c[3]) / 2).toFixed(3))] : null,
      fitted: !!c && Math.abs((c[2] - c[0]) - 0.0012) > 1e-6,
      label: h.getAttribute('aria-label') || null,
      credit: (() => { const c = h.nextElementSibling; if (!c || !c.matches('[data-pb-credit]')) return null;
        return { text: c.textContent.replace(/\s+/g, ' ').trim(), links: [...c.querySelectorAll('a')].map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('rel')]) }; })() };
  });
  // Verified boundary: outline drawn, attribution shown, aerial re-centred on the parcel.
  let r = await boundaryPage('boundary=ok', '#/auctions/p5');
  results.boundaryOk = await hostState(r.pg);
  results.boundaryFreshnessOk = await r.pg.evaluate(() => (document.querySelector('[data-pb-credit] .pb-credit-fresh') || {}).textContent || '');
  // The property page asks for its own outline (p5); since 2026-10-22 the list's
  // cards behind it ask only for the ids in the outline-id read (every fixture row
  // with coordinates in this mode: p5, p12). Each id is asked at most once.
  results.boundaryOkCalls = await r.pg.evaluate(() => { const c = window.__stubBoundaryCalls || []; return { ids: [...new Set(c)].sort(), once: new Set(c).size === c.length }; });
  results.boundaryOkUsgsFitted = r.usgs.some(u => /bbox=/.test(u) && !/bbox=-82\.045.*,26\.935/.test(u));
  await r.pg.close();
  // The caption names how the outline was matched.
  const matchTitle = pg => pg.evaluate(() => ((document.querySelector('.detail-hero-photo.has-boundary .photo-caption') || {}).title || '').replace(/^.*?, (matched[^.]*)\..*$/, '$1'));
  r = await boundaryPage('boundary=fl', '#/auctions/p5');
  results.boundaryMatchExact = await matchTitle(r.pg);
  await r.pg.close();
  r = await boundaryPage('boundary=fl&boundarymatch=listing', '#/auctions/p5');
  results.boundaryMatchListing = await matchTitle(r.pg);
  await r.pg.close();
  // A stored aerial (production: 62 of 64 outlined properties): the outline is
  // still asked for; when one exists the image becomes the live aerial fitted
  // to the parcel and the outline is drawn. No outline: the stored photo stays
  // and no aerial is requested. Live aerial fails: the stored photo comes back.
  const storedState = pg => pg.evaluate(() => {
    const h = document.querySelector('.detail-hero-photo');
    if (!h) return { host: false };
    const img = h.querySelector('img');
    return { live: h.classList.contains('naip-live'), outline: !!h.querySelector('.parcel-boundary .pb-line'),
      credit: !!(h.nextElementSibling && h.nextElementSibling.matches('[data-pb-credit]')),
      storedImage: !!img && (img.getAttribute('src') || '').startsWith('data:image/svg+xml'), imagery: h.dataset.imagery || null };
  });
  r = await boundaryPage('boundary=ok&storedphoto=1', '#/auctions/p5');
  results.boundaryStoredPhoto = await storedState(r.pg);
  results.boundaryStoredPhotoFitted = r.usgs.some(u => /bbox=/.test(u));
  await r.pg.close();
  r = await boundaryPage('boundary=none&storedphoto=1', '#/auctions/p5');
  results.boundaryStoredPhotoNone = await storedState(r.pg);
  // Only the detail hero is asked about (800x600). List cards that happen to be in
  // view at this size also request a 400x300 aerial by design, so they are not counted.
  results.boundaryStoredPhotoNoneRequests = r.usgs.filter(u => /size=800(%2C|,)600/.test(u)).length;
  await r.pg.close();
  {
    const pg = await newPage({ viewport: { width: 1280, height: 900 } });
    pg.on('pageerror', e => errors.push('boundary pageerror: ' + e.message));
    await pg.route('**/config.js', async route => {
      const rr = await route.fetch(); await route.fulfill({ response: rr, body: (await rr.text()).replace('naipLiveImagery: false', 'naipLiveImagery: true') });
    });
    await pg.route('https://imagery.nationalmap.gov/**', route => route.fulfill({ status: 500, body: '' }));
    await pg.goto(BASE_URL + '?boundary=ok&storedphoto=1#/auctions/p5', { waitUntil: 'networkidle' });
    // Two orders are both correct: the hero tries the live aerial itself and
    // hands the stored photo back (data-imagery="stored"), or another element
    // on the page already failed for this location, so the hero never tries
    // (the failure is remembered per page). Wait for either; then require the
    // stored photo, no live image, no outline, no credit, and that a failed
    // attempt for p5's own location really happened.
    const p5Failed = () => !!(window.__tdwNaipFailed && window.__tdwNaipFailed.has('26.934200,-82.045400'));
    await pg.waitForFunction(new Function('return (' + p5Failed.toString() + ')() && !!document.querySelector(".detail-hero-photo");'), null, { timeout: 5000 }).catch(() => {});
    await pg.waitForTimeout(300);
    const st = await storedState(pg);
    const failedHere = await pg.evaluate(new Function('return (' + p5Failed.toString() + ')();'));
    results.boundaryStoredPhotoLiveFails = { live: st.live, outline: st.outline, credit: st.credit, storedImage: st.storedImage,
      fellBack: st.imagery === 'stored' || (st.imagery === null && failedHere) };
    await pg.close();
  }
  r = await boundaryPage('boundary=norefresh', '#/auctions/p5');
  results.boundaryFreshnessNone = await r.pg.evaluate(() => (document.querySelector('[data-pb-credit] .pb-credit-fresh') || {}).textContent || '');
  await r.pg.close();
  // No boundary: aerial unchanged, no outline, no message.
  r = await boundaryPage('boundary=none', '#/auctions/p5');
  results.boundaryNone = await hostState(r.pg);
  await r.pg.close();
  // Not deployed (no knob): PGRST202 is quiet, the aerial stays.
  r = await boundaryPage('', '#/auctions/p5');
  results.boundaryNotDeployed = await hostState(r.pg);
  await r.pg.close();
  // Unauthorized (server says not display-permitted): withheld, fails closed.
  r = await boundaryPage('boundary=unauth', '#/auctions/p5');
  results.boundaryUnauthorized = await hostState(r.pg);
  await r.pg.close();
  // Invalid geometry (open ring): refused, nothing drawn, aerial unchanged.
  r = await boundaryPage('boundary=invalid', '#/auctions/p5');
  results.boundaryInvalid = await hostState(r.pg);
  await r.pg.close();
  // MultiPolygon with a hole and a second component: three rings, all drawn.
  r = await boundaryPage('boundary=multi', '#/auctions/p5');
  results.boundaryMulti = await hostState(r.pg);
  await r.pg.close();
  // API error: map preserved, Retry shown, Retry asks again.
  r = await boundaryPage('boundary=error', '#/auctions/p5');
  results.boundaryError = await hostState(r.pg);
  const callsBefore = await r.pg.evaluate(() => (window.__stubBoundaryCalls || []).length);
  await r.pg.evaluate(() => document.querySelector('.pb-retry') && document.querySelector('.pb-retry').click());
  await r.pg.waitForTimeout(400);
  results.boundaryErrorRetried = (await r.pg.evaluate(() => (window.__stubBoundaryCalls || []).length)) > callsBefore;
  results.boundaryErrorStillShown = await hostState(r.pg).then(s => s.state);
  await r.pg.close();
  // Pending: the aerial is shown at once; the outline arrives later and draws.
  r = await boundaryPage('boundary=ok&boundarydelay=900', '#/auctions/p5', null, true);
  // Wait for the aerial host to exist (the deep-linked detail opens after the
  // list loads), then read it: the 900 ms answer has not arrived yet.
  await r.pg.waitForSelector('.detail-hero-photo.naip-live', { timeout: 4000 }).catch(() => {});
  results.boundaryPendingBefore = await hostState(r.pg).then(s => ({ host: s.host, outline: s.outline }));
  await r.pg.waitForTimeout(1400);
  results.boundaryPendingAfter = await hostState(r.pg).then(s => ({ outline: s.outline }));
  await r.pg.close();
  // Stale: p5's slow answer arrives after the user has moved on to p12. The
  // p12 host must show p12's own geometry, never p5's.
  // The host is removed before the slow answer arrives (as a closed or
  // re-rendered detail would): the late answer must draw nothing.
  r = await boundaryPage('boundary=ok&boundarydelay=2600', '#/auctions/p5', null, true);
  await r.pg.waitForSelector('.detail-hero-photo.naip-live', { timeout: 4000 }).catch(() => {});
  await r.pg.waitForTimeout(900);   // the page redraws once when the county's sale rules arrive (2026-12-15)
  await r.pg.evaluate(() => document.querySelectorAll('.naip-live').forEach(h => h.remove()));
  await r.pg.waitForTimeout(2600);
  // Cards in the list behind it draw their own outlines (2026-10-22); only the
  // removed property-page host matters here.
  results.boundaryStaleSwitch = await r.pg.evaluate(() => [...document.querySelectorAll('.parcel-boundary')].filter(n => !n.closest('.prop-card-photo')).length === 0);
  await r.pg.close();
  // Florida DOR-shaped attribution: credit and change notice, no licence link.
  r = await boundaryPage('boundary=fl', '#/auctions/p5');
  results.boundaryFl = await hostState(r.pg);
  await r.pg.close();
  // A licence named without its link is refused (fails closed), nothing drawn.
  r = await boundaryPage('boundary=nolicencelink', '#/auctions/p5');
  results.boundaryNoLicenceLink = await hostState(r.pg).then(s => ({ outline: s.outline, credit: s.credit }));
  await r.pg.close();
  // Cards (2026-10-22, TEST_OBSOLETE: "cards never ask for a boundary"): a list
  // page reads the outline ids once and asks only for those properties. With
  // no outline ids, a list page costs no boundary request.
  r = await boundaryPage('boundary=none', '#/auctions');
  results.boundaryListNoCalls = await r.pg.evaluate(() => (window.__stubBoundaryCalls || []).length);
  results.cardOutlineIdReads = await r.pg.evaluate(() => window.__stubBoundaryIdReads || 0);
  await r.pg.close();
  // The table not deployed: no id read succeeds, no card asks, nothing breaks.
  r = await boundaryPage('', '#/auctions');
  results.cardOutlineNotDeployed = await r.pg.evaluate(() => ({ calls: (window.__stubBoundaryCalls || []).length,
    outlines: document.querySelectorAll('.prop-card-photo .parcel-boundary').length }));
  await r.pg.close();
  // Only the listed property's card asks, and its card draws the outline with
  // the short credit on the picture and the full credit in the photo bubble.
  // Outlines load lazily (2026-10-26): a card asks only once it nears the
  // screen, so the reader scrolls each outlined card into view first.
  const cardOutlineState = pg => pg.evaluate(async () => {
    document.querySelectorAll('details').forEach(d => { d.open = true; });
    for (const h of document.querySelectorAll('.prop-card [data-boundary-pid]')) { h.scrollIntoView({ block: 'center' }); await new Promise(r => setTimeout(r, 150)); }
    return new Promise(res => setTimeout(() => {
      const cards = [...document.querySelectorAll('.prop-card')];
      const withOutline = cards.filter(c => c.querySelector('.prop-card-photo .parcel-boundary .pb-line'));
      const c = withOutline[0];
      const ph = c && c.querySelector('.prop-card-photo');
      const credit = ph && ph.querySelector('.ib-pop [data-pb-credit]');
      res({ calls: (window.__stubBoundaryCalls || []).slice().sort(),
        outlineCards: withOutline.map(x => (x.querySelector('[data-pid]') || {}).dataset ? x.querySelector('[data-pid]').dataset.pid : null),
        attrib: ph ? (ph.querySelector('.pb-attrib') || {}).textContent || null : null,
        creditInBubble: !!credit,
        creditLinks: credit ? [...credit.querySelectorAll('a')].map(a => a.textContent) : [],
        creditBelowPhoto: !!(ph && ph.nextElementSibling && ph.nextElementSibling.matches('[data-pb-credit]')),
        noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth });
    }, 1200));
  });
  r = await boundaryPage('boundary=ok&boundaryids=p5', '#/auctions');
  results.cardOutlineOnlyListed = await cardOutlineState(r.pg);
  await r.pg.close();
  // Lazy: on a phone the outlined card starts below the screen, so the list
  // asks for nothing until the reader scrolls to it.
  r = await boundaryPage('boundary=ok&boundaryids=p5', '#/auctions', { width: 390, height: 844 });
  results.cardOutlineLazy = await r.pg.evaluate(async () => {
    const host = document.querySelector('.prop-card [data-boundary-pid="p5"]');
    const below = !!host && host.getBoundingClientRect().top > window.innerHeight + 300;
    const before = (window.__stubBoundaryCalls || []).length;
    if (host) host.scrollIntoView({ block: 'center' });
    await new Promise(r => setTimeout(r, 1200));
    return { below, before, after: (window.__stubBoundaryCalls || []).length };
  });
  await r.pg.close();
  // Phone: the photo bubble opens upward, unclipped, and carries the full credit.
  r = await boundaryPage('boundary=ok&boundaryids=p5', '#/auctions', { width: 390, height: 844 });
  results.cardOutlinePhone = await cardOutlineState(r.pg).then(s => ({ outlineCards: s.outlineCards, creditInBubble: s.creditInBubble, noPageOverflow: s.noPageOverflow }));
  const bubbleBtn = r.pg.locator('.prop-card:has(.parcel-boundary) .pc-info .ib-btn').first();
  // Centred, clear of the sticky header and the bottom navigation bar; the tap
  // is dispatched to the button itself (a mouse hover would open the bubble
  // before the click lands, which a touch screen never does).
  await bubbleBtn.evaluate(e => e.scrollIntoView({ block: 'center' }));
  await r.pg.waitForTimeout(200);
  await bubbleBtn.dispatchEvent('click');
  await r.pg.waitForTimeout(300);
  results.cardOutlineBubbleOpen = await r.pg.evaluate(() => {
    const ph = document.querySelector('.prop-card-photo.has-boundary');
    const pop = ph && ph.querySelector('.pc-info .ib-pop');
    if (!pop) return null;
    const b = pop.getBoundingClientRect(), pb = ph.getBoundingClientRect();
    return { shown: getComputedStyle(pop).display === 'block' && b.height > 0,
      opensUpward: b.bottom <= pb.bottom + 1,
      unclipped: getComputedStyle(ph).overflow === 'visible',
      inViewport: b.top >= 0 && b.left >= 0 && b.right <= window.innerWidth + 1,
      saysOutline: /Parcel outline: FIXTURE Utah/.test(pop.textContent),
      captionIsText: (() => { const c = pop.querySelector('.photo-caption'); return !c || getComputedStyle(c).position === 'static'; })(),
      // The open bubble never covers its own button.
      buttonClear: (() => { const btn = ph.querySelector('.pc-info .ib-btn'); const r2 = btn.getBoundingClientRect();
        const hit = document.elementFromPoint(r2.left + r2.width / 2, r2.top + r2.height / 2); return !!hit && btn.contains(hit); })() };
  });
  await r.pg.close();
  // Layout: outline and attribution stay inside the aerial box at tablet and phone widths.
  for (const [tag, vp] of [['desktop', { width: 1280, height: 900 }], ['tablet', { width: 768, height: 1000 }], ['phone', { width: 390, height: 844 }]]) {
    r = await boundaryPage('boundary=ok', '#/auctions/p5', vp);
    results['boundaryLayout_' + tag] = await r.pg.evaluate(() => {
      const h = document.querySelector('.detail-hero-photo.naip-live'); if (!h) return null;
      const hb = h.getBoundingClientRect(), a = h.querySelector('.pb-attrib'), sv = h.querySelector('.parcel-boundary');
      const ab = a ? a.getBoundingClientRect() : null, sb = sv ? sv.getBoundingClientRect() : null;
      return { overlayFills: !!sb && Math.abs(sb.width - hb.width) < 1 && Math.abs(sb.height - hb.height) < 1,
        attribInside: !!ab && ab.left >= hb.left - 1 && ab.right <= hb.right + 1 && ab.top >= hb.top - 1 && ab.bottom <= hb.bottom + 1,
        // The outline sits inside the visible aerial box (no edge cropped away).
        outlineInside: !!sv && (() => { const pl = sv.querySelector('.pb-line').getBoundingClientRect();
          return pl.left >= hb.left - 1 && pl.right <= hb.right + 1 && pl.top >= hb.top - 1 && pl.bottom <= hb.bottom + 1; })(),
        // The caption and the attribution strip never overlap.
        captionClearsAttrib: !h.querySelector('.photo-caption') || !a || (() => { const c = h.querySelector('.photo-caption').getBoundingClientRect();
          return c.right <= ab.left + 0.5 || ab.right <= c.left + 0.5 || c.bottom <= ab.top + 0.5 || ab.bottom <= c.top + 0.5; })(),
        creditBelow: (() => { const c = h.nextElementSibling; if (!c || !c.matches('[data-pb-credit]')) return false;
          const cb = c.getBoundingClientRect(); return cb.top >= hb.bottom - 1 && cb.width > 0 && c.scrollWidth <= c.clientWidth + 1; })(),
        noPageOverflow: document.documentElement.scrollWidth <= window.innerWidth };
    });
    await r.pg.close();
  }
}


// Research index (2026-11-10, replaces the one "Research" group of
// 2026-10-25): every research section below How to acquire is its own closed
// block (details.detail-fold) inside div.detail-index, with a one-line
// summary; a section-nav jump opens the block it lands in. Nothing is removed.
{
  for (const [tag, vp] of [['phone', { width: 390, height: 844 }], ['desktop', { width: 1280, height: 900 }]]) {
    const pg = await newPage({ viewport: vp });
    await pg.addInitScript(() => { window.__suiteKeepResearchClosed = true; });
    pg.on('pageerror', e => errors.push('research group pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/lands/p3', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(600);
    results['researchGroup_' + tag] = await pg.evaluate(() => {
      const host = document.querySelector('#detailModal:not([hidden]) #detailModalInner') || document.getElementById('detailPanel');
      const g = host && host.querySelector('.detail-index');
      if (!g) return null;
      const folds = [...g.querySelectorAll(':scope > details.detail-fold')];
      const inside = [...g.querySelectorAll('[data-section]')].map(x => x.dataset.section);
      const acquire = host.querySelector('[data-section="acquire"]');
      return { closed: folds.length > 0 && folds.every(d => !d.open), title: g.querySelector('.detail-index-title').textContent,
        acquireOutside: !!acquire && !g.contains(acquire) && !!(acquire.compareDocumentPosition(g) & Node.DOCUMENT_POSITION_FOLLOWING),
        moneyOutside: !g.contains(host.querySelector('[data-section="money"]')),
        holds: ['risk', 'map', 'truth', 'sources', 'provenance'].every(id => inside.includes(id)) };
    });
    const jumped = await pg.evaluate(() => {
      const host = document.querySelector('#detailModal:not([hidden]) #detailModalInner') || document.getElementById('detailPanel');
      const b = host && host.querySelector('.detail-nav button[data-covers~="risk"]');
      if (!b) return null; b.click();
      return host.querySelector('[data-section="risk"]').closest('details.detail-fold').open;
    });
    results['researchGroupJumpOpens_' + tag] = jumped;
    await pg.close();
  }
}


// Sale-day strip + popups that fit the screen (2026-10-26, the owner's phone
// report): on Auctions the sale days are the first thing, always open and
// scrolled sideways - never a fold; the Look menu, the ledger question and the
// card price note open fully inside a phone screen.
{
  for (const [tag, vp] of [['phone', { width: 360, height: 800 }], ['desktop', { width: 1280, height: 900 }]]) {
    const pg = await newPage({ viewport: vp });
    pg.on('pageerror', e => errors.push('sale strip pageerror: ' + e.message));
    await pg.goto(BASE_URL + '#/auctions', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(500);
    const inView = sel => pg.evaluate(s => { const el = document.querySelector(s); if (!el) return null; const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= 0 && r.right <= document.documentElement.clientWidth; }, sel);
    const head = await pg.evaluate(() => {
      const strip = document.getElementById('saleStrip');
      const head = strip && strip.closest('.ledger-head');
      return { strip: !!strip, first: !!head && head.firstElementChild === strip, inFold: !!(strip && strip.closest('details')),
        calendarFold: [...document.querySelectorAll('#main details > summary')].some(x => /calendar/i.test(x.textContent)),
        days: strip ? Number(strip.dataset.days) : 0, chips: strip ? strip.querySelectorAll('.ss-day').length : 0,
        selected: strip ? strip.querySelectorAll('.ss-day[aria-selected="true"]').length : 0,
        scrolls: strip ? getComputedStyle(strip.querySelector('.ss-scroll')).overflowX : null };
    });
    await pg.click('#saleStrip .ss-day:nth-child(2)');
    await pg.waitForTimeout(250);
    const picked = await pg.evaluate(() => ({ date: document.getElementById('upcomingSales').dataset.date,
      chip: document.querySelector('#saleStrip .ss-day[aria-selected="true"]').dataset.date, events: document.querySelectorAll('#upcomingSales .cc-event').length }));
    await pg.click('#saleStrip .ss-go');
    await pg.waitForTimeout(700);
    const jumped = await pg.evaluate(d => { const t = document.querySelector(`#main .date-divider[data-date="${d}"]`); if (!t) return null; const top = t.getBoundingClientRect().top; return top >= 40 && top < 200; }, picked.date);
    await pg.click('.ib-btn[data-ledger-question="auction"]');
    await pg.waitForTimeout(150);
    const question = await inView('.ib.open > .ib-pop');
    await pg.keyboard.press('Escape');
    // Below 768px the Look choice lives on Profile & settings > Account
    // (2026-12-09); wider, it is the header's own Look menu. Either must open on screen.
    const lookInHeader = await pg.locator('#lookBtn').isVisible();
    const backHash = await pg.evaluate(() => location.hash);
    if (lookInHeader) { await pg.click('#lookBtn'); await pg.waitForTimeout(150); }
    else { await pg.click('#accountBtn'); await pg.waitForTimeout(150); await pg.click('#qmProfile'); await pg.waitForTimeout(500); }
    const look = await inView(lookInHeader ? '#lookMenu' : '#lookMenuInAccount');
    if (lookInHeader) await pg.click('#lookBtn'); else await pg.evaluate(h => { location.hash = h; }, backHash);
    await pg.evaluate(() => { location.hash = '#/lands'; });
    await pg.waitForTimeout(700);
    const pb = pg.locator('#main .card-price-info .ib-btn').first();
    await pb.scrollIntoViewIfNeeded();
    await pb.click();
    await pg.waitForTimeout(200);
    const price = await pg.evaluate(() => { const p = document.querySelector('.card-price-info .ib.open > .ib-pop'); if (!p) return null;
      const r = p.getBoundingClientRect(), c = p.closest('.prop-card').getBoundingClientRect();
      return { insideCard: r.left >= c.left && r.right <= c.right, insideScreen: r.left >= 0 && r.right <= document.documentElement.clientWidth, inFlow: getComputedStyle(p).position === 'static' }; });
    results['saleStrip_' + tag] = { head, pickedSecond: picked.date === picked.chip && picked.events > 0, jumped, question, look, price,
      noOverflow: await pg.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth) };
    await pg.close();
  }
}

// Merged look (owner's request 2026-10-27): Available draws with Terrain,
// Auctions with Tactile, Liens & Certificates with Merged's own slips; the
// Look button keeps saying Merged, and only one module's stage shows.
{
  const pg = await newPage({ viewport: { width: 390, height: 844 } });
  pg.on('pageerror', e => errors.push('merged look pageerror: ' + e.message));
  await pg.goto(BASE_URL + '?look=merged#/lands', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  const snap = () => pg.evaluate(() => { const r = document.documentElement.dataset;
    return { look: r.look, drawn: r.experienceReady, stage: document.getElementById('xpStage').dataset.xp || null,
      button: document.querySelector('#lookBtn .look-name').textContent, mainHidden: getComputedStyle(document.getElementById('main')).display === 'none' }; });
  const out = {};
  for (const [k, hash] of [['lands', '#/lands'], ['auctions', '#/auctions'], ['certificates', '#/certificates'], ['landsAgain', '#/lands']]) {
    await pg.evaluate(h => { location.hash = h; }, hash);
    await pg.waitForTimeout(1200);
    out[k] = await snap();
  }
  await pg.evaluate(() => localStorage.removeItem('tdw_experience_v1'));
  results.mergedLookPerLedger = out;
  await pg.close();
}
// Merged -> Auctions deck (2026-10-28, owner: "you should be able to slide
// them ... it's very glitchy"): Next / a swipe / a picked lot swap only the
// top placard (the rail and lot grid stay the same nodes), a short drag is
// neither a move nor a flip, and rows arriving later do not replay the
// entrance animation. Six extra lots on one sale day (window.__stubExtraRows).
{
  const d = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  const extra = Array.from({ length: 6 }, (_, i) => ({ id: 'dk' + i, source: 'auction', state: 'FL', county: 'Leon', case_no: 'DK-' + i, parcel: '99' + i, address: (i + 1) + ' Deck St', bid: 1000 + i * 100, status: 'active', sale_date: d, ledger_type: 'auctions', url_auction: 'https://leon.realtaxdeed.com/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=' + d, url_auction_kind: 'sale', last_seen_at: new Date().toISOString(), updated_at: new Date().toISOString(), lien_level: 'unscreened', publication_status: 'APPROVED' }));
  const pg = await newPage({ viewport: { width: 390, height: 844 } });
  pg.on('pageerror', e => errors.push('deck pageerror: ' + e.message));
  await pg.addInitScript(r => { window.__stubExtraRows = r; }, extra);
  await pg.goto(BASE_URL + '?look=merged#/auctions', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(2500);
  const st = () => pg.evaluate(() => ({ pager: (document.querySelector('.xpt-pager') || {}).textContent.replace(/\s+/g, ' ').trim(), top: (document.querySelector('.xpt-deck .xpt-placard') || { dataset: {} }).dataset.pid, flipped: !!document.querySelector('.xpt-deck .xpt-placard.flipped'), miniOn: (document.querySelector('.xpt-mini.on') || { dataset: {} }).dataset.pid }));
  await pg.evaluate(dd => { document.querySelector(`.xpt-day[data-day="${dd}"]`).click(); }, d);
  await pg.waitForTimeout(900);
  await pg.evaluate(() => { window.__deckRail = document.querySelector('.xpt-rail'); window.__deckGrid = document.querySelector('.xpt-lot-grid'); });
  const out = {};
  out.day = await st();
  await pg.click('#xpStage [data-xa="next"]'); await pg.waitForTimeout(800);
  out.next = await st();
  out.sameNodes = await pg.evaluate(() => document.querySelector('.xpt-rail') === window.__deckRail && document.querySelector('.xpt-lot-grid') === window.__deckGrid);
  const box = await pg.locator('.xpt-deck .xpt-placard').boundingBox();
  const drag = async (x0, dx) => { await pg.mouse.move(x0, box.y + 200); await pg.mouse.down(); for (let i = 1; i <= 10; i++) await pg.mouse.move(x0 + dx * i / 10, box.y + 202); await pg.mouse.up(); await pg.waitForTimeout(900); };
  await drag(box.x + box.width * 0.8, -180); out.swipeLeft = await st();
  await drag(box.x + 40, 180); out.swipeRight = await st();
  await drag(box.x + 100, 25); out.shortDrag = await st();
  await pg.click('.xpt-deck .xpt-placard .face.front'); await pg.waitForTimeout(800); out.tap = await st();
  await pg.click('.xpt-deck .xpt-placard .back-head'); await pg.waitForTimeout(800);
  await pg.click('.xpt-mini[data-pid="dk4"]'); await pg.waitForTimeout(800); out.pick = await st();
  out.sameNodesAfterAll = await pg.evaluate(() => document.querySelector('.xpt-rail') === window.__deckRail);
  await pg.evaluate(() => { const l = window.__tdwLastRender; window.dispatchEvent(new CustomEvent('tdw:rendered', { detail: { ...l, rows: l.rows.slice(0, -1) } })); });
  await pg.waitForTimeout(300);
  out.noReplayOnMoreRows = await pg.evaluate(() => !document.querySelector('#xpStage .xpt').classList.contains('xpt-enter'));
  await pg.evaluate(() => localStorage.removeItem('tdw_experience_v1'));
  results.mergedAuctionDeck = out;
  await pg.close();
}
// Two looks only (owner's decision 2026-10-28): the menu offers Classic and
// Merged; an old "tactile" / "terrain" link or stored choice reads Classic.
{
  const pg = await newPage({ viewport: { width: 390, height: 844 } });
  pg.on('pageerror', e => errors.push('two looks pageerror: ' + e.message));
  await pg.goto(BASE_URL + '?look=tactile#/lands', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(1500);
  results.lookMenuTwoOnly = await pg.evaluate(() => ({ items: [...document.querySelectorAll('#lookMenu [data-look]')].map(b => b.dataset.look),
    linked: document.documentElement.dataset.look, button: document.querySelector('#lookBtn .look-name').textContent }));
  await pg.evaluate(() => localStorage.setItem('tdw_experience_v1', 'terrain'));
  await pg.reload({ waitUntil: 'networkidle' });
  await pg.waitForTimeout(1500);
  results.lookStoredTerrainReadsClassic = await pg.evaluate(() => document.documentElement.dataset.look);
  await pg.evaluate(() => localStorage.removeItem('tdw_experience_v1'));
  await pg.close();
}

// One fact, one place + the sticky "Now showing" county bar (2026-10-27,
// owner's option B). On Available, in every look, ONE bar under the site
// header names the county in view; its list is the only place per-county
// counts appear, county heads carry no number, no county pill row is drawn,
// and the title count (#listCount) is the one "properties in view" number.
{
  const countyBar = async (look, w, h) => {
    const pg = await newPage({ viewport: { width: w, height: h } });
    pg.on('pageerror', e => errors.push('county bar pageerror: ' + e.message));
    await pg.goto(BASE_URL + '?look=' + look + '#/lands', { waitUntil: 'networkidle' });
    await pg.waitForTimeout(2500);
    const scope = look === 'classic' ? '#main' : '#xpStage';
    const first = await pg.evaluate(scope => {
      const vis = el => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const bar = document.getElementById('countyNowBar');
      const heads = [...document.querySelectorAll(scope + ' [data-county-head]')];
      // The county's NAME (2026-11-10: a Merged county head also carries a Buyer's Guide link for that county).
      const headText = hd => (hd.querySelector('.xt-story-t') || (hd.matches('details') ? hd.querySelector(':scope > summary') : hd) || hd).textContent.replace(/\s+/g, ' ').trim();
      const count = (document.getElementById('listCount') || {}).textContent || '';
      // noRepeatViewCount: the title count is the only visible element whose whole text is that number.
      const sameNumber = [...document.querySelectorAll('body *')].filter(el => !el.children.length && vis(el) && el.textContent.trim() === count && !el.closest('#countyNowBar, ol, .wp')).length; // step numbers in a how-to-acquire list are not counts
      return { visible: vis(bar), inScope: !!bar && !!bar.closest(scope),
        eyebrow: bar ? bar.querySelector('.cnb-eyebrow').textContent.replace(/\s+/g, ' ').trim() : null,
        name: bar ? bar.querySelector('[data-cnb-name]').textContent.trim() : null,
        heads: heads.map(headText), headsNoDigits: heads.every(hd => !/\d/.test(headText(hd))),
        noSidewaysPills: ![...document.querySelectorAll('nav.xt-chips, .county-chips')].some(vis),
        stepTargets: !!bar && [...bar.querySelectorAll('.cnb-step')].every(b => b.getBoundingClientRect().width >= 44 && b.getBoundingClientRect().height >= 44 && !!b.getAttribute('aria-label')),
        noRepeatViewCount: sameNumber === 1,
        noOverflow: document.documentElement.scrollWidth <= document.documentElement.clientWidth };
    }, scope);
    await pg.click('#countyNowBar .cnb-next');
    await pg.waitForTimeout(1300);
    const next = await pg.evaluate(scope => { const hk = window.__tdwCountyNowBar(); const bar = document.getElementById('countyNowBar');
      const hd = document.querySelector(`${scope} [data-county-head="${CSS.escape(hk.county)}"]`);
      const r = hd && hd.getBoundingClientRect(), b = bar.getBoundingClientRect();
      return { county: hk.county, headUnderBar: !!r && r.top >= b.bottom - 6 && r.top < b.bottom + 80, barStuck: b.top >= 0 && b.top < 120 }; }, scope);
    await pg.click('#countyNowBar .cnb-mid');
    await pg.waitForTimeout(200);
    const list = await pg.evaluate(() => [...document.querySelectorAll('#countyNowList .cnb-pick')].map(b => [b.dataset.cnbPick, b.querySelector('.cnb-n') ? b.querySelector('.cnb-n').textContent : null]));
    await pg.click(`#countyNowList .cnb-pick[data-cnb-pick="${list[0][0]}"]`);
    await pg.waitForTimeout(1300);
    const picked = await pg.evaluate(() => ({ county: window.__tdwCountyNowBar().county, listHidden: document.getElementById('countyNowList').hidden }));
    await pg.evaluate(() => localStorage.removeItem('tdw_experience_v1'));
    await pg.close();
    return { ...first, next, list, picked };
  };
  for (const look of ['classic', 'merged']) {
    results['countyNowBar_' + look + '_phone'] = await countyBar(look, 390, 844);
    results['countyNowBar_' + look + '_desktop'] = await countyBar(look, 1280, 900);
  }
  // One county in the list: no bar.
  const one = await newPage({ viewport: { width: 1280, height: 900 } });
  await one.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await one.waitForTimeout(800);
  await one.selectOption('#countyQuick', 'Bay').catch(() => {});
  await one.waitForTimeout(800);
  results.countyNowBarOneCounty = await one.evaluate(() => ({ hidden: window.__tdwCountyNowBar().hidden,
    optionsNoCount: [...document.querySelectorAll('#countyQuick option')].every(o => !/\(\d+\)|\d+$/.test(o.textContent.trim())) }));
  // Auctions: no county bar.
  await one.evaluate(() => { location.hash = '#/auctions'; });
  await one.waitForTimeout(900);
  results.countyNowBarAuctionsHidden = await one.evaluate(() => window.__tdwCountyNowBar().hidden);
  await one.close();
  // miEmptyOneReason: an empty Available ledger states its reason once (the
  // status strip's .ls-why) and never prints a separate "Current count 0".
  const mi = await newPage({ viewport: { width: 390, height: 844 } });
  await mi.goto(BASE_URL.replace(/index\.html$/, 'mi.html') + '#/lands', { waitUntil: 'networkidle' });
  await mi.waitForTimeout(900);
  results.miEmptyOneReason = await mi.evaluate(() => {
    const vis = el => el.getClientRects().length > 0;
    const whys = [...document.querySelectorAll('.ls-why, .available-coverage')].filter(vis);
    const body = document.body.innerText;
    return { reasons: whys.length, label: whys[0] ? (whys[0].querySelector('b') || {}).textContent || null : null,
      noCurrentCountZero: !/Current count\s*0/.test(body), titleCount: (document.getElementById('listCount') || {}).textContent || null };
  });
  await mi.close();
}

// ---- Property page tiers (2026-10-27): Free preview / Guided / Full record ----
{
  const tierUrl = (tier, hash) => { const u = new URL(BASE_URL); if (tier) u.searchParams.set('tier', tier); u.hash = hash; return u.toString(); };
  const tp = await newPage({ viewport: { width: 390, height: 1400 } });
  // The fixture config pins Full record as the default view (tests/config.js
  // defaultPageTier) for the checks written against it; this page drops that
  // key so it sees the production default - Guided (owner, 2026-11-22).
  await tp.addInitScript(() => { let v; Object.defineProperty(window, 'TDW_CONFIG', { configurable: true, get() { return v; }, set(x) { if (x) delete x.defaultPageTier; v = x; } }); });
  await tp.goto(tierUrl(null, '/lands/p15'), { waitUntil: 'networkidle' });
  await tp.waitForTimeout(900);
  results.tierDefault = await tp.evaluate(() => ({ tier: window.__tdwPageTier(), switchShown: !!document.querySelector('#detailModalInner .tier-switch'),
    pressed: [...document.querySelectorAll('#detailModalInner [data-tier-set][aria-pressed="true"]')].map(b => b.dataset.tierSet),
    fullRecord: !!document.querySelector('#detailModalInner [data-section="acquire"]') }));
  await tp.goto(tierUrl('beginner', '/lands/p15'), { waitUntil: 'networkidle' });
  await tp.waitForTimeout(900);
  const guided = () => tp.evaluate(() => {
    const m = document.getElementById('detailModalInner');
    return { view: (m.querySelector('[data-tier-view]') || {}).dataset?.tierView || null, know: m.querySelectorAll('.g-know').length,
      stages: [...m.querySelectorAll('.g-stage')].map(li => li.dataset.stage + ':' + li.dataset.stageState), ring: (m.querySelector('.g-ring span') || {}).textContent || null,
      next: (m.querySelector('.g-next b') || {}).textContent || null, fullRecord: !!m.querySelector('[data-section="acquire"]'),
      note: (m.querySelector('.g-note') || {}).textContent || null, overflow: document.documentElement.scrollWidth - innerWidth };
  });
  results.tierGuided = await guided();
  // Word bubbles (2026-11-23): a dotted word explains itself on tap and never ticks its row.
  {
    const before = await tp.evaluate(() => (document.querySelector('#detailModalInner .g-ring span') || {}).textContent || null);
    await tp.evaluate(() => { const t = [...document.querySelectorAll('#detailModalInner .g-term[data-term]')].find(x => x.getClientRects().length); if (t) t.setAttribute('data-test-term', '1'); });
    await tp.click('[data-test-term="1"]');
    await tp.waitForTimeout(200);
    results.tierTermBubble = await tp.evaluate((b) => { const pop = document.querySelector('.g-term-pop'); return {
      terms: document.querySelectorAll('#detailModalInner .g-term[data-term]').length > 0,
      shown: !!pop && !pop.hidden, hasTitle: !!(pop && pop.querySelector('b')), hasGuide: !!(pop && pop.querySelector('[data-term-guide]')),
      ringUnchanged: ((document.querySelector('#detailModalInner .g-ring span') || {}).textContent || null) === b,
      noGlossaryBox: !document.querySelector('#detailModalInner .g-words') }; }, before);
    await tp.click('#detailModalInner [data-term-legend]');
    await tp.waitForTimeout(200);
    results.tierTermLegend = await tp.evaluate(() => { const pop = document.querySelector('.g-term-pop'); return !!pop && !pop.hidden && pop.querySelectorAll('dt').length > 0; });
    await tp.keyboard.press('Escape');
    await tp.waitForTimeout(150);
    results.tierTermHidden = await tp.evaluate(() => { const pop = document.querySelector('.g-term-pop'); return !pop || pop.hidden; });
  }
  await tp.click('[data-tier-task="price.price"]');
  await tp.waitForTimeout(700);
  const g2 = await guided();
  results.tierGuidedTick = { ring: g2.ring, next: g2.next, stillOpen: await tp.evaluate(() => !!document.querySelector('.g-stage[data-stage="price"] details[open]')),
    saved: await tp.evaluate(() => { const r = window.__tdwResearch(); return { mode: r.mode, lists: r.lists.map(l => l.name), journey: r.items.map(i => Object.keys((i.diligence || {}).journey || {})) }; }) };
  await tp.click('[data-tier-task="price.price"]');
  await tp.waitForTimeout(700);
  results.tierGuidedUntick = (await guided()).ring;
  await tp.goto(tierUrl('free', '/lands/p15'), { waitUntil: 'networkidle' });
  await tp.waitForTimeout(900);
  results.tierFree = await tp.evaluate(() => {
    const m = document.getElementById('detailModalInner');
    const t = m.innerText, h = m.innerHTML;
    return { view: (m.querySelector('[data-tier-view]') || {}).dataset?.tierView || null, crumb: (m.querySelector('.crumb-here') || {}).textContent || null,
      heading: (m.querySelector('.detail-address') || {}).textContent || null, blurred: m.querySelectorAll('.tier-blur').length,
      noAddress: !/Manatee/i.test(h), noMoney: !/\$\d/.test(t), noParcel: !/1515/.test(h), noPhoto: !m.querySelector('img'), unlock: !!m.querySelector('.tier-unlock') };
  });
  // Guided first (2026-11-23): the Full record is the quiet link at the
  // bottom of the Guided page (testers and customers get no View switch).
  await tp.goto(tierUrl('beginner', '/lands/p15'), { waitUntil: 'networkidle' });
  await tp.waitForTimeout(900);
  await tp.click('#detailModalInner .g-full-link[data-tier-set="pro"]');
  await tp.waitForTimeout(900);
  results.tierSwitchToFull = await tp.evaluate(() => ({ stored: localStorage.getItem('tdw_page_tier_v2'), tier: window.__tdwPageTier(), fullRecord: !!document.querySelector('#detailModalInner [data-section="acquire"]'), urlTier: new URL(location.href).searchParams.has('tier') }));
  await tp.close();
  const ta = await newPage({ viewport: { width: 390, height: 1400 } });
  await ta.goto(tierUrl('beginner', '/auctions/p5'), { waitUntil: 'networkidle' });
  await ta.waitForTimeout(900);
  results.tierGuidedAuction = await ta.evaluate(() => ({ stages: [...document.querySelectorAll('#detailModalInner .g-stage')].map(li => li.dataset.stage), know: [...document.querySelectorAll('#detailModalInner .g-know b')].map(b => b.textContent) }));
  await ta.close();
  // Full record cleanup: the default full record answers once and lists the rest in Open questions.
  const tf = await newPage({ viewport: { width: 390, height: 1400 } });
  const cleanUrl = hash => { const u = new URL(BASE_URL); u.searchParams.set('tier', 'pro'); u.searchParams.set('fields', 'clean'); u.hash = hash; return u.toString(); };
  const cleanRead = () => tf.evaluate(() => {
    const m = document.getElementById('detailModalInner');
    const FILL = /^(not verified|not yet verified|not published( by the source)?|not tracked|not recorded|not on file|not checked)$/i;
    const leftovers = [...m.querySelectorAll('.kv-val, .ck-val, .dd-state, .detail-stat-val, dd')].filter(el => !el.closest('.open-q-card') && FILL.test(el.textContent.trim())).length;
    return { questions: [...m.querySelectorAll('.open-q li b')].map(b => b.textContent), leftovers,
      checklist: !!m.querySelector('.acq-checklist'), decisionHow: !!m.querySelector('[data-section="decision"] .dec-row[data-q="how"]'),
      risk: !!m.querySelector('[data-section="risk"]'), navQuestions: !!m.querySelector('.detail-nav button[data-covers~="questions"]'),
      showAll: !!m.querySelector('[data-full-fields="1"]') };
  });
  await tf.goto(cleanUrl('/lands/p15'), { waitUntil: 'networkidle' });
  await tf.waitForTimeout(900);
  results.fullRecordClean = await cleanRead();
  await tf.click('#detailModalInner [data-full-fields="1"]');
  await tf.waitForTimeout(700);
  results.fullRecordShowAll = await tf.evaluate(() => ({ checklist: !!document.querySelector('#detailModalInner .acq-checklist'), questions: document.querySelectorAll('#detailModalInner .open-q li').length,
    note: !!document.querySelector('#detailModalInner .full-fields-note'), stored: sessionStorage.getItem('tdw_full_fields_v1') }));
  await tf.click('#detailModalInner [data-full-fields="0"]');
  await tf.waitForTimeout(700);
  results.fullRecordBackToClean = await tf.evaluate(() => ({ checklist: !!document.querySelector('#detailModalInner .acq-checklist'), questions: document.querySelectorAll('#detailModalInner .open-q li').length }));
  await tf.goto(cleanUrl('/auctions/p5'), { waitUntil: 'networkidle' });
  await tf.close();
  const tfa = await newPage({ viewport: { width: 390, height: 1400 } });
  await tfa.goto(cleanUrl('/auctions/p5'), { waitUntil: 'networkidle' });
  await tfa.waitForTimeout(900);
  results.fullRecordCleanAuction = await tfa.evaluate(() => [...document.querySelectorAll('#detailModalInner .open-q li b')].map(b => b.textContent));
  await tfa.close();
  // A fresh page: a hash-only goto is an in-page navigation and would keep the auction open.
  const tc = await newPage({ viewport: { width: 390, height: 1400 } });
  await tc.goto(tierUrl('beginner', '/certificates/p4'), { waitUntil: 'networkidle' });
  await tc.waitForTimeout(900);
  results.tierGuidedCertificate = await tc.evaluate(() => [...document.querySelectorAll('#detailModalInner .g-stage')].map(li => li.dataset.stage));
  await tc.close();
}


// ---- Unpriced rows never match a bid bound (2026-10-13) --------------------
// A listing with no published price is unknown, not $0. Before this fix a
// null bid read as 0 and passed every maximum. Fixture: p15 (Citrus) has no
// published price; p3 (Bay County) shows an opening bid of $2,000.
{
  const pg = await newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('bidbound pageerror: ' + e.message));
  await pg.goto(BASE_URL + '#/list', { waitUntil: 'networkidle' });
  await pg.waitForTimeout(500);
  const count = (pid) => pg.locator(`#main .prop-card[data-pid="${pid}"]`).count();
  results.bidBoundUnpricedBaseline = await count('p15');
  await pg.click('#filtersToggle'); await pg.waitForTimeout(300);
  await pg.click('#bidMaxInput'); await pg.keyboard.press('Control+A'); await pg.keyboard.type('5000', { delay: 20 });
  await pg.keyboard.press('Enter'); await pg.waitForTimeout(500);
  results.bidBoundUnpricedWithMax = await count('p15');
  results.bidBoundPricedWithMax = await count('p3');
  await pg.close();
}

// ---- Learn page (#/learn, 2026-12-09) ---------------------------------------
// Free courses (in four groups since 2026-12-14; three ledger courses of five lessons each), progress kept in this
// browser, "Listen" through the browser's own speech (stubbed here), the
// coming-soon cards with no price, the disclaimer on every lesson, the link to
// the lesson's Buyer's Guide step, and the Spanish switch.
{
  const learnRead = pg => pg.evaluate(() => {
    const sec = document.getElementById('pageLearn');
    const t = sel => { const e = sec && sec.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
    return {
      visible: !!sec && !sec.hidden, title: t('.lp-title'), hash: location.hash, docTitle: document.title.split(' · ')[0],
      greeting: !!t('.lp-greet'), avatar: !!(sec && sec.querySelector('.lp-char svg')),
      courses: sec ? [...sec.querySelectorAll('[data-learn-course]')].map(c => [c.dataset.learnCourse, c.querySelectorAll('[data-learn-lesson]').length]) : [],
      progress: sec ? [...sec.querySelectorAll('[data-learn-progress]')].map(p => p.textContent.trim()) : [],
    };
  });
  // A speech engine that records what it is asked to say.
  const fakeSpeech = () => {
    window.__spoken = []; window.__cancelled = 0;
    const fake = { speak(u) { window.__spoken.push({ text: u.text, lang: u.lang }); }, cancel() { window.__cancelled++; }, getVoices() { return []; } };
    try { Object.defineProperty(window, 'speechSynthesis', { value: fake, configurable: true, writable: true }); } catch { /* read-only: the real one stays */ }
  };
  const pg = await newPage({ viewport: { width: 1280, height: 900 } });
  pg.on('pageerror', e => errors.push('learn pageerror: ' + e.message));
  await pg.addInitScript(fakeSpeech);
  // Reached from "How TAXACQ works" (the account menu stays short) and from the Buyer's Guide hero (below).
  await pg.goto(BASE_URL + '#/help', { waitUntil: 'networkidle' });
  await pg.waitForSelector('#pageHelp [data-goto="learn"]', { state: 'attached', timeout: 10000 });
  await pg.evaluate(() => document.querySelector('#pageHelp [data-goto="learn"]').click());
  await pg.waitForSelector('#pageLearn .lp-course', { timeout: 10000 });
  results.learnFromHelp = await pg.evaluate(() => location.hash);
  results.learnOpen = await learnRead(pg);
  // Open the first lesson: hash, disclaimer, guide link, then mark it done.
  await pg.click('[data-learn-open="available-find"]');
  await pg.waitForTimeout(200);
  results.learnLesson = await pg.evaluate(() => {
    const li = document.querySelector('[data-learn-lesson="available-find"]');
    const panel = li.querySelector('.lp-panel');
    return { expanded: li.querySelector('[data-learn-open]').getAttribute('aria-expanded'), panelVisible: !panel.hidden && panel.offsetHeight > 0,
      hash: location.hash, paragraphs: panel.querySelectorAll('.lp-p').length, steps: panel.querySelectorAll('.lp-steps li').length,
      disclaimer: (panel.querySelector('[data-learn-disclaimer]') || {}).textContent || null,
      guideHref: panel.querySelector('[data-learn-guide]').getAttribute('href') };
  });
  results.learnDisclaimers = await pg.evaluate(() => [...document.querySelectorAll('#pageLearn [data-learn-lesson] [data-learn-disclaimer]')].filter(p => p.textContent.trim() === 'Educational only. Not legal, tax or investment advice.').length);
  // Listen reads the lesson aloud in English; pressing again stops it.
  await pg.click('[data-learn-lesson="available-find"] [data-learn-listen]');
  await pg.waitForTimeout(150);
  results.learnListen = await pg.evaluate(() => {
    const b = document.querySelector('[data-learn-lesson="available-find"] [data-learn-listen]');
    return { buttons: document.querySelectorAll('#pageLearn [data-learn-listen]').length, label: b.textContent.trim(), pressed: b.getAttribute('aria-pressed'),
      spoken: window.__spoken.length > 3, firstText: (window.__spoken[0] || {}).text || null, langs: [...new Set(window.__spoken.map(s => s.lang))] };
  });
  await pg.click('[data-learn-lesson="available-find"] [data-learn-listen]');
  await pg.waitForTimeout(150);
  results.learnListenStop = await pg.evaluate(() => ({ label: document.querySelector('[data-learn-lesson="available-find"] [data-learn-listen]').textContent.trim(), cancelled: window.__cancelled > 0 }));
  await pg.click('[data-learn-lesson="available-find"] [data-learn-done]');
  await pg.waitForTimeout(200);
  results.learnDoneNow = await pg.evaluate(() => ({ progress: document.querySelector('[data-learn-course="AVAILABLE"] [data-learn-progress]').textContent.trim(),
    stored: localStorage.getItem('tdw_learn_done_v1') }));
  // 2026-12-14 (course access): every class beyond the four tutorials is a locked catalog card - title, one
  // line, "Locked", "Request access" - and no lesson of a class is on the page. No price anywhere.
  results.learnLocked = await pg.evaluate(() => {
    const sec = document.querySelector('#pageLearn [data-learn-paid]');
    const cards = sec ? [...sec.querySelectorAll('[data-learn-class]')] : [];
    return { heading: sec ? sec.querySelector('h2').textContent.trim() : null, cards: cards.length,
      first: cards.slice(0, 3).map(c => c.dataset.learnClass), allLocked: cards.every(c => c.dataset.access === 'locked' && c.querySelector('[data-learn-class-tag]').textContent.trim() === 'Locked'),
      buttons: cards.every(c => c.querySelector('[data-learn-request]').textContent.trim() === 'Request access'),
      noLessonsInside: sec ? sec.querySelectorAll('[data-learn-lesson], [data-learn-myth]').length : -1,
      all: sec ? sec.querySelector('.lp-paid-all [data-learn-request]').textContent.trim() : null,
      noPrice: !/\$|price|per month|\/mo\b/i.test(sec ? sec.textContent : '$'), afterCourses: !!document.querySelector('#pageLearn .lp-courses + [data-learn-paid]') };
  });
  // Progress survives a reload; the lesson in the hash opens again.
  await pg.reload({ waitUntil: 'networkidle' });
  await pg.waitForSelector('#pageLearn .lp-course', { timeout: 10000 });
  results.learnAfterReload = await pg.evaluate(() => {
    const li = document.querySelector('[data-learn-lesson="available-find"]');
    return { progress: [...document.querySelectorAll('#pageLearn [data-learn-progress]')].map(p => p.textContent.trim()), done: li.dataset.done || null,
      mark: !li.querySelector('.lp-done-mark').hidden, pressed: li.querySelector('[data-learn-done]').getAttribute('aria-pressed'),
      reopened: li.querySelector('[data-learn-open]').getAttribute('aria-expanded') };
  });
  // The lesson's link opens the Buyer's Guide at that journey step, and the guide links back.
  await pg.click('[data-learn-lesson="available-find"] [data-learn-guide]');
  await pg.waitForSelector('#pageGuide .bg-step', { timeout: 10000 });
  await pg.waitForTimeout(400);
  results.learnToGuide = await pg.evaluate(() => ({ guide: !document.getElementById('pageGuide').hidden, ledger: (document.querySelector('#pageGuide .bg-page') || {}).dataset?.ledger || null,
    focused: !!(document.activeElement && document.activeElement.closest('#bgStep-find')), backLink: !!document.querySelector('#pageGuide .bg-hero a[href="#/learn"]'), hash: location.hash }));
  await pg.close();

  // 2026-12-14, second pass: seven more courses in four groups; Read more (public guides), See ... now (the List)
  // and Try it (the real feature) links; the Try it link opens that page.
  const lk = await newPage({ viewport: { width: 1280, height: 900 } });
  lk.on('pageerror', e => errors.push('learn-links pageerror: ' + e.message));
  await lk.goto(BASE_URL + '#/learn', { waitUntil: 'networkidle' });
  await lk.waitForSelector('#pageLearn .lp-course', { timeout: 10000 });
  await lk.click('[data-learn-open="available-find"]');
  await lk.click('[data-learn-open="using-watchlist"]');
  await lk.waitForTimeout(150);
  results.learnLinks = await lk.evaluate(() => {
    const li = id => document.querySelector(`[data-learn-lesson="${id}"]`);
    const af = li('available-find'), uw = li('using-watchlist');
    return {
      videos: [...document.querySelectorAll('#pageLearn .lp-courses [data-learn-video]')].map(v => v.dataset.learnVideo),
      lessons: document.querySelectorAll('#pageLearn [data-learn-lesson]').length,
      see: af.querySelector('[data-learn-see]').getAttribute('href'),
      read: [...af.querySelectorAll('[data-learn-more-link]')].map(a => a.getAttribute('href')),
      tryHref: uw.querySelector('[data-learn-try]').getAttribute('href'),
      tryText: uw.querySelector('[data-learn-try]').textContent.replace(/\s+/g, ' ').trim(),
      tryLast: uw.querySelector('.lp-try').nextElementSibling.matches('.lp-guide-link'),
      tries: document.querySelectorAll('#pageLearn [data-learn-try]').length,
      usingAllTry: [...document.querySelectorAll('[data-learn-course="using-taxacq"] [data-learn-lesson]')].every(l => !!l.querySelector('[data-learn-try]')),
      disclaimers: document.querySelectorAll('#pageLearn [data-learn-lesson] [data-learn-disclaimer]').length,
    };
  });
  await lk.click('[data-learn-lesson="using-watchlist"] [data-learn-try]');
  await lk.waitForTimeout(600);
  results.learnTryOpens = await lk.evaluate(() => ({ hash: location.hash, learnHidden: document.getElementById('pageLearn').hidden,
    watchlist: !!document.getElementById('pageWatchlist') && !document.getElementById('pageWatchlist').hidden }));
  await lk.close();

  // No speech engine: no Listen button at all.
  const ns = await newPage({ viewport: { width: 360, height: 800 } });
  ns.on('pageerror', e => errors.push('learn-nospeech pageerror: ' + e.message));
  await ns.addInitScript(() => {
    try { Object.defineProperty(window, 'speechSynthesis', { value: undefined, configurable: true, writable: true }); } catch { /* ignore */ }
    try { window.SpeechSynthesisUtterance = undefined; } catch { /* ignore */ }
  });
  await ns.goto(BASE_URL + '#/learn', { waitUntil: 'networkidle' });
  await ns.waitForSelector('#pageLearn .lp-course', { timeout: 10000 });
  await ns.click('[data-learn-open="auctions-risks"]');
  await ns.waitForTimeout(150);
  results.learnNoSpeech = await ns.evaluate(() => ({ listen: document.querySelectorAll('#pageLearn [data-learn-listen]').length,
    noOverflow: document.documentElement.scrollWidth <= window.innerWidth + 1 }));
  await ns.close();

  // Spanish: the page title, the progress line and the voice follow the switch.
  const es = await newPage({ viewport: { width: 1280, height: 900 } });
  es.on('pageerror', e => errors.push('learn-es pageerror: ' + e.message));
  await es.addInitScript(() => { try { localStorage.setItem('tdw_lang', 'es'); } catch { /* ignore */ } });
  await es.addInitScript(fakeSpeech);
  await es.goto(BASE_URL + '#/learn', { waitUntil: 'networkidle' });
  await es.waitForSelector('#pageLearn .lp-course', { timeout: 10000 });
  await es.waitForTimeout(600);
  await es.click('[data-learn-open="liens-buy"]');
  await es.waitForTimeout(200);
  await es.click('[data-learn-lesson="liens-buy"] [data-learn-listen]');
  await es.waitForTimeout(200);
  results.learnSpanish = await es.evaluate(() => ({ lang: document.documentElement.lang, title: document.querySelector('#pageLearn .lp-title').textContent.trim(),
    progress: document.querySelector('[data-learn-course="AUCTIONS"] [data-learn-progress]').textContent.trim(),
    locked: document.querySelector('#pageLearn [data-learn-class] [data-learn-class-tag]').textContent.trim(),
    request: document.querySelector('#pageLearn [data-learn-class] [data-learn-request]').textContent.trim(),
    classes: document.querySelector('#pageLearn [data-learn-paid] h2').textContent.trim(),
    using: document.querySelector('[data-learn-course="using-taxacq"] .lp-course-h').textContent.trim(),
    tryKey: document.querySelector('[data-learn-lesson="using-map"] .lp-try-k').textContent.trim(),
    tryLabel: document.querySelector('[data-learn-lesson="using-map"] .lp-try-l').textContent.trim(),
    disclaimer: document.querySelector('[data-learn-lesson="liens-buy"] [data-learn-disclaimer]').textContent.trim(),
    voice: [...new Set(window.__spoken.map(s => s.lang))], spokenSpanish: /^Cómo comprar/.test((window.__spoken[0] || {}).text || '') }));
  await es.close();

  // Learn by state (2026-12-10): the picker (this page's state by default), three ledger cards from
  // learn-states.json with their official sources, "Not sold" with links to the other two videos,
  // "Not confirmed yet" with the Buyer's Guide, and the video tiles ("coming soon" with no url; a
  // same-origin url plays in the pop-up player, Esc closes it and focus returns to the tile).
  const ls = await newPage({ viewport: { width: 1280, height: 900 } });
  ls.on('pageerror', e => errors.push('learn-state pageerror: ' + e.message));
  await ls.addInitScript(() => {
    window.__played = [];
    HTMLMediaElement.prototype.play = function () { window.__played.push(this.getAttribute('src')); return Promise.resolve(); };
  });
  const lsRead = () => ls.evaluate(() => {
    const t = el => el ? el.textContent.replace(/\s+/g, ' ').trim() : null;
    const cards = [...document.querySelectorAll('#pageLearn [data-learn-ledger]')];
    return { pick: (document.getElementById('lpState') || {}).value || null, hash: location.hash,
      cards: cards.map(c => [c.dataset.learnLedger, c.dataset.offered, t(c.querySelector('.lp-badge'))]),
      sourcesHttps: cards.every(c => c.dataset.offered === 'UNCLEAR' || [...c.querySelectorAll('[data-learn-source]')].some(a => a.href.startsWith('https://'))),
      courses: document.querySelectorAll('#pageLearn [data-learn-course]').length };
  });
  await ls.goto(BASE_URL + '#/learn', { waitUntil: 'networkidle' });
  await ls.waitForSelector('#pageLearn [data-learn-ledger]', { timeout: 10000 });
  results.learnStateDefault = await lsRead();
  // learn.json ships the real videos; clear them to read the "coming soon" tile.
  await ls.evaluate(async () => {
    const m = await import('/learn.js');
    for (const k of ['AVAILABLE', 'AUCTIONS', 'LIENS_CERTIFICATES', 'notOffered', 'intro']) m.setVideo(k, { url: '', captions: '' });
  });
  await ls.waitForTimeout(100);
  results.learnVideoSoon = await ls.evaluate(() => {
    const tiles = [...document.querySelectorAll('#pageLearn [data-learn-video]')];
    return { tiles: tiles.length, soon: tiles.filter(v => v.hasAttribute('data-video-soon') && v.textContent.includes('Video coming soon')).length,
      controls: tiles.reduce((n, v) => n + v.querySelectorAll('a, button').length + (v.matches('a, button') ? 1 : 0), 0) };
  });
  await ls.selectOption('#lpState', 'TX');
  await ls.waitForTimeout(200);
  results.learnStateTexas = await lsRead();
  // No state's lien ledger is recorded NOT_OFFERED today (Texas reads "Not verified yet"); force one to
  // exercise the "Not sold" card, then put the record back.
  await ls.evaluate(async () => { const m = await import('/learn.js'); m.setEligibility('TX', 'LIENS_CERTIFICATES', 'NOT_OFFERED'); });
  await ls.waitForTimeout(150);
  results.learnStateNotSold = await ls.evaluate(() => {
    const c = document.querySelector('#pageLearn [data-learn-ledger="LIENS_CERTIFICATES"]');
    return { reason: ((c.querySelector('[data-learn-reason]') || {}).textContent || '').trim(), tile: c.querySelector('[data-learn-video]').dataset.learnVideo,
      buttons: [...c.querySelectorAll('[data-learn-goto]')].map(b => [b.dataset.learnGoto, b.textContent.trim()]) };
  });
  await ls.click('[data-learn-ledger="LIENS_CERTIFICATES"] [data-learn-goto="AUCTIONS"]');
  await ls.waitForTimeout(150);
  results.learnStateGotoSoon = await ls.evaluate(() => (document.activeElement || {}).id || null);
  await ls.evaluate(async () => { const m = await import('/learn.js'); m.setEligibility('TX', 'LIENS_CERTIFICATES', null); });
  await ls.goto(BASE_URL + '#/learn?state=CO', { waitUntil: 'networkidle' });
  await ls.waitForSelector('#pageLearn [data-learn-ledger]', { timeout: 10000 });
  await ls.waitForTimeout(200);
  results.learnStateUnclear = await ls.evaluate(() => {
    const c = document.querySelector('#pageLearn [data-learn-ledger="AVAILABLE"]');
    return { pick: document.getElementById('lpState').value, offered: c.dataset.offered, badge: c.querySelector('.lp-badge').textContent.trim(),
      claimsOffered: /Offered in/.test(c.textContent), guide: c.querySelector('[data-learn-unclear-guide]').getAttribute('href') };
  });
  // A same-origin video plays in the pop-up; one on another site is never used.
  await ls.evaluate(async () => {
    const m = await import('/learn.js');
    m.setVideo('AUCTIONS', { url: '/media/learn-auctions-test.mp4', captions: '/media/learn-auctions-test.vtt' });
    m.setVideo('LIENS_CERTIFICATES', { url: 'https://example.com/elsewhere.mp4' });
  });
  await ls.waitForTimeout(100);
  await ls.click('#lpVid-AUCTIONS');
  await ls.waitForTimeout(200);
  results.learnVideoPlay = await ls.evaluate(() => {
    const d = document.getElementById('learnPlayer'), v = d && d.querySelector('video');
    return { open: !!(d && d.open), title: d && d.querySelector('h2').textContent.trim(), src: v && (/^blob:/.test(v.getAttribute('src') || '') ? new URL(v.dataset.file).pathname + new URL(v.dataset.file).search : v.getAttribute('src')),
      captions: v ? [...v.querySelectorAll('track')].map(t => [t.kind, t.getAttribute('src')]) : [], played: [...new Set(window.__played)].filter(s => !/^blob:|[?&]t=\d+$/.test(s)),   /* the fake file fails, so the player tries other ways (a fresh address, a copy) */
      focus: (document.activeElement || {}).id || null,
      offSite: !!document.querySelector('#lpVid-LIENS_CERTIFICATES[data-video-soon]') };
  });
  await ls.keyboard.press('Escape');
  await ls.waitForTimeout(200);
  results.learnVideoClose = await ls.evaluate(() => ({ open: document.getElementById('learnPlayer').open, focus: (document.activeElement || {}).id || null }));
  await ls.close();

  // Locked classes (2026-12-14, migration 064; ?learn=1 "applies" it in the stub). Request access calls
  // request_learn_access and the card says Requested; a pending request reads Requested on load; a granted class
  // opens and draws its lessons from learn_content (Spanish from body_es); an administrator sees every class
  // unlocked. Before 064, a request says requests are not open yet and nothing changes.
  const lr = await newPage({ viewport: { width: 1280, height: 900 } });
  lr.on('pageerror', e => errors.push('learn-request pageerror: ' + e.message));
  await lr.goto(BASE_URL + '?learn=1&learnpending=myths#/learn', { waitUntil: 'networkidle' });
  await lr.waitForSelector('#pageLearn [data-learn-class="money"]', { timeout: 10000 });
  await lr.waitForTimeout(300);
  const classRead = pgx => pgx.evaluate(() => Object.fromEntries([...document.querySelectorAll('#pageLearn [data-learn-class]')].slice(0, 20)
    .filter(c => ['money', 'myths', 'start-here'].includes(c.dataset.learnClass))
    .map(c => [c.dataset.learnClass, [c.dataset.access, c.querySelector('[data-learn-class-tag]').textContent.trim(), (c.querySelector('.lp-class-btn') || {}).textContent.trim()]])));
  results.learnRequestBefore = await classRead(lr);
  await lr.click('[data-learn-class="money"] [data-learn-request]');
  await lr.waitForTimeout(300);
  results.learnRequestAfter = await lr.evaluate(() => {
    const c = document.querySelector('[data-learn-class="money"]');
    return { access: c.dataset.access, tag: c.querySelector('[data-learn-class-tag]').textContent.trim(), button: c.querySelector('.lp-class-btn').textContent.trim(),
      disabled: c.querySelector('.lp-class-btn').disabled, msg: c.querySelector('[data-learn-class-msg]').textContent.trim(),
      rpc: (window.__stubLearnRpc || []).map(x => [x.fn, x.args.p_course]), pending: window.__stubLearnDb().learn_access_requests.filter(r => r.status === 'pending').map(r => r.course_id).sort() };
  });
  await lr.close();

  const lg = await newPage({ viewport: { width: 1280, height: 900 } });
  lg.on('pageerror', e => errors.push('learn-granted pageerror: ' + e.message));
  await lg.goto(BASE_URL + '?learn=1&learngrant=money,myths#/learn', { waitUntil: 'networkidle' });
  await lg.waitForSelector('#pageLearn [data-learn-class="money"][data-access="unlocked"]', { timeout: 10000 });
  await lg.click('[data-learn-class="money"] [data-learn-class-open]');
  await lg.waitForSelector('[data-learn-class="money"] [data-learn-lesson]', { timeout: 10000 });
  await lg.click('[data-learn-class="myths"] [data-learn-class-open]');
  await lg.waitForSelector('[data-learn-class="myths"] [data-learn-myth]', { timeout: 10000 });
  await lg.click('[data-learn-open="fixture-money-one"]');
  await lg.waitForTimeout(200);
  results.learnGranted = await lg.evaluate(() => {
    const c = document.querySelector('[data-learn-class="money"]');
    const li = c.querySelector('[data-learn-lesson="fixture-money-one"]');
    return { access: c.dataset.access, tag: c.querySelector('[data-learn-class-tag]').textContent.trim(),
      lessons: [...c.querySelectorAll('[data-learn-lesson]')].map(l => l.dataset.learnLesson), open: !li.querySelector('.lp-panel').hidden,
      para: li.querySelector('.lp-p').textContent.trim(), disclaimer: li.querySelector('[data-learn-disclaimer]').textContent.trim(),
      myth: document.querySelector('[data-learn-class="myths"] .lp-myth-q').textContent.trim(),
      others: document.querySelector('[data-learn-class="start-here"]').dataset.access,
      contentReads: (window.__stubLearnCalls || []).filter(x => x.table === 'learn_content').length };
  });
  await lg.close();

  const ge = await newPage({ viewport: { width: 1280, height: 900 } });
  ge.on('pageerror', e => errors.push('learn-granted-es pageerror: ' + e.message));
  await ge.addInitScript(() => { try { localStorage.setItem('tdw_lang', 'es'); } catch { /* ignore */ } });
  await ge.goto(BASE_URL + '?learn=1&learngrant=ALL#/learn', { waitUntil: 'networkidle' });
  await ge.waitForSelector('#pageLearn [data-learn-class="money"][data-access="unlocked"]', { timeout: 10000 });
  await ge.click('[data-learn-class="money"] [data-learn-class-open]');
  await ge.waitForSelector('[data-learn-class="money"] [data-learn-lesson]', { timeout: 10000 });
  await ge.waitForTimeout(300);
  results.learnGrantedSpanish = await ge.evaluate(() => ({ title: document.querySelector('[data-learn-lesson="fixture-money-one"] .lp-lesson-t').textContent.trim(),
    all: (document.querySelector('.lp-paid-all') || {}).textContent.replace(/\s+/g, ' ').trim(), unlocked: document.querySelectorAll('#pageLearn [data-learn-class][data-access="unlocked"]').length }));
  await ge.close();

  const la = await newPage({ viewport: { width: 1280, height: 900 } });
  la.on('pageerror', e => errors.push('learn-admin pageerror: ' + e.message));
  await la.goto(BASE_URL + '?profile=admin&learn=1#/learn', { waitUntil: 'networkidle' });
  await la.waitForSelector('#pageLearn [data-learn-class="money"][data-access="unlocked"]', { timeout: 10000 });
  results.learnAdminAll = await la.evaluate(() => [...document.querySelectorAll('#pageLearn [data-learn-class]')].every(c => c.dataset.access === 'unlocked'));
  await la.close();

  const lm = await newPage({ viewport: { width: 1280, height: 900 } });
  lm.on('pageerror', e => errors.push('learn-missing pageerror: ' + e.message));
  await lm.goto(BASE_URL + '#/learn', { waitUntil: 'networkidle' });
  await lm.waitForSelector('#pageLearn [data-learn-class="money"]', { timeout: 10000 });
  await lm.click('[data-learn-class="money"] [data-learn-request]');
  await lm.waitForTimeout(300);
  results.learnRequestMissing = await lm.evaluate(() => { const c = document.querySelector('[data-learn-class="money"]');
    return { access: c.dataset.access, msg: c.querySelector('[data-learn-class-msg]').textContent.trim(), enabled: !c.querySelector('[data-learn-request]').disabled }; });
  await lm.close();
}


// ==================== Account, profile, help and footer (2026-12-09) ====================
// The avatar quick menu (customer / admin), Profile & settings tabs, your
// picture (initials fallback, colour, upload once migration 062 exists),
// signing out other devices, the watchlist pop-up, Help & contact search,
// the site footer on list / map / learn, and the legal pages.
{
  const menuLabels = pg => pg.evaluate(() => [...document.querySelectorAll('#accountMenu .qm-item')].filter(b => b.offsetParent).map(b => (b.querySelector('.qm-label') || b).textContent.replace(/\s+/g, ' ').trim()));
  const cust = await newPage({ viewport: { width: 1400, height: 900 } });
  cust.on('pageerror', e => errors.push('account pageerror: ' + e.message));
  await cust.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' });
  await cust.waitForTimeout(600);
  await cust.click('#accountBtn'); await cust.waitForTimeout(200);
  results.qmCustomer = await cust.evaluate(() => ({
    sections: [...document.querySelectorAll('#accountMenu .qm-sec')].map(e => e.textContent.trim()),
    who: !!document.querySelector('#accountMenu .qm-who .qa-avatar'), plan: document.getElementById('qmPlan').textContent.trim(),
    gone: ['termsBtnMenu', 'supportBtnMenu', 'deleteAccountBtn', 'changePasswordBtn', 'billingBtnMenu', 'governanceMenuItem', 'acctSettingsBtn'].filter(id => { const e = document.getElementById(id); return e && document.getElementById('accountMenu').contains(e) && e.offsetParent; }),
    admin: !!(document.getElementById('adminAreaLink') && document.getElementById('adminAreaLink').offsetParent),
    lang: (document.querySelector('#accountMenu [data-lang-switch]') || {}).textContent }));
  results.qmCustomerItems = await menuLabels(cust);
  // Profile & settings: four tabs, each panel renders; initials fallback.
  await cust.click('#qmProfile'); await cust.waitForSelector('#pageProfile:not([hidden])');
  const tabs = {};
  for (const t of ['account', 'security', 'plan', 'alerts']) {
    await cust.click('#pfTab-' + t); await cust.waitForTimeout(150);
    tabs[t] = await cust.evaluate(t => ({ selected: document.getElementById('pfTab-' + t).getAttribute('aria-selected'), panel: !!document.querySelector('#pfPanel-' + t), hash: location.hash }), t);
  }
  results.pfTabs = tabs;
  await cust.click('#pfTab-account'); await cust.waitForTimeout(150);
  results.pfInitials = await cust.evaluate(() => ({ hero: document.querySelector('#pfHeroAv .qa-avatar').textContent.trim(), header: document.getElementById('accountInitials').textContent.trim(),
    uploadOffered: !!document.getElementById('pfAvatarFile'), later: !!document.getElementById('pfAvatarLater'), swatches: document.querySelectorAll('.pf-swatch').length,
    stats: ['pfStatWatch', 'pfStatSearches', 'pfStatPlaces'].map(id => !!document.getElementById(id)), danger: !!document.querySelector('#pfDeleteSlot #deleteAccountBtn') }));
  await cust.click('.pf-swatch[data-pf-color="clay"]'); await cust.waitForTimeout(300);
  results.pfColour = await cust.evaluate(() => ({ stored: JSON.parse(localStorage.getItem('tdw_avatar_v1') || '{}').color, header: getComputedStyle(document.getElementById('accountInitials')).getPropertyValue('--qa-bg').trim(),
    pressed: document.querySelector('.pf-swatch[data-pf-color="clay"]').getAttribute('aria-pressed') }));
  await cust.click('#pfTab-security'); await cust.waitForTimeout(150);
  await cust.click('#pfSignOutOthers'); await cust.waitForTimeout(400);
  results.pfSignOutOthers = await cust.evaluate(() => ({ calls: window.__stubSignOutCalls || [], stillIn: !document.getElementById('app').hidden }));
  // The watchlist pop-up: per-ledger tabs with counts, items, the full page.
  await cust.evaluate(() => { location.hash = '#/lands'; }); await cust.waitForTimeout(500);
  await cust.evaluate(() => { [...document.querySelectorAll('#main [data-action="bidlist"]')].slice(0, 2).forEach(b => b.click()); });
  await cust.waitForTimeout(500);
  await cust.click('#accountBtn'); await cust.waitForTimeout(150);
  await cust.click('#qmWatchlist'); await cust.waitForTimeout(400);
  results.watchPop = await cust.evaluate(() => ({ open: !document.getElementById('watchPopModal').hidden,
    tabs: [...document.querySelectorAll('#watchPopTabs [data-wp-tab]')].map(b => b.textContent.replace(/\s+/g, ' ').trim() + (b.getAttribute('aria-selected') === 'true' ? '*' : '')),
    items: document.querySelectorAll('#watchPopBody .qa-wl-item').length }));
  await cust.click('#watchPopTabs [data-wp-tab="auction"]'); await cust.waitForTimeout(150);
  results.watchPopAuctions = await cust.evaluate(() => ({ items: document.querySelectorAll('#watchPopBody .qa-wl-item').length, empty: !!document.querySelector('#watchPopBody .qa-empty') }));
  await cust.click('#watchPopAll'); await cust.waitForTimeout(500);
  results.watchPopFull = await cust.evaluate(() => ({ closed: document.getElementById('watchPopModal').hidden, hash: location.hash }));
  await cust.close();

  // Admin: the menu carries "Admin"; governance is not in it.
  const adm = await newPage({ viewport: { width: 1400, height: 900 } });
  await adm.goto(BASE_URL + '?profile=admin#/lands', { waitUntil: 'networkidle' });
  await adm.waitForTimeout(700);
  await adm.click('#accountBtn'); await adm.waitForTimeout(200);
  results.qmAdminItems = await menuLabels(adm);
  await adm.close();

  // Your picture once migration 062 exists: upload resized to 256px WebP in the own folder.
  const av = await newPage({ viewport: { width: 390, height: 844 } });
  await av.goto(BASE_URL.replace('index.html', 'index.html?avatars=1') + '#/profile', { waitUntil: 'networkidle' });
  await av.waitForSelector('#pageProfile:not([hidden])'); await av.waitForTimeout(400);
  const png = await av.evaluate(async () => { const c = document.createElement('canvas'); c.width = 640; c.height = 400; const x = c.getContext('2d'); x.fillStyle = '#2F5A43'; x.fillRect(0, 0, 640, 400); return c.toDataURL('image/png').split(',')[1]; });
  results.pfUploadOffered = await av.evaluate(() => !!document.getElementById('pfAvatarFile'));
  // The stub's public URL is not a real host: serve the picture so the header can show it.
  await av.route(/fake-project\.supabase\.co\/storage\/v1\/object\/public\/avatars\//, r => r.fulfill({ status: 200, contentType: 'image/png', body: Buffer.from(png, 'base64') }));
  await av.setInputFiles('#pfAvatarFile', { name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') });
  await av.waitForTimeout(1200);
  results.pfUpload = await av.evaluate(() => { const u = (window.__stubUploads || [])[0] || {}; const img = document.querySelector('#accountInitials img');
    return { bucket: u.bucket, path: /^[^/]+\/avatar\.webp$/.test(u.path || ''), type: u.type, headerImg: !!img && /\/avatars\//.test(img.getAttribute('src')), saved: /\/avatars\//.test(window.__stubAvatarRow().avatar_url || '') }; });
  await av.setInputFiles('#pfAvatarFile', { name: 'notes.txt', mimeType: 'text/plain', buffer: Buffer.from('not an image') });
  await av.waitForTimeout(300);
  results.pfUploadRefusesText = await av.evaluate(() => (window.__stubUploads || []).length === 1 && /image/i.test(document.getElementById('pfAvatarNote').textContent));
  results.pfPhoneFits = await av.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await av.close();

  // Help & contact: the search filters the answers.
  const hp = await newPage({ viewport: { width: 390, height: 844 } });
  await hp.goto(BASE_URL + '#/help', { waitUntil: 'networkidle' });
  await hp.waitForSelector('#helpSearch'); await hp.waitForTimeout(300);
  const helpState = () => hp.evaluate(() => ({ shown: [...document.querySelectorAll('#pageHelp [data-help-item]')].filter(e => !e.hidden).length, count: document.getElementById('helpCount').textContent, none: !document.getElementById('helpNone').hidden }));
  const before = await helpState();
  await hp.fill('#helpSearch', 'price'); await hp.waitForTimeout(150);
  const price = await helpState();
  await hp.fill('#helpSearch', 'zzqqxx'); await hp.waitForTimeout(150);
  const nothing = await helpState();
  results.helpSearch = { all: before.shown > 8, priceFewer: price.shown > 0 && price.shown < before.shown, priceCount: /^\d+ answers?$/.test(price.count), nothing: nothing.shown === 0 && nothing.none,
    faq: await hp.locator('#helpFaq details.help-faq').count(), mail: /^mailto:/.test(await hp.getAttribute('#helpMail', 'href')), report: /^mailto:/.test(await hp.getAttribute('#helpReport', 'href')), suggest: /^mailto:/.test(await hp.getAttribute('#helpSuggest', 'href')) };
  await hp.close();

  // The site footer under the list, the map and Learn.
  const ft = await newPage({ viewport: { width: 1400, height: 900 } });
  const foot = {};
  for (const h of ['#/lands', '#/map', '#/learn']) {
    await ft.goto(BASE_URL + h, { waitUntil: 'networkidle' }); await ft.waitForTimeout(500);
    foot[h] = await ft.evaluate(() => { const f = document.getElementById('siteFooter'); return f ? { visible: !!f.offsetParent, links: [...f.querySelectorAll('a,button')].map(a => a.textContent.trim() + (a.getAttribute('href') ? '=' + a.getAttribute('href') : '')), fine: /Educational only/.test(f.textContent) } : null; });
  }
  results.siteFooter = foot;
  // Legal pages open (privacy carries the new paragraphs).
  for (const f of ['privacy', 'terms']) {
    const r = await ft.goto(BASE_URL.replace('index.html', f + '.html'), { waitUntil: 'load' });
    results['legal_' + f] = { status: r.status(), h1: ((await ft.locator('h1').first().textContent()) || '').trim(),
      updated: f === 'privacy' ? /Last updated 2026-12-23/.test(await ft.content()) && /OpenStreetMap/.test(await ft.content()) && /Your picture/.test(await ft.content()) : true };
  }
  await ft.close();
}

// --- Built features behind Admin > Features switches (2026-12-29, migration 078). Without 078
// (the stub's default) every switched feature is off and nothing new shows; ?uif= turns some on. ---
{
  const probe = pg => pg.evaluate(() => ({
    cardLinks: document.querySelectorAll('#main .prop-card .card-links').length,
    cardLinkLabels: [...(document.querySelector('#main .prop-card .card-links') || { querySelectorAll: () => [] }).querySelectorAll('a')].map(a => a.textContent.trim()),
    cardLinksNewTab: [...document.querySelectorAll('#main .prop-card .card-links a')].every(a => a.target === '_blank' && /noopener/.test(a.rel)),
    lastChecked: document.querySelectorAll('#main .prop-card .last-checked').length,
    testTags: document.querySelectorAll('.feature-test-tag').length,
  }));
  const off = await newPage({ viewport: { width: 1400, height: 900 } });
  await off.goto(BASE_URL + '#/lands', { waitUntil: 'networkidle' }); await off.waitForTimeout(600);
  results.uiFeaturesOffByDefault = await probe(off);
  await off.close();
  const on = await newPage({ viewport: { width: 1400, height: 900 } });
  await on.goto(BASE_URL + '?uif=card_links:on,last_checked_line:on,research_links_open:on,directions_button:on,change_history:test#/lands', { waitUntil: 'networkidle' }); await on.waitForTimeout(700);
  const c = await probe(on);
  results.uiFeaturesCardsOn = { cardLinks: c.cardLinks > 0, hasZillow: c.cardLinkLabels.includes('Zillow'), newTab: c.cardLinksNewTab, noTestTagForCustomers: c.testTags === 0 };
  const firstPid = await on.evaluate(() => (document.querySelector('#main .prop-card[data-pid]') || {}).dataset?.pid || null);
  if (firstPid) {
    await on.click(`#main .prop-card[data-pid="${firstPid}"] [data-action="viewdetails"]`).catch(() => {});
    await on.waitForTimeout(700);
  }
  results.uiFeaturesDetailOn = await on.evaluate(() => {
    const q = document.querySelector('#detailModal:not([hidden]) .detail-quick, #detailPanel .detail-quick');
    return { quickRow: !!q, links: q ? q.querySelectorAll('.detail-quick-links a.quick-link').length > 1 : false,
      directions: q ? [...q.querySelectorAll('a')].some(a => /google\.com\/maps\/dir/.test(a.href)) : false };
  });
  await on.close();
}

await browser.close();

// ============================================================
// Assertions - EXPECTED is a locked-in snapshot of known-good behavior.
// A `RegExp` value means "must match this pattern" (used for the handful of
// fields that legitimately vary with the real calendar date); anything else
// is checked for strict equality (arrays/objects via JSON comparison).
// ============================================================


const EXPECTED = {
  bidBoundUnpricedBaseline: 1,
  bidBoundUnpricedWithMax: 0,
  bidBoundPricedWithMax: 1,
  // One fact, one place + the sticky "Now showing" county bar (2026-10-27).
  countyNowBar_classic_phone: {"visible": true, "inScope": true, "eyebrow": "Counties in this list ▾", "name": "Jump to a county", "heads": ["Bay", "Citrus"], "headsNoDigits": true, "noSidewaysPills": true, "stepTargets": true, "noRepeatViewCount": true, "noOverflow": true, "next": {"county": "Citrus", "headUnderBar": true, "barStuck": true}, "list": [["Bay", "1"], ["Citrus", "1"]], "picked": {"county": "Bay", "listHidden": true}},  // 2026-10-27: docked county bar / location panel
  countyNowBar_classic_desktop: {"visible": true, "inScope": true, "eyebrow": "Counties in this list ▾", "name": "Jump to a county", "heads": ["Bay", "Citrus"], "headsNoDigits": true, "noSidewaysPills": true, "stepTargets": true, "noRepeatViewCount": true, "noOverflow": true, "next": {"county": "Citrus", "headUnderBar": true, "barStuck": true}, "list": [["Bay", "1"], ["Citrus", "1"]], "picked": {"county": "Bay", "listHidden": true}},  // 2026-10-27: docked county bar / location panel
  countyNowBar_merged_phone: {"visible": true, "inScope": true, "eyebrow": "Counties in this list ▾", "name": "Jump to a county", "heads": ["Bay County", "Citrus County"], "headsNoDigits": true, "noSidewaysPills": true, "stepTargets": true, "noRepeatViewCount": true, "noOverflow": true, "next": {"county": "Citrus", "headUnderBar": true, "barStuck": true}, "list": [["Bay", "1"], ["Citrus", "1"]], "picked": {"county": "Bay", "listHidden": true}},  // 2026-10-27: docked county bar / location panel
  countyNowBar_merged_desktop: {"visible": true, "inScope": true, "eyebrow": "Counties in this list ▾", "name": "Jump to a county", "heads": ["Bay County", "Citrus County"], "headsNoDigits": true, "noSidewaysPills": true, "stepTargets": true, "noRepeatViewCount": true, "noOverflow": true, "next": {"county": "Citrus", "headUnderBar": true, "barStuck": true}, "list": [["Bay", "1"], ["Citrus", "1"]], "picked": {"county": "Bay", "listHidden": true}},  // 2026-10-27: docked county bar / location panel
  countyNowBarOneCounty: {"hidden": true, "optionsNoCount": true},
  countyNowBarAuctionsHidden: true,
  // Property page tiers (2026-10-27).
  fullRecordClean: {"questions": ["Today's total price", "Legal description", "Taxable value", "Flood zone", "Other liens, judgments, foreclosure or code cases", "Deposit", "Deadlines", "A picture of the property"], "leftovers": 0, "checklist": false, "decisionHow": false, "risk": true, "navQuestions": true, "showAll": true},
  fullRecordShowAll: {"checklist": true, "questions": 0, "note": true, "stored": "1"},
  fullRecordBackToClean: {"checklist": false, "questions": 8},
  fullRecordCleanAuction: ["Flood zone", "Other liens, judgments, foreclosure or code cases", "A picture of the property", "Legal description", "Lot size", "Land use"],
  tierDefault: {"tier": "beginner", "switchShown": false, "pressed": [], "fullRecord": false},
  tierTermBubble: {"terms": true, "shown": true, "hasTitle": true, "hasGuide": true, "ringUnchanged": true, "noGlossaryBox": true},
  tierTermLegend: true,
  tierTermHidden: true,
  tierGuided: {"view": "beginner", "know": 3, "stages": ["find:confirmed", "price:your-turn", "risks:later", "apply:later", "pay:later", "deed:later"], "ring": "7/15", "next": "Get today's total price", "fullRecord": false, "note": "✓ from the county's records ·  your own checklist · dotted words tap to explain · Saved to your account", "overflow": 0},
  tierGuidedTick: {"ring": "8/15", "next": "Look for other liens", "stillOpen": true, "saved": {"mode": "server", "lists": ["My properties"], "journey": [["price.price"]]}},
  tierGuidedUntick: "7/15",
  tierFree: {"view": "free", "crumb": "Citrus County", "heading": "A property in Citrus County", "blurred": 3, "noAddress": true, "noMoney": true, "noParcel": true, "noPhoto": true, "unlock": true},
  tierSwitchToFull: {"stored": "pro", "tier": "pro", "fullRecord": true, "urlTier": false},
  tierGuidedAuction: {"stages": ["find", "price", "risks", "register", "bid", "deed"], "know": ["What it is", "What it costs", "How you buy it"]},
  tierGuidedCertificate: ["find", "price", "risks", "buy", "wait", "deed"],
  miEmptyOneReason: {"reasons": 1, "label": "Source restricted or under review.", "noCurrentCountZero": true, "titleCount": "0"},
  cardOutlineLazy: {"below": true, "before": 0, "after": 1},
  mergedAuctionDeck: {"day": {"pager": "Lot 1 of 7", "top": "p7", "flipped": false, "miniOn": "p7"}, "next": {"pager": "Lot 2 of 7", "top": "dk0", "flipped": false, "miniOn": "dk0"}, "sameNodes": true, "swipeLeft": {"pager": "Lot 3 of 7", "top": "dk1", "flipped": false, "miniOn": "dk1"}, "swipeRight": {"pager": "Lot 2 of 7", "top": "dk0", "flipped": false, "miniOn": "dk0"}, "shortDrag": {"pager": "Lot 2 of 7", "top": "dk0", "flipped": false, "miniOn": "dk0"}, "tap": {"pager": "Lot 2 of 7", "top": "dk0", "flipped": true, "miniOn": "dk0"}, "pick": {"pager": "Lot 6 of 7", "top": "dk4", "flipped": false, "miniOn": "dk4"}, "sameNodesAfterAll": true, "noReplayOnMoreRows": true},  // 2026-10-28: swipeable, in-place deck
  lookMenuTwoOnly: {"items": ["classic", "merged"], "linked": "classic", "button": "Classic"},
  lookStoredTerrainReadsClassic: "classic",
  mergedLookPerLedger: {"lands": {"look": "merged", "drawn": "terrain", "stage": "terrain", "button": "Merged", "mainHidden": true}, "auctions": {"look": "merged", "drawn": "tactile", "stage": "tactile", "button": "Merged", "mainHidden": true}, "certificates": {"look": "merged", "drawn": "merged", "stage": "merged", "button": "Merged", "mainHidden": true}, "landsAgain": {"look": "merged", "drawn": "terrain", "stage": "terrain", "button": "Merged", "mainHidden": true}},
  saleStrip_phone: {"head": {"strip": true, "first": true, "inFold": false, "calendarFold": false, "days": 9, "chips": 9, "selected": 1, "scrolls": "auto"}, "pickedSecond": true, "jumped": true, "question": true, "look": true, "price": {"insideCard": true, "insideScreen": true, "inFlow": true}, "noOverflow": true},
  saleStrip_desktop: {"head": {"strip": true, "first": true, "inFold": false, "calendarFold": false, "days": 9, "chips": 9, "selected": 1, "scrolls": "auto"}, "pickedSecond": true, "jumped": true, "question": true, "look": true, "price": {"insideCard": true, "insideScreen": true, "inFlow": true}, "noOverflow": true},
  researchGroup_phone: { closed: true, title: "Research index", acquireOutside: true, moneyOutside: true, holds: true },
  researchGroup_desktop: { closed: true, title: "Research index", acquireOutside: true, moneyOutside: true, holds: true },
  researchGroupJumpOpens_phone: true,
  researchGroupJumpOpens_desktop: true,
  // Parcel boundaries (2026-10-20, migration 034): fixture geometry only.
  boundaryOk: {"host": true, "pid": "p5", "outline": true, "rings": 1, "attrib": "FIXTURE Utah Geospatial Resource Center (UGRC)", "state": null, "bboxCenter": [-82.045, 26.934], "fitted": true, "label": "Aerial image with the parcel outline of this property (FIXTURE Utah Geospatial Resource Center (UGRC))", "credit": {"text": "Parcel outline: FIXTURE Utah Geospatial Resource Center (UGRC) · Licence: CC BY 4.0 · Changes: FIXTURE: boundaries reprojected and simplified · Source last refreshed by TAXACQ Oct 2, 2026 · Source publishes: Generally monthly · Source disclaimer · Dataset metadata · Outline is for orientation; it is not a survey and does not show ownership or title.", "links": [["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/", "noopener noreferrer"], ["Source disclaimer", "https://gis.utah.gov/documentation/policy/license/", "noopener noreferrer"], ["Dataset metadata", "https://example.org/fixture-metadata", "noopener noreferrer"]]}},
  boundaryFreshnessOk: "Source last refreshed by TAXACQ Oct 2, 2026",
  boundaryFreshnessNone: "Source last refreshed by TAXACQ: not yet recorded",
  boundaryMatchExact: "matched by exact parcel identifier",
  boundaryMatchListing: "matched by the listing's parcel number (separators ignored) and confirmed by this property's own location inside the parcel",
  boundaryStoredPhoto: {"live": true, "outline": true, "credit": true, "storedImage": false, "imagery": "naip_live"},
  boundaryStoredPhotoFitted: true,
  boundaryStoredPhotoNone: {"live": false, "outline": false, "credit": false, "storedImage": true, "imagery": null},
  boundaryStoredPhotoNoneRequests: 0,
  boundaryStoredPhotoLiveFails: {"live": false, "outline": false, "credit": false, "storedImage": true, "fellBack": true},
  boundaryOkCalls: {"ids": ["p12", "p5"], "once": true},
  boundaryOkUsgsFitted: true,
  boundaryNone: {"host": true, "pid": "p5", "outline": false, "rings": 0, "attrib": null, "state": null, "bboxCenter": [-82.045, 26.934], "fitted": false, "label": null, "credit": null},
  boundaryNotDeployed: {"host": true, "pid": "p5", "outline": false, "rings": 0, "attrib": null, "state": null, "bboxCenter": [-82.045, 26.934], "fitted": false, "label": null, "credit": null},
  boundaryUnauthorized: {"host": true, "pid": "p5", "outline": false, "rings": 0, "attrib": null, "state": null, "bboxCenter": [-82.045, 26.934], "fitted": false, "label": null, "credit": null},
  boundaryInvalid: {"host": true, "pid": "p5", "outline": false, "rings": 0, "attrib": null, "state": null, "bboxCenter": [-82.045, 26.934], "fitted": false, "label": null, "credit": null},
  boundaryMulti: {"host": true, "pid": "p5", "outline": true, "rings": 3, "attrib": "FIXTURE Utah Geospatial Resource Center (UGRC)", "state": null, "bboxCenter": [-82.045, 26.934], "fitted": true, "label": "Aerial image with the parcel outline of this property (FIXTURE Utah Geospatial Resource Center (UGRC))", "credit": {"text": "Parcel outline: FIXTURE Utah Geospatial Resource Center (UGRC) · Licence: CC BY 4.0 · Changes: FIXTURE: boundaries reprojected and simplified · Source last refreshed by TAXACQ Oct 2, 2026 · Source publishes: Generally monthly · Source disclaimer · Dataset metadata · Outline is for orientation; it is not a survey and does not show ownership or title.", "links": [["CC BY 4.0", "https://creativecommons.org/licenses/by/4.0/", "noopener noreferrer"], ["Source disclaimer", "https://gis.utah.gov/documentation/policy/license/", "noopener noreferrer"], ["Dataset metadata", "https://example.org/fixture-metadata", "noopener noreferrer"]]}},
  boundaryError: {"host": true, "pid": "p5", "outline": false, "rings": 0, "attrib": null, "state": "Boundary unavailable Retry", "bboxCenter": [-82.045, 26.934], "fitted": false, "label": null, "credit": null},
  boundaryErrorRetried: true,
  boundaryErrorStillShown: "Boundary unavailable Retry",
  boundaryPendingBefore: {"host": true, "outline": false},
  boundaryPendingAfter: {"outline": true},
  boundaryStaleSwitch: true,
  boundaryFl: {"host": true, "pid": "p5", "outline": true, "rings": 1, "attrib": "FIXTURE Florida Department of Revenue, Property Tax Oversight", "state": null, "bboxCenter": [-82.045, 26.934], "fitted": true, "label": "Aerial image with the parcel outline of this property (FIXTURE Florida Department of Revenue, Property Tax Oversight)", "credit": {"text": "Parcel outline: FIXTURE Florida Department of Revenue, Property Tax Oversight · Changes: FIXTURE: boundaries simplified for display · Source last refreshed by TAXACQ Oct 2, 2026 · Source publishes: Annual, about mid-August to early September · Outline is for orientation; it is not a survey and does not show ownership or title.", "links": []}},
  boundaryNoLicenceLink: {"outline": false, "credit": null},
  boundaryListNoCalls: 0,
  cardOutlineIdReads: 1,
  cardOutlineNotDeployed: {"calls": 0, "outlines": 0},
  cardOutlineOnlyListed: {"calls": ["p5"], "outlineCards": ["p5"], "attrib": "FIXTURE Utah Geospatial Resource Center (UGRC)", "creditInBubble": true, "creditLinks": ["CC BY 4.0", "Source disclaimer", "Dataset metadata"], "creditBelowPhoto": false, "noPageOverflow": true},
  cardOutlinePhone: {"outlineCards": ["p5"], "creditInBubble": true, "noPageOverflow": true},
  cardOutlineBubbleOpen: {"shown": true, "opensUpward": true, "unclipped": true, "inViewport": true, "saysOutline": true, "captionIsText": true, "buttonClear": true},
  boundaryLayout_desktop: {"overlayFills": true, "attribInside": true, "outlineInside": true, "captionClearsAttrib": true, "creditBelow": true, "noPageOverflow": true},
  boundaryLayout_tablet: {"overlayFills": true, "attribInside": true, "outlineInside": true, "captionClearsAttrib": true, "creditBelow": true, "noPageOverflow": true},
  boundaryLayout_phone: {"overlayFills": true, "attribInside": true, "outlineInside": true, "captionClearsAttrib": true, "creditBelow": true, "noPageOverflow": true},
  zeroOfferedNoInventory: {"eligibility": "OFFERED", "zeroCase": "NO_CURRENT_INVENTORY", "tracked": "1", "count": "title", "whyLabel": "Nothing listed right now.", "read": "Last complete read N ago · 1 source read", "saysExists": true, "links": ["State rules and sources →", "Official reference →"]}, // 2026-10-27: one fact one place
  zeroNoneWhenRows: {"zeroCase": "", "eligibility": "OFFERED", "whyLabel": null, "countEndsWith": "title"}, // 2026-10-27: one fact one place
  certStampNoRecord: null,
  certStampBlocked: { key: 'source-unavailable', label: 'Source unavailable', keptNotClosed: true },
  certStampStale: { key: 'source-stale', label: 'Not recently read', keptNotClosed: true },
  zeroLoadFailure: { zeroCase: 'SOURCE_FAILURE', eligibility: 'OFFERED', count: 'Count unavailable - load failed', whyLabel: 'The last read failed or was incomplete.', lastKnown: true, bareZero: false },
  zeroPartialRead: {"zeroCase": "SOURCE_FAILURE", "eligibility": "COUNTY_DEPENDENT", "health": "DEGRADED", "lastKnown": true, "count": "title"}, // 2026-10-27: one fact one place
  // 2026-10-27: #213 made Texas Available COUNTY_DEPENDENT, and no tracked ledger
  // in data/state_ledgers.csv is NOT_VERIFIED any more, so this case now reads
  // the county-dependent zero (the NOT_VERIFIED copy stays pinned in Python).
  zeroNotVerified: {"zeroCase": "COUNTY_DEPENDENT", "eligibility": "COUNTY_DEPENDENT", "health": "MANUAL", "whyLabel": "County by county.", "notAuthoritative": false, "read": "Last complete read N ago · 1 source read"},
  zeroNotImplemented: { zeroCase: 'NOT_IMPLEMENTED', eligibility: 'NOT_VERIFIED', tracked: '0', whyLabel: 'Not covered yet.', notProof: true },
  zeroEligibleButUntracked: { zeroCase: 'NOT_IMPLEMENTED', eligibility: 'COUNTY_DEPENDENT', tracked: '0', coverage: true },
  zeroPendingReview: {"customer": {"zeroCase": "SOURCE_RESTRICTED", "eligibility": "COUNTY_DEPENDENT", "count": "title", "whyLabel": "Source restricted or under review."}, "admin": {"zeroCase": "", "count": "title"}}, // 2026-10-27: one fact one place
  zeroCountyDependent: {"zeroCase": "COUNTY_DEPENDENT", "eligibility": "COUNTY_DEPENDENT", "whyLabel": "County by county.", "counties": "Alcona, Alger, Allegan, Alpena, Antrim, Arenac, Baraga, Barry, Bay, Benzie, Berrien, Branch, Calhoun, Cass, Charlevoix, Cheboygan, Chippewa, Clare, Clinton, Crawford, Delta, Dickinson, Eaton, Emmet, Genesee, Gladwin, Gogebic, Grand Traverse, Gratiot, Hillsdale, Houghton, Huron, Ionia, Iosco, Iron, Isabella, Jackson, Kalamazoo, Kalkaska, Kent, Keweenaw, Lake, Lapeer, Leelanau, Lenawee, Livingston, Luce, Mackinac, Manistee, Marquette, Mason, Mecosta, Menominee, Missaukee, Monroe, Montcalm, Montmorency, Muskegon, Oakland, Oceana, Ogemaw, Ontonagon, Osceola, Oscoda, Otsego, Ottawa, Presque Isle, Roscommon, Saginaw, Sanilac, Schoolcraft, Shiawassee, St"},
  zeroNotOfferedUnclaimed: { notOffered: false, offered: 'OFFERED' },
  zeroStripToRules: { hash: '#/rules', block: true, blocks: [['AUCTIONS', 'OFFERED', 'TRACKED'], ['AVAILABLE', 'OFFERED', 'TRACKED'], ['LIENS_CERTIFICATES', 'OFFERED', 'TRACKED']], strips: 3, noScores: true },
  gateCustomer: {"auction": {"cards": ["p1", "p10", "p12", "p5", "p6", "p7", "p8", "p9"], "zero": "", "count": "title", "withheld": "2 records withheld pending verification (1 no verified acquisition path, 1 stale observation or sale date)", "withheldN": "2", "chips": [], "para": null}, "laft": {"cards": ["p15"], "zero": "", "count": "title", "withheld": "2 records withheld pending verification (1 no verified acquisition path, 1 source or rules under review)", "withheldN": "2", "chips": [], "para": null}, "certificate": {"cards": [], "zero": "WITHHELD", "count": "title", "withheld": "1 record withheld pending verification (1 stale observation or sale date)", "withheldN": "1", "chips": [], "para": null}, "searchHits": 0, "map": {"head": "Where these are 1 shown across 1 county", "pins": 1}, "tile": {"val": "1", "sub": "property across 1 county · 2 withheld pending verification"}, "csvRows": 1}, // 2026-10-27: one fact one place; audit F99 (2026-11-02): one property reads "property"
  gateAdmin: {"auction": {"cards": ["p1", "p10", "p11", "p12", "p5", "p6", "p7", "p8", "p9"], "zero": "", "count": "title", "withheld": "2 records withheld pending verification (1 no verified acquisition path, 1 stale observation or sale date)", "withheldN": "2", "chips": [], "para": null}, "laft": {"cards": ["p14", "p15", "p3"], "zero": "", "count": "title", "withheld": "2 records withheld pending verification (1 no verified acquisition path, 1 source or rules under review)", "withheldN": "2", "chips": [], "para": null}, "certificate": {"cards": ["p4"], "zero": "", "count": "title", "withheld": "1 record withheld pending verification (1 stale observation or sale date)", "withheldN": "1", "chips": ["ADMIN_ONLY_STALE"], "para": null}, "searchHits": 1, "map": {"head": "Where these are 3 shown across 3 counties", "pins": 3}, "tile": {"val": "3", "sub": "properties across 3 counties · 2 withheld pending verification"}, "csvRows": 3}, // 2026-10-27: one fact one place
  gateOff: { withheld: [null, null, null], chips: [], cards: ['p15', 'p3'], para: null },
  gatePageAdminWithheld: { open: true, hash: '#/lands/p3', gate: 'ADMIN_ONLY_NO_PATH', reached: 'Source and rules verified', reasons: ['PATH_NOT_FOUND'], path: 'Acquisition path evidence: county-level · not found · No official acquisition page has been found for this county.', remediation: 'To publish: Add candidate pages (data/acquisition_candidate_pages.csv) and capture them.', banner: 'ADMIN_ONLY_NO_PATH', visibleNo: true, allPassed: false },
  gatePageCustomerPublished: { open: true, hash: '#/lands/p15', gate: 'CUSTOMER_PUBLISHED', reached: null, reasons: [], path: null, remediation: null, banner: null, visibleNo: false, allPassed: true },
  gatePageCustomerWithheldDeepLink: { open: false, hash: '#/lands', gate: null, reached: null, reasons: [], path: null, remediation: null, banner: null, visibleNo: false, allPassed: false },
  gatePageOff: { open: true, hash: '#/lands/p15', gate: '', reached: null, reasons: [], path: null, remediation: null, banner: null, visibleNo: false, allPassed: false },
  rulesCoverage: {"AUCTIONS": {"cov": ["Horry published", "Oconee published", "York published"], "here": "Georgetown County: not covered by a tracked source or verified procedure.", "covered": "0"}, "AVAILABLE": {"cov": ["Georgetown published", "Greenville published", "Horry published"], "here": "Georgetown County: covered - published.", "covered": "1"}, "LIENS_CERTIFICATES": {"cov": [], "here": "Georgetown County: not covered by a tracked source or verified procedure.", "covered": "0"}},
  rulesHistory: {"entries": [["tax_sale_model", "1"], ["tax_sale_list_source", "1"]], "versions": 2, "notFixedPrice": true},
  rulesTn: { title: 'Tennessee tax-sale rules', ledgers: { AUCTIONS: 'NOT_TRACKED', AVAILABLE: 'TRACKED', LIENS_CERTIFICATES: 'NOT_TRACKED' },
    verifiedWithoutStatus: 0, unverifiedLabelled: true, noScores: true, hash: '#/rules', visible: true, hasItems: true },
  // Georgetown's own rules appear for Georgetown and never for Horry.
  rulesCounty: { georgetown: ['Georgetown County only'], horry: [], gtTitle: 'South Carolina tax-sale rules - Georgetown County' },
  rulesFl: { ledgers: { AUCTIONS: 'TRACKED', AVAILABLE: 'TRACKED', LIENS_CERTIFICATES: 'TRACKED' }, unverifiedLabelled: true, verifiedWithoutStatus: 0 },
  rulesFromProperty: { county: 'Shelby', text: 'Tennessee tax-sale rules for Shelby County →' },
  rulesFromPropertyLanded: { hash: '#/rules?county=Shelby', shown: true, modalClosed: true },
  tnVisibility: {"admin": {"stateOption": true, "stateSelected": "TN", "tabs": ["Available", "Auctions", "Liens & Certificates"], "countLaft": "1", "cardRendered": true, "withheld": null, "emptyHead": false, "redeemable": false, "mapCount": "1 shown across 1 county", "detail": {"program": true, "sourceStatus": true, "noTaxDeedWords": true, "noPurchaseLink": true, "listNotPurchase": true, "noAuctionDate": true}}, "customer": {"stateOption": true, "stateSelected": "TN", "tabs": ["Available", "Auctions", "Liens & Certificates"], "countLaft": "0", "cardRendered": false, "withheld": null, "emptyHead": true, "redeemable": false, "mapCount": "Nothing matches the current filters"}},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  countyOnlyImagery: {"countyOnly": true, "drawn": true, "noPoint": true, "caption": ["Bay County", "County property appraiser ↗"]},  // 2026-10-27: docked county bar / location panel
  desktopSiteNotice: {"desktopSite": {"shown": true, "readable": true, "first": true}, "dismissedStaysHidden": true, "phone": {"shown": false}, "laptop": {"shown": false}},
  // 2026-10-05 Available amount semantics + acquisition cost / forms.
  amountSemantics: {"fl54": [{"county": "Bay", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Citrus", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Duval", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Escambia", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Gadsden", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Hernando", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Hillsborough", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Indian River", "state": "partial", "label": "Original opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Leon", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Levy", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Orange", "state": "partial", "label": "Minimum purchase amount", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Osceola", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "Palm Beach", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}, {"county": "St. Lucie", "state": "partial", "label": "Opening bid", "current": false, "cardSaysPurchasePrice": false, "cardSaysNotPriceToBuy": true}], "fl54Total": 54, "minimum": "Minimum purchase amount", "horryColumn": "Minimum bid", "citrusExpired": {"state": "official_expired", "label": "Total due", "value": null, "display": "Expired", "current": false, "cardShowsExpired": true, "cardShows27689AsHeadline": false, "cardExpiredNote": true, "blockOpeningBid": true, "blockOfficialExpired": false, "blockSource": true}, "citrusCurrent": {"state": "official_current", "label": "Total due from purchaser", "value": 27689.42, "current": true, "card": true, "block": false, "provenance": false}, "history": {"count": 1, "current": 27689.42, "line": true}, "values": {"headline": 2607, "taxNotOnFile": true, "never40000AsTax": true, "never50000AsPrice": true}, "unpublishedWithValue": {"label": "Price", "display": "Not published", "value": null}, "certificate": "Certificate amount", "noDoubleCount": {"known": 22916.7, "complete": true, "additions": ["interest=100", "omitted_taxes=20000", "doc_stamps=200", "recording_fees=10"], "officialState": "expired", "official": 22916.7, "headlineIsNotKnown": true}, "partialKnown": {"known": 2706.7, "complete": false}, "noData": {"known": 2606.7, "knownAdditions": 0, "cannotCalc": true, "included": true, "noYearCount": true, "officialNotOnFile": false, "neverPurchasePrice": true}, "additionsScope": {"sc": 0, "realtdm": 3}, "otherSources": {"realtdm": "Base purchase price", "putnam": "Estimated purchase price", "tx": "Minimum bid (vendor listing)", "ok": "The county's suggested starting bid in a bidding process - not a purchase price.", "mi": "Not published"}, "forms": {"list": [["Statement request form", "Required by the county's published steps", "Offline - download, complete and submit as the steps say", "https://www.duvalclerk.example/request-form.pdf"]], "shown": true, "statementRequest": false, "applicationLinkKept": true, "onlyRowUrls": true}, "formNotRequired": ["Published by the county - the source does not say it is required"], "noPath": {"notYet": true, "cta": true, "hrefs": ["https://example.invalid/gadsden-list", "https://example.invalid/gadsden-list", "https://example.invalid/gadsden-list"]}, "horryNotBuyNow": {"buyNow": false, "purchaseFor": false, "bidForm": true}, "louisiana": {"state": "not_published", "label": "Price", "value": null, "display": "Application required", "current": false, "headline": ["Price", "Application required"], "basis": "You make an offer - the price is negotiated", "advancedCosts": true, "notInPrice": true, "assessedNeverPrice": true}, "texas": {"liberty": {"state": "vendor", "label": "Minimum bid (vendor listing)", "value": 900, "display": "$900.00", "current": false, "headline": ["Minimum bid (vendor listing)", "$900"], "basis": "Minimum bid - you bid at or above it"}, "galveston": {"state": "vendor", "label": "Minimum bid (vendor listing)", "value": 4451.95, "display": "$4,451.95", "current": false, "headline": ["Minimum bid (vendor listing)", "$4,452"], "basis": "Minimum bid - you bid at or above it"}, "deposit": true, "depositSeparate": true, "depositNotAdded": true}, "michigan": {"side": {"state": "program_price", "label": "Published program price", "value": 100, "display": "$100.00", "current": false, "headline": ["Published program price", "$100"], "basis": "Price set by the owner's published program (dated)"}, "sideDated": true, "neighborhood": {"state": "program_price", "label": "Published program price", "value": null, "display": "See program terms", "current": false, "headline": ["Published program price", "See program terms"], "basis": "Price set by the owner's published program (dated)"}, "marketed": {"state": "not_published", "label": "Price", "value": null, "display": "Not published", "current": false, "headline": ["Price", "Not published"], "basis": "No amount is published by the source"}, "oceana": {"state": "not_published", "label": "Price", "value": null, "display": "Application required", "current": false, "headline": ["Price", "Application required"], "basis": "You submit a proposal on the owner's application"}}, "southCarolina": {"georgetown": {"state": "partial", "label": "Opening bid", "value": 3200, "display": "$3,200.00", "current": false, "headline": ["Opening bid", "$3,200"], "basis": "Submitted / sealed bid - the government decides and states the amount due"}, "totalAfterDecision": true, "noStatementRequest": true, "noAdditions": true, "horry": {"state": "partial", "label": "Minimum bid", "value": 1500, "display": "$1,500.00", "current": false, "headline": ["Minimum bid", "$1,500"], "basis": "Submitted / sealed bid - the government decides and states the amount due"}}, "otherStates": {"mo": {"state": "not_published", "label": "Price", "value": null, "display": "Not published", "current": false, "headline": ["Price", "Not published"], "basis": "No amount is published by the source"}, "ok": {"state": "unspecified", "label": "Suggested initial bid (county's column)", "value": 1500, "display": "$1,500.00", "current": false, "headline": ["Suggested initial bid (county's column)", "$1,500"], "basis": "Submitted / sealed bid - the government decides and states the amount due"}, "pa": {"state": "partial", "label": "Minimum bid", "value": 700, "display": "$700.00", "current": false, "headline": ["Minimum bid", "$700"], "basis": "Submitted / sealed bid - the government decides and states the amount due"}, "mn": {"state": "partial", "label": "Minimum bid", "value": 9000, "display": "$9,000.00", "current": false, "headline": ["Minimum bid", "$9,000"], "basis": "Minimum bid - you bid at or above it"}, "realtdm": {"state": "base", "label": "Base purchase price", "value": 4774.04, "display": "$4,774.04", "current": false, "headline": ["Base purchase price", "$4,774"], "basis": "Base price - the items below are added on top"}, "putnam": {"state": "estimate", "label": "Estimated purchase price", "value": 800, "display": "$800.00", "current": false, "headline": ["Estimated purchase price", "$800"], "basis": "The source's own estimate"}}, "unknownSemantics": {"state": "unspecified", "label": "Amount type not published", "value": 1234, "display": "$1,234.00", "current": false, "headline": ["Amount type not published", "$1,234"], "basis": null, "noAdditions": true}, "publishedPriceNoTerms": {"state": "price", "label": "Purchase price", "value": 5000, "display": "$5,000.00", "current": false, "headline": ["Purchase price", "$5,000"], "basis": null}, "flKnownTax": {"tax": true, "partialKnown": true, "officialSeparate": true}},
  acqP3CostLabels: ["How the price is set", "Opening bid", "Added on top", "Known tax obligation", "Known amount", "Official total due"],
  acqP3CostText: "How the price is set Opening / minimum amount - the items below are added on top Source wording Opening bid $2,000.00 Not the price to buy now: the county's total adds omitted taxes, accrued interest and deed fees. Request the current Lands Available statement from the clerk. Added on top Interest accrued on the listed figure since it was set Not on file Taxes that came due after the listed figure was set (omitted / subsequent years' taxes) Not on file Documentary stamp tax on the deed Not on file Recording fees Not on file Already inside the opening bid (F.S. 197.502(6)) and never added again: the outstanding tax certificates, the delinquent, omitted and current taxes then due, interest, and the costs and fees as of when the opening bid was set - plus half the assessed value on homestead property. Known tax obligation Not on file Which later tax years are owed, and how much, is printed on the official statement - this app holds no tax-bill amount (assessed / taxable values are property values, not taxes owed). Known amount Cannot be calculated None of the items added on top has an amount on file - the listed figure alone is not the amount due. Official total due Not on file The clerk's Lands Available statement - request it from the clerk; it is valid only until the date printed on it.",
  acqP3Forms: ["Current official statement of the amount due Request from the office The clerk's Lands Available statement - request it from the clerk; it is valid only until the date printed on it. Request it via e-mail taxdeeds@bayclerk.example.gov."],
  acqP3NeverPurchasePrice: true,
  laSevenQuestions: {"order": ["How do I acquire it?", "Who do I contact?", "What does the source say I need to pay?", "What is this?", "What form do I need?", "Where do I submit it?", "What is the official source?"], "pay": true, "form": true, "formMarked": true, "submitByMail": true, "contactPhone": true, "official": true, "noBuyNow": true},
  savedAcquisition: {"shown": true, "method": true, "amount": true, "formLink": true, "listing": true, "oneList": true},
  savedReopen: {"open": true, "hash": true, "atAcquire": true},
  laStrippedAcquisition: {"multiStep": true, "office": true, "confirmFirst": true, "requestForm": true, "evidenceLink": true, "notPending": true, "noBuyNow": true, "noUndefined": true},
  acqEvidenceNoBorrow: {"otherCounty": null, "otherType": null, "same": true},

  // Paid beta (2026-10-05): access / entitlement / plan / billing / legal / support.
  paidLegacyAccess: ["tester", "tester_beta", "legacy", "preview"],
  paidLegacyVisibility: {"approvedPaidBeta": true, "approvedNotPaidBeta": true, "grandfathered": true, "undecided": true, "unreviewed": true, "blocked": false},
  paidLegacyBilling: ["Access: Member", "Why: Approved by an administrator.", "Billing: Not set up for this deployment yet - access comes from an administrator's approval.", "Inventory: Tester preview: approved sources plus sources still under review, each labelled."],
  paidTesterAccess: ["tester", "tester_beta", "entitlement", "preview"],
  paidTesterScLands: ["psc_horry1"],
  paidTesterReviewChips: ["Source review: Unreviewed · not customer-published"],
  paidTesterVisibility: {"approvedPaidBeta": true, "approvedNotPaidBeta": true, "grandfathered": true, "undecided": true, "unreviewed": true, "blocked": false},
  paidCustomerAccess: ["customer", "active", "entitlement", "paid", 5],
  paidCustomerLaShown: ["pla1", "pla2"],
  paidCustomerVisibility: {"approvedPaidBeta": true, "approvedNotPaidBeta": false, "grandfathered": false, "undecided": false, "unreviewed": false, "blocked": false},
  paidCustomerBilling: ["Access: Active", "Why: Paid subscription", "Plan: Monthly plan", "Subscription: Active", "Renews: <date>", "Inventory: The paid-beta sources: sources with an explicit approval for paid customers."],
  paidCustomerPortalButton: 0,
  paidCustomerScLands: {"shown": [], "chips": 0},
  paidCustomerScAuctions: ["psc1"],
  paidCustomerFlShown: 0,
  paidManualCustomer: {"access": "paid", "shown": ["pla1", "pla2"]},
  paidGraceBilling: ["Access: Payment failed - grace period", "Why: Payment failed - access continues during the 7-day grace period", "Plan: Paid beta - monthly", "Subscription: Payment failed - grace period", "Current period ends: <date>", "Payment: The last payment failed. Update your payment method in the billing portal.", "Inventory: The paid-beta sources: sources with an explicit approval for paid customers."],
  paidGracePortal: {"calls": [{"name": "billing-portal", "fields": []}], "redirects": ["#stub-stripe-portal"]},
  paidCancellingBilling: ["Access: Cancellation scheduled", "Why: Paid subscription", "Plan: Monthly plan", "Subscription: Cancellation scheduled", "Access ends: <date>", "Cancellation: Scheduled - you keep access until the end of the paid period.", "Inventory: The paid-beta sources: sources with an explicit approval for paid customers."],
  paidInactiveBillingOff: {"app": false, "pending": true, "plan": false, "auth": false},
  paidPlanScreens: {"app": false, "pending": false, "plan": true, "auth": false},
  paidPlanCard: "Paid beta - monthlyTEST PRICE / month The paid beta covers the sources approved for paid customers - a deliberately small, reviewed set, not every state or source the service collects. Sources still under review are not included.",
  paidPlanRowsLoaded: 0,
  paidCheckoutCall: {"calls": [{"name": "billing-checkout", "fields": []}], "redirects": ["#stub-stripe-checkout"]},
  paidCheckoutUnavailable: "Subscriptions are not open yet.",
  // Audit F66: customers never see config.js setup text; the admin-only note is not rendered for this customer.
  paidPlanIncomplete: {"subscribe": 0, "text": "Subscriptions are not open yet."},
  paidPaymentFailed: {"screens": {"app": false, "pending": false, "plan": true, "auth": false}, "state": "payment_failed", "text": "Your last payment failed and paid access is paused. Update your payment method to restore access.", "manage": 1},
  paidCancelled: {"app": false, "text": "Your subscription has ended. Subscribe again to restore access."},
  paidRedirectAloneNoAccess: {"app": false, "plan": true},
  paidActivatedAfterWebhook: {"app": true, "billingOpen": true, "role": "customer"},
  paidSupportTopics: ["support", "data", "source", "account", "billing", "technical", "deletion"],
  paidSupportUnconfigured: true,
  // Audit F66/F103: the "not complete" notice is never shown to visitors; missing values stay on <html data-legal-missing>.
  paidLegalPages: {"terms": {"h1": "Terms of Service", "unconfigured": false, "missing": "operatorName,effectiveDate,contactEmail,priceDisplay,governingLaw"}, "privacy": {"h1": "Privacy Policy", "unconfigured": false, "missing": "operatorName,effectiveDate,contactEmail"}, "acceptable-use": {"h1": "Acceptable Use Policy", "unconfigured": false, "missing": "operatorName,effectiveDate,contactEmail"}, "source-disclaimer": {"h1": "Source & Research Disclaimer", "unconfigured": false, "missing": "operatorName,effectiveDate"}},
  paidLegalConfigured: {"unconfigured": false, "operator": "Fixture Operator LLC", "contactHref": "mailto:fixture@example.com"},
  paidAuthLegalLinks: ["terms.html", "privacy.html", "acceptable-use.html", "source-disclaimer.html", "data-sources.html", "education-disclaimer.html", "partner-disclosure.html", "copyright.html", "accessibility.html"],
  paidAdminNoEmailBeforeReveal: true,
  paidAdminCustomers: {"status": "5 accounts: 1 member · 0 tester · 2 customer · 1 admin · 1 no access.", "rows": ["admin|admin_override|", "member|tester_beta|", "customer|active|", "customer|payment_failed_grace|Payment failed Oct 3, 2026", "inactive|inactive|"]},
  paidAdminCustomersLegacy: "Billing is not installed yet (migration 027 is not applied): access comes from approval only. 1 member · 0 tester · 1 admin · 0 no access.",
  // Boot resilience (2026-10-03).
  bootFallback: { authGate: true, source: "local", noted: true, panel: false },
  bootStalled: { panel: true, buttons: ["Reload", "Reset app cache and reload"], mentionsAppJs: true },
  bootNormalNoPanel: true,
  // Scale regression (2026-10-02): 30,002-row Wayne County.
  scaleListInitial: {"cardsInDocument": 50, "groupMore": "Show next 50 · showing 50 of 30,006", "tableRows": 200, "tableMore": "Show next 200 · showing 200 of 30,006", "domUnder15k": true},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  scaleListAfterMore: {"cards": 100, "groupMore": "Show next 50 · showing 100 of 30,006"},
  scaleSearch: 1,
  scaleMapCounty: {"mode": "clusters", "inView": 30005, "everyRowCounted": true, "nodesUnder500": true, "strip": "100/30006", "stripCards": 100},
  scaleMapClusterZoom: { fewerInView: true, back: '← All of Wayne' },
  // Detroit customer subset + Available as the default inventory (2026-10-03).
  detroitSubsetAdmin: {"ids": ["pmi_dlba1", "pmi_dlba2", "pmi_dlbs1", "pmi_dlbs2", "pmi_dlbs3", "pmi_dlbs4"], "reasons": {"pmi_dlba1": "not_structure", "pmi_dlba2": "not_structure", "pmi_dlbs1": "in_subset", "pmi_dlbs2": "in_subset", "pmi_dlbs3": "not_selected", "pmi_dlbs4": "not_selected"}, "chips": ["not_selected", "not_selected", "not_structure", "not_structure"], "chipText": "Not included in current Detroit customer subset", "note": "Detroit Land Bank: 6 collected · 4 with a verified structure in the source's own status · 2 in the customer subset (deterministic ~50%). You see every collected record; those outside the subset are labelled and stay collected. The subset still passes the publication gate: source review is separate.", "statusesUntouched": true},
  detroitSubsetPreview: {"ids": ["pmi_dlbs1", "pmi_dlbs2"], "note": "Detroit Land Bank: 6 collected · 4 with a verified structure in the source's own status · 2 in the customer subset (deterministic ~50%). Only the customer subset is shown here. The subset still passes the publication gate: source review is separate.", "reviewChips": 2, "subsetChips": 0},
  detroitSubsetPreviewMap: ["pmi_dlbs1", "pmi_dlbs2"],
  detroitSubsetVectors: {"cases": 50, "mismatches": []},
  availDefaultLanding: {"FL": {"hash": "#/lands", "activeTab": "laft", "cards": true, "ledgers": ["laft"]}, "LA": {"hash": "#/lands", "activeTab": "laft", "cards": true, "ledgers": ["laft"]}, "WY": {"hash": "#/auctions", "activeTab": "auction", "cards": true, "ledgers": ["auction"]}},   // 2026-10-04: WY fixture row pwy1 (landing-ledger test)
  // Acquisition-path semantics (2026-10-03): Horry's county-wide bid-form PDF.
  acqPathHorryDetail: {"modes": ["bid"], "saysOnline": false, "saysPropertyLink": false, "saysBid": true, "pdfLinks": ["Bid form →", "Download bid form", "Bid form →", "County process page →", "Application form to download (published by the source) →", "Horry County Forfeited Lands Commission - FLC Bid Form ↗", "Application / purchase instructions →", "The office's page ↗", "The office's page ↗", "The office's page ↗", "The office's page ↗", "The office's page ↗", "The office's page ↗", "Download the form - complete and submit it offline →"], "pathEvidence": true},
  // Collection vs customer publication (2026-10-02).
  devVisAdminMiLands: {"cards": 6, "reviewChips": ["Source review: Unreviewed · not customer-published", "Source review: Unreviewed · not customer-published", "Source review: Unreviewed · not customer-published", "Source review: Unreviewed · not customer-published", "Source review: Unreviewed · not customer-published", "Source review: Unreviewed · not customer-published"], "programs": ["Marketed Structure For Sale", "Marketed Structure For Sale", "Marketed Structure For Sale", "Marketed Structure For Sale", "Own It Now", "Side Lot For Sale"], "pending": null, "withheld": null},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  devVisAdminDetail: {"banner": "Source review: Unreviewed. This record comes from a source awaiting customer-publication review - shown to you as an admin. It is not customer-published. Its availability below is the source's own statement and is a separate fact.", "reviewRow": "Source publication review: Unreviewed Customer-visible: No (shown to you as an admin) Customer-publication gate: Not enforced on this deployment (migration 031 not applied) Source program / status: Side Lot For Sale Detroit customer subset: Not included in current Detroit customer subset - no structure in the source's own status (vacant lot or program record) · structure evidence: none in the source's status", "identifier": true, "program": true, "lastRead": true, "neverApproved": true},
  devVisAdminDash: null,   // remediation 2026-10-10: the operator panel lives in admin.html (adminInventory* below)
  devVisCustomerDashPanel: false,
  devVisCustomerMiLands: {"cards": 0, "reviewChips": [], "programs": [], "pending": null, "withheld": null},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  devVisCustomerScLands: {"cards": 0, "reviewChips": [], "programs": [], "pending": null, "withheld": null},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  devVisPreviewScLands: { cards: 1, reviewChips: ['Source review: Unreviewed · not customer-published'], programs: [], pending: '1 record from sources awaiting customer-publication review is shown in customer preview mode, each labelled "Source review". Customers in published mode do not see it.', withheld: null },
  // AVAILABLE coverage: the zero names its reason; Florida (rows present) shows none.
  availCoverage: {"MI": {"status": null, "text": "", "cards": 0}, "CO": {"status": null, "text": "", "cards": 0}, "WY": {"status": null, "text": "", "cards": 0}, "FL": {"status": null, "text": "", "cards": 2}}, // 2026-10-27: one fact one place
  // Multi-state product branding (2026-10-02).
  brandGate: {"index.html": {"tagline": "Tax Acquisition Intelligence", "sub": true, "loginNoState": true, "signupNoState": true, "resetNoState": true, "titleOwnStateOnly": true}, "tx.html": {"tagline": "Tax Acquisition Intelligence", "sub": true, "loginNoState": true, "signupNoState": true, "resetNoState": true, "titleOwnStateOnly": true}, "la.html": {"tagline": "Tax Acquisition Intelligence", "sub": true, "loginNoState": true, "signupNoState": true, "resetNoState": true, "titleOwnStateOnly": true}, "mi.html": {"tagline": "Tax Acquisition Intelligence", "sub": true, "loginNoState": true, "signupNoState": true, "resetNoState": true, "titleOwnStateOnly": true}, "wy.html": {"tagline": "Tax Acquisition Intelligence", "sub": true, "loginNoState": true, "signupNoState": true, "resetNoState": true, "titleOwnStateOnly": true}},
  brandSwReload: {"signedOutInstalls": 0, "ready": true, "controlled": true, "tagline": "Tax Acquisition Intelligence", "noState": true, "cache": ["tdw-shell-v312"]},
  brandShell: { shellNoOtherState: true, dataSourcesHead: true, title: "Auctions · TAXACQ — Michigan" },
  brandMiWhat: { michigan: true, noFlorida: true },
  brandFlContext: { title: "Available · TAXACQ — Florida", floridaCopy: true },
  brandTxContext: { title: "Available — Struck-off property · TAXACQ — Texas", ledgerTab: "laft", hash: "#/lands" },
  brandStateSwitch: { file: "wy.html", hash: "#/lands", state: "WY" },
  brandEmptyState: { says: true, neverUnsupported: true, stillListed: true, selected: "WI" },

  webpImageRenders: '160x120',
  // Customer monitoring sprint (2026-10-01)
  monPagedSameCards: true,
  monPagedMoreCalls: true,
  monParityMismatches: [],
  remnantParityMismatches: [],
  monAlertsBadge: '1',
  monSsStorage: 'Saved to your account. The s',
  monSsItems: 1,
  monSsCounts: '2 matching · 0 new · 0 changed · 0 no longer matching',
  monSsAlertsToggle: 1,
  monSsAppliedLedger: 'laft',
  monFiltersRow: 9,   // + Source, + Acquisition method (2026-10-05)
  monWatchedCards: ['p15', 'p3'],
  monAcqVerifiedCards: ['p15', 'p3'],
  monResetClearsAcq: 'any',
  monCsvHas: true,
  monDetailSection: 1,
  monDetailStatus: 'Saved.',
  monDetailHistory: ['acquisition_path_changed', 'removed'],
  monDetailNeverSold: true,
  monDetailNavPill: 1,
  monAlertItems: 2,
  monAlertEmailNotOffered: true,
  monAlertsBadgeAfterRead: true,
  monWatchServerChanges: 2,
  monAnalyticsEvents: ['search_performed', 'session_start'],
  investorEvents: ['state_selected', 'property_viewed', 'acquisition_section_viewed', 'county_selected', 'map_used'],
  investorAcqLinkEvent: true,
  investorEventsNoUrls: true,
  monAnalyticsNoText: true,
  monNoneHistory: 'Server change history is not available yet.',
  monNoneStorage: 'Saved in this browser only - t',
  monNoneCounts: ['2 matching', '1 new', '1 changed', '1 no longer matching'],
  monNoneRemovedWording: '9 Gone Rd · Bay · no longer in the current data - not a sale',
  monNoneAlertsToggle: 0,
  monNoneCountsAfterSeen: ['2 matching', '0 new', '0 changed', '0 no longer matching'],
  monNoneAlerts: 1,
  monNoneRuns: 1,
  monDashRuns: ['fl_realauction:812 observed / 14 new / 40 changed / 9 no longer listed', 'fl_laft_html:120 observed / 3 new / 5 changed / 2 no longer listed / 1 listed again'],
  acqWithheldLineCount: 0,
  acqP16State: 'none',
  acqP16Rows: ['Acquisition path | Not yet verified', 'Evidence status | No official acquisition process foundThe Tax Assessor-Collector page links a \'Tax Sale Property Listing\' document (Last-Modified 2017) that only says to contact a delinquent-tax counsel or obtain a list from the Tax Office; commissioners-court agendas approve resale bids requested through the counsel. No county list or buyer procedure (checked Oct 25, 2026)', 'Acquisition authority | County tax assessor-collector / taxing units', 'How to acquire | See the official source for current instructions.', 'Official availability source | Open official source →', 'Online purchase | No online purchase link on file'],
  acqP16SourceHref: 'https://taxsales.lgbs.com/',
  acqP16NoCta: 1,
  acqP16PendingNotError: true,
  acqP3Heads: ["How do I acquire it?", "Who do I contact?", "What does the source say I need to pay?", "What is this?", "What form do I need?", "Where do I submit it?", "What is the official source?"],   // 2026-11-10: how + contact lead the first screen
  acqP3Cta: 'Contact county to purchase | mailto:taxdeeds@bayclerk.example.gov',
  acqP3Labels: ["Method", "Instructions", "Applies to", "Handled by", "Phone", "By e-mail", "Official source", "Official availability listing", "Last verified", "Acquisition authority", "Online purchase", "Listing last read"],
  acqP3Availability: 'View official availability → | https://x/list.pdf',
  acqP3FirstSection: 'acquire',
  acqP3NoScoreWords: true,
  acqTxWhy: 'It did not sell at a tax sale, so it went to the taxing units: the local governments the unpaid taxes are owed to.',
  acqTxCta: 'View purchase instructions | https://www.galveston.example.gov/sheriff-sale-information',
  acqTxAvailability: 'View the tax-sale listing (delinquent-tax counsel) → | https://taxsales.lgbs.com/',
  acqTxOfficial: 'Sheriff Sale Information (fixture) → | https://www.galveston.example.gov/sheriff-sale-information',
  acqTxVerified: 'Oct 1, 2026',
  appVisible: true,
  typeDropdownOpenOnLoad: false,
  countyDropdownOpenOnLoad: false,
  countyGroupOpenOnLoad: true,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  countyGroupCount: 9,
  // Tab labels became page names ("Auctions", not "Tax Deeds / Auctions") and
  // each carries a leading icon span - now an inline aria-hidden <svg>, not
  // an emoji character, so it contributes no text and allTextContents()
  // returns the bare label.
  // Auctions is 9, not 11: the tab counts what the ledger will actually show,
  // so the past-due row (archive-only) and the gone row whose grace period has
  // expired are both excluded. Neither is reachable from this tab, and
  // advertising them made the number disagree with the list underneath it.
  ledgerTabCounts: ["Available", "Auctions", "Liens & Certificates"],   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  auctionTabOnByDefault: true,

  // --- per-ledger pages ---
  freshnessBadgesForNormalUser: 0,
  countyGroupsPresentForThatCheck: true,
  // Gone for everyone now, admin included.
  freshnessBadgesForAdmin: 0,
  desktopAuctionListSingleColumn: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  desktopViewdetailsSingleSurface: { modalHidden: true, panelShows: true, hashNamesProperty: true },
  // Phase 20 regression coverage for the desktop persistent panel surface -
  // same fixture property and same math as the modal's calcInitial*/calc*AfterInput
  // checks above, read from #detailPanel's own result elements instead.
  // NOTE: this is a different fixture property than the mobile-viewport
  // modal check above (the desktop block navigates fresh to #/auctions and
  // opens whichever card sorts first there), so the dollar figures differ -
  // what matters, and is what this regression test actually verifies, is
  // that adding $5,000 repair + $1,000 lien buffer moves both results down
  // by exactly that $6,000 combined amount, which it does here.
  detailPanelCalcDrawerPresent: 1,
  detailPanelCalcInitialMaxBid: '$47,200',
  detailPanelCalcInitialNet: '+$106,893',
  detailPanelCalcNetAfterInput: '+$100,893',
  detailPanelCalcMaxBidAfterInput: '$41,200',
  // Single column, not multi: the explore-shell's "split" view (list + county
  // map, the default at >=1024px - see explore.js's storedMode()) narrows
  // #main's own column well below the 360px x2 the LAFT grid rule
  // (minmax(360px,1fr) auto-fill) needs to ever produce a second track at
  // this test's 1280px viewport. The multi-column CSS rule itself is
  // untouched; the map split view just leaves it no room to fire.
  desktopLaftListIsMultiColumn: true,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  desktopCertListSingleColumn: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  desktopCertCardIsRow: true,
  watchlistChipLabel: 'Properties 0/50',
  ledgerHashes: ['#/auctions', '#/lands', '#/certificates'],
  ledgerDocAttr: ['auction', 'laft', 'certificate'],
  ledgerHeadings: ['Auctions', 'Available', 'Liens & Certificates'],
  ledgerTitles: [
    'Auctions · TAXACQ — Florida',
    'Available · TAXACQ — Florida',
    'Liens & Certificates · TAXACQ — Florida'
  ],
  everyLedgerHasHowLine: true,
  everyLedgerHasFactsLine: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  ledgerAccentsAllDifferent: true,
  certHidesTypeLienAssessed: [true, true, true],
  auctionKeepsTypeLienAssessed: [false, false, false],
  archiveRowHiddenPerLedger: [false, true, true],
  archiveRowVisuallyHiddenPerLedger: [false, true, true],
  // sea rect, 3 neighbouring states, 4 orientation labels, 67 counties
  basemapLayers: '1,3,4,67',
  basemapViewBox: '-120 -130 1170 1115',
  railMatchesBubbles: true,
  railIsSortedDescending: true,
  railHiddenWhenZoomed: true,
  contextLabelsHiddenWhenZoomed: true,
  mastheadLeftovers: '',
  topbarHasBrandAndAccount: true,
  mastheadHasNoBrandOrAccount: '',
  generatedLivesInTerms: true,
  cardsWithoutExactlyOneStatus: 0,
  cardsOnScreenForThatCheck: true,
  staleCardsPresent: true,
  legendSwatchCount: 0,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  deepLinkLandsOnCertificates: true,
  deepLinkHeading: 'Liens & Certificates',
  cardCount: 9,
  // All 67 counties now show (busiest-first, then alphabetical among the
  // zero-count ones) instead of only the ~8 with live scraped data - see
  // ALL_COUNTIES in app.js.
  countyChipLabels: ["Duval (2)", "Escambia (2)", "Marion (2)", "Alachua (1)", "Brevard (1)", "Charlotte (1)", "Baker (0)", "Bay (0)", "Bradford (0)", "Broward (0)", "Calhoun (0)", "Citrus (0)", "Clay (0)", "Collier (0)", "Columbia (0)", "DeSoto (0)", "Dixie (0)", "Flagler (0)", "Franklin (0)", "Gadsden (0)", "Gilchrist (0)", "Glades (0)", "Gulf (0)", "Hamilton (0)", "Hardee (0)", "Hendry (0)", "Hernando (0)", "Highlands (0)", "Hillsborough (0)", "Holmes (0)", "Indian River (0)", "Jackson (0)", "Jefferson (0)", "Lafayette (0)", "Lake (0)", "Lee (0)", "Leon (0)", "Levy (0)", "Liberty (0)", "Madison (0)", "Manatee (0)", "Martin (0)", "Miami-Dade (0)", "Monroe (0)", "Nassau (0)", "Okaloosa (0)", "Okeechobee (0)", "Orange (0)", "Osceola (0)", "Palm Beach (0)", "Pasco (0)", "Pinellas (0)", "Polk (0)", "Putnam (0)", "Santa Rosa (0)", "Sarasota (0)", "Seminole (0)", "St. Johns (0)", "St. Lucie (0)", "Sumter (0)", "Suwannee (0)", "Taylor (0)", "Union (0)", "Volusia (0)", "Wakulla (0)", "Walton (0)", "Washington (0)"],
  filtersOpenAfterClick: true,
  brevardGroupMeta: "", // 2026-10-27: one fact one place
  brevardGroupCount: 0,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  alachuaGroupMeta: "", // 2026-10-27: one fact one place
  expandAllLabelBeforeClick: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  expandAllLabelAfterClick: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  allCountyGroupsOpenAfterExpandAll: true,
  brevardCardVisibleAfterExpandAll: true,
  // Phase 72: kind-driven FL card CTA
  flCardCtaSale: { kind: 'sale' },
  flCardCtaSaleText: "View sale listing", // 2026-10-27: one fact one place
  flCardCtaProperty: { text: 'View property listing', kind: 'property' },
  flCardCtaInfo: { text: 'View county tax-sale information', kind: 'info' },
  flCardCtaNoKind: { text: 'View listing', kind: 'unknown' },
  brevardBannerPill: 'Online',
  brevardBannerText: 'Deposit required in advance via the auction site.',
  charlotteBannerPill: 'Note',
  charlotteBannerText: 'Shared site with foreclosure sales - confirm you are on a TAXDEED auction.',
  bakerBannerCount: 0,
  brevardOpenAfterManualCollapse: false,
  brevardOpenAfterManualReopen: true,
  bidMinCardCountAfter: 2,
  bidMinBeforeCount: 9,
  priceMinInputFollowsSlider: '10000',
  priceMaxInputBlankWhenUncapped: '',
  priceMinSnappedToTypedMax: '9000',
  priceSliderMaxWithinStepOfTypedMax: true,
  priceCardCountAtTypedNineThousandBoth: 1,
  // Auction-ledger bids at or under $9,000: 5000, 8000, 3000, 6000, 4500,
  // 7000, 9000 (p3's $2,000 is Lands Available; p13 is past due; p2 closed).
  priceCardCountAfterEnterMinZero: 7,
  priceMinInputBlurredAfterEnter: true,
  priceCardCountAfterClearingMax: 9,
  priceSliderMaxBackToTrackEnd: '23',
  priceSearchButtonAbsent: true,
  // p1 (auction) + p4 (certificate); p13 is past due and computeMapRows()
  // excludes it, same as dashboardStats().
  stripCardCountForAlachua: 2,
  stripCardSelCountAfterClick: 1,
  previewVisibleAfterStripClick: true,
  previewTitleMatchesStripCard: true,
  pinSelMatchesStripSel: true,
  stripHoverLinksToPinWhenPresent: true,
  previewHiddenAfterSecondStripClick: true,
  stripCardSelCountAfterToggleOff: 0,
  // Phase 66: county + state lead the line on every card. p1's sale_date is
  // "today + 3", so the date itself moves.
  cardKickerFirst: /^Sale [A-Z][a-z]{2} \d{1,2}, \d{4}$/, // 2026-10-27: one fact one place
  cardKickerPhaseClassFirst: 'phase-soon',
  cardCaseLineFirst: 0,
  laftKicker: "Lands Available list · over the counter", // 2026-10-27: one fact one place
  laftCardFaceParts: { photo: true, price: true, cta: true, legacySpec: 0, legacyLedgerLine: 0, legacyStatGrid: 0, legacyPrimary: 0 },
  availFiltersHiddenOnAuctions: true,
  availFiltersShownOnAvailable: true,
  ledgerWithheldText: null,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  withheldRowNeverRendered: 0,
  // Fixture p15 was last read 2026-09-20: from 2026-10-05 on it is permanently
  // outside the 14-day window, so it is not "read recently" and counts as stale.
  availFilterCounts: { pathNone: 1, pathOnline: 0, amountPublished: 1, amountUnpublished: 1, statusAvailable: 2, statusClosed: 0, acreageHalf: 1, acreageTwo: 0, seenRecently: 0, afterReset: 2 },   // p3 (Bay) + p15 (Citrus): p15 has an instructions link, no published amount, 0.3 ac
  flAvailabilityEvidence: [
    // audit F58: customers read the basis in words, never the LIST_PRESENCE code.
    'Availability evidence | List presence - on the county\'s Lands Available list at the last read (F.S. 197.502(7)) · observed Aug 11, 2026',
    'Last verified | Read from the source Aug 11, 2026',
    'Source date | List dated Aug 10, 2026',
    'Purchase link source | No online purchase link on file',
    "Path evidence | Phone or mail process (published by the source; no online path) \u00b7 source-level \u00b7 Clerk's Lands Available page: call or e-mail the Tax Deed department for the current amount (fixture) \u00b7 observed Sep 30, 2026"   // acquisition-path sprint: p3 carries a verified county process (the gate withholds untyped rows)
  ],
  flProvLegendCount: 1,
  flPurchaseModeLine: "How to purchase | Phone or mail process (published by the source; no online path)",
  dashLedgerPanelRemoved: true,
  dashWithheldShownOnce: true,
  dashUnitBayUnavailable: '1',
  bayStripCardCount: 1,
  bayPinCount: 0,
  bayPreviewHasAvailability: true,
  bayPreviewHasPurchasePath: true,
  bayPreviewHasAmountKind: true,   // p3's purchase_amount_kind is OPENING_BID (the list's own label)
  // Phase 66: "At a glance" summary + section nav + photo states + show-on-map
  glanceBlockRemoved: 0,
  decGapNamesRegistration: false, // 2026-12-15: the county rule is verified in the Buyer's Guide
  detailNavLabels: ["Check first", "Money", "Property", "History", "Your notes", "Sources"],   // shell redesign: section nav reads as tabs   // customer-value sprint: the Auction decision block
  detailNavJumpScrolled: true,
  detailNavJumpMarksPill: true,
  showOnMapBtnText: 'Show county on the Map page',
  photoCardHasPhoto: 1,
  photoCardCaption: 'Aerial image · USDA NAIP',
  photoCardBannerHeightCapped: true,  // now a 4:3 frame, not a 170px cap
  photoNotCheckedText: "Location",   // 2026-11-30: no "not yet mapped" wording  // 2026-10-27: docked county bar / location panel
  photoNoCoverageText: "Location",  // 2026-10-27: docked county bar / location panel
  noHorizontalOverflowMobile: true,
  iconBtnHitAreaMobile: true,
  showOnMapClosesModal: true,
  showOnMapOpensMapPage: true,
  showOnMapCountySelect: 'Alachua',
  showOnMapCanvasZoomed: true,
  showOnMapPreviewVisible: true,
  showOnMapPreviewTitle: '1 Main St',
  showOnMapStripSelCount: 1,
  // Phase 67: map workspace, pin selection, imagery hierarchy
  placeholderLocationText: {"text": "County property records ↗", "https": true, "newTab": true},  // 2026-10-27: docked county bar / location panel
  mapToolbarHoldsBasemapToggle: 1,
  mapWorkspaceTwoColumns: true,
  mapStageTallDesktop: true,
  mapSvgFillsStageHeight: true,
  mapSidePanelVisible: true,
  mapImageryToggleHiddenOnOutline: true,
  mapOldCardHeadGone: 0,
  charlottePinCount: 1,
  stripVerticalOnDesktop: true,
  stripInSidePanel: 1,
  pinClickPreviewTitle: '500 Elm Way',
  // Map peek card (2026-10-29): the card floats over the map stage, not in
  // the side panel (was 1), so the panel's property list stays visible.
  pinClickPreviewInSidePanel: 0,
  pinClickPinSel: 1,
  pinClickHalo: 1,
  pinClickStripSel: 1,
  // Map peek card (2026-10-29): ledger chip + Status fact (was the uppercase
  // kicker; county and state are in the toolbar context and the sub-line).
  previewKicker: /^Auction · Sale [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
  // Raw coordinates moved to the property page; the card's picture states
  // only what the row has: a pin in this county (was '26.93420, -82.04540').
  previewCoords: 'Pinned in Charlotte County',
  previewBid: '$8,000', // 2026-11-11: whole dollars like the cards (explore.js peekFacts)
  previewValueLabel: 'County Just Value',
  // The card's fact labels, from app.js previewFacts (was the parcel / case
  // values, now on the property page).
  previewIds: ['Opening bid', 'Status', 'County Just Value'],
  // Flood moved to the property page (was 'Not checked').
  previewFlood: 'on the property page',
  // No disclosure on the card at all (was: the "More" disclosure closed).
  previewMoreClosed: true,
  // Phase 72: the auction link (p5, kind 'sale'), one tap away on the full
  // property page now - the card has no link row (was the card's own link,
  // with a trailing ↗).
  previewAuctionLinkText: /^View sale listing for [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
  previewAuctionLinkKind: 'sale',
  previewAuctionLinkHref: /^https:\/\/charlotte\.realforeclose\.com\/index\.cfm\?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=\d{2}\/\d{2}\/\d{4}$/,
  selectionEventPid: 'p5',
  selectionEventHasCoords: true,
  previewHiddenAfterClose: true,
  pinSelClearedAfterClose: 0,
  stripSelClearedAfterClose: 0,
  selectionEventClearedPid: null,
  stillZoomedAfterClose: true,
  switchPreviewTitle: '42 Palm Ave',
  switchPinSelPid: 'p12',
  countySharedMapToList: 'Brevard',
  geocodedCardVisualClass: true,
  minimapHydrated: 1,
  minimapHasDot: 1,
  minimapCaption: "Location in this county", // 2026-10-27: one fact one place
  minimapNeighborsDrawn: true,
  staticUrlMaptiler: null,   // 2026-12-27: the MapTiler static still is gone (403 "Invalid key" image); thumbnails use satellite tiles
  staticUrlGoogle: null,
  staticUrlGoogleAdmin: 'google|true',
  staticUrlPrefersMaptiler: null,
  staticUrlNoCoords: null,
  staticUrlNoKey: null,
  mapStageTallMobile: true,
  mapNoOverflowMobile: true,
  mobilePreviewInStage: 1,
  mobilePreviewCollapsed: true,
  mobilePreviewBodyHiddenCollapsed: true,
  mobilePreviewCoversLessThanHalfStage: true,
  mobilePreviewExpanded: true,
  mobilePreviewBodyVisibleExpanded: true,
  mobileStripStillReachable: true,
  mapNoOverflowMobileSelected: true,
  sortByBidDescFirst: '$12,000', // Audit F13 (2026-11-02): Sort orders the whole list, groups included - the highest bid leads, as the table already did
  deedCardBidsWithCents: 0,      // Phase 71: the card headline always rounds to a whole dollar
  deedCardBidsChecked: 9,
  sortByHasInterestOption: true,
  sortByHasExpSoonOption: true,
  cardCountAfterInterestSort: 9,
  goneChipOn: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  cardsUnderGoneView: 0,
  heartOnCards: 0,
  themeBefore: 'Auto',
  themeAfter: 'Light',
  dataThemeAttr: 'light',
  typeDropdownOpenForMiniBtnTest: true,
  cardsAfterTypesNone: 0,
  cardsAfterTypesAll: 9,
  countyDropdownOpenForMapTest: true,
  // Phase 19: the map moved from a toggle inside this same County dropdown
  // to its own full-page destination (origin/main's app-shell rebuild).
  // Phase 53: that dedicated Map page was folded into a virtual route into
  // Auctions with explore.js's map view active (one map, not two).
  // Phase 54: Map is a real top-level page again (#pageMap), with its own
  // toolbar independent of the Auctions page's filters - see the Phase 54
  // comment above the test steps that produce these.
  auctionsPageVisibleBeforeMapNav: true,
  auctionsPageVisibleOnMapNav: false,
  mapPageVisibleOnMapNav: true,
  navMapBtnOnAfterMapNav: true,
  mapPageTitle: 'Map',
  navRailItems: ["dashboard:Home", "list:Search", "research:My Research 0", "watchlist:Watchlist 0/50"],   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  // Phone ledger bar (2026-10-29): Home is the header logo and the account
  // sheet's "Go to"; Watchlist is there too. The bar keeps Map as a page
  // entry and carries the three ledgers (navBottomLedgerEntries).
  navBottomItems: ['map', 'saved'],   // Saved is the fifth entry (2026-12-08)
  navBottomLedgerEntries: ['laft', 'auction', 'certificate'],
  navLedgerEntriesGone: 0,
  navDashboardLit: ['dashboard'],
  navDashboardHash: '#/dashboard',
  navListClickShowsListPage: true,
  navListClickLit: ['ledger:auction'],   // shell redesign: the rail lights the ledger entry on the List
  navListClickHash: '#/auctions',
  tabCertHash: '#/certificates',
  tabCertNavLit: ['ledger:certificate'],
  tabCertHeading: 'Liens & Certificates',
  tabLaftHash: '#/lands',
  tabLaftHeading: 'Available',
  navLedgerCountsOnce: { tabCountsRemoved: true, navCountEachLedger: true },
  listHasNoStateTabs: true,
  navWatchlistOpen: true,
  navWatchlistListHidden: true,
  navWatchlistLit: ['watchlist', 'saved'],   // the Watchlist is part of Saved (2026-12-08)
  navWatchlistHash: '#/watchlist',
  navWatchlistClosedLit: ['ledger:laft'],   // 2026-12-14: Saved opens Properties directly, so Back returns to the List
  navWatchlistClosedHash: '#/lands',
  navWatchlistClosedListVisible: true,
  navMapDeepVisible: true,
  navMapDeepLit: ['map'],
  navMapDeepLaftPill: true,
  navMapDeepCounty: 'Bay',
  navMapDeepContext: 'Ledger: Available · County: Bay',
  navMapDeepHash: '#/map?ledger=laft&county=Bay',
  // Shell redesign (2026-10-04)
  rdHome: {"title": "Tax-sale and public-land listings", "cards": ["laft:2", "auction:9", "certificate:1"], "statesCard": 1, "recentHasFirstSeen": true, "noScoreWords": true},
  rdHomeSearch: {"hash": "#/lands", "listSearch": "", "cards": 1, "chip": "Search: “Manatee”×"},
  rdChipRemoved: {"listSearch": "", "chips": 0, "hidden": true},
  rdPathChip: ["Purchase path: No online path on file×"],
  rdClearAll: {"chips": 0, "path": "any"},
  rdListHead: {"title": "Available in Florida", "sub": "", "lit": ["ledger:laft"]}, // 2026-11-04: Available title carries no count (it sits above the county bar)
  rdCountyPanel: {"shaded": []},
  rdNavCert: {"hash": "#/certificates", "title": "Liens & Certificates in Florida 1"},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  rdNavAuction: {"hash": "#/auctions", "title": "Auctions in Florida 9"},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  rdGlobal: {"rows": ["p15:Available"], "all": "See the 1 result in Available →", "expanded": "true"},
  rdGlobalOpen: {"modal": false, "crumbs": ["Home/Available/15 Manatee Ln"]},
  // audit F94: 'because it appears on <source>' (never '... lists lists it').
  rdDetail: {"tabs": ["How to buy", "Money", "Check first", "Property", "Your notes", "History", "Sources"], "why": ["It is in the Available list for Florida because it appears on its source list.", "Last read from the source Nd ago (Sep 20, 2026).", "Its source is approved for customer publication."], "acquire": 1},
  rdCrumbHome: {"modalHidden": true, "dashVisible": true},
  rdGlobalEmpty: "No Florida property matches “zzzz-no-such”. Search covers address, parcel, case and certificate numbers and the county.",
  rdGlobalEscape: true,
  rdCardAcq: [],  // the acquisition badge left the card face; the path is on the property page
  rdPicker: {"rows": ["AL=laft", "CO=certificate", "FL=laft|auction|certificate", "LA=laft", "MI=auction", "SC=auction", "TX=laft|auction", "WY=auction"], "groups": ["States with Available properties", "Other states", "Coverage in Florida"], "visible": true, "coHref": "co.html#/certificates", "flCounts": ["Available 2", "Auctions 9", "Liens & Certificates 1"]},
  rdPickerSearch: ["WY"],
  rdPickerEscape: true,
  rdPickerAdminMI: "MI=laft|auction",
  rdPickerProbeFail: "WY=laft|auction|certificate!unchecked",
  rdPhoneBottom: ["Available2", "Auctions9", "Liens1", "Map", "Saved"],
  rdPhoneAccount: true,
  rdPhoneSearchVisible: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  landCO: { hash: '#/certificates', cards: 2, issue: 0 },
  landWY: { hash: '#/auctions', cards: 1, issue: 0 },
  landLA: { hash: '#/lands', cards: 2, issue: 0 },
  landWIAvailable: false,
  partialFail: { cards: 2, banner: 'Some results could not be loaded. 4 records loaded in this list; the rest could not be loaded. Retry', retryButton: 1, attempts: 3, errorState: 0 },
  partialOtherLedger: { cards: 2, banner: 'Some results could not be loaded. Affected: Auctions. Counts there may be incomplete. Retry' },
  flakyRecovered: { issue: 0, attempts: 2, cardsMatchFull: null },
  retryRecovers: { hadIssue: 1, issueAfter: 0, grew: true },
  allFail: { errorState: 1, cards: 0 },
  peakInflightBounded: true,
  navMapStateOptions: ['FL:Florida', 'TX:Texas', 'LA:Louisiana', 'MI:Michigan', 'WY:Wyoming', 'SC:South Carolina', 'CO:Colorado', 'WI:Wisconsin', 'MO:Missouri', 'OK:Oklahoma', 'PA:Pennsylvania', 'MN:Minnesota', 'TN:Tennessee', 'AZ:Arizona', 'AL:Alabama'],
  navMapStateValue: 'FL',
  adminAnonRedirected: true,
  adminAnonShellShown: false,
  adminNormalAppVisible: true,
  adminNormalMenuLinkHidden: true,
  adminNormalRedirected: true,
  adminTamperRedirected: true,
  adminTamperShellShown: false,
  adminBadCredsError: true,
  adminBadCredsAppHidden: true,
  adminBadCredsRedirected: true,
  adminAppVisible: true,
  adminMenuLinkShown: true,
  adminShellShown: true,
  adminIdentityText: 'Admin',
  adminShellShowsNoEmail: true,
  adminSourcesFirstRows: 40,
  adminSourcesRows: 799,   // 2026-12-30: + Waukesha WI outlines (V12 layer, 085). 2026-12-30: + outlines for Schuylkill PA, Jefferson MO, Albany WY, Arapahoe CO, Orleans LA. 2026-12-28: + Caddo LA, Greene MO, Manitowoc / St. Croix WI (Wood WI moves from a catalog candidate to a source); 2026-12-27: + PASDA Monroe parcels, Philadelphia OPA properties; 2026-12-24: + 6 PASDA outline-only county layers (Philadelphia PWD, Blair, Dauphin, Erie, Mercer, Venango; migration 074); 2026-12-23: + Erie and Schuylkill PA terms evidence; 2026-12-22: + Mercer PA repository and its terms evidence; 2026-12-10: + 7 Oklahoma county-owned lists (oktaxrolls.com); + Hennepin MN, Greenville SC, + the second batch (La Paz AZ, Erie / Schuylkill PA, St. Louis / Itasca x2 / Crow Wing MN); 2026-12-09: + 10 more (Liberty moved from the catalog, so +9 net) Texas outline-only appraisal-district layers (061); 2026-12-09: + 19 outline-only official parcel layers (PA, MO, MI, TX; PR 368); 2026-12-09: + 9 Alabama county parcel layers (locations, PR 366) and + 11 outline layers (7 more AL counties, Shelby TN assessor, York SC, MnGeo open parcels, Hubbard MN; PR outlines in all states); 2026-12-09: + Maricopa AZ Assessor parcels; 2026-12-07: + Alabama, one row per county + its evidence row; 2026-12-01: + Sauk County WI (source + evidence row); 2026-11-30: + 6 FL bed / bath county layers; + 7 Texas county parcel layers; + 37 Texas vendor counties (PBFCM / MVBA roster, source audit); 2026-11-09: + the City of Pittsburgh Real Estate Division candidate page (PA-2); 2026-11-04: + 7 FL acquisition candidate pages (#189); 2026-10-28: + Wayne County MI parcels (coordinates, #241); 2026-10-27: + OKC government-owned parcels and Oconee SC parcels (#233); + Wright MN scheduled (registry row); + the TX enrichment layers (StratMap, HCAD), county process candidates and evidence rows (#221); + 8 parcel layers (#220); + the #213 / #214 / #216 county sources; 366 - 14 blocked-vendor-only rows + 61 PBFCM / MVBA / GovEase county rows (owner decision 2026-10-26); + Sarasota Tax Collector certificates (2026-10-26); + the LRA, Ramsey and Fayette process evidence rows (2026-10-26) and the TX/LA candidates
  adminSourcesGovernanceKinds: 'APPROVED,HARD_BLOCKED,REVIEW_REQUIRED',
  adminSourcesStatusText: "799 source(s): 701 approved, 97 review required, 1 hard blocked.",
  adminSourcesReviewOnly: true,
  adminSourcesLgbsReason: true,
  adminSourcesLaOnly: true,
  adminSourcesNoticeRows: 3,
  adminFreshnessHealthRows: 5,
  adminAttentionFirstCard: "attention",
  adminAttention: {"head": "Needs attention (4)", "states": ["TX", "FL"], "units": ["FL|Bay|fl_laft_pioneer|read,unconfirmed", "FL|Bradford|fl_laft_pdfs|read", "FL|Citrus|fl_laft_html|link,unconfirmed", "TX|Galveston|tx_lgbs|read"], "flOrder": ["Citrus", "Bay", "Bradford"], "bay403": true, "bayNever": true, "bayHead": "Bay, FL · Lands Available · fl_laft_pioneer", "citrusLink": true, "citrusUnconfirmed": true, "galvestonUnrecorded": true, "bradfordNoRead": true, "status": "", "noIdentity": true},
  adminAttentionGapNamed: {"status": "Could not check the county read status (column county_source_registry.last_attempt_at does not exist); the link checks (migration 036 is not on this deployment) - this list may be missing items.", "saysNothing": false},
  adminFreshnessUnitDetail: "FLBayfl_laft_pioneerStalelast read 2h ago (failed) · last complete read 3d ago · 3 rows at that read · 3 consecutive failed attempts · source unavailable at the last attempt - inventory kept, nothing closed · no complete read in the last 36 hours · back-off: attempted at most once per 48 hours until a read succeeds",
  adminInventoryMi: {"status": "MI: 7 collected rows across 3 sources; 2 sources awaiting customer-publication review.", "lots": "mi_detroit_landbank_lotsAvailableUnreviewed55102 of 4 with a verified structureOct 3, 2026", "programs": "mi_detroit_landbank_programsAvailableUnreviewed11100 of 0 with a verified structureOct 2, 2026"},
  adminSignOutRedirected: true,
  adminAfterSignOutRedirected: true,
  signupFormOffered: true,
  signupButtonText: 'Create account',
  signupAnonAdminRedirected: true,
  signupPendingShown: true,
  signupPendingText: "Your account is waiting for approval. Here's a preview of what's inside.",   // 2026-11-12: the pending card became the Free preview app (tests/audit/new-customer-ten.mjs)
  signupAppHidden: true,
  signupAuthMsgNotSignupsDisabled: true,
  signupProfile: { approved: false, is_admin: false },
  signupNoLedgerRowsRendered: true,
  signupPendingAdminRedirected: true,
  signupSelfPromote: { rowsChanged: 0, after: { approved: false, is_admin: false } },
  signupPendingSeesOnlyOwnRow: ['newcomer@example.com'],
  signupTamperStillPending: true,
  signupTamperAdminRedirected: true,
  signupMetadataIgnored: { approved: false, is_admin: false },
  signupAdminAppVisible: true,
  signupAdminShellShown: true,
  signupAdminIdentityNoEmail: true,
  signupAdminPendingList: ['newcomer@example.com', 'sneaky@example.com'],
  signupAdminPendingStatus: '2 accounts are waiting for approval.',
  signupAdminPendingAfterApprove: ['sneaky@example.com'],
  signupApproveNotifyCalls: ['no-body-fields', 'no-body-fields'],
  signupAdminApproveRowsChanged: 1,
  signupApprovedAppVisible: true,
  signupApprovedPendingHidden: true,
  signupApprovedLedgerRows: true,
  signupApprovedAdminLinkHidden: true,
  signupApprovedProfile: { approved: true, is_admin: false },
  signupApprovedAdminRedirected: true,
  signupApprovedAdminShellShown: false,
  signupDisabledMsg: 'New account registration is closed right now, so this account was not created. Please try again later or contact support.',
  signupDisabledNoSession: true,
  laBodyState: 'LA',
  laTitle: 'Available — Adjudicated and Redevelopment Property · TAXACQ — Louisiana',
  laStateSelect: { value: 'LA', options: ['FL', 'TX', 'LA', 'MI', 'WY', 'SC', 'CO', 'WI', 'MO', 'OK', 'PA', 'MN', 'TN', 'AZ', 'AL'] },
  xsPages: Object.fromEntries([['MI', 'Michigan'], ['WY', 'Wyoming'], ['SC', 'South Carolina'], ['CO', 'Colorado'], ['WI', 'Wisconsin'],
    ['MO', 'Missouri'], ['OK', 'Oklahoma'], ['PA', 'Pennsylvania'], ['MN', 'Minnesota'], ['TN', 'Tennessee']].map(([c, n]) => [c,
    { state: c, title: `Auctions · TAXACQ — ${n}`, select: c, options: ['FL', 'TX', 'LA', 'MI', 'WY', 'SC', 'CO', 'WI', 'MO', 'OK', 'PA', 'MN', 'TN', 'AZ', 'AL'], floridaWording: false, basemapOk: true }])),
  xsMiCard: { count: 1, county: true, sev: false, noJustValue: true },  // State Equalized Value moved off the card face to the property page
  xsCoCardCount: true,
  xsCoDetail: { treasurer: true, steps: true, noStreetView: true, noUndefined: true, sourceNamed: true },
  xsCoDouglas: { attribution: true, assignment: true, noStreetView: true, noUndefined: true },
  xsScProcess: { question: true, mode: true, steps: true, phone: true, countyLevel: true, notPurchasePath: true, page: true, noReviewRow: true },
  xsScExport: { processCol: true, reviewCol: true, processCell: true, phoneCell: true, approvedCell: true },
  txReviewAuction: { reviewRow: true, text: true },
  txReviewLaft: { reviewRow: true, provenanceLabel: true },
  xsCoAuctionCopy: true,
  xsCoMarketProvenance: { label: true, source: true, method: true },
  laEnriched: { office: true, confirmFirst: true, noVendor: true, stillDated: true, landSource: true, landMethod: true, noUndefined: true },
  laNoStateTabs: true,
  laCardCount: 1,
  laCardSaysListAsOf: true,
  laCardSaysAvailableNow: false,
  laCardSaysParish: true,
  laCardSaysCounty: false,
  laCardValueLabel: false,  // the tax-roll value label moved off the card face; the property page carries it
  laCardNoUndefined: true,
  laDetailNotVerifiedAvailable: true,
  laDetailInventoryLabel: true,
  laDetailCostNotPublished: true,
  laDetailNoFixedPrice: true,
  gsSelectInHeader: 1,
  gsSelectBesideAccount: "account",
  gsOptions: ["FL:Florida", "TX:Texas", "LA:Louisiana", "MI:Michigan", "WY:Wyoming", "SC:South Carolina", "CO:Colorado", "WI:Wisconsin", "MO:Missouri", "OK:Oklahoma", "PA:Pennsylvania", "MN:Minnesota", "TN:Tennessee", "AZ:Arizona", "AL:Alabama"],
  gsStateSelectCount: 1,
  gsAccountMenuOpens: true,
  gsFlorida: {"dash": {"file": "index.html", "hash": "#/dashboard", "state": "FL"}, "dashAuctionTile": "9", "dashCountiesSub": "upcoming sales across 6 counties", "list": {"file": "index.html", "hash": "#/lands", "state": "FL"}, "listOnlyFlorida": true, "map": {"file": "index.html", "hash": "#/map", "state": "FL"}, "mapPaths": 67, "watch": {"file": "index.html", "hash": "#/watchlist", "state": "FL"}, "watchPids": ["p1"], "watchElsewhere": "1 saved item is not in Florida's current listings (saved under another state, or no longer listed). Switch state in the header to see another state's items."},
  gsTexas: {"list": {"file": "tx.html", "hash": "#/lands", "state": "TX"}, "listLedgerOn": "laft", "listOnlyTexas": true, "listAuctionOnlyTexas": true, "dash": {"file": "tx.html", "hash": "#/dashboard", "state": "TX"}, "dashAuctionTile": "3", "dashCountiesSub": "upcoming sales across 3 counties", "map": {"file": "tx.html", "hash": "#/map", "state": "TX"}, "mapPaths": 254, "watch": {"file": "tx.html", "hash": "#/watchlist", "state": "TX"}, "watchPids": ["ptx1"], "watchElsewhere": "1 saved item is not in Texas's current listings (saved under another state, or no longer listed). Switch state in the header to see another state's items.", "watchCount": "2/50", "watchDeletes": 0},
  gsTexasMapCounty: "Harris",
  gsReloadKeepsTexas: true,
  gsReloadMapVisible: true,
  gsMapBackToFlorida: {"file": "index.html", "hash": "#/map?ledger=auction", "state": "FL"},
  gsMapBackPaths: 67,
  gsMapBackCounty: "ALL",
  gsDeepLinkTexas: {"state": "TX", "modal": true},
  gsDeepLinkSwitch: {"file": "index.html", "hash": "#/auctions", "state": "FL", "modal": false},
  gsPhone: {"bothVisible": true, "inViewport": true, "sameRow": true, "selectorFirst": true, "headerCompact": true, "noHorizontalScroll": true, "value": "TX"},
  gsPhoneBottomNav: ["laft", "auction", "certificate", "map", "saved"],   // phone ledger bar (2026-10-29)
  navMapHasNoOwnStateSelect: true,
  navMapAllLedgersLabel: 'All lists',
  navMapCertPillLabel: 'Liens & Certificates',
  navMapLaftCountyOptions: ['All Counties (2)', 'Bay (1)', 'Citrus (1)'],
  navMapCertCountyOptions: ['All Counties (1)', 'Alachua (1)'],
  navMapCertCountyValue: 'ALL',
  navMapCertContext: 'Ledger: Liens & Certificates · County: All counties',
  navMapCertHash: '#/map?ledger=certificate',
  navMapCertBubbleCount: 1,
  navMapAllCountyOptions: ['All Counties (8)', 'Alachua (2)', 'Bay (1)', 'Brevard (1)', 'Charlotte (1)', 'Citrus (1)', 'Duval (2)', 'Escambia (2)', 'Marion (2)'],
  navMapAllHash: '#/map',
  navMapSearchHash: '#/map?q=Oak',
  navMapToListHash: "#/lands",
  navMapToListLit: ['ledger:laft'],
  navListToMapHashKeepsContext: '#/map?q=Oak',
  navLegacyMapVisible: true,
  navLegacyMapHash: '#/map',
  navLandsListVisible: true,
  navLandsHeading: 'Available',
  navLandsLit: ['ledger:laft'],
  navHashEditDashboardVisible: true,
  navHashEditCertHeading: 'Liens & Certificates',
  navHashEditCertListVisible: true,
  navWatchlistDeepOpen: true,
  navWatchlistDeepOnlyPage: ['pageWatchlist'],
  navWatchlistDeepLit: ['watchlist', 'saved'],
  navListRouteVisible: true,
  navListRouteHash: "#/lands",
  navDashDeepVisible: true,
  navDashTiles: ['laft:3', 'auction:9', 'certificate:1'],   // read as an admin (operating view is admin-only since 2026-11-09): the source-review row p13 counts
  navDashNoTiles: true,
  navDashNoValueTile: true,
  // Fixture p15 was last read 2026-09-20: from 2026-10-05 on it is permanently
  // outside the 14-day window, so it is not "read recently" and counts as stale.
  navDashAttention: ['soon:4 properties · 4 sale dates', 'watched-gone:None', 'stale:3 of 3 · 1 never read by a lifecycle run', 'sources:1 unavailable at the last read · 1 update unsuccessful; retry pending'],
  navDashRecentPanelRemoved: true,
  navDashPaths: ["verified:2 of 3", "phone_mail:1", "county_instructions:1", "unverified:1"],   // admin view: p13 has no verified path   // the Florida fixture rows both carry a verified path
  navDashNoScoreWords: true,
  navDashSubtitle: 'What needs attention, verified acquisition paths, source freshness and your saved properties - counts over the records loaded for this state.',
  navDashTileOpensList: true,
  navDashTileHash: '#/lands',
  navDashTileHeading: 'Available',
  navPhoneBottomItems: 5,
  navPhoneBottomFits: true,
  navPhoneBottomLabels: ['Available', 'Auctions', 'Liens', 'Map', 'Saved'],   // phone ledger bar (2026-10-29)
  navWlCards: ['p4'],
  navWlRelated: ['Currently listed in Auctions · also saved'],
  navWlCount: '2/50',
  mapContextRemoved: true,
  mapHashOnMapNav: '#/map',
  mapPathCount: 67,
  // Portfolio-wide (every ledger) rather than scoped to whatever the
  // Auctions page's ledger tab/filters currently show - see
  // computeMapRows()'s comment in app.js. 7 counties across all three
  // ledgers' fixture rows (not the 6 the old shared-with-Auctions map used
  // to show when this ran right after an auction-ledger-only filter pass).
  mapClusterBubbleCount: 8,
  mapCountySelectValueAfterBubbleTap: 'Alachua',
  mapCanvasZoomedAfterTap: true,
  exploreMapResetVisibleAfterTap: true,
  mapCountySelectValueAfterMapReset: 'ALL',
  mapCanvasZoomedAfterReset: false,
  mapBubbleCountAfterDeadSearch: 0,
  mapLaftPillOnAfterClick: true,
  mapAllPillOffAfterLedgerClick: false,
  // Bay is the fixture's one Lands Available county.
  mapClusterBubbleCountLaftOnly: 2,
  // Phase 55/56/57/60: the three-way Map/Google/MapTiler toggle, exercised
  // against tests/config.js's deliberately blank googleMapsApiKey and
  // maptilerKey - the "not set up yet" path every real deploy hits until a
  // given provider's key is present. See satellite-map.js.
  mapStyleOutlineOnByDefault: true,
  satelliteCanvasHiddenByDefault: true,
  googleBasemapHiddenForCustomer: true,
  viewerMarkedCustomer: 'customer',
  googleRefusedForCustomer: true,
  googleBasemapVisibleForAdmin: true,
  viewerMarkedAdmin: 'admin',
  mapStyleGoogleOnAfterClick: true,
  outlineCanvasHiddenAfterGoogleClick: true,
  satelliteCanvasVisibleAfterGoogleClick: true,
  satelliteSetupMessageShownWithNoGoogleKey: true,
  googleMapsNotLoadedWithNoKey: true,
  outlineCanvasVisibleAfterGoogleSwitchBack: true,
  mapClusterBubbleCountAfterGoogleSwitchBack: 9,
  mapStyleMaptilerOnAfterClick: true,
  outlineCanvasHiddenAfterMaptilerClick: true,
  satelliteCanvasVisibleAfterMaptilerClick: true,
  satelliteSetupMessageShownWithNoMaptilerKey: true,
  maplibreGlNotLoadedWithNoKey: true,
  outlineCanvasVisibleAfterMaptilerSwitchBack: true,
  mapClusterBubbleCountAfterMaptilerSwitchBack: 8,
  googleCanvasVisibleAfterGoogleMaptilerGoogleSequence: true,
  maptilerCanvasHiddenAfterGoogleMaptilerGoogleSequence: true,
  mapStyleGoogleOnAfterReturningFromMaptiler: true,
  auctionsPageVisibleAfterReturnFromMap: true,
  viewToggleGoneFromAuctions: 0,
  exploreMapPanelGoneFromAuctions: 0,
  cardsAfterReset: 9,
  alachuaSelAfterReset: false,
  countyGroupsClosedAfterReset: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  expandAllLabelAfterReset: false,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  cardsAfterHide: 8,
  hiddenListBtnVisible: true,
  laftTabOnAfterClick: true,
  auctionTabOffAfterLaftClick: false,
  laftCardCount: 2,
  laftCountyGroupName: 'Bay',
  // A different roll year from p1's, so the label is genuinely per-row rather
  // than a constant with a year hardcoded into it.
  laftValueLabel: 'Opening bid',
  cardLotUnderPrice: [true, 'Lot size 1.00 acres'],
  laftBareLandStat: 'None (bare land)',
  junkLandRowVisibleOnLaft: true,
  laftCountBeforeJunkFilters: 2,
  laftCountAfterHideSlivers: 2,
  remnantToggleHiddenWithNone: true,
  laftCountAfterHideBareLand: 1,
  laftCountAfterUncheckingFilters: 2,
  laftGroupMeta: "", // 2026-10-27: one fact one place
  certCardCount: 1,
  certCardTitle: 'Certificate #CERT-42',
  certCardAmount: '$1,234.56',
  certCardAccount: 'ACC-999',
  certCardExpires: /^[A-Z][a-z]{2} \d{1,2}, \d{4}$/,
  certCardCta: 'View county-held liens list',
  certCardExpiresCountdown: 1,
  certCardStatCount: 5,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  certCardInterestRate: '18%',
  certCardTdaEligibility: 'Eligible now',
  certCardStatusPill: 'Listed',
  certCardIssued: 'IssuedJun 1, 2023',
  cardCountBackOnAuctionTab: 8,
  pastDueCardVisibleDefault: 0,
  pastDueCardVisibleAllView: 0,
  pastDueCardVisibleGoneView: 0,
  archiveToggleInFilters: true,
  archiveChipNotInStrip: 0,
  archiveChipCount: '1',
  archiveModeNoteShown: true,
  archiveNoteGoneAfterExit: 0,
  archiveToggleUntickedAfterExit: false,
  pastDueCardVisibleArchiveView: 1,
  archiveViewOtherCardsCount: 1,
  // Day-granular diff between two Date.now() reads in the same test run, so
  // this stays "6d ago" regardless of what day the suite actually runs on.
  archiveCardAgoBadge: '6d since sale',
  staleWarningClassPresent: 1,
  staleWarningText: '⚠ Data updated 9/20/2026, 12:00:00 AM - sync may be behind',
  // The value box is named for what the number actually is. It used to read
  // "Est. Market", which implied a live estimate this app has never had and
  // cannot legitimately obtain - the Zestimate API was retired in 2021. It is
  // the county appraiser's statutory just value, and value_year says which
  // roll year, so the label can say so exactly.
  cardStatLabelsFirst: ['Opening Bid'],
  // 16,456 sq ft is under the 20,000 threshold, so the lot stays in square
  // feet rather than being quoted as 0.38 acres.
  unenrichedCardExtras: '0,0,0',
  cardParcelLineFirst: 'Parcel # 111',
  spreadBadgeCount: 0,
  duvalGroupClosedBeforeSearch: true,   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  searchFilteredCardCount: 1,
  searchFilteredAddress: '12 Searchable Blvd',
  searchAutoExpandsMatch: true,
  cardCountAfterClearingSearch: 8,
  cardCountAfterCountyQuickDuval: 2,
  duvalChipOnAfterQuickSelect: true,
  duvalGroupOpenAfterQuickSelect: true,
  cardCountAfterCountyQuickAll: 8,
  typeDropdownOpenBeforeToggle: true,
  typeDropdownOpenAfterToggle: false,
  typeCountBadgeTextBefore: '7/7',
  typeCountBadgeTextAfterNone: '0/7',
  typeCountBadgeTextAfterAll: '7/7',
  csvDownloadFilename: /^taxdeed-fl-auction-\d{4}-\d{2}-\d{2}\.csv$/,
  csvTaxRollColumns: true,
  csvValueYearColumn: true,
  csvRowsWellFormed: true,
  csvHomesteadColumn: true,
  csvAccruedInterestColumn: false,
  csvTdaEligibilityColumn: true,
  csvYieldColumnsBlankForP1: true,
  csvHomesteadBlankForP1: true,
  csvEnrichedCells: '90000|2025|1958|1840|16456|1|22000|68000|41500|2011',
  csvLegalUnclamped: true,
  detailStatLabels: ['2025 County Just Value', 'County Assessed Value', 'Land Value', // Phase 35: Building / Improvement Value, Walk Away Above, and Gross
    // Equity Spread all gained an infoTip() marking them as calculated
    // (not county-sourced) - same "label carries an info tooltip glyph"
    // convention "Fees i" already used below.
    'Building / Improvement Value i', 'Fees i', 'Your ceiling (% setting) i', 'County value minus bid i', 'Year Built', 'Living Area', 'Lot Size', 'Buildings', 'Last Sale'],
  detailStatValues: '1958 | 1,840 sq ft | 16,456 sq ft | 1 | $41,500 in 2011 | $22,000 | $68,000',
  detailLegalIsFull: true,
  detailNamesBothValues: true,
  homesteadStatAbsentForP1: true,
  muniLienNoteVisible: 1,
  calcDrawerPresent: 1,
  calcInitialMaxBid: '$36,000',
  calcInitialNet: '+$84,935',
  calcNetAfterInput: '+$78,935',
  calcMaxBidAfterInput: '$30,000',
  calcInputPersistsAfterReopen: '5000',
  calcInputNoLeakToOtherProperty: '',
  detailModalVisibleAfterOpen: true,
  detailModalHasAddress: 1,
  detailModalHasLinks: 5,
  detailModalHiddenAfterCloseBtn: true,
  detailModalHiddenAfterBackdropClick: true,
  detailModalHiddenAfterEscape: true,
  topbarBrandVisible: true,
  termsButtonVisible: true,
  termsModalOpens: true,
  termsCarryTitleWarning: true,
  termsModalCloses: true,
  termsSayNotesShared: true,
  termsNoNotesPrivateClaim: true,
  cardStatGridCount: 0,  // lean card face: no stat grid on deed/LAFT cards (certificate cards keep theirs)
  homesteadBadgeAbsentForP1: 0,
  // Phase 35 added 3 more (Building/Improvement Value, Walk Away Above,
  // Gross Equity Spread) alongside the pre-existing Fees/muni-lien/
  // accrued-interest/TDA-eligibility tips.
  infoTipCount: 7,
  junkLandRowHiddenOnAuction: true,
  exportBtnLabelAuction: '⬇ Export list (CSV)',   // one label for every ledger (2026-11-10)
  spreadBarPresentP1: 0,  // the equity spread bar left the card face (2026-10-11)
  exportBtnLabelCertificate: '⬇ Export list (CSV)',   // one label for every ledger (2026-11-10)
  csvCertTdaDate: '2025-06-01',
  certDetailHasAccrued: false,
  certDetailHasTotalReturn: false,
  certDetailTdaEligibleNow: true,
  certDetailYieldInfoTips: 1,
  exportBtnLabelLaft: '⬇ Export list (CSV)',   // one label for every ledger (2026-11-10)
  laftPurchasePriceLabel: 'Opening bid',   // 2026-10-05: an opening bid is never called the purchase price
  laftCtaText: "How to acquire →",   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  bidListChipTextInitial: '0/50',
  bidBtnIconBefore: "⚐ Save",   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  bidBtnIconAfterAdd: "⚑ Saved",   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  bidListChipTextAfterAdd: '1/50',
  bidListModalVisible: true,
  bidListPageHash: '#/watchlist',
  bidListModalCardCount: 1,
  bidListModalCardCountAfterRemove: 0,
  bidListChipTextAfterRemove: '0/50',
  bidListModalHiddenAfterClose: true,
  bidListBackShowsList: true,   // 2026-12-14: Saved opens its Properties tab directly, so Back returns to the List
  // Phase 34: regression coverage for the state-aware fallback link fix -
  // must read "...Harris County, TX..." (URL-encoded), never "...FL".
  // Phase 35: provenance/freshness/data-quality UX regression coverage.
  // Also confirms the stale-data warning renders as text (not just a card
  // border color) - p1's fixture updated_at (2026-08-10) is permanently
  // >36h in the past relative to any real "today" this suite runs on.
  detailProvenanceText: /Data source: Alachua County - county auction site \(RealAuction\)[\s\S]*Data may be stale[\s\S]*last synced/,
  detailLinksHaveNoEstimatedSuffix: true,
  txNoFloridaStatuteCopy: true,
  txNoFilterMatchToggle: true,
  txDetailLinksText: /Google Maps search \(estimated search\)[\s\S]*Zillow \(estimated search\)/,
  txDetailProvenanceText: /Data source: LGBS \(taxsales\.lgbs\.com\)/,
  // Phase 36: fees(p) is Florida-only now (no verified TX fee formula
  // exists) - ptx1 has a published bid, so the pre-fix code would have
  // shown a real (wrong) "Fees" stat and calculator drawer here.
  txDetailHasFeesStat: false,
  txDetailHasCalcDrawer: 0,
  txDetailAssessedLabel: 'TX CAD/Listed Value',
  // Phase 72: Texas auction links come from the row's url_auction +
  // url_auction_kind (migration 013), never inferred in the browser.
  txLgbsDetailLink: { text: 'Auction link not published', kind: 'none', anchors: 0 },
  txLgbsDetailGapsNameTheLink: true,
  txLgbsDetailWhen: 'Source status: Scheduled for Online Auction',   // the source's own wording, verbatim, in the status block (2026-10-24)
  txLgbsCardLink: { text: 'Auction link not published', kind: 'none', anchors: 0 },
  txLgbsCardKicker: / · online$/,
  txRaCardLink: { kind: 'sale', anchors: 1 },
  txRaCardLinkText: "View sale listing", // 2026-10-27: one fact one place
  txRaCardHref: /^https:\/\/nueces\.texas\.sheriffsaleauctions\.com\/index\.cfm\?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=\d{2}\/\d{2}\/\d{4}$/,
  txRaCardScopeNote: true,
  txRaCardLabelNotPropertySpecific: true,
  txRaDetailLink: { kind: 'sale', anchors: 1 },
  txRaDetailLinkText: /^View sale listing for [A-Z][a-z]{2} \d{1,2}, \d{4}$/,
  txRaDetailHrefMatchesCard: true,
  txRaDetailProvenanceText: /Data source: RealAuction county sheriff-sale site/,
  txRaNoHostCardLink: { text: 'Auction link not published', kind: 'none', anchors: 0 },
  txRpcRowsExposeKindAndStatus: true,
  txCsvHeadersPresent: true,
  txCsvRealauctionRow: [true, 'sale'],
  txCsvLgbsRow: ['', '', 'Scheduled for Online Auction'],
  txStruckOffKicker: 'Struck off · resale inventory',
  txStruckOffLink: {"text": null, "kind": null, "anchors": 0},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  txFutureSaleKicker: 'Future sale · not yet scheduled',
  txFutureSaleLink: {"text": null, "kind": null, "anchors": 0},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  txRaPastDetailVisible: true,
  txRaPastDetailLink: { kind: 'none', anchors: 0 },
  txRaPastDetailLinkText: /^Sale listing no longer current · sale date [A-Z][a-z]{2} \d{1,2}, \d{4} has passed$/,
  // Phase 67: Map-page state cue on both entry points.
  txMapPageVisibleOnColdLoad: true,
  txMapContextTexas: 'Ledger: All lists · County: All counties',
  txMapStateValue: 'TX',
  txMapPathCount: 254,
  // Phase 58: property deep-linking regression coverage.
  deepLinkHashHasPid: true,
  deepLinkModalVisibleOnColdStart: true,
  deepLinkAddressMatchesAcrossColdStart: true,
  deepLinkModalHiddenAfterBack: false,
  deepLinkHashClearedAfterBack: true,
  // SaaS hardening (2026-09-29).
  eventSectionPresent: 1,
  eventItemsP1: 1,
  eventLifecycleP1: 'Scheduled (as of the last observation)',
  eventOutcomeP1: "Outcome: Scheduled - the sale has not taken place",
  eventBidChangeP1: 'Opening bid observed: $4,500.00 → $5,000.00 (changed 1 time)',
  eventNavPill: 1,
  eventItemsP13: ['completed', 'superseded'],
  eventLifecycleP13First: 'Sale date passed - outcome not tracked',
  eventSectionNeverClaimsOutcome: true,
  eventSectionSaysNotPublished: 2,
  eventOutcomeSourcePublished: "Outcome: Unsold / struck off - verified Source: The auction source · Evidence: the source's own status for this sale (property-specific) · Source wording “Struck off to Jurisdiction” · Observed Sep 20, 2026 · Purchaser identity and bidder count are not recorded",
  eventNoteSaysSourceOnly: true,
  dashHealthRows: ['fl_deeds:HEALTHY', 'fl_certificates:INCOMPLETE', 'fl_laft:FAILED', 'db_backup:STALE', 'tx_sales:INCOMPLETE'],
  dashHealthBadgeTexas: true,
  dashHealthIncompleteNames: true,
  dashUnitRows: ["Alachua:current", "Bay:stale", "Citrus:current", "Dixie:current"],
  dashUnitLedgerHeads: ['auction', 'laft', 'certificate'],
  dashUnitRowsUnderAvailable: ["Alachua", "Bay", "Citrus", "Dixie"],
  dashUnitEmptyGroups: 2,
  certDetailRelated: ['auction:p1:Auctions'],
  certDetailStatusLines: 4,
  relatedOpenLandsOnAuctionRow: '1 Main St',
  auctionDetailRelated: ['certificate:p4'],
  certStatusLines: ['Status On the county-held list', 'Issued Jun 1, 2023 · tax year 2022', 'Redemption Not published by the source', 'Property Parcel # 111 · 1 record on other lists'],
  dashUnitStaleText: 'Source unavailable at the last check - existing listings are kept',
  dashUnitCurrentText: 'Last updated 2h ago',
  dashUnitMissingColumns: true,
  dashUnitMissingColumnsNoRows: 0,
  dashWatchFirstVisit: true,
  dashWatchNoNotificationsClaim: true,
  dashHealthMissingTable: true,
  dashHealthMissingTableNoBadges: 0,
  watchChangeItems: ['p1', 'gone1'],
  watchChangeBidLine: 'Opening bid: $4,000.00 → $5,000.00',
  watchChangeGoneLine: 'No longer in the current dataset - the listing left the source feed or list. Why is not recorded.',
  watchChangeSnapshotRewritten: true,
  supportModalVisible: true,
  supportUnconfiguredShown: 1,
  supportTopicsDisabled: 7,
  supportContextHasPage: true,
  supportFromPropertyHasContext: true,
  supportMailtoLinks: 7,
  supportMailtoHref: 'mailto:help%40example.test',
  supportSourceReportButton: 1,
  supportTopicLabels: ['Contact support', 'Report a data problem', 'Report a source problem', 'Account problem', 'Billing problem', 'Technical problem', 'Request account deletion'],
  helpModalVisible: true,
  helpCoversRequiredTopics: true,
  helpHasNoEmoji: true,
  forgotNeedsEmail: true,
  forgotResetCall: [['someone@example.com', true]],
  forgotMessage: 'If an account exists for that email, a password-reset link has been sent. Open the link in the newest email to set a new password.',
  forgotErrorShown: "We couldn't request a reset email right now. Check your connection and try again in a few minutes.",
  recoveryModalOpens: true,
  recoveryMismatchRefused: true,
  recoveryUpdateCall: ['newpass123'],
  recoveryMessage: 'Password updated. You are signed in - next time, sign in with your new password.',
  deleteModalVisible: true,
  deleteModalStatesScope: true,
  deleteWrongWordRefused: true,
  deleteNotCalledYet: 0,
  deleteSignedOutReason: 'deleted',
  deleteMissingRpcMessage: 'Account deletion is not available yet. Use Contact support to request deletion.',
  deleteMissingRpcNoSignOut: null,
  detailStatusPill: 'Listed',
  detailStatusPillClass: 'pill active',
  notesVisibilityText: 'Shared: every approved member can read these, with your email name',
  tableHeaderValue: 'County value',
  txStruckOffDetailTag: 'Galveston County, TX · Struck-off inventory',
  txStruckOffWhat: 'Texas struck-off / future-sale inventory (vendor listing)',
  txStruckOffNeverLandsAvailable: true,
  txStruckOffGroupMetaCount: 2,
  txStruckOffGroupMetaText: null, // 2026-10-27: one fact one place
  txStruckOffGroupMetaNeverLandsAvailable: true,
  flLandsGroupMetaText: "", // 2026-10-27: one fact one place
  bidKindNotPublishedWinsOverSentinel: false,
  bidKindPublishedAmountWinsOverZeroSentinel: true,
  bidLegacyZeroSentinelNotPublished: false,
  bidLegacyNullNotPublished: false,
  bidLegacyPositiveStillPublished: true,
  bidTxVendorRowWithoutKindUsesLegacyRule: true,
  // Enrichment phase: Inventory & Purchase card.
  txInventoryLabels: ["Status", "Inventory", "Minimum bid (vendor listing)", "Source list", "Published by", "Last read from source", "Parcel #", "Tax suit cause #", "Legal description", "Owner of record", "Assessed value", "Taxable value", "Acreage", "Land use", "How to acquire", "Purchase link"],
  txInventoryStatus: 'Struck off to the taxing unit (per the source) Source status "Struck off to Jurisdiction" · observed Sep 23, 2026',
  txProvenanceHasNoTable: 0,
  txInventoryGroups: ['Inventory', 'Property', 'Purchase path'],
  txInventoryType: 'Struck off to the taxing units, held in trust (Texas)',
  txInventoryAmount: "$4,451.95 The delinquent-tax counsel's listed minimum bid for a resale - not a purchase price.",
  txInventorySourceList: "Vendor list page \u2192",   // the registry listing the applier writes
  txInventoryPurchase: "Application / purchase instructions \u2192 Purchase instructions - the county's process page, not a link for this specific property",
  txInventoryOwner: 'Not on file',
  // The CAD account is the parcel; the tax-suit cause (stored in `parcel` by
  // the Texas harvester) is shown as what it is (2026-10-10 fix).
  txInventoryParcel: '129500040015000',
  txInventoryCause: '23-TX-0644',
  txCauseCardParcel: ['Parcel # 129500040015000', 'Parcel # 129500040016000'],
  txCauseDetail: { related: 0, sameParcelClaim: false, causeAsParcel: false, causeShown: true },
  txInventoryAnchors: 2,
  txInventoryGapNamesAcquisition: true,
  txInventoryGapNeverNamesLink: true,
  txInventoryAcquire: "Multi-step county process Tax Assessor-Collector (fixture) - full process in \"How do I acquire it?\" above",
  flInventoryLabels: ["Status", "Inventory", "Opening bid", "Certificate #", "Available for purchase", "Escheats to county", "Source list", "Source document", "List as of", "Source document dated", "Published by", "Last read from source", "Parcel #", "Legal description", "Name in which assessed", "Assessed value", "Taxable value", "Acreage", "Land use", "Homestead", "How to acquire", "Purchase link"],
  flInventoryGroups: ['Inventory', 'Property', 'Purchase path'],
  flInventoryStatus: 'Available over the counter Basis: list presence · observed Aug 11, 2026',
  flProvenanceRows: [
    'acreage|Florida Department of Revenue (NAL tax roll)|Derived by our system - parcel match: FDOR alternate key|Recorded Aug 12, 2026',
    'assessed|Florida Department of Revenue (NAL tax roll)|Derived by our system - parcel match: FDOR parcel identifier|Recorded Aug 12, 2026',
    'legal_desc|County list (Lands Available) fl_laft_pioneer|Published by the source|List as of Aug 10, 2026'
  ],
  flProvenanceLines: ['Availability evidence', 'Last verified', 'Source date', 'Purchase link source', 'Path evidence', 'Read by', 'List read from', 'Retrieved', 'List date', 'Amount', 'Purchase path', 'How to purchase', 'Inventory type', 'Status wording'],   // the availability-evidence block leads; 'How to purchase' = the source-level mode,
  // audit F58: the path type in words for customers (admins still see the raw "phone_mail (source-scope)").
  flProvenancePurchaseLine: "Phone or mail process (published by the source; no online path) (source-level): Clerk's Lands Available page (fixture)",   // acquisition-path sprint: p3 carries a verified county process
  flProvenanceFresh: 'Last read from the source Aug 11, 2026 · list dated Aug 10, 2026',
  flProvenanceNoScoreWords: true,
  flInventoryType: "Lands Available - over the counter from the clerk, no bidding (F.S. 197.502(7))",
  flInventoryPrice: "$2,000.00 Not the price to buy now: the county's total adds omitted taxes, accrued interest and deed fees. Request the current Lands Available statement from the clerk.",
  flInventoryCertificate: '2019-0042',
  flInventoryAvailable: 'Jun 15, 2026',
  flInventoryEscheat: 'Jul 1, 2029 Deadline stated by the county list (F.S. 197.502(8))',
  flInventorySourceListHref: 'https://x',
  flInventoryDocumentHref: 'https://x/list.pdf',
  flInventoryPurchase: 'No online purchase link on file - the county list page is not a purchase mechanism; purchase goes through the county under F.S. 197.502(7)',
  flInventoryPublishedBy: 'a platform contracted by the county fl_laft_pioneer',
  flInventoryLastRead: 'Aug 11, 2026',
  flInventoryListAsOf: 'Aug 10, 2026',
  flInventoryDocDated: 'Aug 10, 2026',
  flInventoryParcel: '333',
  flInventoryLegal: 'Not on file',
  flInventoryOwner: 'Bob',
  flInventoryAssessed: '$60,000.00 Tax year 2024',
  flInventoryTaxable: 'Not on file',
  flInventoryAcreage: '1.00 ac',   // p3 carries an FDOR acreage since the Available-filter fixture change
  flInventoryLandUse: 'Condo',
  flInventoryHomestead: 'Yes (per the list)',
  flInventoryPurchaseActionCount: 0,
  purchasePathPropertyLevelShowsOneAction: true,
  purchasePathPropertyLevelAnchor: ['Buy online →', 'https://x/buy/C-9'],
  purchasePathPropertyLevelCaption: true,
  purchasePathInstructionsAnchor: ['Application / purchase instructions →', 'https://x/how-to-buy'],
  purchasePathInstructionsNeverAction: true,
  purchasePathUnknownKindNeverAction: true,
  purchasePathNoneText: 'No online purchase link on file - the county list page is not a purchase mechanism; purchase goes through the county under F.S. 197.502(7)',
  purchasePathNoneHasNoAnchorInPurchaseGroup: true,
  purchasePathListPageIsOnlySourceListLink: true,
  inventoryCardGroups: ['Inventory', 'Property', 'Purchase path'],
  flInventoryNavHasInventory: true,
  flInventoryNoAiBadge: true,
  // ---- Available commercial release (2026-09-30, migration 023) ----
  decQuestions: ['What property is this?', 'Why is it in Available?', 'Is it currently verified as available?', 'How do I acquire it?', 'Who do I contact, and where do I go?', 'What source proves that, and when was it observed?', 'What does it cost?', 'Where is it?', 'What is known about it?', 'What is not known?', 'Where did the data come from?', 'How fresh is it?', 'What happened before?', 'Has this parcel appeared on another list?'],
  decNavHasDecision: 1,
  decP3How: "Phone the county First step: Call or e-mail the Tax Deed Department for the current purchase amount Call or e-mail the Tax Deed Department for the current purchase amount Pay the quoted amount at the Clerk's office County process: the county publishes this acquisition process for the properties on its list. It is not an approval for this parcel, and being listed does not prove the county will still sell it today. Acquisition process last verified Sep 30, 2026 \u00b7 County source not fully read at the last attempt; retry pending - this is the last verified process.",
  decP3Contact: "Office Clerk of Court - Tax Deed Department (fixture) Phone (850) 555-0100 E-mail taxdeeds@bayclerk.example.gov",
  // audit F53 / F93: a plain-words basis, and the match date is the first match (the last read is shown once, elsewhere).
  decP3Why: "Lands Available - over the counter from the clerk, no bidding (F.S. 197.502(7)) Property-specific: this parcel appears on the official county list. Basis: Classified from the county's F.S. 197.502(7) Lands Available list County list page → · List document (PDF / file) → · list dated Aug 10, 2026 Matched to the list by case no C-1 (parcel 333) · first matched Aug 11, 2026",
  decP3Glance: "Phone the county First step: Call or e-mail the Tax Deed Department for the current purchase amount Call or e-mail the Tax Deed Department for the current purchase amount Pay the quoted amount at the Clerk's office County process: the county publishes this acquisition process for the properties on its list. It is not an approval for this parcel, and being listed does not prove the county will still sell it today. Acquisition process last verified Sep 30, 2026 · County source not fully read at the last attempt; retry pending - this is the last verified process.",
  decP3GapNamesAcquisition: true,
  purchasePathNoneAcquire: 'Not yet verified - no published acquisition process established from evidence',
  decP3HowLinkCount: 0,   // nothing verified = no link, ever
  decP3Available: 'Available over the counter basis: list presence · observed Aug 11, 2026 last verified: read from the source Aug 11, 2026 · county source unavailable at the last attempt - inventory kept, nothing closed',
  decP3Where: '3 Oak Ave Bay County, FL Not yet geocoded - no point is shown for this parcel',
  decP3Fresh: "Source date: list dated Aug 10, 2026 · Observation date: Aug 11, 2026 · Last verified: read from the source Aug 11, 2026 County source: source unavailable at the last attempt - inventory kept, nothing closed · no complete read in the last 36 hours (last complete read 3d ago (<date>)) · update unsuccessful; retry pending · 3 rows at the last complete read",
  decP3History: 'Aug 11, 2026 Last read from the source (continued on the list) Append-only record. Absence from a list is recorded as a removal, never as a sale; a result appears only when the source published one.',
  decP3Related: 'No record for parcel 333 on the other lists in the current dataset',
  decP3PathEvidenceLine: "Phone or mail process (published by the source; no online path) \u00b7 source-level \u00b7 Clerk's Lands Available page: call or e-mail the Tax Deed department for the current amount (fixture) \u00b7 observed Sep 30, 2026",
  decNoScoreWords: true,
  decP15What: '15 Manatee Ln Citrus County, FL · Parcel 1515 · Case CI-7 · Vacant Lot',
  decP15Available: 'Available over the counter basis: list presence · observed Sep 20, 2026 last verified: read from the source Sep 20, 2026',
  decP15How: "Multi-step county process First step: Download and complete the application (fixture) Download and complete the application (fixture) E-mail taxdeeds@example.gov with the case number (fixture) Pay in certified funds at 1 Example Ave (fixture) Application / instructions document → · County purchase-instructions page (published by the source) → County process: the county publishes this acquisition process for the properties on its list. It is not an approval for this parcel, and being listed does not prove the county will still sell it today. Acquisition process last verified Sep 18, 2026",
  decP15HowHrefs: ['https://www.citrusclerk.example.gov/lands-available/application.pdf', 'https://www.citrusclerk.example.gov/lands-available/how-to-purchase'],
  decP15HowMode: 'Multi-step county process',
  decP15HowSteps: ['Download and complete the application (fixture)', 'E-mail taxdeeds@example.gov with the case number (fixture)', 'Pay in certified funds at 1 Example Ave (fixture)'],
  decP15Contact: 'Office Fixture County Clerk - Tax Deed Division (fixture) Address (in person) 1 Example Ave, Inverness, FL 00000 (fixture) Phone (000) 000-0000 E-mail taxdeeds@example.gov Payment Certified funds (fixture) Instructions published by the source: Complete the application and pay at the Tax Deed office (fixture wording).',
  decP15ContactLinks: ['tel:0000000000', 'mailto:taxdeeds@example.gov'],
  // audit F53 / F93: a plain-words basis, and the match date is the first match (the last read is shown once, elsewhere).
  decP15Why: "Lands Available - over the counter from the clerk, no bidding (F.S. 197.502(7)) Property-specific: this parcel appears on the official county list. Basis: Classified from the county's F.S. 197.502(7) Lands Available list County list page → · list dated Sep 19, 2026 Matched to the list by case no CI-7 (parcel 1515) · first matched Sep 20, 2026",
  decP15SourceDocHrefs: ['https://x/citrus-list', 'https://www.citrusclerk.example.gov/lands-available/how-to-purchase', 'https://www.citrusclerk.example.gov/lands-available/application.pdf'],
  decP15Glance: 'Multi-step county process First step: Download and complete the application (fixture) Download and complete the application (fixture) E-mail taxdeeds@example.gov with the case number (fixture) Pay in certified funds at 1 Example Ave (fixture) Application / instructions document → · County purchase-instructions page (published by the source) → County process: the county publishes this acquisition process for the properties on its list. It is not an approval for this parcel, and being listed does not prove the county will still sell it today. Acquisition process last verified Sep 18, 2026',
  decP15InvAcquire: 'Multi-step county process Fixture County Clerk - Tax Deed Division (fixture) - full process in "How do I acquire it?" above',
  availCsvP15Acquisition: true,
  decP15Scope: 'source',
  decP15First: 'First step: Download and complete the application (fixture)',
  decP15Verified: 'Acquisition process last verified Sep 18, 2026',
  acqUnavailableKeepsPath: { mode: 'Phone the county', verified: 'Acquisition process last verified Sep 30, 2026 · County source not fully read at the last attempt; retry pending - this is the last verified process.', notVerified: false },
  acqPropertyScopeLabel: 'Property-specific: the source published this instruction for this parcel.',
  decP15Cost: 'Not published by the source',
  decP15Where: '15 Manatee Ln Citrus County, FL 28.88860, -82.45200 · authoritative coordinates on file',
  decP15Known: '0.30 ac · Land use Vacant residential · Type Vacant Lot · Assessed to Lee Park',
  decP15Unknown: ["Price not published", "Image not checked yet", "Flood zone not checked"],
  decP15Source: 'County Clerk of the Circuit Court - Lands Available for Taxes list (web page) · Source list → How to purchase Lands Available (fixture) (acquisition evidence) → · Application / instructions document → Field-by-field origin is in the Data Quality & Provenance card below.',
  decP15Fresh: 'Source date: list dated Sep 19, 2026 · Observation date: Sep 20, 2026 · Last verified: read from the source Sep 20, 2026 County source: current - last complete read 3h ago · 6 rows at the last complete read',
  decP15History: ['newly_observed|Jul 1, 2026|First observed on the list', 'removed|Aug 15, 2026|Removed from the list (closed - not a sale result)', 'reactivated|Sep 1, 2026|Back on the list (reactivated)', 'continued|Sep 20, 2026|Last read from the source (continued on the list)'],
  decP15HistoryNote: 'Append-only record. Absence from a list is recorded as a removal, never as a sale; a result appears only when the source published one.',
  decP15PathEvidenceLine: "County purchase-instructions page (published by the source) · source-level · Clerk's 'How to purchase Lands Available' page names the application and payment steps (observed 2026-09-18) · observed Sep 18, 2026",   // audit F58: no repository path for customers
  decP15GapsNamePathKind: true,
  decHistoryMissing: 'Lifecycle history is not available yet.',
  availLandUseOptions: ['Any', 'Vacant residential'],   // only values Available rows carry
  availAfterLandUse: 1,
  availAfterGeocoded: 1,
  availGeocodedCardAddress: '15 Manatee Ln',
  availAfterValues: 2,
  availAfterResetAll: 2,
  availResetClearsNew: true,
  availCsvFilename: /^taxdeed-fl-laft-\d{4}-\d{2}-\d{2}\.csv$/,
  availCsvHeaderHas: true,
  availCsvHeaderLacks: true,
  availCsvRowCount: 2,
  availCsvNoWithheld: true,
  availCsvP15Path: true,
  govStatePages: Object.fromEntries(['mi', 'wy', 'sc', 'co', 'wi'].map(f => [f, { admView: true, admHash: '#/governance', onWorkspace: false, userView: false, userItem: false, userHashRewritten: true }])),
  govWorkspace: { inlinePanelVisible: false, panelInsideView: true, panelOnWorkspace: false, approvalsVisible: true, approvalRows: true },
  govMenu: {"itemVisible": false, "inMenu": false, "adminVisible": true, "order": ["qmProfile", "qmWatchlist", "qmSearches", "alertsMenuItem", "qmLearnPage", "qmLearn", "qmGuide", "qmHelp", "themeBtn", "adminAreaLink", "signOutBtn"]},   // account redesign 2026-12-09: governance left the menu (admin.html / #/governance)
  govOpened: { viewVisible: true, hash: '#/governance', menuClosed: true, title: 'Source Publication Governance' },
  govClosedByBack: { hidden: true, hash: '#/auctions' },
  govAdminRoute: { visible: true, rows: 5, hash: '#/governance' },
  govPhone: { itemVisible: true, viewVisible: true, noHorizontalScroll: true, formFits: true },
  govCustomerMenu: { itemVisible: false, accountMenuOpen: true },
  govCustomerTypedRoute: { viewHidden: true, hash: '#/auctions', rows: 0 },
  govCustomerColdRoute: {"viewHidden": true, "hash": "#/lands", "rows": 0, "menuItemHidden": true},
  adminPubVisible: true,
  adminPubSources: ['fl_laft_broward_candidate:RESTRICTED', 'fl_laft_html:APPROVED_GRANDFATHERED', 'fl_laft_pdfs:APPROVED_GRANDFATHERED', 'fl_laft_pioneer:APPROVED_GRANDFATHERED', 'fl_laft_realtdm:APPROVED_GRANDFATHERED'],
  adminPubBrowardMeta: 'Governance LEGAL_REVIEW_REQUIRED · Verification CANDIDATE · Restrictions: terms of use under legal review',
  adminPubPioneerReview: 'Latest decision: APPROVED_GRANDFATHERED · decided Sep 29, 2026 · next review Mar 1, 2027 · carried forward Evidence: served to customers before the gate existed',
  adminPubRefusesRestrictedWithoutReason: 'RESTRICTED needs a reason.',
  adminPubInsertsAfterRefusal: 0,
  adminPubInserted: [['FL', 'fl_laft_pdfs', 'RESTRICTED', 'vendor terms forbid redistribution - under review', 'pending counsel', '2026-12-01', null]],
  adminPubPdfsReviewAfter: /^Latest decision: RESTRICTED · decided [A-Z][a-z]{2} \d{1,2}, \d{4} · next review Dec 1, 2026 · pending counsel$/,
  adminPubRefusesApprovalWithoutEvidence: 'An approval needs evidence.',
  adminPubHiddenForCustomer: true,
  adminPubNoTableReviewText: 'Latest decision: Review history unavailable (migration 023 not applied)',
  adminPubNoTableFormDisabled: true,
  // ---- Customer-value / evidence sprint ----
  // Audit F5 (2026-11-02): the bid question carries the row's own label (auctionBidLabel), not a fixed "Opening / minimum bid".
  aucDecQuestions: ['What property?', 'When is the sale?', 'Opening bid, if published?', 'What property intelligence is available?', 'How do I register and bid?', 'What is the source?', 'Is an explicit auction result available?', 'Has this parcel appeared on another list?', 'What is not known?'],
  aucDecP1When: /^[A-Z][a-z]{2} \d{1,2}, \d{4} · in 3d$/,
  aucDecP1Bid: '$5,000.00 Value ÷ bid 18.0× - a screening ratio, not a return',
  aucDecP1Related: 'Currently in Liens & Certificates (certificate #CERT-42). Same state, county and parcel number; why a record moved between lists is not recorded.',
  aucDecP1Result: "Scheduled - the sale has not taken place",
  aucDecP1Source: /^Alachua County - county auction site \(RealAuction\) · View sale listing for [A-Z][a-z]{2} \d{1,2}, \d{4} → /,
  aucRelatedWhen: ['certificate:now:Currently listed'],
  aucDecNoScoreWords: true,
  aucDecP13Result: "Outcome not published Source: RealAuction county sale site (alachua.realtaxdeed.com) · sale-day page → · Evidence: the sale day's “Auctions Closed or Canceled” listing and its status line - one item per property (property-specific) · Matched by exact case number L-1 · Checked Sep 25, 2026 · The listing printed no result for this property · Purchaser identity and bidder count are not recorded",
  aucDecP13ResultNeverSold: true,
  outcomeP13Result: "Outcome not published Source: RealAuction county sale site (alachua.realtaxdeed.com) · sale-day page → · Evidence: the sale day's “Auctions Closed or Canceled” listing and its status line - one item per property (property-specific) · Matched by exact case number L-1 · Checked Sep 25, 2026 · The listing printed no result for this property · Purchaser identity and bidder count are not recorded",
  outcomeP13Kicker: "Outcome not published",
  outcomeStates: {"sold": "Sold - verified", "soldProv": "Source: RealAuction county sale site (jackson.realtaxdeed.com) · sale-day page → · Evidence: the sale day's “Auctions Closed or Canceled” listing and its status line - one item per property (property-specific) · Matched by exact case number 2024 TD 0001 · Source wording “Auction Sold” · Observed Sep 30, 2026 · Amount published by the source $12,300.00 · Purchaser identity and bidder count are not recorded", "soldNoAmount": true, "struck": "Unsold / struck off - verified", "withdrawn": "Withdrawn - verified", "cancelled": "Cancelled - verified", "redeemed": "Redeemed - verified", "cancelledNoWording": "Outcome not yet verified", "notPublished": "Outcome not published", "notVerified": "Outcome not yet verified", "unreviewedWording": {"ev": {"id": "x", "case_no": "2024 TD 0001", "scheduled_sale_date": "2026-09-29", "lifecycle": "completed", "outcome": "unknown", "outcome_raw": null, "outcome_observed_at": null, "winning_bid": null, "event_url": "https://jackson.realtaxdeed.com/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=09/29/2026"}, "closed": {"feed": "closed", "raw_status": "Canceled per Bankruptcy", "outcome": "unknown", "lifecycle": "completed", "observed_at": "2026-09-30T15:00:00Z", "evidence_url": "https://jackson.realtaxdeed.com/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=09/29/2026"}, "evidenceUrl": "https://jackson.realtaxdeed.com/index.cfm?zaction=AUCTION&zmethod=PREVIEW&AuctionDate=09/29/2026", "feed": "closed", "key": "outcome_not_verified", "verified": false, "label": "Outcome not yet verified", "note": "The source's status line for this sale reads \"Canceled per Bankruptcy\", which is not a reviewed result wording yet - so no outcome is claimed."}, "passedDateOnly": false, "scheduled": "Scheduled"},
  outcomeRelation: {"both": "Previously auctioned - verified unsold / struck off (source wording “Struck Off”) · Currently Available - independently verified on the county's Lands Available list (case L-9)", "auctionOnly": null, "availableOnly": null, "fromAvailable": "Previously auctioned - verified unsold / struck off (case 2024 TD 0001, source wording “Struck Off”) · Currently Available - independently verified on the county's Lands Available list", "availableNoAuctionResult": null},
  aucExportOutcomeCols: true,
  aucExportNoGovernance: true,
  aucExportNeverSoldWithoutEvidence: true,
  certDecQuestions: ['What certificate / lien?', 'Amount?', 'Does buying it transfer the property?', 'Interest / return terms, if published?', 'Redemption information, if published?', 'Source and freshness?', 'Same parcel in Auctions or Available?', 'What is not known?'],
  certDecWhat: 'Certificate #CERT-42 Alachua County, FL · tax year 2022 · account ACC-999 · parcel 111',
  certDecAmount: '$1,234.56',
  certDecTerms: /^Interest rate 18% \(as published\) · Issued Jun 1, 2023 · Certificate expires [A-Z][a-z]{2} \d{1,2}, \d{4} Published figures only; no return is estimated here\.$/,
  certDecRedemption: 'Not published by the source',
  certDecRelated: 'Currently in Auctions (case A-1). Same state, county and parcel number; why a record moved between lists is not recorded.',
  certDecNavHasDecision: 1,
  certCsvHeader: ['State', 'County', 'Certificate #', 'Account #', 'Parcel', 'Tax Year', 'Amount', 'Interest Rate (as published)', 'Issued Date', 'Expiration Date', 'TDA Eligibility Date', 'Status (per the source)', 'Status Observed', 'Same Parcel On Other Lists', 'County-Held List URL', 'Source', 'Last Synced', 'Source Review Status'],
  certCsvHeaderLacks: true,
  // Sign-up resilience (2026-10-04): e-mail limit, unconfirmed sign-in, expired link.
  signupRateLimitMsg: "We couldn't send the confirmation email right now - our sign-up email limit for this hour has been reached. Your account was NOT created yet. Please try again in about an hour, or contact support and we will set it up for you.",
  signupRateLimitKeepsForm: {"email": "investor@example.com", "first": "Pat", "mode": "Create account"},
  signupRateLimitNoSession: true,
  resendHiddenInitially: true,
  signinUnconfirmedMsg: "Your email address isn't confirmed yet. Open the link we emailed you (check spam / promotions) - it signs you in. Didn't get it? Use “Send the link again” below.",
  resendVisibleAfterUnconfirmed: true,
  resendCall: [{"type": "signup", "email": "new@example.com", "redirect": true}],
  resendMsg: "If that account is waiting for confirmation, a new confirmation link has been sent. Open the newest email - earlier links stop working.",
  expiredLinkMsg: "That email link has expired or was already used. To reset your password, enter your email below and choose Forgot password? to get a new link. If you were confirming a new account and already did, just sign in; otherwise sign in once to get the “Send the link again” option. Always open the newest email.",
  expiredLinkHashCleared: true,
  // Server-side sign-up (self-signup Edge Function).
  selfSignupCall: [{"name": "self-signup", "email": "client@example.com", "fields": ["email", "first_name", "last_name", "page", "password"]}],
  verifySignup: { almostDone: true, resendShown: true, app: false, pending: false },
  verifyResend: { action: "resend_verify", msg: true },
  selfSignupPending: {"pending": true, "app": false, "gate": false},
  selfSignupDuplicateMsg: "An account with this email already exists. Choose “Already have an account? Sign in”, or “Forgot password?” to set a new password.",
  selfSignupRefusalMsg: "Please choose a password of at least 8 characters.",
  selfSignupRefusalNoFallback: 1,
  signupPasswordField: {"label": "Create a password (at least 8 characters)", "required": true, "minLength": 8, "autocomplete": "new-password", "confirmRequired": true, "live": "polite"},
  signupMissingPasswordNativeBlocked: true,
  signupMissingPasswordScripted: {"msg": "Enter a password for your new account.", "invalid": "true", "focused": "password"},
  signupWhitespacePassword: {"msg": "Enter a password for your new account.", "invalid": "true", "focused": "password"},
  signupShortPassword: {"msg": "Please choose a password of at least 8 characters.", "invalid": "true", "focused": "password"},
  signupPasswordRequestsSent: {"fn": 0, "signUp": 0},
  signupPendingNotShownWithoutPassword: true,
  signupServerRefusesBlank: {"missing": "missing_password", "empty": "missing_password", "spaces": "missing_password", "short": "weak_password"},
  signupValidAfterRefusals: {"fnCalls": [true], "signUpCalls": 0},
  signupValidPending: true,
  signupPasswordFieldSignin: {"label": "Password", "minLength": -1, "autocomplete": "current-password"},
  // Record origins + certificate ownership (2026-10-10).
  recordOriginVectors: [],
  recordOriginsAuction: {"identity": "STALE", "address": "STALE", "amount": "STALE", "date": "STALE", "status": "INFERRED", "value": "STALE", "coordinates": "NOT_AVAILABLE", "flood": "NOT_AVAILABLE"},
  recordOriginsTitle: "What this record is based on",
  recordOriginsStatusNote: "On the source list at the last read - not a published status",
  recordOriginsAvailable: {"identity": "STALE", "address": "STALE", "amount": "STALE", "date": "STALE", "status": "INFERRED", "value": "ENRICHED", "coordinates": "NOT_AVAILABLE", "flood": "NOT_AVAILABLE"},
  recordOriginsCertificate: {"identity": "STALE", "amount": "STALE", "date": "STALE", "status": "INFERRED", "value": "NOT_AVAILABLE"},
  certificateOwnership: "Does buying it transfer the property?NoA tax certificate is a lien on the property, not the property itself. Buying one does not transfer ownership; title changes only through a separate, later process under state law that the certificate holder must pursue.",
  // Sign in with Google / Apple / Microsoft (2026-10-10).
  oauthButtonsHiddenByDefault: 0,
  oauthButtons: [["google", "Continue with Google"], ["apple", "Continue with Apple"], ["azure", "Continue with Microsoft"]],
  oauthBeforeEmailForm: true,
  oauthButtonMinHeight: true,
  oauthCalls: [["google", true, null], ["azure", true, "email"]],
  oauthShownInSignup: 3,
  oauthFailMsg: "We couldn't open Apple sign-in right now. Please try again, or use your email and password.",
  oauthFailButtonEnabled: true,
  oauthReturnError: {"msg": "Sign-in with Google didn't complete, so you are not signed in. Please try again, or use your email and password.", "urlClean": true},
  oauthPendingDetailsShown: true,
  oauthPendingPrefill: ["Jordan", "Q Tester", true, true, true],
  oauthPendingIncomplete: {"valid": false, "calls": 0},
  oauthPendingSaved: {"fields": [["first_name", "last_name"]], "text": "Details saved. You will get access once your account is approved.", "stillPending": true},
  passwordSignupNoDetailsForm: true,
  // Independent ledger loading + list payload (2026-10-05).
  laAuctionsEmptyDesktop: {"beforeAvailable": true, "text": "No auction properties currently available.", "stateEmptyClaim": 0, "skeleton": 0, "availableTab": "…"},
  laAvailableArrivesDesktop: {"availableTab": "2", "stillEmpty": 1, "hash": "#/auctions"},
  laAuctionsEmptyMobile: {"beforeAvailable": true, "text": "No auction properties currently available.", "stateEmptyClaim": 0, "skeleton": 0, "availableTab": "…"},
  laAvailableArrivesMobile: {"availableTab": "2", "stillEmpty": 1, "hash": "#/auctions"},
  laLandsLoadingThenRows: {"loadingLine": 1, "loadingText": "Loading Available for Louisiana…", "claimedEmpty": 0, "cards": 2, "loadingGone": true},
  miAuctionsNotBlocked: {"cards": 1, "availablePendingAtPaint": true},
  miAvailableArrives: {"availableTab": "0", "auctionCards": 1, "hash": "#/auctions"},
  flOutcomesNotGating: {"cards": true, "outcomesDoneAtPaint": false},
  listCallsOnce: {"calls": 9, "unique": 9, "ledgers": ["auctions", "buy", "lien"], "fullRpcCalls": 0},
  laListSlim: {"rows": 2, "heavy": 0, "fpDetail": 0, "scoped": true, "acquisitionKept": true},
  laDetailButton: true,
  laDetailFullProvenance: {"calls": 1, "loadingGone": true, "provRows": true, "acquire": true, "acqLinks": true, "scopeAfter": "full"},
  laDetailFetchedOnce: 1,
  laFallbackFullRpc: {"fullCalls": true, "listCalls": 0, "scoped": false, "provenanceCalls": 0, "modal": false, "loadingNote": false},
  // Saved properties + saved searches + per-state county filter (2026-10-05).
  txCountyFilter: {"hasFloridaCounty": false, "hasHarris": true, "narrowed": true, "onlyHarris": true, "restored": true},
  laCountyOptions: ["ALL", "East Baton Rouge"],
  sourceFilter: {"options": true, "narrowedOrEqual": true, "allFromSource": true},
  ssCriteriaHasSource: true,
  ssRenameReplace: {"renamed": 1, "replacedHasCounty": true, "replacedNoSource": true},
  ssApplyRestoresCounty: true,
  savedStatusActive: "active",
  savedAcqStillShown: true,
  savedMissingNamed: {"row": 1, "text": true, "removeBtn": 1},
  // First-run guide + viewport sweep (2026-10-05).
  homeGuide: { guideAbsent: true, homeHeroSearch: true },
  searchWhileLoading: {"during": {"partial": 1, "text": "Still loading some Louisiana records - no match in the records loaded so far."}, "afterRows": true, "afterNote": 0},
  viewportSweep: [],
  // Financial honesty across states (2026-10-05).
  amountShapes: {"FL_hills_opening": "Opening bid | $1,234.50", "FL_html_estimate": "Estimated purchase price | $900.00", "FL_html_orig_open": "Original opening bid | $900.00",
    "FL_orange_min": "Minimum purchase amount | $800.00", "FL_pdfs_none": "Price | Not published", "FL_pdfs_unspec": "Amount type not published | $500.00",
    "FL_realtdm_fixed": "Base purchase price | $3,000.00", "FL_pioneer_open": "Opening bid | $1,500.00", "LA_ebr": "Price | Application required",
    "TX_lgbs_laft": "Minimum bid (vendor listing) | $4,500.00", "TX_lgbs_laft_nobid": "Price | Not published", "MI_dlba": "Published program price | $100.00",
    "MI_oceana": "Price | Application required", "SC_horry": "Minimum bid | $1,500.00", "SC_georgetown": "Opening bid | $1,500.00"},
  amountNeverPriceForBids: true,
  auctionHeadlineLabels: {"TX": ["Minimum Bid", "Opening Bid"], "MI": ["Opening Bid"], "FL": ["Opening Bid"], "SC": ["Opening Bid"]},  // one price label on the lean card face (2026-10-11)
  auctionNoPriceLabel: true,
  // Acquisition checklist, source truth, county intelligence (2026-10-05).
  acqChecklist: {"keys": ["status", "seller", "method", "amount", "amount_type", "form", "deposit", "documents", "instructions", "listing", "contact", "deadlines", "verified", "not_published"],
    "states": {"status": "known", "seller": "known", "method": "known", "amount": "not_published", "amount_type": "known", "form": "known", "deposit": "not_published", "documents": "known",
      "instructions": "known", "listing": "known", "contact": "known", "deadlines": "not_published", "verified": "known", "not_published": "summary"},
    "method": "Multi-step county process", "head": "10 of 13 on file", "firstInAcquire": true},
  acqChecklistNoInference: {"n": 14, "known": [], "summary": "summary"},
  sourceTruth: {"labels": ["Source record", "Last read", "Source date", "Source health", "Acquisition path", "Customer actionability", "Price", "Official listing", "Imagery", "County intelligence", "Buyer's guide", "State rules"], "health": "ROW_STALE", "dossierBtn": true, "navPill": true},
  sourceHealthVectors: [],
  dossierCitrus: {"title": "Citrus County, FL", "intel": "VERIFIED", "ledgers": {"laft": "COVERED", "auction": "COVERED", "certificate": "COVERED"}, "acq": true, "terms": true, "listBtn": true},
  dossierToList: {"modal": true, "hash": "#/lands", "counties": ["Citrus"]},
  dossierDixie: {"coverage": "COVERED", "health": "CURRENT", "checkedZero": true, "text": "Current · checked, none listed"},
  dossierBay: {"coverage": "SOURCE_UNAVAILABLE", "health": "SOURCE_UNAVAILABLE", "checkedZero": false, "text": "Source unavailable"},
  dossierUnresearched: {"intel": "NOT_YET_RESEARCHED", "notClaim": true},
  countyGroupIntel: true,
  // Understood search, saved-search duplicate, research queue, coverage explorer, why (2026-10-05).
  nqParse: {"a": ["laft", "Citrus", null, 5000, false, ""], "b": ["auction", "St. Lucie", 1000, 10000, false, ""], "c": ["laft", null, null, null, true, ""],
    "d": [null, null, null, null, false, "123 Main St"], "e": ["certificate", "Bay", 2500, null, false, ""], "f": ["laft", "East Baton Rouge", null, null, false, ""]},
  nqApply: {"chips": ["Available", "Citrus County"], "hash": "#/lands", "counties": ["Citrus"], "chip": ["counties"]},
  nqPlain: {"understood": 0, "rows": true},
  nqVerified: {"acq": "verified", "allVerified": true},
  ssDuplicate: {"copies": 1, "sameCriteria": true},
  researchItemsP15: ["Amount: not published", "Deposit: not published", "Deadlines: not published"],
  coverageExplorer: {"heading": "Coverage in Florida", "total": 67, "hasVerified": true, "note": true},
  coverageToDossier: {"picker": true, "county": "Citrus"},
  whySection: {"items": 6, "noCompetitor": true, "noScoreClaim": true},
  // Identity redesign (2026-10-05).
  identityViewports: [],
  offListCards: {"p9": false, "p8Upcoming": true, "p9Line": false, "p9Flag": true, "p8Flag": null, "neverReadCounty": null, "commandCenter": true},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  offListDetail: true,
  offListDefault: null,
  remnantList: { before: ['p3', 'pr3', 'pr4'], count: '2', toggleText: 'Show small strips and easements (2)', after: ['p3', 'pr1', 'pr2', 'pr3', 'pr4'],
    labels: ['pr1', 'pr2'], normalLotUnlabelled: true, afterOff: ['p3', 'pr3', 'pr4'], acres5: ['pr4'], acres5Pressed: 'true', acresCleared: 3,
    largestFirst: 'pr4', adminSees: ['p3', 'pr1', 'pr2', 'pr3', 'pr4'], adminLabels: ['pr1', 'pr2'], adminToggleHidden: true },
  // Unconfirmed Available records + broken source links (2026-10-27).
  unconfirmedCustomer: {"p3": false, "p15": false, "p14": false, "total": 2, "byCounty": {"Bay": 1, "Citrus": 1}, "noStamp": true},
  unconfirmedEmpty: {"ledger": "ALL|2 Available records are withheld because their source could not be read to confirm they are still available. This is not a statement that there are no properties.", "noNoneClaim": true, "zeroCase": "SOURCE_FAILURE", "whyNamesIt": true, "county": "1 Available record in Bay withheld: the source could not be read to confirm it is still available. This is not a statement that Bay has no properties.", "otherCounty": ""},
  // Plain language (owner, 2026-11-12): the stamp says what is not confirmed.
  unconfirmedAdmin: {"p3": "Listing never confirmed by source|true", "p15": "Listing not re-confirmed by source|true", "p14": null, "withheldCount": 0},
  unconfirmedAdminDetail: "never|true",
  unconfirmedDefaultOff: {"counted": 0, "p3": true},
  brokenLinks: {"loaded": ["https://x/citrus-list"], "anchorsLeft": 0, "spans": true, "note": true, "onceBrokenStillLink": true, "blockedStillLink": true},
  brokenLinksTableAbsent: {"loaded": 0, "spans": 0, "anchors": true, "reads": 1},
  cardZeroSizeStats: {"stats": ["Not publishedBeds", "Not publishedBaths", "Not publishedBuilding sq ft", "Not publishedAcres"], "sizeOverlay": false, "zero": false},
  taxacqBrand: { title: true, rail: 'TAXACQ', sub: 'Tax Acquisition Intelligence', topbar: 'TAXACQ', noOldText: true, aboutWhy: true },
  // TAXACQ brand (2026-11-03): ivory #F8F8F5 page (was stone #F3EFE8).
  identityLogin: {"brand": "TAXACQ", "tagline": "Tax Acquisition Intelligence", "bg": "rgb(248, 248, 245)", "signupFields": 5},
  identityPalette: {"noNavy": true, "body": "rgb(248, 248, 245)", "ledgerAccent": "#4E6B54", "display": true},
  // Opportunity finder + auction command center (2026-10-05).
  finderSortOptions: [["pathFirst", "amountFirst", "readRecent"], ["pathFirst", "amountFirst", "readRecent"]],
  finderBadges: {"p3": ["path", "amount"], "p15": ["path"], "auctionAmountBadges": 0, "noScoreWords": true},
  finderSortPath: {"n": 2, "verifiedFirst": true},
  finderReadRecent: true,
  commandCenter: {"events": 1, "shown": 1, "rest": 0, "head": "Sale days · next 45 days", "firstFacts": ["1 of 1 with a published bid"], "linksFromRows": false, "noInvented": true}, // 2026-10-27: one fact one place
  commandCenterDossier: true,
  commandCenterMobile: {"visible":1,"overflow":0,"minTap":44},   // 2026-10-26: the sale-day strip shows the selected day's events (one day in the fixture), no fold
  // Financial position + documents & links (2026-10-05).
  financialPositionVectors: [],
  acquisitionDocumentVectors: [],
  // audit F23: pmi_dlba1's only listing link is an ArcGIS Online item (a data service), never offered as a source page.
  financialPositionStates: {"p15": {"money": true, "acqBasis": "not_published", "total": "none", "totalText": "Not published", "docs": ["INSTRUCTIONS", "FORM", "SOURCE_PAGE"], "order": true, "noScore": true}, "p3": {"money": true, "acqBasis": "partial", "total": "none", "totalText": "Not published", "docs": ["INSTRUCTIONS", "DOCUMENT", "SOURCE_PAGE"], "order": true, "noScore": true}, "ptx3": {"money": true, "acqBasis": "vendor", "total": "none", "totalText": "Not published", "docs": ["INSTRUCTIONS", "SOURCE_PAGE"], "order": true, "noScore": true}, "pla1": {"money": true, "acqBasis": "not_published", "total": "none", "totalText": "Not published", "docs": ["INSTRUCTIONS", "DOCUMENT", "SOURCE_PAGE"], "order": true, "noScore": true}, "pmi_dlba1": {"money": true, "acqBasis": "program_price", "total": "none", "totalText": "Not published", "docs": [], "order": true, "noScore": true}, "psc_horry1": {"money": true, "acqBasis": "partial", "total": "none", "totalText": "Not published", "docs": ["FORM", "SOURCE_PAGE"], "order": true, "noScore": true}},
  // Final visual refinement (2026-10-05).
  // County Intelligence page (2026-10-06).
  countyVectors: [],
  countyAlachua: {"hash": "#/county/Alachua", "pageVisible": true, "listHidden": true, "title": "Alachua County", "reached": "SOURCE_VERIFIED", "steps": ["DISCOVERED=VERIFIED", "SOURCE_VERIFIED=VERIFIED", "INVENTORY_VERIFIED=PARTIAL", "ACQUISITION_PATH_VERIFIED=PARTIAL", "PROPERTY_DATA_VERIFIED=NOT_VERIFIED", "OUTCOME_DATA_VERIFIED=NOT_VERIFIED"], "sections": ["available", "auctions", "liens", "property", "truth", "gaps"], "nextSale": true, "outcomes": ["not_verified"], "gaps": ["coordinates", "auction_process", "outcomes"], "acqUnits": ["fl_laft_realtdm=VERIFIED"], "noScore": true, "navOn": true},
  countyCitrus: {"hash": "#/county/Citrus", "pageVisible": true, "listHidden": true, "title": "Citrus County", "reached": "SOURCE_VERIFIED", "steps": ["DISCOVERED=VERIFIED", "SOURCE_VERIFIED=VERIFIED", "INVENTORY_VERIFIED=PARTIAL", "ACQUISITION_PATH_VERIFIED=PARTIAL", "PROPERTY_DATA_VERIFIED=NOT_VERIFIED", "OUTCOME_DATA_VERIFIED=NOT_APPLICABLE"], "sections": ["available", "auctions", "liens", "property", "truth", "gaps"], "nextSale": false, "outcomes": [], "gaps": ["amount", "coordinates_source", "auction_process", "outcomes"], "acqUnits": ["fl_laft_pioneer=VERIFIED", "fl_laft_html=VERIFIED"], "noScore": true, "navOn": true},
  // Audit F102: an unknown county falls back to the index (was a made-up page).
  countyUnknown: {"hash": "#/counties", "page": false, "index": true, "notice": true},
  countyIndex: {"hash": "#/counties", "rows": 8, "hasCitrus": true, "navOn": true},
  countyIndexFilter: ["Citrus"],
  countyIndexToPage: "#/county/Citrus",
  countyToList: {"hash": "#/lands", "listVisible": true, "counties": ["Citrus"]},
  propertyToCounty: {"hash": "#/county/Citrus", "detailClosed": true},
  dossierToCountyPage: {"hash": "#/county/Citrus", "modalClosed": true},
  auctionCountyLinkText: "County auction intelligence →",
  countyMarionHistory: "No past auction on file here.",
  countyOverflow: [],
  // My Research: research lists + workflow state (2026-10-06).
  researchServer: {"mode": "server", "lists": ["October Florida Auction"], "state": "DUE_DILIGENCE", "note": "Ask the clerk about recording fees", "refused": [false, false], "officialUnchanged": true, "noStateOnProperty": true, "storageNote": "server"},
  researchPage: {"hash": "#/research", "navOn": true, "tabs": ["All lists 2", "October Florida Auction 1", "Watch 1"], "head": ["From the records", "Your workflow", "Picture", "Property", "County", "List", "Official status", "Price / bid", "Upcoming", "Acquisition path", "Due diligence", "Your research state", "Saved", "Your note"], "rows": ["p15:DUE_DILIGENCE:Available · Available over the counter", "p15:DISCOVERED:Available · Available over the counter"]},
  researchFilter: ["DUE_DILIGENCE"],
  researchAfterRemove: {"items": 1, "rows": 1, "navCount": "1"},
  researchToCounty: "#/county/Citrus",
  researchLocal: {"mode": "local", "note": "local", "afterReload": 1, "pageNote": "local"},
  researchOverflow: [],
  // Due diligence (2026-10-06).
  diligenceVectors: [],
  diligenceAvailable: {"parcel": "VERIFIED", "county": "VERIFIED", "legal": "NOT_PUBLISHED", "acq_source": "VERIFIED", "acq_path": "VERIFIED", "acq_url": "VERIFIED", "acq_amount": "NOT_PUBLISHED", "acq_amount_date": "NOT_PUBLISHED", "coords": "NOT_VERIFIED", "acreage": "NOT_VERIFIED", "land_use": "NOT_VERIFIED", "imagery": "NOT_VERIFIED", "values": "NOT_VERIFIED", "source_record": "VERIFIED", "last_read": "NOT_VERIFIED", "provenance": "NOT_VERIFIED", "source_health": "VERIFIED"},
  diligencePopulatedNotVerified: ["acreage=NOT_VERIFIED", "land_use=NOT_VERIFIED", "values=NOT_VERIFIED"],
  diligenceRuleText: true,
  diligenceSaveHint: true,
  diligenceMark: {"stored": true, "stateBefore": "NOT_PUBLISHED", "stateAfter": "NOT_PUBLISHED", "checked": true},
  diligenceResearchSummary: {"verified": 7, "applicable": 17, "sub": "N not verified · N not published · N reviewed by you"},
  diligenceLedgers: {"p13": {"keys": 16, "groups": ["identity", "property", "auction", "source"], "pick": {"result": "NOT_PUBLISHED", "sale_date": "VERIFIED", "bid": "VERIFIED", "auction_source": "NOT_VERIFIED", "coords": "NOT_PUBLISHED"}}, "p10": {"keys": 15, "groups": ["identity", "property", "auction", "source"], "pick": {"sale_date": "NOT_VERIFIED", "bid": "VERIFIED", "auction_source": "VERIFIED", "coords": "NOT_PUBLISHED"}}, "p4": {"keys": 11, "groups": ["identity", "certificate", "source"], "pick": {"cert_number": "VERIFIED", "cert_face": "VERIFIED", "cert_interest": "VERIFIED", "cert_redemption": "VERIFIED"}}},
  diligenceLocalPersist: true,
  diligenceOverflow: [],
  // Grouped search, cross-links, parcel timeline (2026-10-06).
  searchGroupVectors: {"citrus": {"states": [], "counties": [{"county": "Citrus", "total": 1}], "research": []}, "Alachua County": {"states": [], "counties": [{"county": "Alachua", "total": 3}], "research": []}, "texas": {"states": ["TX"], "counties": [], "research": []}, "tx": {"states": ["TX"], "counties": [], "research": []}, "Florida": {"states": [], "counties": [], "research": []}, "15 Manatee": {"states": [], "counties": [], "research": []}, "zz": {"states": [], "counties": [], "research": []}},
  searchGroupDropdown: ["group:Counties", "county:Citrus", "understood", "group:Properties", "property:p15", "all"],
  searchGroupOptionIds: ["gsOpt0", "gsOpt1"],
  searchCountyRoute: {"hash": "#/county/Citrus", "named": true},
  searchResearchGroups: {"list": ["list:Gulf Lots"], "item": ["item:p15"]},
  searchResearchRoute: {"hash": "#/research", "tab": "Gulf Lots 1"},
  // Audit F97: the search starts on the List (Home hides the header search);
  // a state row still opens that state's Home.
  searchStateRoute: "tx.html#/dashboard",
  timelineVectors: {"p1": ["certificate:cert_issued", "auction:sale_scheduled:self", "certificate:cert_expiration"], "p2": ["auction:left_list:self", "auction:sale_last_published:self"], "p3": ["laft:last_read:self"], "p4": ["certificate:cert_issued:self", "auction:sale_scheduled", "certificate:cert_expiration:self"], "p13": ["auction:sale_passed:self"], "p15": ["laft:first_seen:self", "laft:last_read:self"]},
  timelineCert: {"items": ["certificate:cert_issued:self", "auction:sale_scheduled", "certificate:cert_expiration:self"], "note": true, "neverSold": true, "navPill": true, "countyLink": true},
  timelineCrossLink: "#/auctions/p1",
  timelineCountyRoute: "#/county/Alachua",
  searchTimelineOverflow: [],
  rdGlobalAux: ["county:Manatee"],
  diligenceKeyFirst: {"states": ["VERIFIED", "NOT_VERIFIED", "NOT_PUBLISHED", "NOT_APPLICABLE", "SOURCE_UNAVAILABLE"], "beforeItems": true},
  diligenceCellCount: {"verified": 7, "applicable": 17, "matchesChecklist": true},
  diligenceAmountDateWording: "NOT_PUBLISHED:No dated amount published by the source",
  researchCellBefore: {"state": "none", "own": true, "besideOfficial": 4},
  researchSectionOrder: {"afterProperty": true, "afterAcquire": true},
  researchCellJump: true,
  researchCellAfter: {"state": "DISCOVERED", "own": true, "besideOfficial": 4},
  researchEmptyStart: {"steps": 4, "browse": true, "counties": true},
  researchEmptyToCounties: "#/counties",
  researchPipeline: ["DISCOVERED=1", "RESEARCHING=0", "DUE_DILIGENCE=1", "ACQUISITION_READY=0", "PASSED=0", "ACQUIRED=0"],
  researchPipelineFilter: ["DUE_DILIGENCE"],
  accountGotoPhone: {"labels": ["Profile & settings", "Saved properties", "Saved searches", "Alerts", "Learn", "How it works", "Buyer's checklist", "Help & contact", "Dark mode", "Sign out"], "research": {"hash": "#/research", "menuClosed": true}, "counties": {"hash": "#/counties", "menuClosed": true}},   // account redesign 2026-12-09
  countyRecords: {"auction": ["p1"], "certificate": ["p4"]},
  countyRecordOpens: "#/auctions/p1",
  // Current acquisition amounts (2026-10-06).
  amountVectors: [],
  amountMeta: {"pa": {"semantic": "OPENING_BID", "rows": ["Amount type: Opening bid", "Valid through: Not published"], "statusMatchesRule": true}, "ok": {"semantic": "OTHER_PUBLISHED_AMOUNT", "rows": ["Amount type: Other published amount", "Valid through: Not published"], "statusMatchesRule": true}, "mo": {"semantic": "NONE", "rows": ["Amount type: Not published", "Valid through: Not published"], "statusMatchesRule": true}, "mn": {"semantic": "OPENING_BID", "rows": ["Amount type: Opening bid", "Valid through: Not published"], "statusMatchesRule": true}},
  coordVectors: [],
  coordGisRows: {"mn": {"method": "PARCEL_GIS", "source": "Official parcel GIS layer", "type": "Point"}, "la": {"method": "OFFICIAL_ADDRESS", "source": "Location published by the source list", "type": "Point"}, "mo": {"method": "NONE", "source": "No authoritative coordinates available", "type": null}},
  // 2026-10-26: the MO (LRA), PA (Fayette) and MN (Ramsey) processes were read - their units are VERIFIED,
  // so these untyped fixture rows no longer show the "not yet verified" block (a harvest types their path).
  acqEvidenceStatus: {"mo": {"status": null, "authority": null, "candidates": 0, "allMarked": true, "httpsOnly": true, "method": null}, "pa": {"status": null, "authority": null, "candidates": 0, "allMarked": true, "httpsOnly": true, "method": null}, "mn": {"status": null, "authority": null, "candidates": 0, "allMarked": true, "httpsOnly": true, "method": null}, "ok": {"status": null, "authority": null, "candidates": 0, "allMarked": true, "httpsOnly": true, "method": "Bid application required - purchase process not online"}},
  acqModeFilter: {"phone": ["p3"], "multi_step": ["p15"], "online": [], "unverified": []},
  acqModeChip: "Acquisition method: Phone the county",
  mapSharedFilters: {"shared": ["p3"], "toggle": {"on": true, "pressed": "true", "text": "Same filters as the List (1)"}, "offCount": 12, "offHash": "#/map?lf=0"},
  mapListFiltersColdOff: "false",
  mapListFiltersViewports: [],
  naipVectors: [],
  naipCards: {"n": 2, "deferred": true, "thumb": true, "caption": "Aerial · USDA NAIP · approx. point", "match": ["recorded_coordinates", "recorded_coordinates"], "noStreetView": true},
  naipRequestedOnlyUsgs: true,
  naipDetail: {"hero": true, "big": true, "basis": "approximate", "contextNote": true, "caption": "Aerial imagery · USDA NAIP (public domain) · centered on the coordinates on file for this record (origin not recorded) · approximate point", "truth": "USDA NAIP aerial imagery (public domain), from USGS The National MapCentered on the coordinates on file for this record (origin not recorded). Imagery may be years old.Approximate point (not from an official parcel layer) - the image may show neighbouring land.Aerial imagery is context only: it does not show parcel boundaries, ownership, current condition or title."},
  naipFallback: {"live": 0, "broken": 0, "minimap": true, "saysUnavailable": true, "marked": true},
  naipOffNoRequests: 0,
  ledgerRecordVectors: [],
  ledgerRecordCaseCount: 16,
  ledgerRecordBand: {"auction": {"ledger": "AUCTIONS", "sub": null}, "laft": {"ledger": "AVAILABLE", "sub": null}, "certificate": {"ledger": "LIENS_CERTIFICATES", "sub": null}},
  gateVectors: [],
  gateOffByDefault: {"mode": "off", "gateNotice": false},
  gateOffCards: 2,
  gateEnforcedCustomer: {"mode": "enforce", "cards": 0, "notice": null, "chips": 0},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  gateEnforcedHome: "2 pending verification",
  gateEnforcedFreshCustomer: {"cards": ["pgate1"], "notice": null},   // header/tiers revision 2026-10-25 (docs/review/header-tiers.md)
  gateEnforcedAdmin: {"cards": 4, "chipped": ["p14", "p15", "p3"], "chip": {"cls": "metadata_gap", "text": "Withheld from customers: Missing record metadata"}, "freshChip": false},
  // Audit F32 (2026-11-02): a row whose own typed path is verified while the county-level gate is not names the two scopes apart.
  gateTruthRow: {"cls": "metadata_gap", "verdict": "Missing record metadata", "subs": ["The record was not read from its source in the last 14 days · No acquisition-evidence status exists for this source and county", "This record's own path is verified; the county-level process the gate checks is not yet.", "Gate not enforced on this deployment: shown for information."]},
  refineLedgerQuestions: {"laft": "About this list", "auction": "About this list", "certificate": "About this list"}, // 2026-10-27: one fact one place
  refineDossier: {"status": ["List", "Status", "Last read", "Your research (your label, not an official status)"], "lastRead": "Sep 20, 2026", "order": ["acquire", "dossier-status", "lien-banner", "risk", "truth", "sources"], "lede": true, "noScoreWords": true},
  refineViewports: [],
  // Available price honesty (2026-10-05).
  priceWording: {"openingBid": {"label": "Opening bid", "partial": true, "note": "Not the full price: the source publishes this as a starting amount. Ask the county for the current total.", "total": null, "expired": null, "gap": "Current purchase total not on file - the listed figure is the opening bid only"}, "fixed": {"label": "Purchase price", "partial": false, "note": "As the source publishes it - confirm the amount due before paying.", "total": null, "expired": null, "gap": null}, "expiredStatement": {"label": "Total due", "partial": true, "note": "Last clerk statement $27,689.42, valid through Aug 31, 2026 - that date has passed. Request an updated statement from the clerk.", "total": 27689.42, "expired": true, "gap": "County purchase statement has expired - request an updated total"}, "currentStatement": {"label": "Total due from purchaser", "partial": true, "note": "Clerk statement, valid if received by Dec 31, 2099.", "total": 27689.42, "expired": false, "gap": null}},
  // Learn page (2026-12-09).
  learnOpen: {"visible": true, "title": "Learn how tax sales work", "hash": "#/learn", "docTitle": "Learn", "greeting": true, "avatar": true, "courses": [["AVAILABLE", 3], ["AUCTIONS", 3], ["LIENS_CERTIFICATES", 3], ["using-taxacq", 3]], "progress": ["0 of 3 done", "0 of 3 done", "0 of 3 done", "0 of 3 done"]},
  learnFromHelp: "#/learn",
  learnLesson: {"expanded": "true", "panelVisible": true, "hash": "#/learn?lesson=available-find", "paragraphs": 2, "steps": 4, "disclaimer": "Educational only. Not legal, tax or investment advice.", "guideHref": "#/guide?ledger=AVAILABLE&step=find"},
  learnDisclaimers: 12,
  learnListen: {"buttons": 12, "label": "Stop", "pressed": "true", "spoken": true, "firstText": "Find it", "langs": ["en-US"]},
  learnListenStop: {"label": "Listen", "cancelled": true},
  learnDoneNow: {"progress": "1 of 3 done", "stored": "[\"available-find\"]"},
  learnLocked: {"heading": "Classes", "cards": 19, "first": ["start-here", "reading-a-record", "kinds-in-depth"], "allLocked": true, "buttons": true, "noLessonsInside": 0, "all": "Request access to all classes", "noPrice": true, "afterCourses": true},
  learnAfterReload: {"progress": ["1 of 3 done", "0 of 3 done", "0 of 3 done", "0 of 3 done"], "done": "1", "mark": true, "pressed": "true", "reopened": "true"},
  learnToGuide: {"guide": true, "ledger": "AVAILABLE", "focused": true, "backLink": true, "hash": "#/guide?ledger=AVAILABLE"},
  learnLinks: {"videos": ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES", "intro"], "lessons": 12, "see": "#/lands", "read": ["/guides/fl/over-the-counter", "/guides/start"], "tryHref": "#/watchlist", "tryText": "Try it Open Saved →", "tryLast": true, "tries": 3, "usingAllTry": true, "disclaimers": 12},
  learnTryOpens: {"hash": "#/watchlist", "learnHidden": true, "watchlist": true},
  learnNoSpeech: {"listen": 0, "noOverflow": true},
  qmCustomer: {"sections": ["You", "Learn"], "who": true, "plan": "Free plan", "gone": [], "admin": false, "lang": "Español"},
  qmCustomerItems: ["Profile & settings", "Saved properties", "Saved searches", "Alerts", "Learn", "How it works", "Buyer's checklist", "Help & contact", "Dark mode", "Español", "Sign out"],
  qmAdminItems: ["Profile & settings", "Saved properties", "Saved searches", "Alerts", "Learn", "How it works", "Buyer's checklist", "Help & contact", "Dark mode", "Español", "Admin", "View as a customer", "Sign out"],
  pfTabs: {"account": {"selected": "true", "panel": true, "hash": "#/profile"}, "security": {"selected": "true", "panel": true, "hash": "#/profile?tab=security"}, "plan": {"selected": "true", "panel": true, "hash": "#/profile?tab=plan"}, "alerts": {"selected": "true", "panel": true, "hash": "#/profile?tab=alerts"}},
  pfInitials: {"hero": "T", "header": "T", "uploadOffered": false, "later": true, "swatches": 6, "stats": [true, true, true], "danger": true},
  pfColour: {"stored": "clay", "header": "#8C4B30", "pressed": "true"},
  pfSignOutOthers: {"calls": ["others"], "stillIn": true},
  watchPop: {"open": true, "tabs": ["Available 2*", "Auctions 0", "Liens 0"], "items": 2},
  watchPopAuctions: {"items": 0, "empty": true},
  watchPopFull: {"closed": true, "hash": "#/watchlist"},
  pfUploadOffered: true,
  pfUpload: {"bucket": "avatars", "path": true, "type": "image/webp", "headerImg": true, "saved": true},
  pfUploadRefusesText: true,
  pfPhoneFits: true,
  uiFeaturesOffByDefault: {"cardLinks": 0, "cardLinkLabels": [], "cardLinksNewTab": true, "lastChecked": 0, "testTags": 0},  // 2026-12-29: switches off without 078
  uiFeaturesCardsOn: {"cardLinks": true, "hasZillow": true, "newTab": true, "noTestTagForCustomers": true},
  uiFeaturesDetailOn: {"quickRow": true, "links": true, "directions": true},
  helpSearch: {"all": true, "priceFewer": true, "priceCount": true, "nothing": true, "faq": 8, "mail": true, "report": true, "suggest": true},
  siteFooter: Object.fromEntries(['#/lands', '#/map', '#/learn'].map(h => [h, {"visible": true, "links": ["TAXACQ=#/dashboard", "=https://www.facebook.com/profile.php?id=61596716684328", "=https://www.youtube.com/@taxacq", "=https://x.com/Taxacq", "=https://www.instagram.com/taxacq/", "How it works=#/help?topic=how", "New this week=/listings/new-this-week", "Free county guides=/guides/", "Lessons and classes=#/learn", "State-by-state rules=#/rules", "Contact us=#/help?topic=contact", "List your company=list-your-company.html", "About=#/help?topic=about", "Terms=terms.html", "Privacy=privacy.html", "Acceptable Use=acceptable-use.html", "Source & research disclaimer=source-disclaimer.html", "Data sources=data-sources.html", "Education disclaimer=education-disclaimer.html", "Listings & partners=partner-disclosure.html", "Copyright=copyright.html", "Accessibility=accessibility.html", "Florida=index.html", "Texas=tx.html", "Louisiana=la.html", "Michigan=mi.html", "South Carolina=sc.html", "Colorado=co.html", "Wisconsin=wi.html", "Missouri=mo.html", "Oklahoma=ok.html", "Pennsylvania=pa.html", "Minnesota=mn.html", "Tennessee=tn.html", "Arizona=az.html", "Alabama=al.html"], "fine": true}])),
  legal_privacy: {"status": 200, "h1": "Privacy Policy", "updated": true},
  legal_terms: {"status": 200, "h1": "Terms of Service", "updated": true},
  learnSpanish: {"lang": "es", "title": "Aprenda cómo funcionan las ventas por impuestos", "progress": "0 de 3 completadas", "locked": "Bloqueada", "request": "Pedir acceso", "classes": "Clases", "using": "Cómo usar TAXACQ", "tryKey": "Pruébelo", "tryLabel": "Abrir el mapa", "disclaimer": "Solo educativo. No es asesoría legal, fiscal ni de inversión.", "voice": ["es-US"], "spokenSpanish": true},
  // Learn by state (2026-12-10).
  learnStateDefault: {"pick": "FL", "hash": "#/learn", "cards": [["AVAILABLE", "YES", "Offered in Florida"], ["AUCTIONS", "YES", "Offered in Florida"], ["LIENS_CERTIFICATES", "YES", "Offered in Florida"]], "sourcesHttps": true, "courses": 4},
  learnVideoSoon: {"tiles": 7, "soon": 7, "controls": 0},
  learnStateTexas: {"pick": "TX", "hash": "#/learn?state=TX", "cards": [["AVAILABLE", "YES", "Offered county by county in Texas"], ["AUCTIONS", "YES", "Offered county by county in Texas"], ["LIENS_CERTIFICATES", "UNCLEAR", "Not verified yet for Texas"]], "sourcesHttps": true, "courses": 4},
  learnStateNotSold: {"reason": "", "tile": "notOffered", "buttons": [["AVAILABLE", "Watch the Available video"], ["AUCTIONS", "Watch the Auctions video"]]},
  learnStateGotoSoon: "lpVid-AUCTIONS",
  learnStateUnclear: {"pick": "CO", "offered": "UNCLEAR", "badge": "Not verified yet for Colorado", "claimsOffered": false, "guide": "co.html#/guide?ledger=AVAILABLE"},
  learnVideoPlay: {"open": true, "title": "How a tax sale auction works", "src": "/media/learn-auctions-test.mp4", "captions": [["captions", "/media/learn-auctions-test.vtt"]], "played": ["/media/learn-auctions-test.mp4"], "focus": "learnPlayerClose", "offSite": true},
  learnVideoClose: {"open": false, "focus": "lpVid-AUCTIONS"},
  learnRequestBefore: {"start-here": ["locked", "Locked", "Request access"], "money": ["locked", "Locked", "Request access"], "myths": ["requested", "Requested", "Requested"]},
  learnRequestAfter: {"access": "requested", "tag": "Requested", "button": "Requested", "disabled": true, "msg": "Request sent. An administrator will review it.", "rpc": [["request_learn_access", "money"]], "pending": ["money", "myths"]},
  learnGranted: {"access": "unlocked", "tag": "Unlocked", "lessons": ["fixture-money-one", "fixture-money-two"], "open": true, "para": "FIXTURE locked paragraph about money.", "disclaimer": "Educational only. Not legal, tax or investment advice.", "myth": "FIXTURE myth.", "others": "locked", "contentReads": 2},
  learnGrantedSpanish: {"title": "FIXTURE Lección de dinero uno", "all": "Desbloqueada Todas las clases están abiertas para usted.", "unlocked": 19},
  learnAdminAll: true,
  // See listings before you sign up (2026-12-29, migration 075): hidden until the function exists or on any error.
  countyPreviewAbsent: {"hidden": true, "visible": false, "title": "See listings before you sign up", "states": [], "state": null, "county": null, "cards": 0, "first": null, "count": null, "button": "Sign up free to see them all", "noLinksOrImages": true, "signInShown": true, "pageFits": true},
  countyPreviewAbsentCalls: [["get_public_preview_counties", "PGRST202"]],
  countyPreviewOn: {"hidden": false, "visible": true, "title": "See listings before you sign up", "states": ["FL", "TX", "LA", "AL"], "state": "FL", "county": "Alachua", "cards": 1, "first": "Auction · Sale <date> $5,000 Opening bid House", "count": "Showing 1 of 2 listings in Alachua County", "button": "Sign up free to see them all", "noLinksOrImages": true, "signInShown": true, "pageFits": true},
  countyPreviewColumns: ["ledger,state,county,sale_date,availability,amount,amount_kind,acreage,land_use,total_count"],
  countyPreviewArgs: [{"p_state": "FL", "p_county": "Alachua"}],
  countyPreviewOtherState: {"state": "TX", "county": "Atascosa", "cards": 1, "count": "Showing 1 of 1 listing in Atascosa County"},
  countyPreviewSignup: {"button": "Create account", "firstNameShown": true, "focused": "firstName", "tab": "Create account"},
  countyPreviewError: {"hidden": true, "visible": false, "signInShown": true},
  countyPreviewListError: {"hidden": true, "visible": false, "signInShown": true},
  // Sign-up hooks (2026-12-29, migrations 076 / 077).
  recentResultAbsent: true,
  recentResultError: true,
  recentResultEmpty: true,
  recentResultOn: {"hidden": false, "line": "Putnam County, FL · Dec 16: opened at $1,423, sold for $3,300.", "note": "Real county sale. Past results, not a promise.", "beforePreview": true},
  recentResultPlain: true,
  countyAlertButton: "Email me new listings in Alachua County",
  countyAlertPending: {"st": "FL", "county": "Alachua", "button": "Create account", "note": "Create your free account and we will e-mail you new listings in Alachua County, once a day.", "fits": true},
  countyAlertApplied: {"searches": [["FL", "auction", "Alachua", true], ["FL", "laft", "Alachua", true]], "email": true, "pending": null, "picker": false},
  countyAlertToast: /^Done\. New listings in Alachua County will be e-mailed to .+, at most once a day\.$/,
  countyAlertListWhileAsking: true,
  countyAlertListButton: "Alert me about Bay County",
  countyAlertListAfter: {"text": "Alerts on for Bay County", "disabled": true, "bay": 2},
  alertFrequencyOptions: ["instant", "daily", "weekly"],
  alertFrequencySaved: "instant",
  firstAlertPrompt: {"head": "Pick your counties for free alerts"},
  learnRequestMissing: {"access": "locked", "msg": "Requests are not open yet. Please try again later.", "enabled": true},
};

const mismatches = [];
for (const [key, expected] of Object.entries(EXPECTED)) {
  const actual = results[key];
  const ok = expected instanceof RegExp
    ? typeof actual === 'string' && expected.test(actual)
    : JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) {
    mismatches.push(`  ${key}: expected ${expected instanceof RegExp ? expected : JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// DUMP_RESULTS=<path>: write every collected value, so a new check's real
// value can be read and pinned rather than guessed.
if (process.env.DUMP_RESULTS) fs.writeFileSync(process.env.DUMP_RESULTS, JSON.stringify(results, null, 1));
const missingKeys = Object.keys(EXPECTED).filter(k => !(k in results));
const unexpectedErrors = errors.filter(e => !ALLOWED_ERROR_SUBSTRINGS.some(a => e.includes(a)));

if (mismatches.length || missingKeys.length || unexpectedErrors.length) {
  console.error('FAIL: regression test found ' + (mismatches.length + missingKeys.length + unexpectedErrors.length) + ' problem(s)\n');
  if (mismatches.length) {
    console.error('Value mismatches:');
    console.error(mismatches.join('\n'));
  }
  if (missingKeys.length) {
    console.error('Missing result keys (selector likely broke): ' + missingKeys.join(', '));
  }
  if (unexpectedErrors.length) {
    console.error('Unexpected browser console/page errors:');
    console.error(unexpectedErrors.map(e => '  ' + e).join('\n'));
  }
  process.exit(1);
} else {
  console.log(`PASS: all ${Object.keys(EXPECTED).length} checks matched, ${errors.length} console error(s) all allowlisted.`);
  process.exit(0);
}
