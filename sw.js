// Service worker: makes the app installable and keeps it usable on a weak
// signal at a courthouse.
//
// Strategy is deliberately split:
// * App shell (html/css/js/icons) - cache-first, so it launches instantly.
// * Everything else, including all Supabase traffic - network-only.
// Property data, notes and auth must never be served stale, and caching
// authenticated API responses on disk would be a privacy problem.

// Bump this on every deploy that changes the shell, otherwise returning users
// keep the old CSS/JS from cache and your fix appears not to have shipped.
// v8: icon URLs below got a ?v=2 cache-buster (see comment there) - bumping
// this too forces the old cached (pre-relogo) icons out of everyone's
// Cache Storage immediately instead of waiting on their natural expiry.
// v9: adds explore.css / explore.js (the split list+map view) and
// fl-counties.svg. That SVG is now a dependency of a primary view rather
// than of a filter-panel extra, so it belongs in the offline shell - the
// map still working without signal is half the point of shipping a PWA.
// v10: card/list changes (unpublished-bid labelling, single-tile headline,
// keyboard-operable chips, lazy county groups) touch app.js, explore.js and
// explore.css. Code is network-first so this isn't strictly load-bearing,
// but the shell precache list should not keep handing out the previous
// trio to a cold offline start.
// v11: the command-bar header - index.html moves the Filters & Sort toggle
// into the control bar, and explore.css collapses the duplicated brand block,
// stops the filters panel opening itself at >=1024px, and makes the bar
// sticky at every width. Shell HTML is precached, so a returning user needs
// this bump to see it.
// v12: county detail on the map - explore.js gains the lat/long projection,
// the zoom, pins, the card strip and the preview card; explore.css their
// styles. Code is network-first so this is not load-bearing, but the shell
// precache should not hand a cold offline start the previous pair.
// v13: search now matches case #, parcel #, certificate # (which it never
// did), owner and county, with punctuation stripped from identifiers - so
// index.html's placeholder and app.js both changed, and the shell HTML is
// precached.
// v15: three rounds in one. City labels and the closed-property outcome
// banner (fl-cities.json); ZIP areas inside a zoomed county (fl-zips.json);
// the Android back button; and the account badge, which moved theme,
// password, install and sign out out of the header and the title-search
// warning down into a Terms modal. Both data files are in the offline shell -
// a map with no labels or areas was the "looks stale" complaint, and the
// courthouse is exactly where the connection is worst.
//
// v16: each ledger became its own page - own URL (#/auctions, #/lands,
// #/certificates), own accent palette, own header. index.html, app.js and
// styles.css all changed, and a half-updated shell here would serve the new
// markup against the old stylesheet.
//
// v17: the header collapsed to one bar (logo, title, account badge) and the
// per-county freshness badge became a status colour on each card's left
// edge. The account badge MOVED in the markup, from the masthead into the
// sticky topbar - a cached index.html against a fresh app.js would leave
// #accountBtn where nothing expects it.
//
// v18: the basemap was rebuilt. fl-counties.svg grew a sea rect, three
// neighbouring states and orientation labels, and its viewBox moved - so a
// cached copy of the OLD svg against the new explore.js would put every pin
// 17% too far east, which is exactly the bug the projection change fixes.
//
// v19: the county tax-roll columns (year_built, living_area, lot_sqft,
// legal_desc, last_sale_*) now render, and the value box is relabelled from
// "Est. Market" to the county's just value for a stated roll year. app.js and
// styles.css changed together - a cached stylesheet against the new markup
// would leave the new card lines unstyled.
//
// v20: mobile legibility/zoom fix. index.html and tx.html's viewport meta
// gained maximum-scale=1, user-scalable=no, viewport-fit=cover (pinch-zoom
// was pulling the fixed .nav-bottom tab bar off-screen - browsers detach
// position:fixed elements from the visual viewport while zoomed), and
// styles.css gained a mobile html{font-size} bump so the UI is legible at
// 1x without needing to zoom in the first place. All three precached shell
// files changed together - a cached index.html serving the old
// unscalable-off meta against a fresh stylesheet (or vice versa) would
// leave the disappearing-nav bug in place for exactly the returning users
// on the courthouse wifi this cache exists to help.
//
// v21: three fixes from testing the packaged Android app (TWA). (1) dropped
// viewport-fit=cover from index.html/tx.html - it made the fixed bottom nav
// visibly shift/move once packaged as a TWA, which handles edge-to-edge
// insets differently than a plain Chrome tab; the zoom-lock from v20 stays.
// (2) real bug fix: #app (id="app" class="app-shell") stayed visible behind
// the sign-in screen because `.app-shell{display:block}` ties in specificity
// with the browser's own `[hidden]{display:none}` and, being later in the
// cascade, was winning - so scrolling past the login card on #authGate (not
// position:fixed, just min-height:100vh) reached the live ledger underneath.
// Added .app-shell[hidden]{display:none}, same fix already applied to
// #authGate/#pendingGate/.filters-row elsewhere in this file. (3) dropped
// the 1px outline from .detail-stat/.card-stat/.stat-tile - a page full of
// bordered boxes read as an itemized receipt; replaced with a soft shadow
// (detail-stat/stat-tile) or a plain background tint (card-stat, which
// already sits inside another bordered card). index.html, tx.html and
// styles.css all changed together.
// v22: nav-perfection pass on Dashboard and Map. (1) Dashboard gets a
// Settings button next to the title (id="dashSettingsBtn" in index.html and
// tx.html) that opens the exact same account menu as the header badge - see
// the new listener right after the accountBtn wiring in app.js. (2) The Map
// page gets its own FL/TX switcher (#regionTabsMap, styled by
// .map-region-tabs so it doesn't inherit #regionTabs' dark-masthead colors)
// linking to index.html#map / tx.html#map - a new location.hash === "#map"
// check near the page router in app.js opens straight to the Map tab
// instead of the default Auctions landing. Texas has no live harvester yet
// (see harvesters/texas_harvester.py) so its map is genuinely empty until
// then - same "ship the page ahead of the data" pattern as the Auctions
// region tabs already used. (3) The Map panel itself gets a proper card
// frame (background/border/radius/shadow) instead of edge-to-edge with no
// chrome at all - it was the one page in the app without one - and the
// legend swatches became round dots instead of 2px-radius squares.
// index.html, tx.html, styles.css and app.js all changed together.
// v23: Phase 51 visual rebuild pass 1 (Dashboard, property cards, and the
// full property page), moving the app toward Marc's dark-navy sidebar
// reference design using only real data - no fabricated fields, no new
// interaction model bolted on. (1) Dashboard stat tiles get an icon chip
// (renderDashboard() in app.js) and a new third panel, Upcoming Auctions -
// built from real sale_date rows only (upcomingAuctionRows()), no synthetic
// "recent activity" feed (this project has no events/audit-log table to
// source one from honestly). (2) Every property card and the full property
// page now show a photo strip - a real cached Street View image when
// properties.photo_url has one (see schema-v10-property-photos.sql /
// scripts/fetch_property_photos.py), otherwise a compact "No photo
// available" bar, never a blank photo-sized box and never a fake image
// (photoOrPlaceholder() in app.js). (3) The full property page
// (detailHtml()) is reorganized into labeled cards - Financial / Property
// Details / History (the same stats as before, just grouped), plus two new
// ones built from real fields only: GIS & Location (real latitude/
// longitude from scripts/geocode_properties.py, with a free key-less
// OpenStreetMap embed when coordinates exist) and Risk & Legal, which is
// intentionally NOT a fake "None found" - liens/judgments/foreclosure/code-
// enforcement data has zero real rows anywhere in this pipeline (see
// claude/phase-33-source-compliance-audit.md and friends), so every row
// reads "Not tracked" with a plain-language disclaimer instead. The
// existing reference links are relabeled "Research & Sources" and the
// existing provenance line becomes a "Data Quality & Provenance" card -
// same text, same tests/run_test.mjs assertions, new chrome around it.
// Certificates are untouched (no photo/GIS/Risk & Legal section - a lien
// instrument isn't a parcel the way a deed/LAFT row is). (4) The sidebar
// gets a Settings entry (navSettingsBtn) next to the existing Dashboard/
// Auctions/Map/Watchlist items, opening the same account menu as the
// header badge and the Dashboard's own Settings button - no new page.
// index.html, tx.html, styles.css and app.js all changed together.
// v24: Phase 53, one map instead of two. Marc's screen recording pointed out
// that the nav bar's Map and the Auctions view-toggle's Map opened two
// different maps for the same idea - a plain county-by-auction-format SVG
// on its own page, and explore.js's own richer "Where these are" bubble map
// (real per-county counts, one-tap zoom+filter, a floating preview card,
// real geocoded pins once zoomed in - all built from actual filtered rows).
// The second one was strictly the better map, so it's now the only one.
// (1) The standalone #pageMap section, its #regionTabsMap FL/TX switcher,
// and the Map button in #viewToggle are removed from index.html/tx.html.
// (2) app.js's showPage() routes "map" as a virtual destination instead -
// it shows the Auctions page and dispatches a new tdw:setviewmode event
// that explore.js listens for (mirroring the existing tdw:rendered/
// window.__tdwLastRender stash pattern, for the same module-load-order
// reason). The legacy #pageMap-driving JS (ensureMapLoaded, zoomToCounty,
// computeCountyCentroids, etc.) is left in app.js as documented dead code
// rather than stripped from several still-live filter-sync call sites -
// see the comment above mapBtnEl there. (3) The surviving map gets a small
// honest legend (renderBubbleLegend() in explore.js) showing what bubble
// size actually means, built from the real counts on screen - not a fixed
// key, since this map has no fixed scale. index.html, tx.html, styles.css,
// explore.css, app.js and explore.js all changed together.
// v25: Phase 54, Map is its own page again - and a fuller redesign, not
// another small adjustment. Marc's explicit feedback rejected Phase 53's
// virtual-route approach: switching to Map didn't feel like going anywhere
// (same masthead/ledger-tabs/toolbar, just the panel swapped), and Auctions
// needed to go back to being just the list. So: (1) #pageMap is a real
// <section class="page"> again in index.html/tx.html, with its own header
// ("Map" + subtitle) and its own toolbar - search, a county select, an
// All/Auctions/Lands Available/Certificates ledger-pill row, a Watchlist-
// only pill - none of it borrowed from the Auctions page's own controls.
// (2) app.js gets a small independent filter layer for it (mapFilter,
// computeMapRows(), buildMapCountySelect(), renderMapPage()) that reads
// ALL[] directly rather than the Auctions page's own state/passes()
// pipeline - the Map page shows every ledger at once and isn't scoped to
// whatever the Auctions page's filters happen to be set to, the same
// portfolio-wide philosophy dashboardStats() already uses for the
// Dashboard. (3) explore.js drops the List/Split/Map view-toggle it used
// to run entirely - MODE_KEY/MODES/storedMode()/setMode()/bindViewToggle()
// and the cross-highlight between a map bubble and an adjacent card list
// (focusCounty()/clearFocus()/bindListHover(), meaningless once the map and
// the list are different pages) are all gone - and consumes a new
// tdw:maprendered event (replacing tdw:rendered/tdw:setviewmode for this
// module) dispatched by renderMapPage(). (4) The Auctions page loses
// #viewToggle and the .explore-shell/.explore-map-panel it used to embed
// the map beside #main - Auctions is just the list now, full width.
// (5) The map itself keeps every honest-data property from Phase 53 (county
// bubbles sized by real counts, tap-to-zoom into real geocoded pins, the
// floating preview card, the bubble-size legend) - only the page's own
// chrome around it changed. index.html, tx.html, styles.css, explore.css,
// app.js and explore.js all changed together.
// v26: Phase 55, an optional satellite/terrain basemap alongside the outline
// map, not instead of it. Marc's follow-up on the Phase 54 recording ("the
// actual 3d map like the mockup") turned out to name a real trade-off: the
// mockup's Map panel is a photographic satellite/terrain basemap, which
// means a third party (asked directly, Marc chose "real satellite/terrain
// WITH A TOGGLE to our current style map" - both, switchable, see CLAUDE.md's
// Phase 55 section). New: satellite-map.js, a module independent of
// explore.js (same tdw:maprendered contract, no shared internals), and
// county-centroids.json (real Census-derived county centroids for FL/TX,
// computed via us-atlas/topojson/turf - not fabricated, not fetched
// pre-computed from a source we couldn't verify). Both ship in the shell so
// the toggle and its "not set up yet" message work offline; the actual map
// libraries (Google Maps JavaScript API and, as of Phase 60, MapLibre GL JS
// - Phase 56 briefly had Google only, Phase 57-59 had Mapbox GL JS in the
// second slot) are each only injected when that provider's own key is
// configured AND the user actually clicks that provider's button - never
// pre-cached, never fetched speculatively.
// index.html, tx.html, explore.css, _headers (CSP) and config.js changed
// alongside these two new files, and again in Phase 56 (provider swap),
// Phase 57 (both providers, three-way toggle), Phase 60 (Mapbox ->
// MapTiler) and Phase 61 (split the shared satellite canvas into one per
// provider - see CLAUDE.md's Phase 61 section for the bug this fixed).
const CACHE = "tdw-shell-v312"; // v312 2027-01-02: owner - "Your walk-away bid" on every open deed / Available property page (full record and Guided): value after repairs, repairs, surviving liens, title work, closing, holding costs and target profit give "Stop bidding at $X" against the record's opening bid, with the math line by line, kept per property in this browser (walk-away.js, app.js, property.css, lang-es.js). v311 2026-12-31: owner - make an alert in your own words: type or say it (microphone), see it as one sentence with a tick box per condition, choose in the app, e-mail or push; text messages shown as coming soon (alert-words.js, app.js, identity.css). v310 2026-12-31: owner on a phone - the admin deal sheet (Saved > Open full research) no longer runs off the right edge: long links in a note wrap (deals.css). v309 2026-12-30: owner: links and outlines on every state - an appraiser link on every card (the county page where known, else a labelled search for that parcel), outlines for six more counties. v308 2026-12-30: owner live review - the appraiser link opens the parcel itself for Florida Available lists and certificates in 17 counties, Osceola and St. Lucie open their search page "View as a customer" shows exactly what customers see; Saved opens on the tab that has your saved items; auction decks carry Zillow / Map / Appraiser links for the lot on screen; phone research lists start on the first screen and cards no longer repeat the list name and sale date (app.js, experience-tactile.js/.css, identity.css, lang-es.js). v307 2026-12-30: owner live review, buyer fixes - Saved opens where the saved properties are; a sale day that is today says "Sale was today: check the county's results" after 1 pm ET; auction lot tiles show the county value; no ZIP home value beside land with no building; MRV only from three references; customers no longer see cards with neither address nor parcel; lien bundles open on the largest certificate (app.js, experience-tactile.js/.css, experience-merged.js). v306 2026-12-30: owner live review - research links show on the Merged cards when Admin > Features turns them on; Merged is the only look for customers (Classic stays for the administrator); Saved research lists on a phone: one list picker, list tools folded, workflow counts in one row, compact rows; a small county no longer leaves half a row empty (app.js, experience-terrain.js/.css, identity.css, home.css). v305 2026-12-30: owner - verify your e-mail: a new password account gets a link from info@taxacq.com and is in once it is opened (no sign-in before), "Send the link again" uses our own sender; a confirmed address is approved by itself (migration 081, self-signup) (app.js, state pages, lang-es.js). v304 2026-12-30: owner - "Who can help you finish" names Florida firms whose own sites say they do the work, listed free: a Money to buy it group (buy, repairs, refinance, land bank programs), quiet-title attorneys, title certification, search and insurance; this county first, not a ranking (app.js, finish-partners.json). v303 2026-12-30: sign-up attribution - boot.js keeps the landing page with the first-touch ref; the e-mail sign-up sends the ref, landing page and first-seen time (user_metadata); the account save (set_my_first_ref) is retried until the server answers (app.js, boot.js). v302 2026-12-29: built features ready to switch on - Admin > Features turns each off / test (admins only, tagged "Test") / on without a deploy (migration 078): research links on cards, links up front, directions, last-checked line, change history, county sale terms, registration deadline, watchlist spreadsheet, checklist dates, recent county results, what can survive the sale, flood colours on the map, free-alerts line; all off (app.js, admin.html, admin.js, bid-sheet.js, explore.js, styles.css, ui-features.json). v301 2026-12-29: owner approved - a real past county sale on the sign-in card (migration 076), "Email me new listings in <County>" on the signed-out preview kept through sign-up, one-tap county alerts on the List / Map / property page, "Pick your counties for free alerts" with e-mail ticked, e-mail right away after each update (migration 077), alerts grouped per county (app.js, identity.css, lang-es.js). v300 2026-12-29: owner approved - "See listings before you sign up" on the sign-in card: pick a state and county, see up to 12 real cards and the county total, one button to sign up free; hidden until migration 075 is applied (app.js, identity.css). v299 2026-12-28: owner - every step of the property checklist (Guided) and every open due-diligence item links where to check it: the official page, the office phone, the clerk records, the appraiser, FEMA, or a labelled search; due-diligence items can be ticked before saving (app.js, identity.css). v298 2026-12-28: "Has a picture" quick filter (app.js, lang-es.js, state pages). v297 2026-12-28: admin deal sheet groups every best-buys list by ledger and state (deals.js, deals.css). v296 2026-12-28: Dane County WI parcels past their bid date that the county still lists show with "Bid date passed. The county still lists this parcel and takes written offers.", never as an upcoming sale (app.js, lang-es.js). v295 2026-12-28: home and state-page footers link the sale calendar, and free lessons. v294 2026-12-28: sprint audit - the in-app footer link to classes reads "Lessons and classes" (app.js, lang-es.js). v293 2026-12-28: new county lists - Caddo Parish LA adjudicated property sealed-bid notices, Greene County MO post-third offer list, Manitowoc, St. Croix and Wood County WI tax deed property (app.js). v292 2026-12-27: the sign-in moving cards show only examples with a picture (4 or more) and load them at once (app.js). v291 2026-12-27: owner - the moving property cards are back on the signed-out page; the Why TAXACQ list is gone from it (app.js, index.html). v290 2026-12-27: a deep link #/<ledger>/<id> reads that row by id at once and opens it while the state is still loading (a research-list item from another state used to land on the bare list) (app.js). v289 2026-12-27: research lists read every saved property by id in any state, with a picture, its price and the owner's verdict, open it (another state's on its own page), and switch to cards (default on phones); one thumbnail (stored photo, MapTiler satellite tiles, USDA aerial, note) for the deal sheet and the research lists, never the MapTiler static still (403 "Invalid key" image) (app.js, deals.js, deals.css, identity.css). v288 2026-12-27: records without an appraiser link open the county's own record page by number in Dallas, Hennepin, St. Louis City and Philadelphia (app.js). v287 2026-12-27: deal sheet - Top picks tabs (Available, Auctions, Liens & certificates) first, Probate last; lead sentence, how to buy, price / certificate cost / lien to value / interest / max return, a Certificate box, Buy buttons (deals.js, deals.css). v286 2026-12-27: deal cards try the MapTiler satellite still first, then the USDA aerial, then the note; coordinates from the diligence when the record has none (app.js, deals.js). v285 2026-12-27: a Google sign-in returns to the page asked for (#/admin/deals and every other route); deal cards without a stored photo show the USDA aerial (app.js, deals.js, deals.css). v284 2026-12-26: the deal sheet shows three named lists as Probate / Foreclosure - Florida / Foreclosure - Texas, older items use their top-level zestimate and source (deals.js). v283 2026-12-26: owner - admin-only Foreclosure & Probate deal sheet (#/admin/deals) from his own research lists, a button at the bottom of Home and on the admin page (deals.js, deals.css, app.js, admin.html; _headers frame-src allows the Google Maps embed). v282 2026-12-26: owner - the ZIP value leaves the property cards; the opened property record shows one row "ZIP value $X" with "Data Provided by Zillow Group" under it, nothing else (app.js, experience-terrain, experience-tactile, identity.css, lang-es.js). v281 2026-12-26: owner - property cards show the ZIP typical home value (Zillow Home Value Index, with "Data Provided by Zillow Group") beside the price and county value, a neutral price-to-area line, and plain how-to-buy, flood and owner-type lines (app.js, experience-terrain, experience-tactile, identity.css). v280 v279 2026-12-25: desktop record pass - status band fills its row, wider record panel on large screens; location-link arrow stays with its words on narrow phones (identity.css, styles.css). v278 2026-12-25: clean-up - Filters button back on wide desktops in Merged, the open panel shows its Show listings button, even tick boxes, small counties share a row, quiet Compare link, rounded sale-day band, Map list buttons fit a phone (home.css, styles.css, experience-terrain, experience-tactile, identity.css, explore.css, app.js, lang-es.js). v277 2026-12-24: Spanish for every amount label and the calendar, new-this-week, sold-price and empty-state lines of the public listings pages (lang-es.js). v276 2026-12-24: the under-half listings page shows up to 3 properties of a state so it fills its 4 cards; the index and state pages always show a card with a building and one with a share of the county value when the data has them (listings.js, publisher). v275 2026-12-24: owner - the public /listings sample pages are a minimal teaser (headline, one line, 4 varied cards, one sign-up button; address, parcel, map outline and county link locked); Spanish for it (lang-es.js). v271 2026-12-24: parcel outlines of the properties in view on a zoomed-in county (satellite-map.js); Texas outlines from TxGIO StratMap. v270 2026-12-24: owner - Filters gain "What is on it" (already has a building, buildable land, land only) and "Accessible: has a street address" on Auctions and Available (app.js, state pages, styles.css, lang-es.js). v269 2026-12-24: owner - no property preview, live counts or "Search properties" button on the signed-out page (app.js, state pages). v268 2026-12-24: Spanish for the public "Under half the county's value" page (lang-es.js). v267 2026-12-24: "Opening amount: X% of the county's value" on the full record and the Guided page (app.js, identity.css, lang-es.js). v266 2026-12-24: Why TAXACQ on the signed-out home page (index.html, identity.css, lang-es.js). v265 2026-12-24: home page hero - "Every county tax sale list, verified, in one search.", three live counters from stats-v1.json, Search properties / Start here; "free to use today" instead of early access (index.html, state pages, app.js, identity.css, lang-es.js). v264 2026-12-23: boot.js counts ref visits for signed-out visitors. v263 2026-12-22: Mercer County PA repository list. v261 2026-12-16: nine county lists found by the county sweep.
// v260 2026-12-16: the pop-up player tries several ways to play a refused video in the same window (app.js). v259 2026-12-16: a video error is written to the server's request log (app.js). v258 2026-12-16: a video the page cannot play directly is fetched and played in the same window (app.js). v257 2026-12-16: videos bypass the service worker (Safari), and a video that fails says so and offers a direct link. v256 2026-12-16: source names and ledger copy for ten new county and city lists (New Orleans, Philadelphia, Beaver, Blair, Delaware, Elk, Venango, Weld, Clear Creek, Polk). v255 2026-12-16: unlocked Learn classes play their private videos, have a quiz and a certificate of completion (migration 068); classes stay locked. v254 2026-12-16: the map modules and this worker load after sign-in; five new legal pages. v252 2026-12-16: the front page says what the site does (county tax sale lists, in one search) instead of a slogan (index.html, state pages, lang-es.js). v251 2026-12-16: the alert choices (in the app, e-mail, push) are on Profile, Alerts. v250 2026-12-15: signed-in review fixes - verified sign-up and deposit rules shown everywhere, steps that fit how a property is bought, private notes first, search in another state, no estimated certificate interest, plainer words (app.js, bid-sheet.js, learn.js, lang.js, lang-es.js, identity.css, experience-tactile.*). v248 2026-12-15: clean header (Look and Guide moved to the avatar menu, the avatar always on screen), admin way back, the Buyer's Guide in Spanish, more Spanish (labels, hints, past-auction lines) and the intro plays when opened; the slogan; "tell me when something new is listed here" on the list. v247 2026-12-15: in Spanish the intro and the tutorials play their Spanish versions (media/*.es.*). v245 2026-12-15: the "What TAXACQ is" video has a teacher introducing TAXACQ (media/intro.*, app.js, learn.json). v244 2026-12-15: the three ledger tutorials are live screen recordings with a teacher's voice (media/ledger-*.mp4, learn.json, learn.js). v243 2026-12-15: Spanish for the signed-in lists, the Guided checklist, state pages, the property page and the map (lang.js, lang-es.js); not-offered captions say "We don't have this list for this state yet" (learn.json). v242 2026-12-14: one Saved place - Properties / Searches / Research lists tabs, Save as the one card verb; a Guided tick says where it saved the property; the welcome links Learn and the Buyer's Guide; County value and Lot size named plainly; no internal source ids or publication labels for customers; one freshness statement; the free tier shows how to acquire (app.js, experience-*.js, identity.css, lang-es.js). v241 2026-12-14: admin Business tab (jobs, coverage, county list requests, flags; migration 066); styles.css and _headers changed. v240 2026-12-14: Learn is four free tutorials (one per ledger, one on using TAXACQ) and the paid classes as a locked catalog with Request access; class lessons come from the database (learn.js, learn.css, learn.json, app.js, admin.js, admin.html, styles.css, lang-es.js; migrations 064 / 065). // v239 2026-12-14: Learn adds seven free courses in four groups - Start here, Reading a property record, Check from home, Money, After you win, Bidding and certificates in depth, Using TAXACQ (how-to lessons with Try it links) - plus Read more / See one now links, four myth cards and the paid modules as Coming soon (learn.js, learn.css, learn.json, app.js, lang-es.js). // v238 2026-12-14: watchlist holds up to 50 properties (app.js; migration 063). // v236 2026-12-14: Learn adds a "Before you buy" course (who can buy, tax sale vs foreclosure, claims that may survive, redeemable deeds, before you pay for a course) and Myth vs fact cards (learn.js, learn.css, learn.json, app.js, lang-es.js). // v235 2026-12-14: tutorial videos with background footage behind every card (media/*.mp4 ?v=4, learn.json, app.js). // v234 2026-12-14: public-page gaps - no sample cards in the static sign-in page, one h1 per page, no admin link in public markup, each state page titled by its state, plain lien-notes label, JSON-LD on the home page (index.html, state pages, app.js, styles.css, identity.css, lang-es.js). // v233 2026-12-14: Learn reads the ledger eligibility record, removed / past auctions show no bid path, questions in search go to answers. // v232 2026-12-14: Oklahoma county-owned lists (Pittsburg, Garvin, Le Flore, Ottawa, Caddo, Mayes, Rogers) source names and copy (app.js). v231 2026-12-14: Hennepin MN auctions, Greenville SC Forfeited Land Commission, La Paz AZ, Erie / Schuylkill PA, St. Louis / Itasca / Crow Wing MN source names and copy (app.js). v230 2026-12-11: background music (our own synthesized track) under the caption-only tutorial videos (media/*.mp4, learn.json, app.js). v229 2026-12-11: tutorial videos without the computer voice, captions always on (media/*.mp4, learn.js, learn.json, app.js). v228 2026-12-10: small strips and easements hidden from customers unless asked, "Show small strips and easements (N)", 1+ / 5+ / 10+ acres choices, sort by size largest first (app.js, experience-terrain.js, experience-tactile.js, identity.css, lang-es.js, the state pages). v227 2026-12-10: one site footer everywhere - brand block with round social buttons, Learn / Company / Legal, a states row, a bottom bar (index.html, tx.html, la.html, state pages, app.js, identity.css, lang-es.js); polish fixes. v226 2026-12-10: Learn videos. v225 2026-12-10: Learn by state - a state picker, three ledger cards per state with official sources, video tiles ("Video coming soon" until a file is set in learn.json) and a pop-up player (learn.js, learn.css, learn.json, learn-states.json, app.js, lang-es.js). v224 2026-12-10: Learn in the avatar menu, no extra legal line on Profile, a clean signed-out page - site footer with the states, intro video card (off until its file exists) (app.js, identity.css, index.html, lang-es.js). v223 2026-12-09: avatar quick menu, Profile & settings page (#/profile), your picture, watchlist pop-up, Help & contact page, site footer (app.js, identity.css, home.css, lang-es.js, privacy.html, terms.html, admin.html, index.html, state pages). v222 2026-12-09: Learn page - three free courses, coming-soon cards (learn.js, learn.css, learn.json, app.js, buyers-guide.js/.css, lang-es.js). v221 2026-12-09: parcel outlines - wider aerial, dimmed surroundings, thin white line (parcel-boundary.js, app.js, identity.css). v220 2026-12-08: the site in Spanish (lang.js, lang-es.js, the switch on the sign-in card and in the account menu). v219 2026-12-08: Alabama parcels with several State certificates say so (app.js). v218 2026-12-08: moving preview of real properties on the sign-in page (index.html, state pages, app.js, identity.css). v217: sign-in page and Home say each thing once (index.html, state pages, app.js, identity.css, home.css, styles.css); app audit - kinds of property read the tax roll's labels, unpriced last when sorting by price, filters cleared where their control is hidden, saved searches keep the kind, search counts match the list (app.js, explore.js, identity.css). v216 2026-12-08: the size filters also read lot size in square feet (app.js). v214 2026-12-08: companies that listed themselves, List your company page (app.js, identity.css, admin.js, admin.html, index.html, state pages, privacy.html). v213 2026-12-08: Saved and Help pages, shorter menu, few filters, price steps, who can help you finish, plain county pages (app.js, styles.css, identity.css, closing-help.json, title-agencies-tx.json). v212 2026-12-08: "Watch a county" asks about e-mail and push (app.js, styles.css). v211 2026-12-08: notifications + Alabama (v210: al.html, al-counties.svg). bumped 2026-12-07 (v209): "Watch a county" picker; Alerts has one Notifications section (in the app, e-mail, push); push notifications (this file, app.js, styles.css, admin.js, admin.html, icons/badge-96.png). v208: polish pass without a redesign - Auto stays light on a dark phone (dark rules apply to the chosen Dark theme only), readable Dark brand tokens, aligned toolbars and gutters, 44px touch targets, peek card bids in whole dollars; lien certificates their source has not confirmed in 7 days withheld through the one unconfirmedRecord() rule (app.js, explore.js, styles.css, explore.css, identity.css, home.css, property.css, experience-tactile.css, experience-terrain.css). v205: bumped 2026-12-07 (v205): follow links on the landing page. v204: public listings link on the sign-in card, utm codes kept. v203: admin page always light and readable - styles.css changed.
// bumped 2026-12-07 (v207): Check-before-you-bid sheet, calendar file, Start here link, saved-search e-mail setting (off). v205: follow links on the landing page. v204: public listings link on the sign-in card, utm codes kept. v203: admin page always light and readable - styles.css changed.
// bumped 2026-12-01 (v202): admin command center (Overview tab, inline fixes, tester marks) - styles.css changed.
// v201: bumped 2026-11-25 (v193): MRV (median of the county value, TAXACQ comparables and licensed estimates; references-only bubble) and no case number on card faces; admin area readable on a phone (tables as cards, explanations folded, sources show 15 then "Show all"), every outside link counted by website name (link_opened, migration 044; a refused event stops only itself). v192 2026-11-22: free early access (043 open-access switch), everyone lands on Guided, simpler property cards (no kicker line or stamp; parcel and case on the face), card button "How to buy". v191 2026-11-21: search-engine cleanup (canonical addresses without .html, sitemap at final addresses, keyword guide titles). v190 2026-11-18: layout rough edges fixed (property sheet close button, single rules in How to acquire, Source wording toggle, bottom-bar count, info buttons, county bar, title count). v189 2026-11-17: "What would you pay?" survey removed from the app (owner). v188: "What would you pay?" survey (app.js, styles.css; migration 042). v187: sign-up copy names the free 7-day trial (index.html, app.js). v186: 7-day Guided trial, idle sign-out 60 min. v185: empty ledgers greyed out and inert; the state's own ledger name under the general one; dataset pages never offered as the buy link, Douglas CO county-held liens get the county page (app.js, styles.css). v184: bumped 2026-11-12: "get all three to a 10" sprint - Buyer's Guide short version and open answers (buyers-guide.js/.css), tiers at login with a free preview for accounts awaiting approval, first-run welcome and sign-in tabs (app.js, identity.css, index.html), card grid with one photo label and plain-language labels, wide desktop record, readable map bubbles (experience-terrain.*, experience-tactile.js, explore.*, styles.css). v182: bumped 2026-11-12: live maps open framed on the property's own state, hold there, then fly in more slowly (6.5 s) instead of starting on the whole country (map-3d.js, app.js). v181: bumped 2026-11-12: dark theme - the record's breadcrumb, county line, acquire headings and green source buttons are readable again (identity.css). v180 (2026-11-11): the sign-in screen asks Supabase which providers are switched on and shows exactly those (Google, Apple, Microsoft), so enabling one in the dashboard is the whole step (app.js). v179: on a phone the record's source link stays at the foot of the sheet while it scrolls, and it opens the property's own page whenever one is on file instead of the list / landing page (app.js, property.css). v178: under Merged the other ledgers' look modules are fetched while idle, so the first switch to a ledger no longer builds Classic's list first (app.js); on Terrain cards the picture caption sits above the outline credit instead of under it (experience-terrain.css). v177: Classic's hidden cards are not built while a look draws the ledger (app.js) - a switch to Auctions built 3,466 covered cards on the deployed data. v176: front-end sprint - the active ledger tab is measured after the paint, "a new version is ready" prompt, Buyer's Guide link under Auctions and Liens, the guide opens at once on a cold start, the aerial's outline credit folded, Google frames the parcel, Tilt view on the Map preview (app.js, satellite-map.js, explore.css, property.css). v175: the card's Tilt view button keeps its ground inside the looks, the folded credit's "Details" no longer wraps (explore.css, property.css). v174 (2026-11-10): list cards show the tilted MapTiler view on hover or tap (one at a time, aerial picture kept), and every live map opens on the United States and flies in to the property (app.js, map-3d.js, explore.css). v173: the tilted MapTiler map is the property page's picture (NAIP aerial kept as the fallback), compact map attribution, Street View refusal message, the MapTiler static-image rung removed (app.js, explore.js, map-3d.js, property.css). v172: UI overhaul - Home declutter and shell chrome (home.css), the property page first screen and research index (property.css), the motion system (motion.css), Merged polish, the 3D / GIS map (map-3d.js) and the Buyer's Guide journey. v171 was bumped 2026-11-09: an online application on a source portal (the Shelby Land Bank's offer-basis "Apply For this Property") is labelled "Apply online", never "Buy online" (app.js purchaseKindLabel). v170 was bumped 2026-11-09: ledgers and Home say "N hidden by you" (rows this account hid are not counted). v169 was bumped 2026-11-08: a superseded county list (its sale is over, the next list not yet published) reads "List superseded", never "checked, none listed" (app.js sourceHealthState). v168 was bumped 2026-11-06: the signed-out landing links the free public county guides (/guides/, generated root pages; index.html). v167 was bumped 2026-11-05: the county property-records link sends this site's origin as referrer, like every other official link (app.js). v166 was bumped 2026-11-05: a link on a host whose office restricts deep links (data/office_replies.csv; the Volusia Clerk) goes to the entry page the office names (app.js officeEntryLink). v165 was bumped 2026-11-05: identifier lines on the Merged cards (case, parcel, certificate numbers) use proportional figures, so "Case K-1" has no gap at the hyphen (identity.css). v164 was bumped 2026-11-05: polish pass - prose uses proportional figures (tabular figures widened hyphens and the digit 1), the desktop filters column loses its 200px gaps, the list title keeps its count beside the state, the phone Home search button sits under the field, "Sort: County", sign-in lead without a trailing period, Buyer's Guide eyebrow without the repeated state, whole-dollar bids on the Merged auction placard (app.js, identity.css, experience-tactile.js, buyers-guide.js, state pages). v163 was bumped 2026-11-04: record origins - what each key fact on a property is based on - and the certificate ownership answer (app.js, identity.css). v162 was bumped 2026-11-04: a listing with no published price never matches a bid bound (app.js passes()). v161 was bumped 2026-11-04: a Liens & Certificates card whose county source could not be read at its last attempt reads "Source unavailable", and one not read completely in 7 days "Not recently read" (app.js cardStamp). v160 was bumped 2026-11-04: Available list head - the ledger question opens the Buyer's Guide, the property count sits on its own line above the county bar, the bar names the county in view with its count, the county dropdown lists counties with properties A-Z then the empty ones in italics marked "no properties", and each county head shows the state outline with the county shaded (app.js, identity.css, experience-terrain.js/.css). v159 was bumped 2026-11-04: Merged is the default look (config.js defaultLook; a Look-menu choice or ?look= link still wins). v158 was bumped 2026-11-03: TAXACQ brand - ivory / forest / sage palette, Montserrat + Inter, TA monogram icons (?v=3), forest buttons and pill search, Merged look and sign-in on the brand; ledger colours unchanged. v157 was bumped 2026-11-03: audit round 2 - honest list loading / failure states, whole-list sort, in-place Watch, amount labels (unstated-kind amounts never bids, Florida-only rules on Florida rows), record text and links (placeholder addresses, unit names, data-service and appraiser links, customer provenance text), Guided / Home copy per sale kind, legal pages without setup text, and an offline fallback that stores non-redirected responses. v156 was bumped 2026-11-03: customers see the Outline and MapTiler basemaps only (MapTiler first when its key is configured) and no Google static image; admins keep all three (satellite-map.js, app.js window.__tdwIsAdmin / tdw:viewer). v155 was bumped 2026-11-03: full audit fixes - swipeable Merged Auctions deck, Merged liens / Available fixes, the map peek card (explore.js / satellite-map.js), the phone ledger bar (Available / Auctions / Liens / Map), the Buyer's Guide page (buyers-guide.js / .css, precached) and the audit test files. v154 was bumped 2026-11-02 (launch): the signed-out page carries a description, canonical URL and share-preview tags, a product section below the sign-in form on index.html (identity.css, app.js: "Create a free account" opens sign-up), and config.js names the support mailbox. v153 was bumped 2026-10-29: the admin "Needs attention" panel (admin.html / admin.js, styles.css) lists every county read failing or stale, every source link dead on two daily checks and every Available record withheld as unconfirmed, one row per (state, county, source), from recorded fields only. v152 was bumped 2026-10-27 (v148): a source link BROKEN on two separate daily checks (source_link_checks, migration 036) renders as "Link broken at source" with no href, and an Available record its source has not confirmed in 7 days is withheld from customers with the reason named (app.js, identity.css); v145 is left to a parallel app.js PR so the cache name never moves backwards. v147 was bumped 2026-10-27 (v147; v145-v146 are held by concurrent PRs so the cache name never moves backwards): Texas cause numbers for PBFCM / MVBA / GovEase rows, publisher labels for every collected source, program names and coordinate methods for the new land banks, Minnesota auction copy for Wright County (app.js). v145 was bumped 2026-10-27: one fact one place - repeated counts, county pills and duplicate labels removed from every look; sticky "Now showing" county bar on Available (app.js, identity.css, experience-*.js/.css). v144 was bumped 2026-10-26: card parcel outlines load only when the card nears the screen, at most 4 at a time, and a failed read waits a minute before retrying (app.js). v143 was bumped 2026-10-26: the sale-day strip is always open at the top of Auctions in every look (app.js, identity.css); the Look menu, info bubbles and the card price note stay inside a phone screen. v142 was bumped 2026-10-25: header and filter cleanup, path-first customer view, essentials-first cards and the Merged look (experience-merged.js/.css). v141 was bumped 2026-10-25: the header Look switch (app.js, identity.css) and the two trial List experiences it loads, experience-tactile.js/.css and experience-terrain.js/.css (precached); v138-v140 are held by the three redesign PRs so the cache name never moves backwards. v137 was bumped 2026-10-24: the At-a-glance block is no longer rendered (app.js) and the shell files carry Cache-Control: no-cache (_headers), so a reload revalidates instead of reusing a four-hour-old app.js. v136 was // bumped for parcel outlines on cards (app.js: one read of the state's outline ids from parcel_boundaries, and only those cards ask for their outline; the full credit sits in the card photo's bubble; identity.css: card photo bubbles open upward, unclipped). v135 was bumped for the property card layout and info bubbles (app.js card(): county and listing type on the photo, lot size when recorded, price beside the location, four facts, View Full Property button; price note, photo caption and off-list note are info bubbles; identity.css). bumped for Florida Available parcel outlines (parcel-boundary.js returns the outline's match method; app.js: the outline caption says whether it was matched by exact parcel identifier or by the listing's parcel number confirmed by the property's own location inside the parcel). v133 was bumped for parcel outlines over a stored aerial (app.js: a stored USDA NAIP photo on the property page or map preview also asks for the parcel outline; when one exists the image becomes the live aerial fitted to the parcel and the outline is drawn, and a failed live image brings the stored photo back). v132 was bumped for the parcel-boundary freshness line (get_property_boundary returns TAXACQ's last successful refresh of the source and its published cadence; the outline credit names them, never inferred; migration 034 read function). bumped for parcel boundaries from the two approved parcel-geometry sources (parcel-boundary.js, precached: the property page and map preview aerial draw the parcel outline returned by get_property_boundary - migration 034 - with its source credit, licence link, change notice, disclaimer and metadata; app.js, identity.css). v130 is held by the source-transparency PR so the cache name never moves backwards. v129 was bumped for the three-ledger record contract on the read path (app.js: ledgerRecordView() mirrors harvesters/ledgers/records.py customer_view(); an Available purchase link is never the inventory list, the source document or plain http; the property status band names the record's ledger). v126 was bumped for the customer-publication gate (app.js: every record carries the server's publication decision - a customer reads only customer-published records, every ledger says how many are withheld pending verification and why, an admin sees each withheld record labelled with its reasons, its acquisition-path evidence and the step that publishes it; identity.css). v118 was bumped for the state rules page (app.js: #/rules reads state-rules.json - each state's tracked ledgers, recorded rules by kind and status, verified county procedures and open verification items; Michigan / South Carolina Available copy names their collected sources; Texas / Tennessee copy no longer states unverified law as fact; identity.css). v116 was bumped for Texas cause numbers (app.js: a tx_lgbs / tx_realauction row's `parcel` holds the tax-suit cause, which covers several parcels - the CAD account in case_no is the parcel shown and matched across ledgers, the cause is labelled "Tax suit cause #"). v115 is held by the record-trust benchmark PR so the cache name never moves backwards. v114 was bumped for sign in with Google / Apple / Microsoft and taxacq.com auth-email links (app.js: ?token_hash=...&type=recovery links exchanged on this site; "Continue with ..." buttons for the providers config.js oauthProviders lists, and the pending screen asks an account created through a provider for its missing details; identity.css). v113 was bumped for account-approval e-mails and password recovery (app.js / admin.js: approve then call notify-approval fire-and-forget; recovery form survives a refresh, 8-character minimum, safe error text, exact redirect; identity.css: the app shell stays hidden for signed-out / pending accounts on desktop). v112 was bumped for the sign-up password rule (app.js: a new account must have a password - a missing, empty or whitespace-only one, or one outside 8..72 characters, is refused before any request; the field reads "Create a password (at least 8 characters)"). v111 is held by the approval-notification / password-recovery PR so the cache name never moves backwards. v110 was bumped for Tennessee visibility (app.js: Available rows outside Florida name their program - "Land bank inventory" and the source's own status - never "Lands Available"; generated state pages say "Liens &amp; Certificates", not "Redeemable Deeds"). v109 was bumped for Tennessee (tn.html and tn-counties.svg join the header state selector; app.js / explore.js / satellite-map.js state tables). v108 was bumped for auctions off the county's current sale list (app.js: a future-dated auction missing from its county's latest read reads "Not on the county's current sale list" and leaves the upcoming-sales views). v107 was bumped for the TAXACQ customer-facing brand (index / tx / la / generated state pages, legal pages, admin.html, manifest.webmanifest, app.js title and support subject: the product is named TAXACQ - Tax Acquisition Intelligence; the repository, packages, tables and source ids keep their technical names). v106 was bumped for imagery honesty (app.js: an aerial image says whether its centre is the parcel (tax roll / parcel layer), the point the source list publishes, or an approximate point - vendor listing, address geocode, unrecorded origin; every image carries "context only: does not show parcel boundaries, ownership, current condition or title"; a live image that fails to load says "Aerial image unavailable" instead of reading as if none was tried). v105 was bumped for the phone fixes of #112: the desktop-site notice (boot.js: a phone whose browser is in "Desktop site" mode - the page laid out ~980px wide and shrunk, so every font is tiny - gets a readable notice on how to turn it off) and county-only imagery (app.js, styles.css: a record with no stored image and no coordinates shows its county drawn in context, never a dot). v104 was bumped for the phone Account sheet "Go to" group (My Research, County Intelligence, Saved searches; app.js + identity.css). v99-v102 were bumped for the research-workflow PRs #108-#111 (County Intelligence, My Research, Due Diligence, search / cross-links / timeline); v103 is skipped (it was reserved for #112, which carries its own later version). v98 was bumped for authoritative coordinates (app.js: GIS & Location names how a property's coordinates were obtained - official parcel GIS / tax roll / land bank layer / source-list location / address geocode / vendor listing / origin not recorded - and whether the point is a parcel centroid or a published point; a geocoded address is labelled as an address location, never a parcel; imagery says "geocoded street address" for such a point). v96 was bumped for the acquisition-evidence status (app.js: an Available property whose acquisition process is not yet verified names its evidence status - Needs review / Source could not be read / Not found - with the reason, the acquisition authority and the official pages a capture must read, each marked not yet verified; identity.css). v95 was bumped for the shared List / Map filters (app.js: the Map shows exactly what the List's filters let through, with a "Same filters as the List" toggle carried in the #/map hash as lf=0; an Acquisition method filter over the verified acquisition record; identity.css). v94 was bumped for live USDA NAIP aerial imagery (app.js: a record with coordinates and no stored image shows the public-domain NAIP image centered on its own coordinates, requested only when in view, with the match method and an Imagery row in Source truth; a failure steps down to the provider snapshot or county context; _headers: imagery.nationalmap.gov in img-src only). v93 was bumped for the AVAILABLE financial position and documents and links (app.js). Before that, the cache was bumped for the TaxDeed-Scraper identity redesign (identity.css, precached: warm stone / charcoal / copper, sage / rust / plum ledger colours, serif display type, thin rules instead of cards; a two-row masthead replaces the sidebar on desktop; the editorial split sign-in; the Home workstation; the auction ledger\'s upcoming-sales timeline; the product name TaxDeed-Scraper in titles; index / tx / la / generated state pages; app.js). v89 was bumped for the investor-workflow sprint (app.js: a plain-language search is understood as the List's own filters - ledger, county, amount bounds, verified path - shown back as chips with "Apply as List filters"; saved searches can be duplicated; the watchlist opens with a research queue of each watched property's open items; the state picker shows the state's county coverage; index / tx / la / generated state pages: "Why TaxDeed-Scraper" in About; styles.css). v88 was bumped for the decision-page sprint (app.js: the fourteen-item acquisition checklist at the top of How to acquire, the Source truth section on every property page with customer-readable source health - a checked zero is never shown like an unreachable source - and the county intelligence dossier from county-intelligence.json; index / tx / la / generated state pages carry the dossier modal; styles.css). v87 was bumped for the investor-conversion sprint (app.js: the Available page's first section is "How to acquire", answering what it is, what the source says to pay, how to acquire, which form, where to submit, whom to contact and the official source - each only from the verified record or "Not yet verified"; a watched Available property shows its method, amount, county form and official listing under its watchlist card with a button that reopens the page at How to acquire; links carry data-acq-link for the usage events; styles.css). v82 was bumped for the investor beta (app.js: a typed acquisition path whose own record was lost keeps the county-level verified process from acquisition-evidence.json - same state, source, county and path type only; acquisition / form / source link, state, county, map and acquisition-section usage events through the existing track()). v81 was bumped for the paid-beta commercial layer (app.js: one access decision from the server - admin / tester / paid customer / inactive - with the tester preview unchanged and paying customers limited to the paid-beta sources in commercial-scope.json; the plan screen, Plan & billing, billing / technical support topics, legal-page links; index / state pages; styles.css). v80 was bumped for Available price honesty (app.js: an opening bid / minimum amount is never labelled "Purchase price" - it is named by its kind with a note that the county total adds omitted taxes, interest and fees; a county purchase statement in otc_provenance.purchase_statement shows as "Total due from purchaser" with its valid-through date and an expired flag; styles.css). v79 is held by the research-screen PR so the cache name never moves backwards. v78 was bumped for sign-up resilience (app.js: plain-language sign-up / sign-in errors - the hourly e-mail limit says no account was created; "Email not confirmed" offers Resend confirmation email; an expired confirmation link is explained and taken off the URL; index / tx / la / generated state pages carry the Resend button). v77 was bumped for the shell redesign (index / tx / la / generated state pages: TaxDeed-Scraper sidebar with Home, Search, one entry per ledger, Saved Searches, Watchlist, Map, States & Counties and About; a global search in the top bar; Home with the search hero, ledger cards, browse-by-state and recently added; the List head with filter chips, filters as the left column and a county panel on wide screens; the state picker sheet; the property page breadcrumb, tabs and "Why am I seeing this?"; app.js, styles.css). v76 was bumped for large-state load resilience (app.js: a failed 1,000-row page is retried with bounded backoff and never blanks the state - loaded rows stay with a "Some results could not be loaded" Retry notice; at most 2 pages per ledger in flight; a state opens on the first ledger with visible records, e.g. Liens & Certificates for a liens-only state; styles.css). v75 was bumped for the AVAILABLE expansion (mo / ok / pa / mn pages and county basemaps join the header state selector). v74 was bumped for boot resilience (boot.js: a startup watchdog that shows what failed, with Reload / Reset app cache, instead of a blank dark page; supabase-loader.js: esm.sh first with a timeout, then this site's own supabase-js.umd.js; app.js / admin.js load the client through it; every page loads boot.js). v73 was bumped for the Detroit customer subset (app.js: Detroit Land Bank rows reach preview / customers only when the source's own status names an offered structure and the parcel is in the deterministic ~50% FNV-1a selection, admins see every collected row labelled "Not included in current Detroit customer subset"; the List lands on Available when the state has Available rows; styles.css). v72 was bumped for the acquisition-path semantics fix (app.js: a downloadable application / bid-form PDF is never "Purchase or apply online" or a property-level link; "Bid application required" mode and the "Download bid form" CTA). v71 was bumped for large-county scale (app.js: county groups and the data table page 50 / 200 rows with true totals and "Show next", parallel property paging; explore.js: zoomed-county pins cluster on a screen grid with exact counts, cluster tap zooms in, strip pages 100; satellite-map.js: viewport clustering for Google / MapTiler pins; styles.css, explore.css). v70 was bumped for collection vs customer publication (app.js: admins - and every user when config.js sets publicationMode "preview" - see rows from sources awaiting review, each labelled "Source review"; customers in the default enforced mode see approved sources only; Dashboard "Collected inventory by source" panel for admins; styles.css). v69 was bumped for the AVAILABLE coverage line (app.js: an empty Available ledger names which zero it is - source tracked / empty / unavailable / review required / no qualifying program / no source discovered - from available-coverage.json; v68 is held by the cross-state enrichment sprint PR so the cache name never moves backwards). v67 was bumped for the multi-state product branding fix (index / tx / la / generated state pages: the sign-in, sign-up and reset screens carry the product tagline "Tax Sale Property Intelligence" and a neutral static title, never one state; "Data sources (all states)"; app.js: a non-Florida auction is named by its own state, and a registered state with no rows reads "No properties currently available for this state"; styles.css). v66 was bumped for the customer-value release visibility gate (app.js: the auction "How do I register and bid?" answer from the verified county sale-process record, labelled county-level and never as a purchase path; "Source under review" labels for REVIEW_REQUIRED sources on the property page, provenance rows, Map preview and every ledger export; styles.css). v65 was bumped for the AVAILABLE execution sprint (app.js: an assessor / tax-roll land-use classification is labelled as the source publishes it, not as a county use code). v64 was bumped for the all-sources enrichment engine (admin.html / admin.js source panel, source-inventory.json; styles.css). v63 was bumped for the customer-monitoring sprint (app.js: paged property loading past the 1,000-row API cap, saved searches with NEW / CHANGED / NO LONGER MATCHING, the Alerts inbox and preferences, server change history on the property page and the watchlist, cross-ledger monitoring filters, product analytics; admin.html / admin.js usage card; styles.css). v62 was bumped for the acquisition-path sprint (app.js: the HOW TO ACQUIRE block - complete, partial and not-yet-verified acquisition paths as enrichment, never withholding a published Available row - with truthful CTA labels; styles.css). v61 was bumped for the five-state enrichment sprint (app.js: Douglas County CO sources named with their CC BY-SA 4.0 attribution, per-state ledger copy for Albany WY's finished 2026 sale, Eaton MI's in-person auction, York SC's fact sheet and Colorado's county-held liens). v59 was bumped for combining the six-state expansion (v57) and the Source Publication Governance view (v58): the generated mi / wy / sc / co / wi pages were regenerated from tx.html so every state page carries the governance change. v58 was bumped for Source Publication Governance moving off the main workspace into its own admin-only view (account menu / #/governance - index.html, tx.html, la.html, app.js, styles.css). v57 was bumped for the six-state expansion (mi / wy / sc / co / wi pages and county basemaps joining the header state selector; per-state ledger copy and value labels in app.js). v56 was bumped for Louisiana (la.html, la-parishes.svg) joining the header state selector as its third state. v55 was bumped for the global state context (one header #stateSelect beside the account badge, the List region tabs and the Map state select removed, watchlist names items saved under another state - app.js, index.html, tx.html, styles.css, explore.css; v54 is reserved for the Louisiana PR so the cache name never moves backwards). v53 was bumped for the customer-value / evidence sprint (Available twelve questions incl. why / proof / instructions, Auction and Certificate decision blocks, current-vs-previous cross-ledger records, per-ledger customer exports - app.js, styles.css). v49 was the AVAILABLE commercial release (Available decision page, lifecycle history, typed purchase paths, land-use / coordinates / value filters, admin publication panel, published-fields Available export - app.js, styles.css, index.html, tx.html). v48 was the AVAILABLE commercialization pass (withheld inventory, Available filters, availability evidence + provenance legend, purchase-path modes, freshness states - app.js, styles.css, index.html, tx.html). v47 was the three-ledger pass (Auctions / Available / Liens & Certificates nav, ledger copy, certificate status lines, same-parcel records across ledgers, per-ledger freshness - app.js, styles.css, index.html, tx.html). v46 was the production-readiness pass: inventory status row, per-field / per-row provenance on the full property page, source-published auction outcomes, per-county freshness on the Dashboard (app.js, styles.css, index.html, tx.html). v45 was bumped for the grouped Inventory & Purchase card (Inventory / Property / Purchase path, kind-driven purchase links - app.js inventoryCardHtml, styles.css). v44 was the state-lookup refactor (app.js STATE_META / explore.js STATE_ASSETS / satellite-map.js PAGE_STATE: the FL/TX asset and label ternaries became one table per module, no behaviour change for FL or TX). v43 was the Inventory & Purchase card on the full property page (app.js: inventoryCardHtml, migrations 017/019 columns, purchase-link gap). v42 was hasPublishedBid() honouring migration 017's purchase_amount_kind (app.js). v41 was the Texas struck-off county-group header wording fix (app.js). v40 was the SaaS launch-readiness hardening (account lifecycle, support/help modals, event history, source health, watchlist change signals - app.js/index.html/tx.html/styles.css/explore.js). v39 was the launch-readiness honesty pass (app.js/index.html/tx.html/styles.css/manifest copy). v38 was Phase 72: kind-driven auction links (app.js/explore.js/styles.css/explore.css changed). v37 was Phase 67's map workspace (stage + side panel layout, shared preview across all three basemaps, imagery ladder, Map-page state cue - app.js/explore.js/satellite-map.js/styles.css/explore.css/index.html/tx.html changed). v36 is main's Phase 71 whole-dollar card bids; v35 was reserved for this PR but is skipped so the cache name never moves backwards.
const SHELL = [
  "/",
  "/index.html",
  // Phase 63: tx.html/tx-counties.svg were never precached even though
  // tx.html is a full separate deployed page (same styles.css/app.js/
  // explore.js/satellite-map.js, different data) and app.js/explore.js both
  // fetch tx-counties.svg at runtime whenever PAGE_STATE is "TX". Without
  // these, a Texas user offline (or on a bad connection) had nothing correct
  // to fall back to - see the navigate handler below, which now picks
  // between the two shells instead of always handing back index.html.
  "/tx.html",
  "/tx-counties.svg",
  // 2026-09-30: Louisiana's page and parish basemap, for the same reason.
  "/la.html",
  "/la-parishes.svg",
  // 2026-09-30 (six-state expansion): each new state's page and county basemap.
  "/mi.html", "/mi-counties.svg",
  "/wy.html", "/wy-counties.svg",
  "/sc.html", "/sc-counties.svg",
  "/co.html", "/co-counties.svg",
  "/wi.html", "/wi-counties.svg",
  // 2026-10-04 (AVAILABLE expansion): MO / OK / PA / MN.
  "/mo.html", "/mo-counties.svg",
  "/ok.html", "/ok-counties.svg",
  "/pa.html", "/pa-counties.svg",
  "/mn.html", "/mn-counties.svg",
  // 2026-10-08 (Tennessee): the Shelby County Land Bank.
  "/tn.html", "/tn-counties.svg", "/az.html", "/az-counties.svg", "/al.html", "/al-counties.svg",
  "/styles.css",
  "/explore.css",
  "/identity.css",
  "/home.css",
  "/motion.css",
  "/app.js",
  "/boot.js",
  "/lang.js",   // lang-es.js is fetched only by readers of Spanish, and cached then
  "/supabase-loader.js",
  "/supabase-js.umd.js",
  "/explore.js",
  "/satellite-map.js",
  "/map-3d.js",
  "/parcel-boundary.js",
  "/experience-tactile.js", "/experience-tactile.css",
  "/experience-terrain.js", "/experience-terrain.css",
  "/experience-merged.js", "/experience-merged.css",
  "/buyers-guide.js", "/buyers-guide.css",
  "/deals.js", "/deals.css",   // admin deal sheet (2026-12-26), loaded on demand by app.js
  "/alert-words.js",           // alerts in your own words (2026-12-31), loaded on demand by app.js
  "/learn.js", "/learn.css", "/learn.json", "/learn-states.json",   // Learn page (2026-12-09; by state 2026-12-10), loaded on demand by app.js
  "/bid-sheet.js",
  "/walk-away.js",             // walk-away bid calculator (2027-01-02), loaded on demand by app.js
  "/property.css",
  "/config.js",
  "/fl-counties.svg",
  "/fl-cities.json",
  "/fl-zips.json",
  "/county-centroids.json",
  "/manifest.webmanifest",
  // Icon bytes changed (new logo) but the filenames didn't, and /icons/* is
  // served with a 7-day Cache-Control (see _headers) plus this worker's own
  // cache-first icon handling below - two layers that would otherwise keep
  // serving the old logo to anyone who'd already visited. The ?v=2 query
  // string makes this a new URL to both caches, so it's fetched fresh once,
  // then stays cache-first (fast) after that. Bump to v3/v4/etc next time
  // the icon files themselves change again.
  "/icons/icon-192.png?v=3",
  "/icons/icon-512.png?v=3"
];
const STATE_PAGES = SHELL.filter(u => /^\/[a-z]{2}\.html$/.test(u));

