# TAXACQ master audit — 2026-12-28

Read-only audit of the repository (branch `sprint/audit-2026-12-28`, from `origin/main` at `d3753791`), the production
database (Supabase project `cqnnnvpbocafuvpzfbzu`, SELECT-only queries) and the live site (https://taxacq.com, loaded
signed-out in a browser at desktop width and at 375 px). Nothing was written, deployed, committed or submitted.
No owner names, parcel numbers or real addresses appear here; only counts, file paths and database object names.

Companion reports: the security report (private, not in this repository), [`TAXACQ_ANALYTICS_AUDIT.md`](TAXACQ_ANALYTICS_AUDIT.md).
Earlier work reused, not repeated: `docs/review/audit-2026-10-28.md` (148 data findings),
`docs/legal/pre-sale-blockers.md`, `docs/phase-15-customer-surface-security-audit.md`, `docs/mobile-ux-audit-2026-10-23.md`,
`docs/review/dead-links-2026-12-14.md`, `docs/learn.md`.

Severity scale: **Critical** (blocks the business goal or exposes users now), **High**, **Medium**, **Low**.
Effort: **S** (< half a day), **M** (1–3 days), **L** (a week or more).
"Approval" = whether the owner must say yes first, and why.

---

## 0. Baseline, verified 2026-12-28

| Measure | Value | Evidence |
|---|---|---|
| Property rows | 116,695 total; **94,293 active**, 21,912 closed, 426 sold, 56 not found, 8 dropped | `properties` grouped by `status` |
| States with rows | 16 (AL AZ CO FL LA MI MN MO OK PA SC TN TX WI WY); **14 with active rows** — all 253 WY rows are `closed` | `properties` by `state`,`status` |
| Ledgers (all statuses) | buy/Available 89,585 · auctions 17,883 · lien 10,428 (approx. by sum of state rows) | `properties` by `ledger_type` |
| Freshness | every active state last seen 2026-12-27/28; 327 active rows not seen for 7+ days (FL 236, MI 54, TX 33), 4 for 30+ days (FL) | `properties.last_seen_at` |
| Active rows with no `purchase_amount` | 77,059 of 94,293 (82 %) — AL 15,918/15,918, LA 4,790/4,790, MI 30,663/31,670, TX 5,163/5,194, FL 3,608/3,771 | `properties.purchase_amount` |
| Auction rows still `active` after their sale date | 16 (Wisconsin, Dane County; sale dates 2022-10-25 … 2026-10-06) — the 2026-10-28 audit item B21, still open for WI | `properties` where `ledger_type='auctions' and sale_date < current_date` |
| Accounts | 22 profiles: 1 admin, 7 testers, **14 external**; all 22 `approved` | `profiles` |
| Open access | `app_settings.open_access.enabled = true` ("Free period", 2026-11-22) — every signed-in account passes `is_approved()` | `app_settings`, `public.open_access()` |
| Classes | 19 courses, 151 lessons (`learn_content`), 138 video rows, 131 quiz questions | `learn_courses`, `learn_content`, `learn_videos`, `learn_quiz_questions` |
| Class use | **1** course grant (1 user), 1 access request, **0** completions, **0** quiz attempts, **0** certificates | `learn_grants`, `learn_access_requests`, `learn_completions`, `learn_quiz_attempts`, `learn_certificates` |
| Public sale calendar | 84 sale days in 38 counties (page states "checked Mon, Dec 28, 2026") | https://taxacq.com/tax-sale-calendar/ |
| Sitemap | 409 URLs, all return 200 | `/sitemap.xml`, fetched and every URL requested |

The owner's "15 states" is correct for **guide/app coverage with live inventory (14) plus Wyoming (guide only, no active rows)**.
"~94,300 active listings", "19 classes" and "151 lessons" match the database exactly.

---

## 1. What works (verified)

