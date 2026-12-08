# Customer monitoring: watch, saved searches, alerts, analytics

Customer-value sprint, 2026-10-01. This covers the WATCH → RECEIVE CHANGES half
of the product workflow:

DISCOVER → EVALUATE → VERIFY → ACQUIRE → WATCH → RECEIVE CHANGES.

Every signal here is deterministic, and every one is a field the row carries
changing.

- Nothing infers a sale, a bidder, a redemption or an outcome.
- A row leaving a source list is reported as **removed / no longer listed**.
  That is never a sale and never a result.
- A result appears only when the source published one (`result_published`).

## 1. Migration 024 (written, live-tested, NOT applied)

`scripts/migrations/024_customer_monitoring_foundation.sql` is additive only.
`tests/python/test_migration_024_monitoring.py` applies it twice to a scratch
cluster, and checks:

- own-row isolation;
- pending-account and anon denial;
- that alerts can be written only by the service role;
- that analytics are insert-own and admin-read.

**Applying it to production was declined in this sprint, so it is not
applied.** Every feature below feature-detects the tables and degrades
honestly.

| Object | Purpose | Client access |
|---|---|---|
| `get_properties()` | ORDER BY gains an `id` tie-break | unchanged |
| `count_properties()` | row count per state (+ ledger) | approved users |
| `property_change_snapshots` | last snapshot per row | service role only |
| `property_change_events` | detected changes | approved read |
| `source_observation_runs` | per-source observed / added / changed / closed / reactivated | approved read |
| `saved_searches`, `alert_preferences` | per user | own rows + RESTRICTIVE `is_approved()` |
| `user_alerts` | per user | read own rows; only `read_at` is updatable |
| `product_events` | analytics; event vocabulary is a CHECK list | insert own; admins read via `product_usage_summary()` |

## 2. Paged property loading (live now, no migration)

PostgREST's `max-rows` (1,000) also applies to RPC results. Before this sprint,
`get_properties(p_state)` returned at most 1,000 rows, so Florida (4,036 rows)
and Louisiana (10,334) were silently truncated in the browser.

`fetchProperties()` now pages each ledger with `p_ledger_type` + `p_limit` +
`p_offset`. Within one state and ledger, `(county, case_no)` is unique in
production (verified with a read-only query on 2026-10-01), so the existing
ORDER BY is already deterministic. 024's `id` tie-break makes that explicit.

## 3. Change detection (`scripts/detect_property_changes.py`)

It runs after every sync: deeds, certificates, laft for FL / LA / TX, and the
expansion matrix. Every step is `continue-on-error`.

- **First run is a baseline.** It emits no events.
- **Mapping, field to kind:**

  | Fields | Kind |
  |---|---|
  | status / inventory status | `removed`, `reactivated` or `status_changed` |
  | `sale_date` | `sale_date_changed` |
  | opening bid | `opening_bid_changed` |
  | `purchase_path_type`, purchase URL | `acquisition_path_changed` |
  | evidence URL, observed-on date | `acquisition_evidence_changed` |
  | `source_id`, `list_url`, publication | `source_changed` |
  | assessed, taxable, acreage, land use, flood, coordinates, imagery, legal | `field_changed` |
  | result fields, newly set | `result_published` |

- **Alerts:**
  - Watchers come from `bid_list`.
  - Saved searches fire on `new_listing` and `reactivated` when their
    criteria match.
  - `alert_preferences` opt-outs are honoured.
  - Coordinate and imagery changes are events only, never alerts.
- **Without 024:** snapshots go to the job's cache
  (`out/.harvest_cache/change_snapshots_*.json`, restored by `actions/cache`).
  The only output is a count file, `out/public/change-detection-*.json`. The
  database is not written.

## 4. Saved searches

The criteria vocabulary is `scripts/saved_search_match.py` `CRITERIA_KEYS`:

- ledger and counties;
- acreage, assessed, taxable and opening-bid ranges;
- sale date range;
- active only;
- land use;
- acquisition path verified / not;
- imagery has / none;
- read from the source within N days.

An unknown value never satisfies a range. `savedSearchMatches()` in app.js is
the second implementation. `tests/python/fixtures/saved_search_cases.json` pins
both, and `run_test.mjs` runs those cases in the browser.

The **Saved searches** button (List toolbar) saves the current filters. Each
search shows matching / **new** / **changed** / **no longer matching** counts
since it was last marked seen:

