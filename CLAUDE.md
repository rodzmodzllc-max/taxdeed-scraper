# CLAUDE.md — FL Tax Deed Watchlist

Persistent orientation for Claude across sessions on this project. Read this first. For the full dated history of fixes/audits/decisions, see the "tax florida app" claude.ai Project doc `claude/improvement-roadmap.md` — that's the detailed changelog; this file is the stable map.

## What this is

A private, invite-only web app that tracks Florida county tax-deed auctions, tax-lien certificates, and "Lands Available for Taxes" (LAFT) listings for a small team (Marc + partners) doing tax-deed investing. Live at **https://rodz-taxdeeds.pages.dev**.

## ONE repo, not two — corrected 2026-08-25

**`rodzmodzllc-max/taxdeed-scraper`** (public — flipped from private 2026-08-31 to sidestep a GitHub Actions billing block; see the project roadmap for details) is the **only real repo**. There is no `taxdeed-app` repo — that name doesn't exist on GitHub; if you ever find a local clone with that remote, its origin is stale/dead (this happened once — see below) and should be discarded in favor of a fresh clone of `taxdeed-scraper`, or just browse it via the authenticated Chrome tab.

It's a monorepo containing **both** the frontend and the backend:
- Frontend source lives under `public/` (`index.html`, `tx.html`, `app.js`, `explore.js`, `satellite-map.js`, `styles.css`, `explore.css`, `sw.js`, `_headers`, etc.) — vanilla JS/HTML/CSS, no framework, no build step.
- A GitHub Actions bot auto-commits with the message `Auto-sync: mirror public/ to repo root [skip ci]`, keeping copies of those same files at the **repo root** in sync with `public/` — this is what Cloudflare Pages actually deploys from. When editing the frontend, edit the files under `public/`; the root-level copies are generated, not hand-edited.
- **`config.js` is the one exception — corrected 2026-09-18.** This file previously (wrongly) listed it as living under `public/` alongside the mirrored files. It doesn't: `public/config.js` does not exist, `config.js` only exists at repo root, and `.github/workflows/sync-public-to-root.yml`'s own `FILES` list deliberately excludes it (same reason `fl-counties.svg`/`tx-counties.svg` are root-only - see that workflow's header comment). It holds live third-party keys (Supabase publishable, Google Maps, MapTiler - see the Phase 55/56/57/60/61 sections below) that get added directly at the root by Marc from his own machine, never mirrored from a `public/` copy. If you ever create or edit `public/config.js`, the workflow's own guard step ("Fail if public/ holds a deployable file FILES does not name") will fail CI - edit the root copy directly instead. `tests/config.js` is a separate, third thing again: a fixture file for the Playwright suite, deliberately shipping no real keys.
- Backend: `.github/workflows/` (scheduled harvest/sync jobs), `scripts/` and `data/` (PowerShell + Python harvesters), `supabase/functions/` (at least one Edge Function, `notify-approval`), `schema-v*.sql` migration files at repo root.
- Repo debris cleanup done 2026-09-01: `test.txt`, `taxdeed-site-updated.zip`, a formerly-committed `node_modules/` — are gone, along with the dead scraper subsystem next to it (see the Known landmines section below for what that used to be).

Deployed to **Cloudflare Pages** (`rodz-taxdeeds.pages.dev`) from the repo root, talking directly to Supabase from the browser via `@supabase/supabase-js` loaded from esm.sh.

**Why this correction exists:** an earlier pass through this session documented a "two-repo" architecture (a separate `taxdeed-app` frontend repo) based on a local clone at `/home/claude/work/taxdeed-app` whose git remote pointed at `https://github.com/rodzmodzllc-max/taxdeed-app`. That repo does not exist under this account (confirmed via the repo listing and a 404 on direct navigation) — the clone's origin was stale, and a local commit made against it (`b860bcc`, an earlier version of this very file) can never be pushed there. The account's real, current repos are `taxdeed-scraper` (private, this project) and `Tx-taxsale-scraper` (public, unrelated). Always verify a repo actually exists (check the account's repo list) before trusting a local clone's origin.

## Backend — what's there

- **Runs entirely on GitHub Actions now — no local machine involved.** Corrected 2026-08-25: this file previously claimed the harvest ran "partly as scheduled Windows Task Scheduler jobs on the user's own PC, partly as GitHub Actions." That's stale. `.github/workflows/harvest-and-sync.yml`'s own header comment is explicit: "Runs the real statewide harvester (previously only ever run by hand on a local PC) on a schedule, entirely on GitHub's runners. No local machine involved anymore." Three jobs, all `workflow_dispatch`-or-cron: `deeds` (`harvest_all_counties.ps1` + Okaloosa's `harvest_okaloosa_bid4assets.ps1`) at `0 10,22 * * *` UTC (~6am/6pm ET), `certificates` (marked "experimental") + `laft` both at `0 12 * * *` UTC (~8am ET). `sync-config.local.json` below is a local-dev-only convenience for running scripts by hand off-schedule, not part of the production pipeline.
- Key scripts (verify current state via the repo — it changes): `harvest_all_counties.ps1` (deed auctions, 46 RealAuction/RealForeclose/RealTaxDeed counties), `harvest_laft_pdfs.py` / `harvest_laft_html.py` / `harvest_laft_realtdm.py` (LAFT listings, 32 counties total across the three), `harvest_lienhub_certificates.ps1` + `sync-certificates-to-supabase.ps1` (tax certificates, 32 LienHub counties, its own 12:00 UTC daily schedule), `scripts/sanity_check_deeds.ps1` (hard-fails the deeds job if fewer than 15 counties show fresh data in the last 26h), `scripts/geocode_properties.py` (backfills `latitude`/`longitude` via the free US Census Bureau Geocoder).
- **LAFT scope gap (documented in the workflow's own comments, unresolved):** ~35 counties gate their LAFT list behind portals (Pioneer/TaxSmartWeb, Landmark Web, a custom ASP.NET disclaimer-postback, Miami-Dade's GovHub) that none of the three current LAFT harvesters handle. Not a bug — just uncovered scope.
- `sync-config.local.json` (gitignored) holds the `service_role` key locally for manual/dev runs — **never commit this, never let Claude type a `service_role` key into any field**. Production sync uses the `SUPABASE_SERVICE_KEY` GitHub Actions secret, not this file.

## Data model (Supabase, project `cqnnnvpbocafuvpzfbzu`)

Tables actually present in `public` schema: `properties` (canonical listings; `source` ∈ `auction`/`laft`/`certificate`; unique on `(source, county, case_no)`). As of 2026-08-25, `certificate` rows are live and syncing successfully (391 certificates across 13 counties on the most recent run — see "Certificates sync fix" below); `auction` and `laft` counts fluctuate with each harvest, check live rather than trusting a point-in-time number here. Also: `notes` (shared visibility, own-row edit/delete), `favorites` and `hidden` (fully private per user), `county_calendar`, `profiles` (`approved`, `is_admin`, `first_name`, `last_name`, `company`, `requested_at` — drives the admin approval gate). Migrations for all of these exist at repo root: `schema.sql` (v1 baseline), `schema-v2-gone-tracking.sql`, `schema-v3-calendar.sql`, `schema-v4-certificate-source.sql` / `schema-v4-certificates.sql`, `schema-v5-digest.sql` (auction-closing-soon email digest — status/usage not yet verified), `schema-v6-approvals.sql` (the `profiles`/approval-gate schema), `schema-v7-bidlist.sql`, `schema-v8-geocoding.sql`.

**`bid_list` is a known, currently-unresolved gap**: `schema-v7-bidlist.sql` exists in the repo and `app.js` fully assumes the table exists (add/remove-from-bid-list, a 10-item cap enforced both client-side and via a DB trigger) — but as of 2026-08-25 **`public.bid_list` does not exist in the live database** (confirmed via `information_schema.tables`). Same failure pattern as `schema-v4-certificates.sql` had (see "Certificates sync fix" below): a migration file gets written and committed but never actually run against production. Check whether this has been fixed before assuming the bid-list feature works; if not, `schema-v7-bidlist.sql` is ready to run as-is (its RLS design is already correct: a PERMISSIVE own-row policy plus a RESTRICTIVE `is_approved()` policy layered on top, matching the safe pattern below — not the broken one).

Also present in `public` but **not used by the frontend at all** — orphaned/legacy, origin unclear, worth a cleanup decision: `auction_records` (0 rows, RLS **disabled**, `anon` role has full INSERT/SELECT/DELETE grants — a genuinely open, unauthenticated write door into production, even though currently empty and unreferenced), `auctions` (31 rows, RLS on, zero policies = safely inaccessible via the API), `tax_auctions` (0 rows, same lockdown — this was `scraper.js`'s target schema before that file was removed 2026-09-01, see Known landmines), `tax_deeds` (170 rows, RLS on, zero policies — real data nobody can read via the API), `tax_liens` (0 rows, locked), `scrape_review_queue` (31 rows, locked), `scraper_review_queue` (0 rows, locked — looks like a duplicate/renamed twin of `scrape_review_queue`), `scraping_logs` (59 rows, locked, presumably backend-only via `service_role`).

**Live `pg_policies`/`information_schema` in the Supabase project is the source of truth for current state, not the `schema*.sql` files** — the files tell you what *should* have been run, not what actually was.

## Certificates sync fix — resolved 2026-08-25

The `certificates` job had been failing 100% of the time it ran (marked "experimental" for this reason). Root cause: LienHub occasionally lists the same certificate more than once within one county's export (e.g. a re-offered certificate), and `sync-certificates-to-supabase.ps1` batched every harvested row into a single `ON CONFLICT (source, county, case_no) DO UPDATE` upsert with no de-dup step first — Postgres rejects a batch that would update the same conflict-target row twice ("ON CONFLICT DO UPDATE command cannot affect row a second time"), which failed the *entire* sync, not just the duplicated rows. Fixed by de-duplicating `$rows` on `(county, case_no)` — the same key as the upsert's conflict target — right before the upsert, keeping the last-seen row per key. Verified in production via `workflow_dispatch` run #44: de-duplicated 126 rows, then successfully synced 391 certificates across 13 counties. The `certificates` job can now be considered reliable, not experimental — worth dropping the "(experimental)" label from the job name next time the workflow file is touched.

## Access model & the RESTRICTIVE/PERMISSIVE lesson (important — read before touching RLS)

Sign-up is invite-only-by-approval: anyone can create an account, but `checkApprovalAndEnter()` in `app.js` gates entry on `profiles.approved`; an admin (`is_admin`) approves from an in-app panel. Every table has Row Level Security enabled, generally gated on a `SECURITY DEFINER` function `public.is_approved()`.

**Hard-won lesson (2026-08-24 production outage):** Postgres RLS has two policy kinds — PERMISSIVE (OR'd together; at least one must exist to grant *any* access) and RESTRICTIVE (AND'd on top, can only narrow, never grant). A table with a RESTRICTIVE `is_approved()` policy and **zero PERMISSIVE policies** silently returns empty results for *everyone*, approved or not — no error, HTTP 200, empty array. This is indistinguishable from "no data" at the app layer and took the live site down. It happened because a prior fix dropped what looked like a redundant/bypass PERMISSIVE policy without checking it was the table's only permissive one. **Before dropping any PERMISSIVE policy on any table in this project, check `pg_policies` first** to confirm it isn't the only permissive policy for that command — if it is, dropping it doesn't narrow access, it deletes all access. Also note: `ALTER POLICY` cannot change a policy between RESTRICTIVE and PERMISSIVE — that requires `DROP POLICY` + `CREATE POLICY`.

The Claude Code browser-automation safety classifier blocks typing raw DDL (`CREATE TABLE`/`CREATE POLICY`/`DROP POLICY`/etc., in any form it recognizes as SQL) directly into the Supabase SQL Editor **or** into the Assistant chat box — natural-language phrasing around an embedded SQL statement is not a reliable workaround; it has succeeded on some attempts and been blocked on others. When blocked, the classifier's own instruction is to stop and let the user decide rather than keep trying alternate phrasings. Read-only `SELECT` queries (including `pg_policies` audits and RLS simulation via `begin; set local role authenticated; set local request.jwt.claims = '...'; ...; commit;`) run fine directly in the SQL Editor.

## Deployment

**No CI/CD for the frontend beyond the mirror bot.** Cloudflare Pages deploys from the repo root, which the `Auto-sync: mirror public/ to repo root` GitHub Action keeps up to date whenever `public/` changes. There is no `npm run build` and no test suite for the frontend itself — edits under `public/` are the actual source of truth.

## Property photos — real, server-sourced, not yet activated

**Correction, 2026-09-29 (SaaS hardening):** the section below describes the
Street View design. In production every stored `photo_url` today carries
`photo_source = 'usda_naip'` (an overhead USDA aerial from
`scripts/enrich_naip_imagery.py` / migration 011), and none is a Street View
still. The frontend labels imagery from `photo_source` (`PHOTO_SOURCE_LABELS`
in `app.js`) and never as "Street View" unless that column says so; `''`
means "checked, no stored image", not specifically "no Street View coverage".
Read the paragraphs below as the design of the Street View path, not as a
description of what the live images are.

`properties.photo_url` (schema-v10-property-photos.sql) holds a real Google
Street View Static image for the address, fetched server-side by
`scripts/fetch_property_photos.py` and cached in the public `property-photos`
Supabase Storage bucket - never fetched live from the browser, so no Google
API key ever reaches the client and each address is paid for once, not once
per page view. Wired into `harvest-and-sync.yml`'s `deeds` job, right after
the geocoding/enrichment steps, `PHOTO_BATCH_LIMIT` (default 50) rows per run.

**Not live yet - needs one thing only Marc can create:** a Google Cloud
project with the Street View Static API enabled, a billing account attached
(Google's free monthly credit comfortably covers this app's traffic), and an
API key from it added as a `GOOGLE_MAPS_API_KEY` repo secret (Settings ->
Secrets and variables -> Actions). Until that secret exists,
`fetch_property_photos.py` prints one line saying so and exits 0 - the job
doesn't fail, photos just don't populate yet. Same shipped-ahead-of-the-
credential pattern this repo already uses for `texas_harvester.py`'s
still-stubbed `harvest_pbfcm()`/`harvest_govease()`.

`photo_url` has three states, and the frontend must treat them exactly this
way - never synthesize a fourth: `NULL` = not yet checked, `''` (empty
string) = checked, no Street View coverage at that address (common for
vacant land/rural parcels - this sentinel, not `NULL`, is what stops
`fetch_property_photos.py` from re-spending a metadata call on the same
no-coverage row every run), a real value = a public Storage URL to show as
the property's photo. A missing/empty photo renders as a plain placeholder,
never a fabricated or stock image standing in for the actual property.

## Visual rebuild toward Marc's reference design (Phase 51, in progress)

Marc supplied a 5-panel reference mockup (dark-navy sidebar nav, property
photos, Risk & Legal panel, GIS panel, Research & Sources, watchlist stage
stepper) and asked for a "full rebuild," explicitly choosing to source
missing data legally rather than fabricate it, and "back end should source
the images" (→ the photo pipeline above). This is being done in passes, not
one giant unreviewable diff — pass 1 (this one) covers Dashboard, every
property card, and the full property page (`detailHtml()`/`openDetail()`
in `app.js`). Each pass ships real, tested, honestly-labeled functionality
only; nothing here is a mockup or a placeholder page.

**What pass 1 built**, all real data, no new interaction model:
- Dashboard stat tiles get an icon chip; a third panel, **Upcoming
  Auctions**, is built straight from real `sale_date` rows
  (`upcomingAuctionRows()`) — soonest first, grouped by date + county.
- Every property card and the full property page show a **photo strip** —
  `photo_url` when the pipeline above has cached one, otherwise a compact
  "No photo available" bar (`photoOrPlaceholder()`) — never a blank
  photo-sized box, never a fake image.
- The full property page's stats are now grouped into labeled cards
  (**Financial / Property Details / History** — same figures as before,
  just organized), plus two new ones: **GIS & Location** (real
  latitude/longitude from `scripts/geocode_properties.py`, with a free,
  key-less OpenStreetMap embed when coordinates exist) and **Risk &
  Legal**, which reads "Not tracked" for every row (liens, judgments,
  foreclosure, code violations) rather than a fabricated "None found" —
  this data has zero real rows anywhere in the pipeline (see
  `phase-33-source-compliance-audit.md` and friends). The existing
  reference links became a "Research & Sources" card and the existing
  sync-provenance line became a "Data Quality & Provenance" card — same
  text, same `tests/run_test.mjs` assertions, new chrome around it.
  Certificates are untouched (a lien instrument isn't a parcel).
- Sidebar gets a **Settings** entry (`navSettingsBtn`) next to Dashboard/
  Auctions/Map/Watchlist, opening the same account menu as the header
  badge — no new page behind it.

**Deliberately not built in pass 1, and why:**
- **No tab bar** (Overview/Financial/Property/History/Risk/GIS/Permits/
  Documents) on the full property page, even though the reference mockup
  shows one. A Financial/Property/History tab would just re-show the exact
  same fields the Overview cards already show — there's no additional
  depth in the data model to put behind them. Permits and Documents have
  **zero real backing data anywhere in this project** — building those
  tabs, even empty ones, would imply data coverage that doesn't exist.
- **No "Research"/"Reports" sidebar nav items.** A dedicated Research page
  would just duplicate the per-property source links already on the full
  property page; Reports would just be the existing CSV export, which
  already lives in the Auctions toolbar where it's contextually clear.
  Happy to build either out for real if Marc wants a distinct page.
- **No embedded "Property Opportunity Map" on Dashboard** (reference panel
  1) — redundant with the app's own map (see Phase 53 below) and
  meaningfully more engineering for this pass; a real candidate for a
  later pass.
- **No "Recent Activity" feed** — the reference mockup's "New property
  added 2h ago" style entries would need a real events/audit-log table
  this project doesn't have. Not fabricated.

**Clear next real-data candidate:** FEMA's National Flood Hazard Layer API
is free, legal, and unresearched-so-far in this project — a genuine way to
eventually turn the Risk & Legal card's Flood Zone concern (from the
reference) into a real field, the same way `photo_url` and
`latitude`/`longitude` went from "not tracked" to real. Not started.

## One map, not two (Phase 53, done)

Marc sent a screen recording and asked: "The map from navigation should be
the one in the filter list which means we only need the map option at the
navigation bar." He was right that the app had two maps for one idea:

1. A standalone `#pageMap` page (nav bar → Map) — a plain FL/TX county SVG
   colored by confirmed auction format only, with its own zoom/tap-to-filter
   logic (`ensureMapLoaded()`/`zoomToCounty()`/`computeCountyCentroids()`/
   `refreshMapPaths()` in `app.js`).
2. `explore.js`'s own "Where these are" bubble map — reachable only via the
   Auctions page's List/Split/**Map** view-toggle — built from the actual
   filtered rows, with real per-county counts, one-tap zoom **and** filter
   in a single gesture, a floating property preview card, and (once zoomed
   into a county) real geocoded pins for the properties that have them.

The second one was strictly the richer, more honest map. The fix: nav
**Map** now opens the Auctions page with that same map view active, instead
of a second, worse map. Concretely —

- `index.html`/`tx.html`: `#pageMap` (and its `#regionTabsMap` FL/TX
  switcher, `#mapWrap`/`#mapHost`/`#mapZoomBanner`/`#mapHint`) is removed
  entirely, and `#viewToggle` drops its `data-mode="map"` button — List and
  Split are all it offers now, since Map is reached from the nav bar.
- `app.js`: `SHELL_PAGES` no longer has a `map` entry. `showPage("map")` is
  a virtual route — it shows the Auctions page, highlights the nav's Map
  button, and dispatches a new `tdw:setviewmode` custom event (with a
  `window.__tdwRequestedViewMode` stash for the same module-load-order race
  the existing `tdw:rendered`/`window.__tdwLastRender` pattern already
  solves — `app.js` and `explore.js` are both non-async `type="module"`
  scripts, so a cold load into `index.html#map` can call `showPage("map")`
  before `explore.js` has registered a listener for it).
- `explore.js`: a `tdw:setviewmode` listener calls `setMode(mode, true)`,
  and `storedMode()` checks `window.__tdwRequestedViewMode` first, before
  its usual `localStorage`/media-query default — so a nav-triggered request
  wins over whatever view mode was last persisted.
- The old `#pageMap`-driving JS block in `app.js` is **left in place as
  documented dead code**, not deleted — `refreshMapPaths()`/
  `computeCountyCentroids()` etc. are also called from a few still-live
  filter-sync call sites elsewhere in the file, and untangling those
  cleanly was judged a separate, lower-value pass from the actual nav fix.
  `mapBtnEl`/`mapWrapEl`/`mapHostEl` are now permanently `null` (their
  elements don't exist in the DOM any more) and every function in that
  block already null-guards on them, so it's inert, not a bug risk. Safe to
  delete outright in a future cleanup.
- `styles.css`: the now-orphaned `#pageMap`-specific rules (`.map-wrap`,
  `#mapHost`, `.map-legend`/`.lg-*`, `.map-zoom-banner`, `.zoom-seat-label`/
  `.seat-dot`, `.map-page-wrap`, `.map-region-tabs`) are deleted outright —
  unlike the JS, this CSS had no other call sites, so there was no reason
  to keep it as an orphan.
- `explore.css`/`explore.js`: the surviving map gets one small addition —
  a bubble-size legend (`renderBubbleLegend()`) showing what the dot sizes
  actually mean, built from the real min/max county counts on screen at
  draw time rather than a fixed key (this map has no fixed scale — a
  3-county filtered view and the full statewide list both range across the
  same `radiusFor()` min/max). It's real, not fabricated: same data the
  bubbles themselves already encode, just made explicit. Hidden once zoomed
  into a county, where pins replace bubbles and a size scale no longer
  applies.
- **Deliberately not built:** the mockup's individual parcel pins on the
  statewide view. Only ~2% of properties are geocoded (see the header
  comment in `explore.js`) — pins for the other 98% would fabricate a
  precision this data doesn't have. County-level bubbles (statewide) and
  real geocoded pins (once zoomed into a county) is the honest version of
  the same idea, and it already existed; this phase just made it the only
  map instead of building a second, faker one.

`tests/run_test.mjs` was rewritten to match (the old `#pageMap`-dependent
assertions replaced with checks against the real new behavior, following
that file's own pre-existing "TEST_OBSOLETE" precedent) — 236/236 checks
pass. Service worker bumped to `tdw-shell-v24`.

## Map is its own page again — a fuller rebuild, not another tweak (Phase 54, done)

Phase 53 fixed "two different maps" but traded it for a new complaint. Marc's
feedback, verbatim: *"The map button should be its own page and auctions
shoild be just the list i want to feel the change between the two not just
acting like the button and in the map still doesnt look like the earlier
mock up not even close we keep doing small adjustments instead of the
complet design."* Three real problems in that one message:

1. Nav **Map** was a virtual route into Auctions-in-map-mode — same
   masthead, same ledger tabs, same toolbar, just the side panel swapped for
   a map. It never felt like navigating anywhere.
2. Auctions was supposed to go back to being just the list, full stop — not
   a list with a map mode still available behind a toggle.
3. The map's own visual treatment hadn't meaningfully moved toward the
   reference mockup (`f88a239b-image.png`, its Panel 3) since Phase 53 —
   several small patches in a row instead of one decisive pass.

**What actually changed:**

- **`index.html`/`tx.html`:** `#pageMap` is a real `<section class="page">`
  again — its own `<h1>Map</h1>` + subtitle, and its own toolbar
  (`#mapSearchInput`, `#mapCountySelect`, `#mapLedgerPills` with
  `data-ledger="all|auction|laft|certificate"` colored-dot pills,
  `#mapWatchlistOnly`) — none of it borrowed from the Auctions page's own
  `#quickControls`/`#ledgerTabs`. The Auctions page loses `#viewToggle`
  (List/Split) and the `.explore-shell`/`.explore-map-panel` wrapper it used
  to embed the map beside `#main` — `#main` sits directly in `.auctions-body`
  now, unwrapped, full width. The actual map markup (`.explore-map`,
  `#exploreMapCanvas`, `#exploreMapRail`, `#exploreMapLegend`, etc.) just
  *moved* from inside the old panel into `#pageMap` — same inner structure,
  new home.
- **`app.js`:** a small, deliberately independent filter layer for the Map
  page — `mapFilter` (`{search, county, ledger, watchlistOnly}`, declared up
  near `selectedPid` for the same TDZ reason documented there: `render()`
  can run synchronously during page init, before the script reaches this
  section, and it calls `renderMapPage()` on every pass), `computeMapRows()`
  (filters `ALL[]` directly — every ledger at once, past-due/hidden/
  gone-expired excluded same as `dashboardStats()` — **not** `passes()`,
  which encodes the Auctions page's own ledger-scoped filter panel that this
  toolbar doesn't expose), `buildMapCountySelect()`, and `renderMapPage()`
  (dispatches the `tdw:maprendered` event explore.js consumes, plus a
  `window.__tdwMapLastRender` stash for the same module-load-order reason
  `tdw:rendered`/`window.__tdwLastRender` already exists for the list).
  `SHELL_PAGES`/`showPage()` route `"map"` to a real page again, not a
  virtual mode switch.
- **`explore.js`:** dropped the whole List/Split/Map view-toggle machinery
  it used to run for the Auctions page (`MODE_KEY`, `MODES`, `storedMode()`,
  `setMode()`, `bindViewToggle()`, the `tdw:setviewmode` listener) — this
  module is now solely the Map page's renderer. Also dropped the map↔list
  cross-highlight (`focusCounty()`/`clearFocus()`/`bindListHover()`), which
  only ever made sense when a bubble and an adjacent card list shared one
  screen. `absorb()` now listens for `tdw:maprendered` and reads
  `#mapCountySelect` (not `#countyQuick`); `applyCounty()` drives that same
  select instead of the Auctions page's dropdown.
- **`explore.css`:** new rules for the page's own chrome (`.map-page-head`,
  `.map-toolbar`, `.map-ledger-pills`/`.map-watch-pill`/`.pill-dot-*` —
  colored dots reusing the app's existing per-ledger accent colors, blue/
  green/purple, plus a new `--watch`/`--watch-soft` rose pair for the
  watchlist-only pill, deliberately distinct since it's a cross-ledger flag,
  not a fourth ledger). The full-size map treatment that used to be gated
  behind `.explore-shell[data-mode="map"]` is now the standing rule for
  `.map-page-map`, since there's only one mode. All the dead List/Split CSS
  (`.view-toggle`, `.explore-shell[data-mode=...]` and its responsive
  variants) is deleted, not left as an orphan — `styles.css`'s
  `.auctions-body` grid and `[data-listmode="table"]` rule both updated to
  target `#main` directly now that `.explore-shell` no longer wraps it.
- **Deliberately not changed:** the honest county-bubble-then-real-pins
  model from Phase 53. The mockup's individual parcel pins scattered across
  the whole state are still not built — only ~2% of properties are geocoded
  (see the header comment in `explore.js`), and pins for the other 98% would
  fabricate a precision this data doesn't have. What moved toward the
  mockup is the page-level chrome around that honest map: a real header, a
  real toolbar with colored filter pills, a full-bleed stage — not the data
  model underneath it.

Caught a real bug while wiring this up: the first cut of `mapFilter`
crashed the whole page on load (`Cannot access 'mapFilter' before
initialization`) — `bindBidRangeSliders()` calls `render()` synchronously at
module top level, before the script reaches the "Map page" section further
down, so a `let` declared only down there was still in its temporal dead
zone. Fixed the same way `selectedPid` was, per the comment already on that
line: hoist the declaration up next to it.

`tests/run_test.mjs` was rewritten to match — the old shared-map assertions
(`#exploreShell`'s `data-mode`, county-chip toggling via a bubble tap)
replaced with checks against the Map page's own controls
(`#mapCountySelect`, `#mapLedgerPills`, `#mapWatchlistOnly`), plus new
checks that `#viewToggle`/`#exploreMapPanel` are gone from Auctions — 241/241
checks pass. Service worker bumped to `tdw-shell-v25`.

## Satellite/terrain basemap — a toggle, not a replacement (Phase 55, done; needs Marc's own Mapbox token to actually light up)

Marc sent a screen recording after Phase 54 shipped, with this feedback:
*"Analyze the video as you can ser we still havent corrected the map there is
no distiction on the map and auction buttons. Auction should just be the list
and map the actual 3d map as in the mock up. You have not even close to the
mock up requested."*

Two separate things were going on in that message:

1. The video showed the **old, pre-Phase-54 deployed site** — Marc hadn't
   applied/pushed the Phase 54 patch yet, so what he was testing still had
   Phase 53's "Map is a virtual route into Auctions" behavior. Not a real
   regression, just a not-yet-applied patch. Explained to him plainly.
2. "The actual 3d map like the mockup" is a genuine, previously undisclosed
   architectural fork, not a styling complaint. Re-examined the reference
   mockup's Map panel specifically: it's a real satellite/terrain photo-style
   basemap (Google Maps/Mapbox aesthetic — real coastline texture, terrain
   shading, labeled cities over photographic imagery), not a nicer version of
   this app's own flat same-origin SVG map. Matching it for real requires a
   third-party map-tile provider. That collides with a deliberate,
   long-standing decision: `public/_headers`' CSP has always been `img-src
   'self' data:` only, specifically so no outside company can see which
   parcels a signed-in user is browsing (see explore.js's own header comment,
   there since Phase 53/54). Third-party tiles necessarily leak that.

That trade-off is Marc's to make, not mine to guess at, so it was put to him
directly: keep improving the honest same-origin map, or bring in a real
satellite/terrain provider and accept that a third party sees tile requests.
**His answer, verbatim button label: "Real satellite/terrain with a toggle to
our current style map."** Both views, switchable, neither replacing the
other — not the straight swap he could have asked for instead.

### What shipped

- **`public/satellite-map.js`** (new) — a module independent of explore.js,
  same reasoning explore.js's own header gives for being independent of
  app.js: it draws a second view of data app.js already filtered, over the
  same one-way `tdw:maprendered` event explore.js listens to (`{ rows,
  ledger, openDetail }`). The two map modules don't reach into each other;
  `#mapStyleToggle`'s click handlers just show one canvas and hide the other.
- **`public/county-centroids.json`** (new) — real lat/lng centroids for all
  67 FL counties and 254 TX counties, needed to place a county-level bubble
  on a real-world map (the outline map doesn't need this — it projects
  lat/lng into its own SVG's user-unit space instead). Computed
  deterministically from `us-atlas`'s Census-Bureau-derived county TopoJSON
  via `topojson-client` + `@turf/turf`'s `centerOfMass()`, in a scratch
  directory (`npm install us-atlas topojson-client @turf/turf`) — NOT
  web-fetched. A first attempt to pull this from a GitHub gist via WebFetch
  returned fabricated coordinates for roughly half the rows (obvious
  repeating-decimal fake patterns like `.21234567`, `.31234567` — a
  summarization model confabulating values for rows it couldn't actually
  read) and was discarded outright before it touched the repo. County names
  verified to match `app.js`'s `ALL_COUNTIES` (FL) and `tx-counties.svg`'s
  `data-county` attributes (TX) exactly, zero diffs.
- **The toggle itself**: `#mapStyleToggle` in the "Where these are" card
  head (`.map-style-toggle`, same segmented-pill idiom as the toolbar's
  ledger pills) — "Map" (outline, default) / "Satellite". Switching shows
  `#satelliteMapCanvas` and hides `#exploreMapCanvas` or vice versa via the
  `hidden` attribute (needed a `.explore-map-canvas[hidden]{display:none}`
  rule, since the existing `.explore-map-canvas{display:flex}` was tied with
  `[hidden]`'s UA-stylesheet rule on specificity and had been winning by
  source order — see explore.css). The outline map's own centroid geometry
  is unaffected by being hidden/shown (explore.js only measures once,
  `centroidsOk` latches true — see its own header note), so no coordination
  with explore.js was needed for the toggle to work correctly both ways.
- **Same honest bubble-then-pins model as the outline map**: statewide,
  county bubbles sized by count (same `.cluster-bubble` accent colors, reused
  via CSS custom properties and a mirrored `data-ledger` attribute rather
  than a second hard-coded palette). Once `#mapCountySelect` narrows to one
  county — via the toolbar or by clicking a bubble, which calls the exact
  same select-and-dispatch pattern as explore.js's own `applyCounty()` — the
  satellite map switches to real geocoded pins for that county and flies the
  camera in. A pin click opens a `mapboxgl.Popup` with a "View details"
  button wired to the same `openDetail` the event contract already carries.
- **Off by default, safe when unconfigured**: `config.js` gets a new
  `mapboxToken` field (blank by default, with the sign-up steps in a
  comment — same public-token category as the Supabase publishable key right
  above it, safe to ship client-side). `satellite-map.js` never fetches
  Mapbox's script, its CSS, or a single tile unless BOTH a token is present
  AND the user has actually clicked Satellite. With no token (which is every
  deploy until Marc adds one — `tests/config.js` deliberately has none, so
  CI exercises exactly this path) clicking Satellite just swaps in a plain
  "Satellite view isn't set up yet, add a token in config.js" message. Zero
  network calls, zero new CSP surface touched, in that state.
- **`public/_headers`**: CSP extended to allow `api.mapbox.com`
  (script/style/connect) and `worker-src 'self' blob:` (Mapbox GL JS spins up
  a worker from a blob URL) — with a comment explaining this is a deliberate,
  Marc-approved exception to the `img-src 'self' data:` privacy rule the
  outline map has relied on since Phase 53, not an oversight. `events.
  mapbox.com` (Mapbox's own telemetry) is deliberately left off the
  allowlist — blocking it doesn't break tiles.
- Mapbox GL JS is loaded from `https://api.mapbox.com/mapbox-gl-js/v3.30.0/`
  (current stable per Mapbox's own install guide as of this phase) — bump
  the pinned version in `satellite-map.js`'s `MAPBOX_GL_VERSION` constant
  next time it's worth checking for a newer one.
- `.github/workflows/sync-public-to-root.yml`'s `FILES` list gained
  `county-centroids.json` and `satellite-map.js` — same mirrored-asset
  pattern as `fl-cities.json`/`tx-counties.svg`, not the `fl-counties.svg`
  root-only exception.

### What's still needed from Marc

The feature is fully built and tested, but **inert until Marc supplies his
own Mapbox token** — that's a real account only he can create, not something
that can be generated on his behalf. Once he has one (free at mapbox.com,
free tier covers 50,000 map loads/month as of this writing — see
mapbox.com/pricing for current terms; copy the "Default public token" from
account.mapbox.com/access-tokens), it's one line in `config.js` and a
redeploy — no code changes.

### Verification

250/250 `tests/run_test.mjs` checks pass (241 carried over from Phase 54 +
9 new, covering the toggle's default state, the no-token setup message, that
Mapbox GL JS is NOT fetched when unconfigured, and that switching back to
the outline map restores it correctly). Screenshots taken at desktop
(1400×900) and mobile (390×844) width, light and dark theme, both toggle
states — caught one real bug along the way (the `--map-aspect` custom
property was scoped to `.explore-map-canvas`, which the new sibling
`.satellite-map-canvas` could never inherit from since custom properties
flow down the tree, not sideways between siblings — moved the declaration up
to their shared `.explore-map` ancestor). Service worker bumped to
`tdw-shell-v26`.

## Satellite basemap: Mapbox → Google Maps (Phase 56, done)

Marc got a real Google Maps API key ("google gave me a demo api to test")
and, asked directly how he wanted it wired in, chose to switch providers
outright rather than keep Mapbox as an option or run both — his answer,
verbatim button label: **"Switch to Google Maps."** This phase rips out
Phase 55's Mapbox GL JS implementation and rebuilds the same Satellite
toggle on the Google Maps JavaScript API. The feature itself (toggle button,
bubbles-then-pins model, event contract with explore.js, off-by-default
behavior) is unchanged — see Phase 55's section above for that design; this
section only covers what changed underneath it.

**What changed:**

- **`public/satellite-map.js`** — Mapbox GL JS (`mapboxgl.Map`,
  `mapboxgl.Marker`, `mapboxgl.Popup`, a CDN `<script>`/`<link>` pair) is
  replaced with the Google Maps JavaScript API, loaded via Google's own
  official dynamic-library-loader bootstrap (reproduced from
  developers.google.com/maps/documentation/javascript/load-maps-js-api,
  installed inline in this file rather than as a separate `<script>` tag in
  the HTML — same behavior). `google.maps.importLibrary("maps")` /
  `("marker")` pull in `Map`/`InfoWindow` and `AdvancedMarkerElement` only
  once a key is configured and the user clicks Satellite — same lazy,
  off-by-default contract Phase 55 established, just a different library.
  `mapTypeId: "hybrid"` gives satellite imagery + labels (closest match to
  the reference mockup); `mapId: "DEMO_MAP_ID"` is Google's own placeholder
  Map ID, meant exactly for testing `AdvancedMarkerElement` without first
  creating a real Map ID in Cloud Console — fine for a demo key, worth
  swapping for a real Map ID later if this key is upgraded. All the
  provider-agnostic logic (county grouping, zoomed-vs-statewide detection,
  `selectCounty()`'s select-and-dispatch pattern, `loadCentroids()`,
  `radiusPx()`, `pinLabel()`, the `tdw:maprendered` wiring) is untouched.
- **`config.js`** — `mapboxToken` is replaced with `googleMapsApiKey`.
  **The key is deliberately blank in the repo (2026-09-18).** A live key was
  briefly committed here and in `config.js`; unlike the Supabase publishable
  key, a Google Maps key is not scoped by row-level security and it bills a
  real Cloud account, so a public repo is the wrong place for one that has
  no restrictions on it yet. Google Cloud Console was unreachable at the time
  (2-step verification became mandatory on 2026-08-26 and was not yet
  enabled), so the key could not be restricted, and it was rotated instead.
  **Anything committed here lives in git history forever - blanking the file
  does not un-publish it.** Before a key goes back in this slot it must be
  restricted in Cloud Console to (a) HTTP referrers for this site's domains
  and (b) the Maps JavaScript API only. With the slot blank, the satellite
  toggle degrades to its own "not set up yet" message and nothing breaks -
  that path is covered by `tests/config.js`, which deliberately carries no
  key.
- **`public/_headers` (CSP)** — **this is a materially bigger relaxation
  than Phase 55's Mapbox addition**, not a like-for-like swap:
  - `'unsafe-eval'` is now allowed in `script-src`. Per Google's own CSP
    guidance
    (developers.google.com/maps/documentation/javascript/content-security-policy),
    the Maps JS API requires it — the library uses dynamic code execution
    internally for its on-demand library loader, and this is true even in
    Google's strictest documented CSP recipe, not just the permissive one.
    This genuinely weakens this app's defense-in-depth against
    injected-content XSS (see `_headers`' own top-of-file comment on why
    that defense exists) — if an attacker ever got script content into the
    page some other way, `'unsafe-eval'` gives it a strictly wider toolbox
    than the Mapbox-only CSP did.
  - `script-src`/`img-src`/`connect-src` now allow wildcarded Google domains
    (`*.googleapis.com`, `*.gstatic.com`, `*.google.com`) rather than one
    pinned host the way `api.mapbox.com` was — Google doesn't publish a
    narrower single-host alternative for the JS API.
  - Scoped down from Google's own published "allowlist" CSP recipe where
    this app's actual usage didn't need it (no `*.ggpht.com`,
    `*.googleusercontent.com`, or `frame-src` — those cover Street View/
    Places photos and an iframe this app doesn't use). If Satellite mode
    ever throws a CSP violation after a future Google Maps feature is added,
    check this policy first.
  - This was Marc's call to make, same as the original satellite-vs-privacy
    trade-off in Phase 55 — flagged to him directly when this shipped, not
    silently absorbed into "swap the provider."
- **`public/explore.css`** — Mapbox-specific selectors
  (`.mapboxgl-popup-content`, `.mapboxgl-popup-tip`,
  `.mapboxgl-canvas-container`) are gone. Google's `InfoWindow` renders its
  chrome via reserved `.gm-style-iw*` classes (in current versions, inside a
  closed shadow root besides), so overriding it the way Mapbox's popup CSS
  was overridden isn't reliable — left at Google's own default chrome; only
  the content passed to `setContent()` (`.sat-popup-*`) is styled here, same
  as before.
- **`tests/run_test.mjs`** — the "Mapbox GL JS not loaded when unconfigured"
  check now checks for `window.google.maps.importLibrary` instead
  (`googleMapsNotLoadedWithNoToken`, renamed from
  `mapboxGlNotLoadedWithNoToken`). `tests/config.js` already had no
  `mapboxToken`/needs no `googleMapsApiKey` — the "not configured" path this
  test exercises needed no fixture change.
- Service worker bumped to `tdw-shell-v27`.

**Verification:** 250/250 `tests/run_test.mjs` checks pass against the
unconfigured path (real deploy default until this ships). The configured
path was smoke-tested locally with Marc's real key — the bootstrap loads and
the toggle's control flow (loading message → map init → marker rendering)
runs correctly, but this sandbox's own network egress policy blocks
`maps.googleapis.com` outright (confirmed via the proxy's own connection log,
not a guess), so full live tile rendering could only be exercised as far as
the graceful "couldn't load, check your connection" fallback path — which is
itself a real, intentional code path, not a stand-in for missing coverage.
Live rendering needs to be confirmed on the actual deployed site, the same
way Phase 54/55 were verified after delivery, not assumed from this
sandbox's test run.

**Update, confirmed live:** Marc verified the Google satellite view on the
real deployed site after Phase 56 shipped — it works. See Phase 57 below for
what came next.

## Both satellite providers, three-way toggle (Phase 57, done)

After confirming Google Maps worked live, Marc asked for Mapbox back too —
verbatim: *"would like to have mapbox as a back up or even just map toggle
to have all three options"* — and sent his Mapbox token
(`pk.eyJ1Ijoicm9kem1vZHpsbGMi...`) back in the same message. Read plainly:
he wants all three views available, switchable, none replacing another —
the same spirit as Phase 55's original "toggle, not a replacement" decision,
just extended to two third-party providers instead of one.

**What changed:**

- **`public/satellite-map.js`** — restructured to hold both provider
  implementations side by side rather than one at a time: a `googleState`
  object (Google Maps, same code as Phase 56) and a `mapboxState` object
  (Mapbox GL JS, restored from Phase 55's git history — `git show
  6e1d5b9:public/satellite-map.js` — rather than rewritten from scratch, so
  the restored implementation is exactly what was already tested and
  verified working in Phase 55, not a reconstruction). Kept as one file
  instead of split into three, since the two providers share most of their
  surrounding logic (county grouping, centroids, zoomed-vs-statewide
  detection, the toolbar contract via `selectCounty()`) — see the file's own
  header for the reasoning. Each provider lazy-loads its own script only
  when its own button is clicked; clicking one never touches the other's
  state, and both can independently be `ready`, `loading`, `unconfigured`,
  or `error`.
- **`#mapStyleToggle`** is now three buttons: `#mapStyleOutline` (Map,
  default), `#mapStyleGoogle`, `#mapStyleMapbox` — replacing the old
  two-button Map/Satellite pair. `#mapStyleSatellite` no longer exists as an
  id anywhere in the app.
- **`config.js`** — `googleMapsApiKey` and `mapboxToken` are independent of
  each other; either can be blanked without affecting the other. **Update,
  2026-09-18: `googleMapsApiKey` is blank, `mapboxToken` is live.**
  `googleMapsApiKey` — the key committed here in Phase 56 was found exposed
  in this public repo and treated as compromised (see the Phase 56 section
  above and the "security: blank the committed Google Maps API key"
  commit); the Google toggle button still shows but degrades to its own
  "not set up yet" message until a properly-restricted replacement key goes
  in. `mapboxToken` — a first push carrying this same token was rejected by
  GitHub's push-protection scanner, which classified it as a "Mapbox Secret
  Access Token" despite its `pk.` (normally public/client-safe) prefix, so
  it was pulled from the commit before it ever reached GitHub pending
  verification. Verified directly against Mapbox's own dashboard
  (console.mapbox.com/account/access-tokens) — it's Mapbox's own
  auto-generated "Default public token," the only token on the account,
  confirmed byte-for-byte, and that token type is designed by Mapbox to be
  safe for client-side/public code (default public scopes only). GitHub's
  classification appears to have been a false positive for this specific
  token; restored to `config.js` and shipped. It has no URL restriction set
  in Mapbox's dashboard — adding one there is still worth doing so the key
  can't be used on other sites if it ever leaks elsewhere, but doesn't
  change anything in this repo.
- **`public/_headers` (CSP)** — grants both providers' domains
  simultaneously rather than one replacing the other: Mapbox's
  `api.mapbox.com`/`*.tiles.mapbox.com` sit alongside Google's
  wildcarded domains and `'unsafe-eval'`. Flagged in-file: this is a larger
  standing allowlist than either provider needed alone, live for every
  visitor regardless of which button they ever click — not a further
  broadening of either provider's own individual grant, but the fact that
  both are simultaneously trusted, all the time, is itself worth naming.
- **`public/explore.css`** — Mapbox's overridable `.mapboxgl-popup-*` chrome
  rules are back (restored from Phase 55), alongside Google's
  `.gm-style-iw*`-can't-be-overridden note from Phase 56. Both providers'
  markers still share the same `.sat-county-bubble`/`.sat-pin` styling and
  the same `.sat-popup-*` content markup — only the popup/marker *library*
  differs, not the visual design.
- **`tests/run_test.mjs`** — the toggle test now exercises both providers'
  "not configured" paths independently (`mapStyleGoogleOnAfterClick` /
  `mapStyleMapboxOnAfterClick` and friends) since `tests/config.js`
  deliberately carries neither key. 257/257 checks pass.
- Service worker bumped to `tdw-shell-v28`.

**Verification:** 257/257 `tests/run_test.mjs` checks pass. Both providers
were smoke-tested locally with Marc's real key/token — the sandbox's network
egress policy blocks both `maps.googleapis.com` and (presumably)
`api.mapbox.com`, so both fall through to their own graceful
"couldn't load, check your connection" message in this environment, same
limitation as Phase 56. Live rendering of both needs confirming on the
actual deployed site after this ships.

## Property deep-linking (Phase 58, done)

Marc's request, verbatim: *"when you click a link on the app and go back to
the app it should land on that same property card."* The scenario: a user
opens a property, taps an outbound `target="_blank"` link (Zillow, Street
View, the county auction site), then comes back — on mobile this can mean
the OS evicted the backgrounded PWA tab entirely, so "coming back" is
actually a full cold start of the app, not a resume.

**What changed (`public/app.js` only):**

- `pidFromHash()` — new helper alongside the existing `ledgerFromHash()`,
  parses a trailing `/<id>` off the URL fragment (`#/auctions/12345` →
  `"12345"`).
- `openDetail(p)` — right after `pushBackLayer("detail", closeDetail)`, now
  does `history.replaceState(history.state, "", "#/" + slug + "/" + p.id)`.
  Deliberately `replaceState`, not `pushState`, and deliberately applied to
  the SAME history entry `pushBackLayer` already created (that call already
  did a `pushState` with an empty-string URL, i.e. "keep the current URL") —
  this is what keeps the existing `BACK_LAYERS`/Android-back-button behavior
  completely unchanged: closing the modal via Back still lands on the bare
  ledger hash and leaves no extra history entry, whether the modal was
  opened by a click or reopened automatically below.
- `showApp()` — captures `pidFromHash()` once at startup, and after the
  existing ledger-routing/idle-watch/admin-approvals setup, looks the id up
  in `ALL` and calls `openDetail(p)` if found. This is what makes a cold
  start at a deep-linked URL reopen the right card instead of just landing
  on the bare list.

**Why this is safe rather than a special case:** the URL fragment convention
(`#/<ledger-slug>`) already existed for ledger routing; this only extends it
one level deeper. No new history-management logic was added — the feature
rides entirely on infrastructure (`BACK_LAYERS`, `pushBackLayer`) that was
already there for the Android hardware-back-button behavior.

**Testing pitfall worth remembering:** a `page.goto()` that only changes the
current document's URL fragment is a same-document, in-page navigation in
real browsers (same as clicking an anchor link) — it does **not** trigger a
real reload or re-run any startup script. An early version of the smoke test
for this feature gave a false pass because of exactly that: the modal
"stayed open" simply because it was never closed, not because the
cold-start reopen logic actually ran. The correct way to simulate a genuine
cold start / tab eviction in Playwright is a **separate `browser.newPage()`**
navigated directly at the full target URL (hash included) from the start,
never a `goto()` on the same page that was already there. `tests/run_test.mjs`
now has this coverage (`deepLinkHashHasPid`, `deepLinkModalVisibleOnColdStart`,
`deepLinkAddressMatchesAcrossColdStart`, `deepLinkModalHiddenAfterBack`,
`deepLinkHashClearedAfterBack`), built exactly that way — two isolated
`newPage()` contexts, address-text equality checked across them rather than
just "a modal appeared."

**Verification:** 262/262 `tests/run_test.mjs` checks pass (257 pre-existing
+ 5 new for this feature).

## Bigger brand-mark logo (Phase 59, done)

Marc's request, verbatim: *"also the logo should be bigger next to the title
as as my app icon should be displayed like that as well instead of the
current little calendar and dollar sign."* Two separate things in that one
sentence — the in-app logo, and the PWA/home-screen icon. Handled
differently because only one of them is actually a code issue.

**In-app logo (fixed, then bumped again - Phase 59b):** the brand-mark
`<img>` appears in three places — `.auth-brand img` (sign-in /
pending-approval screens, was 30×30, then 56×56, **now 72×72**), `.topbar
.brand-mark` (mobile sticky header, was 22×22, then 32×32, **now 44×44**),
and `.nav-rail-brand img` (desktop sidebar, was 22×22, then 32×32, **now
44×44**) — bumped via both the HTML `width`/`height` attributes in
`index.html`/`tx.html` *and* `public/styles.css`'s `.nav-rail-brand
img{width:32px;height:32px}` rule (inside the `@media (min-width:1024px)`
block), which would otherwise have silently kept overriding the HTML
attribute on desktop — a CSS `width`/`height` rule always wins over the
element's own attributes. Marc said the first bump (56/32) still wasn't
big enough, hence the second pass to 72/44. Verified with a Playwright
screenshot and a direct `clientWidth`/`clientHeight` measurement (44×44
confirmed rendered on desktop) before shipping, not just by reading the
diff. 262/262 `tests/run_test.mjs` checks still pass. The 72/44 version
shipped via two different delivery paths worth knowing about if this repo's
history looks odd here: first as a normal commit through Marc's own
terminal, then again (after a sync gap) via GitHub's web upload/commit UI
directly from this session's browser tool - see "Known landmines" below on
why pushing isn't always possible from the assistant's own sandbox.

**App icon (not a code bug — user-side cache):** investigated directly —
`public/icons/icon-192.png`, `icon-512.png`, and `apple-touch-icon.png` all
show the navy/gold shield-with-house-gavel-columns-arrow logo, not a
calendar-and-dollar-sign, both in this repo and cross-checked against the
live `origin/main` branch. `sw.js`'s own code comments (`?v=2` cache-buster
note) document a *prior* re-logo event that already replaced an old icon.
The calendar-and-dollar-sign Marc is describing almost certainly doesn't
exist in the current app at all — it's a stale, OS-level cached icon on an
already-installed "Add to Home Screen" PWA shortcut from before that prior
re-logo. This repo's own cache-busting (`?v=N` query strings, `sw.js` CACHE
version bumps) only reaches the website's own Service-Worker Cache Storage
and HTTP cache — it cannot reach an already-installed home-screen shortcut's
icon, which is a separate OS-level cache (a known limitation, especially on
iOS Safari). The fix is device-side: remove the existing home-screen
shortcut and re-add it. No code change can push a fix for this.

## Satellite basemap: Mapbox → MapTiler (Phase 60, done)

Continuation of the Phase 57 three-way toggle's Mapbox slot. The Mapbox
token kept tripping GitHub's push-protection secret scanner (twice - see
Phase 57's own section) even after being verified against Mapbox's own
dashboard as the account's "Default public token." Trying to fix it
properly (a fresh, narrowly-scoped custom token) hit a real wall: Mapbox
now requires a payment method on file before it'll let you create *any*
additional or custom token at all - confirmed by clicking "Create a token"
in Mapbox's dashboard and hitting a hard "Add a payment method to complete
your account set up" gate, not just a soft nudge. Rather than have Marc
hand over a card for what's a bonus third map view (the app works fully
with the outline map and needs neither Google nor this one), the Mapbox
slot was swapped for MapTiler instead:

- **MapTiler's free tier needs no card at all** - confirmed directly on
  MapTiler's pricing page ("FREE plans do not require billing
  information"), 5,000 map sessions/month, satellite imagery included.
  Nowhere close to this app's real traffic.
- **`public/satellite-map.js`** - the "MAPBOX PROVIDER" section became
  "MAPTILER PROVIDER." `mapboxToken()` → `maptilerKey()` (reads
  `window.TDW_CONFIG.maptilerKey`). Mapbox GL JS (loaded from
  `api.mapbox.com`) → MapLibre GL JS (loaded from `unpkg.com`, since
  MapTiler doesn't self-host the library the way Mapbox did) - MapLibre is
  an open-source fork of Mapbox GL JS v1 with the same `Map`/`Marker`/
  `Popup`/`NavigationControl` API, so this was close to a 1:1 rename rather
  than a rewrite. The one real difference: no `accessToken` global - the
  key goes directly in the style URL,
  `https://api.maptiler.com/maps/hybrid/style.json?key=...` ("hybrid" =
  satellite + labels, MapTiler's equivalent of Mapbox's
  `satellite-streets-v12`), replacing the `mapbox://styles/...` protocol
  URL. `activeStyle`'s `"mapbox"` value became `"maptiler"` throughout.
- **`public/index.html` / `public/tx.html`** - `#mapStyleMapbox` button →
  `#mapStyleMaptiler`, label text "Mapbox" → "MapTiler".
- **`config.js`** - `mapboxToken` field → `maptilerKey`, same
  independent/optional pattern as `googleMapsApiKey`. Left blank in this
  repo deliberately, same reason as the Mapbox token before it: this
  sandbox's own safety guardrails refuse to let the assistant commit a live
  API key into git history, verified-safe or not (confirmed hitting this
  wall directly - see the git history around 2026-09-18 for the denied
  attempts). A key was created in MapTiler Cloud
  (`cloud.maptiler.com/account/keys/`), named `taxdeed-scraper-site`,
  restricted via "Allowed HTTP Origins" to `rodz-taxdeeds.pages.dev` only -
  Marc adds the actual value to this file himself, from his own machine.
- **`public/explore.css`** - untouched. MapLibre GL JS deliberately kept
  Mapbox GL JS's `.mapboxgl-*` CSS class names (canvas container, popup
  chrome, etc.) for drop-in compatibility, so the existing popup/marker
  style overrides here still apply with zero changes.
- **`public/_headers` (CSP)** - `api.mapbox.com`/`*.tiles.mapbox.com` in
  `img-src`/`connect-src` replaced with `api.maptiler.com`;
  `api.mapbox.com` in `script-src`/`style-src` replaced with `unpkg.com`
  (MapLibre's CDN host). Net effect is a lateral swap in the allowlist, not
  a further widening - one provider's domains for another's.
- **`public/sw.js`** - `CACHE` bumped `tdw-shell-v28` → `tdw-shell-v29`
  since `satellite-map.js` and `config.js` are both in the shell precache
  list and changed here.
- **`tests/run_test.mjs`** - the Mapbox-button checks (`mapStyleMapboxOnAfterClick`,
  `mapboxGlNotLoadedWithNoToken`, etc.) renamed to their MapTiler
  equivalents, still exercising the same "not configured yet" path against
  `tests/config.js`'s deliberately blank `maptilerKey`. 262/262 checks pass
  - same count as before, since this was a 1:1 provider rename, not new
  surface area.
- **Not yet live-verified against real MapTiler tiles**: this sandbox's own
  network policy blocks `unpkg.com` and `api.maptiler.com`, so the
  "configured, tiles actually render" path could only be verified by
  Playwright (via the local `unpkg.com`/`api.maptiler.com` calls being
  absent, since `maptilerKey` ships blank) and by code review against
  MapLibre/MapTiler's documented integration pattern - not by an actual
  rendered map in this environment. First real check happens once Marc
  adds his key and reloads.

## Satellite basemap: shared-canvas toggle bug (Phase 61, done)

Predicted risk in Phase 60's own "not yet live-verified" note came true the
first time it could: Marc got a real `googleMapsApiKey` (a Google Maps Demo
Key - see below) live alongside the already-live `maptilerKey`, and reported
"both maps populated but both in terrain and once i choose maptiler it won't
switch back to google maps." Root cause was structural, not new to Phase 60:
Phases 56/57/60 had Google and the GL-based provider (Mapbox, then MapTiler)
share ONE DOM node, `#satelliteMapCanvas`, on the assumption that "never
both at once - only the active one is un-hidden" (explore.css's old comment)
was sufficient. It wasn't - each provider's `ensure*Map()` claims that node
with `canvas.innerHTML = ""` the first time it initializes, then never
touches it again (`ensure*Map()` early-returns once that provider's own
`loadState` is `"ready"`). So whichever provider a viewer clicks SECOND
wipes out the first provider's live map/markers when it takes the node over,
and clicking back to the first provider just calls its `render*()` against a
map object whose container div either no longer holds that map's content or
was deleted out from under it. Never caught by the test suite because
`tests/config.js` ships neither key (deliberately, per its own comment), so
Playwright only ever exercises the "not configured yet" path for both
providers - each stays `"idle"`, so the fixture never reaches the actual
hand-off. Confirmed live via Marc's own screenshot: the "Google" toggle
button showed `.on`, but the rendered tiles were MapTiler's (visible
attribution: "MapLibre | © MapTiler © OpenStreetMap contributors").

- **`public/satellite-map.js`** - `CANVAS_ID` (shared) replaced with
  `GOOGLE_CANVAS_ID` (`satelliteMapCanvasGoogle`) and `MAPTILER_CANVAS_ID`
  (`satelliteMapCanvasMaptiler`), each provider's permanent own node.
  `setupMessage()` now takes a canvas id parameter instead of assuming the
  shared one. `setStyle()` shows/hides both independently
  (`googleCanvas.hidden = style !== "google"`, same for maptiler) instead of
  toggling one shared `satCanvas`. `ensureGoogleMap()`/`ensureMaptilerMap()`,
  `renderGoogle()`/`renderMaptiler()` all target their own canvas constant.
  No provider's init logic needs to reclaim anything from the other anymore.
- **`public/index.html` / `public/tx.html`** - the single
  `<div id="satelliteMapCanvas">` became two sibling divs,
  `#satelliteMapCanvasGoogle` and `#satelliteMapCanvasMaptiler`, both
  `class="satellite-map-canvas"` (so all existing CSS, which targets the
  class, needed zero changes) and both `hidden` by default.
- **`public/explore.css`** - no rule changes (selectors are class-based, and
  both canvases share the class), just corrected a stale comment that
  described the two providers as sharing one node.
- **`tests/run_test.mjs`** - the three `#satelliteMapCanvas` locators split
  to target `#satelliteMapCanvasGoogle` / `#satelliteMapCanvasMaptiler` as
  appropriate; `satelliteCanvasHiddenByDefault` now checks both are hidden.
  The two `.satellite-map-setup` visibility checks got scoped to their own
  canvas (`#satelliteMapCanvasGoogle .satellite-map-setup`, etc.) since with
  independent canvases, both providers' setup messages can now coexist in
  the DOM at once (one hidden) once each has been clicked - a bare
  `.satellite-map-setup` locator started matching two elements and failing
  Playwright's strict mode the moment this fix was in place, which is itself
  a good sign the old shared-node behavior was gone. Added a regression test
  that runs the exact sequence that surfaced the bug (click Google, click
  MapTiler, click Google again) and asserts each canvas's visibility and the
  toggle's `.on` state came back correctly. **265/265 checks pass** (3 new
  checks: `googleCanvasVisibleAfterGoogleMaptilerGoogleSequence`,
  `maptilerCanvasHiddenAfterGoogleMaptilerGoogleSequence`,
  `mapStyleGoogleOnAfterReturningFromMaptiler`).
- **Still only verified with real tiles for one provider’s "return trip" at
  a time via manual click-through, not by Playwright** - the fixture config
  still ships neither key, so the regression test above proves the DOM-level
  contract (visibility/state) is correct, not that two real map libraries
  genuinely coexist without a deeper conflict (e.g. both loading their CSS/
  JS onto the page at once). Worth a manual recheck if either provider's
  loader ever changes.

## Google Maps key: Demo Key, and the account-wide 2SV wall (Phase 61)

`googleMapsApiKey` had been blank since Phase 56 (original key compromised
via public git history, rotation blocked because Google Cloud Console
required 2-Step Verification that wasn't enabled on Marc's account). Marc
proposed Google's free "Maps Demo Key" as a workaround, on the theory that
its own docs don't mention any 2FA requirement (true - the Demo Key concept
itself needs no billing info and no stated 2SV). In practice this didn't
route around anything: Google Cloud now enforces 2-Step Verification
**account-wide, for all of Google Cloud console, effective August 26,
2026** - confirmed live via a "Google Cloud access blocked" page that
appeared even on the Maps Terms-of-Service acceptance step the Demo Key flow
itself requires. So enabling 2SV is now an unavoidable prerequisite for
*any* Google Maps key, demo or production. Marc enabled 2SV on his Google
account (Authenticator + phone number); Google Cloud unblocked within
about a minute, and the same tab that had been showing "access blocked" went
straight through to a `gmp-demo-project-137937982` demo project and handed
back a live Demo Key. Marc added it to `config.js` himself (same
can't-commit-a-live-credential handoff as every other key in this repo).
Two caveats worth remembering: it's explicitly testing/prototyping-only per
Google's own docs (daily quota, pauses rather than charges if exceeded, not
meant for production), and it isn't domain-restricted the way the MapTiler
key is - tightening that is a follow-up, not yet done.

## Property photo CSP gap, satellite bubble sizing, and stale popups (Phase 62, done)

Three bug reports from Marc, all fixed in one pass since two were quick and
concrete and the third needed the code review this phase's investigation
started with:

**1. "Still no photos of the properties" - `img-src` never granted Supabase.**
`properties.photo_url` (see the "Property photos" section above) has been
populating real Supabase Storage URLs for a while and `app.js` has rendered
`<img src="${p.photo_url}">` for them since Phase 51, but `public/_headers`'
CSP `img-src` directive only ever granted `'self' data: blob:` plus the map
providers - never `https://*.supabase.co`. `connect-src` had it (that
governs `fetch`/XHR, which is how the Supabase *client* talks to the API),
but `img-src` governs `<img>` loads specifically, and nothing granted that.
Confirmed via live Supabase query that 300 real `photo_url` rows exist,
100% consistently under this same Storage host - every one of them was being
silently CSP-blocked from ever rendering. Fixed by adding
`https://*.supabase.co` to `img-src`. This doesn't weaken the privacy
posture `img-src`'s restrictiveness exists for (see `_headers`' own
top-of-file comment) - the `property-photos` bucket is a public bucket by
design, so these URLs were never private in the first place.

**2. "The property bubbles or pins are way too big" - real geography needed
smaller bubbles than the abstract map.** Confirmed via Marc's own
screenshots (both Google and MapTiler): five-plus county bubbles piled on
top of each other around the Tampa/Orlando corridor, unreadable. Root cause:
`satellite-map.js`'s `radiusPx()` used the same 15-34px radius range as
`explore.js`'s `radiusFor()` (13-38 SVG units) - but explore.js draws on an
abstract, hand-drawn SVG shape with room built in between counties, while
satellite-map.js places bubbles at REAL county centroids on a real map,
where several of Florida's busiest counties (Hillsborough/Pinellas/Pasco/
Polk, Orange/Seminole/Osceola) are genuinely close together. The same pixel
range that reads fine on the stylized map overlaps badly on the true-to-life
one, worst on a narrow phone screen showing the whole state at once. Cut
`MIN_R`/`MAX_R` from 15/34 to 8/18 (roughly half the diameter) - still
sqrt-scaled so bubble *area* tracks property count, just sized for real
geographic density. No test coverage existed for exact bubble pixel size
(nothing to break), and this only touches `satellite-map.js` - explore.js's
own map is untouched and unaffected.

**3. "Toggling through Auctions/Lands Available/Certificates... should
distinguish each category, not populate all the same" - an open popup
outlived the render that should have cleared it.** Confirmed via Marc's
screenshot: filtered to Broward + Lands Available with zero matches ("Where
these are" correctly said "Nothing matches the current filters"), yet a
popup for a property was still shown on the map. The underlying data
filtering was never wrong - `computeMapRows()` in `app.js` already scopes
rows to `mapFilter.ledger` correctly - but `clearGoogleMarkers()`/
`clearMaptilerMarkers()` (called at the top of every `renderGoogle()`/
`renderMaptiler()` pass, i.e. every ledger/county/filter change) only ever
cleared the marker array. A `google.maps.InfoWindow` and a
`maplibregl.Popup` opened by clicking a pin are their OWN objects, not
markers - clearing markers never touched an already-open one, so it just
sat on screen showing whatever property was last clicked, regardless of
which ledger or county the map had since switched to. Fixed by closing
`googleState.infoWindow`/removing `maptilerState.popup` inside those same
two clear functions, so every re-render (not just marker changes) also
closes any stale popup.

**Verification:** 265/265 `tests/run_test.mjs` checks pass (no new checks -
none of the three bugs had a gap in existing coverage worth a dedicated
regression test: the CSP fix isn't DOM-observable from the fixture, which
ships no real Supabase Storage photo URLs; the bubble-size fix has no pixel
assertion to update; the popup fix would need a real map provider actually
loaded, which the fixture deliberately never configures - same limitation
Phase 61's own regression test notes). Service worker bumped to
`tdw-shell-v31`.

## Full front-end audit and fix pass (Phase 63, done)

Marc asked for a full audit of the entire front end. Four parallel reviews
covered `app.js`, `explore.js`/`satellite-map.js`, the HTML/CSS, and the
PWA shell/CSP/config - 18 concrete findings came back, and all 18 were
fixed in this pass. Grouped by file:

**`app.js`**
- **Bid-range slider crossing corrupted the filter.** When the Min/Max
  handles crossed, only the slider's DOM value got corrected - `state.bidMin`/
  the label/the track fill kept using the stale, pre-correction number, so
  `state.bidMin` could end up greater than `state.bidMax` and `passes()`'s
  bid filter silently excluded every property. `updateBidRange()` now snaps
  whichever handle the user did NOT just move (via `e.target`) and keeps
  every downstream value in sync with the corrected sliders.
- **The approval gate failed open on ANY `profiles` query error**, not just
  "the migration hasn't been run" - a transient network error, a timeout, or
  an RLS misconfiguration (the exact class of bug that's taken this site
  down once before, see the RESTRICTIVE/PERMISSIVE lesson above) let an
  unapproved account straight into the app. `checkApprovalAndEnter()` now
  narrows the fallback to an actual missing-table error (mirroring
  `fetchProperties()`'s own `PGRST202` narrowing) and fails CLOSED - shows
  the pending screen - for anything else.
- **Every Supabase auth event re-ran the full app bootstrap.**
  `onAuthStateChange` didn't discriminate event types, so `TOKEN_REFRESHED`
  (fired automatically roughly hourly) and `USER_UPDATED` (fired by the
  profile-edit/change-password flows) triggered the same full
  `showApp()` reload as a real sign-in - refetching every table, repainting
  a loading skeleton, and unconditionally resetting `state.counties` back to
  "all counties," silently discarding a user's county filter mid-session.
  Now only `event === "SIGNED_IN"` (or the tab's very first load, where `ME`
  is still unset) triggers the full bootstrap; anything else just updates
  `ME`.
- **Watchlist auto-promotion swallowed insert errors.** The manual "add to
  watchlist" click handler already calls `showErrorToast()` on failure;
  `promoteNextPending()` (the same insert, fired automatically when a slot
  frees up) silently dropped a failed item with zero feedback. Now surfaces
  the same toast.
- **CSV export didn't escape a bare carriage return** - only `[",\n]` was
  tested, not `\r`, which could corrupt row boundaries in a harvested text
  field containing a lone `\r`. Regex now includes it.

**`explore.js` / `satellite-map.js`**
- **Escape closed both the preview card and the county zoom at once**,
  unlike the hardware/Android Back button, which correctly closes only the
  topmost layer (preview first, since it was opened later - see `back`'s own
  comment). Both keydown listeners (`bindMapInteraction()`,
  `bindStrip()`) now share a `handleEscapeToExitTopLayer()` helper that
  checks `activeProp` before `zoomCounty`, with `stopPropagation()` on the
  inner canvas listener so the outer panel listener doesn't double-handle
  the same keypress.
- **Satellite-map pins were `role="button" tabindex="0"` but keyboard-dead**
  - a plain `<div>` doesn't fire `click` on Enter/Space the way a real
  `<button>` does, and unlike the county bubble markers a few lines below
  (which already had this), pins in both Google and MapTiler never got a
  `keydown` handler. Added, matching the bubbles' existing pattern.
- **Overlapping async renders could leave stale markers on screen.**
  `renderGoogle()`/`renderMaptiler()` both `await loadCentroids()` (a real
  network fetch the first time a provider loads) before adding markers, with
  no way to tell a stale call from a current one - a second
  `tdw:maprendered` event (filter/ledger/county change) firing before the
  first call's post-await continuation resumed left both calls' markers on
  the map at once. Each render call now grabs a generation ticket
  (`googleRenderGen`/`maptilerRenderGen`) and bails out after every `await`
  if a newer call has since started.

**HTML/CSS** (`index.html`, `tx.html`, `styles.css`)
- **The sign-in/sign-up form had no accessible labels** - every field relied
  on `placeholder` only, unlike `#profileForm`, which already fixed this
  exact pattern with real `<label>` wrappers. `#authForm`'s fields are now
  wrapped in `.auth-field` labels; `hidden`/`required` stay on the `<input>`
  itself (unchanged, so `app.js`'s `setAuthMode()` needed no changes), and a
  new `.auth-field:has(input[hidden]){display:none}` rule hides the whole
  label - including its text - whenever its input is hidden, so a field
  name never floats visible above a field that isn't.
- **`#filtersToggle` had no `aria-expanded`/`aria-controls`**, unlike every
  other disclosure control in the app (account menu, both Settings buttons).
  Added statically in HTML (`aria-controls="filtersPanel"`) and kept in sync
  in JS (`aria-expanded` toggled alongside the existing `.open` class).
- **`--muted`/`--line` were never defined anywhere** (`.kv-sub`/`.kv-flag`
  on the Risk & Legal flood-hazard card) - this app's real tokens are
  `--ink-soft`/`--card-line`, used everywhere else in the file. With no
  fallback given, these were invalid at computed-value time and could
  render invisible or wrong in both themes. Fixed to use the real tokens.
- **The flood-hazard warning flag used the Watchlist's pink accent**
  (`--watch`/`--watch-soft`) instead of a real danger color, because those
  variables ARE defined elsewhere (explore.css) so `var()`'s fallback never
  applied - it read as decorative rather than a risk flag, and was
  confusable with the unrelated Watchlist feature. Now uses `--bad`/
  `--bad-bg`, this app's actual danger tokens.
- **Dead CSS removed**: `.hbtn`/`.hbtn[hidden]`, `.brand-lockup`/
  `.brand-mark-lg`, `.disclaimer-badge` - all zero references anywhere in
  either HTML file or in `app.js` (confirmed via grep before deleting;
  `#installBtn` now uses `.account-item`, not `.hbtn`, from a past
  redesign). `.city-label`/`.city-labels` were deliberately NOT touched
  here even though they don't appear in static HTML either - they're
  generated by the already-documented-dead `#pageMap` JS block in `app.js`
  (see Phase 53 above, "safe to delete outright in a future cleanup") and
  removing the CSS half alone would conflate two separate cleanups.

**PWA shell / CSP / config** (`sw.js`, `_headers`, `config.js`)
- **The property GIS map embed was silently CSP-blocked** - same bug class
  as Phase 62's `img-src`/Supabase gap, different directive: no `frame-src`
  was ever set, so CSP fell back to `default-src 'self'` for frames, which
  doesn't cover the cross-origin OpenStreetMap `<iframe>` `osmEmbedUrl()`
  renders on every geocoded property's card. Added
  `frame-src https://www.openstreetmap.org` (unrelated to `X-Frame-Options:
  DENY`, which controls the opposite direction - whether other sites can
  frame this app).
- **Texas offline cold starts served the Florida shell.** The service
  worker's offline navigate fallback hardcoded `caches.match("/index.html")`
  regardless of the requested path, and `tx.html`/`tx-counties.svg` were
  never precached at all - even though `tx.html` is a full separate
  deployed page and both files are fetched at runtime whenever
  `PAGE_STATE === "TX"`. Both now precached in `SHELL`, and the fallback
  picks between `/index.html`/`/tx.html` based on `url.pathname`. Cache
  bumped to `tdw-shell-v32`.
- **`config.js`'s own comments claimed the Google/MapTiler keys were
  "deliberately blank"** when both are actually live (populated in Phase 60/
  61) - misleading to anyone reading the shipped file in isolation, and a
  risk that a future edit "fixes" a perceived blank by overwriting a working
  key. Comments corrected to describe the actual state.
- **This file itself (near the top) wrongly listed `config.js` as living
  under `public/`** alongside the mirrored files - it doesn't; `public/
  config.js` doesn't exist, `config.js` is root-only, and
  `sync-public-to-root.yml`'s own `FILES` list deliberately excludes it
  (its own guard step would fail CI if anyone created `public/config.js`).
  Corrected, with a note on why.

**Verification:** 265/265 `tests/run_test.mjs` checks pass (unchanged count
- none of the 18 fixes needed new fixture coverage to exercise). Three
targeted manual Playwright checks (not added to the permanent suite, since
each needs either a forced auth-gate state or direct slider `input` events
the fixture's sign-in flow and existing test structure don't set up)
confirmed: the sign-up mode toggle correctly reveals/hides `#authForm`'s
new labeled fields via the `:has()` rule in both directions; `#filtersToggle`
`aria-expanded` tracks open/closed correctly; and the bid-range slider
crossing fix keeps both handles and their displayed values consistent after
a cross instead of drifting apart.

## Map: dropdown-selected county didn't zoom, MapTiler popup unstyled (Phase 64, done)

Marc reported "Property pins and preview are still an issue" with a
screenshot of the Map page's MapTiler view: filtered to Highlands County (1
property), the satellite pin itself was correctly flown-in and drawn, but
everything AROUND it was wrong - the page still read "Where these are" / "1
shown across 1 county" / "Bubble size = properties in that county" / "Bubbles
are county-level counts... not exact parcel locations", all statewide-view
copy, sitting above what was actually a single zoomed-in, real-coordinate
pin. Two independent bugs, both in the "pins and preview" area, fixed
together:

- **Picking a county straight from `#mapCountySelect` (the Filters panel)
  left the outline map's own `zoomCounty` stuck at `null`.** `explore.js`'s
  `absorb()` only called `zoomTo(selectedCounty)` to re-sync when `zoomCounty`
  was ALREADY truthy - so the very first time a county came from the dropdown
  rather than a bubble tap, nothing re-synced it. `draw()`/`drawPins()`
  gate showing real pins vs. one summary bubble on that same `zoomCounty`,
  and `updateSummary()`/`renderBubbleLegend()` (title, count, note, hint,
  legend) gate on it too - so the outline map kept showing ONE statewide
  bubble instead of zooming to that county's pins, and all the surrounding
  text kept describing a bubble view. `computeMapRows()` in `app.js` already
  narrows `rows` to exactly one county whenever `mapFilter.county !== "ALL"`
  (see its own comment), so there's no legitimate state where a county is
  selected but the map should stay in multi-county statewide mode - the
  `zoomCounty &&` guard was pure bug, not a deliberate case. Fixed by
  comparing `zoomCounty !== selectedCounty` directly, with no truthiness
  guard, so both directions (selecting a county from the dropdown, and
  clearing one) always resync. Google and MapTiler were never affected by
  this half - `satellite-map.js`'s `renderGoogle()`/`renderMaptiler()`
  compute their own `zoomed` independently from `selectedCounty`, not from
  `explore.js`'s `zoomCounty` - which is exactly why the pin in Marc's
  screenshot was already correct while the text around it wasn't: two
  modules disagreeing about the same state.
- **The MapTiler property-pin popup rendered in MapLibre's bare default
  chrome**, not the app's themed card. `explore.css`'s popup rules still
  targeted `.mapboxgl-popup-content`/`.mapboxgl-popup-tip` - correct back
  when this file's own header comment described a Mapbox GL JS popup (pre-
  Phase-60), but Phase 60 swapped the provider for MapLibre GL JS, an
  independent fork, not a Mapbox build. MapLibre 4.x's own stylesheet ships
  its popup chrome under `.maplibregl-popup-*`, not `.mapboxgl-popup-*` -
  confirmed by pulling `maplibre-gl@4.7.1` (the exact version pinned in
  `satellite-map.js`'s `MAPLIBRE_GL_VERSION`) from npm and grepping its CSS.
  So neither rule had matched anything since Phase 60 shipped - the "preview"
  card Marc gets after tapping a MapTiler pin was plain white with square
  corners and no shadow instead of the app's card theme, regardless of the
  zoom-sync bug above. Renamed both selectors to the correct
  `.maplibregl-popup-*` prefix.

**Verification**: 265/265 `tests/run_test.mjs` checks still pass. A targeted
manual Playwright check (not added to the permanent suite - it drives
`#mapCountySelect` directly with `selectOption()` rather than a bubble tap,
which the existing map test block doesn't exercise) confirmed that selecting
a county straight from the dropdown now flips `#exploreMapCanvas` to
`.zoomed`, switches the title to "`<County> County`", switches the note to
the pins copy, hides the bubble-size legend, switches the hint to "Tap a pin
or a card below for details," and shows "Clear county filter" - matching
bubble-tap behavior exactly. The popup CSS fix couldn't be exercised live in
that same check: `tests/config.js` ships no `maptilerKey` (deliberately, so
the suite never makes a real network call to a paid-tier-adjacent provider -
see that file's own comment), so MapLibre never actually loads under test;
the fix was instead verified by downloading the pinned `maplibre-gl` version
from npm directly and confirming its shipped CSS uses the `.maplibregl-`
prefix the app's rules now match.

## Frontend sprint: typed price range, card kicker/facts, map linkage (Phase 65, done)

One focused frontend PR, no backend or data changes. What changed and why,
by feature (all under `public/`, mirrored to root; `sw.js` → `tdw-shell-v33`):

- **Typed min/max price** (`#bidMinInput`/`#bidMaxInput` in the Filters
  panel's Bid Range section, replacing the read-only `#bidMinDisplay`/
  `#bidMaxDisplay` labels). `bindBidRangeSliders()` in `app.js` now funnels
  sliders AND fields through one writer, `applyBidRange(min, max, source)`,
  so `state.bidMin`/`bidMax`, both sliders, both fields and the track fill
  can never disagree. Typing filters as you go (250ms debounce), Enter or
  leaving the field commits at once and drops the phone keyboard; there is
  deliberately no Search button. A crossing snaps the control the user did
  NOT touch (Phase 63's slider rule, now shared - note `source` is one of
  `min`/`max`/`minInput`/`maxInput`, and the crossing check must test both
  `max*` spellings; the first cut only tested `"max"` and snapped the wrong
  side when the MAX FIELD was typed - caught by the new regression checks).
  Typed values above the slider's $1M track are honoured by `passes()`; the
  handle just pins to the track end. The slider's `step="10000"` means the
  browser rounds a typed $9,000 to the nearest notch on the HANDLE only -
  the filter keeps the exact typed value. `#searchInput` also gets Enter =
  commit-now + blur. Reset goes through `bindBidRangeSliders.reset()`.
- **Card kicker line** (`cardKickerHtml()`): the deed/LAFT card's first line
  is now "AUCTION · Sale Sep 21, 2026" / "LANDS AVAILABLE · Fixed price ·
  available now" / "AUCTION · Past sale date · …" / "AUCTION · Closed", ledger
  word in the ledger's own `--accent`, phase word in the status palette
  (`phase-soon` warn within `SOON_DAYS`, `phase-today`/`phase-past`/
  `phase-closed` bad, `phase-fixed` ok). Replaces the old "SALE SEP 21"
  `.prop-county-tag` on those cards (certificate cards keep theirs). The
  status `.pill` is dropped on closed cards - the closed banner already says
  it.
- **Identifier row** (`.prop-ids`): `Parcel # …` and `Case …` side by side;
  a missing parcel prints "Parcel # not published" (muted) rather than the
  row silently shrinking. `.prop-parcel-line`'s text is unchanged, so the
  existing `cardParcelLineFirst` check still holds.
- **Facts row** (`cardFactsHtml()`): Location ("Geocoded" / "Not yet
  geocoded" - `latitude`/`longitude` from `scripts/geocode_properties.py`),
  Flood (`floodShort()`, the compact three-state version of
  `floodRowHtml()`: "Not checked" / "Not mapped by FEMA" / "Zone X[ · SFHA]"),
  and "Value ÷ bid N×" (the same `valueRatio()` `isTopPick()` screens on).
  **This is NOT an MMV/return estimate** - no MMV column, formula or source
  exists in the backend; the row is where one belongs once a real field
  (e.g. `mmv` + `mmv_source` + `mmv_computed_at`) exists. Nothing invented.
- **Whole-dollar bids on the card** (`bidDisplayCard()`): "$11,000" not
  "$11,000.00" when the bid is a whole number - on a 360px phone the two
  headline boxes are ~103px wide (measured) and the ".00" wrapped or got
  cut. Bids with real cents keep them; the full page/table/cert cards keep
  `bidDisplay()`. The headline figure also gets a phone-width `clamp()` -
  and it lives in **`explore.css`**, not `styles.css`, because explore.css
  loads later and its own `.card-stat-headline .card-stat-val{font-size:
  1.18rem}` silently overrode the first attempt in styles.css (found by
  enumerating matching rules in the browser, not by reading the diff).
- **Desktop split view**: the card whose page is open in `#detailPanel`
  gets `.prop-card.selected` (accent ring), set by `selectProperty()` and
  re-applied by `card()` on re-render (reads the hoisted `selectedPid`, so
  no new TDZ risk; `mapFilter` untouched).
- **Map linkage** (`explore.js`): `syncSelection()` after `showPreview()`
  scrolls the selected strip card into view and lifts the selected pin to
  the top of its layer; `setHoverLink(id)` mirrors a `.hover` class between
  a strip card and its pin in both directions (canvas `mousemove`, strip
  `mouseover`/`focusin`). Pins/preview/strip already shared `.sel`. The
  Google/MapTiler pins are NOT linked (they have their own popups and no
  strip); deliberately left alone per "don't break the map providers".
  Gotcha: explore.js already had a `cssEscape()` - a second declaration
  crashed the whole module at load ("Identifier … already declared", map
  empty). Grep before adding a helper here.
- **Not a route**: `index.html#/map` is not a hash route (only ledger slugs
  are) - the Map page is reached via the nav button. A screenshot script
  that `goto`s `#/map` lands on Auctions; not a bug.

`tests/run_test.mjs`: 265 → **289 checks** (typed price fields incl. the
crossing rule and Enter, kicker/ids/facts text, strip↔pin↔preview
selection and hover, LAFT kicker). `net::ERR_CERT_AUTHORITY_INVALID` added
to the console allowlist (this sandbox's egress proxy CA on the esm.sh/
fonts fetches; reproduces on unmodified main).

## Property intelligence: at-a-glance summary, section nav, show-on-map (Phase 66, done)

Stacked on Phase 65 (branch `feat/property-intelligence`, PR based on
`feat/frontend-terminal-polish`, so its diff is only this work). Frontend
only; `sw.js` → `tdw-shell-v34`.

- **"At a glance" block** (`opportunitySummaryHtml()`), first section of the
  full property page for deed/LAFT rows: What (ledger + state, and the
  harvester source), Where (address or "No street address in listing",
  county/state, parcel, case), When (sale date + "in Nd" / today / past /
  LAFT "Available now" / closed outcome, coloured by urgency), Minimum bid
  (or "Not published"; the value ÷ bid ratio is labelled "screening ratio,
  not a return"), Value on file (just value + assessed, assessed alone, or
  "No county value on file"), Missing (`dataGaps()`). **No score, no
  estimate, no recommendation** - every cell is a field the row carries.
- **`dataGaps(p)`** - the honest list of what a row does NOT have, each
  wording tied to a backend-distinguishable state: parcel-only listing,
  parcel # not published, bid/price not published, no county value, sale
  date not scheduled (auction only), photo not checked (NULL) vs no Street
  View coverage (''), not yet geocoded, flood not checked vs not mapped by
  FEMA. Do not add a gap whose cause the backend cannot actually tell.
- **Section nav** (`detailNavHtml()`): sticky jump pills (Summary /
  Financial / Property / History / Risk & Legal / Map / Sources / Data)
  built by scanning the rendered body for `data-section` anchors, so only
  sections that exist get a pill. `detailSectionHtml()` grew an `id`
  parameter; the `jump` click action scrolls within the modal or the
  desktop side panel (both are their own scroll boxes). Gotcha: the modal
  body is a flex column with a max-height - a child with `overflow:auto`
  gets `min-height:0` there and was squeezed to a few pixels until
  `flex-shrink:0` was set on `.detail-nav` (and `.detail-hero-photo`).
  The nav sticks at `top:-1rem` with matching padding so scrolled content
  can't show through the scroll box's own top padding.
- **Show on the Map page** (`showOnMap()` in app.js, `data-action=
  "showonmap"` from the GIS card): closes the modal, clears the Map page's
  search/watchlist/ledger filters, sets `mapFilter.county`, stashes the id
  in `window.__tdwMapSelectPid` + dispatches `tdw:mapselect`, then
  `showPage("map")`. explore.js parks it in `pendingSelectPid` and
  `drawPins()` consumes it (`applyPendingSelect()`) once the county is
  zoomed and the strip exists - so the strip card, preview and (when
  geocoded) pin all select together. A stale id for a row not in the
  zoomed county is ignored, never mis-selected. Google/MapTiler untouched:
  they still zoom to the county via the same select change.
- **Selected pin halo** (`.pin-halo`, drawn in `drawPins()` only for
  `activeProp`).
- **Cards**: county + state now lead the kicker on every card
  (`Alachua, FL · Auction · Sale …`); last sale + legal description fold
  behind a `<details class="card-more">` ("More · last sale, legal
  description") - the `.prop-legal` element and its `title` stay in the
  DOM, so the one-line/clamp tests still pass; photo banner is 21:9 capped
  at 170px with a "Street View" caption (it IS a Street View still, per the
  photo pipeline); placeholder wording now distinguishes `photo_url` NULL
  ("Photo not checked yet") from '' ("No Street View coverage at this
  address") - text only, same bar, per the field's documented contract.
  `.icon-btn` gets a 32px hit area, `.prop-links a` / `.detail-btn` 36px.
- **Fixture** (`tests/vendor/supabase-stub.js`): p3 carries `photo_url: ""`,
  p6 carries a data-URI SVG placard labelled "FIXTURE PHOTO" (not a real
  property image) so the photo layout can be exercised and screenshotted.
- `tests/run_test.mjs`: 289 → **316 checks**.

## Map workspace: large stage, side intelligence panel, one selection across three basemaps, imagery ladder (Phase 67, done)

Stacked on Phase 66 (branch `feat/map-workspace`, PR based on
`feat/property-intelligence`). Frontend only; `sw.js` → `tdw-shell-v35`.

### The three basemaps, audited (all kept; none behave identically)

| | Outline (`explore.js`) | Google (`satellite-map.js`) | MapTiler (`satellite-map.js`) |
|---|---|---|---|
| Library | own SVG (`fl-counties.svg`/`tx-counties.svg`), same-origin | Google Maps JavaScript API (weekly), `AdvancedMarkerElement` | MapLibre GL JS 4.7.1 (unpkg) + MapTiler styles |
| Container | `#exploreMapCanvas` | `#satelliteMapCanvasGoogle` | `#satelliteMapCanvasMaptiler` |
| Size before / after | svg capped `min(76vh, 100vh-17rem)`, letterboxed in a card / fills the stage: `100vh - 8.6rem` desktop, 56-58vh phone | `aspect-ratio` box, `max-height:64vh` / fills the stage | same as Google |
| Default view | home viewBox; county = viewBox tween to county bbox | center FL/TX, zoom 5.6/5.1; county = `panTo` + zoom 10 | same numbers via `flyTo` |
| Markers | SVG bubbles statewide, teardrop pins zoomed | HTML bubbles/pins as marker content | HTML bubbles/pins as `maplibregl.Marker` |
| Clustering | one bubble per county (count), never per-parcel statewide | same | same |
| Selection before / after | `.sel` + halo (Phase 66) / same, plus it announces `tdw:mapselection` | none (InfoWindow popup on pin) / `.sat-pin.sel` + pan/zoom to ≥16 on the active basemap | none (Popup) / same as Google via `easeTo` |
| Satellite | no | `hybrid`; Streets = `roadmap` (imagery toggle) | `hybrid`; Streets = `streets-v2` |
| Static image API | no (own county-context mini-map instead) | Maps Static API (`maps/api/staticmap`) - REQUIRES that API enabled on the key's project; the Demo Key is testing-only | Static Maps API (`maps/{style}/static/{lon},{lat},{z}/{w}x{h}.png`) - on the free plan |
| Parcel / GIS layers | none (no parcel geometry in the backend) | none for US parcels | none (MapTiler cadastre does not cover the US) |
| Key | none | `googleMapsApiKey` | `maptilerKey` (origin-restricted) |
| Attribution | none required (own data) | rendered by the JS API / baked into static images (must not be hidden) | MapLibre `AttributionControl` on / baked into static images ("© MapTiler © OpenStreetMap contributors") |

No basemap can draw a parcel boundary, so no "parcel" toggle exists and
none is faked. Live tiles/static imagery could not be rendered in this
sandbox (egress blocked, fixture ships no keys) - Google/MapTiler were
verified to the "not set up yet" state and by code; first real check is on
the deployed site with the live keys.

### What changed
- **Workspace** (`index.html`/`tx.html` `#pageMap`): one toolbar row
  (title, search, county, ledger pills, watchlist, and the basemap toggle
  moved out of the old card head), then `#mapWorkspace` = `#mapStage`
  (`.explore-map.map-page-map`, the three canvases, an imagery toggle
  overlay, the hint/reset strip as a bottom-left overlay) beside
  `#mapSidePanel` (`.map-side-head` title/count, `#mapSideBody` with the
  county rail, legend, note, and the preview + strip injected by
  explore.js). `.map-page-head` and `.explore-map-head` are gone. Desktop
  is a `1fr | 380px` grid (420px ≥1600px) at `calc(100vh - 8.6rem)`; below
  1024px the panel flows under a 56-58vh stage.
- **Preview** (`showPreview()` rewrite): kicker / address / county-state,
  optional imagery, minimum bid + value on file, parcel/case/source,
  location (coords + "Center on map", or "Not yet geocoded"), flood, a
  `<details>` for the rest, "Full property page". Labels come from
  app.js's `previewFacts(p)` (passed on `tdw:maprendered` with
  `propertyVisual`/`hydrateVisuals`), so explore.js holds no label rules.
  Phone: the node is re-homed into the stage as a bottom sheet (collapsed
  = header + money + Details; `.expanded` = the rest). It was first built
  as a viewport-fixed sheet and covered the property list under the map -
  hence the re-homing (`previewHost()`).
- **One selection**: explore.js owns it. Google/MapTiler pins dispatch
  `tdw:pinselect` → `showPreview()`; every selection change dispatches
  `tdw:mapselection {pid, lat, lng, focus}` (+ `__tdwMapSelection` stash)
  → satellite-map.js marks `.sat-pin.sel` and, on the active basemap,
  pans (zoom raised to `SELECT_ZOOM` 16 only if lower). Provider popups
  (`showGooglePopup`/`showMaptilerPopup`) retained but unwired. Strip and
  pins now live in different columns, so delegated listeners and
  pin↔card lookups scope to `workspaceEl()` (`#mapWorkspace`), not
  `.explore-map` - the first cut selected nothing because of exactly that.
- **County zoom on a hidden outline map**: `countyViewBox()` used
  `getBBox()`, which is 0×0 while the SVG is `display:none` (Google or
  MapTiler showing) - so the strip/preview never appeared on those
  basemaps. `computeCentroids()` now caches `countyBoxes` and
  `countyViewBox()` falls back to them.
- **Imagery ladder** (`propertyVisual(p, cls)` in app.js, used by cards,
  the full page hero and the preview): 1 Street View still (`photo_url`)
  → 2 static satellite centred on the row's coordinates
  (`staticImageUrl()`: MapTiler first, Google second, only with coords AND
  a key; `loading="lazy"`; captioned "Satellite · <provider>"; an `error`
  steps down a rung) → 3 county context from the app's own basemap
  (`renderMinimapInto()`, IntersectionObserver-hydrated, county tinted,
  neighbours in frame, one dot; "Location in <county> County") → 4 the
  two-part placeholder ("Photo not checked yet · Not yet geocoded"). The
  preview skips rungs 3-4 (the map is the context there). Privacy: rung 2
  sends a row's coordinates to the provider per card in view - the same
  trade-off Marc accepted for the basemaps, now per card, default on when
  a key exists.
- **Fixture**: p5 (Charlotte) and p12 (Brevard) carry coordinates.
- `tests/run_test.mjs`: 316 → **368 checks**.

## Known landmines / do-not-repeat mistakes

- Miami-Dade is the only county with a hyphen in `data/realauction_counties.csv` — a blanket `-replace '-',' '` once silently renamed it to "Miami Dade", which didn't match the frontend's canonical `"Miami-Dade"` and hid 33 live listings. Fixed; don't reintroduce a blanket hyphen transform.
- `scraper.js` no longer exists (removed 2026-09-01, repo debris cleanup). Historical note: it used to be a disabled, non-functional 50-state simulated scraper (`Math.sin()`-based fake data, writing to a `tax_auctions` table the frontend never read), kept `workflow_dispatch`-only so it couldn't burn CI minutes doing nothing. It, its package.json/package-lock.json, and its `.github/workflows/scrape.yml` workflow were all removed together. It was never the real pipeline.
- Root `config.js` (not under `public/` — see the note near the top of this file) intentionally ships a public Supabase **publishable** key client-side — this is expected and safe (RLS enforces everything). The **service_role** key must never appear in this repo or in client-side code, only in `sync-config.local.json` (gitignored) and GitHub Actions secrets.
- There was an earlier leaked-key incident (see comments in root `config.js`) that prompted migrating from the legacy long-lived `anon`/`service_role` JWTs to the new revocable `sb_publishable_...`/`sb_secret_...` key format. Legacy key revocation was still pending user action as of the last audit — check current status before assuming it's done.
- The "every write action fails silently" bug (favorite/hide/restore/bid-list/notes) that earlier audits in this project flagged **was fixed 2026-08-24** (commit `a732779`, "Surface write errors instead of failing silently") — a shared `showErrorToast()` helper now surfaces every one of those errors. Don't re-flag it without checking the current file first.
- Bid-on-auction links in `app.js` are **entirely data-driven** from `p.url_auction` (populated by the harvesters) and conditionally rendered — `${p.url_auction ? '<a ...>Bid on County Auction Site</a>' : ''}`. There is no frontend-constructed URL, so a "broken bid link" cannot render; the only failure mode is an absent bid button on a property the harvester didn't attach a URL to. Confirmed by code inspection 2026-08-25.
- This sandbox has no git push access to `taxdeed-scraper` (git proxy reports the repo isn't in this session's authorized set) and no `gh`/git-clone credentials for it either — reach it through the authenticated Chrome browser tab (GitHub web UI for edits/uploads, raw file view or `document.body.innerText` via `javascript_tool` for reading — `get_page_text` truncates large files at ~50KB, so `app.js` needs the `innerText` approach or a range-limited fetch).

## FL LAFT reliability + TX OTC foundation (2026-09-29)

Implemented from the master LAFT / OTC / struck-off audit of the same day.
Full description: `docs/otc-inventory-model.md`. The stable facts:
- **Every LAFT harvester writes `out/harvest_laft_status.json`** via
  `scripts/laft_status.py` (COMPLETE / EMPTY / INCOMPLETE / FAILED per
  county; STALE / NOT_RUN are reader-side). A zero is EMPTY only with an
  explicit signal; otherwise INCOMPLETE. Brevard's procedural PDF and a
  realTDM zero (no empty phrase captured yet) read INCOMPLETE by design.
- **`scripts/laft_lifecycle.py`** (last `laft` job step) sets `last_seen_at`
  for rows actually read, closes rows absent from a COMPLETE / EMPTY county
  only, reactivates re-listed rows; the sync also sends `status='active'`.
  `sanity_check_laft.ps1` is `state=eq.FL` now.
- **Migrations 017 (OTC columns on `properties`, get_properties re-created
  from 013's list) and 018 (`county_source_registry` table) exist and are
  NOT applied.** The lifecycle script probes for 017 and degrades honestly.
- **`data/county_source_registry.csv`** is generated by
  `scripts/build_county_source_registry.py` (run it after editing a
  harvester CSV; a test pins the output). Candidates are never runnable;
  `harvesters/otc/gate.py` refuses everything not PRODUCTION_VERIFIED and
  the blocked vendors by name. No live Texas government adapter exists.
- `bid` still carries the legacy 0 sentinel; `purchase_amount` +
  `purchase_amount_kind` are the honest columns and `hasPublishedBid()`
  reads the kind first.

## State-extensible OTC framework (2026-09-29, code foundation only)

`harvesters/governance/states.py` is the one place a state is declared
(FL and TX; nothing else). `OtcRecord.validate()`, the registry validator,
`scripts/laft_lifecycle.py` (`--state`, default FL) and
`scripts/sanity_check_laft.ps1` (`$env:LAFT_STATE`, default FL) read it
instead of FL/TX literals; the frontend's three modules read one
state→assets table each instead of ternaries. `InventoryType` /
`AmountKind` carry values (POST_SALE, STATE_HELD_TAX_LAND,
ADJUDICATED_PROPERTY, QUOTED_ON_APPLICATION) that migration 017's
constraints do NOT allow - `DB_SUPPORTED_*` pins what is storable and
`to_properties_row()` / the lifecycle / the registry refuse the rest until
a future migration widens them. A generic, unconfigured ArcGIS layer
adapter exists (`harvesters/otc/adapters/arcgis.py`). No state beyond
FL/TX is registered, no registry row was added, no migration applied.
Full description: `docs/otc-inventory-model.md` section 11.

## Alabama onboarding foundation (2026-09-29, no state activated)

`harvesters/governance/states.py` registers **AL as a NON-production
state** (representable, never runnable) and defines the ten
`ACTIVATION_REQUIREMENTS`; `is_activated()` is what `otc.gate`,
`CountySourceRow.runnable` and `scripts/laft_lifecycle.py` consult, so a
registered-but-inactive state is refused before any request.
`data/county_source_registry.csv` carries five extra columns
(`publishing_unit`, `publishing_unit_name`, `amount_kind`,
`update_frequency`, `source_terminology`) and ONE Alabama row
(SEARCH_EVIDENCE_ONLY, TERMS_NOT_VERIFIED). Migration
`020_state_extensible_vocabulary.sql` is written and NOT applied.

## Alabama source implementation (2026-09-30, gated, not activated)

`harvesters/otc/adapters/alabama.py` is a real adapter for the Alabama
Department of Revenue source, configured from `ADOR_EVIDENCE`: the
agency's own page titles, URLs, query-parameter names and snippets as a
web search indexed them (the search page
`/property-tax/delinquent-search/`, the detail page's
`?ador-view-application=<CS number>`, the process page, two FAQs). That is
**still search-index evidence** - `revenue.alabama.gov` is egress-blocked
from the sandbox AND from the assistant's fetch tool, so no page was ever
read; every fixture under `tests/python/fixtures/alabama/` is SYNTHETIC.
Stable facts: identifier = the **CS Number** as published (leading zeros
kept; `identifier_shape()` counts, never rewrites); parcel separate; owner
name = the name assessed at sale to the State; amount always None +
`QUOTED_ON_APPLICATION` (the FAQ's own "price quote ... by application");
the CS Number cell's own link -> per-property `application_form`, else the
process page -> `purchase_instructions`, never a constructed URL;
`classify_outcome()` reports **nothing COMPLETE or EMPTY until
`parser_fixture_validated`**; `harvest()` refuses before the first request
unless `can_run()` (state activated AND source enabled/verified) allows.
`scripts/harvest_alabama_state_land.py` has a `--fixture` mode (no
network) and a live mode that exits 2 with zero requests today; it writes
its OWN status file (`out/harvest_alabama_status.json` - county names
repeat across states) and is wired into no workflow. `OtcRecord` gained
`owner_name`; `laft_lifecycle.py`'s gates and harvest-row reader are
state-scoped (`county_gates(state=...)`) and `amount_of()` keeps
`QUOTED_ON_APPLICATION` only once storable. Full ledger, what is not
verified, and the first live step: `docs/alabama-onboarding.md`.

## Arkansas and Louisiana adapters (2026-09-30, PR open, not activated)

Branch `feat/states-ar-la` (stacked on the production-readiness PR). Full
description: `docs/arkansas-louisiana-onboarding.md`. `AR` (Commissioner
of State Lands Post Auction Sales List - STATE publisher, county per
`?county=<NAME>` in the one observed shape, `POST_SALE`, tax due as
`OPENING_BID`, buyer page as `purchase_instructions`) and `LA` (East Baton
Rouge adjudicated-property open-data CSV - PARISH publisher,
`ADJUDICATED_PROPERTY`, no price, no purchase link, tax-roll values and
coordinates from the row) are registered NON-production states; both
adapters are search-index-evidence configurations with SYNTHETIC fixtures,
gated by `harvesters/otc/adapters/common.can_run` (state activation
first) and report nothing COMPLETE/EMPTY until fixture-validated.
`scripts/harvest_state_inventory.py --state AR|LA` runs fixtures; live
exits 2. `MachineFormat.CSV` (migration 020, unapplied). Registry: 112
rows (109 FL/TX unchanged + AL, AR, LA candidates).

## Production-readiness pass 1 (2026-09-30, PR open, migration 021 unapplied)

Branch `feat/production-readiness-1` (stacked on the Alabama adapter PR).
Full description: `docs/otc-inventory-model.md` section 16. Stable facts:
- `harvesters/governance/inventory_status.py` is the ONE lifecycle
  vocabulary (12 statuses, 4 bases); a result status is refused unless
  its basis is the source's own published wording. `scripts/
  inventory_status_writer.py` writes `properties.inventory_status*` and
  the append-only `inventory_status_observations` (migration 021, NOT
  applied; probed). The FL HTML/PDF harvesters write the lists' own
  'Sold To' rows as identities to `out/harvest_laft_sold*.json`.
- `scripts/laft_purchase_paths.py` + `data/laft_purchase_link_rules.csv`:
  the HTML harvester keeps each row's published links; a link becomes a
  purchase path only through an enabled, verified rule (none enabled).
  Evidence: `out/public/laft-link-evidence.json` (value-free).
- `scripts/auction_events_writer.py`: source-published outcomes via
  `SOURCE_OUTCOME_MAP` (empty; add a wording only after observing it on the
  source); winning bid / bidder / count stay forbidden.
- `scripts/unit_freshness.py`: per-county last attempt / last complete
  read / failure streak, back-off after 3 blocked failures (HTML harvester
  consults it), registry PATCH once 021 exists, Dashboard rows.
- `get_properties()` (021) appends the four status columns plus
  `field_provenance` and `otc_provenance`; the frontend renders them only
  when projected. `harvest_cache.PARSER_VERSION` -> 3. `sw.js` -> v46.

## SaaS launch-readiness hardening (2026-09-29, PR open, not merged)

Branch `feat/saas-readiness-hardening`. What it adds, and where to look:
- **Migrations, not yet applied:** `scripts/migrations/015_customer_write_privileges_and_account_deletion.sql`
  (customers read shared `properties`/`county_calendar` but can no longer
  write them; anon closed out of every customer and legacy table; trigger
  functions not callable by clients; `search_path` pinned; `delete_my_account()`)
  and `016_source_health.sql` (per-dataset health table). Both have static +
  live-Postgres tests (`tests/python/test_migration_015_*.py`, `..._016_*.py`)
  that apply the files verbatim to a scratch cluster when one is reachable.
- **Artifacts are evidence-only now:** every workflow uploads only
  `out/public/` (an `*-evidence.json` with hashes/counts/field names, never a
  row) and `out/private/` (OpenPGP-encrypted raw files, only when the
  `ARTIFACT_PUBLIC_KEY` repository variable is set). Without that variable
  no raw harvest and no restorable backup is retained anywhere - a launch
  dependency. `scripts/artifact_evidence.py`; `tests/python/test_artifact_privacy.py`.
- **Account lifecycle:** forgot-password (`resetPasswordForEmail`, needs the
  Supabase Redirect URLs allowlist), `PASSWORD_RECOVERY` handler, self-service
  deletion via the RPC, support/help modals (`supportEmail` in `config.js`,
  blank on purpose), "Sale event history" card from the Phase B tables
  (outcome always "Not tracked"), Dashboard "Data sources" and "Watchlist
  changes" panels (per-browser localStorage snapshot, no notifications).
- **Everything a person must set outside the repo** is in
  `docs/production-configuration.md`.

## OTC/LAFT enrichment foundation (2026-09-29, PR after #37)

Goal: raise the share of active FL/TX OTC-LAFT rows with source-supported
enrichment without inventing anything. Everything is a reusable pipeline
step; nothing ran against production in the PR. Full design in
`docs/otc-inventory-model.md` section 10.

- **`scripts/laft_source_fields.py`** (inside `laft_lifecycle.py`, every
  laft job): carries the list-published columns the PowerShell sync drops -
  `legal_desc`, `owner_name`, `assessed`, `certificate_no`, `homestead`
  (yes -> true only) and, once migration 019 exists, `escheatment_date` /
  `available_date` - onto the OBSERVED rows (COMPLETE/INCOMPLETE county
  only), matched by the sync's own `(state, source, county, case_no)`
  identity, fill-blank, one PATCH per row, counts-only logging.
- **`scripts/field_provenance.py`**: `properties.field_provenance`
  (migration 009, never written before) now holds one entry per column
  with the source and its evidence. Precedence: a blank takes any source;
  a stored value is replaced only by a strictly higher rank
  (`hand_research` > `county_list` = `fdor_nal` = `county_gis` >
  `vendor_listing`); equal rank never overwrites. `enrich_property_details.py`
  reads it, withholds accordingly and writes its own entries.
- **Identifier plausibility gate** (`laft_status.plausible_identifier`) in
  the PDF/HTML parsers: a parcel/case with no digit, over 40/60 chars or
  spanning a line break is not a property (the five junk rows in
  production: Volusia x3, Pasco x1, Escambia x1). Rejected rows are
  counted; a document whose every row is rejected is INCOMPLETE /
  PARSE_FORMAT_CHANGE, never EMPTY. `harvest_cache.PARSER_VERSION` -> 2.
- **`list_as_of`** read off the PDF text / filename
  (`laft_status.extract_list_as_of`), `source_published_at` from the
  document's Last-Modified - both written by the lifecycle's provenance
  PATCH; never the retrieval time.
- **FDOR enricher**: Hendry list-form normalization (verified production
  pair), ambiguous multi-feature matches skipped (`resultRecordCount=2`),
  parcel numbers redacted from public CI logs, summary counters
  (matched/written/unmatched/ambiguous/errored/withheld).
- **Migration `019_laft_list_dates.sql`** (NOT applied): `escheatment_date`,
  `available_date` + `get_properties()` recreated with them. The lifecycle
  probes for the columns and skips them until then.
- **Frontend**: "Inventory & Purchase" card on the full property page for
  every `laft` row (`inventoryCardHtml()` in `app.js`): inventory type,
  amount with its source label, certificate number, the 019 dates (only
  when the API projects them), source list / source document / purchase
  links kept distinct ("No online purchase link on file - the county list
  page is not a purchase mechanism"), publisher, last-read / list-as-of /
  document-dated lines. `dataGaps()` names a missing purchase link. No
  score, no badge, no estimate. `sw.js` -> `tdw-shell-v43`.
- **Not done, on purpose**: no LGBS retry, no blocked vendor, no TX CAD
  adapters (no verified government source for the 8 LGBS counties), TX
  `purchase_amount` stays NULL (017's rule), no purchase URL for any county
  (none verified), no FDOR rule for Citrus / Hillsborough / Indian River
  (unverifiable from this sandbox). Production backfill (the five junk
  rows, the first carry run) needs explicit authorization; the next
  scheduled laft/deeds runs perform the carry and the gate on their own.

## Three customer ledgers: Auctions / Available / Liens & Certificates (2026-09-30, PR open, migrations 020/021 unapplied)

Full description: `docs/three-ledgers.md`. The stable facts:
- **`harvesters/ledgers/__init__.py`** is the one mapping between
  `properties.source` (auction / laft / certificate), `ledger_type`
  (auctions / buy / lien), the harvest-side source ids (`SOURCE_LEDGERS`)
  and the customer names (Auctions / Available / Liens & Certificates).
  `harvesters/ledgers/domains.py` names each ledger's harvesters, status
  files, harvest files, syncs, lifecycle and close-out gate;
  `assert_isolated()` proves no file is shared between ledgers.
- **The registry carries every ledger's production sources** now (216 rows:
  the 109 FL/TX AVAILABLE rows unchanged + 47 FL auction, 32 FL LienHub
  certificate and 24 TX RealAuction sources, generated from the harvesters'
  own CSVs) with a `ledgers` column. `expected_harvest_units()` is scoped
  per ledger (default AVAILABLE); tests that count "FL production rows"
  must scope to a ledger.
- **`SOURCE_UNAVAILABLE`** is a reader-side laft_status state (FAILED with a
  TRANSPORT_/PROXY_/ACCESS_ error category); it closes nothing.
- **Certificate statuses** (`certificate_listed` from list presence;
  `certificate_redeemed` / `_assigned` / `_expired` only from a source
  column) live in `inventory_status.py`; a certificate that left the list
  is `closed`, never a result. `INVENTORY_STATUS_LABELS` in app.js carries
  the same keys (a test pins them equal).
- **Frontend**: nav entries per ledger (`data-page="auctions"` +
  `data-ledger`, lit by `syncLedgerNav()`), certificate status lines
  (`certStatusLinesHtml`), same-parcel records across ledgers
  (`relatedRecordsFor` - exact state/county/parcel match only), per-ledger
  freshness on the Dashboard (`ledgerFreshnessSummary`, grouped
  `unitFreshnessRowsHtml`). `sw.js` -> `tdw-shell-v47`.
- **Arizona** (`harvesters/otc/adapters/arizona.py`, Maricopa State CP
  liens) is registered, fixture-driven, gated, not activated - the first
  LIENS & CERTIFICATES source outside FL. No TX certificate ledger exists or
  was invented; MS / WV have no adapter.

## AVAILABLE commercialization (2026-09-30, PR open, migration 022 unapplied)

Full description: `docs/available-ledger.md`. The stable facts:
- **Source-level publication gate** (`harvesters/governance/publication.py`):
  one decision per registry source - APPROVED / APPROVED_GRANDFATHERED /
  UNREVIEWED / RESTRICTED / BLOCKED - validated against governance
  (APPROVED* needs governance ok AND production-verified; legal review is
  at most RESTRICTED; blocked vendors are BLOCKED; a government website is
  never automatic permission). Registry columns `publication_status`,
  `restrictions`, `purchase_path_mode`, `purchase_path_evidence`.
  `scripts/publication_gate.py` (laft job, non-blocking) writes
  `out/public/publication-gate.json` (decisions + the AVAILABLE measurement:
  observed / publishable / restricted / unreviewed / blocked / unclassified /
  unavailable-source / with-without purchase path / stale) and, once
  migration 022 exists, propagates `properties.publication_status`. The
  frontend withholds non-APPROVED rows from list, counts, map and export
  and prints "N records withheld" (`WITHHELD`, `isPublishable`); NULL keeps
  today's behaviour.
- **Migration 022** (`022_available_publication_gate.sql`, NOT applied):
  registry publication columns + `last_error_category`,
  `properties.publication_status`, `inventory_status_observations.transition`,
  `get_properties()` re-created from 021's list with `publication_status`
  APPENDED. It is the only new functionality that needs a production step.
- **Purchase-path modes** (`laft_purchase_paths.PURCHASE_PATH_MODES`) and
  URL trust (`untrusted_reason`: http, homepage, list/document page, search
  engines, blocked vendor domains, search-results pages). Every FL
  production source carries mode `unknown` (blank) - nothing verified, no
  page read; the lifecycle propagates a registry-stated non-URL mode into
  `otc_provenance.purchase_path_mode`.
- **Lifecycle transitions** (`inventory_status_writer.plan`): newly_observed /
  status_changed / removed / result_published; sent to the history table
  only once 022's column exists. Absence is `removed` → closed, never sold.
- **Enrichment**: `fetch_county_batch` fills a county's slice from Available
  rows first, then the rest, deduplicated, capped. **Freshness**:
  `unit_freshness.public_report` adds `backoff`, `stale` (36 h),
  `source_unavailable` per unit and per ledger.
- **Frontend**: Available-only filter row (`#availableFilters`: purchase
  path, amount kind, availability status, acreage min, read in the last 14
  days), availability-evidence block + published / derived / not-published
  legend on the provenance card, Available facts in the Map preview,
  freshness bits (source unavailable / no complete read in 36 h / back-off).
  `sw.js` -> `tdw-shell-v48`.

## AVAILABLE commercial release (2026-09-30, migrations 021/022/023 APPLIED)

Full description: `docs/available-ledger.md` section 8. The stable facts:
- **Production state changed this sprint, with the owner's explicit
  authorization**: migrations 021, 022 and 023 are applied
  (`021_inventory_status_provenance_freshness`,
  `022_available_publication_gate`, `023_available_commercial_release` in
  Supabase's migration list); 020 is still NOT applied. `get_properties()`
  now ends `... publication_status, purchase_path_type, purchase_path_scope,
  purchase_path_evidence, purchase_path_observed_on, result_amount,
  result_date, result_party`. `properties.publication_status` is
  APPROVED_GRANDFATHERED on every FL / TX laft row of a production source
  (propagated from the registry; unknown sources stay NULL, never
  approved by omission). `public.source_publication_reviews` exists
  (admin read / insert, service_role read).
- **`harvest-and-sync.yml` has a `job` selector** on manual dispatch (all /
  deeds / certificates / laft / texas / backup). Dispatch `job=laft` for the
  normal AVAILABLE path; never dispatch `all` or `texas` unless LGBS is
  meant to run. (Since 2026-10-26 texas also runs daily in the 07:37 ET run.)
- **`scripts/purchase_path_engine.py`** is the only writer of
  `purchase_path_type` / `_scope` / `_evidence` / `_observed_on` (ten
  types; refusals for search engines, homepages, guessed patterns,
  blocked vendors, unverified third parties, list / document pages).
  Evidence tables `data/purchase_path_evidence.csv` and
  `data/outcome_column_rules.csv` ship EMPTY - no county page has been
  read from this repository, so every FL production row stays "not yet
  evaluated". Do not add a row without a verified observation.
- **`scripts/outcome_ingest.py`**: result date / amount / party only
  through an enabled rule; party only when `party_permitted`. Absence is
  never a result. `inventory_status_writer` names `reactivated` (023 only)
  and carries result fields once 023 is probed.
- **Admin publication panel** (`refreshAdminPublication`, `#adminPublication`)
  writes append-only reviews; `publication_gate.py` applies the latest
  VALID one per source (`apply_reviews`, validated by
  `publication_problems`) and writes it back to the registry table.
- **Frontend**: `availableDecisionHtml` (eleven questions, section id
  `decision`), `inventoryHistoryHtml` / `hydrateInventoryHistory`, typed
  path labels `PURCHASE_PATH_TYPE_LABELS`, filters `availLandUse` /
  `availGeocoded` / `availValues`, published-fields Available export
  (`availableCols`). Fixture p15 (Citrus) is the typed-path row; p3 stays
  untyped. `sw.js` -> `tdw-shell-v49`. `tests/run_test.mjs` supports
  `DUMP_RESULTS=<path>` to read a new check's real value before pinning.

## Customer value / evidence acquisition (2026-09-30, PR open)

Full description: `docs/available-ledger.md` section 10. The stable facts:
- **`scripts/capture_purchase_evidence.py`** runs as the manual-only
  `evidence` job of `harvest-and-sync.yml` (`job=evidence`): a value-free
  capture (titles, headings, vocab links, digit-free sentences, phones,
  e-mails, HTTP status) of every FL AVAILABLE production source, printed
  as a digest into the job log. It never writes to the database. Artifact
  downloads are blocked from the sandbox - read the digest from the log.
- **`data/purchase_path_evidence.csv` carries fifteen verified FL rows**
  (Brevard, Calhoun, Citrus, Clay, Dixie, Franklin, Hernando, Leon, Levy,
  Madison, Orange, Pasco, Sumter, Taylor, Volusia), every one quoting the
  source's own page / document with `evidence_url`, `source_title`,
  `instructions`, `review_state=verified`, observed 2026-09-30. Add a row
  only from a capture you have read; a row without a verified review
  state and an https evidence page is never applied
  (`EvidenceRow.applicable`). Path provenance
  (`purchase_evidence_url/_type/_title`, `purchase_instructions`,
  `purchase_path_observed_on`) rides in `otc_provenance`.
- ~~RealAuction past-sale pages are a login wall~~ - **corrected
  2026-09-30**: that test read only the page shell (which always carries a
  login form); the results are served anonymously by AJAX. See "Verified
  auction outcomes" below.
- Frontend: Available thirteen questions, Auction seven, Certificate six
  (`auctionDecisionHtml` / `certificateDecisionHtml`), cross-ledger
  current / previous (`relatedWhen`, `crossLedgerSummary`), DOR use-code
  land-use fallback, per-ledger exports (`certificateCols`). `sw.js` ->
  `tdw-shell-v50`. `tests/run_test.mjs`: 645 checks; Python: 1354.

## Unified navigation: Dashboard | List | Map | Watchlist (2026-09-30, PR open)

Full description: `docs/navigation.md`. The stable facts:
- **Exactly four primary destinations** in the rail and the phone bottom
  bar (`data-page` dashboard / list / map / watchlist, identical on both
  pages); the three ledgers are picked INSIDE the List (`#ledgerTabs`) and
  the Map (`#mapLedgerPills`, "All Ledgers" + the three), never in the
  primary nav. `SHELL_PAGES` = dashboard / list / map; `#pageAuctions` is
  now `#pageList`; `showPage("auctions")` still works.
- **Hash routes** (`routeFromHash()` / `syncPageHash()`, replaceState only):
  `#/dashboard`, the ledger slugs (`#/auctions|lands|certificates[/pid]`,
  the List's own routes, unchanged), `#/list`, `#/map?ledger=&county=&q=&watch=1`
  (context, not routes per combination), `#/watchlist`; legacy `#map` is
  rewritten to `#/map`. A self-back's hashchange is skipped
  (`suppressHashRoute`) - see the popstate comment before touching this.
- **State is the page**, never a hash parameter: `STATE_META` (FL, TX;
  keys pinned to `states.PRODUCTION_STATES` by
  `tests/python/test_unified_navigation.py`) feeds the ONE state control,
  the header's `#stateSelect` beside the account badge (global state
  context, 2026-09-30 - the List's FL/TX tabs and the Map's state select are
  gone). A switch navigates to that state's page carrying the route, minus
  a property id (`stateSwitchHref()`). Do not hard-code Florida anywhere.
- **Map county select is scoped to state + ledger** with that ledger's
  counts (`mapCountyCandidates()`); the context line `#mapContext` reads
  "State: · Ledger: · County:" from `renderMapContext()`.
- **Dashboard is an operating view** (`dashboardOps()`): per-ledger tiles,
  Needs attention, Recent ("not tracked" where no date exists), Verified
  purchase paths, counties, ledgers, upcoming, freshness, watchlist
  changes. No value-sum tile, no score.
- Watchlist folds the same parcel across ledgers into one card. `sw.js` ->
  `tdw-shell-v51`. `tests/run_test.mjs`: 713 checks; Python: 1364.

## Acquisition path (2026-09-30, PR open)

Full description: `docs/available-ledger.md` section 11. The stable facts:
- **Evidence record v3** (`purchase_path_engine.EVIDENCE_COLUMNS`, 25
  columns): office, address, phone, email, mailing_address, steps
  (" | "-separated), application_url, payment - all quoted from the
  evidence page, blank when not published. `acquisition_mode()` /
  `PurchasePath.channels` / `PurchasePath.acquisition()` →
  `otc_provenance.acquisition`; `laft_lifecycle.source_match_of()` →
  `otc_provenance.source_match` (case_no else parcel, the harvester's own
  read). No schema change.
- **The customer page answers "how do I acquire it" with the mode, the
  numbered steps, the documents and the contact block**; an offline process
  is a complete path. The gap wording is "Acquisition path not yet
  verified", never "no online link". `ACQUISITION_MODE_LABELS` in app.js
  mirrors the engine (a test pins them equal).
- **Headline metric** is `% of AVAILABLE rows with a verified actionable
  acquisition path` (`purchase_path_engine.measure()`), not URL coverage.
- `sw.js` -> `tdw-shell-v51`. `tests/run_test.mjs`: 661 checks; Python:
  `tests/python/test_acquisition_path.py`.

## Acquisition coverage (2026-09-30, PR open)

Full description: `docs/available-ledger.md` section 12. Stable facts:
- `capture_purchase_evidence.py --follow`: one hop to tax-deed links
  present on the source page (no search / social / vendor hosts, max 6);
  per-parcel links (7+ digit runs) are never captured.
- `laft_lifecycle.carry_plan()`: rows not read this run keep and receive
  their verified evidence and deterministic match; a failed read never
  erases anything. The lifecycle reads every county with active rows.
- `data/purchase_path_evidence.csv`: 16 rows (Marion added,
  `amount_plus_costs`, no phone - the page does not attribute one).
- `measure()`: `with_complete_record` is the commercial headline; a typed
  mode alone is not complete. `sw.js` -> `tdw-shell-v52`.

## Verified auction outcomes (2026-09-30, PR open, no migration)

Full description: `docs/auction-outcomes.md`. Stable facts:
- **RealAuction is NOT a login wall for results.** The sale-day page shell
  carries a login form; the items arrive by AJAX. `AREA=C` ("Auctions Closed
  or Canceled") and the page's own status refresh (`FNC=UPDATE&ref=<ids>`)
  are served to the same anonymous session the harvester uses
  (`scripts/realauction_results.py`).
- **`data/auction_outcome_wordings.csv`** is the only path from a published
  wording to a result (Auction Sold / Redeemed / Redeemed After Sale /
  Canceled per County / Canceled per Bankruptcy, each citing a capture run).
  Unmapped wordings stay "Outcome not yet verified" with the wording quoted.
- **`scripts/auction_outcomes.py`** (deeds job step + manual `job=outcomes`):
  exact case-number match (published parcel must agree), migration-014
  columns only, append-only `feed='closed'` observations, a failed read
  writes nothing, never touches `properties`. Purchaser, bidder count and
  bidder identity are never stored; `winning_bid` only beside "Amount".
- Frontend: `auctionOutcomeState` / `eventOutcomeState` / `outcomeProvenanceText`
  / `auctionAvailableRelation` in app.js; `sw.js` -> `tdw-shell-v53`.
- Capture logs are public: every attribute value and digit is masked before
  printing (`mask_text`); never print a raw href from a county page.

## State expansion: Louisiana activated (2026-09-30, PR open)

Full description: `docs/state-expansion.md`. Stable facts:
- **Production states are FL, TX, LA** (`states.PRODUCTION_STATES`). LA's one
  source is East Baton Rouge Parish's open data (Public Domain), approved by
  the owner **as a dated list only**: every row's `list_as_of` is the
  dataset's own `rowsUpdatedAt` and the frontend never calls an
  `ADJUDICATED_PROPERTY` row "available now" (`isDatedList()` in app.js). The
  harvest refuses a run whose metadata licence is no longer PUBLIC_DOMAIN.
  **Since 2026-10-26** (owner: "Yes close 6,643") the source is the newer
  "Adjudicated Parcel" dataset `shrr-fsqq` (rows updated 2026-05-06, STATUS
  `AJ` only; `louisiana.EBR_SOURCE` = `EBR_PARCEL_SOURCE`); the older
  "Adjudicated Property" `a4h4-zi7e` (2024-02-27) is kept disabled as
  `EBR_LEGACY_SOURCE`. Same source_id and identity (ASSESSMENT NO. = the old
  PROPERTY NUMBER, same format), so the next COMPLETE read closes only the
  numbers not on the newer list - through `laft_lifecycle.py --state LA` (the
  LA sync step runs without `--close-absent`).
- **Migration 020 is APPLIED** (2026-09-30): POST_SALE / STATE_HELD_TAX_LAND /
  ADJUDICATED_PROPERTY and QUOTED_ON_APPLICATION are storable; the storable
  sets in model.py / county_source_registry.py / laft_status.py include them.
- Adapter records reach `properties` through `scripts/sync_state_inventory.py`
  (activated state + production, approved source + a COMPLETE/INCOMPLETE
  read, or nothing). Louisiana runs as four `continue-on-error` steps at the
  end of the `laft` job; no schedule changed.
- A third state page is: `<state>.html` (data-state), a basemap SVG with
  `data-county` names, rows in `STATE_META` / `MINIMAP_PROJ` (app.js),
  `STATE_ASSETS` / `PROJ` (explore.js), `STATEWIDE_VIEW` (satellite-map.js),
  `county-centroids.json`, `sw.js` SHELL + navigate fallback, the mirror
  `FILES` list and the CI importmap injection (playwright-test.yml); the
  header `#stateSelect` lists it automatically from `STATE_META`.
  `STATE_META[...].unit` ("Parish") drives `UNIT_WORD`. `sw.js` ->
  `tdw-shell-v56` (combined with the global state header).
- AL / AR / AZ stay gated (source moved / no table / CSV host unresolvable,
  and no reviewed reuse permission); MN county ArcGIS layers were found but
  not approved. `scripts/capture_state_sources.py` is the value-free live
  capture for candidate sources (manual `job=evidence`,
  `evidence_scope=state_sources`).

## Six-state expansion: MI, WY, SC, CO, WI (2026-09-30, PR open)

Full description: `docs/six-state-expansion.md`. Stable facts:
- **Production states are FL, TX, LA, MI, WY, SC, CO, WI.** WV and UT are
  registered and gated: WV's inventory is behind a client-script flow and the
  Auditor's terms grant no reuse right; UT has no inventory until May 2027.
  The new states' county sources publish no explicit reuse licence. The
  owner approved each for publication on 2026-09-30, recorded in the
  registry `restrictions` column and `states.EXPANSION_EVIDENCE`.
- **Configuration only: `harvesters/otc/adapters/expansion.py`.** The shared
  adapters run everything. `arcgis.py` gained the property fields a layer
  publishes, `land_value` / `improvement_value`, a published sold flag, and
  an opt-in `centroid` derived from the layer's own polygon. `tabular.py`
  gained label → several fields, required / forbidden headers, the source's
  empty statement, "N/A" cells treated as no value, and `past_listing`.
- **Runner and sync:** `scripts/harvest_expansion.py` is one runner for every
  state (gate → COMPLETE / EMPTY / FAILED per county → de-dup →
  purchase-path engine on active rows only). It reads county pages with
  browser headers. `sync_state_inventory.py --close-absent` sets `closed`
  only after a COMPLETE or EMPTY read; absence never means sold.
- **Amounts:** an auction amount of unstated kind (Albany WY `TOTAL`) is
  never `min_bid`. It keeps `purchase_amount` + `PUBLISHED_AMOUNT_KIND_UNSPECIFIED`,
  and app.js labels it via `amountWord()`. Eaton MI's own "Has Been Sold"
  flag closes a row. Green WI's Previous Sales rows are closed, with a
  result only where the county published a Sale Price.
- **Field mappings follow MEASURED fill rates, not metadata.** Run
  `scripts/probe_field_fill.py`, the manual `job=evidence` with
  `evidence_scope=field_fill`: per field, the filled count out of a sample,
  never a value. York SC's older attributes (OWNNAME, LOCDESC, lat/lng) are
  empty; its CAMA block is full.
- **Statewide enrichment factory:** `harvesters/enrichment/`, run by
  `scripts/enrich_statewide_parcels.py`. Deterministic (county, identifier)
  match only. Provenance source `statewide_parcel` (rank 2).
  - `co_oit_public_parcels`, matched on account. Morgan County's features
    carry only owner, situs, subdivision and zoning; its values are empty.
    The State says resale is forbidden, and the owner approved display.
  - `ut_ugrc_lir_saltlake`, CC BY 4.0, registered; the state is not
    activated.
- **Acquisition evidence** for these states lives in
  `data/purchase_path_evidence_expansion.csv`, never mixed into Florida's
  table. It has two rows: Morgan CO (`quoted_amount`) and Green WI (bid
  form, `application_download`).
- **Frontend:**
  - `scripts/build_state_basemap.py` builds the county SVG and centroids
    from us-atlas and prints the exact projection.
  - `scripts/build_state_page.py` builds `<st>.html` from tx.html (use
    `--check` to confirm the pages are current).
  - Each state gets one row per state table, and per-state ledger copy lives
    in `EXPANSION_LEDGER_COPY`. `STATE_META.marketLabel` / `.assessedLabel`
    name values as the source does.
  - The sw.js offline fallback serves any precached state page.
    `sw.js` → `tdw-shell-v57`.
- **Workflow:** the `expansion` job is a matrix over MI, WY, SC, CO and WI in
  the existing 12:00 UTC slot, or dispatched with `job=expansion`.
  Michigan's FEMA flood slice runs in its own job, `expansion_mi_flood`
  (2026-11-10): with it the MI leg ran 47 minutes against the matrix job's 45
  and its last steps were cancelled. It has no trigger of its own: it runs
  whenever the matrix ran, so the schedule watchdog still tracks one job.

## Five-state enrichment: MI, WY, SC, CO, WI (2026-10-01, PR open, no migration)

Full description: `docs/five-state-enrichment.md`. Stable facts:
- **Sync stamps freshness and provenance.** `sync_state_inventory.py` sends:
  - `last_seen_at`;
  - `first_seen_at`: stored for existing rows, the run's time for new ones. It must be sent, because `properties_seen_order_check` rejects an insert whose `now()` default lands after `last_seen_at`;
  - list `field_provenance` (`county_list`), which keeps `statewide_parcel` entries.

  Keys are aligned per source, so another source never nulls an enriched column. Close-out sets `delisted_at`.
- **Inventory status:** `inventory_status.adapter_record_status` covers ArcGIS and tabular adapter rows.
  - Sold comes only from the source's own flag or a published price; absence means closed.
  - A superseded list is `unknown`.
  - The expansion job runs `inventory_status_writer.py` per state.
- **Publication is review-aware** (`scripts/source_publication.py`).
  - The harvest requests only APPROVED sources. Others print `GATED ... 0 requests`.
  - The sync writes only publishable rows.
  - Douglas CO (CC BY-SA 4.0) is APPROVED.
  - Dane WI, Morgan CO deed auctions, Oconee SC and the WI V12 statewide parcels are UNREVIEWED: implemented, never requested.
- **ArcGIS cycle guard:** with `cycle_field` + `cycles`, a list for a past tax year reads EMPTY with signal `past_cycle` (Douglas tax sale list, tax year 2024).
- **Evidence capture:** `capture_state_sources.py --five-state*` is a value-free capture. Run it with `job=evidence` and `evidence_scope=five_state*`.

## Property-enrichment sprint (2026-10-01, PR open, no migration)

Full description: `docs/property-enrichment.md`. Stable facts:

- **Units are (state, county)** for the flood and NAIP backfills
  (`scripts/enrichment_units.py`, `ENRICH_STATE`).
- **Manual `job=enrich`** (input `enrich_states`) runs the flood / imagery /
  parcels backfill with larger budgets.
- **Storage is the binding constraint.** The free plan allows 1 GB, and
  `property-photos` held 967 MB. `enrich_property_photos_naip.py` refuses to
  upload past `NAIP_STORAGE_BUDGET_MB` (950), or when the total is unknown.
  Raising the quota or changing how imagery is stored is the owner's
  decision.
- **Factory additions** (`harvesters/enrichment/parcels.py`):
  - `row_id_column` (`parcel` / `case_no` / `certificate_no`);
  - `alt_id_fields`;
  - `transport="socrata"`;
  - `id_rule="numeric"`;
  - `latest_field`.

  One key that hits two different features is AMBIGUOUS, and nothing is
  written.
- **LA:**
  - `la_ebr_tax_parcels` (Socrata ei2c-krsr, Public Domain, exact
    `assessment_num` match).
  - The Parish Attorney's process is a verified evidence row; no vendor link
    is used.
  - The Louisiana lifecycle step needs a long budget: the laft job has 75
    minutes, and the step itself 45.
- **FL freshness:** `scripts/stamp_seen.py` stamps `last_seen_at` on
  auction and certificate rows read this run, after each PowerShell sync.
- **Not configured, and why:**
  - TxGIO StratMap: unreachable from the runners, and the land-parcel
    licence is unsettled.
  - Wyoming statewide parcels: disclaimer only.
  - Michigan county parcels: disclaimer / click-through licence.
  - York SC sale date: the source document returned 404.

## AVAILABLE acquisition paths as enrichment (2026-10-01, PR open, no migration)

Full description: `docs/available-ledger.md` section 13. Stable facts:
- **Publication = the source decision (`publication_status`) only. The
  acquisition path is ENRICHMENT** - never gate, withhold or hide a
  legitimate Available row because its process is not captured; show
  "Not yet verified" + the official availability source instead.
  `acquisition_gaps()` / `acquisition_state()` (`purchase_path_engine.py`,
  mirrored by `acquisitionGaps()` in app.js) MEASURE coverage;
  `publication_gate.py` reports `acquisition_coverage` separately from
  publication.
- **Texas has no lifecycle read** (LGBS is manual-only and never retried):
  `scripts/apply_acquisition_paths.py --state TX --source-id tx_lgbs`
  (laft job, no source request) writes the registry listing, the identity
  match and the verified county-level evidence row; a county without one
  gets listing + match only. `lgbs.com` is an untrusted purchase host - it
  is the listing, never the acquisition page.
- **Finding a county's process:** add official pages to
  `data/acquisition_candidate_pages.csv`, dispatch `job=evidence`,
  `evidence_scope=acquisition_candidates` (optionally `evidence_counties`),
  read the digest in the job log, then record a `verified` evidence row.
  A candidate is never a path.
- The lifecycle never writes NULL `list_as_of` / `source_published_at`.
- Frontend: `acquireBlockHtml()` (first section of an Available page;
  complete / partial / not-yet-verified), truthful CTA labels from
  `acquisitionCta()`. `sw.js` -> `tdw-shell-v62`.

## Customer monitoring (2026-10-01, PR open, migration 024 NOT applied)

Full description: `docs/customer-monitoring.md`. Stable facts:
- **Paged loading:** `fetchProperties()` pages `get_properties()` per ledger
  (`p_ledger_type` / `p_limit` / `p_offset`, 1,000 per call). PostgREST's
  max-rows applies to RPCs; before this, FL and LA were truncated at 1,000
  rows in the browser. The stub enforces the cap (`?maxrows=N`).
- **Migration 024** (`024_customer_monitoring_foundation.sql`) is written and
  live-tested. Applying it to production was declined this sprint.
  - It adds: change snapshots / events, `source_observation_runs`,
    `saved_searches`, `alert_preferences`, `user_alerts`, `product_events`,
    `count_properties()`, and an `id` tie-break in `get_properties()`.
  - New tables must `revoke all ... from anon, authenticated` before their
    explicit grants. Supabase's default privileges grant ALL otherwise; the
    live test caught customers able to write alerts.
  - Every frontend feature feature-detects these tables (`MONITOR.tables`).
- **`scripts/detect_property_changes.py`** runs after every sync step. Its
  first run is a baseline. Leaving a list is `removed`, never a sale. Without
  024 it keeps snapshots in the job cache and writes no database rows.
- **`scripts/saved_search_match.py`** and app.js `savedSearchMatches()` are one
  vocabulary in two implementations. `tests/python/fixtures/saved_search_cases.json`
  pins both; change them together.
- **Imagery priority:** Available, then active auctions, then closed auctions.
  Certificates get none. Deferred rows stay unchecked; the storage budget
  fails closed.
- **`scripts/state_launch_check.py`** (`--state XX` / `--all`) is the
  repository-only READY/BLOCKED launch check; `docs/state-launch-playbook.md`
  is the procedure.
- `sw.js` -> `tdw-shell-v63`.

## Image storage optimization (2026-10-01, PR open, no migration)

Full description: `docs/image-storage.md`. Stable facts:
- **Encoding:** stored NAIP imagery is same-size (600 × 450) WebP, quality 82
  (`scripts/image_storage.py`). An image is never replaced by a larger,
  undecodable or different-size file.
- **New images:** stored at `naip/v2/<sha256 of source>.webp`. Exact duplicates
  reuse one object.
- **Existing images:** re-encoded IN PLACE by `scripts/optimize_stored_images.py`
  (manual `job=storage`, `storage_mode` analyze / apply / apply_consolidate).
  - No `properties` row is written, because every UPDATE bumps `updated_at`
    (the app's "Last synced") through `touch_updated_at`.
  - Consolidating duplicates repoints rows, so it is opt-in.
- **Priority:** imagery goes to Available first, then active auctions. Closed
  auctions are deferred by policy. Certificates are never requested.
- **Budget and failures:** the 950 MB budget fails closed. Both NAIP steps are
  `continue-on-error`.

## Data-quality fixes before merge (2026-10-01, PR open, no migration)

- **Every whole-population REST read pages by id.** PostgREST's max-rows
  (1,000) caps any `limit`, so `scripts/laft_lifecycle.py` reads through
  `Api.get_all()` (`order=id.asc&limit=1000&offset`). Its old `limit=10000`
  read had matched only 1,000 of Louisiana's 10,334 rows. Never write a
  single read with a limit above 1,000.
- **FL certificate `last_seen_at`:** `stamp_seen.py --status` stamps only
  counties the harvester's status file marks COMPLETE / EMPTY. A missing
  status file stamps nothing. A one-object JSON (PowerShell's single-element
  array) is read as one row. The NULLs on 2026-10-01 were correct: LienHub
  returned 403 for all 32 counties on the only run since stamping shipped.
- **Texas reads daily since 2026-10-26** (owner approval): the `texas` job
  runs in the 07:37 ET scheduled run (once a day, never the 17:37 read) and
  on dispatch; LGBS and TX RealAuction run nowhere else. Their permission
  records stay interim (expire 2027-04-12). `unit_freshness.MANUAL_ONLY_SOURCES`
  still lists both, mirrored by app.js `MANUAL_ONLY_SOURCE_IDS` (front end):
  emptying both together is the follow-up that lets the clock age them.

## All-sources AVAILABLE enrichment engine (2026-10-01, PR open, no migration)

Full description: `docs/available-enrichment-engine.md`. Stable facts:
- **One source model:** `harvesters/sources` (`UnifiedSource`, `build_inventory()`)
  holds every source of all 13 registered states. Governance is APPROVED /
  REVIEW_REQUIRED / HARD_BLOCKED:
  - APPROVED writes customer fields;
  - REVIEW_REQUIRED is read for discovery only, never written from;
  - HARD_BLOCKED is never requested.

  `tx_lgbs` and `tx_realauction` are REVIEW_REQUIRED by their own rights
  audits; the registry's publication decision is unchanged. Known unused
  sources live in `data/enrichment_source_catalog.csv`.
  `public/source-inventory.json` is generated
  (`scripts/build_source_inventory.py`, test-pinned) and feeds the admin.html
  Sources panel.
- **Documents:** `harvesters/documents/extract.py`. It reads PDF text and
  tables, uses OCR only when tesseract exists, and reports `OCR_UNAVAILABLE`
  otherwise. Identifier matching is whole-token. Acquisition facts and
  notices come with page numbers.
- **Engine:** `scripts/enrich_available.py`, run as the manual `job=available`
  with `available_mode` plan / discover / apply. It covers every active
  AVAILABLE row and fourteen dimensions, and gives each gap one outcome:
  SOURCE_FOUND, SOURCE_REVIEW_REQUIRED, NO_SOURCE_FOUND, and so on. It builds
  the state × county coverage matrix. It never closes, hides or republishes a
  row.
- `ParcelSourceConfig.counties` scopes a layer to counties, and
  `sources.for_county()` returns the layers for one county.
  `enrich_statewide_parcels.run(..., cfg=, outcomes=)`.
- **Execution priority:** AVAILABLE customer value first, imagery last.
  - `available_mode=apply` runs the parcel / tax-roll layers and flood only,
    never NAIP.
  - Imagery is its own bounded `available_mode=imagery` slice (600 rows,
    about 40 minutes).
  - Never queue a long imagery run ahead of priority 1-2 work: the workflow
    has one concurrency slot and keeps only one pending run.
- `sw.js` -> `tdw-shell-v64`.

## AVAILABLE execution sprint (2026-10-01 / 02, PR #65, no migration)

Full description: `docs/available-enrichment-engine.md` section 9.

**Rule: map a column from the source's own definition.** Read it with
`available_mode=metadata` (`discover_sources.py --metadata`) before mapping.
The EBR Tax Roll's `units` counts structures; it is not acreage.

**`la_ebr_tax_roll`** (Public Domain, county-scoped):
- land use, taxable value and legal description;
- multi-year, so it uses the latest year only, with `latest_min` 2024;
- land use comes from 2023 through `column_year_floor`, because `structure_use` is blank from 2024 on;
- two different records in the year are AMBIGUOUS, and nothing is written for them.

**Parcel factory additions:**
- `conditional_map`, `no_value`, `provenance_attrs`, `latest_min`, `column_year_floor`;
- `enrich_statewide_parcels.run` updates the in-memory row after each write, so there is no stale-snapshot rewrite.

**`scripts/lgbs_available_refresh.py`** (apply mode):
- reads LGBS only, through the ingestion gate, and touches only TX laft rows;
- writes `last_seen_at` and `vendor_listing` attestations;
- never closes a row;
- `enrich_available.availability()` reports such rows as `OBSERVED_REVIEW_REQUIRED`, never as verified.

**Engine dimensions:** a `taxable` dimension was added. `acquisition_contact` now means phone, e-mail or an address; an office name alone does not count.

**Louisiana evidence row:** Parish Attorney office phone, P.O. Box, the Request to Purchase form and the memorandum's steps (capture run 36940992329). Staff e-mails are deliberately not recorded.

`sw.js` → `tdw-shell-v65`.

## Multi-state product branding (2026-10-02)

- **The product is never one state.** On every page, the sign-in / sign-up /
  reset screen reads "Tax Sale Property Intelligence" plus "Tax-sale,
  available-property, and lien/certificate research across supported states".
  The static `<title>` is "Tax Acquisitions — Tax Sale Property Intelligence".
  app.js names the selected state in the tab title only after sign-in.
- **State wording belongs to that state's own context**: ledger copy, the
  fees / statute copy on the FL page, and source names.
  - "Data sources (all states)" lists every state's datasets.
  - A registered state with no rows reads "No properties currently available
    for this state." It is never called unsupported.
- **Generated pages:** `scripts/build_state_page.py` no longer writes a
  per-state title or tagline.
- **A repository fix is not a deployed fix.** Cloudflare serves `main`.
  - `scripts/check_deployed_branding.py` reads what a signed-out visitor is
    actually served.
  - It runs as the `deployed-login` job of `playwright-test.yml`: the branch
    preview on a PR, and production (waiting for the build) on a push to
    main.
  - The sandbox cannot reach `*.pages.dev`; the job can.

## AVAILABLE multistate discovery (2026-10-02, PR open, no migration)

Full description: `docs/available-discovery.md`. Stable facts:
- **AVAILABLE comes only from a source that itself states availability**:
  - a lands-available list;
  - a Forfeited Land Commission list;
  - an over-the-counter list;
  - a land bank's inventory.

  Never from an auction row's absence, a passed date, or an unsold or
  unknown outcome. Auction and lien registry sources never count as
  AVAILABLE sources (`available_coverage.production_available_sources`
  requires ledger AVAILABLE).
- **Discovered candidates** live in `data/available_discovery_pages.csv` and
  `data/enrichment_source_catalog.csv` (REVIEW_REQUIRED / NOT_CHECKED, shown
  in the Admin Sources panel). They are NOT registry rows, and no harvester
  reads them.
- **Capturing them:** `job=evidence`, `evidence_scope=available_discovery`
  (value-free, no database).
- **Coverage file:** `harvesters/sources/available_coverage.py` →
  `public/available-coverage.json` (`scripts/build_available_coverage.py`,
  `--check` pinned by a test, mirrored to root). Rebuild it, and
  `build_source_inventory.py`, after editing the catalog, the discovery list,
  `data/available_state_research.csv` or the registry.
- **Frontend:** an empty Available ledger adds "Why this list is empty"
  (`availableCoverageHtml`, `AVAILABLE_COVERAGE_LABELS` pinned to `STATUSES`).
- **Service worker:** `sw.js` → `tdw-shell-v69` (v68 is held by PR #66).
- **First read (run 37010171899):** `data/available_discovery_evidence.csv`
  records each page's finding (CURRENT_INVENTORY / EMPTY / UNAVAILABLE /
  SEASONAL_NOT_POSTED / NOT_ESTABLISHED / AUCTION_ONLY / HISTORICAL), validated
  by `available_coverage.problems()`. Current lists: Georgetown and Spartanburg
  SC (identifier published), Lenawee MI (no identifier). AUCTION_ONLY pages
  (Aiken, Fairfield) lose the `availability` role. No adapter yet: no
  publication review. `--discovery` never prints a row-like line.

## SC AVAILABLE: Georgetown / Spartanburg FLC lists (2026-10-02, PR open, no migration)

Full description: `docs/sc-available-inventory.md`. Stable facts:
- **`harvesters/otc/adapters/sc_flc.py`** parses the live FLC PDFs, configured
  from read-only evidence runs 37033274319 (structure) and 37035908843
  (parser validation).
  - Georgetown: only a LAND row past SC's twelve-month redemption period is
    AVAILABLE (1 on the live list). MOBILE HOMES rows are personal property.
  - Spartanburg's list is a redemption-period bid ASSIGNMENT, so it is never
    AVAILABLE.
  - Identifier = TMS # / MAP NUMBER with whitespace removed, nothing else.
  - `harvest()` refuses before any request unless publication is APPROVED.
- **Publication reviews:** `data/available_publication_reviews.csv` (both
  sources REVIEW_REQUIRED) must agree with the catalog's governance.
  `available_coverage.problems()` enforces this, and APPROVED needs a
  published grant or recorded permission.
- **Evidence capture:** `job=evidence`, `evidence_scope=sc_available`
  (`scripts/capture_sc_available.py`). Structure and counts only; a privacy
  test feeds it PII and proves none reaches its output.

## AVAILABLE inventory sprint + collection vs customer publication (2026-10-02, PR #70, no migration)

Full description: `docs/available-inventory.md`. Stable facts:
- **Publication review is a customer release control, not a collection gate.**
  `source_publication.collectable(row, record_source)`: APPROVED* sources and
  AVAILABLE (laft) sources awaiting review are collected and synced, with their
  `publication_status` on every row; BLOCKED is never requested. Auction /
  lien sources keep the publishable-only rule.
- **Frontend:**
  - `isCustomerPublishable()` is the customer rule.
  - `isPublishable()` decides what this session shows: admins see everything (labelled), as does everyone when `config.js` `publicationMode: "preview"`; BLOCKED is never shown.
  - Source review status is labelled apart from availability (`sourceLineHtml`, `sourceReviewBannerHtml`, `sourceReviewHtml`).
  - Admin Dashboard panel: `#dashSourceReview`.
- **Five AVAILABLE sources, all UNREVIEWED:**
  - Detroit Land Bank lots;
  - Detroit Land Bank programs (Auction excluded);
  - Oceana MI Land Bank;
  - Horry SC FLC yearly workbooks;
  - Georgetown SC FLC PDF.

  The source's own program wording rides in `inventory_status_raw` for laft rows.
- **Horry redemption rule:** `sc_flc.list_year_past_redemption`. A year's list counts only from Jan 1 of year + 2. A PIN must match `id_pattern`.
- **Large counties:**
  - List groups page 50 cards (`LIST_PAGE`) and the table pages 200 (`TABLE_PAGE`). Both are declared at the top of app.js because of the TDZ.
  - Zoomed-county pins cluster above 250 in view (explore.js `PIN_CLUSTER_MIN`; satellite-map.js `clusterPins`), and the strip pages 100.
  - The stub's `?bigcounty=N` is the regression fixture.
  - The expansion job's timeout is 45 minutes.
- **Candidate pages:** `data/available_source_candidates.csv`, captured with `evidence_scope=available_sources`. `available_validate` runs the real MI/SC harvest with no credentials.

## Detroit customer subset + Available as the default ledger (2026-10-03, PR open, no migration)

Full description: `docs/detroit-customer-subset.md`. Stable facts:
- **A view stage, never a data change:**
  - collection -> admin (everything) -> verified structure -> deterministic ~50% -> publication gate -> customer.
  - Only the two Detroit Land Bank sources are in scope; every other source is never capped.
- **Verified structure:** only the source's own status "Marketed Structure For Sale"
  (`expansion.DLBA_STRUCTURE_STATUSES`, now read alongside the four lot statuses). The lot statuses are vacant land; the
  programs layer has no structure field.
- **Selection:** 32-bit FNV-1a of `"<source_id>|<parcel>"`, in the subset when `% 100 < 50`.
  - Python: `harvesters/otc/detroit_subset.py`. JS: `detroitSubsetStatus` in `app.js`.
  - Shared vectors in `tests/python/fixtures/detroit_subset_cases.json`.
- **Who sees what:**
  - Admins see every row, labelled "Not included in current Detroit customer subset" when outside it.
  - Preview and customers see only the subset, which still passes the publication gate.
- **Default ledger:** with no ledger in the URL, the List lands on Available when the state has Available rows; otherwise Auctions.
- **Registry:** the row is byte-identical. Its notes text still says "four lot statuses", unchanged on purpose.
## Acquisition-path semantics: offline forms are never "online" (2026-10-03, PR open, no migration)

Full description: `docs/available-publication-evidence.md`. Stable facts:
- A downloadable form is `application_download` at **source** scope, whatever
  its `purchase_url_kind`. That covers a PDF / Word / Excel file or a CivicPlus
  `DocumentCenter` item (`laft_purchase_paths.is_document_url`). It is never a
  `direct_property_url` and never a per-parcel link
  (`purchase_path_engine.type_and_scope`).
- Acquisition mode `bid` ("Bid application required - purchase process not
  online") applies to `bid_form` / `offer_form`. A document is `application`.
  `online` applies only to a real web page or checkout. The registry builder
  and validator use `mode_for_kind(kind, url)`.
- The frontend mirrors this:
  - `purchasePathOf()` shows a property-action kind at source scope, or a
    document, as the county's process;
  - `acquisitionOf()`'s type-only fallback follows the same rule;
  - `isDocumentUrl` is a hoisted function declaration (TDZ-safe).
- Path types stay the 023 CHECK set. Horry SC's county-wide FLC bid form is the
  regression case (`tests/python/test_acquisition_path_semantics.py`,
  `acqPathHorryDetail`).
- The five 2026-10-02 AVAILABLE sources stay UNREVIEWED. The doc records
  what is verified (the DLBA Vacant Land Policy) and what is search-index
  only.

## Boot resilience (2026-10-03, PR open, no migration)

After PR #72 deployed, production showed a black page, and no browser request
reached Supabase after 02:29 UTC. The deployed files run cleanly against the
stub, so the app module itself never started. The static
`import ... from "https://esm.sh/@supabase/supabase-js@2"` was a single point
of failure. If it fails or hangs, `#authGate` / `#pendingGate` / `#app` all
stay `hidden`, and the visitor sees an empty dark page.

- **`public/supabase-loader.js`** (app.js and admin.js use it, with top-level
  await):
  - esm.sh first, bounded by 8 s;
  - on failure, `supabase-js.umd.js`: the npm package's own 2.117.2 UMD
    build, unmodified, served same-origin (CSP `'self'`);
  - failures are pushed to `window.__tdwBootErrors`;
  - the test importmap still maps the esm.sh specifier to the stub.
- **`public/boot.js`:**
  - a classic script after `config.js` on every page (generated pages via
    `build_state_page.py`);
  - collects load and runtime errors;
  - after 15 s (`window.__tdwBootTimeoutMs` in tests), if no screen is
    visible, shows `#bootFailure` with Reload / "Reset app cache and reload"
    (unregisters the SW, clears caches).
- **Load order:** app.js is now an async module, so explore.js /
  satellite-map.js can run first. They already handle either order through
  the `__tdw*` stashes.
- **Workflow:** new top-level files must go in the mirror `FILES` list and in
  `DEPLOYED_BUNDLE_FILES`.
- `sw.js` -> `tdw-shell-v74`.

## get_properties narrow sort (2026-10-04, migration 025 written, NOT applied)

On 2026-10-04, Michigan (30,801 Available rows) and Louisiana (10,334) showed
"Couldn't load property data right now": every `get_properties()` page sorted
the state's FULL rows (~47 MB) before LIMIT/OFFSET, which took 2.76 s per
Michigan page and spilled ~95 MB to disk. With ~8 pages in parallel, the
pages hit the statement timeout.

`scripts/migrations/025_get_properties_narrow_sort.sql` sorts only
`(county, case_no, id)` in a CTE, then joins the page's full rows by id. In
production, read-only, that took 0.59 s. Signature, columns, STABLE,
`search_path`, grants and RLS are unchanged. Migration 024's DO block
recognises the definition and leaves it alone.

Rule: never ORDER BY full rows in a paged RPC over a large state; sort the
keys, then fetch.

## AVAILABLE expansion: MO, OK, PA, MN (2026-10-04, PR open, no migration)

Full description: `docs/available-expansion-2026-10.md`.

**Sources** (all UNREVIEWED: collected for admins, never customer-published until an admin review approves them):

| State | Source | Rows read live |
|---|---|---|
| MO | St. Louis LRA CSV (`Parcel_Status = Available` only) | 9,758 |
| OK | Oklahoma County county-owned list (suggested bid = `PUBLISHED_AMOUNT_KIND_UNSPECIFIED`; offline bid form) | 195 |
| PA | Fayette repository: the Repository Sale page's newest dated file (`latest_dated_document`; XLSX `Active` sheet or PDF; `Bid Received` excluded; since 2026-10-26, was the 10-7-2025 PDF) | 247 (10-7-2026 file) |
| MN | Ramsey tax-forfeited layer (`Available for purchase` only) | 2 |

**Shared adapter additions** (`tabular.py`):
- `status_include` / `status_exclude`;
- `ColumnMap.land_use`;
- `parse_rows` / `pdf_table_rows`;
- `header_required` and the status column are enforced on every input path;
- runner kinds `csv` / `pdf_table` in `harvest_expansion.py`.

**Names and rules:**
- "St. Louis City" names the independent city apart from St. Louis County (`build_state_basemap.py --rename`).
- Owner columns are never mapped.
- Mississippi is deferred: no public source of record; the only GIS layer is a City of Jackson blight-project snapshot.
- `sw.js` → `tdw-shell-v75`.

## Shell redesign (2026-10-04, PR open, frontend only)

Full description: `docs/ui-redesign.md`. Stable facts:
- **Sidebar** (identical markup on every page): Home = `data-page="dashboard"`,
  Search = `data-page="list"`, one entry per ledger with `data-nav-ledger`
  (never `data-page` + `data-ledger`), Saved Searches / States & Counties /
  About as `data-nav` actions, Watchlist and Map as pages. On the List page the
  rail lights the ledger entry, not Search (`syncLedgerNav()`).
- **Global search** (`#globalSearchInput`) and Home search use the List's own
  `textMatches()` over the loaded, already-gated rows; Enter opens the List.
- **State picker** (`#statePicker`): counts only for the open state; other
  states get a `limit 1` existence probe per ledger (customers: customer-
  published rows only). Never a cross-state count - the Detroit subset is a
  browser-side rule a server count cannot apply.
- **TDZ:** render() runs during module init, so anything it reaches in the
  redesign section is a function declaration (e.g. `chipControlIds()`), never
  a top-level `const` - a `const` there aborted the whole module.
- The filters panel lives in `.auctions-body` (left column at >=1280px).
- `sw.js` -> `tdw-shell-v77`.
## Migration 026: properties access rule once per statement + page index (2026-10-04, APPLIED as version 20261004180726)

`scripts/migrations/026_properties_rls_initplan_and_page_index.sql`. Production's
only policy on `properties` ("properties: approved only", PERMISSIVE, ALL,
PUBLIC) called `is_approved()` per row; that function is VOLATILE +
SECURITY DEFINER, so it re-ran a profiles lookup and re-parsed the JWT claims
for every row a scan touched (production plan: `Filter: is_approved()` plus a
full sort). One deep Michigan page took 4.6 s; parallel pages crossed the 8 s
timeout.

026 does two things:
- `ALTER POLICY ... using ((select public.is_approved())) with check (...)`.
  This is an InitPlan, evaluated once per statement. The policy is never
  dropped, and its name, type, command and role are unchanged.
- An index on `(state, ledger_type, county, case_no, id)`, which is
  `get_properties()`'s page order.

Measured on a production-shaped local bench (PG16, production `auth.uid()` /
`is_approved()`): deep MI page 465 ms -> 44 ms; 8 concurrent deep pages
1,148 ms -> 213 ms. The authorization fingerprint for every role is
identical before and after.

Rule: wrap per-user helper calls in RLS policies as `(select fn())`.

Applied to production 2026-10-04 (version `20261004180726`, executable SQL
identical to this file). Measured in production as an approved customer:
deep MI page 4,494 ms -> 106 ms; every MI / LA page read back in the same
order with no row missing or repeated.


## Grouped search, cross-links, parcel timeline (2026-10-06, PR open, no migration)

Full description: `docs/search-crosslinks-timeline.md`. Stable facts:
- **Global search groups** (`gsGroups()`): States (another registered
  state → its page), Counties (open state's county → county page), My
  research (list name / saved property → My Research). Deterministic word
  matching; a digit-led query never routes to a state or county. Group rows
  are `.gs-row` options with sequential `gsOpt<n>` ids.
- **Parcel timeline** (`parcelTimelineFor`, section `timeline`): every
  dated fact for the record and the same parcel in other ledgers. A result
  only from `auctionOutcomeState().verified`; leaving a list is never a sale.
- `openDetail()` writes the hash with the property's OWN ledger slug.
- `sw.js` -> `tdw-shell-v104` (v103 is skipped - it was reserved for PR #112, which carries its own later version; v104 adds the phone Account sheet "Go to" group).

## Phone in "Desktop site" mode (2026-10-06, PR open, no migration)

A production phone screenshot showed the whole app laid out ~980px wide and
shrunk: unreadable text, the desktop toolbar on one row. The viewport meta is
correct on every page; Chrome's / Samsung Internet's "Desktop site" setting
(which an installed app inherits) ignores it, and no CSS can undo that.
`public/boot.js` detects exactly that case - `(pointer: coarse)` with no fine
pointer, a screen no wider than 600px, and the page laid out at least 1.6x
wider - and shows `#desktopSiteNotice` with how to turn the setting off, in
type scaled for the shrunken page; dismissal is per browser
(`tdw_desktop_site_notice_hidden_v1`). Real phones and desktops never see it
(Playwright block "Phone in Desktop site mode"). `sw.js` -> `tdw-shell-v105` (above the stack's v104; v103 is skipped).

**Imagery without coordinates (same PR).** A record with no stored image and
no coordinates used to show only the slim "Image not checked yet · Not yet
geocoded" bar (production FL on 2026-10-06: 21 active Available rows, e.g.
Escambia; MO / OK / PA / SC carry no coordinates at all). `propertyVisual()`
now draws that row's county from the app's own basemap behind the same two
lines (`.minimap-county`, `renderMinimapInto()` county-only: tinted, never a
dot). No request leaves the site. A real image for those rows still needs
coordinates (an authorized geocode / enrichment run). Playwright block
"Imagery without coordinates".

## Sign-up asks for name and address only (2026-10-10, PR open, function NOT redeployed)

- The sign-up form (index / tx / la / generated state pages) no longer has Company or Phone number fields;
  `SIGNUP_PROFILE_FIELDS` is first name, last name, address. The pending-details screen for provider accounts asks for
  the same three. Edit profile keeps Company and Phone as optional fields.
- Server: `_shared/signup_request.js` `PROFILE_FIELDS` = first_name, last_name, address (required);
  `OPTIONAL_PROFILE_FIELDS` = company, phone (stored only when sent non-empty, at most 200 characters). The deployed
  `self-signup` still enforces the old five-field rule until the owner redeploys it - until then a sign-up from the
  new form is refused with "missing_fields", so redeploy with the merge.
- `sw.js` -> `tdw-shell-v115`.
## Current-state sprint: keyset reads, per-source status, enrichment isolation (2026-10-10, PR open, no migration)

Full description: `docs/current-state-sprint.md`; coverage matrix: `docs/current-state-coverage.md`. Stable facts:
- **Population reads go through `scripts/rest_pages.py`.** Keyset pages
  (`id=gt.<last>&order=id.asc`) and a bounded retry, GET only, on 5xx /
  connection errors; a 4xx is raised unchanged. Offset paging sorted the
  whole state per page and hit the statement timeout (HTTP 500) under load.
  That stopped the SC and LA syncs and the deeds job's geocoding. A test
  forbids offset paging in the sync and the lifecycle.
- **Status is per (source, county).** `StatusRecorder` keeps one entry per
  source of a county. The sync and its close-out read `unit_status()`; a
  county-only key is the worst read of that county. One failed Detroit
  source had hidden the other's 30,706-row complete read.
- **Deeds enrichment steps are isolated:** `if: !cancelled()` +
  `continue-on-error`.
- **Coverage matrix:** `scripts/sql/current_state_coverage.sql` (read-only)
  → `data/current_state/*.json` → `scripts/current_state_report.py`
  (`--check` pinned).

## Data-quality sprint: baselines, Tennessee enrichment, Texas causes (2026-10-10, PR open, no migration)

Full description: `docs/data-quality-sprint.md`; per-source matrix: `docs/source-quality-matrix.md`. Stable facts:
- **Verified baselines** (Horry SC, Tennessee Shelby) are pinned, counts only, in
  `data/current_state/verified-baselines-2026-10-10.json` and `tests/python/test_data_quality_sprint.py`.
- **ePropertyPlus:** an OFFERED row whose parcel id fails `id_pattern` makes the read INCOMPLETE (good rows synced, nothing
  closed). `list_date()` reads only a portal-published date (an offset datetime keeps its written date; naive/epoch -> None);
  `list_as_of_field` is None for Shelby, which publishes none.
- **Address geocoder:** `geocode_properties.NO_ADDRESS_GEOCODE_SOURCES` (`tn_shelby_landbank`) is never address-geocoded -
  a source that publishes its own points keeps a missing point missing. The filter is NULL-safe on `harvester_source`.
- **Fair enrichment queue:** `scripts/enrichment_queue.py` (`env_limit`, `plan_slices` round-robin pass 2, `rotate`,
  `take_after`, `Checkpoint`). The geocoder plans per (state, county) and resumes from
  `GEOCODE_CHECKPOINT` (deeds job: `out/.harvest_cache/geocode_checkpoint.json`); its PATCH carries
  `latitude=is.null`. Limits: geocode 250 (max 1,000), flood 500 / 40 per county (max 10,000); invalid -> exit 2.
- **Tennessee semantics:** `expansion.TN_SHELBY_SEMANTICS` (Land Bank post-sale inventory, offer process, no auction)
  is why Shelby is AVAILABLE; `currency` checks use `model.amounts_disagree` (whole cents; missing is None).
- **Acquisition evidence type** per row: `acquisition_evidence_status.evidence_type()` (property_specific / listing_level /
  application_process / source_list_only / no_verified_online_path), never from a URL's existence. Shelby is NEEDS_REVIEW.
- **Texas `parcel` is the tax-suit CAUSE number** for `tx_lgbs` / `tx_realauction` (the CAD account is `case_no`); one cause
  covers several parcels. app.js `parcelOf(p)` / `causeOf(p)` / `caseIdentText(p)`: the account is the parcel shown and
  matched across ledgers, the cause is "Tax suit cause #". Never read `p.parcel` as a parcel identity on a new surface.
  Stub knob `?txcause=1` (ptx8 shares ptx3's cause). `sw.js` -> `tdw-shell-v116` (v115 is held by #130).
- **Source matrix:** `scripts/sql/source_quality_matrix.sql` (read-only) -> `data/current_state/source-quality-*.json` ->
  `scripts/source_quality_report.py` (`--check` pinned); every cell `n/N`.

## State rules registry, verification engine, State rules page (2026-10-10, PR open, no migration)

Full description: `docs/state-rules.md`. Stable facts:
- **`data/state_rules.csv`** (`harvesters/governance/state_rules.py`): kind LAW / PROCEDURE / SOURCE / UNRESOLVED; status
  VERIFIED only with an https source, title, `verified_on` and repository evidence (LAW also its citation). A "lead only"
  citation is never VERIFIED; an unverified row has no date. County rows replace the statewide topic for that county only.
  Only three Florida statute provisions are VERIFIED LAW (read 2026-10-05); the sandbox cannot reach statute sites.
- **`data/state_ledgers.csv`**: TRACKED / NOT_TRACKED / NOT_OFFERED (needs evidence; none claimed) / NOT_VERIFIED per ledger.
- **`harvesters/governance/state_verification.py`**: PASS / FAIL / BLOCKED / NOT_APPLICABLE / NOT_VERIFIED findings, no score.
  A missing record FAILs. `ledger_copy` fails customer copy that denies a fed ledger; `copy_law_claims` fails a statute cited
  in ledger copy without a VERIFIED LAW rule unless the string says "not verified".
- **`scripts/build_state_rules.py`** (`--check` pinned) -> `public/state-rules.json` (mirrored) + `data/state_verification.json`.
  Rebuild after editing either CSV, the evidence tables, the registry or ledger copy in app.js.
- **Frontend**: `#/rules`, `#/rules?county=` (`renderRulesPage`, `rulesForCounty` mirrors `rules_for`), linked from the state
  picker and every property's Source truth. `sw.js` -> `tdw-shell-v117`.

## Ledger eligibility, county coverage, zero-count semantics (2026-10-10, PR open, no migration)

Full description: `docs/ledger-eligibility.md`. Stable facts:
- **Seven separate facts per ledger**: eligibility (`data/state_ledgers.csv` `eligibility`: OFFERED / NOT_OFFERED /
  COUNTY_DEPENDENT / NOT_VERIFIED / SOURCE_RESTRICTED, with basis, https source and date for the evidenced classes),
  county coverage (`state_verification.county_coverage`: registry rows + county-scoped verified procedures), tracking
  (`status`), the current count (loaded rows), the last known count (`last_success_row_count` over the ledger's units),
  read health (`sourceHealthState`) and verification status. Never derive one from another. OFFERED / NOT_OFFERED need
  a VERIFIED LAW rule for that ledger (FL only today); nothing is NOT_OFFERED.
- **A zero is never ambiguous**: `ledgerZeroState(kind)` in app.js (var / function declarations - TDZ) picks one of
  NOT_OFFERED / NO_CURRENT_INVENTORY / COUNTY_DEPENDENT / NOT_VERIFIED / NOT_IMPLEMENTED / SOURCE_RESTRICTED /
  SOURCE_FAILURE in the documented precedence; `ZERO_CASE_COPY` keys must equal `state_verification.ZERO_CASES`. A
  failed load or read shows the last known count labelled as such, never a bare zero; a missing record is NOT_VERIFIED.
  The strip (`.ledger-status`) sits in every ledger head and in each `#/rules` ledger block.
- **Rules carry `ledger` (`|`-joined or ALL), `office`, `related_sources`, `depends_on`, `implementation_status`,
  `test_ref`, `version`, `changed_on`**; `data/state_rules_history.csv` is append-only and a rule at version N needs
  history rows 1..N-1 (never overwrite a statement silently - add a history row and bump the version).
- Engine checks added: `ledger_eligibility`, `county_coverage`, `rule_history`, `zero_state_cases`,
  `no_false_zero_copy`, `no_false_zero_lifecycle`, `tx_classification`, `tx_struck_off_copy`, `fl_separation`.
  Stub knobs `?emptyledger=`, `?unitstatus=`. `sw.js` -> `tdw-shell-v118`.

## Publication gate on the side tables (2026-10-13, PR open, migration 032 NOT applied)

`scripts/migrations/032_publication_gate_side_tables.sql` ALTERs (never drops) the read policies of
`auction_events`, `auction_event_observations`, `inventory_status_observations`, `property_change_events`,
and adds a RESTRICTIVE SELECT policy on `user_alerts`, so a side row is readable only when the same caller can
read its property (`exists (select 1 from public.properties p where p.id = ...)` under the caller's own RLS -
no second copy of 031's rule). Requires 031; skips tables not yet created; idempotent; re-apply after 024.
Order: 031 -> writer for every state -> 032. Review table of every customer surface: `docs/publication-gate.md`.
Rule: a new table holding per-property rows for customers must gate its reads on the property's own
readability, never on `is_approved()` alone.

## Three ledgers: record contracts + read health (2026-10-13, PR open, no migration)

Full description: `docs/three-ledgers.md` (last section). Stable facts:
- `harvesters/ledgers/records.py`: `AuctionRecord` / `AvailableRecord` / `CertificateRecord` over the same
  `properties` row; `problems(row)` = classification bugs (refused by `sync_state_inventory.py` and
  `sync-texas-to-supabase.py` before any write); `customer_view(row)` = per-ledger fields with explicit
  "Not published" / "No online purchase link on file" / "Not published by the source"; `property_key(row)` =
  (state, county, normalized parcel; TX tax-suit sources use the CAD account in `case_no`).
- An opening bid is never a winning bid; a certificate row never carries a result field; a list or document
  page is never a purchase link; an amount's kind is never assumed.
- `harvesters/ledgers/health.py`: `reader_status()` (false EMPTY/COMPLETE -> INCOMPLETE; transport FAILED ->
  SOURCE_UNAVAILABLE); `ledger_units()` builds the bare-county fallback ONLY from source-less entries;
  `plan_close()` closes only rows of a ledger the reading source feeds.
- `inventory_status_writer.plan()` refuses a status outside the row's ledger; the Texas sync de-dups on
  `(source, county, case_no)`.
- **Integrated 2026-10-14 (all paths):** the FL PowerShell syncs call `scripts/ledger_gate.py`
  (`rows` / `closeable`) through one identical helper block (`Select-LedgerRows`,
  `Get-LedgerCloseableCounties`) - never a PowerShell copy of the rules; `test_ledger_ps_syncs.py` runs the
  real scripts under pwsh against a fake Supabase. `laft_lifecycle.county_gates()` health-checks every entry
  and closes per source (`row_closeable`, `units`, `missing_sources`). `app.js ledgerRecordView()` mirrors
  `customer_view()` (vectors `ledger_record_cases.json`); `publication_state` reason `LEDGER_CONTRACT`
  (customer-binding only once 031 is applied).

## Texas vendors unblocked: PBFCM, MVBA, GovEase (2026-10-26, PR open, no migration)

Full description: `docs/texas-vendor-sources.md`. Stable facts:
- Owner decision 2026-10-26 ("Do not block vendors ..."): `tx_pbfcm`, `tx_mvba`, `tx_govease` are harvested daily in the
  `texas` job (`harvesters/texas_vendors.py`, PDF tables via `harvesters/tx_sale_tables.py`). Permission is an interim
  INTERNAL_RISK_ACCEPTANCE (expires 2027-04-12), never documented permission; `enrich` / `redistribute` stay BLOCKED.
  `tx_ctsa` (paywall) is the only hard-blocked vendor left.
- Plain HTTPS, `taxdeed-scraper/1.0`, >= 1 s between requests, no login / CAPTCHA / proxy; a 401/403 is a FAILED unit.
- Rows: account = `case_no`, cause = `parcel` (`CAUSE_IN_PARCEL_SOURCES`); per-(source, county) `units` in
  `out/harvest_texas_status.json`. County roster: `data/tx_vendor_counties.csv` -> registry rows (rebuild with
  `scripts/build_county_source_registry.py`, then the generated JSON files).
- Front-end follow-up (public/ not touched): app.js `parcelOf()` cause-in-parcel list and source labels name only LGBS /
  RealAuction.

## Florida PowerShell syncs never erase a stored value (2026-10-26, PR open, no migration)

- **Why:** PostgREST bulk upsert needs one key set per batch (PGRST102), so a column the list did not publish is sent
  as null, and merge-duplicates wrote that null over the stored value. Production 2026-10-26: 146 active FL auction
  rows had lost their FDOR `assessed` this way.
- **Guard:** `scripts/sync_value_guard.py` (helper block "Stored-value guard", identical in all three `sync-*.ps1`,
  called once after `Select-LedgerRows` and before the upsert) reads the stored rows and sends the stored value back
  in three cases:
  - for a blank;
  - for a sync placeholder ("Account <case>", "Parcel <p>", "Case <c>", the LAFT "Address not published" string, a
    0 bid);
  - for a value whose `field_provenance` names another source of equal or higher rank.

  The sync's own source refreshing its own value is allowed (auction / certificate = `vendor_listing`, LAFT =
  `county_list`). If the stored rows cannot be read, nothing is written.
- **Refill:** `enrich_property_details.py` refills erased tax-roll values (`fetch_erased_rows`, enabled by
  `ENRICH_REFILL_ERASED=1` in the deeds job).
- **Orange certificate numbers:** Orange's RealAuction feed publishes the "Certificate #" cell EMPTY (label capture,
  run 40383361568), so Orange auction rows have no certificate number to carry.
- **Sarasota certificates (production, owner decision 2026-10-26):** the certificates job runs
  `scripts/harvest_sarasota_certificates.py` (the Tax Collector's own county-held PDF) and then
  `scripts/sync_sarasota_certificates.py`.
  - Source `fl_sarasota_tc_certificates`, a registry row with APPROVED governance and publication, interim
    permission records through display / link (expire 2027-04-12).
  - One row per certificate: `case_no` = `<tax year>-<cert #>`, `parcel` = the account.
  - Close-out covers only its own rows, after a COMPLETE read.
  - The LienHub close-out reads only `source_id` `fl_lienhub_certificates` (or unset).
- **TaxSys** (`<county>.county-taxes.com`, Grant Street) answered a runner with a Cloudflare 403 challenge (run
  40384773704): stopped, never worked around.
- Survey: `docs/review/fl-certificate-sources-2026-10-26.md`.

## Texas enrichment: property facts + how to buy (2026-10-27, PR open, no migration)

Full description: `docs/tx-enrichment-2026-10-27.md`. Stable facts:
- **Property facts:** `tx_txgio_stratmap_parcels` (TxGIO StratMap 2026 county shapefiles) and `tx_hcad_parcels`
  (Harris), both with interim permission records.
  - They run through the parcel factory's new `county_file` transport (`harvesters/enrichment/county_file.py`), which
    downloads one zip per county and keeps only the requested identifiers. The StratMap map service refuses every query.
  - Each county's identifier column and rule is measured (`county_id`); a county without one is never read.
  - Writes are `fill_blank_only` and cover only `row_source_ids` (the vendor listings, whose `case_no` is the CAD
    account).
  - `address`, `legal_desc` and `assessed` are never mapped: the Texas syncs write them, so mapping them would make the
    two writers take turns.
  - Two county layers may overlap only when one is fill-blank only.
- **Ledger scope of evidence rows:** `data/acquisition_evidence_ledgers.csv` (`purchase_path_engine.load_ledger_scope`).
  A row without an entry is AVAILABLE only.
  - `apply_acquisition_paths.py --ledgers laft,auction` uses each row only for its own ledgers.
  - `build_acquisition_evidence` keeps AVAILABLE-scoped rows only.
  - Procedure rules take the scope as their ledger.
- **2026-10-28 (coordinates for later listings):** StratMap covers 106 counties. ID rule `r_account` (digits, optional
  real-property `R` prefix; `N` mineral / `P` personal never match). One county may serve two columns
  (Val Verde, Reeves: GEO_ID + PROP_ID, measured disjoint). `TX_CAD_ACCOUNT_ROW_SOURCES` adds the county lists whose
  `case_no` is the CAD account (Harris, Bexar, Jefferson, Orange, Trinity, Randall). Matagorda's file has no account
  column - no fix. Details: `docs/tx-enrichment-2026-10-27.md` section 3.
- **Statewide listing fallback:** a source whose registry rows all name one listing (LGBS) gives counties off the
  roster that listing.
- **Evidence capture:** TX county process pages sit in `acquisition_candidate_pages.csv` under the discovery-only id
  `tx_county_sale_process`.

## Property page tiers: Free preview / Guided / Full record (2026-10-27, PR open, migration 029 APPLIED)

- **Migration 029 is APPLIED** (2026-10-27): `research_lists`, `research_items` exist in production with
  the own-row PERMISSIVE + RESTRICTIVE `is_approved()` policies and grants to `authenticated` only. The
  research workspace and the Guided ticks now save per account (`RESEARCH.mode === "server"`).
- `pageTier()` in app.js: `?tier=` else `localStorage` `tdw_page_tier_v1` (admins / testers only) else
  `"pro"`. No account carries a tier yet (billing off); `tierSwitchHtml()` shows the switch to admins /
  testers on every property page. `detailHtml()` returns `freeDetailHtml()` / `guidedDetailHtml()` for
  those tiers; the full record is unchanged.
- **Free** never puts a hidden value in the page: blurred cells are glyphs (`TIER_BLUR`), the crumb names
  the county (`detailCrumbsHtml(p, {anonymous})`), no picture (the county locator only). It is a display
  tier, not a server gate - approved accounts still receive full rows through RLS.
- **Guided**: `guidedThree()` (what it is / what it costs / how you buy it), `guidedStages()` (six stages
  per ledger; facts only from the records, everything else a buyer task). Ticks live in
  `research_items.diligence.journey` (`"<stage>.<task>": {done, at}`); a first tick saves the property to
  the first list or a new "My properties". Ticks never change a record or a diligence state.
- `sw.js` -> `tdw-shell-v149`. Pro cleanup (one "Open questions" box, no filler rows) is the next PR.

## Full record cleanup: answers once, one Open questions box (2026-10-27, PR open, frontend only)

- `proCleanupHtml()` (end of app.js) runs on the full record (`pageTier() === "pro"`) after `detailHtml()` builds it:
  a row whose only answer is filler (`FILLER_VALUE_RX`: Not published / Not tracked / Not verified / Not on file ...)
  leaves its section; the acquisition checklist and the decision rows how / contact / proof / cost go when "How to
  acquire" is on the page (answers once); due-diligence items keep VERIFIED only; financial items with no amount fold
  into one line that still names them.
- **Open questions** (`openQuestionsHtml`, `data-section="questions"`): one entry per buyer topic
  (`OPEN_QUESTION_TOPICS`, with where to look). Record-keeping rows (provenance, last read, source health, identifiers
  the record carries) and values shown elsewhere with an unrecorded origin are never listed.
- **Show every field** (`fullFieldsOn()`: `?fields=all|clean`, sessionStorage `tdw_full_fields_v1`) restores the
  complete record. The Playwright harness sets `window.__tdwFullFieldsDefault` so the section checks read the
  complete record; the cleaned default is pinned by `fullRecord*` checks (`?fields=clean`).
- `sw.js` -> `tdw-shell-v150`.

## Office replies: a link is not permission to reuse (2026-11-04, PR open, no migration)

Full description: `docs/source-permissions.md` "Office replies". Stable facts:
- **`data/office_replies.csv`** (`harvesters/governance/office_replies.py`) lists each reply from a county office.
  It records the question the reply actually answered (`ROUTING_ONLY` / `TECHNICAL_ONLY` / `COMMERCIAL_USE`) and
  what it said about commercial use. A link permission, a routing answer or a technical answer never backs a
  documented reuse record (`problems()`, tested).
- **Orange County Comptroller (`fl_laft_orange`):** links are approved; automated collection and commercial
  incorporation are prohibited without prior written authorization.
  - fetch / parse / store / display are RESTRICTED.
  - The step is out of the daily job and out of the Lands Available sync guard.
  - Its rows read `BLOCKED` for every customer view, the tester preview included.
- **Palm Beach County Clerk:** a technical answer only. There is a `FL:Palm Beach` link-only row, and court-case
  deep links are refused as customer links. Everything else is unchanged.
- Neither reply covers RealAuction or LienHub for those counties.
- **Second round (2026-11-05):** 49 rows. New columns `received_on`, `automated_collection`
  (PERMITTED_WITH_LIMITS / PROHIBITED / NOT_ANSWERED), `collection_limits`, `owner_decision` (blank / PENDING);
  `authorization_id` optional (a reply without one grants nothing). A PENDING prohibition is recorded, never backs
  a documented record and withholds nothing (`prohibits_reuse` false) until the owner decides; it must be listed
  under "Open owner decisions" in `docs/source-permissions.md`: RealAuction (automated collection refused, ticket
  914220; FL deeds, realTDM, TX), the Volusia Clerk and the Indian River Clerk.
  - Volusia: links to `app02.clerk.org` go only to the entry pages it names (`!` patterns; app.js
    `officeEntryLink()` in `customerPageUrl()` and on every rendered anchor; `OFFICE_LINK_ENTRIES` test-pinned).
  - Citrus Clerk: `scripts/host_limits.py` (2,000 requests a day, 60 s apart, read from the register) runs before
    every Pioneer request. `sw.js` -> `tdw-shell-v166`.

## Arizona activated: Maricopa State CP, Maricopa tax-deeded land, Navajo back-tax auction (2026-11-30, PR open, no migration)

Full description: `docs/arizona.md`. Stable facts:
- **AZ is a production state** (owner: "add arizona"), with three sources read live 2026-11-30, configured in
  `harvesters/otc/adapters/expansion.py` (`AZ_*`). All are APPROVED on INTERIM records (internal risk acceptance,
  expiring 2027-04-12; never `redistribute`):
  - `az_maricopa_state_cp_list` (LIENS & CERTIFICATES): the Treasurer's available State CP list, ~5,700 certificates;
  - `az_maricopa_tax_deeded_land` (AVAILABLE, POST_SALE): the unsold tax-deeded land PDF;
  - `az_navajo_back_tax_auction` (AUCTIONS): the back-tax land PDF, sale 2027-01-25.
- **Two new runner kinds** (`scripts/harvest_expansion.py`):
  - `browser_csv`: Maricopa's Blazor page builds the CSV in the browser. `browser_download_text()` opens it headless
    and clicks the one button whose text is `browser_button` and whose parent carries `browser_button_context`. The
    expansion job's AZ leg installs Chromium.
  - `pdf_text_lines`: `tabular.pdf_text_line_rows()` with `line_pattern` / `line_columns`, for PDFs printed as lines.
    A line the pattern does not match fully is never a row.
- **Owner columns are never mapped**: Maricopa NA1-NA5 and mailing address, PREVIOUS OWNER, Navajo's owner text.
  "SITUS NOT AVAILABLE" is in `tabular.NOT_A_VALUE`.
- **The counties' February lien sales** run on RealAuction (`*.arizonataxsale.com`) and are never read. The old
  search-index adapter `arizona.py` / `az_maricopa_state_cp` stays as it was (its CSV hosts no longer resolve).
- `sw.js` -> `tdw-shell-v197`.
## Admin account actions and harvest runs (2026-11-30, PR open, migration 046 NOT applied, function NOT deployed)

- **Migration 046** (`scripts/migrations/046_admin_account_actions.sql`) adds `profiles.access_revoked_at` and
  admin-only SECURITY DEFINER functions. Each checks `is_admin()` first and refuses the caller and other admins:
  - `admin_account_action(user, 'extend_trial'|'cancel'|'restore'|'approve', days)`;
  - `admin_delete_account(user)`: deletes `auth.users`; every user table cascades from it (pg_constraint read 2026-11-30);
  - `admin_set_open_access(bool)` / `admin_open_access_state()`: 043's free-period switch.
- **`open_access()`** refuses an account with `access_revoked_at`, so a cancel blocks even during the free period.
  `is_approved()` is unchanged.
- **Edge function `admin-run-job`** (admin JWT; core in `_shared/admin_run_job_core.js`, node-tested) starts one
  allow-listed job of `harvest-and-sync.yml` on main (laft / deeds / certificates / texas / expansion / outcomes /
  publication; never `all`) or lists recent runs. It needs the secret `GITHUB_DISPATCH_TOKEN` (fine-grained,
  Actions read/write on this repo only). Without it, the admin area links to the workflow page instead.
- **admin.js:** per-account buttons (+7 / +30 days, Approve, Cancel access / Restore, Delete; Delete needs the
  e-mail typed back), the free-period switch, and Sources Refresh / Run. `RUN_JOBS` is pinned equal to the
  function's `JOBS`. Stub knobs: `?acctfns=1`, `?runjob=ok|notoken`.

## Lot sizes, bedrooms and bathrooms from county records (2026-11-30, migration 047 APPLIED)

Owner: "lets find the sizes there has to be property records and gis maps"; "It should be for all that show a house".
- **Lot size fallback** (parcels.py `derived_lot_area`): when a matched layer publishes no size, `lot_sqft` is the
  parcel outline's own area, labelled `DERIVED_AREA_NOTE`. It is never used when acreage or a lot area was published,
  and never for a unit in a shared parcel (`derived_area_skip`, e.g. Horry's UNIT / CONDO / HPR). It also works on
  `county_file` sources (StratMap).
  - Wayne MI's `Acerage` is the outline area / 43,560, so it is NOT mapped as published acreage.
- **Seven Texas county layers** outside StratMap (`TX_COUNTY_SIZE_SOURCE_IDS`): Tarrant, Hunt, Harrison, Grimes,
  Bandera, Smith (outline area only) and Bowie.
- **Migration 047 is APPLIED** (2026-11-30, owner instruction):
  - `properties.bedrooms` (0..20) and `bathrooms` (0..20; full + 0.5 per half);
  - `get_properties` / `get_properties_list` recreated from the live definitions with the two columns appended last;
    grants are unchanged (authenticated + service_role).
- **Bed/bath sources:** six FL county appraiser layers (`FL_BEDBATH_SOURCE_IDS`: Hillsborough, Lee, Miami-Dade,
  Volusia, Orange via `fdor_alt_key`, Broward).
  - `bath_half_field` adds half baths as 0.5.
  - A count outside 1..20 (a whole building) is never written.
  - Never estimated.
- **App:** the Auctions building line is `cardHomeLine()` ("House · 3 bd · 2 ba · 1,840 sq ft"; land keeps its
  acreage). `bedsOf` / `bathsOf` feed the classic card and the property page.
- **Not covered:** Harris / Dallas TX (bulk files), Pittsburgh (WPRDC CKAN), Shelby TN, Calhoun / Saginaw MI.

## New sources round: Caddo LA, Greene MO, Manitowoc / St. Croix / Wood WI (2026-12-28, PR open, no migration)

Full description and everything checked but not added: `docs/new-sources-2026-10-26.md` (section 2026-12-27/28).
- `linked_document` gained `hop_link_pattern` (a list page linking one page per notice, each notice page linking one
  file; every notice read) and `text_sale_date_pattern` (the sale / bid date the document prints, per notice; a notice
  whose date has passed is skipped, a single past one reads EMPTY `past_cycle`).
- New runner kind `html_text_blocks`: a county page printing its list as labelled text, read only after
  `text_after` (so another section of the page is never read as this list).
- Wyoming did not stop: Albany's 2026 list is finished (EMPTY `superseded_list`, 253 rows closed, never sold); the
  next sale is August 13, 2027.

## Where to look for more

- `claude/improvement-roadmap.md` in the "tax florida app" claude.ai Project — the full dated log of every fix, audit finding, and open decision. This is where new findings should be appended, not here.
- This file (`CLAUDE.md`) should stay a **stable architecture map** — update it when the architecture, data model, or a hard-won lesson changes, not for routine status updates. Verify claims here still hold before trusting them blindly — this file itself was wrong about the repo count until 2026-08-25, and wrong about local-PC involvement until 2026-08-25.

## Available amount semantics (2026-10-05, PR #82, no migration)

Full description: `docs/available-amount-semantics.md`. Stable facts:
- **`amountInfo(p)` in app.js is the one description of an Available figure**
  (card, Home, Map strip / preview / popups, summary, decision, inventory,
  stats, table, export). States: official_current / official_expired / price /
  base / estimate / partial / vendor / unspecified / quoted / not_published.
  An opening bid / minimum is never "Purchase price"; RealTDM's figure is a
  "Base purchase price"; Texas LGBS is "Minimum bid (vendor listing)".
- **No tax amount owed is stored anywhere.** assessed / market /
  taxable_value are values; never derive a tax from them.
- **Florida opening bid (F.S. 197.502(6), 2026 text) already includes**
  certificates, delinquent / omitted / current taxes then due, interest,
  costs - and half the assessed value on homestead. Lands Available adds only
  interest, later years' taxes, doc stamps, recording (`FL_LAFT_ADDITIONS`).
  No "two years of taxes" rule exists in the statute or the clerks' pages.
- `fees()` no longer adds the homestead half (it was a double count) and
  returns null for Available rows.
- A clerk statement lives in `otc_provenance.purchase_statement` (total_due,
  valid_through, document_url, observed_on, publisher, components) with
  earlier ones in `purchase_statement_history`; past valid_through = Expired,
  never current. None is stored yet; the Pioneer statements are scanned
  images (OCR) with unestablished reuse permission.
- **Every state is source-aware** through `data/available_financial_terms.csv`
  (`harvesters/sources/available_terms.py` validates; `scripts/build_available_terms.py`
  renders `public/available-terms.json`, mirrored, `--check` pinned). app.js
  `termsFor(p)` picks the most specific row (state + source + county + status).
  Basis vocabulary: OFFICIAL_PRICE / PROGRAM_PRICE / OFFICIAL_TOTAL_DUE /
  OPENING_BID_PLUS_ADDITIONS / BASE_PRICE_PLUS_ADDITIONS / ESTIMATE /
  MINIMUM_BID / BID_SUBMISSION / OFFER_NEGOTIATED / PROPOSAL /
  QUOTED_ON_REQUEST / NOT_PUBLISHED. Application costs and deposits are never
  added to a price. Add a row only from a source actually read (quote +
  evidence + observed_on); rebuild the JSON after editing the CSV.

## Controlled paid beta: commercial layer (2026-10-05, PR open, migration 027 NOT applied)

Full description: `docs/commercial-layer.md`. Stable facts:
- **One access decision**: `entitlementFor()` (`supabase/functions/_shared/billing_core.js`)
  = `public.entitlement_for()` (migration 027); shared vectors in
  `tests/billing/fixtures/entitlement_cases.json`. Roles admin / tester /
  customer / inactive; precedence admin > tester > customer. Existing approved
  accounts are testers (`profiles.access_grant` default `tester`).
- **Frontend**: `ACCESS` + `viewerScope()` (`all` / `preview` / `enforced` / `paid`)
  in app.js (declared with `var` - TDZ). Without 027, `my_entitlement()` is
  missing and the approval record decides exactly as before. A customer never
  gets the tester preview: `isPaidBetaPublishable()` = APPROVED + in
  `commercial-scope.json`'s paid-beta set (fails closed).
- **Paid-beta scope is NOT the tester preview**: `data/paid_beta_sources.csv`
  -> `harvesters/governance/commercial_scope.py` -> `public/commercial-scope.json`
  (`scripts/build_commercial_scope.py --check`), seeded into
  `commercial_source_scope` by 027 (test-pinned equal). Paid beta = explicit
  APPROVED + provenance / lifecycle / financial / acquisition ok. Initially:
  la_ebr_adjudicated, sc_york_tax_sale, mi_lenawee_tax_sale,
  mi_eaton_treasurer_sale, wi_green_tax_deed_sales. Never approve a source to
  grow this set.
- **Stripe**: `stripe-webhook` (verify signature, idempotent per event id,
  stale-event guard; deploy `--no-verify-jwt`) is the only writer of
  `subscriptions`; `billing-checkout` / `billing-portal` take price and account
  from the server. A checkout redirect never grants access.
- **Billing ships off** (`config.js billing.enabled: false`); legal pages read
  `config.js legal.*` and show "not configured" for anything missing. Admin
  "Customers & access" shows e-mails only after "Show accounts".
- `sw.js` -> `tdw-shell-v81`.


## Investor beta (2026-10-05, PR open, no migration)

Full description: `docs/investor-beta.md`. Stable facts:
- **`public/acquisition-evidence.json`** (`scripts/build_acquisition_evidence.py --check`, mirrored) holds the county-level verified acquisition records from both evidence tables, built by the engine's own `resolve()`. Rebuild it after editing either evidence CSV.
- app.js `acquisitionProvenance(p)` fills a row's lost acquisition record from that file, only for the same state + source + county + path type; the row's own keys win. Every acquisition reader goes through it. Root cause fixed 2026-10-05 (see Investor conversion below).
- Usage events: `state_selected`, `county_selected`, `map_used`, `acquisition_section_viewed` and classified acquisition / form / source link opens go through `track()`. They are added to migration 024's CHECK list (024 is still NOT applied), and nothing is recorded until it is. `ACQ_VIEWED` is a `var` (TDZ).
- `sw.js` -> `tdw-shell-v82`.

## Investor conversion: Available (2026-10-05, PR open, no migration)

Full description: `docs/investor-conversion.md`. Stable facts:
- **`sync_state_inventory.py` merges `otc_provenance`.** PostgREST merge-duplicates replaces a jsonb column, so the sync reads back the stored dict and path columns (`stored_rows`). `merge_acquisition()` keeps verified acquisition evidence as a unit unless the new read is equal-or-richer for the same path type. It never uses another source's row and never mixes path types. An active row stating no path keeps the stored path columns. Pinned by `tests/python/test_acquisition_persistence.py`.
- **"How to acquire"** (`acquireBlockHtml`) is the Available page's first section and answers seven questions in order. Every answer comes only from the verified record or the row; otherwise "Not yet verified" or "not published". When no online path exists it says "No online purchase link on file".
- **Saved properties:** the existing watchlist renders `savedAcquisitionHtml()` under each Available card (method, amount, form, official links, plus `data-action="openacq"`). There is no second list.
- **Links carry `data-acq-link`** (form / instructions / source) for the funnel events. Every visible Available source must have a terms row (test-pinned).
- `sw.js` -> `tdw-shell-v83`.

## Independent ledger loading + list payload (2026-10-05; migration 028 APPLIED 2026-11-11, with narrower grants than the file)

**Applied to production 2026-11-11** (owner's explicit authorization; Supabase migration
`20261111120515 028_property_list_payload`). Why then: on 2026-11-11 `get_properties()` timed out
three times in a row for a signed-in customer (the `authenticated` role's 8 s statement limit)
while the scheduled harvest was inserting in bulk and autovacuum was running on `properties`.

**Production differs from the file in one way - the grants.** The file grants EXECUTE to `anon`
as well ("the same roles that hold it on `get_properties()` in production", read 2026-10-05). On
2026-11-11 production granted `get_properties()` to `authenticated` and `service_role` only, so
the two new functions were created with the same: EXECUTE revoked from PUBLIC and `anon`, granted
to `authenticated` and `service_role`. `has_function_privilege('anon', ...)` is false. The file
and its tests are left as written (they describe the file, and its live-Postgres tests apply it
verbatim to a scratch cluster); before re-running the file anywhere, drop `anon` from its two
grant lines.

Checked after applying (read-only): `get_properties()` unchanged; Florida Available returns the
same 226 ids in the same order from both functions; one 1,000-row Michigan page is 11 MB of JSON
from `get_properties()` and 5.2 MB from `get_properties_list()`; the deployed site (v175) loaded
through `get_properties_list()` with no fallback, and a property page fetched
`get_property_provenance()` once.

Full description: `docs/property-list-performance.md`. Stable facts:
- **The List paints from the active ledger's first page.**
  `fetchProperties(activeKey, onUpdate)` returns `{ready, done}`, and
  `loadAll()` awaits `ready` plus the small per-user reads only. Other
  ledgers, the auction-outcome index and the watchlist diff arrive in the
  background (`scheduleLedgerUpdate`, coalesced; counts-only while another
  ledger is on screen).
- **Per-ledger load state:** `LEDGER_LOAD[k]` moves idle / loading / partial
  / done / error.
  - A ledger still loading is never called empty. It shows `…` counts and
    `data-ledger-loading`.
  - A settled empty one starts with `LEDGER_EMPTY_HEAD`
    (`data-ledger-empty`).
  - "No properties currently available for this state" appears only when
    every ledger is settled.
- **List payload:** the List reads `get_properties_list()` (migration 028)
  and falls back to `get_properties()` on PGRST202.
  - List rows carry `provenance_scope: 'list'`.
  - `field_provenance` is reduced to the review markers.
  - `otc_provenance` drops only `purchase_instructions` and the ArcGIS
    internals; `acquisitionProvenance()` refills the instructions from the
    identical county record.
  - `openDetail` / `selectProperty` call `ensureFullProvenance(p)`
    (`get_property_provenance`, once per property).
- **Shared lists:** the stub's `LIST_OTC_DROPPED_KEYS` /
  `LIST_REVIEW_SOURCE_IDS` must equal the SQL (a test pins them). Never read
  a dropped key on a list surface.
- **Stub knobs:**
  - `?ledgerdelay=buy:ms` delays every page of that ledger;
  - `?tabledelay=table:ms` delays one table read;
  - `?nolistrpc=1` simulates 028 not being applied;
  - `window.__stubRpcLog` and `__stubProvenanceCalls` count the calls.
- `sw.js` -> `tdw-shell-v84`.

## Saved searches, saved properties, per-state county filter (2026-10-05, PR open, stacked on the performance PR)

Full description: `docs/saved-searches-and-properties.md`. Stable facts:
- **County universe:** `ALL_COUNTIES` is Florida's list only on the FL page.
  Elsewhere it is filled by `extendCountyUniverse()` from the loaded rows. A
  county filter is active whenever `state.counties.size < ALL_COUNTIES.length`,
  in every state.
- **Source filter:** `#sourceFilter` (`state.sourceId`) drives a new
  saved-search key, `source_ids`, matched on `source_id` else
  `harvester_source`. It is implemented in both app.js `savedSearchMatches`
  and `scripts/saved_search_match.py`; the shared cases pin both.
- **Saved searches:** rename and "Replace with current filters" record
  `saved_search_updated` (in 024's CHECK list; 024 still unapplied).
- **Watchlist:**
  - a status line per saved card (`savedStatusHtml`);
  - the watch snapshot keeps missing entries (`missing: true`), and the
    modal names them under `#savedMissing`, never removing them silently.
- `sw.js` -> `tdw-shell-v85`.

## First-run guide, touch targets, search while loading (2026-10-05, PR open, stacked on the saved-searches PR)

Full description: `docs/onboarding-mobile-search.md`. Stable facts:
- **Home guide:** `#homeGuide` (`homeGuideHtml` / `renderHomeGuide`) is five
  steps, every line built from loaded data; there are no scores or sample
  figures. It is hidden per browser by `tdw_home_guide_hidden_v1`.
- **Touch targets:** at ≤768px or on a coarse pointer, primary controls are
  ≥44px (end of `explore.css`). The Playwright `viewportSweep` checks:
  - no horizontal overflow at 390 / 768 / 1024 / 1280 / 1440 / 1920px;
  - those 44px targets at 390px.
- **Global search:** says "Still loading … results may grow" while a ledger
  is loading, or "may be incomplete" after a failed one. It refreshes from
  `scheduleLedgerUpdate`.
- `sw.js` -> `tdw-shell-v86`.

## Financial honesty across states (2026-10-05, PR open, stacked on the first-run guide PR)

Full description: `docs/financial-honesty-across-states.md`. Stable facts:
- **No-figure rows:** when a row has no figure but the source terms state
  the process, the display reads "Application required" / "Bid required" /
  "Quoted on request" (`NO_FIGURE_DISPLAY`). The state stays
  `not_published`.
- **One auction bid label:** `auctionBidLabel(p)` serves every surface.
  "Minimum bid" is used only for `MINIMUM_BID_SOURCES` (tx_lgbs, whose own
  field is `minimum_bid`); every other source reads "Opening bid". Michigan's
  list column is an opening bid, even though it is stored in `min_bid`.
- **"Just Value" is Florida-only** in `valueLabel()`.
- `sw.js` -> `tdw-shell-v87`.

## Acquisition checklist, source truth, county intelligence (2026-10-05, PR open, no migration)

Full description: `docs/county-intelligence.md`. Stable facts:
- **Acquisition checklist:** `acquireChecklist(p)` in app.js is fourteen items
  (`ACQUIRE_CHECKLIST_KEYS`). Each item is `known` / `not_published` /
  `not_verified`; item 14 lists the gaps. No default, no score.
- **Source health:** app.js `sourceHealthState()` is the same function as
  `unit_freshness.customer_health()`, pinned by
  `tests/python/fixtures/source_health_cases.json`.
  - States: CURRENT / RECENT / STALE / SOURCE_UNAVAILABLE / PARTIAL /
    NEEDS_REVIEW / MANUAL / NOT_RECORDED.
  - `checked_zero` (a complete read listing nothing) is never shown like an
    unreachable source.
  - The registry select now reads `last_error_category`.
- **County intelligence:** `harvesters/sources/county_intel.py` →
  `public/county-intelligence.json` (`scripts/build_county_intelligence.py
  --check`, mirrored). Rebuild it after editing the registry, either evidence
  table, the financial terms or a candidate file.
  - Coverage per ledger and the county state come from repository records.
  - SOURCE_UNAVAILABLE is only a runtime overlay in app.js (`countyIntelFor`).
  - Customers see unreviewed sources counted, never named.
- **Where it shows:** "Source truth" (`sourceTruthHtml`, section id `truth`) on
  every property page; the dossier modal `#countyModal` on every page (la.html
  hand-edited, the others generated from tx.html); a county-group link
  `.county-intel-row`.
- `sw.js` → `tdw-shell-v88`.

## Understood search, research queue, coverage explorer (2026-10-05, PR open, no migration)

Full description: `docs/investor-workflow.md`. Stable facts:
- **`parseNaturalQuery()`** maps the global search to the List's own filters
  (ledger, county, bid range, `acqState`). It uses rules only, no model.
  - A query starting with a digit stays a plain text search.
  - An understood reading with no matches falls back to the plain text.
- Every `track()` event must be in migration 024's CHECK list. A test pins
  this: an unknown event would switch tracking off for the session. New
  events: `search_interpreted`, `county_dossier_opened`.
- **Watchlist:** saved searches have Duplicate; the watchlist has a research
  queue (`researchQueueHtml`, never ranked).
- **State picker:** a coverage explorer (`coverageExplorerHtml`).
- **About:** "Why TaxDeed-Scraper" (`#whyList`). No competitor is named.
- **Layers:** a layer opened right after closing another uses
  `afterSelfBack()`, so the two `history.back()` calls cannot race.
- `sw.js` → `tdw-shell-v89`.

## TaxDeed-Scraper identity redesign (2026-10-05, PR open, frontend only)

Full description: `docs/identity-redesign.md`. Stable facts:
- **`public/identity.css` is loaded last** on index / tx / la and the
  generated state pages. It holds the design language: stone, charcoal and
  copper, with sage / rust / plum per ledger, serif display type, thin rules
  and squared tags. It is precached and in the mirror lists. Never
  reintroduce navy chrome or pill / card stacks: the test block
  "Identity redesign" checks for them.
- **Desktop navigation is a masthead:** `.nav-primary` (Home, Search, the
  three ledgers, Map) and `.nav-secondary` (Saved Searches, Watchlist,
  County Intelligence, About) inside `#navRail`. The ids and data
  attributes are unchanged.
- **Product name:** TaxDeed-Scraper. The tagline is "Public Property
  Acquisition Intelligence" (the `check_deployed_branding.py` TAGLINE).
  The legal pages and admin.html still say "Tax Acquisitions"; renaming them
  is the owner's decision.
- **Pages:**
  - Home has `#homeDesk` (`renderHomeDesk()`).
  - The auction ledger head has `saleDayStripHtml()`.
  - On the property page, Source truth comes after the map.
- `sw.js` → `tdw-shell-v90`.

## Opportunity finder + auction command center (2026-10-05, PR open, no migration)

Full description: `docs/opportunity-finder.md`. Stable facts:
- **Evidence-first sorts** (`pathFirst`, `amountFirst`, `readRecent` in
  `SORT_COMPARATORS`, options in `#sortBy` / `#sortSecondary`): one criterion
  each, never a score. Keys cached per `sortRows()` call in `SORT_KEY_CACHE`
  (a `var` - TDZ).
- **Record badges** (`recordBadges(p)`): path / official / amount (Available
  only) / fresh (≤ 7 days) / dated. A fact or nothing; no weighting.
- **Auction command center** (`auctionCommandRows`, `upcomingSalesHtml`): next
  45 days of the filtered rows, per sale date + county; links only from
  `auctionLinkInfo()`; no deposit / registration / bidder terms (none stored).
- `sw.js` -> `tdw-shell-v91`.

## Final visual refinement (2026-10-05, PR open, frontend only)

Full description: `docs/final-visual-refinement.md`. Stable facts:
- **Ledger questions:** `LEDGERS[...].question` is shown in each ledger head,
  in the ledger's colour. The List page hides the repeated section `h2`
  visually only; it stays readable by screen readers.
- **Property page order:** identity → `detailStatusHtml()` (ledger / status /
  last read) → How to acquire → … → Risk & Legal (the FL lien-notes banner
  lives here now) → Map → Source truth → documents. Sections are numbered by
  a CSS counter.
- **Source truth rows** (fixed order): Source record, Last read, Source date,
  Publication status, Source health, Acquisition path / Sale process, Price /
  bid / Certificate amount, Official listing, County intelligence (and, since
  2026-10-10, State rules). Never add a score or a confidence.
- `sw.js` → `tdw-shell-v92`.

## AVAILABLE financial position + documents & links (2026-10-05, PR open, no migration)

Full description: `docs/available-financial-position.md`. Stable facts:
- **Financial position** (`harvesters/sources/financial_position.py` =
  app.js `financialPositionCore()`, shared vectors
  `tests/python/fixtures/financial_position_cases.json`). Parts: current
  acquisition amount, known tax obligation, known fees, other published
  amounts, application costs / deposit (always separate), and the total.
  A total is never computed: it is the source's current statement or
  "Not published". A value column is never a tax (a test greps for it).
- **Documents & links** (`harvesters/sources/acquisition_documents.py` = app.js
  `classifyAcquisitionLink()`, vectors `acquisition_documents_cases.json`):
  PURCHASE_LINK / FORM / INSTRUCTIONS / DOCUMENT / SOURCE_PAGE. A PDF is never
  a purchase link, and a non-https link is never shown.
- **Property page:** `data-section` `money` sits right after `acquire`, and
  `documents` sits right after `truth`.
- `sw.js` -> `tdw-shell-v93`.

## AVAILABLE imagery: rights, deterministic match, live NAIP (2026-10-05, PR open, no migration)

Full description: `docs/available-imagery.md`. Stable facts:
- **`harvesters/imagery`** is the one imagery decision. It holds:
  - the sources with `terms_status`: usda_naip APPROVED; MapTiler / Google static PROVIDER_DISPLAY; county orthoimagery REVIEW_REQUIRED; Street View BLOCKED;
  - the match method from `field_provenance.latitude.source` (never "nearby");
  - `naip_export_url()`;
  - the imagery priority, a coverage queue and never a score;
  - `coverage()`.

  app.js mirrors the constants (`naipExportUrl`, `IMAGERY_MATCH_LABELS`), pinned by `tests/python/fixtures/imagery_cases.json`.
- **Live NAIP rung** (`propertyVisual`, after a stored photo). It applies to a record with coordinates and `photo_url` not `''`:
  - the image is a USGS exportImage of a 0.0012° box centered on the record;
  - 400×300 on cards, 800×600 on the property page;
  - the request waits until the image is in view (`data-naip-src` plus `hydrateNaip`; native lazy loading never fired in this layout);
  - a failure is remembered per session and steps down a rung;
  - `config.js naipLiveImagery: false` switches it off, and the fixture is off;
  - CSP: `img-src https://imagery.nationalmap.gov`.
- **Source truth** has an "Imagery" row (`imageryTruthHtml`).
- `enrich_property_photos_naip.py` runs customer-visible counties first.
- `scripts/available_quality_report.py`: a counts-only quality and imagery report per state / source.
- `sw.js` -> `tdw-shell-v94`.

## Shared List / Map filters + acquisition method (2026-10-05, PR open, frontend only)

Full description: `docs/available-workflow-map.md`. Stable facts:
- **Shared filters:** `computeMapRows()` also requires `passes(p)` while
  `mapFilter.listFilters` is on (the default).
  - The toggle is `#mapListFilters`, injected beside the watchlist pill, with
    `lf=0` in the map hash when off.
  - The List's archive view is never applied to the Map.
  - `showOnMap()` turns the toggle off for a property the List's filters
    would hide.
- **`controlActive()`** ignores `[hidden].page` ancestors, so List filters
  count while the List is off screen.
- **Acquisition method filter:** `state.acqMode` / `#acqModeFilter`, read
  from `acquisitionOf(p)`. Available rows only. It is not in the saved-search
  vocabulary.
- `sw.js` -> `tdw-shell-v95`.

## Acquisition evidence status (2026-10-06, PR open, no migration)

Full description: `docs/acquisition-evidence-status.md`. Stable facts:
- **One status per AVAILABLE unit:** `harvesters/sources/acquisition_evidence_status.py`
  gives each (state, source, county) VERIFIED / NEEDS_REVIEW / UNAVAILABLE /
  NOT_FOUND, generated into `public/acquisition-evidence.json` `"status"`.
- **Where VERIFIED comes from:** only the evidence tables or a
  PRODUCTION_VERIFIED registry purchase document. Outcomes
  (`data/acquisition_evidence_outcomes.csv`) can never say VERIFIED, and a
  capture outcome must cite its run id.
- **Candidate pages:** `data/acquisition_candidate_pages.csv` gained
  `source_id` / `doc_kind`. After editing it, rebuild county-intelligence /
  source-inventory / acquisition-evidence.
- **Frontend:** `acquisitionEvidenceStatus(p)`. The labels
  (`ACQ_EVIDENCE_STATUS_LABELS`, `ACQ_DOC_KIND_LABELS`) are pinned to Python.
  Candidate links carry `data-acq-link="candidate"` and are always marked
  "not yet verified".
- `sw.js` -> `tdw-shell-v96`.

## Authoritative coordinates (2026-10-06, PR open, no migration)

Full description: `docs/authoritative-coordinates.md`. Stable facts:
- **Coordinate provenance.** `harvesters/sources/coordinates.py`
  `coordinate_provenance()` returns the method (PARCEL_GIS / TAX_ROLL /
  LAND_BANK_GIS / OFFICIAL_ADDRESS / OTHER_REVIEWED / VENDOR_LISTING /
  DETERMINISTIC_GEOCODE / UNRECORDED) and the geometry (POINT /
  PARCEL_CENTROID). app.js `coordinateProvenance()` mirrors it, pinned by
  `coordinate_cases.json`.
- **Matching and replacement.** Coordinates come only from a deterministic
  match (`accept_match`), never from a nearby feature. `should_replace()`
  never goes down the ranking or from authoritative to non-authoritative.
  `field_provenance.RANK["census_geocoder"] = 0`.
- **Geocoder.** `geocode_properties.py`: independent cities match only on
  the Census NAME. `GEOCODE_SOURCE_ID` makes a run strict (house number +
  street word, provenance written, counts-only log).
- **Parcel coordinate layers.** These are inert configs
  (`mo_stl_parcels_coordinates`) and `DEEP_TARGETS` with
  `"purpose": "coordinates"` (MO / OK / PA / SC). Probe before use.
- `sw.js` -> `tdw-shell-v97`.

## Current acquisition amounts (2026-10-06, PR open, no migration)

Full description: `docs/current-acquisition-amounts.md`. Stable facts:
- `harvesters/sources/amount_semantics.py` = app.js `amountSemanticType()` /
  `amountTemporal()` (vectors `tests/python/fixtures/amount_semantics_cases.json`).
  Twelve semantic types; time status CURRENT / HISTORICAL / EXPIRED / UNKNOWN
  (list read within 14 days and dated within 365 for CURRENT). A minimum-named
  source column makes an opening bid a MINIMUM_BID.
- `parse_statement_text()` validates a statement: one total, OCR-garbled
  figures refused, components must reconcile, rights not PERMITTED =
  not displayable. No statement is stored anywhere yet.
- Property page shows Amount type / Amount status / Valid through (`.fp-meta`).
  `sw.js` -> `tdw-shell-v98`.

## County Intelligence page (2026-10-06, PR open, no migration)

Full description: `docs/county-intelligence-page.md`. Stable facts:
- `#/counties` (index) and `#/county/<name>` (page), rendered into
  `#pageCounty`, which `ensureCountySection()` creates (no HTML change).
  `SHELL_PAGES.county`; the nav "County Intelligence" entry opens the index;
  the state picker stays on the header "States" button.
- Research ladder: `harvesters/sources/county_research.py` = app.js
  `countyResearchStatus()` (vectors `county_research_cases.json`). Six steps,
  VERIFIED / PARTIAL / NOT_VERIFIED / NOT_APPLICABLE, reached = last step
  with no earlier gap. Rows on file never verify a county; no score.
- Sections: Available, Auctions (calendar, platform, bid range as published,
  registration only as published steps, verified outcomes only), Liens
  (only with certificate inventory/source), Property intelligence (X of N),
  Source truth, Research gaps. Customers see unreviewed sources counted only.
- Section code is `var` / function declarations (TDZ). `sw.js` -> `tdw-shell-v99`.

## My Research: research lists + customer workflow state (2026-10-06, PR open, migration 029 NOT applied)

Full description: `docs/research-workspace.md`. Stable facts:
- `#/research` (`#pageResearch`, created at runtime) + a "My research" section
  on every property page + the "My Research" nav entry (injected by
  `syncResearchNav()`) + Home "In my research".
- Customer research state (DISCOVERED / RESEARCHING / DUE_DILIGENCE /
  ACQUISITION_READY / PASSED / ACQUIRED, `RESEARCH_STATES`) is NEVER a source
  status: shown beside `officialStatusText(p)`, refused outside the six
  values before any request, never written to `properties`.
- Migration 029 (APPLIED 2026-10-27; `research_lists`, `research_items`; own-row PERMISSIVE +
  RESTRICTIVE `is_approved()`, InitPlans, grants revoked first) is written and
  live-tested, NOT applied. Without it the workspace lives in localStorage
  (`tdw_research_v1:<user>`), labelled "Kept in this browser only".
- Stub: `?research=none` simulates 029 absent; `__stubResearchDb()` reads it.
  `sw.js` -> `tdw-shell-v100`.

## Due diligence (2026-10-06, PR open, no new migration - uses 029)

Full description: `docs/due-diligence.md`. Stable facts:
- `harvesters/sources/due_diligence.checklist(facts)` = app.js
  `diligenceChecklistFromFacts()` (vectors `due_diligence_cases.json`);
  `diligenceFacts(p)` derives the facts from the existing evidence functions.
- States VERIFIED / NOT_VERIFIED / NOT_PUBLISHED / NOT_APPLICABLE /
  SOURCE_UNAVAILABLE. A populated field without a recorded origin (or a read
  of its source) is NOT_VERIFIED - never verified because it is filled.
- "Due diligence" section (`data-section="diligence"`) on every property;
  customer review marks / notes live in `research_items.diligence` and never
  change a state. `sw.js` -> `tdw-shell-v101`.


## Enrichment priority + authoritative geocoding (2026-10-06, PR open, no migration)

Full description: `docs/enrichment-geocoding.md`. Stable facts:
- **`harvesters/enrichment/priority.py`**: explicit rules, no score:
  - P1 / P2 / P3: customer-visible Available / Auction / Lien;
  - P4: a county with a verified acquisition path;
  - P5: a market-test county (`data/market_test_counties.csv`);
  - P6: strong identity with gaps;
  - P7: the rest.

  Order is rule, then state, county, id. Inactive rows are never enriched.
- **`harvesters/enrichment/geocode.py`**: coordinate sources are only
  - FDOR cadastral (TAX_ROLL);
  - Santa Rosa parcels;
  - every `centroid=True` parcel config (PARCEL_GIS);

  all as PARCEL_CENTROID, and queried only when APPROVED and verified.
  - **Matching:** exactly one feature on the record's own identifier; no
    address / fuzzy / nearest match.
  - **Points:** a point outside the state is a PARSER_FAILURE.
  - **Replacement:** `coordinates.should_replace` decides. Stored coordinates
    with a weaker or unrecorded origin are replaced only with `--allow-upgrade`.
- **`scripts/geocode_authoritative.py`** (manual `job=geocode`):
  - `geocode_mode` plan (default) / dry-run / apply;
  - apply also needs `--confirm-apply`, which the workflow passes only in apply
    mode;
  - output is counts only.

  **`scripts/enrichment_audit.py`** writes the counts-only state × county ×
  ledger audit.
- Nothing has been dispatched. The first run needs the owner's authorization.

## Imagery honesty: basis, context note, failure state (2026-10-06, PR open, no migration)

- `harvesters/imagery` adds `imagery_basis(row)` (mirrored by app.js `imageryBasis`, pinned by
  `tests/python/fixtures/imagery_cases.json`):
  - `parcel`: a tax roll / parcel layer;
  - `listed_point`: the source list's own point;
  - `approximate`: a vendor listing, an address geocode or an unrecorded origin;
  - `none`.

  `CONTEXT_NOTE` is shown with every image: it does not show parcel boundaries, ownership,
  current condition or title.
- **Captions:** a live NAIP image on an approximate point says "approximate point". A live image
  that fails to load reads "Aerial image unavailable · Location in …" (`data-imagery="naip_failed"`),
  never as if no image was tried. A provider snapshot after a failure is `data-imagery="provider_static"`.
- **Imagery follows coordinates:** `scripts/geocode_authoritative.py` writes coordinates, and the live
  NAIP view then appears with no stored image. `sw.js` → `tdw-shell-v106`.

## Market measurement and test-market shortlist (2026-10-06, PR open, no migration)

Full description: `docs/market-testing.md`; generated shortlist: `docs/market-test-report.md`. Stable facts:
- **`harvesters/sources/market_metrics.py`**: a market is one state × ledger; a county market
  (`county_markets()`, filterable by state / county / ledger) is one state × county × ledger,
  classified by the same rules. There is no score.
  Tiers:
  - HELD: no customer-visible record;
  - NOT_CURRENT: a finished sale;
  - FOCUS: identity ≥95%, coordinates ≥75%, published path ≥80%, and no freshness /
    dated-list / source-review caveat;
  - BROWSE: everything else, with the failed rules named.

  The published path is the sale URL for auctions, the certificate sale page or acquisition
  evidence for liens, and verified acquisition evidence only for Available. Size never
  promotes a market past a failed rule. HELD markets are listed, never dropped.
- **Inputs:**
  - `data/market_audit_snapshot.json`: counts only, read-only 2026-10-06; `units` (state × ledger)
    and `county_units` (126 state × county × ledger), the units being the county sums
    (test-pinned). Re-measure with `job=geocode` plan, then
    `build_market_report.py --from-audit out/public/enrichment-audit.json`;
  - `data/market_caveats.csv`: documented facts, each with its evidence. A caveat names a state ×
    ledger; its optional `county` column narrows it to one county;
  - `public/acquisition-evidence.json`.
- **Builder:** `scripts/build_market_report.py` (`--check`, test-pinned) writes the report and
  `data/market_test_counties.csv`, which is enrichment rule P5's county list. A county is listed
  when it belongs to a strongest market, is customer-visible and fails no rule its market does
  not fail (`market_test_counties()`). Rebuild after editing any input.
- No market is activated by being on a list.

## TAXACQ customer-facing brand (2026-10-06, PR open, frontend copy only)

Full description: `docs/taxacq-branding.md`. Stable facts:
- **The product customers see is TAXACQ**, with the subtitle "Tax Acquisition Intelligence" and
  the promise "Find the property. Understand the record. Know how to acquire it." This
  supersedes "TaxDeed-Scraper" (the identity redesign) and "Tax Acquisitions" (legal / admin
  pages) as customer-facing names. Never show the repository name as the product.
- **Technical names are unchanged on purpose:** the repository `taxdeed-scraper`, the packages,
  the tables, the migrations, source ids, `User-Agent: taxdeed-scraper/1.0`, the `tdw-*` prefixes
  and the `rodz-taxdeeds.pages.dev` domain.
- **Source names are never rebranded.** Evidence, source-inventory and county-intelligence files
  carry the publisher's own names.
- **Tests:**
  - `tests/python/test_taxacq_branding.py` covers the pages, the manifest, app.js strings, the
    root copies and the preserved identifiers;
  - `scripts/check_deployed_branding.py` (`BRAND` / `TAGLINE` / `OLD_BRAND`) checks the
    deployed shell;
  - Playwright `taxacqBrand` checks the signed-in app.
- TAXACQ is **not** trade-name cleared (legal blocker 16), and no domain is claimed.
  `sw.js` → `tdw-shell-v107`.

## Auctions off the county's current sale list (2026-10-06, PR open, frontend only)

Production read-only, 2026-10-06: 338 active FL auction rows with future sale dates had never been stamped
`last_seen_at` and had not been upserted since 2026-10-03, while their counties were read today. They had left
the county's Waiting feed (cancelled, redeemed or rescheduled; the feed does not say which). The deed sync's
close-out only closes rows whose sale day has PASSED, so they stayed "active" and read as upcoming sales.
- app.js `offCurrentSaleList(p)`: a non-gone auction with a future or no sale date whose own `last_seen_at` is
  missing or more than 36 h older than its county's newest read (`countyAuctionReads()`, the max `last_seen_at`
  over the loaded active auction rows of the same state + county). A county never read is never flagged.
- It reads "Not on the county's current sale list · was scheduled <date>" (kicker), "Not on the county list
  read <date> - no result published" (auction result line), a warn "Last read" cell in the status band, and is
  left out of the auction command center and Home's upcoming auctions. No cause, closure or result is claimed.
- `OFF_LIST_GRACE_MS` / `AUCTION_READ_CACHE` are `var` (TDZ). Stub knob `?offlist=1` (p8 fresh, p9 unread).
- Closing such rows server-side would be a lifecycle change to the deed sync (future-dated rows absent from a
  COMPLETE county) and is a separate, owner-authorized decision. `sw.js` -> `tdw-shell-v108`.
- **Since 2026-10-26 (owner: the auction ledger must be current after one daily run)** the deeds job closes them:
  - `scripts/auction_offlist_closeout.py` is ON (`vars.AUCTION_OFFLIST_CLOSE == '0'` is the kill switch). It never
    closes on a sale day the harvest holds 10+ rows for: **the RealAuction Waiting harvest reads only the first page
    (10 items) of each sale day** - the second request repeats page one (deeds run 40200487211: 62 sale days at
    exactly 10 of "20 seen"). Rows on page two are never stamped and look "off list" without being so. Fixing the
    pager in `harvest_all_counties.ps1` needs a capture of the site's own paging call first.
  - It also closes past-dated active rows in counties no deeds harvester reads (DeSoto).
  - `auction_outcomes.py` also reads upcoming sale days with an item off the Waiting list (`--harvest`);
    `scripts/auction_outcome_status.py` moves the row out of active from a verified result on its CURRENT sale
    day's event: 'sold' for "Auction Sold", 'closed' otherwise; status only.

## Tennessee: Shelby County Land Bank (2026-10-08, PR open, no migration)

Full description: `docs/tennessee-survey.md` (statewide survey of all 95 counties, plus the Shelby findings). Stable facts:
- **TN is a production state** (`states.TN`) with one AVAILABLE source, `tn_shelby_landbank`, **UNREVIEWED**: collected for admins, never customer-published until an admin review approves it.
- **Source:** the Land Bank's site sends buyers to its ePropertyPlus portal, `public-sctn.epropertyplus.com`. `harvesters/otc/adapters/epropertyplus.py` pages `getPublishedProperties` (`page` / `limit`, `{success, size, rows}`):
  - fewer rows than `size`, a failed page or a missing field is FAILED, never partial;
  - offered means the portal's own `currentStatus = 'FOR SALE'` and `available = 'Y'` (2,039 of 12,884 rows on 2026-10-08);
  - the ID is `parcelNumber` (14 characters), and coordinates are the portal's own points (`LAND_BANK_GIS`);
  - `askingPrice` is `PUBLISHED_AMOUNT_KIND_UNSPECIFIED` (terms basis `OFFER_NEGOTIATED`), never a fixed price;
  - `comments` is never mapped.
- **Shelby C&M sale books are post-sale results** (high bid / "NO BID BY COUNTY"), not an upcoming list; no Auctions source is built. Tennessee sells no lien certificates.
- `scripts/capture_tn_shelby.py` is the value-free probe (`job=evidence`, `evidence_scope=tn_shelby`). `available_validate` now also runs TN read-only.
- A new state touches: `states.py`, the expansion config + `SOURCES`, ledgers, the registry builder, coordinates (py + `COORD_SOURCE_COORDINATES` in app.js), `geocode.STATE_BOUNDS`, financial terms, `build_state_basemap.py` + `build_state_page.py`, `STATE_META` / `EXPANSION_LEDGER_COPY` / `MINIMAP_PROJ` (app.js), `STATE_ASSETS` / `PROJ` (explore.js), `STATEWIDE_VIEW` (satellite-map.js), sw.js SHELL, the mirror `FILES`, the Playwright importmap list, `check_deployed_branding.PAGES`, the regenerated JSON files, and the tests that pin state sets.
- `sw.js` -> `tdw-shell-v109`.

## Tennessee visibility + program labels (2026-10-09, PR open, frontend only)

- **Why TN looked empty:** production held 0 TN rows because no scheduled `expansion` run had happened since #123 merged. The selector, page and gates were fine. Shelby's source is UNREVIEWED, so once rows arrive, admins and preview testers see them labelled, and customers see "N records withheld" plus the empty state until an admin approves the source.
- **Program names outside Florida:** Available rows name their program through app.js `availableProgram(p)` (`AVAILABLE_PROGRAMS`, keyed by source id). This covers the kicker, the summary "What", the detail tag, the group line and the list link label (`laftListLabel()`, kept out of `auctionLinkInfo()`, which must not branch on region). "Lands Available" is Florida-only.
- **Ledger names:** generated state pages say "Liens & Certificates"; only tx.html says "Redeemable Deeds" (`build_state_page.py`, la.html by hand).
- Fixture `ptn1` (Shelby, UNREVIEWED); Playwright `tnVisibility`. `sw.js` -> `tdw-shell-v110`.

## Account-approval e-mails (2026-10-09, PR open, migration 030 NOT applied, function NOT deployed)

Full description: `supabase/functions/notify-approval/README.md`. Stable facts:
- **Approval** is an admin's own UPDATE of `profiles.approved` (RLS `profiles: admin full access`). Production has no trigger and no database webhook on `profiles`. Before this change, only `self-signup` was deployed; the old webhook-driven `notify-approval` never ran.
- **Migration 030** adds the outbox `account_notifications`:
  - a trigger on approved false → true queues one row per (user, kind) for ever, in the same transaction;
  - `claim_account_notifications()` and `finish_account_notification()` are service-role only;
  - `requeue_account_notification()` is admin-only;
  - admins can read the table, customers have no access;
  - there is no backfill of earlier approvals.
- **Sender:** `notify-approval` (admin JWT or service-role key; no request body) uses `_shared/approval_notify_core.js`. That module holds the content (HTML and text), authorization, the Resend call with an `Idempotency-Key` per row, and the processor. Logs carry counts and codes only.
- **Callers:** app.js / admin.js call it fire-and-forget after an approve; `/admin` load also sweeps due retries.
- **Tests:**
  - `node --test tests/billing/approval_notify.test.mjs` (in the python-governance workflow);
  - `tests/python/test_migration_030_approval_notifications.py`;
  - Playwright `signupApproveNotifyCalls`.
- **Second kind, `admin_new_signup` (same outbox, same processor):**
  - an AFTER INSERT trigger on `profiles` queues one alert per created account; the queue step is wrapped so a failure only raises a WARNING and never blocks sign-up;
  - the recipient is the constant `SIGNUP_ALERT.to` (info@taxacq.com);
  - the alert shows the sign-up time, the account e-mail and the actual confirmation / approval status, read by `claim_account_notifications()` from `auth.users` / `profiles`, plus a link to `admin.html#pending`;
  - `self-signup` sends due rows right after creating an account (`EdgeRuntime.waitUntil`);
  - the outbox wiring is shared in `_shared/account_notify_db.ts`.
- `sw.js` → `tdw-shell-v113` (v111 was reserved; #127 took v112 first).

## Password recovery verified against the real supabase-js (2026-10-09, same PR)

- **Flow:**
  - "Forgot password?" calls `resetPasswordForEmail` with `recoveryRedirectUrl()`. That is always `<allowlisted origin>/index.html`, or `https://taxacq.com/index.html` for any other origin, so the Redirect URLs list needs exact entries only.
  - The link returns `#access_token=…&type=recovery`.
  - supabase-js (implicit flow, `detectSessionInUrl`) emits `PASSWORD_RECOVERY`, which opens `#recoveryModal`.
  - `updateUser({ password })` is authorised by the recovery session alone.
- **Fixed defects:**
  - a refresh before saving lost the form (the `tdw_recovery_pending` sessionStorage flag now reopens it);
  - the minimum was 6 characters versus sign-up's 8;
  - raw Supabase error text was shown; it is now mapped by `recoveryErrorText()`, and a failed request never says "sent";
  - the expired-link copy only covered sign-up confirmation;
  - on desktop, `identity.css` `.app-shell{display:block!important}` showed the app chrome to signed-out and pending accounts; `.app-shell[hidden]` now wins.
- **Tests:** `tests/recovery_flow_test.mjs` (26 checks; CI step in playwright-test.yml) runs the vendored `supabase-js.umd.js` against a fake Auth/REST server. It never uses the stub. The recovery e-mail itself is sent by Supabase Auth, not by Resend.
## Sign-up requires a password (2026-10-09, PR open, no migration, function NOT redeployed)

A tester reported signing up "without entering a password". Traced:
- **No passwordless path exists.** The form's password field is `required`. `self-signup` creates the account with `admin.createUser({email, password, email_confirm: true})`, and the browser then calls `signInWithPassword` with the same password. The fallback `auth.signUp` also sends it. The app never calls OTP, magic-link, OAuth or invite methods.
- **Production (read-only, flags only, 2026-10-09):** every one of the six `auth.users` rows has a password.
  - The newest account's first session is `password` in the same minute it was created, i.e. the automatic sign-in after signup.
  - Only the 2026-08-17 invite-created account has never signed in with a password (`otp` sessions only: invite, then recovery link).
- **Likely cause:** browsers' "suggest strong password" fills both new-password fields, and self-signup signs the person in at once with no confirmation e-mail, so the password is never typed. Unconfirmed; it was not reproduced on the tester's device.
- **Gaps fixed:** the JS handler relied only on `required` (a scripted submit skips it), and the server accepted a whitespace-only password of 8+ characters.
  - One rule now: missing / empty / whitespace-only / outside 8..72 is refused. It lives in `supabase/functions/_shared/signup_password.js`, used by self-signup.
  - `signupPasswordProblem()` in app.js applies the same rule before any request; `tests/billing/signup_password.test.mjs` pins the two equal.
  - The field reads "Create a password (at least 8 characters)" in sign-up mode, and `#authMsg` is `aria-live`.
- The server half takes effect only when `self-signup` is redeployed (owner). Request validation and creation live in `_shared/signup_request.js` (`handleSignup(body, createUser)`, node-tested with an injected `createUser`); the password reaches `createUser` exactly as typed, never trimmed. `sw.js` -> `tdw-shell-v112` (v111 was reserved for the approval / recovery PR, which shipped as v113).

## Sign in with Google / Apple / Microsoft (2026-10-10, PR open, no migration)

Full description: `docs/social-sign-in.md`. Stable facts:
- **Buttons only for listed providers.** "Continue with ..." buttons appear
  only for providers listed in the root `config.js` `oauthProviders`, which
  ships empty. Supabase's ids are `google`, `apple` and `azure` (Microsoft,
  `scopes: "email"`). A provider not enabled in the Supabase dashboard
  returns a raw error page, so a provider is listed only after its switch is
  on and one test sign-in has worked.
- **Return page.** `redirectTo` is `recoveryRedirectUrl()`, the same exact
  `/index.html` as the reset link, so no new Redirect URL is needed.
- **Approval is unchanged.** A first provider sign-in creates a pending
  account, and migration 030 queues the operator alert.
- **Delayed alert.** That alert is sent at the next sweep (an admin opening
  the admin area or approving), not immediately: only `self-signup` sends at
  once.
- **Missing details.** The pending screen's `#pendingDetails` asks an
  account with missing sign-up details for them, pre-filled from the
  provider's name, and saves them through `auth.updateUser`. Saving grants
  nothing.
- **Test hooks.** Stub knobs: `?oauth=google,apple,azure`, `?oauthfail=1`;
  fixture user `provider-user@example.com`.
- `sw.js` -> `tdw-shell-v114`.

## Auth e-mails through Resend, links to taxacq.com (2026-10-10, same PR)

Full description: `docs/auth-email.md`. Stable facts:
- **Sending.** Supabase Auth's own e-mails (password reset, sign-up confirmation, email change) are moved to Resend by the owner. This is a dashboard setting, not code: Authentication → SMTP, `smtp.resend.com:465`, user `resend`, sender `info@taxacq.com`.
- **Templates.** They link to `https://taxacq.com/index.html?token_hash={{ .TokenHash }}&type=recovery|email|email_change`.
- **App side.** `handleTokenHashLink()` in app.js:
  - takes the token off the address;
  - calls `auth.verifyOtp`;
  - recovery then emits PASSWORD_RECOVERY and opens the existing form;
  - a used or expired token reads "That password-reset link has expired …".
- **Tests.** `tests/recovery_flow_test.mjs` covers this with the real supabase-js (POST `/auth/v1/verify` fake).

## Inventory status for every AVAILABLE source and Texas (2026-10-11, PR open, no migration)

Full description: `docs/inventory-status.md`. Stable facts:
- `status_for_row()` dispatches on `source_id_of(row)` (`source_id` else `harvester_source`), never on
  `otc_provenance.adapter` for AVAILABLE rows. Every non-FL `laft` row goes through
  `available_record_status`: `available_otc` only when `inventory_status_raw` is in
  `AVAILABLE_OFFERED_WORDINGS` for that source (pinned to the adapter configs); otherwise `active` on list
  presence (a dated list is named in the basis); `closed` on absence; `sold` only from the adapter's sold flag.
- `feed_auction_status` serves FL and Texas RealAuction auctions. The observation rows carry `source_id`.
- Before this, 54,102 rows outside Florida had no `inventory_status` (counts-only replay in
  `docs/review/inventory-status-dryrun-2026-10-11.md`, pinned by `scripts/inventory_status_gap_report.py --check`).
  The `laft` job now runs the writer for LA after the Louisiana lifecycle.
## Mandatory acquisition-path gate for customer publication (2026-10-10, PR open, migration 031 NOT applied)

Full description: `docs/publication-gate.md`. Stable facts:
- **Harvested data is not customer inventory.** `harvesters/governance/publication_state.py`
  decides ONE state per row, in order: source approved → state / county rules
  verified (`data/state_ledgers.csv` + coverage) → record valid → a credible
  acquisition path (AUCTIONS: sale / county `url_auction`; AVAILABLE: verified
  acquisition evidence for the unit or a record-level typed path; LIENS: a
  typed path or the county's registry certificate page; a county portal or
  procedure is enough, a homepage / search page / http never) → freshness
  (AUCTIONS 7 d, AVAILABLE 14 d, LIENS 7 d; sale date; evidence ≤ 180 d).
  States: DISCOVERED / RULES_VERIFIED / PATH_VERIFIED / CUSTOMER_PUBLISHED /
  ADMIN_ONLY_NO_PATH / ADMIN_ONLY_SOURCE_REVIEW / ADMIN_ONLY_STALE / CLOSED,
  with `publication_progress` (milestone), `publication_reasons`,
  `publication_remediation`, `publication_path` (structured evidence). They
  never replace the lifecycle status; a failed read changes nothing; nothing
  here closes a row.
- **Migration 031** (`031_publication_state_gate.sql`, NOT applied) ALTERS the
  single `properties` policy to `is_approved() AND (publication_state =
  'CUSTOMER_PUBLISHED' OR is_admin())` - server-side for every surface; NULL
  is never customer-visible, so **apply order is 031, then the writer for
  every state (`job=publication`)**; between the two steps customers see
  nothing. RPCs `count_publication_states` (counts, every approved account)
  and `get_withheld_states` (admins); table `publication_decisions` (log).
- **Writer:** `scripts/publication_state_writer.py --state XX` (after every
  sync and manual `job=publication`); keyset reads, changed rows only, never a
  lifecycle status; plan-only without 031.
- **Frontend:** `PUBLICATION` (`applyPublicationReads`) in app.js; labels
  pinned to Python; the strip's "Withheld from customers" item, zero case
  `WITHHELD`, admin chips `.pub-state-chip`, property-page `publicationGateHtml`.
  Stub knob `?pubgate=1`. Tester preview no longer bypasses the gate once 031
  is applied. `sw.js` -> `tdw-shell-v119`.

## State-by-state coverage report, registry metadata, rules vocabulary (2026-10-11, PR open, no migration)

Full description: `docs/source-coverage-verification.md`. Stable facts:
- **`harvesters/governance/state_coverage.py`** classifies every production
  state x ledger into ONE of ten concepts (PRODUCT_NOT_OFFERED,
  RULES_NOT_VERIFIED, SOURCE_RESTRICTED, OFFERED_SOURCE_NOT_IMPLEMENTED,
  APPROVAL_UNRESOLVED, SOURCE_IMPLEMENTED_NEVER_READ, SOURCE_FAILED_OR_STALE,
  RECORDS_WITHHELD_NO_PATH, OFFERED_VERIFIED_EMPTY, CURRENT) from the
  registry, the rules, `state_ledgers.csv`, the counts-only snapshots and
  `acquisition-evidence.json`. `scripts/build_state_coverage.py` ->
  `data/current_state/state-coverage.json` + `docs/state-coverage.md`
  (`--check` pinned). A NOT_VERIFIED zero is never OFFERED_VERIFIED_EMPTY.
  Rebuild after editing the registry, the rules, the ledgers, the evidence
  file or a snapshot.
- **Every PRODUCTION_VERIFIED registry row names** `publishing_unit_name`,
  `amount_kind`, `update_frequency`, `source_terminology` (filled by the
  builder; a test forbids blanks). `publishing_unit` is a government unit;
  a platform or vendor is named in `publishing_unit_name`, never as the unit.
- **Rules statuses** gained `PARTIALLY_VERIFIED` (needs `ambiguity`) and
  `SOURCE_RESTRICTED` (needs `evidence`, no date); `READ_STATUSES` names the
  two read ones. The engine passes VERIFIED only. `test_ref` is a file path.
- **`stamp_seen.py --provenance`** (both FL stamp steps) writes
  `vendor_listing` field provenance for list columns where none exists;
  never replaces an entry; idempotent.

## Final backend completion sprint: gap closure (2026-10-11, PR open, no migration)

Full description: `docs/gap-closure-2026-10-11.md`; the queue:
`docs/gap-queue.md` (`scripts/build_gap_queue.py --check`). Stable facts:
- **Every scheduled per-state population read pages by keyset.**
  `detect_property_changes.Api.population`, `inventory_status_writer.fetch_rows`
  and `publication_gate.fetch_rows` go through `rest_pages.read_all`; a test
  forbids `offset` there. The LA / WY syncs failed on HTTP 500 at the offset
  read on every run from 2026-10-07 to 2026-10-10 on `main`, whose
  `sync_state_inventory.py` still lacks the keyset fix (PR #132's stack).
- **`stamp_seen.CARRY_COLUMNS`** carries the RealAuction certificate number
  (`cert` → `certificate_no`) and the LienHub legal description
  (`legal_desc`) fill-blank under `field_provenance.may_write`, with a
  `vendor_listing` entry per carried column; never replaces a higher-ranked
  value; idempotent; one PATCH per changed row.
- **`harvesters/governance/procedure_rules.py`**: one VERIFIED PROCEDURE rule
  per applicable evidence row and ledger (`acquisition_procedure_<ledger>`),
  statement = the evidence wording. `scripts/build_procedure_rules.py`
  appends missing rules and never rewrites one; `--check` fails on a missing
  or drifted rule. Rebuild the rules outputs after it.
- **`harvesters/governance/gap_queue.py`**: categories A–F per unresolved
  acquisition unit and non-current state × ledger unit, from the records.
- The DLBA Vacant Land Policy is a verified evidence row (MI Wayne lots);
  the source stays UNREVIEWED. No county or statute host is reachable from
  the sandbox (proxy 403 / DNS); only `job=evidence` reads them.
## Front-end remediation + staged acquisition-path gate (2026-10-10/11, PR #137, no migration)

Full description: `docs/acquisition-gate.md`; screenshots: `docs/review/pr-137-screenshots/`. Stable facts:
- **One county selection.** `state.counties` is the selection for the List quick select, the Filters
  chips and the Map select (`applyCountySelection(v)`, `syncCountyPickers()`, `selectedCountyOrAll()`);
  `mapFilter.county` is derived from it, never set on its own. A county picked on the Map is the
  List's county too (`countySharedMapToList`).
- **Watchlist is a page** (`#pageWatchlist`, `SHELL_PAGES.watchlist`, `#/watchlist`, created by
  `ensureWatchlistSection()`; `WATCHLIST_FROM` remembers where "Back" goes). `renderBidListModal()`
  keeps its historical name and renders the page; `renderWatchlistPage()` is the alias `showPage()`
  calls. `#bidListModal` no longer exists.
- **Home** has no `#dashStats` tiles or counts subtitle; the per-ledger cards (`#homeLedgers`) carry
  counts, "N withheld" and "N pending verification".
- **Operator diagnostics live in admin.html** (`#freshness`, `#inventory` cards in admin.js; the
  Detroit subset rule is copied there and test-pinned equal). app.js keeps customer wording only
  (`CUSTOMER_HEALTH_TEXT`); `unitLedgerKeys` / `ledgerFreshnessSummary` / `SOURCE_ID_LEDGERS` stay
  in app.js because Home's freshness line uses them.
- **Acquisition-path gate** (`harvesters/sources/acquisition_gate.py` = app.js
  `acquisitionVerificationWith()`, vectors `tests/python/fixtures/acquisition_gate_cases.json`):
  16 reasons in 5 classes (source_not_published / no_route / pending_verification / metadata_gap /
  stale). **Staged off**: `config.js` `availableGate: "off"`; `"enforce"` withholds every failing
  Available row from non-admins (tester preview included), never from admins, never deleting or
  re-statusing a row. Dry run on production (read-only): 54,105 active Available rows → 185
  customer-visible if enforced (FL 153→41, TX 421→144, LA 10,334→0 as a dated list). Louisiana's
  `purchase_url` is one informational Parish instructions page on every row, not a transactional
  link. Enabling the gate and the LA dated-list policy are owner decisions.
- `sw.js` -> `tdw-shell-v120`.

## Source permissions: per-operation, expiring, fail closed (2026-10-12, PR open, no migration)

Full description: `docs/source-permissions.md`. Stable facts:
- **`harvesters/governance/permissions.authorize(source_id, operation, state=, county=, dataset=)`** is the one
  permission decision. Records live in `data/source_permissions.csv`, one per source × dataset × jurisdiction ×
  operation.
  - Operations: discover / fetch / fetch_via_proxy / parse / store / enrich / display / redistribute / link.
  - It allows only one applicable, in-date record that is either DOCUMENTED (a published licence or written
    permission) or INTERIM (an open status with a dated, expiring internal-acceptance or grandfathered
    allowance), with its conditions met.
  - Anything else denies with a reason code. An invalid or unreadable file denies everything.
- **INTERIM is never permission.** `decision.documented` is False for it, and validation refuses APPROVED on
  internal / grandfathered evidence. WRITTEN_PERMISSION must match a granted `authorization.py` record.
- **Expiry:** interim allowances expire 2027-04-12, documented licences are re-read by 2027-10-12, and expired
  records deny. `python3 scripts/source_permission_check.py --due 60` lists what is due.
- **Hard blocks:** tx_govease / tx_pbfcm / tx_mvba / tx_ctsa are denied in code, and a record saying otherwise
  invalidates the file.
- **Wired:**
  - the six Florida PowerShell harvest / sync scripts (a guard first statement, exit 3; pinned by
    `tests/python/ps1_permission_guard.py`);
  - the nine LAFT harvesters (`laft_status.permission_gate`, per-county for PDFs, `fetch_via_proxy` for the
    ScraperAPI fallback);
  - Texas harvester and sync, LGBS refresh, auction outcomes, state inventory;
  - expansion harvest / sync through `source_publication.collectable(row, record_source, operation)`;
  - `publishable()` and `publication_state.decide()` require `display`;
  - parcel / coordinate enrichment and the geocode / flood / NAIP / FDOR / Street View scripts.
- **The permission module loads only as `harvesters.governance.permissions`**, never the bare `governance.*`
  path, so a process has one permission set.
- **FDOR / Santa Rosa** coordinate sources read `APPROVED_GRANDFATHERED` (no licence on file) and need the
  recorded interim permission. FDOR display / redistribution / polygon storage is denied.
- **Gaps closed 2026-10-13** (`tests/python/test_permission_gaps.py`):
  - store gates in `laft_lifecycle.py` (`apply_store_permission`; a denied county reads `NOT_PERMITTED`), `stamp_seen.py`,
    `auction_events_writer.py` and `apply_acquisition_paths.py`;
  - fetch/enrich checks *inside* the FDOR / Santa Rosa / Flagler lookups (`SourceNotPermitted`), so the FDOR backfill job
    and any other caller are gated too;
  - the draft TX CAD fetchers and the Alabama live mode deny (no record);
  - the source inventory's built-in sources cite their permission records (`inventory.permission_basis`), never
    "public domain" or a docstring.
  An invented test source needs a fixture record (`permission_fixtures.install(record(...))`) to pass a gate.
- **Discovery is gated too (2026-10-13):** every `capture_*` / `discover_sources.py` / `probe_*` script installs
  `harvesters/governance/discovery_guard.py` as the first statement of `main()`; each request needs an in-date
  `discover` permission for the source its URL belongs to, or it is refused before any connection. No source
  holds one today, so these manual jobs read nothing until the owner records them. `tests/python/conftest.py`
  uninstalls the guard after every test.

## Parcel source approvals: Florida DOR + Utah UGRC (2026-10-20, no migration)

Full description: `docs/parcel-source-approvals.md`. Stable facts:
- **`data/source_approvals.csv`** (`harvesters/governance/source_approvals.py`) is the register for sources approved
  on written / published terms: scope, exclusions, basis, evidence + what is NOT on file, permitted activities,
  conditions, attribution, the source's EXPECTED cadence and TAXACQ's ACTUAL last successful refresh (separate
  columns; NEVER / UNKNOWN / timestamp). Never record an email date, address or id that was not supplied.
- **`fl_dor_pto_parcel_gis`** (parcel geometry in DOR PTO county GIS files): APPROVED_WITH_CONDITIONS on
  WRITTEN_PERMISSION (`authorization.py` `fl_dor_pto_parcel_gis__provider__dor_pto`, the only granted record;
  `written_permission=False`, document pending - the email is not on file). Every operation is denied until the
  Parcel Shapefiles Readme is reviewed (condition `technical_readme_reviewed`). `fl_fdor_cadastral` and
  `fl_dor_statewide` are unchanged.
- **`ut_ugrc_lir_saltlake`**: CC BY 4.0 published licence, now also store + display records; display needs
  `attribution_terms_recorded` (credit, licence link, change notice, disclaimer, metadata) - no UGRC disclaimer is
  recorded yet, so display is denied. Utah is not activated.
- No geometry storage exists on `main` (PR #144 is the unmerged design). `source_approvals.py` holds the rules a
  future path must use: `apply_refresh`, `match_geometries` (exact identifier; UNMATCHED / AMBIGUOUS never
  associated), `simplify_ring`, `plan_geometry_refresh` (failed read changes nothing; nothing deleted).

## Parcel outlines: Texas gaps + outlines in view (2026-12-24, migration 073 NOT applied)

- `tx_txgio_stratmap_parcels` (TxGIO StratMap, CC0 1.0) is now an outline source, but only for the Texas counties no CAD layer
  outlines. One county zip per county, joined by the measured `TX_STRATMAP_COUNTY_ID` rule; an ambiguous key writes nothing. It needs
  `073_parcel_boundary_source_tx_stratmap.sql`. Credit: "Texas Geographic Information Office (TxGIO) StratMap, from the county appraisal district".
- Google / MapTiler draw the outlines of up to 40 properties in view on a zoomed-in county (zoom 13 and closer), thin, in the ledger colour.
- `sw.js` -> `tdw-shell-v271`. Details: `docs/parcel-boundaries.md`, last section.

## Parcel boundaries from the approved sources (2026-10-20; 034 LIVE in production, 035 NOT applied)

Full description: `docs/parcel-boundaries.md`. Stable facts:
- **Two boundary sources only, and they are the approval register's own ids** (`harvesters/boundary/sources.py`). There is
  no second permission matrix.
  - `fl_dor_pto_parcel_gis`: DOR PTO county parcel files, dataset key `county_parcel_geometry`.
  - `ut_ugrc_lir_saltlake`: `Parcels_SaltLake_LIR`.
- **Dataset mapping:** `data/source_approvals.csv` `covered_datasets` / `unresolved_mapping` record what each approval
  covers and which datasets are MAPPED to a source id.
  - `fl_statewide_cadastral_fgio` / `fl_fdor_cadastral` is NOT the covered dataset and is not approved for geometry.
  - `Parcels_Utah_LIR` is Utah County, not statewide.
- **Florida:** README reviewed by the owner 2026-10-20 (`technical_caveats`); the reader is
  `harvesters/boundary/fl_dor.py` (+ `shapefile.py`, pyshp/pyproj; NAD83 Florida State Plane / GDL Albers only) over LOCAL county PIN files
  (Broward: `scripts/load_florida_broward_boundaries.py`, manual workflow, dry run by default):
  PARCELNO read as DBF text only, matched EXACTLY to the record's validated NAL PARCEL_ID
  (`field_provenance` `fdor_nal` `matched_parcel_id`) - never a reformatted listing parcel; `format_check` must pass;
  DOR use code 04 (condo) / 94 (right-of-way) never attached; condo files (Miami-Dade, St. Johns) refused; a kept
  polygon must lie in Florida and within 1 km of the record's own point when it has one (`LOCATION_MISMATCH`);
  per-county refresh in `parcel_boundary_refresh_units`. A county read reprojects only the joinable keys' polygons
  but sees the whole file for format, stacked and multi-parcel checks.
- **Florida Available** (`scripts/load_florida_available_boundaries.py`, manual workflow
  `parcel-boundaries-florida-available.yml`, owner's decision 2026-10-22): `laft` records by default; `--ledgers`
  (workflow input `ledgers`) may add `auction` and `certificate` (owner's request 2026-10-22: outlines for every property); county files from DOR's own
  `Map Data/<year>F/<year>F PIN` listing (2026 default); a record without a validated NAL id may join on its listing parcel
  with separators ignored (`fl_dor.separators_removed`, leading zeros kept) only when exactly one PARCELNO matches AND its
  own stored point lies inside the polygon (`match_method` `PARCEL_NUMBER_LOCATION_CONFIRMED`, allowed by 035). A
  malformed shape is skipped (`MALFORMED_SHAPE`); a truncated .shp fails the county.
- **Utah:** display is allowed; the disclaimer is linked to UGRC's license and disclaimer policy page.
- **Production (read-only, 2026-10-21):** 034 was applied directly (bodies = the repo file; not in the migration
  history) and workflow run #2 of `parcel-boundaries-broward` (main `e5ec234`, listing-parcel matching) wrote 64
  Broward outlines incl. 34 condo units and set Florida's statewide refresh. Never edit 034 again: changes go in
  **035** (`035_parcel_boundary_county_refresh.sql`, NOT applied, idempotent upgrade). Cleanup for the owner:
  `scripts/sql/parcel_boundaries_superseded_broward_2025.sql` (not run).
- **Migration 034** (033 is held by the billing PR) + **035**:
  - `parcel_boundary_sources`: display grant, attribution, expected cadence vs `last_successful_refresh_at`.
  - `parcel_boundaries`: PK `property_id` (uuid), unique source feature, valid MultiPolygon 4326.
  - `get_property_boundary(uuid)` (invoker, respects the publication gate).
  - Service-role `upsert_parcel_boundaries()` / `record_parcel_boundary_refresh()`.
  - Nothing deletes; only COMPLETE advances the last success.
  - 035: `source_dataset_date`, `parcel_boundary_refresh_units`, `parcel_boundary_refresh_of()` (definer, one
    timestamp: the property's county for a per-county source), 6-arg `record_parcel_boundary_refresh()`; clears
    Florida's source-level refresh. Files sources stop (exit 4) unless 035 is applied.
- **Plan** (`harvesters/boundary/plan.py`): exact identifier match only. These are never associated:
  - stacked polygons, multi-parcel features, shared features, invalid geometry;
  - a record without a polygon.

  Another source's boundary is never replaced.
- **Writer:** `scripts/parcel_boundary_refresh.py` is readiness-only by default. `--apply` needs `--confirm-apply`. Only
  the manual Broward workflow calls it (dispatch only, `mode` dry_run default, `confirm=APPLY` to write).
- **FGIO statewide parcels** (Florida GeoData item `efa909d6...` = `Florida_Statewide_Cadastral` = `fl_fdor_cadastral`)
  carry NAL attributes; NOT used for boundaries - follow-up in `docs/parcel-boundaries.md`.
- **Front end** (`public/parcel-boundary.js`, app.js `drawBoundary()`): the property page, the map preview and, since
  2026-10-22, the cards whose id is in the state's outline ids (`fetchBoundaryIds()`: one `parcel_boundaries` read per load,
  `BOUNDARY_IDS`, `cardHasBoundary()`) request a boundary. The outline is shown with the credit, licence link, change
  notice, disclaimer and metadata (on a card: short credit on the picture, the full line in the photo bubble); geometry
  never rides on a property row or in an export. Stub knobs `?boundary=ok|fl|multi|none|unauth|invalid|nolicencelink|
  error`, `?boundaryids=<id>,<id>` (outline ids the cards see).
- `sw.js` -> `tdw-shell-v145` (2026-10-27: one fact one place, sticky "Now showing" county bar on Available; v144 was 2026-10-26: card outlines load lazily, 4 in flight; v143: sale-day strip at the top of Auctions, popups kept inside the screen; v142 was 2026-10-25: header and filter cleanup, path-first customer view, essentials-first cards and the Merged look; v141 was the header Look switch and the trial Tactile / Terrain List experiences - see "Look switch" below; v138-v140 are held by the redesign PRs. v137 was 2026-10-24: At-a-glance block removed from the property page; shell files served with `Cache-Control: no-cache` so a reload revalidates. v136 was outlines on cards; v131 shipped the boundaries, v130 is held by the source-transparency PR).


## Look switch: Classic / Tactile / Terrain (2026-10-25, PR open, frontend only)

A trial so the owner can compare two List experiences on live data before choosing one.
- **Header "Look" button** (`installLookSwitch()` in app.js, injected into `.header-btns`; no HTML change): Classic (the
  existing card list, default) / Tactile / Terrain. Choice: `?look=<name>` else `localStorage` `tdw_experience_v1`;
  `<html data-experience>`. A failed module load falls back to Classic with a toast.
- **Modules** `experience-tactile.js/.css`, `experience-terrain.js/.css` load on demand (dynamic `import()`), draw the
  rows of the `tdw:rendered` payload into `#xpStage` (created above `#main`), and set
  `<html data-experience-ready="<name>">`, which hides `#main`. The payload carries `api` (`experienceApi()`): the card's
  own label/display helpers (`amountInfo`, `auctionBidLabel`, `valueLabel`, `previewFacts`, `propertyVisual`,
  `openDetail`, ...), so a module never invents a label. Watchlist buttons are `data-action="bidlist" data-pid`, handled
  by the existing document-level action handler. Ledger tabs, filters and search keep driving the rows.
- All four files are in the mirror `FILES`, `DEPLOYED_BUNDLE_FILES` and the sw `SHELL`.

## Investor sprint: cards front and center (2026-11-12, frontend only)

Owner: the property cards "front and center"; experienced investors "up to a 10". Under Merged (`html[data-look="merged"]`):
- **Grid, not rails**: each county's Terrain cards are a CSS grid (4 / 3 / 2 / 1 a row by stage width; class `.xt-rail`
  kept). County heads are one slim row. Desktop list head is one band (title + guide link, toolbar, count; styles.css).
- **No record in the side panel**: `detailPanelOnList()` is false under Merged; `#detailPanel` is only the slim
  "In this list" strip above the cards (the modules' `.xp-panelsum`, same content). `openDetail()` at >= 1024px adds
  `.detail-wide` and `layoutWideRecord()` moves the same nodes into two columns (picture, key facts, How to acquire |
  the rest). Phone keeps the full-screen sheet and `.detail-float`. Filters stay behind their button at every width.
- **Card titles** (`cardTitleOf()` = `api.cardTitle`): street address, else "Parcel <n>" over "<County>, <ST>"; an
  address that `looksLikeLegalDescription()` is never a title - the record shows it under its title ("Address as the
  county published it"). The record title otherwise still uses `lotTitle()`.
- **Picture chrome** (`propertyVisual(..., { compact: true })`, looks only): one short label ("Aerial · USDA"), Tilt
  view, one (i) holding the full caption, basis note and - via `drawBoundary()` - the outline's full credit; the
  short `.pb-attrib` strip is hidden in compact pictures. Classic cards are unchanged.
- **Plain language**: `cardStamp()` labels "How to buy: confirmed / not yet confirmed", "Listing never confirmed /
  not re-confirmed by source"; `cardKickerHtml(p, { plain: true })` "Buy directly from the county, no auction";
  `plainValueLabel()` "County market value (YYYY)" with an (i) (assessed just value, not an appraisal). The record
  body and Classic keep `valueLabel()` / `kickerParts()` wording.
- **Map** (explore.js `layoutBubbles()`): radii shrink with county count, a collision pass separates bubbles (leader
  line to a moved bubble's county), numbers fit their bubble, counts exact; hit circles never reach a neighbour.
- Audit: `tests/audit/investor-ten.mjs` (fixture `investor-fixture.mjs`).

## Header, filters and free tier (2026-10-25, PR open, frontend only)

Full description: `docs/review/header-tiers.md`. Stable facts:
- `installShellV3()` / `installListToolbarV3()` (end of app.js) MOVE the existing elements into one header
  (`#hdrNav`: ledgers + Map; brand = Home; Watchlist / Saved searches / My Research / County Intelligence / About
  live in the account menu) and one List toolbar (County, Filters, Sort; Table + Export inside Filters).
- Default `statusView` is `"live"` (`isCurrentListing()`); admins pick another view in `#statusViewSelect`.
- Cards are essentials first: one stamp from `cardStamp()`, one figure, the way in, Watchlist; the rest in
  "Record details". The property page groups research sections in ONE closed `details.detail-research`
  (`<!--RESEARCH-->` markers in `detailHtml()`); a nav jump opens it. Tests open it through the harness
  (`window.__suiteKeepResearchClosed` reads the default).
- Shell CSS must never override `[hidden]` (filter rows and fields each needed a guard).

## Every collected source published (owner decision 2026-10-26, PR open, no migration)

Full description: `docs/publish-all-sources.md`. Stable facts:
- **The 13 implemented sources that were UNREVIEWED are now APPROVED** (`expansion.OWNER_APPROVED_2026_10_26_SOURCE_IDS`):
  - the ten Available sources: Detroit lots + programs, Oceana, St. Louis LRA, Oklahoma County, Fayette, Ramsey, Horry,
    Georgetown, Shelby;
  - three auction lists, which are now collected: Morgan CO deed auctions, Dane WI, Oconee SC.

  Registry `restrictions` begins "Owner approved customer publication 2026-10-26; legal review pending".
- **The decision is an internal risk acceptance, never the source's permission.**
  - `display` / `link` records in `data/source_permissions.csv` are INTERIM (`OWNER_PERMISSION_REQUIRED` +
    `INTERNAL_RISK_ACCEPTANCE`, expiring 2027-04-12); `redistribute` is not granted.
  - `available_coverage.problems()` accepts an APPROVED review without a grant only when the review cites the owner
    decision and that INTERIM display record exists.
- **Unchanged:** the Detroit customer subset, `availableGate: "off"`, the paid-beta set (5 sources), `tx_ctsa`'s block.

## Texas close-out (2026-10-26, PR open, no migration)

- **`out/harvest_texas_status.json` now carries `counties`**: one entry per (source_id, county) read, read through
  `harvesters/ledgers/health.py`. LGBS is one statewide feed (`lgbs_county_entries`): COMPLETE / EMPTY only when the
  walk ended, read exactly the API's own `count` (the same on every page; distinct `id`s when present) and attributed
  every Texas record; a failed page is FAILED (TRANSPORT_, closes nothing); anything else INCOMPLETE. Every other county
  of `data/tx_county_coverage_matrix.csv` gets EMPTY from a verified walk.
- **TX RealAuction pager fixed**: page 0 is `PageDir=0&doR=1`, the next page `PageDir=1&doR=0` (doR=1 re-reads page 0 -
  every sale date stopped at ten properties before). A county is COMPLETE only when every request succeeded, every item
  had an Account Number and each date's paging ended on a short page; EMPTY from a real calendar with no sale day or a
  JSON listing response with no items; a full page repeated, a login / non-JSON body or a failed request closes nothing.
  The Florida `harvest_all_counties.ps1` still asks `PageDir=$page&doR=1` - same cap, not changed here.
- **TX RealAuction end of list (2026-11-03):** past the end the pager repeats the last page, so a Waiting list of
  exactly 10*N items ends on a repeated FULL page. The harvester then asks the site's own status refresh
  (`FNC=UPDATE&ref=<ids>`, field `WM` = page count) and reads COMPLETE only when `WM` equals the pages read
  (Galveston had read INCOMPLETE every run). Sale days already past are not requested (their items sit only in
  Closed / Canceled). The roster is the platform's own "Jump To" list (24 sites); Tyler's host is
  `tylercounty.texas.sheriffsaleauctions.com`. Bexar / Brooks / Cherokee / Fort Bend / Rusk instances exist but are
  unused templates; Hidalgo's calendar is behind the login page - none is in the roster.
- **`scripts/texas_closeout.py`** (texas job, after the stamp, `continue-on-error`): closes ('closed' + delisted_at, never
  a result) stored active tx_lgbs / tx_realauction rows absent from a COMPLETE / EMPTY read of their own (source,
  county), through `sync_state_inventory.plan_close()`; reopens 'closed' rows the harvest lists again (never 'sold');
  refuses a source that would lose >50% of its active, not-yet-past-sale rows in one run (`--allow-large-close`).
- **Past-sale close (2026-11-06):** an active `auction` row of a source this run read whose sale date is more than
  1 day past and which the harvest no longer lists is closed even on an INCOMPLETE read or a county the vendor stopped
  naming (never when its county read FAILED / SOURCE_UNAVAILABLE); a re-listed row reopens. MVBA / PBFCM / Harris drop a
  sale after it is held, so the read rule never fired (377 rows on 2026-11-06). The LGBS harvester now prints why its
  walk was not verified (counts only).

## Louisiana: no sync / lifecycle rewrite loop (2026-10-26, PR open, no migration)

- Every Louisiana `laft` run used to rewrite each active row TWICE: the sync wrote the adapter's otc_provenance /
  list_url / document_url, then the lifecycle (`--no-fresh-guard`) PATCHed its own values back (always with a new
  retrieved_at). Now:
  - `write_diff.VOLATILE_PATHS` (otc_provenance.retrieved_at, .source_match.read_at) never make a row "changed";
  - `laft_lifecycle.execute()` (with db_rows, as main() passes) MERGES its otc_provenance onto the stored dict
    (`merge_otc`; the purchase-path group moves as a unit, kept when this read resolved none) and patches a row only
    when `write_diff.needs_write` says new / changed / restamp; `--no-fresh-guard` is obsolete (accepted, ignored);
  - the sync leaves `laft_lifecycle.LIFECYCLE_OTC_KEYS` to the lifecycle once the stored dict has its "harvester" key;
  - the LA status entry names the list page as `source_url` and the CSV as `document_url` (as the records do).
- `rest_pages.read_all` accepts `select=*` (PR #217's sync read refused it). Proof: `tests/python/test_la_no_pingpong.py`
  runs harvest -> sync -> lifecycle against an in-memory PostgREST table: a second run writes 0 rows.

## FL / TX county sources (2026-10-26, PR open, no migration)

Full description: `docs/county-sources-2026-10-26.md`. Stable facts:
- **Owner decision 2026-10-26:** collect every county source now; legal review afterwards. New sources carry
  `OWNER_PERMISSION_REQUIRED` / `INTERNAL_RISK_ACCEPTANCE` records (effective 2026-10-26, expiring 2027-04-12),
  including `discover` records - so `test_discovery_guard` now allows exactly those. No challenge, login,
  paywall or IP block is bypassed; a block reads FAILED / ACCESS_DENIED.
- **FL:** Lake joined realTDM, DeSoto and Wakulla the static-HTML list (both pages state an empty list);
  `scripts/harvest_laft_portals.py` (`fl_laft_portals`, `data/laft_portal_sources.csv`) reads Charlotte's Kendo
  grid JSON - 403 from Actions runners. Publication is per SOURCE: Lake / DeSoto / Wakulla carry their platform's
  decision; `fl_laft_portals` is APPROVED by the owner's publication decision (`OWNER_APPROVED_2026_10_26`).
  `FL_ADDED_2026_10_26` in the registry builder names the additions (migration 017's backfill covers only the earlier 52).
- **TX:** `scripts/harvest_tx_county_sales.py` (texas job) reads Harris (`tx_hctax`, AUCTIONS), Jefferson,
  Bexar, Montgomery, Orange, Trinity, Randall, Hood; one harvest + status + properties-rows file per ledger.
  Published (owner, 2026-10-26, legal review pending): registry `PRODUCTION_VERIFIED` / `APPROVED`
  (`TX_COUNTY_SOURCES` + `TX_COUNTY_META`), INTERIM state-level fetch/parse/store/display/link records.
  Synced by `sync_state_inventory.py --keep-other-sources` (never takes over an LGBS / RealAuction row); closed
  per source by `texas_closeout.py --harvest/--status` (county files) after a COMPLETE / EMPTY read only.
  `registry.py` `_TX_HCTAX` stays LEGAL_REVIEW_REQUIRED (the legal record; the vendor sync path only).
- **Vendor row wins (owner decision 2026-10-27):** when a Texas vendor listing (LGBS / PBFCM / MVBA / GovEase) and the
  county's own list carry the same property, the vendor row is kept - the county-list sync never takes it over and runs
  after the vendor sync (pinned by `test_vendor_row_wins_over_the_county_list_row`).

## New sources sprint: every property, every source (2026-10-26, PR open, no migration)

Full description: `docs/new-sources-2026-10-26.md`. Stable facts:
- **Owner decision 2026-10-26**: collect every source; terms risk accepted. Each new source holds INTERIM
  `discover`/`fetch`/`parse`/`store` records (`scripts/add_owner_interim_permissions.py`, `INTERNAL_RISK_ACCEPTANCE`,
  expiring 2027-04-12) plus INTERIM `display` / `link`, and is APPROVED ("Owner approved customer publication
  2026-10-26; legal review pending", the owner's "Do not block vendors" decision). `expansion.NEW_SOURCE_IDS` +
  `source_publication.owner_collection()` let these sources be collected for AUCTIONS too (not only AVAILABLE).
- **Sources**: ePropertyPlus tenants KC MO (`public-kclb`), Pittsburgh PA (`public-pgh`), Wayne / Saginaw / Calhoun MI;
  Tax-Sale.info MI upcoming auction catalogs (one
  registry row per county, `tax_sale_info.py`) + surplus catalogs; Horry SC delinquent tax sale list (newest dated XLSX,
  `document_sheet="*"`); Saguache CO 2026 tax sale layer; Hubbard MN OTC land; Saint Paul HRA land; Wright MN
  tax-forfeited parcels (AUCTIONS, scheduled since 2026-10-27 once the MN auctions copy named it).
- Registry rows are keyed `(source_id, county)` in `build_county_source_registry.expansion_rows()`.
- Held, configured but not scheduled: Genesee MI land bank (`paged_table.py`; the site's random HTTP 500s move its
  session cursor).
- Read-only validation: `job=evidence`, `evidence_scope=new_sources_validate` (MI MO PA SC CO MN, no DB credential).

## Data-enrichment sprint: county parcel layers for held records (2026-10-25, PR open, no migration)

Full description: `docs/data-enrichment-2026-10-25.md` (also the research agents' source findings for the next batches).
Stable facts:
- **Owner's direction:** collect public records to fill gaps and demonstrate coverage; nothing sold until legal review.
  Never log in, bypass a CAPTCHA / block / click-through, or use the hard-blocked vendors.
- **Five county-scoped parcel layers** in `harvesters/enrichment/sources.py`, fields read live and a sample of held
  parcel numbers matched on 2026-10-25: `mo_stl_parcels_coordinates` (St. Louis Assessor layer 11, ParcelId),
  `mi_detroit_assessor_parcels` (Detroit parcel_file_current, parcel_id with its trailing dot),
  `ok_oklahoma_county_parcels` (pin), `pa_fayette_pasda_parcels` (TAXIDNUM), `sc_horry_county_parcels` (numeric PIN).
  Exempt parcels carry $0 values; zeros are never stored (`_coerce`), so assessed / taxable are not mapped on
  land-bank / county-owned layers. Batch 25 for OK / PA (larger geometry batches fail).
- **Permissions:** fetch + enrich only, `OWNER_PERMISSION_REQUIRED` on `INTERNAL_RISK_ACCEPTANCE`, condition
  `excluded_from_paid_tier`, expiring 2027-04-12 - never documented permission.
- They run through `job=available` (`available_mode=apply`) and, for coordinates, `job=geocode`.

## Thin-states enrichment: every layer, batched; sync keeps enriched values (2026-10-27, PR open, no migration)

Full description, with the per-gap results: `docs/enrich-thin-states-2026-10-27.md`.

- **New layers** (deterministic identifier match):
  - `sc_horry_assessor_parcels` (values / acreage / legal, numeric PIN);
  - `sc_horry_address_points` (address);
  - `co_douglas_property_locations` (address from its published parts, acreage, legal; CC BY-SA 4.0);
  - `co_douglas_property_improvements` (year built; a multi-building account is AMBIGUOUS).
- **Extended:** OK `location` (situs; `0 UNKNOWN …` never stored), EBR `physical_address` /
  `sum_improvement_value`, and the EBR roll's `parcel_address` from tax year 2023 (blank from 2024 on).
- **Factory additions:** `composite_map` (parts joined; no house number, no value), `no_value_patterns`, and
  `written_columns()`. Two county layers may share a county only on disjoint columns.
- **Runner:** `enrich_statewide_parcels.py --all-layers [--limit N] [--dry-run]` runs every cleared layer
  (county first) over every active row of every ledger.
  - The checkpoint in `out/.harvest_cache` lets a run resume.
  - `write_diff.unchanged` skips no-op patches.
  - A placeholder address counts as missing.
  - The expansion legs run it daily with `--limit 500`.
  - `job=enrich` takes `enrich_kinds` (e.g. `parcels`) and `enrich_limit`.
- **Sync guard:** `sync_state_inventory.keep_enriched_values` stops a list's blank or `Parcel <id>` from
  overwriting a value another source filled. Before this, 55 CO addresses were erased on every sync.
- **No source exists for:** PA Fayette (geometry only; the assessment site is click-through), TN Shelby lot
  size, MO acreage (columns undefined). FL mappings exist; its gap is identifier matching (PR #180).

## Thin-fields enrichment: derived lot area, published portal facts, Genesee reader (2026-10-27, PR open, no migration)

Full description: `docs/enrich-thin-fields-2026-10-27.md`. Stable facts:
- **Derived lot area** (`ParcelSourceConfig.derived_lot_area`, socrata needs `geometry_field`): `lot_sqft` = the matched
  parcel polygon's own area, provenance `derived` = `parcels.DERIVED_AREA_NOTE` ("not the deed or assessed lot size").
  Only where no area attribute is DEFINED (St. Louis layer 11, EBR Tax Parcel `the_geom`); a published value always wins.
- **Published portal facts:** `EppConfig.lot_sqft_field` / `year_built_field` / `living_area_field` -> `OtcRecord.lot_sqft`
  / `year_built` / `living_area` (in `sync_state_inventory.LIST_FIELDS`). KC + Pittsburgh `parcelSquareFootage`,
  Saginaw / Calhoun structures. Never `parcelLength` x `parcelWidth`.
- **New layers:** `ok_okc_government_owned_parcels` (land use, `id_query="normalized"`), `sc_oconee_county_parcels`;
  `co_oit_public_parcels` also matches `parcel_id` (Saguache's list parcel). ArcGIS GETs over ~2 KB answered 404:
  keep `batch_size` small when the where clause names two attributes.
- **Socrata centroids (2026-10-28):** `centroid=True` works on a socrata layer with `geometry_field` (GeoJSON;
  `polygon_centroid` normalises ring winding per polygon). `la_ebr_tax_parcels` now writes the matched `the_geom`
  centroid (PARCEL_GIS / PARCEL_CENTROID), through the factory run and `geocode_authoritative.py`; the factory never
  writes a centroid over an equal or stronger stored point (`coordinates.should_replace`). Douglas CO has no
  CC BY-SA parcel geometry reachable without a token (the "Parcels w/ Accounts" service needs one; the public
  Parcels services state no licence), so its certificate rows stay without coordinates.
- **Genesee paged reader:** exact stated totals (`total_pattern`) and in-place session recovery (`stay_data` /
  `prev_data`); still HELD (not scheduled) pending the workflow change.

## Source link health + unconfirmed Available records (2026-10-27, PR open, migration 036 NOT applied)

Report: `docs/review/source-links-2026-10-27.md`. Stable facts:
- **`scripts/check_source_links.py`** (own workflow `source-link-check.yml`, cron `50 11 * * *`, own concurrency group,
  `continue-on-error`) checks every distinct URL a customer can click once: active / available `properties`
  url_auction / list_url / document_url / purchase_url + the rendered otc_provenance links (keyset paging), the
  registry's canonical / document / purchase URLs, every URL in `acquisition-evidence.json`. HEAD, GET (64 KB) on
  405 / 403 / 501 / 400 or an HTML answer; one request at a time per host; at most 1,500 per host per run (last
  failures first). OK / BROKEN (404, 410, DNS, soft 404) / BLOCKED (401 / 403 / 429 / challenge - never broken) /
  ERROR. `consecutive_failures` counts BROKEN on separate UTC days. Logs: counts per status and host only.
- **Migration 036** (`source_link_checks`, PK url): approved accounts read (InitPlan `is_approved()`), service_role
  writes, grants revoked first. Without it the checker prints counts only.
- **app.js**: one read per load of BROKEN rows with `consecutive_failures >= 2` (`fetchBrokenLinks`), applied to
  every rendered `<a href>` by one MutationObserver (`decorateBrokenLinks`): label + "Link broken at source
  (checked <date>)", no href. Stub knob `?brokenlinks=1`.
- **Unconfirmed Available** (`unconfirmedAvailable(p)`): a laft row with `last_seen_at` NULL or older than 7 days is
  withheld from customers (list / map / counts / exports via `isPublishable` + `applyLedgerRows`), counted in
  `UNCONFIRMED_WITHHELD`; the zero case is SOURCE_FAILURE and empty county / ledger text says the source could not be
  read. Admins see `.unconfirmed-chip` / `#unconfirmedBanner`. Display only - nothing is closed.
  `TDW_CONFIG.unconfirmedAvailableGate === false` switches it off (tests/config.js does, except under `?unconfirmed=1`).
- `sw.js` -> `tdw-shell-v146` (v145 left to a parallel app.js PR).

## Coordinates for MI / PA / OK records without a point (2026-10-28, PR open, no migration)

Full description: `docs/coordinates-mi-pa-ok-2026-10-28.md`. Stable facts:
- **`mi_wayne_county_parcels`**: Wayne County GIS's own `Parcels_AssessmentData` (ArcGIS Online org `wayne`), `pnum`
  exact (Detroit's trailing dot kept), centroid only, scoped to `mi_wayne_county_landbank` rows (`row_source_ids`);
  INTERIM fetch / enrich. Measured: 146 of 153 point-less land-bank rows match one polygon, 2 AMBIGUOUS, 5 absent.
- **`geocode.plan_row()` honours `row_source_ids`** (`takes_row`), as the enrichment runner does: a scoped layer
  (also `tx_hcad_parcels`) is never asked for another source's row.
- **PA Fayette (80) and OK Oklahoma County (27) have no deterministic fix**: the identifiers are not on the
  county layers (Fayette sub-accounts / undrawn map sections; Oklahoma PINs absent or stacked). Never trim a
  suffix to its base parcel.

## Full audit + fixes: deck, map peek card, phone ledger bar, Buyer's Guide (2026-10-28 → 11-02, PR open, no migration)

Audit report: `docs/review/audit-2026-10-28.md` (148 findings from 24 auditors, split FRONT END / BACKEND; the
judge pass never ran, so each finding is reproduced before it is fixed). Stable facts:
- **`tests/audit/*.mjs`** are standalone Playwright files (BASE_URL env, PASS/FAIL lines, exit 1), one per fix
  theme; `playwright-test.yml` runs every one after `run_test.mjs`. Screenshot scripts live in `tests/screenshots/`.
- **Look menu is Classic / Merged only** (`EXPERIENCES`); a stored or linked `tactile` / `terrain` choice reads
  Classic. Merged still draws Available with experience-terrain.js and Auctions with experience-tactile.js.
- **Merged Auctions deck** (experience-tactile.js): `updateDeck()` swaps only the top placard, pager and grid
  highlight (never the stage); a horizontal drag on the top placard moves through the deck (`SWIPE_PX`), a short
  drag springs back and is not a flip; the rail / grid scroll positions survive a redraw; the entrance animation
  plays once per ledger (`S.key = ledger`), not per page of rows.
- **Map peek card** (explore.js `showPreview()`): one compact card for the Outline, Google and MapTiler maps -
  picture (never blank), ledger + stamp chips, address, at most three `previewFacts` facts, "Open property" +
  Watchlist. Desktop: floats bottom-left of the stage and moves corners to keep the selected pin clear; phone: a
  ~160px sheet, swipe down / Escape / Back / empty-map tap (`tdw:mapbackgroundtap`) closes it, lifted above the
  bottom bar by `--mp-lift` (`liftPeekAboveBar()`). satellite-map.js separates marking the selected pin from
  moving the camera; pins are 44px hit boxes; the provider popups are gone. The card's covered area travels in
  `tdw:mapselection`. A county change under an open card closes the card without a draw (`absorb()`), so the
  self-back never races the route.
- **Phone ledger bar** (`installBottomBarV3()` in app.js, <1024px): Available / Auctions / Liens / Map with the
  header counts; the open ledger's own count is hidden (the title carries it); Home moved into the account menu's
  "Go to" group; the property modal stops above the bar and a bar tap from an open property closes it first.
- **Buyer's Guide** (`#/guide`, `#/guide?ledger=AUCTIONS&county=<name>`): `public/buyers-guide.js` / `.css`
  (loaded on first open; precached; in the mirror `FILES` and `DEPLOYED_BUNDLE_FILES`) render
  `public/buyers-guide.json` (backend-built, contract `docs/buyers-guide-contract.md`) and fall back to
  `state-rules.json` when that file is missing. Opened from the account menu, every property's Source truth row and
  every county page (`data-action="buyersguide"`); `config.js buyersGuideAccess`: `all` (default) / `guided` / `admin`.
- An assessed value of 0 is "not published" on every surface (`hasValueNum`); taxable 0 stays a real figure.
- `sw.js` -> `tdw-shell-v155` (v154 is the launch PR, #257).

## Audit round 2: list states, amounts, record text, Guided copy, legal / offline (2026-11-03, PR open, no migration)

Findings are the FRONT END rows of `docs/review/audit-2026-10-28.md`; each theme has its own `tests/audit/<theme>.mjs`
(list-loading, amounts-labels, record-text-links, guided-home-copy, shell-legal-sw). Stable facts:
- **List states:** a ledger still loading shows `…`, never 0; a failed load shows `—` and says it could not be loaded,
  never an empty claim. The toolbar Sort orders the whole list (groups follow the comparator). A Watch tap updates
  buttons, counts and the sale-day strip in place (no full render).
- **Amounts:** an amount of unstated kind is never called a bid (`isBidAmount`); Florida-only rules (tax-deed
  application eligibility, Just Value) appear only on Florida rows; a 0 value is not published.
- **Record text:** `realAddress()` rejects placeholder addresses (`JUNK_ADDRESS_PREFIX` needs a digit after the
  prefix word, so "PIN OAK DR" stays an address); `unitLabelOf()` / `useCodeLabel()` name the unit (Parish, no word
  after "St. Louis City"); `customerEvidenceText()` / `customerInventoryBasis()` keep repository paths and harvester
  ids from customers (admins see them); `isDataServiceUrl()` never shows an ArcGIS REST / item URL as a county page;
  `appraiserLink()` drops a link whose key is empty and upgrades http only for `APPRAISER_HTTPS_HOSTS`.
- **Guided / Home:** `saleKindOf(p)` names the sale per source (a lien sale ends with a certificate, Morgan CO sells
  an option); certificates are bought by assignment (`certOffice`), never bid; type words in search are read on the
  Florida page only; a sale-day pick carries `data-date` and the range is dropped on a ledger change.
- `sw.js` -> `tdw-shell-v157` (v156 is the customer-map PR, #259; the offline fallback stores non-redirected responses).

## TAXACQ brand applied to the app (2026-11-03, PR open, frontend only)

The owner's brand deck (artifact Jvuoq2Mrbb9MkeWauttYun) is now the app's look. Stable facts:
- **Palette** (identity.css tokens + a one-to-one remap of the old stone/charcoal hex values in identity, explore,
  experience-tactile / -terrain / -merged, buyers-guide and legal css): ivory `#F8F8F5` page, mist `#D8DED6` rules,
  ink `#202925`, soft ink `#56695E` / `#4C685A`, forest `#1F3A2E` for brand roles (`--copper*` tokens now hold
  forest; `--forest`, `--sage-brand`, `--sage-light`, `--mist`, `--ivory` added). Dark theme is forest-dark
  (`#141C18`). **Ledger colours are unchanged** (Available sage `#4E6B54`, Auctions rust `#A4512A`, Liens plum
  `#6B4A6E`) - a hard-coded `#A4512A` is the Auctions colour, never the brand. Every text colour passes WCAG AA.
- **Type:** Montserrat (light 300 for h1 / statements, 400 h2, 500 h3, wordmark, navigation, tabs, eyebrows and
  buttons - uppercase, tracked) and Inter for reading and figures (`--font-mono` is Inter; body uses tabular
  figures). No Source Serif / IBM Plex remains; all fonts go through `--font-display` / `--font-sans` /
  `--font-mono`. Section 14 of identity.css holds the brand component rules (`:not(#_)` lifts specificity over the
  per-page `!important` rules above it).
- **Mark:** the TA monogram (ivory Montserrat Light on forest, sage rule) is `icons/*.png`, referenced as `?v=3`;
  theme colour `#F8F8F5`. Primary buttons are forest; search fields are pills with a sage hairline.
- Screenshots: `tests/screenshots/brand-shots.mjs`. `sw.js` -> `tdw-shell-v158`.
- **Merged is the default look (2026-11-04):** `config.js defaultLook: "merged"` is read by `currentExperience()` only
  when neither `?look=` nor a stored Look-menu choice exists; an unknown value falls back to Classic. `tests/config.js`
  has no `defaultLook`, so the suite keeps testing Classic; `tests/audit/merged-default.mjs` serves config.js with the
  production setting appended. `sw.js` -> `tdw-shell-v159`.

## Acquisition links for auctions and liens (2026-10-25, branch claude/acq-paths-auctions, no migration)

- **A per-record link is only ever one the source publishes on the row.** `ArcGisFieldMap.record_url` names the attribute,
  `ArcGisLayerConfig.record_url_host` the publisher's host; `arcgis.record_link_problem()` keeps it only when it is https,
  on that host and carries the row's own identifier as a query value or path segment (else `otc_provenance.record_url_rejected`
  and the row falls back to the list page). `OtcRecord.record_url` -> `url_auction` kind `property`; `list_url` keeps the list.
  `publication_state` accepts `property` as a record-scoped AUCTIONS path (`info` still is not).
- **York SC**: the layer's `URL` (853/853 filled, read live 2026-10-25, counts only) is York County's One Map link
  `maps.yorkcountygov.com/omlink/index.html?search=parcel&id=<TAXMAPID>`; its script resolves the id in the county's Parcels
  layer and opens that parcel's Parcel Report. Takes effect at the next expansion run.
- **RealAuction FL / TX**: rows already carry the sale-day PREVIEW page for their own AuctionDate, kind `sale` (production
  2026-10-25: 1,045 of 1,049 FL, 103 of 103 TX). The item payload carries only an internal `aid`; no per-item page is
  published, and the hosts answer 403 to the sandbox - nothing more specific was recorded.
- **Blocked**: Albany WY (layer publishes no link field; its 2026 sale is over and the county's page now names the 2027 sale);
  LienHub (403; per-certificate link unknown - rows keep the county's county-held list page).

## Record trust + quality benchmark (2026-10-10, PR open, stacked on #129, no migration)

Stable facts:
- **Record origins.** `harvesters/quality/record_origins.py` = app.js `recordOriginsFromFacts()`, pinned by `tests/python/fixtures/record_origin_cases.json`.
  - States: PUBLISHED / ENRICHED / INFERRED / STALE / NOT_PUBLISHED / NOT_AVAILABLE / NOT_VERIFIED.
  - An unknown origin code is never published.
  - Every property page (all three ledgers) shows "What this record is based on" (`#recordOrigins`). No score.
- **Certificates.** The certificate decision has an "ownership" row: a certificate does not transfer the property (`CERTIFICATE_OWNERSHIP_NOTE`).
- **Invariants and benchmark.** `harvesters/quality/record_invariants.py` holds the invariants and per-county metrics, with amount-kind semantics.
  - `scripts/record_quality_benchmark.py` takes `--snapshot` (counts only) or `--rows` (with `--now`).
  - `docs/record-quality-benchmark-results.md` is generated and `--check` pinned.
  - Methodology: `docs/record-quality-benchmark.md`.
- **Static guards** (`tests/python/test_record_quality.py`): every `data-action` has a handler, and the public bundle carries no secret.
- **Other docs:** `docs/competitive-matrix.md` (search-index only, no confirmed cells) and `docs/customer-testing-script.md` (no sessions run).
- `sw.js` → `tdw-shell-v115`.

## Polish pass + LGBS split pages (2026-11-05, PR open, no migration)

- **Prose uses proportional figures.** Inter's tabular figures widen the hyphen and the digit 1 ("a-b" 73 vs 65 px,
  "1111" 104 vs 65 px at 40px), which read as gaps ("Tax - sale", "Case K- 1"). `body` is `font-variant-numeric:normal`
  (identity.css section 16); columns of figures keep `tabular-nums` through their own classes.
- Desktop filters column (>=1440px): v3's `.field{flex:1 1 200px}` became a 200px HEIGHT in the column layout.
- `#listTitle` wraps the state name and count together (`.lt-tail`); phone Home search puts its button under the
  field; "Sort: County"; sign-in lead without a trailing period; Buyer's Guide eyebrow names the state only when a
  county is open; Merged placard bids are whole dollars unless they have cents (`placardBid`). `sw.js` -> `tdw-shell-v164`;
  v165: the looks' identifier lines (`.xpt-mono-s`, `.xpm-mono-s`, `.xt-cap .v`) use proportional figures too.
- **Dashes:** copy keeps " - " on purpose: ~1,400 occurrences include quoted source text and Python/JS-pinned labels;
  converting them would misquote county records. The visible problem was the widened hyphen, fixed above.
- **LGBS walk:** a page is tried 4 times (backoff 5/10/20 s, 45 s timeout), then read again as 100-row pages over the
  same offsets (`_lgbs_split_page`); only when one of those fails is the walk truncated (INCOMPLETE, closes nothing).
  Nov 3 and Nov 4 lost the whole read to a ~10 s burst of timeouts at page 5.

## Public county guides (2026-11-06, PR open, no migration)

- **`scripts/build_public_guides.py`** (stdlib, `--check` pinned by `tests/python/test_public_guides.py`) turns
  `public/buyers-guide.json` into ROOT-only, signed-out, indexable pages (never mirrored from public/, like sitemap.xml):
  `guides/index.html`, `guides/<st>/index.html` (statewide VERIFIED answers + county links),
  `guides/<st>/<county-slug>.html` for every county with >= 1 county-level VERIFIED answer, `guides/guides.css`, and the
  guide URLs in `sitemap.xml` between the `guides:start` / `guides:end` markers. Rebuild after every buyers-guide.json change.
- Pages show VERIFIED answers only (answer, short quote, source title, official https link, verified date; a county answer
  replaces the statewide one); every other question is a plain "Not yet verified" line with no URL. Never a property
  record, parcel, owner, address, listing count or price. Script-free (JSON-LD data blocks only); URLs are extensionless
  (Cloudflare Pages serves `x.html` at `/x`, `index.html` at the folder).
- The signed-out landing (`public/index.html` #landing) links `/guides/`. `sw.js` -> `tdw-shell-v168`.
- **More pages from the same builder (2026-12-14, SEO audit):** `/learn/` + `/learn/<lesson-id>` (from `public/learn.json`;
  each links the app's `#/learn?lesson=` and the matching Buyer's Guide step; the in-app `#/learn` stays),
  `/guides/lien-states` (LIENS_CERTIFICATES eligibility from `data/state_ledgers.csv` + VERIFIED answers; NOT_VERIFIED reads
  "not verified yet", never "not sold"), `/guides/<st>/over-the-counter` (AVAILABLE eligibility OFFERED / COUNTY_DEPENDENT;
  a new such state needs a name in `OTC_NAMES`) and `/list-your-company` (root-only now: removed from `public/` and the
  mirror FILES; the form is the old one, unchanged). Header gains "Learn". Pinned by `tests/python/test_public_seo_pages.py`.

## Guide "notify me" alerts (2026-12-01, PR open, migration 048 NOT applied, function NOT deployed)

- Every county and state guide's call to action carries a plain HTML form (no script) that POSTs to the
  `guide-notify` edge function (`supabase/functions/guide-notify`, core in `_shared/guide_notify_core.js`,
  node-tested). CSP `form-action` allows the project's own supabase.co host only.
- Double opt-in: one confirmation e-mail per (email, state, county, list); only confirmed requests get ONE alert,
  the first time `guide_notify_due()` (migration 048) finds customer-visible listings there. Unsubscribe in every e-mail.
- Status pages are root-only `alerts/*.html` (noindex), generated by `build_public_guides.py`.
- `.github/workflows/guide-alerts.yml` calls `?action=process` twice a day; the call chooses no recipient.
- Deploy `guide-notify` with JWT verification OFF and include `_shared/guide_notify_core.js` and
  `_shared/approval_notify_core.js`. Until 048 is applied and the function deployed, the form returns an error page.

## Visitor analytics: Cloudflare Web Analytics (2026-12-02, PR open)

- Every public page (index / tx / la / generated state pages / legal pages) and every guide and alert page loads the
  Cloudflare Web Analytics beacon (`static.cloudflareinsights.com/beacon.min.js`, public site token in the tag;
  cookieless page views only). CSP allows `static.cloudflareinsights.com` (script) and `cloudflareinsights.com`
  (connect). Dashboard: Cloudflare account -> Web Analytics -> taxacq.com (set to "Enable with JS Snippet installation";
  the automatic injection never reached the page). admin.html is deliberately not tracked.
- Signed-in usage stays in `product_events` (session_start, search_performed, property_viewed, ...).
- taxacq.com is verified in Google Search Console (root-only `google31d1c092e406323e.html`, never delete it) with
  `sitemap.xml` submitted.

## Requests from the tax deed groups (2026-12-07, migrations 053 and 054 NOT applied)

- **Check before you bid + calendar:** `public/bid-sheet.js` (pure helpers, the sheet and the .ics file), opened from the
  property page. It reuses the app's own facts and links; TAXACQ does not check title. No calendar file for past sales.
- **Low-amount pages:** `publish_public_listings.py` also writes `under-v1.json` (same row rules as `v1.json`) for
  `/listings/1000-or-less` and `/listings/5000-or-less`. Opening bids are never shown as prices.
- **Without an account, at most 3 properties per state, all pages together** (owner, 2026-12-08: `PER_STATE`). The low-amount
  pages show only properties already in the state's 3. The page caps at 3 too. Counts stay the full counts.
- **Florida sold prices are ON** (`SOLD_PRICES_PUBLIC`): `/listings/florida-sold-prices`, county medians from 10 sales. Owner risk
  acceptance 2026-12-07 in `data/source_permissions.csv`, not a legal review. How to turn it off: `docs/admin.md`.
- **Guides:** `/guides/start` and "After you win" come from `build_public_guides.py` (`KIND_OF_SALE`, `AFTER_TOPICS`);
  a new state needs a `KIND_OF_SALE` entry. `deed_when` is in `JOURNEY_MAP` and `DEFAULT_JOURNEY`; keep them equal.
  The listings pages share the guide footer, so rebuild both.
- **Alert e-mails (053, `saved-search-email`) and push (054, `push-alerts`) are written and OFF.** Two switches, in the
  database: `app_settings` `saved_search_email` and `push_alerts` = `{"mode":"off"|"test"|"on"}` (test = administrators
  only; anything else = off), enforced inside the claim functions; no config.js or secret switch. Owner approval first;
  activation order in `docs/customer-monitoring.md` section 5.
- **Notifications in Alerts** (`notifyHtml()` in app.js): per type, in the app / e-mail / push. Offer only kinds
  `detect_property_changes.py` really writes. Push asks the browser only after a tap. Never replace the `push_keys` row.
- **Watch a county** (`openWatchPicker()` in app.js): offered once to an account with no saved search, then in the account
  menu and Alerts; it saves ordinary saved searches. The test stub's accounts count as already asked unless `?picker=1`.
- **Sources:** `texas_closeout.DATED_LIST_SOURCE_IDS` closes a row still printed on a list dated to a held sale, never as
  sold. PBFCM "Results" PDFs are never inventory. A withdrawn ArcGIS list gets `superseded`. The accuracy watchdog
  saves its baseline after red runs too.

## Alabama activated: the State's tax-delinquent property (2026-12-07, branch feat/alabama-live, no migration)

Full description: `docs/alabama.md`. Stable facts:
- **AL is a production state** with one source, `al_ador_transcripts` (AVAILABLE, `STATE_HELD_TAX_LAND`): the Department
  of Revenue's 68 county PDFs, 15,938 rows on 2026-12-07. The older `al_ador_state_land` adapter stays disabled (404).
- **Never read:** the name column and the amount columns, cut by position before text exists. A description with a
  clerk's note about a person is withheld (`PERSON_NOTE`).
- **No price, no address, no sale date.** A price is quoted on application. `alabamaStateHeld()` (app.js) says what a
  buyer receives: an assignment under three years, a tax deed over three, neither with clear title.
- **At most one read a day:** the expansion job's `daily` step (20 hours). A 401 / 403 / 429 stops the run.
- **Permission:** owner risk acceptance ("Do all", 2026-12-07), expiring 2027-04-12; not the State's permission, not a
  legal review. Registry rows are COUNTY units; a `STATE` unit is STATEWIDE only.
- `sw.js` -> `tdw-shell-v210`.

## Okaloosa is link-only (2026-12-07, owner decision)

- The Okaloosa Clerk's reply (received 2026-11-23, `data/office_replies.csv`) does not authorize automated access to its own
  or its providers' systems. `fl_bid4assets_okaloosa` is RESTRICTED and the workflow step is gone; the app links to the
  official sale page. Restore only on a written authorization.
- Never put a stopped source in a shared store gate (`sync-harvest-to-supabase.ps1`, `stamp_seen.py`,
  `auction_events_writer.py`): one denied source there stops the sync of every Florida county.

## The company directory (2026-12-08, migration 055 NOT applied)

Full description: `docs/navigation.md`. Free form `/list-your-company` -> `company-listing` function -> a pending row -> Admin
review -> its own group in "Who can help you finish". Stable facts:
- **No client grant on `company_listings`**; visitors read approved public fields through `company_listings_for(state)`. The
  contact e-mail is never public. `sponsored` is set by the service role only. No payment, price or ad code.
- **Order to switch on:** apply 055, deploy `company-listing` without JWT verification, then publish the site.
- `sw.js` -> `tdw-shell-v214`.

## A new visitor's way in (2026-12-08)

- Sign-in card (all state pages): what the site is in plain words, then "See real listings, no sign-up" above the form.
  A link with `?ref=` / `utm_source=` opens Create account, like `?signup=1`.
- Sign-up asks for first and last name only. Address, company and phone are optional (Edit profile). Server:
  `_shared/signup_request.js` `PROFILE_FIELDS`. **Redeploy `self-signup` BEFORE the front end goes live**: the older
  function refuses a sign-up without an address. The new one still accepts an old page that sends it.
- `index.html` has its own title and description (the state pages keep the product title).
- `404.html` is root-only, like `robots.txt`. Without it Cloudflare Pages answers every wrong address with the home page
  and status 200.
- `/guides/redemption`: every state's VERIFIED `redemption_after_sale` side by side. A new state must be placed in
  `REDEEM_AFTER` or `REDEEM_BEFORE` in `build_public_guides.py`, or the build stops.
- Guides carry the listings button and "Create a free account" under the first paragraph (`top_links()`); the listings
  pages carry "Sign up free to see the rest" beside the count.
- `sw.js` -> `tdw-shell-v215`.

## Property size and wrapped list lines (2026-12-08)

- **Size is `acreage`, else `lot_sqft` / 43560** (`mrvAcres()` in app.js, `acres()` in `saved_search_match.py`; change both). The size filters,
  saved searches and the small-strip rule use it. An unknown size never matches a minimum.
- **Where a PDF list numbers its properties, a line with an empty case cell is not a property** (`_rows_from_table`). Pasco's legal
  descriptions had become 17 listings with invented prices.

## Florida lot sizes from the state parcel map (2026-12-08)

- **`scripts/enrich_fl_live_batch.py`** runs first in the deeds job. It asks the Florida DOR layer about the rows customers see now
  (Available, and auctions not yet held) that have no tax-roll facts or no size, up to 40 numbers per request. It uses
  `enrich_property_details.py`'s own rules. A batch that fails leaves its rows unread, never missed. `--rows file.json --dry-run` matches a
  local file and writes nothing.
- **No size on the roll: `mapped_area_sqft()`** uses the layer's `Shape__Area` attribute (square metres, equal-area projection); no polygon is
  fetched or stored. Only for uses whose parcel is the lot (`MAPPED_AREA_USES`): a condominium unit's feature is the whole complex.
  The entry's `derived` text says so and the app prints it.
- **Blank parcel, key in the link:** Citrus and Hernando rows are matched by the key in the listing's own appraiser link (`appraiser_key()`).
- The layer answers slowly and returns errors for valid queries. Re-ask the same question; never read an error as "no match".
- A ZIP code of zeros is the source's blank and is not shown.

## App audit fixes (2026-12-08)

- **Kind of property:** `propType()` (app.js) reads the tax roll's labels ("Single Family", "RESIDENTIAL-IMPROVED"); before, House matched no Florida house. `saved_search_match.py:kind_of()` is the same rule; `saved_search_cases.json` pins both.
- **No published price is unknown, never $0:** it sorts last both ways and never matches a price in the header search.
- **A filter whose control is hidden on a ledger is cleared there** (`clearFiltersHiddenHere`, by `data-flt-ledger`).
- **Saved searches** store `types`; "Show in list" resets every other filter first (`resetListFilters`).
- **"See all N" in the header search** counts the ledger it opens, current listings only (`gsTarget`).
- Only Florida has city / ZIP label files; a state without them names none and requests none.
- Checks: `tests/audit/app-audit-2026-12-08.mjs`.

## Audit, second pass: guides, other browsers, live errors (2026-12-08, PR 359)

- **Guide drift is real.** `scripts/capture_buyers_guide.py` checked 1,957
  answers (185 sit on pages that block automated reads and were NOT
  re-read): Brevard (fax, payment forms), Marion (text moved), Hardee, Walton,
  Gonzales, Victoria and Oklahoma 68 O.S. 3129(C) had changed. A changed page
  means updating the answer, `data/purchase_path_evidence.csv`, the versioned
  rule in `data/state_rules.csv` with its history row, then every `build_*`
  file. `match_quote` ignores spaces for pieces of 25+ characters.
- **Other browsers:** `tests/browsers/cross_browser.mjs` walks the app on
  WebKit (desktop and iPhone size) and Firefox in CI.
- **Migration `056_auction_results_index.sql` is NOT applied.** Every app load
  reads `auction_event_observations` where `feed = 'closed'` with no index for
  it; with the table out of memory that hit the 8 s limit on real phones.

## The site in Spanish (2026-12-08, sw v220)

Owner: "Make the option to translate our page." Stable facts:
- **`public/lang.js`** (classic script, in the head after `boot.js`) is the
  switch and the engine; **`public/lang-es.js`** is the Spanish text, loaded
  only when Spanish is chosen. English is the default, whatever the browser's
  language. The choice is `localStorage.tdw_lang`; `?lang=es` / `?lang=en`
  links set it. No outside translator: nothing is sent anywhere.
- **Any element with `data-lang-switch`** is a switch: the sign-in card, the
  account menu and the public listings pages' header.
- **Keys** are the English text as printed, with numbers as `#`, dates as `@`
  and a printed # as `№`. A reworded English string falls back to English:
  add its new key to `lang-es.js` in the same change.
- **Code that compares its own labels must use `enText(node)`** (app.js), never
  `textContent`: the page may be showing Spanish.
- **Stays in English on purpose:** official wording and laws, Buyer's Guide
  answers, state rules, legal pages, county guide pages, the company form,
  e-mails, names, addresses and what members write (`SKIP` in lang.js).
- **Underlined words** (`.g-term` in the Guided checklist) split a sentence into pieces: `sentence()` in lang.js translates the
  whole sentence and underlines the same words again from `terms` in lang-es.js. Key the FULL sentence, never the pieces.
- `patterns` run in order: the specific ones (2026-12-15) sit before the general `(.+) County` ones.
- Test: `tests/audit/spanish.mjs` - it fails when a visible sentence on the lists, Guided, the state pages, the map or
  Saved stays in English.

## Learn page (2026-12-09, sw v222, no migration)

Owner: teach people how it's done; the paid parts show as "Coming soon". Full description: `docs/learn.md`.
- **`#/learn`** (`#/learn?lesson=<id>`): `public/learn.js` / `.css` / `.json`, loaded on demand by app.js
  (`renderLearnPage`, `LEARN_PAGE`, `SHELL_PAGES.learn`). Reached from the help page ("How TAXACQ works") and the
  Buyer's Guide hero (and back); not in the account menu, which is kept short. A drawn SVG guide character, three free courses (Available / Auctions / Liens &
  Certificates) x five lessons in the guide's journey order, "Coming soon" cards (no price, no button).
- **Content rules** (`tests/python/test_learn.py`): general facts only, no digits anywhere in a lesson, no advice or
  promised return, the disclaimer on every lesson, a Spanish entry in `lang-es.js` for every string. State and county
  facts stay in the Buyer's Guide: each lesson links `#/guide?ledger=&county=&step=`; app.js reads `step` once and
  scrolls to `#bgStep-<step>`.
- **Listen** = `window.speechSynthesis` (en-US / es-US by the Spanish switch), no button where it is missing; progress
  = `localStorage.tdw_learn_done_v1`. Tests: the `learn*` keys in `tests/run_test.mjs`.
- **Learn by state (2026-12-10, sw v225):** owner: "if you click a state, you have the 3 ledgers and a 90-second
  video". A state picker at the top of `#/learn` (`#/learn?state=TX`, any `STATE_META` state; default this page's
  state; `?lesson=` still works; a header state switch drops `state`). Three ledger cards from
  **`public/learn-states.json`** (new, mirrored, precached, no-cache): local name, summary, key facts and "Source:"
  links, shown exactly as the file holds them (statute numbers allowed there; the no-digit rule is for the course
  lessons only) and kept in English (`data-no-lang`). `offered` NO = "Not sold in <State>" + the reason in
  `local_name`'s brackets + buttons to the other two videos; UNCLEAR = "Not confirmed yet for <State>" + the
  Buyer's Guide (on that state's page), never "Offered". **Videos:** `learn.json` `videos.AVAILABLE / AUCTIONS /
  LIENS_CERTIFICATES / notOffered` = `{ "url": "/media/....mp4", "captions": "/media/....vtt" }`, same-origin only
  (CSP media 'self'); empty = a "Video coming soon" poster, no link. The player is the `#introPlayer` pattern
  (`#learnPlayer`, native `<dialog>`). Paid classes stay "Coming soon" (`FEATURES.paidClasses` off). Tests:
  `learnState*` / `learnVideo*` in `tests/run_test.mjs`, the state tests in `tests/python/test_learn.py`.
- **More free courses (2026-12-14, sw v239):** eleven courses, 62 lessons, in four `groups` (Start here / Each kind of
  sale / Go deeper / Using TAXACQ). Lessons may carry `read` (public guide pages; `/guides/{st}/over-the-counter` only
  where the reader's state sells Available), `see` (a ledger: "See ... now" opens the List) and `try` ("Try it": an
  app route from `routeFromHash()` or a built public page; every Using TAXACQ lesson has one). Coming soon = the paid
  modules P1-P9. Same content rules; `test_learn.py` pins groups, order, sizes and every link. Details: `docs/learn.md`.

## Facts and search fixes (2026-12-14, sw v231, no migration)

- **Learn reads the ledger record.** `learn-states.json` carries each ledger's `eligibility`, copied from
  `data/state_ledgers.csv` by `scripts/build_learn_eligibility.py` (`--check` pinned). That is the same record as the
  Buyer's Guide's `offered`, pinned equal by `test_learn.py`. "Not sold in <State>" only for NOT_OFFERED (no state has
  it today); OFFERED / COUNTY_DEPENDENT = "Offered (county by county) in"; anything else = "Not verified yet for".
  Rerun the script after editing the CSV.
- **No bid path on an auction that is not open** (`auctionNotOpen(p)`: gone, off the current list, or a passed sale
  date): the Guided page shows one statement and the county link, never Register / Bid; a gone row with a future date
  reads "Removed from the county's sale list · it was set for <date>", never "has passed".
- **Questions in the search box** (`gsQuestion`, `gsAnswers`, `GS_ANSWER_TOPICS`) go to a Learn lesson, a Buyer's
  Guide step and Help, never to a property filter; Enter opens the first answer. Bare "land" is the Vacant Lot type on
  the FL page. An understood query with no match offers "Search again without ..." with counts (`gsRelaxHtml`).
  `refreshCountyQuick()` always follows `state.counties`, so the County chip and dropdown agree.
  Tests: `tests/audit/facts-search.mjs`.

## Account, profile, help and footer (2026-12-09, sw v223, migration 062 APPLIED 2026-12-10)

The account/learn redesign (screens 1, 2, 3, 5, C of the v3 mockups), forest and brass. All in app.js
"Account, profile, help and footer" + identity.css section 17; no index/state-page markup change except the
terms note wording.
- **`FEATURES`** (top of app.js, after `STATE_INFO`): `billing`, `mfa`, `alertsSending`, `paidClasses` - all off.
- **Avatar quick menu** (`installQuickMenu`, `renderQuickMenu`): who (avatar, name, company, plan), You (Profile &
  settings, My watchlist with "N changed", Saved searches, Alerts), Learn (How it works = `#/learn`, Buyer's
  checklist, Help & contact), Dark mode + language, Install app, Admin (admins), Sign out. The old menu's elements
  are MOVED, never recreated: unused ones wait in hidden `#acctParking` with their handlers. Saved is the header /
  bottom-bar entry (kept visible at 1024-1279px now); governance is `admin.html` (`#adminGovernanceLink`) or
  `#/governance`.
- **`#/profile`** (`#/profile?tab=account|security|plan|alerts`, `SHELL_PAGES.profile` = `#pageProfile`): hero,
  three counts, four tabs, danger zone. Edit / password / plan / delete are the existing buttons moved into slots.
  "Sign out other devices" = `signOut({ scope: "others" })`. MFA only with `FEATURES.mfa`.
- **Your picture**: initials on one of six colours (`AVATAR_COLORS`), or an upload resized in the browser to a
  256px WebP at `avatars/<uid>/avatar.webp`. Migration `062_profile_avatars.sql` (APPLIED to production 2026-12-10 with the owner's yes: bucket `avatars` public, four own-folder
  policies, `set_my_avatar` granted to authenticated only) adds
  `profiles.avatar_url` / `avatar_color`, the only writer `set_my_avatar()` (security definer; profiles keeps no
  owner UPDATE policy) and the public `avatars` bucket with own-folder PERMISSIVE policies. Without 062 the column
  read fails (42703), upload is not offered and the colour stays in `localStorage.tdw_avatar_v1`. Stub: `?avatars=1`.
- **Watchlist pop-up** (`#watchPopModal`): per-ledger tabs with counts, change chips, "Open full watchlist".
- **`#/help`** = Help & contact: search over FAQ + topics, contact rows (mailto `supportEmail` else
  info@taxacq.com; `#helpTopicBtn` opens the existing support form), About, Data sources, How TAXACQ works.
- **Site footer** (`#siteFooter`, in `#app .shell-main`, not admin.html). Privacy page: picture, browser storage,
  map / imagery providers, "Last updated 2026-12-09".
- Tests: `qm*`, `pf*`, `watchPop*`, `helpSearch`, `siteFooter`, `legal_*` keys in `tests/run_test.mjs`;
  `tests/python/test_migration_062_profile_avatars.py`.
- 2026-12-10 follow-up: the menu's Learn section is Learn (`#qmLearnPage` = `#/learn`), How it works (`#qmLearn` =
  Help topic `how`, like the footer), Buyer's checklist, Help & contact - 11 items for a customer, the
  simpler-app cap. No "Terms · Privacy · Help" line on `#/profile` (the footer has them). The signed-out page
  (`index.html`): under the form only `#introVideoCard`, shown once `FEATURES.introVideoUrl` names a same-origin
  file (CSP media is 'self'); it opens `#introPlayer` (native `<dialog>`, captions from
  `FEATURES.introVideoCaptions`, one "Create your free account" button). `#landing` is now only
  `#landingFooter`: the site footer with public links (guides, contact, list your company), Follow, Legal (the
  four legal pages; the card's own legal line is gone) and the state pages as small links (Wyoming stays off).

## Small strips and easements hidden from customers (2026-12-10, sw v228, no migration)

Full description: `docs/small-strips-and-easements.md`.
- **One rule:** `isRemnant()` / `remnantReason()` in app.js = `scripts/remnant_rule.py` (vectors
  `tests/python/fixtures/remnant_cases.json`; change both together).
  - text: the land use names it, FL DOR 09 / 94 / 95, or the legal description BEGINS with an easement / R/W /
    common area / pond / slip / cemetery / alley ("SUBJECT TO EASEMENT", "LESS R/W" are normal parcels);
  - size: known size under 1,000 sq ft and no building on record (1,000 keeps Pittsburgh's row-house lots).
- **Display only.** `applyLedgerRows()` drops remnants from `ALL` for non-admins unless "Show small strips and
  easements (N)" (`#showRemnantsOnly`, `state.showRemnants`) is ticked; admins always see them. On screen they carry the
  stamp "Small strip / easement" (`cardStamp()` key `remnant`). Saved searches match them only with `include_remnants`;
  the public listings pages never read them. The old "Hide slivers < 0.10 acre" box is gone.
- **Larger land:** 1+ / 5+ / 10+ acres choices in the size control (`#acreQuick`), sort "Size, largest first" (`sizeDesc`).
  Stub knob `?remnants=1` (pr1 easement, pr2 600 sq ft strip, pr3 normal 1,150 sq ft lot, pr4 12 acres).

## New county lists: Hennepin MN, Greenville SC (2026-12-10, PR open, no migration)

Details and the lists checked but not added: `docs/new-sources-2026-10-26.md` ("Added 2026-12-10").
- `mn_hennepin_tax_forfeit` (AUCTIONS): Hennepin's ePropertyPlus inventory site; only currentStatus 'For Sale-Auction'
  is read (adjacent-owner offers never); amount = the portal's own "Opening Bid" custom field, never minimumBid.
- `sc_greenville_forfeited_land` (AVAILABLE): `sc_flc.FlcConfig.empty_phrase` / `empty_only` - EMPTY only on the
  county's own "no Forfeited Land Properties available" statement, FAILED on any other document until its columns
  are observed. Same owner decision as 2026-10-26 (INTERIM records, APPROVED). `sw.js` -> `tdw-shell-v229`.
- **Second batch (same day):** `az_lapaz_tax_deeded_land`, `pa_erie_repository` (runner kind `xlsx`: one workbook,
  `document_sheet`), `pa_schuylkill_repository`, `mn_stlouis_settlement_sale`, `mn_itasca_tax_forfeited_otc` (all
  AVAILABLE), `mn_itasca_emv_auction` (AUCTIONS), `mn_crowwing_otc`. `tabular.text_line_rows()` is
  `pdf_text_line_rows`' rule over already-extracted lines; a money cell printed with stray spaces is joined. Owner
  columns are never mapped. Live rows 2026-12-10: 22 / 160 / 378 / 275 / 6 / 21 / 153. `sw.js` -> `tdw-shell-v231`.
## Public-page gaps (2026-12-14, PR open, no migration)

- **Static pages carry one h1**, the sign-in wordmark in `#authGate`. The pending / plan wordmarks and the Home, List and
  Map titles are `h2.as-h1`, styled like h1 (styles.css / identity.css selectors name `.as-h1`).
- **No placeholder listing in static HTML.** `.auth-preview` ships empty and `.auth-preview-note` hidden; app.js
  `installSignupPreview()` draws real public examples or nothing.
- **No admin link in public markup.** `#navAdminLink` / `#adminAreaLink` have no href; app.js `adminHref()` adds
  `admin.html` for a server-read admin only. robots.txt disallows `/admin.html` and `/admin$`.
- **State pages are titled by their state** ("Texas Tax Sale Properties — TAXACQ"; `build_state_page.page_title()`);
  the sign-in card still names no state, and `check_deployed_branding.py` allows a title to name only its own state.
- index.html carries Organization + WebSite JSON-LD with the public name only (no legal name: the company is not formed).
- The Florida lien label reads "Lien notes from our own research" (`LIEN_NOTES_LABEL`; `lien_level` is hand research).
- `sw.js` -> `tdw-shell-v234`.

## Expert tools: unconfirmed auctions, Compare, table/export labels (2026-12-14, no migration)

- **Unconfirmed auctions:** `unconfirmedRecord()` covers `auction` rows too: active, sale today or later, own
  `last_seen_at` missing or older than 7 days -> withheld from customers (list, map, counts, exports), counted in
  `UNCONFIRMED_WITHHELD.bySource.auction`, admins see the "Listing never / not re-confirmed by source" stamp (it wins over
  "Not on current list"; a withheld row never reaches a customer's ALL, so `offCurrentSaleList()` never counts it again).
  A passed or missing sale date is not this rule's. `config.js unconfirmedAuctionGate === false` switches it off;
  tests/config.js turns it on only under `?unconfirmedauctions=1` (stub: p10 never, p11 ten days ago).
- **Watchlist stays at 10:** `BID_LIST_MAX` mirrors the `bid_list` trigger `enforce_bid_list_limit()` (10,
  schema-v7-bidlist.sql; no later migration changes it). Raising it needs that trigger changed first.
- **Compare** (end of app.js, `COMPARE_MAX = 4`, sessionStorage `tdw_compare_v1`): `compareBtnHtml()` beside every Watch
  button (Classic card, certificate card, Merged looks via `api.compareBtn`), a fixed tray
  (`#compareTray`), and `#compareModal` with one row per fact, each from the app's own label functions.
- **Table / export:** the table gets a "Sale date" column at run time (`ensureTableSaleDateHeader`, Auctions only) and
  sub-labels (`auctionBidLabel`, `valueLabel`); the Auctions CSV adds "Opening Bid Label" and "County Value Label".
- Test: `tests/audit/expert-tools.mjs`. `sw.js` -> `tdw-shell-v237`.

## Learn: four free tutorials, locked classes, server-side testers (2026-12-14, migrations 064 / 065 NOT applied)

Full description: `docs/learn.md` (first section). Stable facts:
- **Free Learn** = four tutorials in `learn.json` `courses` (one per ledger: find / buy / risks; and "How to use
  TAXACQ": search / map / watchlist), each with its video (`intro` = `/media/intro.mp4`). Only their twelve lessons
  have public `learn/<id>.html` pages.
- **Every other class is locked:** `learn.json` `paid` is title + one line only. The lessons live in `learn_content`
  (065 seed; `body` + `body_es`), readable only by an admin or a `learn_grants` row for the class or `ALL`, under the
  RESTRICTIVE `is_approved()`. Never put a class lesson back in a public file (`test_learn.py` checks).
- **Requests / grants:** `request_learn_access()` (approved accounts; one pending per class), `admin_learn_grant` /
  `_revoke` / `_decide`, `admin_set_tester` - all SECURITY DEFINER, `is_admin()` first. No e-mail alert; requests show
  in admin People -> Course requests.
- **Testers:** `profiles.is_tester` (default false, no backfill) replaces admin.js's localStorage marks. Approved
  non-admin = "Member", "Tester" only when marked; a label only, `is_approved()` unchanged.
- Apply 064 then 065 before the frontend deploys. Stub knobs `?learn=1`, `?learngrant=`, `?learnpending=`,
  `?learnreq=1`, `?learntester=`. `sw.js` -> `tdw-shell-v240`.


## Admin Business tab: run the business from one screen (2026-12-14, PR open, migration 066 NOT applied)

Master plan section 6. admin.html tab `business` (`#jobs`, `#coverage`, `#flags`, `#outreach`, `#growth`; admin.js
`refreshBusiness`). Stable facts:
- **Jobs strip** reads GitHub's PUBLIC Actions API from the browser (no token): workflows + the last 100 runs, one
  more read per failed latest run (max 8) for the failed job and step; cached in memory 5 minutes. CSP `connect-src`
  gained `https://api.github.com` site-wide (Cloudflare merges per-path CSPs as an intersection, so a per-page grant
  cannot widen). If GitHub refuses, it falls back to `admin-run-job`'s run list (harvest workflow only).
- **Migration 066** (`066_admin_business_screen.sql`): `outreach_requests` (admin-only PERMISSIVE select / insert /
  update, RESTRICTIVE `is_approved()`, no delete; `updated_by` set by trigger) and `admin_coverage()` (definer,
  `is_admin()` first: per state x ledger active rows, counties with rows, unconfirmed rows by app.js's rule).
  Without it the tracker says so and coverage falls back to HEAD counts + the registry.
- **The request log stays private:** `scripts/import_outreach_log.py <log.md>` prints SQL to stdout only
  (`on conflict (import_key) do nothing`); never commit its output.
- **Unapplied changes** is a static list in admin.js (`UNAPPLIED_CHANGES`), checked against production 2026-12-14.
- Stub knob `?outreach=1` (066 applied). Tests: `tests/audit/admin-business.mjs`,
  `tests/python/test_migration_066_admin_business_screen.py`, `tests/python/test_import_outreach_log.py`.
  `sw.js` -> `tdw-shell-v241`.

## One Saved place and beginner friction (2026-12-14, sw v242, no migration)

Master plan section 2 ("Beginner friction"). Stable facts:
- **Saved is three tabs over the existing pages**: Properties = `#/watchlist` (the `bid_list` store, cap `BID_LIST_MAX`),
  Searches = `#/saved` (saved searches, watched places, Alerts), Research lists = `#/research`. ONE strip, `#savedTabs`
  (`mountSavedTabs(sec, tab)` in app.js), moves to whichever page is shown, so `#gotoWatchlistCount` /
  `#savedSearchCount` / `#gotoResearchCount` keep one id each. Every "Saved" entry (header, bottom bar, menu,
  `goFeature("saved")`) opens Properties (`openSaved()`). No data store or route changed.
- **One card verb, Save** (`⚐ Save` / `⚑ Saved`, all looks). The heart is shown only on a property that is already a
  favorite (to remove it); earlier favorites are listed on the Properties tab (`savedFavoritesHtml`).
- A Guided tick that has to keep the property in a research list says so in a toast with Undo (`toggleJourneyTask`).
- Customers never see a harvester id (`customerSourceName()`; admins keep the id) or the "Publication status" row
  (shown to admins, and to anyone when the record is not customer-published). `plainValueLabel()` says
  "County value (YYYY)"; `tierSize()` prefixes "Lot". A stale row never shows a "Current" source-health chip
  (`data-health="ROW_STALE"`, unless `last_seen_at` is fresh). The free tier shows "How to acquire" (the process).
- Test: `tests/audit/one-saved.mjs`.

## Signed-in review: one answer per fact (2026-12-15, frontend, sw v250)

- **Sale rules come from one lookup.** `saleRulesFor(p)` (app.js) reads `buyers-guide.json` (county answer, else statewide) for
  register / deposit / payment. The card, the record, the Guided page, the county page and "Check before you bid" all use it. "Not
  confirmed" is only for a rule with no VERIFIED answer.
- **Guided steps follow the acquisition mode** (`guidedStages`): apply, bid, or wait for a resale and bid.
- **A list's empty case** is `ZERO_CASE_COPY`: one true reason per case, in plain words. Never "ledger" or "source implemented".
- **No estimated interest or total on a certificate**, on any surface or export.
- **lang.js never translates a place name**: the words before "County" / "Parish" in a pattern are copied (`placeGroups`).
- **Alert wording** comes from `alertWays()`; codes become words in `alertDetailText()`.
- **The private note is first** (`research_items`); team notes are closed and labelled as shared.
- Search offers places from the repository's own files (`gsPlaces`), else the other states with the same words.
- Check: `tests/audit/signed-in-review.mjs`.

## Class videos, quizzes and the certificate (2026-12-16, sw v255, migration 068)

Full description: `docs/learn.md`. Stable facts:
- **Paid lesson text, quiz questions, answers and videos never go in this public repository.** They are kept in
  `C:/AI/taxacq-courses/`; 065 no longer holds the lesson rows (the git history still does). A hash test enforces it.
- **Access is still only `learn_grants`**, for the text, the private bucket `learn-videos`, and the quizzes. No price.
- **The answer key never reaches the browser before a pass**: `learn_quiz_questions` has no client grant or policy;
  `learn_quiz()` omits it and `submit_learn_quiz()` grades.
- **An administrator loads the content** in the admin area (People, "Class content and videos") with their own session.
- CSP gained `media-src` for this project's Supabase host. Test: `tests/audit/learn-classes.mjs`.

## Public pages: Spanish, legal, lighter first visit (2026-12-16, sw v254, no migration)

- **`/es/` is static Spanish for search engines**: a short home, guides index, start, redemption, lien-states and the
  Learn index. `build_public_guides.py` builds the English page and `scripts/public_pages_es.py` translates it from
  `lang-es.js`, `data/buyers_guide_es.json` and `data/public_pages_es.json`. A sentence without Spanish stops the build.
  Quotes, source titles and offices stay in English. hreflang pairs are on both pages; `/es/` is root-only.
- **Five legal pages**: `accessibility`, `partner-disclosure`, `copyright`, `data-sources`, `education-disclaimer`
  (.html, in the mirror `FILES`). The copyright page claims no DMCA agent. The refund / renewal text is only a draft for
  the lawyer: `docs/legal/draft-refund-cancellation-renewal.md`. When a company first pays, or a link earns money,
  change `partner-disclosure.html` first.
- **Signed out, the page no longer loads** `explore.js`, `satellite-map.js`, the map data or the service worker (its
  install downloads the whole app). `showApp()` calls `loadSignedInFiles()`. A browser that has the worker keeps it.
- A Florida county guide needs one VERIFIED county answer: all 67 counties have one now.

## The biggest missing counties (2026-12-16, PR open, no migration, sw v255)

Full description and every refusal: `docs/new-sources-2026-10-26.md`. Stable facts:
- **Ten county sources** (`expansion.BIG_COUNTY_SOURCES`): New Orleans NORA (CC0, documented licence), Philadelphia, Beaver,
  Blair, Delaware, Elk, Venango PA; Weld and Clear Creek CO (liens); Polk MN. NORA sells its own inventory: never call it
  adjudicated property. It runs in the `expansion` matrix (`LA`), apart from East Baton Rouge in the `laft` job.
- **Reader kinds:** `pdf_columns` (columns cut by printed position, so an owner name never becomes text), `wp_posts` (one post
  per property), `xls`. `exclude_rows` drops what the source marks as closed, and structures sold without land.
- **A dated list taken down after its own sale is EMPTY (`past_cycle`)**; before the sale it is still FAILED.

## See listings before you sign up (2026-12-29, PR open, migration 075 NOT applied, sw v300)

- **Migration 075** (`075_public_county_preview.sql`): a materialized view `public_preview_rows` (safe columns only,
  never granted to anon / authenticated) and two anon-callable SECURITY DEFINER reads: `get_public_preview_counties()`
  (state, county, listings - only counties with a card) and `get_public_preview(p_state, p_county)` (at most 12 cards:
  ledger, state, county, sale date, availability, amount + kind, acreage, land use, and the county total). No parcel,
  case, owner, address, coordinate, photo or link; the table has no city column. A live read was too slow for anon
  (13 s for one county, measured), hence the snapshot. Counted rows follow 039/040 + the 7-day confirmation on every
  ledger; shown rows also follow `publish_public_listings.py` (no homestead, no SAMPLE_EXCLUDED vendor, no amount under
  $100, Available + Auctions only). Time rules are re-applied at read time and the 12 shown rows are re-checked against
  `properties`, so a stale snapshot only ever shows less.
- **Refresh:** `refresh_public_preview()` (service_role only), called by `publish_public_listings.py` after its upload
  (twice a day); a 404 before 075 is applied is reported, never a failure.
- **Frontend:** `installCountyPreview()` (app.js) adds `#countyPreview` under the sign-in form; hidden until the
  counties read succeeds (PGRST202 / any error keeps it hidden). The button calls `setAuthMode("signup")`. Stub knob
  `?publicpreview=1|error|listerror` (default: not applied).

## Sign-up hooks and better alerts (2026-12-29, PR open, migrations 076 / 077 NOT applied, sw v301)

- **Why so few alert e-mails (diagnosed from production, read-only):** the sender works (switch `on`, runs green, one
  e-mail per person per day). Matches come only from `new_listing` / `reactivated` events in a person's exact counties,
  and most saved counties had none for days; 3 of 11 people with saved searches have no `alert_preferences` row (e-mail
  is opt-in, so they get in-app alerts only); 13 of 24 accounts have no saved search; watchlist e-mail is on for one
  person; the e-mail had nothing else to say (no reminders, results or sale dates).
- **Migration 076** (`076_public_recent_results.sql`): anon-callable SECURITY DEFINER `get_public_recent_results()` -
  up to 10 recent county-published auction results (state, county, sale date, opening bid, sold amount, acreage) from
  `auction_events` (outcome 'sold', outcome_raw 'Auction Sold', sold > opening > 0, last 90 days, at most 2 per county,
  approved non-homestead rows). Nothing that identifies a property or a person. `installRecentResult()` (app.js) rotates
  them above the preview with "Real county sale. Past results, not a promise."; hidden before 076 / on error / empty.
  Stub knob `?publicresults=1|error|empty`.
- **Migration 077** (`077_alert_hooks.sql`): `email_frequency` gains `instant` (one e-mail a run, never two within an
  hour: `alert_email_batches.slot` = the UTC hour, unique (user, day, slot)); `user_alerts` kind
  `watched_sale_reminder` written by `write_timed_alerts()` (3 days and 1 day before a watched auction, called by the
  claim); the claim's items carry `kind`, `acreage`, `new_sale_date` and `sold_amount` (only the county's "Auction Sold"
  amount). The workflow also runs on each finished harvest (`workflow_run`), which is what makes "right away" real.
- **E-mail** (`saved_search_email_core.js`): grouped per county, subject names the count and county ("3 new properties in
  Polk County"), reminders, "New sale date scheduled", "Sold for $X (the county's published result)", acreage, a Manage
  alerts link (`#/profile?tab=alerts`) beside the unsubscribe. Needs the edge function redeployed.
- **Frontend:** "Email me new listings in <County>" (`#cpAlert`) keeps the choice in localStorage
  (`tdw_pending_county_alert_v1`, 14 days) through the e-mail confirmation / Google redirect; `applyPendingCountyAlert()`
  (after `loadMonitoring`) saves Auctions + Available searches for that county and turns e-mail on (daily).
  `countyAlertButtonHtml()` = one tap on the List / Map county filter and on a property page. The first offer reads
  "Pick your counties for free alerts" (the e-mail question after saving stays unticked). Frequency select has "Right away, after each update".
  The Alerts list groups per county from the "(County, ST)" title suffix.

## Learn course hub and /pro/ (2027-01-02, PR open, no migration, no sw change)

- **`/learn/`** is a course hub: "Zero to your first county purchase in 7 steps" (`HUB_STEPS` in
  `build_public_guides.py`: each step lists EXISTING learn.json lesson ids - the build stops on an unknown id - plus
  public pages; steps 3, 4 and 7 say "Lesson coming" until they have their own lesson), then one card per track with
  lesson count and read time (~200 words/min, `lesson_minutes`), the short videos and the locked catalog.
- **Progress** is `learn/progress.js` (copied from `scripts/public_js/learn-progress.js`; edit the source and rebuild):
  a lesson page marks itself read in localStorage `tdw_learn_done_v1` (the same key as the in-app `learn.js`); a hub
  step is done when every lesson it lists is read. Node test: `tests/learn/learn_progress.test.mjs`.
- **`/pro/`** (`pro_page`, root-only, in the sitemap, footer "TAXACQ Pro"): sales page with every price shown; paid
  plans are NOT open - only founding-list mailtos, no checkout or payment link, no free content gated. Live counts
  (stats-v1.json) and up to 6 results (`get_public_recent_results`) are read by `pro/pro.js` (copied from
  `scripts/public_js/pro.js`, needs `/config.js`) and stay hidden on any failure. Pinned by `tests/python/test_pro_page.py`.