| # | Item | Evidence |
|---|---|---|
| W1 | All 409 sitemap URLs return 200; the custom 404 page works (`/nonexistent-xyz` → 404 "Page not found — TAXACQ"). Of the internal links sampled from those pages, only Cloudflare's `/cdn-cgi/l/email-protection` placeholder 404s (expected, decoded by JS). | live fetch of every sitemap URL |
| W2 | Customer-facing branding is TAXACQ everywhere. "TaxDeed-Scraper" appears only in code comments (`public/sw.js:217`), admin-only repository links (`public/admin.js:802,1899-1900`), an internal job id (`config.js:154`) and an edge-function comment (`supabase/functions/_shared/admin_run_job_core.js:15`). No HTML title, manifest (`manifest.webmanifest:2-3`) or visible text uses it. | grep over all `.html/.js/.json/.webmanifest/.xml` outside `docs/ tests/ scripts/` |
| W3 | Approval messaging is now consistent with open access: sign-up card, guides, About, Learn all say "Free to use today, no approval wait. No card needed." (`public/app.js:23647`, `:4970`; `/guides/`, `/guides/about`, `/guides/start`). The "awaiting approval" screen is only written when an account is not open (`public/app.js:23627-23629`) and is unreachable while `open_access` is on. The earlier inconsistency is resolved. | live pages; code |
| W4 | Terms of Service no longer describe a paid plan that does not exist: §3 "The Service is free to use. No paid plan is on sale…", §4 "While the Service is free there is no subscription to cancel". The contact e-mail renders correctly (Cloudflare e-mail decoding works under the CSP). | https://taxacq.com/terms |
| W5 | Nine legal pages are linked from every footer: Terms, Privacy, Acceptable Use, Source & research disclaimer, Data sources, Education disclaimer, Listings & partners, Copyright, Accessibility. Privacy accurately discloses Cloudflare Web Analytics (no cookies), the `?ref=` tag recording (tag, path, time only), sub-processors, and in-app account deletion. | live pages |
| W6 | Mobile at 375 px: home (sign-in), calendar, guides render with no horizontal page scroll (`scrollWidth = 375`). The only elements wider than the viewport on `/` are the deliberately moving property-card track (`.ap-track`), clipped by design. | browser, mobile preset |
| W7 | Tax-sale calendar is live, current (checked the same day), mobile-friendly, and each row links the official sale page and the county guide; past sales drop off. | https://taxacq.com/tax-sale-calendar/ |
| W8 | Daily freshness: every active state was last read 2026-12-27 or 2026-12-28. | `properties.last_seen_at` |
| W9 | Row-level security is on for every application table, the "approved only" policies are RESTRICTIVE (so they AND with the per-user policies, not OR), and every `admin_*` function checks `is_admin()` internally. Details in the security report. | `pg_policies`, `pg_proc` |
| W10 | Signed-in product analytics (`product_events`) and signed-out campaign tracking (`ref_visits`, `signup_form_opens`) exist and are privacy-preserving (no IP, no cookie). | analytics report |
| W11 | Four free public tutorials (Available / Auctions / Liens & Certificates / How to use TAXACQ, 12 pages under `/learn/`) plus short videos. | https://taxacq.com/learn/ |
| W12 | Guide-page and company-listing forms have honeypots, field validation and per-e-mail limits (`supabase/functions/_shared/guide_notify_core.js:37-106`, `company_listing_core.js:12-77`). | code |

---

## 2. Partially implemented

