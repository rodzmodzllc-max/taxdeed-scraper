# Navigation model (unified, 2026-09-30)

Four primary destinations, three ledgers inside them. Frontend only; the
backend ledger classification (`harvesters/ledgers`, `properties.source`)
is the one definition the List and the Map both read.

## Destinations

| Destination | Hash | What it is |
|---|---|---|
| Dashboard | `#/dashboard` | the operating view (`renderDashboard()` / `dashboardOps()`) |
| List | `#/auctions`, `#/lands`, `#/certificates` (`#/list` = current ledger); `#/<slug>/<pid>` reopens a property | the property workspace; the ledger selector is `#ledgerTabs` (the state is the header's `#stateSelect`) |
| Map | `#/map[?ledger=..&county=..&q=..&watch=1]`; legacy `#map` is rewritten to `#/map` | the geographic workspace; ledger pills (`All Ledgers` + the three ledgers), county select scoped to state + ledger |
| Watchlist | `#/watchlist` | the watchlist layer over whichever page is open |

The rail (`.nav-list`) and the phone bottom bar (`#navBottom`) carry exactly
these four entries (`data-page`), identical on `index.html` and `tx.html`.
`showPage()` routes them; `routeFromHash()` reads a hash; `syncPageHash()`
writes the current page's hash with `replaceState` only (page moves never
enter the Android-back stack, `BACK_LAYERS`). A self-initiated back (closing
a layer with its own ✕) restores the URL the layer was opened over; the
hashchange that traversal fires is skipped (`suppressHashRoute`) and the
page that is showing rewrites its own hash.

## State (global context)

There is one state selector: `#stateSelect`, in the shared header beside the account badge. It is on every destination and on the phone as well as the desktop. It is not a bottom-bar item.

- Its options are `STATE_META` in `app.js`, the one table of states that have a page, a basemap and production data. A Python test pins its keys to `harvesters/governance/states.PRODUCTION_STATES`, so a state appears only once it is activated on the backend.
- **The selected state is the page:** `index.html` is FL and `tx.html` is TX.
  - Its value is `PAGE_STATE`, the one state variable the whole app reads.
  - Each page loads only its own state's rows through `get_properties(p_state: PAGE_STATE)`. Dashboard, List, Map and Watchlist therefore all show the selected state's data, not a relabelled copy.
  - The state is in the URL, so a refresh or a shared link keeps it, and nothing else stores a second copy.
- **Choosing a state** navigates to that state's page and carries the current route along (`stateSwitchHref()`):
  - page, ledger, and the map's ledger / county / search all come along;
  - a county the new state lacks falls back to "All Counties";
  - a property id is dropped, because a property belongs to one state. A property deep link (`tx.html#/auctions/<id>`) opens in its own state's context.
- The List's former FL/TX tabs, the Map's state select and the Map context line's "State:" badge were removed. State shown as property metadata (cards, sources) is unchanged.
- The watchlist is one list per account. It shows the selected state's items and names how many saved items are elsewhere; switching state never removes anything.

## Ledger

One selector per workspace: `#ledgerTabs` on the List (`setLedger()`), the
`#mapLedgerPills` on the Map (`mapFilter.ledger`). `All Ledgers` on the Map
is a real aggregation (`computeMapRows()` filters `ALL` by `p.source`, the
backend column, and "all" keeps every ledger); the counts on the bubbles,
in the county select and in the side panel are the selected ledger's. The
county select lists only counties with inventory in the selected state and
ledger, with that ledger's count (`mapCountyCandidates()`). Texas's third
slot keeps its existing name (Redeemable Deeds, `ledgerCopy()`); no Texas
certificate ledger is invented.

## Dashboard

Tiles: one per ledger (active count, counties; opens the List on that
ledger) plus counties with inventory. Panels: Needs attention (auctions in
the next 7 days, watchlist rows no longer listed, Available rows not read
in 14+ days, sources unavailable / in back-off), Recent (first-recorded and
read-from-source counts per ledger, "not tracked" where the pipeline holds
no such date), Verified purchase paths (typed from evidence vs not yet
verified, by type), By County, By Ledger, Upcoming Auctions, Data sources,
per-county freshness, Watchlist changes. Every figure is a count over data
the app already loaded; no score, trend or estimate.

## Watchlist

`openBidList()` is the destination: its nav entry is lit while open, the
hash is `#/watchlist`, and the same parcel watched in two ledgers renders
one card with the other ledger's record folded underneath
(`relatedRecordsFor()`, exact state / county / parcel match).

## Compatibility

