# TAXACQ: actions that need the owner's yes (2026-12-28)

Sprint rules (owner, 2026-12-28): no production database writes or migrations, no deletions, no source-permission changes, no e-mails or outreach, no account changes, no merges or deploys without an explicit yes. Home page and property-card changes also need a yes (owner, 2026-12-27).

Each item: the exact action, what it changes, the risk, and where the evidence is. Items are in order of business impact.

## A. Turn on what already exists (highest impact, small effort)

| # | Action | What changes | Risk | Evidence |
|---|---|---|---|---|
| A1 | **Free and premium classes** (owner brief 2026-12-28: classes become paid products). Approve the split in [`docs/education/COURSE_CLASSIFICATION.md`](../education/COURSE_CLASSIFICATION.md): 6 free courses (37 lessons) plus 20 free preview lessons, so 57 of 151 lessons free with an account; 13 premium courses (94 lessons). Then apply the draft entitlement migration in [`docs/education/draft_migration_learn_entitlements.sql`](../education/draft_migration_learn_entitlements.sql) (existing grants and progress are kept). No price is shown and no payment is turned on. | Every account can open the free classes at once; premium stays locked behind a grant until you set prices. | Low. Reversible; draft SQL not yet run on a test database. | ENTITLEMENT_ARCHITECTURE.md |
| A2 | **Upload the 62 finished lesson videos** (EN + ES) from `C:\AI\taxacq-courses\final`; each is matched to its lesson in [`docs/education/VIDEO_TO_LESSON_MAP_62.md`](../education/VIDEO_TO_LESSON_MAP_62.md), none is already uploaded. 7 files are over the 50 MB bucket limit and are made smaller first. | Video coverage goes from 69 to 131 of 151 lessons. | Low (storage write). | VIDEO_TO_LESSON_MAP_62.md |
| A3 | **Save lesson completion on the server** (new `learn_progress` table plus a `learn.js` change). | Lesson completion becomes measurable and certificates become possible. | Low. New table, RLS per user. | LEARN_COMPLETION_AUDIT.md §8 item 3 |
| A4 | **Fix 15 three-question quizzes** that need a perfect score (pass mark 70): set the pass mark to 66 or add a 4th question. Reword 3 doubtful questions and replace 13 joke distractors. | Quizzes become fair. | Low (content rows). | LEARN_COMPLETION_AUDIT.md §3 |

## B. Home page (owner rule of 2026-12-27: no change without a yes)

| # | Action | What changes | Risk |
|---|---|---|---|
| B1 | Add footer links on the signed-out home page and the state pages: "Sale calendar", "Free lessons", plus Wyoming in the States row. | Visitors who don't sign up can still reach the calendar (our top traffic source) and the lessons. The moving cards and the short headline stay as they are. | Very low. One footer line, nothing above the fold. |
| B2 | Reword "account owner / approved member" to "TAXACQ / signed-in user" in the sign-in fine print (`index.html`; the state pages and `lang-es.js` copies are ready to go with it). | Removes confusing approval wording during open access. | Very low |

## C. Data and listings (production writes)

Checked against production and the county sites on 2026-12-28; full packages with before/after counts, rollback and verification queries are in [`DATA_CHANGE_PROPOSALS.md`](DATA_CHANGE_PROPOSALS.md). Two earlier findings were wrong and are corrected here.

| # | Action | What changes | Risk | Evidence |
|---|---|---|---|---|
| C1 | **Wisconsin (Dane County) 16 rows: do NOT close them.** The county still lists all 16 as available and none as sold, and it takes written offers after the bid date. Code fix (no data change): show them as post-sale offers instead of hiding them. | Wisconsin visible rows go from 13 to 29. | Low. Repository change, needs merge. | DATA_CHANGE_PROPOSALS.md A |
| C2 | **Texas 251 rows (PBFCM 168, Harris 82, MVBA 1): keep them visible.** Your 2026-10-26 decision unblocked these sources; the registry table in the database was never updated to match. Update 15 registry entries to match the repository register. | Nothing users see changes. | Low (15-row metadata write). | DATA_CHANGE_PROPOSALS.md B |
| C2b | Texas 3,575 rows (LGBS 3,564, PBFCM 11): add the missing LGBS county entries to the registry from the repository's own LGBS county list. | Nothing users see changes. | Low. | DATA_CHANGE_PROPOSALS.md B |
| C3 | **Count only what users can see.** Use the public counter (53,279 eligible for public display; 62,750 shown in the app to signed-in users), never 94,293 or 116,695. | Honest numbers in posts and e-mails. | None (wording). | DATA_CHANGE_PROPOSALS.md D |
| C4 | Sale dates for 960 auction rows (SC 890, MN 38, TX 32): no harvested notice has them, so the proposal is code paths, not a backfill. York County SC (853 rows) refused automated reads; **check York's 2026 sale date by hand**. If the sale already happened, those rows are post-sale. | They can appear on the sale calendar. | Medium. | DATA_CHANGE_PROPOSALS.md C |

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