| # | Finding | Sev. | Business impact | Technical impact | Evidence | Recommended fix | Effort | Approval |
|---|---|---|---|---|---|---|---|---|
| P1 | **Classes exist but almost no one can open them.** 19 classes / 151 lessons are readable only with a per-user `learn_grants` row; there is exactly 1 grant. Every class shows "Locked" with "Request access" (19 "Locked" labels on `/learn/`). 0 completions, 0 quiz attempts, 0 certificates. | **Critical** | Education goal (enrol → complete → certificate) is at zero; the biggest asset built this quarter is unused. | RLS `learn_content: admin or granted`, `learn_quizzes`, `learn_videos` same; `public.learn_can_read()` | `learn_grants` = 1 row; `/learn/` live; `docs/learn.md:15-32` | Owner decision: open the introductory class (or all) to every signed-in account during the free period — e.g. one admin action `admin_learn_grant(user,'ALL')` at sign-up, or a policy that treats `open_access()` as a grant for a named beginner course. Until decided, at least auto-approve "Request access" for the first class. | S (policy) / M (UI copy) | **Yes** — changes who can read paid-intended content and touches production DB policy. |
| P2 | Product events are defined for lessons (`lesson_started`, `lesson_finished`), source clicks (`official_source_opened`, `application_opened`), exports, dossiers and watchlist, but **0 rows** exist for any of them; only 13 of 24 allowed event names have ever fired. | High | Owner cannot see education use or official-source clicks, the two core value moments. | `product_events_event_check` allows 24 names; `public/app.js:9733` (lessons), `:18581` (`link_opened` used instead of `official_source_opened`) | `product_events` grouped by `event` | See analytics report §4: fire `official_source_opened` on the acquisition/official-link buttons; lessons can't fire because nobody can open one (P1). | S | No (frontend), unless a new event name needs a migration. |
| P3 | Signup attribution: `profiles.first_ref` is NULL for **all 22** accounts, including the 3 created since migration 071 (2026-12-24). | High | Cannot say which channel produced a registered user. | `public/app.js:4534-4540` `saveFirstTouchRef()`; `public.set_my_first_ref()` (2-day window, first ref only) | `profiles.first_ref` all null; `session_start` events carry refs (`fb-reel10`, `listings-fl`, `listings-pa`) but none landed on profiles | Investigate with a test account on a preview host (the function only runs on `ME` after session start; check that the RPC is not refused and that the account-age window is met); add a test in `tests/run_test.mjs` pinning the call. | S–M | No (code); test on non-production. |
| P4 | Guide and Learn sign-up links carry **no ref**: `/?signup=1` from `scripts/build_public_guides.py:643` and `:671` (all ~400 guide pages) and from every `learn/*.html` (12 files). Calendar (`?ref=calendar`, `scripts/build_public_guides.py:1649`) and listings pages (`scripts/build_public_listings_pages.py:61,111,127`) do. | Medium | The guides are the largest SEO surface; their sign-ups are invisible. | generator strings | grep | Add `&ref=guide-<state>` / `&ref=learn` (safe-to-fix list, item F1/F2). | S | No |
| P5 | Property detail labelling: the record shows a "Source record" row with "Published by …" (`public/app.js:12754`), imagery basis captions (`:2349-2555`), amount-basis labels (`AVAILABLE_BASIS_LABELS`, `:11283`) and full provenance via `get_property_provenance` (`:13447-13456`). A uniform visible legend distinguishing **official source / computed by TAXACQ / third-party estimate** across all fields was not confirmed — the detail page needs a signed-in session, which this audit did not use. | Medium | Investors may not tell a county figure from a TAXACQ calculation. | — | code only; signed-in view not observed | Verify signed-in with a test account on a preview host; if fields lack a basis tag, add a three-value legend (Official / Calculated / Third-party) next to each value group in the opened record (not on cards). | M | **Yes if it changes cards**; no for the opened record. |
| P6 | Data completeness: 82 % of active rows have no `purchase_amount` (all AL and LA; 97 % MI; 99 % TX; 96 % FL). Many of these sources genuinely do not publish a price, but the search cannot filter or sort by price for most inventory. | High | "Under $1,000" style browsing (a top public page, `/listings/1000-or-less.html`) covers a small slice; investors may assume missing = free or unknown. | `properties.purchase_amount`, `purchase_amount_kind` | SQL above | Show "Not published by the county" consistently (verify), and prioritise amount capture where the source publishes one (see `docs/enrichment-gaps-2026-12-27.md`). | M–L | No |
| P7 | Analytics: Cloudflare Web Analytics beacon is on 440 HTML files, but its numbers are only in the Cloudflare dashboard, which this audit could not reach. | Medium | Total traffic is unknown to anyone without the dashboard. | — | `static.cloudflareinsights.com/beacon.min.js` in 440 files | Owner exports weekly totals, or connect Cloudflare GraphQL Analytics API to the admin dashboard (analytics report §6). | S (manual) / M (API) | Owner account access |