`#map`, `#/auctions`, `#/lands`, `#/certificates`, `#/<slug>/<pid>` all
keep working; `showPage("auctions")` is accepted as `list`. `#pageAuctions`
was renamed `#pageList`.

## Simpler app (2026-12-08)

The owner found the features scattered and unexplained. No feature or data was
removed; they were put in fewer places and explained.

- **Saved** (`#/saved`, `renderSavedPage()`): the one page for Watchlist,
  Favorites, My Research, Watch a county, Saved searches and Alerts. It is in
  the phone bar and the desktop header, and stays lit on Watchlist and
  My Research.
- **How TAXACQ works** (`#/help`, `renderHelpPage()`, topics in
  `helpTopics()`): every feature in plain words, with a button that opens it.
  A new feature needs a topic here.
- **Account menu:** Home, Saved, Alerts, Counties, Buyer's Guide, How TAXACQ
  works. Profile, password, billing, theme and account deletion fold under
  **Settings** (`#acctSettings`).
- **"How this page works"** (`#pageHow`, `pageHowLines()`): one folded line per
  page, not on Map, Saved or Help. Hidden with `tdw_pagehow_hidden`, brought
  back from Help.
- **Counties** is the new name of County Intelligence. It opens on the places
  that have listings; "All" is beside it.
- **Property contents** have at most seven buttons (`detailNavGroups()`).
  `data-target` is the first section, `data-covers` every section it stands for.
- **Price slider** (`bidStops()`): the handles stand on a list of amounts with
  small steps at the low end, and liens have their own smaller list. A handle's
  DOM value is its place in that list. The boxes and the filter keep exact dollars.
- **Has a price** (`#hasPriceOnly`, `state.hasPrice`): leaves out listings with
  no published amount, on every list. A saved search stores it as `bid_min: 0`.
- **Sale days on a phone**: one low row; a day's counties open on a tap.
- **One help line**: the Buyer's Guide link of a list is inside "How this page
  works", not under the title.
- **Few filters** (`installFewFilters()`, `retiredFilterIds()`): the panel shows
  price, favorites, size, buying steps or sale dates, kind and county. The other
  controls are in the page but hidden; one that a saved search or a typed
  question sets shows as a removable chip. `localStorage tdw_all_filters=1`
  shows them all (support, and `tests/run_test.mjs`).
- **Sort** offers only what fits the list (`sortChoices()`).
- **Less before the first listing:** "About this list" and the source status
  share one line. The county page folds how complete the records are.

## The company directory (2026-12-08, migration 055)

Free listings for companies that help a buyer finish. No payment, price or ad
code exists.

1. `/list-your-company` (root `list-your-company.html`, generated by `scripts/build_public_guides.py` since 2026-12-14; `public/list-your-company.css`, `.js`) is a
   plain form. It works without script.
2. `supabase/functions/company-listing` checks it and stores one **pending** row
   (`_shared/company_listing_core.js`: honeypot, 5 an hour per e-mail, 60 an hour
   in all). It sends no e-mail. It never reads a status or a sponsored mark.
3. Admin, Needs attention, "Companies waiting for review": approve, decline,
   remove. Remove deletes the row. Approved ones can be taken down.
4. `listedCompaniesHtml()` shows the approved ones for the state and county in
   their own group, "Companies that listed themselves", under the official lists.

- No client role has a grant on `company_listings`. Everyone reads through
  `company_listings_for(state)`, which has no contact e-mail. Never add a table
  grant: `authenticated` is every customer.
- `sponsored` is false unless the service role sets it. The page then says
  "Sponsored" and that the company pays.
- To switch it on: apply migration 055, deploy `company-listing` **without** JWT
  verification, then publish the site. Before the migration the group, the link
  under it and the admin box are not shown, but the footer link and the form page
  are, so do not publish the site first.

## Who can help you finish (2026-12-08)

`closingHelpHtml(p)` is on every property page (guided and full) and every
county page: a title company, a real-estate attorney and a land surveyor (not
for a lien), with what each does and what to ask.

- `data/closing_help_links.csv` → `scripts/build_closing_help.py` →
  `public/closing-help.json`: the official register or bar page per state. Steps
  only for a page that was read. To add a state, add its three roles.
- `scripts/build_title_agencies_tx.py` → `public/title-agencies-tx.json`: the
  Texas Department of Insurance's open data names the title agencies licensed
  per county. Run it by hand to refresh; the page shows the date.
- Order is mechanical (Texas address, then fewest counties served, then A to Z)
  and the page says so. Never rate, recommend or take payment without changing
  the sentence that says we do not.
- **Florida and Louisiana** offer downloadable files too, not used: Florida's
  site terms ask for permission to republish, and Louisiana's were not readable.