// Audit F70: Cloudflare Pages answers "/tx.html" with a 308 to "/tx" (and
// "/index.html" with one to "/"). cache.add() follows that redirect and
// stores a response flagged redirected=true, and Chromium refuses a
// redirected response for a navigation (net::ERR_FAILED) - so every offline
// fallback shell was unusable. Store (and serve) a fresh copy of the final
// response instead: same body, status and headers, redirected=false.
function unredirect(res) {
  if (!res || !res.redirected) return Promise.resolve(res);
  return res.blob().then(body => new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers }));
}
function precache(c, u) {
  return fetch(u, { redirect: "follow", cache: "reload" })
    .then(res => {
      if (!res || !res.ok) return;
      return unredirect(res).then(r => c.put(u, r));
    })
    .catch(() => {});
}


self.addEventListener("install", e => {
  e.waitUntil(
    caches.open(CACHE)
      // addAll is atomic - one 404 would reject the whole install, so add
      // individually and tolerate misses.
      .then(c => Promise.all(SHELL.map(u => precache(c, u))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);

  // Never touch Supabase or any cross-origin request.
  if (url.origin !== self.location.origin) return;

  // Video and captions go straight to the network (2026-12-16). Safari asks for
  // a video in byte ranges and refuses one answered by a service worker, and a
  // partial answer cannot be stored in the cache at all.
  if (req.headers.has("range") || req.destination === "video" || req.destination === "audio" || req.destination === "track" || url.pathname.startsWith("/media/")) return;

  // Navigations: try network first so a redeploy is picked up immediately,
  // fall back to the cached shell when offline.
  //
  // Phase 63: this used to hardcode "/index.html" as the offline fallback
  // for EVERY navigation, regardless of which page was actually requested -
  // a Texas user cold-starting offline (or on a bad connection) at /tx got
  // served the Florida shell instead, the wrong app entirely. Pick the
  // fallback from the requested path instead; tx.html is now precached
  // above so this fallback has the right shell to hand back.
  if (req.mode === "navigate") {
    // Every precached state page is its own offline shell (/tx, /la.html,
    // /mi ...); anything else falls back to the Florida shell.
    const m = /^\/([a-z]{2})(\.html)?\/?$/i.exec(url.pathname);
    const statePage = m ? `/${m[1].toLowerCase()}.html` : null;
    const fallbackPath = statePage && STATE_PAGES.includes(statePage) ? statePage : "/index.html";
    e.respondWith(
      fetch(req).catch(() => caches.match(fallbackPath).then(r => (r ? unredirect(r) : Response.error())))
    );
    return;
  }

  // Icons never change without a filename (or ?v=) change - cache-first is safe.
  if (/\.(png|ico|svg|webmanifest)$/i.test(url.pathname)) {
    e.respondWith(
      caches.match(req).then(hit => hit || fetch(req).then(res => {
        if (res && res.ok) { const c = res.clone(); caches.open(CACHE).then(x => x.put(req, c)); }
        return res;
      }))
    );
    return;
  }

  // Code (css/js): NETWORK FIRST. Cache-first here meant a deploy silently did
  // not reach anyone who already had the app open - the cached copy just kept
  // winning. Cache is now only a fallback for being offline.
  // no-cache: ask the server even when the browser still holds a copy, so the
  // page and its stylesheet always come from the same version (2026-12-16).
  e.respondWith(
    fetch(req, { cache: "no-cache" })
      .then(res => {
        if (res && res.ok) { const c = res.clone(); caches.open(CACHE).then(x => x.put(req, c)); }
        return res;
      })
      .catch(() => caches.match(req))
  );
});

// ---- push notifications (migration 054, supabase/functions/push-alerts) ----
// Every push shows a notification: the browsers require it, and one that
// cannot be read still says there is something in Alerts. The click opens
// Alerts and nothing else, whatever the message says.
const ALERTS_PATH = "/#/alerts";
function alertsPath(u) {
  try {
    const x = new URL(String(u), self.location.origin);
    if (x.origin === self.location.origin && /^\/([a-z]{2})?$/.test(x.pathname) && !x.search && x.hash === "#/alerts") return x.pathname + x.hash;
  } catch { /* not an address */ }
  return ALERTS_PATH;
}
self.addEventListener("push", e => {
  let m = null;
  try { m = e.data ? e.data.json() : null; } catch { m = null; }
  const text = (v, max) => (typeof v === "string" && v.trim() ? v.trim().slice(0, max) : "");
  m = m && typeof m === "object" ? m : {};
  e.waitUntil(self.registration.showNotification(text(m.title, 60) || "TAXACQ", {
    body: text(m.body, 160) || "You have new alerts.",
    tag: text(m.tag, 80) || "alerts",
    icon: "/icons/icon-192.png?v=3",
    badge: "/icons/badge-96.png",
    data: { url: alertsPath(m.url) }
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const path = alertsPath(e.notification.data && e.notification.data.url);
  e.waitUntil((async () => {
    const all = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    // A window showing the app itself (not a legal page or the admin area).
    const open = all.filter(c => /^\/(index|[a-z]{2})?(\.html)?$/.test(new URL(c.url).pathname));
    const win = open.find(c => c.focused) || open.find(c => c.visibilityState === "visible") || open[0];
    if (win) {
      try { const w = await win.focus(); (w || win).postMessage({ type: "tdw-open-alerts" }); return; } catch { /* open a new one */ }
    }
    await self.clients.openWindow(path);
  })());
});
// The browser replaced this device's push address. It is renewed here; the
// account learns the new one from the app (syncPushDevice), because only the
// app is signed in. Until it is opened again this device gets no push.
self.addEventListener("pushsubscriptionchange", e => {
  e.waitUntil((async () => {
    try {
      const key = e.oldSubscription && e.oldSubscription.options && e.oldSubscription.options.applicationServerKey;
      if (!e.newSubscription && key) await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    } catch { /* the app makes a new one when it is opened */ }
    const all = await self.clients.matchAll({ type: "window" });
    all.forEach(c => c.postMessage({ type: "tdw-push-changed" }));
  })());
});