- "changed" compares a per-row fingerprint stored in this browser;
- "no longer matching" says "not a sale".

Storage:

- With 024: the account.
- Without it: this browser, and the page says so. Alerts for saved searches
  need the server tables.

## 5. Alerts

The account menu has **Alerts** with an unread count. The modal carries:

- **Notifications:** what the person is told about, and where (next section).
- **Watch a county** (a parish in Louisiana): the picker below.

### Notifications: the person chooses (2026-12-08)

A small table in Alerts: one row per type, one column per place.

| Type | Written by | Where |
|---|---|---|
| New listings in my counties and saved searches | `saved_search_new_match` | app, e-mail, push |
| Changes to properties on my watchlist | the five `watched_*` kinds | app, e-mail, push |

- Favourites are not watched by the detector, so the row says "watchlist".
- A type turned off in the app is never written, so its e-mail and push go off with
  it. The database does the same (`stamp_alert_email_choices`, and 054's trigger).
- E-mail and push are off until the person turns them on. A column appears only when
  that switch (below) offers it to this person.
- E-mail: once a day or once a week (Monday). One grouped e-mail with "New listings"
  and "Changes on your watchlist" apart. All types off means no e-mail; the
  unsubscribe link turns off both.
- Account e-mails (sign-up, approval, password) are separate.

Code: `notifyHtml()` and `pushState()` in `app.js`. Test: `tests/audit/notifications.mjs`.

### Watch a county (2026-12-07)

A small dialog: state, one or more counties, and the kind (Auctions, Available,
Liens & Certificates). Saving makes one ordinary saved search per kind
(`{ledger, counties, available_only}`), so matching, alerts and e-mail need
nothing new. `openWatchPicker()` in `app.js`; test `tests/audit/watch-picker.mjs`.

- **Offered once** to an account with no saved search: after the welcome on a
  first visit, otherwise when nothing else is open. Closing it in any way counts
  as an answer. The account remembers it (`user_metadata.watch_asked_at`), and so
  does the browser.
- **Always there:** account menu and Alerts.
- It names what TAXACQ does not read yet (`county-intelligence.json`), so nobody
  waits for a list that does not exist.
- **It asks "How should we tell you about new listings?"** (2026-12-08): e-mail and
  push on this device, right after saving, so nobody has to find Alerts first. Someone
  who already watches places gets the question on top of the form. Each choice appears
  only when it is offered to that person, is never ticked for them, and counts at once;
  it is the same setting as the first row in Alerts (`watchTellHtml()`,
  `setPushChoice()`). With neither offered, the dialog says they show up in Alerts.
- A search saved for another state gets its starting point when that state's page
  is first opened (`ssSetStart()`), so old listings are not called new.

### Alert e-mails (2026-12-07; written, NOT switched on)

- **What:** the `user_alerts` rows that `scripts/detect_property_changes.py` already
  writes. Nothing matches twice.
- **Who, when and which listings:** decided in the database by migration 053
  (`claim_saved_search_emails`); its header states the rules. Alerts from before the
  person turned a type on are never sent.
- **Sender:** `supabase/functions/saved-search-email`, deployed without JWT
  verification because the unsubscribe link works signed out. No request can
  choose a recipient. Logic: `_shared/saved_search_email_core.js`.
- **Schedule:** `.github/workflows/saved-search-email.yml`.

### Push notifications (2026-12-08; written, NOT switched on)

Web Push straight to the browser makers' own push services: no third-party service,
no secret to set, no cost. Migration 054 (needs 053), function `push-alerts`, logic in
`_shared/push_core.js`, schedule `.github/workflows/push-alerts.yml`, `push` and
`notificationclick` in `sw.js`.

- **Keys:** the first real run of the function makes the key pair and stores it in
  `push_keys`, which only the service role reads. The app gets the public half.
  Never replace it: every device would have to turn push on again.
- **Devices:** `push_devices`, one row per device, at most 10 a person (an eleventh
  replaces the one not seen for longest). Only known push services are accepted, in
  the database and again in the sender. A device the service reports as gone is removed.
- **When:** one grouped push a person a run, two a day, three hours apart, only between
  8 AM and 9 PM US Eastern. Only unread alerts, at most 36 hours old.
- **Text:** counts and places. Never an address, an amount or a name.
- **In the app:** the browser's question comes only after a tap. iPhone and iPad need
  TAXACQ on the home screen (iOS 16.4 or newer), and Alerts says so. Choosing Sign out
  takes the device off; the automatic sign-out after inactivity does not.

### The two switches

In the database: `public.app_settings`, keys `saved_search_email` and `push_alerts`.

| `value` | Who gets them | Who sees the column in Alerts |
|---|---|---|
| `{"mode":"off"}`, no row, or anything else | nobody | nobody |
| `{"mode":"test"}` | administrators who turned it on | administrators |
| `{"mode":"on"}` | everybody who turned it on | every admitted account |

- The claim functions read their switch on every call, so the senders cannot go
  around it. Customers cannot read or change `app_settings`.
- Administrators change them in the admin area (People): "Alert e-mails" and "Push
  notifications". They work independently of each other.
- Both workflows always run. Until the function is deployed and the migration is
  applied they end green with a warning.

To switch on, in this order:

1. **Owner:** approves sending, and confirms the postal address printed in the e-mail
   (`GUIDE_NOTIFY.address` in `_shared/guide_notify_core.js`).
2. **Owner:** merges. Check that `https://taxacq.com/alerts/search-emails-off` opens.
3. **Whoever runs migrations:** applies `053_saved_search_emails.sql`, then
   `054_push_alerts.sql`. Both modes are off.
4. **Whoever deploys functions:** deploys `saved-search-email` and `push-alerts` with
   JWT verification OFF, each with its `_shared` files. `RESEND_API_KEY` is already set
   for guide-notify; push needs no secret.
5. Runs both workflows by hand with "Count only" ticked: `"sending":"off"`, zero people.
6. Runs "Push alerts" once with the box cleared while push is still off. It makes the
   key pair and sends nothing. Without it the Push column never appears.
7. **An administrator:** sets both modes to **test**, then on their own phone installs
   TAXACQ, signs in, opens Alerts and turns on e-mail and push, with a saved search in
   a busy county. After the next new alert, do not open it in the app first (a read
   alert is not pushed). Run "Push alerts" with the box cleared between 8 AM and 9 PM
   Eastern: the notification arrives, shows counts and places only, and a tap opens
   Alerts. Run the e-mail workflow the same way, read the e-mail and use its
   unsubscribe link. Then sign out: no more push on that phone.
8. **An administrator:** sets each mode to **on**, one at a time if preferred.

To stop: set the mode to **off**. A call already under way finishes what it claimed
(at most 25 e-mails, or 50 people's pushes); nothing more is claimed.

Without 024 the modal says alerts are not enabled. Watchlist changes are still
compared in the browser (the existing snapshot, now also comparing:
acquisition path, last verified, source listing, assessed, taxable, acreage,
land use, flood zone).

## 6. Property page: Watch & changes

A section on every property page (nav pill "Watch") shows:

- the watch status;
- what is monitored;
- the alert state;
- the server change history (`property_change_events`), or "not enabled on
  this deployment yet".

## 7. Filters and exports

**Filters.** Cross-ledger filters were added:

- taxable value min;
- imagery;
- acquisition path verified / not yet verified;
- watch status;
- read from the source in the last 1 / 7 / 30 days;
- sale-date range.

**Exports.** The Available export gains these columns:

- Acquisition Status;
- Acquisition Last Verified;
- Imagery On File;
- Days Since Last Read.

The Auction export gains:

- Taxable Value;
- Latitude / Longitude;
- Imagery On File;
- Last Read From Source.

No governance or internal field is exported.

## 8. Analytics

`track()` in app.js records the 14 events in 024's CHECK list. It sends no
search text, no address and no free text. `search_performed` carries only the
number of active filter groups and whether a search text exists.

Events fired before the monitoring probe answers wait in a small queue.
`session_start` fires once per page load. The admin area shows a usage card
from `product_usage_summary(30)`.

## 9. Imagery priority (`scripts/enrich_property_photos_naip.py`)

Tiers, in order:

1. Available;
2. active auctions;
3. closed auctions.

**Certificates get no new imagery.** Existing images are kept, never deleted.
`out/public/imagery-priority.json` reports outstanding / attempted / stored /
no coverage / failed / deferred per tier. Deferred rows stay unchecked.

The 950 MB storage budget still fails closed. The bucket held 967.5 MB at the
start of this sprint, so **no image can be uploaded** until storage is freed
or the plan changes. That is the owner's decision.