---

## 3. Broken

| # | Finding | Sev. | Business impact | Technical impact | Evidence | Recommended fix | Effort | Approval |
|---|---|---|---|---|---|---|---|---|
| B1 | **Wisconsin auctions whose sale date has passed are still active**: 16 Dane County rows with sale dates from 2022-10-25 to 2026-10-06. Earlier audit B21 fixed MI but WI remains. | High | Investors see sales that are over as available. | close-out logic for the WI adapter | `properties` query in §0 | Extend the past-sale close-out (see `docs/auction-outcomes.md`) to WI; never infer "sold" — mark as `closed`/past-sale only. | S | No (harvester code; the write happens in the normal sync) |
| B2 | Console error on every page: CSP blocks an inline script `window.__CF$cv$params…` injected by Cloudflare (Bot Fight / JavaScript Detections). | Low | None visible to users; it pollutes the console and disables Cloudflare's bot-detection script. | `_headers:179` CSP has no hash for the injected script (its content changes per request) | browser console on `/` | Owner: turn off "JavaScript detections" in the Cloudflare dashboard **or** accept the console noise. Do not add `'unsafe-inline'`. | S | **Yes** (Cloudflare account setting) |
| B3 | `county_calendar` table (75 rows) holds only August 2026 sale dates. The public calendar is built from property sale dates, not this table, but `public/app.js` still reads it. | Low | If any in-app view uses it, it shows stale dates. | `public/app.js` references `county_calendar` | `county_calendar` range 2026-08-03..2026-08-31 | Confirm where the app shows it; either refresh it from the same source as `/tax-sale-calendar/` or stop reading it. | S | No for code; **yes** for deleting the table. |

---

## 4. Missing

| # | Finding | Sev. | Business impact | Evidence | Recommended fix | Effort | Approval |
|---|---|---|---|---|---|---|---|
| M1 | **The signed-out home page has no link to the tax-sale calendar**, `/listings/` or `/learn/` (the footer has "How it works, Free county guides, Video tutorials, State-by-state rules, En español" and state links to app pages). The calendar is only reachable from the guides/learn/listings headers and footers. | High | The owner wants the calendar to be a top acquisition channel; a visitor landing on `/` can't find it. | live `/` link list | Add "Tax sale calendar" and "Property listings" to the home footer "Learn" column (no change to the hero or cards). | S | **Yes** — home page change (owner rule). |
| M2 | No calendar page for Wyoming and Wyoming absent from the home footer state list — consistent with WY having 0 active rows (`scripts/build_public_guides.py:664 NO_LISTINGS = {"WY"}`, `:1644 CAL_STATES`). Not a defect today; becomes one when WY inventory goes live. | Low | — | `/tax-sale-calendar/wy.html` 404 | Add WY to `CAL_STATES` and the footer when it has active rows. | S | Home footer: **yes** |
| M3 | Governing law is not stated: Terms heading "Changes and governing law" contains only the change clause. | Medium | Legal gap for a public service; pre-sale blocker #5/#14 (`docs/legal/pre-sale-blockers.md`) still open. | https://taxacq.com/terms §12 | Counsel to supply the governing-law and venue sentence. Flag, don't guess. | S | **Yes** — legal |
| M4 | "Last updated" date is missing on Acceptable Use and Source & research disclaimer (all other legal pages show one). | Low | Consistency; users can't tell when terms changed. | live pages | Add "Last updated 2026-12-16" (or the true date from git history of those files). | S | No — safe-to-fix F4 |
| M5 | No admin growth dashboard combining Cloudflare visits, ref visits, sign-up opens, sign-ups, activation and education. `admin_ref_funnel(p_weeks)` and `product_usage_summary(p_days)` exist but cover pieces. | High | Owner can't see what works. | `pg_proc` | Spec in analytics report §6. | M | No (read-only admin UI) |
| M6 | No way to distinguish internal/test traffic in `ref_visits` / `signup_form_opens`. | Medium | The owner's own clicks inflate the funnel (see analytics report §2). | table columns `id, ref, page, created_at` only | Skip recording when the browser has an admin/tester session flag in localStorage (no new data). | S | No |
| M7 | Security item kept out of this public repository; see the private security report (owner copy). | - | - | - | - | - | Owner yes |

