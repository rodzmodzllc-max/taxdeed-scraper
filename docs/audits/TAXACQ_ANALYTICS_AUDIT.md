# TAXACQ analytics audit — 2026-12-28

Read-only. Counts come from SELECT queries on production (Supabase `cqnnnvpbocafuvpzfbzu`) run on 2026-12-28 (UTC); tables are
live, so a figure can move by one or two rows between queries. No names or e-mail addresses are reported. Two campaign refs that
look like encoded company names are shown only as "encoded ref A/B".

## 1. What is tracked today

| Layer | Where | What it stores | Since | Who can read |
|---|---|---|---|---|
| Cloudflare Web Analytics | beacon `static.cloudflareinsights.com/beacon.min.js` in 440 HTML files (app, guides, listings, calendar, learn, legal) | page views, referrer, browser/device, country (Cloudflare side; no cookies) | before this audit | Cloudflare dashboard only — **not accessible to this audit** |
| `ref_visits` | `public/boot.js:9-47` → RPC `record_ref_visit` (anon) | `ref`, page path, time — only when the URL has `?ref=` (or `utm_source`/`utm_campaign`), once per ref+page per tab, only on taxacq.com / the Pages host | 2026-12-23 | admins |
| First-touch ref | `localStorage tdw_ref_v1` (browser only) | first `ref` this browser saw | 2026-11-30 | the browser |
| `signup_form_opens` | `public/app.js:4528-4531` → RPC `record_signup_open` (anon) | first-touch ref (or null), time — once per tab when "Create account" is shown | 2026-12-24 | admins |
| `profiles.first_ref` | `public/app.js:4534-4540` → RPC `set_my_first_ref` | first-touch ref copied onto a new account (first 2 days only) | 2026-12-24 (migration 071) | admins |
| `profiles` timestamps | `requested_at`, `approved_at`, `is_tester`, `is_admin` | registration and approval times; tester/admin flags | 2026-08-17 | admins |
| `product_events` | `public/app.js:18583-18603` `track()` (signed-in only; insert-own, admin read) | event name (24 allowed by `product_events_event_check`), state, ledger, property id, small props (< 2 KB) | 2026-11-09 | admins |
| Education tables | `learn_access_requests`, `learn_grants`, `learn_completions`, `learn_quiz_attempts`, `learn_certificates` | per-user class access and progress | migration 064+ | own rows / admins |
| Retention proxies | `saved_searches` (19), `user_alerts` (≈503), `push_devices` (0), `guide_notify_requests` (0), `company_listings` (0) | | | |
| Admin summaries | RPCs `admin_ref_funnel(p_weeks)`, `product_usage_summary(p_days)` | aggregates | | admins |

