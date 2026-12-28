# TAXACQ: actions that need the owner's yes (2026-12-28)

Sprint rules (owner, 2026-12-28): no production database writes or migrations, no deletions, no source-permission changes, no e-mails or outreach, no account changes, no merges or deploys without an explicit yes. Home page and property-card changes also need a yes (owner, 2026-12-27).

Each item: the exact action, what it changes, the risk, and where the evidence is. Items are in order of business impact.

## A. Turn on what already exists (highest impact, small effort)

| # | Action | What changes | Risk | Evidence |
|---|---|---|---|---|
| A1 | **Open every class to every signed-in account during the free period.** Change `learn_can_read()` to return `is_approved()` for all classes (one migration), or insert one `ALL` grant per approved profile (21 rows). | 20 of 22 accounts can open classes today only after a manual request. This removes the wait. It is the main reason no lesson has been completed. | Low. Classes stay behind sign-in. Reversible. | LEARN_COMPLETION_AUDIT.md §4, §8 item 1 |
| A2 | **Upload the 62 finished lesson videos** (EN + ES) from `C:\AI\taxacq-courses\final` to storage and add their `learn_videos` rows. | Video coverage goes from 69 to 131 of 151 lessons. | Low (storage write). | LEARN_COMPLETION_AUDIT.md §1, §8 item 2 |
| A3 | **Save lesson completion on the server** (new `learn_progress` table plus a `learn.js` change). | Lesson completion becomes measurable and certificates become possible. | Low. New table, RLS per user. | LEARN_COMPLETION_AUDIT.md §8 item 3 |
| A4 | **Fix 15 three-question quizzes** that need a perfect score (pass mark 70): set the pass mark to 66 or add a 4th question. Reword 3 doubtful questions and replace 13 joke distractors. | Quizzes become fair. | Low (content rows). | LEARN_COMPLETION_AUDIT.md §3 |

## B. Home page (owner rule of 2026-12-27: no change without a yes)

| # | Action | What changes | Risk |
|---|---|---|---|
| B1 | Add footer links on the signed-out home page and the state pages: "Sale calendar", "Free lessons", plus Wyoming in the States row. | Visitors who don't sign up can still reach the calendar (our top traffic source) and the lessons. The moving cards and the short headline stay as they are. | Very low. One footer line, nothing above the fold. |
| B2 | Reword "account owner / approved member" to "TAXACQ / signed-in user" in the sign-in fine print (`index.html`; the state pages and `lang-es.js` copies are ready to go with it). | Removes confusing approval wording during open access. | Very low |

## C. Data and listings (production writes)

| # | Action | What changes | Risk | Evidence |
|---|---|---|---|---|
| C1 | **Close 16 Wisconsin (Dane County) auction rows** whose sale dates have passed (oldest 2022): status `closed`, never `sold`. | Past sales stop showing as open auctions. | Low. Rows are kept; only the status changes. | MASTER_AUDIT §3 B1 |
| C2 | **Hide 251 Texas rows** marked APPROVED whose county source is BLOCKED or RESTRICTED in the source register. Fix the county-name mismatch so 3,575 more rows match a source entry. | The app stops showing rows the register says it shouldn't. | Medium. Fewer Texas listings visible. Permissions stay as recorded. | PROPERTY_DATA_QUALITY_REPORT.md |
| C3 | **Count only what users can see.** Report 62,750 visible listings publicly, not 94,293. 29,702 Detroit rows and 1,750 Florida lien rows are counted but hidden. | Honest numbers in posts and e-mails. | None (wording) |  PROPERTY_DATA_QUALITY_REPORT.md |
| C4 | Add sale dates to 960 auction rows that have none (SC 890, MN 38), from the sources' own notices. | They can appear on the sale calendar. | Medium (data backfill) | PROPERTY_DATA_QUALITY_REPORT.md |

## D. Security (production)

Three security fixes need your yes. Their details are kept out of this public repository, in the private security report (owner copy). None of them changes what users see.

## E. Analytics (migration + frontend)

| # | Action |
|---|---|
| E1 | Add the missing funnel events: official-source click, lesson start/complete, quiz start/complete, certificate, return visit. 11 of 24 allowed events never fire. |
| E2 | Flag internal and test traffic. 26 of the 50 "visits" are clicks on our own links (`ref=calendar`, `ref=listings-*`), not outside visitors. |
| E3 | Build the admin growth dashboard (spec in TAXACQ_ANALYTICS_AUDIT.md). |

## F. Legal and money

| # | Action |
|---|---|
| F1 | Counsel review: Terms has no governing-law clause, and the paid listings need review before charging. Paid-scope decisions: only 5 of 117 sources are cleared for paying customers. |
| F2 | Pricing proposal (TAXACQ_MONETIZATION_PLAN.md): Investor $39/month with the existing 7-day trial, $390/year, a $29 founding rate. Nothing activated before the LLC launch on 2027-01-10. |
| F3 | Alabama redemption rate: ADOR rule 810-4-6-.02 (read 2026-12-28 at https://admincode.alaleg.gov/administrative-code/810-4-6-.02) sets 8% for tax sales on or after 2020-01-01. The guide still quotes ADOR's FAQ (12%). The guide builder only accepts numbers present in the quoted source, so the fix is a new capture of the rule as a source row, not a hand edit. |

## G. Earlier items still open

- Delete the two Dec 23 question posts (permanent).
- Podcast guest forms (Legends of Land, Kevin Bupp, Investor Fuel, REtipster) commit you to a recorded episode.
- York County PA repository list: $50.
- Boulder CO records portal: needs an account.
- Sign-ins needed: the built-in browser (Facebook, Business Suite, X, Pinterest), TikTok, Google Search Console, Google Business Profile, AlternativeTo confirmation e-mail.
- Follow campaign: faster schedule (every 2 hours, 30 follows a day). Auto mode blocked it pending your yes.