---

## 5. Outdated

| # | Finding | Sev. | Evidence | Fix | Effort | Approval |
|---|---|---|---|---|---|---|
| O1 | In-app copy still describes a private team product: "Access is granted by the account owner and may be withdrawn… Team notes are shared: every approved member of this account can read the notes you leave…" and "Email and approval status are managed by the account owner". With open access, "approved member of this account" now means **every TAXACQ user** (see C1). | High | `public/index.html:1039`, `:842`; `public/tx.html:960`, `:759`; generated state pages `public/{al,az,co,la,mi,mn,mo,ok,pa,sc,tn,wi,wy}.html:958/959`, `:759`; `public/lang-es.js:660` | Reword (safe-to-fix F3) **and** decide the notes policy (C1). | S | Copy: no. Policy: yes |
| O2 | `docs/legal/pre-sale-blockers.md` (2026-09-26) lists items some of which are now resolved (Terms free-service wording, account deletion exists in-app per Privacy). | Low | doc vs live Terms/Privacy | Annotate resolved items with dates; do not delete. | S | No |
| O3 | `index.html:150-154` comment says the pending screen is shown "until the owner approves it" — true only when `open_access` is off. | Low | `public/index.html:150` | Comment only; optional. | S | No |

---

## 6. Confusing

| # | Finding | Sev. | Evidence | Fix | Effort | Approval |
|---|---|---|---|---|---|---|
| X1 | "Account owner" is used to mean TAXACQ's operator, but a user reads it as themselves. | Medium | O1 locations | "TAXACQ" instead of "the account owner" (F3). | S | No |
| X2 | Calendar CTA says "See the properties - free account" and goes to `/?signup=1&ref=calendar` — a sign-up wall rather than the county's properties. Expected for the gated model, but the calendar row itself has no "view these N properties" deep link. | Medium | `scripts/build_public_guides.py:1687` | Add per-row "See these properties" → state app page filtered to county + sale date (sign-in still required). | M | No (calendar page is not the home page) |
| X3 | Card amount labels differ by ledger ("Published amount", "Opening bid"), correct but unexplained on the moving cards. | Low | live `/` | **Do not touch** (owner decision: cards stay plain). | — | Yes |

---

## 7. Legal and data-quality exposure

