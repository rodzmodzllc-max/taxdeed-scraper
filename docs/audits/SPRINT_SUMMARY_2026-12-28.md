# Sprint summary, 2026-12-28

Branch `sprint/audit-2026-12-28`. Nothing here is merged or deployed. Production changes wait for the owner (TAXACQ_APPROVAL_REQUIRED_ACTIONS.md).

## Deliverables

| File | What it is |
|---|---|
| `docs/audits/TAXACQ_MASTER_AUDIT_2026-12-28.md` | Full audit: works / partial / broken / missing / outdated / confusing / exposure / blockers / do-not-touch |
| `docs/research/US_TAX_SALE_STATE_FRAMEWORK.md` | 15-state legal framework with primary citations; 22 open UNVERIFIED items listed |
| `docs/audits/PROPERTY_DATA_QUALITY_REPORT.md` | Reconciled counts, classification, freshness, completion score with formula |
| `docs/audits/LEARN_COMPLETION_AUDIT.md` | 19 classes / 151 lessons / 33 quizzes checked; the student journey traced |
| `docs/audits/TAXACQ_SEO_AUDIT.md` | 300-URL crawl, metadata, schema, thin pages, plan |
| Security audit | Kept private, outside this public repository (owner copy) |
| `docs/audits/TAXACQ_ANALYTICS_AUDIT.md` | What is tracked, reconciliation, funnel, dashboard spec |
| `docs/business/TAXACQ_MONETIZATION_PLAN.md` | Existing paid code, pricing proposal, free/paid boundary |
| `docs/business/TAXACQ_30_DAY_GROWTH_PLAN.md` | Targets, 30-day content calendar, landing-page matrix |
| `docs/audits/TAXACQ_APPROVAL_REQUIRED_ACTIONS.md` | Every action that needs the owner's yes, with consequences |

## Baseline, reconciled

- Rows: 116,695. Active (`status='active'`): 94,293, which matches the reported ~94,300 by state and ledger.
- Visible to a signed-in user: 62,750. The other 31,543 active rows are never shown: 29,702 Detroit rows and 1,750 Florida lien rows whose sources haven't been read back.
- Accounts: 22. Accounts with a sign-up source: 0.
- Tracked visits: 50. 26 of them are clicks on our own links.
- Learn: 19 classes, 151 lessons, 69 lessons with video (EN + ES), 33 quizzes, 0 completions. 20 of 22 accounts can't open a class.

## Fixes made on this branch (repository only)

1. **Louisiana sale label** on the calendar and Start-here pages. It now says lien auctions began on Jan 1, 2026, and that the parishes' adjudicated property is what TAXACQ lists. Previously it read only "Tax lien certificates". (`scripts/build_public_guides.py` `KIND_OF_SALE`; Spanish added.)
2. **Pennsylvania sale label:** names the upset sale (liens can survive), the judicial sale (free and clear) and the repository.
3. **State guide descriptions:** no more "0 county guides" (Alabama, Arizona).
4. **Sign-up tracking:** every "Search free" link on 365 guide, calendar and lesson pages now carries a ref (`guide-<state>`, `learn`). Before this, no sign-up could be traced to a page. A new test keeps it that way.
5. **Free lessons page:** adds a "Create a free account" link next to the locked-classes note.
6. **In-app footer:** "Video tutorials" is now "Lessons and classes" (with Spanish).
7. **robots.txt:** disallows `/cdn-cgi/`.
8. **Service worker:** v294.

## Tests

- Guide, learn, SEO, buyers-guide and Texas page suites: 205 passed (`PYTHONUTF8=1`).
- New tests: `test_every_signup_link_carries_a_ref`, `test_lesson_pages_signup_ref_is_learn`.
- Full Python suite: failures compared against unchanged main (see the PR).
- Browser regression (`tests/run_test.mjs`): runs in CI.

## Prioritized backlog (after approvals)

1. A1 open classes; A3 server-side lesson progress; A2 upload 62 videos (the education targets depend on these).
2. B1 footer links to the calendar and lessons; E1/E2 funnel events and internal-traffic flag; E3 growth dashboard.
3. SEO: richer calendar Event schema (`functions-lib/tax-sale-calendar.mjs`); server-render `/listings/*`; per-county box on county guides; noindex county pages with no verified answer; lesson H1 and description quality.
4. Calendar: a Wyoming page; calendar row links to the filtered properties; Event schema on all 15 states.
5. Data: C1 show Wisconsin post-sale offers (still available, not closed); C2 bring 15 Texas registry entries in line with your 2026-10-26 decision (nothing hidden); C4 auction sale dates; LienHub and Sarasota reads; classify the 4,834 unclassifiable rows instead of showing them as Available.
6. State content corrections from the framework research: lien-states page (LA, AZ, CO, WY, TX, MI rows), Alabama 8% (new source capture), York SC statutory cap, `state_rules.csv` refresh.
7. Security items D (private report).
8. Beginner path "Learn to Buy Your First Tax-Sale Property" from existing lessons (spec in LEARN_COMPLETION_AUDIT.md §7; 4 lessons to write).

## Blocked (needs a person or an account)

- Facebook, Business Suite, X and Pinterest sign-in in the built-in browser.
- TikTok sign-in.
- Google Search Console and Google Business Profile.
- AlternativeTo confirmation e-mail.
- Boulder CO records portal account.
- Counsel review (Terms, paid listings, Texas 34.21).

## Production vs this branch

Production is `main` at `d3753791` (sw v293). This branch adds the fixes above and the docs. Nothing reaches the site until the PR is merged.