No Google Analytics, Tag Manager, Plausible or Umami. No IP address, cookie or fingerprint is stored by TAXACQ's own tables —
consistent with the Privacy Policy (https://taxacq.com/privacy).

## 2. Counts and the Dec 28 figures reconciled

### 2.1 `ref_visits` — 50 rows, 2026-12-23 → 2026-12-28 (6 days; denominator = all rows ever)

| Group (owner's label) | Refs included | Rows | What it really measures |
|---|---|---|---|
| "Calendar" | `calendar` → `/tx` (2), `/` (1), and 1 each on `/la /al /ok /mo /co /sc /az /tn /mn /wi /pa /mi` | **15** | **Internal clicks**: the calendar pages' own CTAs and app links carry `?ref=calendar` (`scripts/build_public_guides.py:1649,1687`; `tax-sale-calendar/tx.html:34,53`). These are calendar → app click-throughs, not visitors arriving from an outside calendar. 14 of 15 were on 2026-12-27. |
| "Directories / listings" | `listings` (4, all to `/`), `listings-ok` 2, `listings-mn` 2, `listings-fl`, `listings-calendar`, `listings-pa`, `listings-la`, `listings-sc`, `listings-tn`, `listings-mi` 1 each | **15** | **11 are internal clicks** from TAXACQ's own `/listings/*` pages (`scripts/build_public_listings_pages.py:61,111,127`, e.g. `listings/al.html:48`). The bare `listings` ref (4) has no generator in the repo — possibly an outside directory link; **unconfirmed**. |
| YouTube | `yt-story30` (4, to `/guides/mn/`), `yt-channel` (3, to `/`) | **7** | external |
| E-mail | `email-landinvestor` (2: `/tax-sale-calendar/`, `/listings/`), `email-reianyc` (1), `email-` (1, empty campaign suffix — malformed link) | **4** | external |
| Product Hunt | `producthunt` | **3** | external |
| Facebook | `fb-landinvest` (2), `fb-reel` (1) | **3** | external |
| Rest | `zz-test-visit` (1, test), encoded ref A (1, `/list-your-company`), encoded ref B (1, `/listings/`) | **3** | 1 test; 2 unknown campaign links |
| **Total** | | **50** | |

**Reconciliation.** The reported breakdown (15 + 15 + 7 + 4 + 3 + 3 = 47) plus "rest" (3) = 50, so the total matches the table
exactly; the apparent mismatch is that "rest" is 3 rows, of which only **1** is a labelled test — the other 2 are real but
unexplained campaign refs. The bigger correction is interpretive: **at most 21 of 50 rows are external arrivals**
(YouTube 7, e-mail 4, Product Hunt 3, Facebook 3, bare `listings` 4 if external) and **26 are internal click-throughs**
(calendar 15 + listings-* 11). Calendar and listings pages are working as funnels into the app, but they are not traffic sources
in this table. A side effect: an organic visitor who first clicks a calendar CTA gets `calendar` saved as their first-touch ref,
masking their true origin (`public/boot.js:47`).

### 2.2 `signup_form_opens` — 78 rows, 2026-12-24 → 2026-12-28

By day: 12-24: 7 · 12-25: 9 · 12-26: 23 · 12-27: 28 · 12-28: 11 (partial day).
By first-touch ref (77 rows at the earlier query): none 46 · `calendar` 13 · `listings` 3 · `yt-channel` 3 · `fb-landinvest` 3 ·
1 each `producthunt`, encoded ref B, `listings-sc`, `email-reianyc`, `listings-tn`, `email-`, `fb-reel`, encoded ref A, `listings-pa`.
Internal opens (owner, testers) cannot be separated — the table has no session flag.

### 2.3 Registrations — `profiles`

- 22 accounts since 2026-08-17: 1 admin, 7 testers, **14 external**. All approved (open access since 2026-11-22).
- By week of `requested_at`: 08-17: 1 · 09-28: 2 · 10-05: 1 · 11-30: 1 · 12-07: 5 · 12-14: 6 · 12-21: 6.
- Since sign-up-open tracking began (2026-12-24): **3 new accounts** (all external) vs **78 form opens** → ≈ 3.8 % open→account
  (upper-bound denominator; includes internal opens).
- `first_ref` is NULL on **22/22** accounts, including those 3 → **0 % of accounts attributed** (see master audit P3).
- Time to approval (irrelevant to access while open access is on): average 8.3 h (wk 12-07), 21.1 h (wk 12-14), 39.2 h (wk 12-21).

### 2.4 Product use — `product_events`, 2026-11-09 → 2026-12-28 (1,014 rows)

| Event | Rows | Distinct users |
|---|---|---|
| session_start | 403 | 22 |
| search_performed | 322 | 18 |
| property_viewed | 104 | 13 |
| state_selected | 40 | 10 |
| county_selected | 35 | 7 |
| alert_created | 28 | 9 |
| map_used | 26 | 4 |
| saved_search_created | 19 | 9 |
| acquisition_section_viewed | 14 | 3 |
| link_opened | 12 | 6 |
| property_saved | 8 | 4 |
| acquisition_source_opened | 2 | 2 |
| search_interpreted | 1 | 1 |

Allowed but **never recorded**: `property_watched`, `acquisition_instructions_opened`, `application_opened`,
`official_source_opened`, `export_performed`, `alert_opened`, `saved_search_opened`, `saved_search_updated`,
`county_dossier_opened`, `lesson_started`, `lesson_finished`.

**Internal vs external** (by `profiles.is_admin` / `is_tester`):

| Class | Accounts | Events | Share | Searched | Viewed a property | Opened an outside/official link |
|---|---|---|---|---|---|---|
| admin | 1 | 560 | 55 % | 1 | 1 | 1 |
| testers | 7 | 283 | 28 % | 5 | 3 | 1 |
| **external** | **14** | **171** | **17 %** | **12 of 14** | **9 of 14** | **5 of 14** |

All 14 external accounts were active in the last 30 days. Weekly active (session in the last 7 days): 4 accounts, of which 3 external.
`session_start.returning = true` on 374 of 403 sessions — mostly the admin and testers. Session refs seen: `zz-test-visit` (16 sessions,
1 account — internal), `fb-reel10` (2 sessions, 1 account), `listings-fl` (1), `listings-pa` (1).

### 2.5 Education

19 classes, 151 lessons; 1 grant (1 user), 1 access request, 0 completions, 0 quiz attempts, 0 certificates, 0 lesson events.

## 3. Internal and test traffic

| Source | How to recognise it | Size |
|---|---|---|
| Admin account | `profiles.is_admin` | 55 % of product events |
| Tester accounts | `profiles.is_tester` (7) | 28 % of product events |
| `zz-test-visit` ref | ref prefix `zz-` | 1 ref visit, 16 sessions |
| Calendar / listings CTAs | refs `calendar`, `listings-*` | 26 of 50 ref visits (internal navigation, not tests) |
| Owner/tester sign-up opens | not recognisable | unknown share of 78 |
| Preview hosts | `public/boot.js:31` already records only on taxacq.com and the Pages host | 0 |

## 4. The owner's funnel — tracked / partly / not tracked

| Step | Status | Evidence | Gap |
|---|---|---|---|
| Landing | **Partly** | Cloudflare beacon (all pages, dashboard only); `ref_visits` only with `?ref=` | No first-party landing count; Cloudflare totals not in admin |
| Guide visit | **Partly** | Cloudflare page views of `/guides/**`; `ref_visits` when ref present | Guide → sign-up links carry no ref (`scripts/build_public_guides.py:643,671`) |
| Calendar visit | **Partly** | Cloudflare page views; `ref=calendar` records calendar → app click-throughs | No count of calendar views in TAXACQ's own data |
| Search | **Tracked** | `search_performed` (signed-in) | Signed-out public pages have no search |
| Detail view | **Tracked** | `property_viewed` | — |
| Official-source click | **Partly** | `link_opened` (host + area), `acquisition_source_opened` (2 rows) | `official_source_opened` / `application_opened` defined but never fired |
| Registration started | **Tracked** | `signup_form_opens` | No internal-traffic flag |
| Registration completed | **Tracked** | `profiles.requested_at` | Attribution (`first_ref`) not landing |
| Approved | **Tracked but meaningless now** | `profiles.approved_at` | Open access makes everyone usable immediately |
| Class opened | **Not tracked** | — | No event for opening a class page or the locked card |
| Enrolment | **Partly** | `learn_access_requests`, `learn_grants` | Enrolment = admin grant today |
| Lesson start / complete | **Not tracked in practice** | `lesson_started`/`lesson_finished` wired (`public/app.js:9733`), 0 rows | Nobody can open a lesson |
| Quiz start / complete | **Partly** | `learn_quiz_attempts` (complete only) | No start event |
| Certificate | **Tracked** | `learn_certificates` | 0 rows |
| Return visit | **Partly** | `session_start.returning` (browser-level) | Not per-account day-level retention; admin/testers dominate |

## 5. Implementation plan (privacy-respecting, no new sensitive data)

Principles: no IP, no cookies, no fingerprinting, no third-party tracker; signed-out counts are path + ref + time only; signed-in
events stay in `product_events` under existing RLS; everything aggregated in admin views.

1. **Separate campaign refs from internal CTA tags** (S, frontend + generators). Change internal CTAs to a different parameter,
   e.g. `?via=calendar` / `?via=listings-fl`, recorded by the same RPC with a `via:` prefix in `page` or a new nullable column,
   and never written to `tdw_ref_v1`. External links keep `?ref=`. (New column → migration → owner yes; the prefix approach needs none.)
2. **Add refs to guide and learn sign-up links** (S): master audit F1/F2.
3. **Internal-traffic flag** (S): when an admin or tester signs in, set `localStorage tdw_internal=1`; `boot.js` and
   `recordSignupOpen()` skip recording when it is set. No data stored server-side.
4. **Fix first-touch on accounts** (S–M): reproduce on a preview host; ensure `saveFirstTouchRef()` runs after the profile row
   exists; add a test.
5. **Fire the missing events** (S): `official_source_opened` on official sale/list buttons, `application_opened` on application
   links, `class_opened` (needs adding to the CHECK list — migration, owner yes) on `/learn/` class cards (signed-in only),
   `quiz_started` (same). Lesson events will start once classes open (master audit P1).
6. **Signed-out page counts without Cloudflare** (optional, M): a `page_counts(day, path_group, n)` table incremented by an anon
   RPC with a per-path daily upsert (no per-visit rows, nothing personal), throttled as in security S4. Only if Cloudflare
   numbers cannot be pulled (step 7).
7. **Pull Cloudflare Web Analytics** (M): the Cloudflare GraphQL Analytics API with a read-only API token stored as an
   edge-function secret; a scheduled job writes daily totals per path group into an admin-only table. Needs the owner to create
   the token (account access).
8. **Throttle the anon RPCs** before publicising links widely (security S4).

## 6. Admin growth dashboard — spec

Location: existing `admin.html` / `public/admin.js`, a new "Growth" tab, admins only (all data through `is_admin()`-checked RPCs).
Default range: last 28 days with week-over-week change; filter "exclude admin + testers" **on by default**.

1. **Traffic** — Cloudflare visits/page views by path group (home, guides, calendar, listings, learn, state app pages, legal);
   top referrer hosts. Source: step 7.
2. **Campaigns** — `ref_visits` by ref family (`yt-*`, `fb-*`, `email-*`, `producthunt`, other), external only; landing page per
   ref; internal CTA click-throughs shown separately (calendar → app, listings → app).
3. **Funnel** (counts and step conversion): visits → sign-up form opens → accounts created → first search → first property view →
   first official-source click → returned within 7 days. Per first-touch ref when attribution works.
4. **Activation and retention** — weekly active accounts (external), accounts with ≥ 2 active days, saved searches / alerts per
   account, D7 and D28 return.
5. **States** — searches, property views and official-source clicks by state (from `product_events.state`), next to active
   inventory per state (`properties`), to show demand vs supply.
6. **Education** — class cards opened, access requests, grants, lessons started/finished, quizzes attempted/passed, certificates;
   per class.
7. **Calendar** — calendar page views (Cloudflare), calendar → app click-throughs by state, sign-ups with first touch `calendar`.
8. **Data health strip** — active rows per state, rows not seen in 7 days, past-sale-still-active count (must be 0).

Every tile shows its denominator and date range, and states whether internal traffic is included.