| # | Finding | Sev. | Evidence | Recommended action | Approval |
|---|---|---|---|---|---|
| L1 | Security item kept out of this public repository; see the private security report (owner copy). | - | - | - | - | - | Owner yes |
| L2 | Governing law missing (M3); counsel review of Terms/Privacy still open (`docs/legal/pre-sale-blockers.md` #5, #14, #16 trade-name clearance, #17 sub-processor record partly addressed in Privacy). | Medium | live Terms | Counsel. Owner memory says a pending legal review does not hold features back while the service is free. | Yes |
| L3 | Past-sale auctions shown as active (B1). | High | §0 | Fix close-out. | No |
| L4 | Pre-sale blocker #7: Google Maps key — verify it is a production key restricted by HTTP referrer (the key is in root `config.js`, public by design). Not verifiable read-only. | Medium | `config.js` (root only, per `CLAUDE.md:16`) | Owner checks key restrictions in Google Cloud console. | Yes |
| L5 | Approval timestamps: under open access accounts are usable immediately, yet `approved_at` lags `requested_at` by an average of 39 h in the week of 2026-12-21 (max 80 h in the week of 2026-12-14). Not a user-facing problem, but "approved" is not a meaningful funnel step while open access is on. | Low | `profiles` | Treat "registration completed" as the activation step; keep "approved" for when open access ends. | No |

---

## 8. Conversion blockers

1. **Calendar and listings not linked from the home page** (M1) — approval required.
2. **Sign-up form opens → accounts: 78 opens (2026-12-24 … 12-28) vs 3 new accounts** in the same window (≈ 4 %). Some opens are internal (no way to exclude, M6). The form asks for first name, last name, e-mail, password and confirm password, or Google. Recommend measuring field-level drop-off before changing the form (it is on the home page → **approval**).
3. **Campaign numbers overstate outside traffic**: of the 50 `ref_visits` rows, 26 are TAXACQ's own calendar/listings
   CTAs (`ref=calendar`, `ref=listings-*`), not outside sources (analytics report §2.1).
4. **No attribution on guide/learn sign-ups** (P4) and **no attribution stored on accounts** (P3): channels can't be judged.
5. Calendar rows don't deep-link to the matching properties (X2).
6. 82 % of active inventory has no published amount (P6) — weakens the price-led public pages.

## 9. Education-engagement blockers

1. **Classes locked per user** (P1): 1 grant in total. This is the single largest blocker in the audit.
2. No lesson events can fire while no one can open a lesson (P2).
3. Free tutorials on `/learn/` (12 pages) are not linked to the 19 classes as a "next step" path; the sign-up link there has no ref (P4).
4. Certificates exist (`issue_learn_certificate`) but nobody can reach them.

## 10. Remove / simplify

| # | Item | Why | Approval |
|---|---|---|---|
| R1 | Security item kept out of this public repository; see the private security report (owner copy). | - | - | - | - | - | Owner yes |
| R2 | `county_calendar` (stale, B3). | Duplicate source of truth with the calendar build. | Yes (drop); no (stop reading) |
| R3 | Repo-only edge functions not deployed: `admin-run-job`, `billing-checkout`, `billing-portal`, `notify-signup`, `send-digest`, `stripe-webhook`. | Billing is intentionally not live; `send-digest` and `notify-signup` look superseded by `saved-search-email` / `notify-approval`. | Mark as not deployed in `docs/production-configuration.md`; deletion needs owner yes. |

## 11. Build next (in order of business impact)

1. **Open the beginner class to every signed-in user** (P1) — owner yes; S.
2. **Growth dashboard + funnel events** (analytics report §4–6): `official_source_opened`, guide/learn refs, internal-traffic flag, admin panel. M.
3. **Home footer links to calendar and listings** (M1) — owner yes; S.
4. **Notes privacy** (L1) — owner yes; S.
5. **WI past-sale close-out** (B1); S.
6. **Calendar row → filtered properties** deep link (X2); M.
7. Signed-in verification of the detail page's Official / Calculated / Third-party labelling (P5); M.

## 12. Do not touch (owner decisions — not defects)

- The sign-in/home page is deliberately simple: moving property cards (county, state, price, photo only) and no extra marketing text. The overflowing `.ap-track` at 375 px is that design.
- Property cards show no MRV or flood-zone lines; those belong in the opened record.
- Zillow values are not shown publicly until Zillow approves.
- RealAuction, LienHub, TaxSys, Bid4Assets and similar platforms are not scraped.
- Any change to the home page (`public/index.html` landing/sign-in surface, footer included) or the cards needs the owner's explicit yes; such items above are marked **Approval: yes**.
- Pricing: the service is free; competitor prices are reference only (no decision to charge).
- Open access (`app_settings.open_access`) is an owner decision ("Free period", 2026-11-22).

---

## 13. Verified defects safe to fix now

Non-home-page, non-destructive, frontend / generator / docs / test-level. Edit `public/` (the root copies are mirrored by the
bot, `CLAUDE.md:14-15`); state pages are generated from `public/tx.html` by `scripts/build_state_page.py`.

| ID | File(s) | Proposed change | Tests to update |
|---|---|---|---|
| **F1** | `scripts/build_public_guides.py:643` and `:671` | Append a ref to the guide sign-up links: `?signup=1&ref=guide-{st.lower()}` (both places), then re-run the generator so `guides/**` pages carry it. Keeps the existing `[a-z0-9_-]{1,40}` ref rule in `public/boot.js`. | any guide-output snapshot test in `tests/` that pins `?signup=1"` |
| **F2** | `learn/*.html` (12 files: `index.html`, `auctions-{find,buy,risks}.html`, `available-{find,buy,risks}.html`, `liens-{find,buy,risks}.html`, `using-search.html`, `using-map.html`) — or their generator in `scripts/build_public_guides.py` if it writes them | `/?signup=1` → `/?signup=1&ref=learn` | same |
| **F3** | `public/tx.html:759` and `:960` (then `python3 scripts/build_state_page.py` for the other state pages); `public/lang-es.js:660` (Spanish key/value) | (a) "Email and approval status are managed by the account owner and can't be changed here." → "Email and approval status are managed by TAXACQ and can't be changed here." (b) "Access is granted by the account owner and may be withdrawn." → "Access is provided by TAXACQ and may be withdrawn." (c) "Team notes are shared: every approved member of this account can read the notes…" → "Notes are shared: every signed-in TAXACQ user can read the notes you leave on a property, along with the part of your email address before the @ - they are not private." Also adjust the in-app notes label `Shared: every approved member can read these, with your email name` → `Shared: every signed-in user can read these, with your email name`. **`public/index.html:842` and `:1039` carry the same help-modal text; that file is the home page, so apply there only with the owner's yes** (or treat the in-app help modal as outside the landing surface if the coordinator confirms). | `tests/run_test.mjs:9440` (`notesVisibilityText`), `tests/python/test_migration_015_customer_privileges.py:227`, `tests/audit/signed-in-review.mjs:41` |
| **F4** | `public/acceptable-use.html`, `public/source-disclaimer.html` | Add the "Last updated YYYY-MM-DD" line in the same element/class the other legal pages use (date = last content commit of each file, `git log -1 --format=%as -- public/<file>`). | legal-page tests if any pin the header |
| **F5** | `docs/production-configuration.md` | Add a short "Edge functions deployed vs repo-only (2026-12-28)" table: deployed = `self-signup` (verify_jwt off), `guide-notify` (off), `push-alerts` (off), `saved-search-email` (off), `company-listing` (off), `notify-approval` (on); repo-only = `admin-run-job`, `billing-checkout`, `billing-portal`, `notify-signup`, `send-digest`, `stripe-webhook`. | none |
| **F6** | `docs/legal/pre-sale-blockers.md` | Append a dated status note: Terms §3/§4 now state the service is free (verified 2026-12-28); in-app account deletion exists (Privacy); governing law still missing (M3). Do not remove rows. | none |
| **F7** | `tests/` (new test) | Pin that guide, learn, listings and calendar sign-up links all carry a `ref=` matching `^[a-z0-9_-]{1,40}$`, so P4 can't regress. | new |

Not in this list on purpose: anything touching `public/index.html`'s landing surface or cards (M1), RLS / grants / auth settings
(L1, M7, security report), Cloudflare settings (B2), data writes (B1 runs through the harvester), table drops (R1–R3).
