# TAXACQ Learn (classes) completion audit

Date: 2026-12-28. Scope: the Learn page, the 19 locked classes, their lessons, videos, quizzes and certificate, as they
stand in production (Supabase project `cqnnnvpbocafuvpzfbzu`, read with SELECT only), this checkout
(`C:\AI\wt-sprint`, merge `d3753791`) and the private course folder (`C:\AI\taxacq-courses`, read only).
Nothing was written to the database, storage, git or any outside service.

**This repository is public.** Lesson text, quiz questions, options and answer keys are private by design
(`docs/learn.md`, `tests/python/test_learn.py::test_no_locked_lesson_or_quiz_text_anywhere_in_the_repository`).
This report therefore names lessons and quiz questions by **id** (`learn_content.id`, `learn_quiz_questions.quiz_id#n`)
and states the legal rule with its citation, never the question or the keyed option. No learner names or e-mail
addresses appear here; people are counted only.

---

## 0. Summary

| | |
|---|---|
| Baseline counts | All confirmed: 19 classes, 151 lessons, 138 video rows, 33 quizzes, 1 request, 1 grant, 0 completions, 0 certificates. |
| Videos | 69 lessons have EN + ES video and captions in the bucket (276 objects, all present). **62 more lessons have finished EN + ES files on the PC (`taxacq-courses\final`) that were never uploaded.** Only 20 lessons have no video at all. |
| Quiz answer keys | 131 questions checked. **0 wrong.** 3 doubtful (wording / completeness), 1 source-wording note. All state legal facts in the keys match the primary statute (section 3). |
| Why nobody completes a lesson | Every class is locked per account. 20 of 22 accounts cannot open a single class; the only learner with access (granted after a 3-day manual wait) has never opened a quiz. "Lesson completed" is also not recorded on the server at all (browser storage only), and the in-app Learn page is behind sign-in and reachable only from a footer link. |
| Safe-to-fix list | 18 items (section 8): 7 repository-only, 11 need production DB / storage writes (owner approval). |

---

## 1. Baseline reconciliation (Dec 28 baseline vs production rows)

| Baseline item | Reported | Production | Notes |
|---|---|---|---|
| Classes | 19 | 19 `learn_courses` | Matches `public/learn.json` `paid` (19 ids). |
| Lessons | 151 | 151 `learn_content` | 140 lessons + 11 myth cards (`myths`). Plus 12 free public tutorials in `public/learn.json` (not counted in 151). |
| Videos | 138 | 138 `learn_videos` rows = **69 lessons x (EN + ES)** | All 138 video files and 138 caption files exist in bucket `learn-videos` (276 objects, about 1.5 GB). |
| Quizzes | 33 | 33 `learn_quizzes`, 131 `learn_quiz_questions` | One per class (18) + 15 state quizzes in State deep dives. 129 of 151 lessons have at least one question; **22 lessons have none** (listed in section 2). |
| Access requests | 1 | 1 (class `ALL`, filed 2026-12-16, approved 2026-12-19) | Approval took 3 days. No other account has ever asked. |
| Grants | 1 | 1 (`ALL`, same account) | |
| Accounts | - | 22 profiles; 22 approved (open-access period is on); 1 admin; 7 testers | **20 accounts can open no class** (not admin, no grant). |
| Lessons completed | 0 | **Not measurable server-side.** | "Mark as done" writes only `localStorage` `tdw_learn_done_v1` (`public/learn.js:58,84`). `product_events` accepts `lesson_started` / `lesson_finished` (migration 071) but has **0** of either; those events are sent only for signed-in users (`public/app.js:18587`). |
| Quiz attempts | - | 0 | |
| Completions / certificates | 0 / 0 | 0 / 0 | |
| "Reading a property record" video 0/6 | 0/6 | 0/6 in bucket, 0/6 recorded | Needs a signed-in demo window (`content\VIDEO-MATRIX.md`). |
| "Using TAXACQ" video 3/7 | 3/7 | **0/7 in bucket**; 3/7 finished on PC | `using-counties`, `using-helpers`, `using-public-pages` are ready, not uploaded. |
| "Some state lessons/quizzes" missing video | - | State deep dives 28/58 in bucket; 55/58 finished on PC | Not recorded: `fl-auctions-2`, `fl-auctions-4`, `fl-certificates-3`. |

### Video status by class

| Class | Lessons | In bucket (EN+ES) | Finished on PC, not uploaded | No video |
|---|---|---|---|---|
| Start here | 5 | 0 | 4 | 1 |
| Reading a property record | 6 | 0 | 0 | 6 |
| Each kind of sale, in depth | 6 | 0 | 6 | 0 |
| Before you buy | 5 | 5 | 0 | 0 |
| Check from home | 6 | 0 | 3 | 3 |
| Money | 4 | 4 | 0 | 0 |
| After you win | 6 | 0 | 6 | 0 |
| Bidding and certificates in depth | 5 | 5 | 0 | 0 |
| Using TAXACQ, every feature | 7 | 0 | 3 | 4 |
| Myth vs fact | 11 | 11 | 0 | 0 |
| State deep dives | 58 | 28 | 27 | 3 |
| Practice case studies | 4 | 0 | 4 | 0 |
| Due-diligence toolkit | 4 | 3 | 0 | 1 |
| Budget to bid | 3 | 0 | 3 | 0 |
| After the sale | 4 | 4 | 0 | 0 |
| Certificates in depth | 5 | 0 | 5 | 0 |
| Over-the-counter and land-bank buying | 5 | 5 | 0 | 0 |
| Quizzes and a certificate of completion | 3 | 0 | 1 | 2 |
| Rule-change updates | 4 | 4 | 0 | 0 |
| **All** | **151** | **69** | **62** | **20** |

(The PC count was computed by comparing `C:\AI\taxacq-courses\final\**\<lesson>.mp4` / `.es.mp4` with `learn_videos`;
it agrees with `content\VIDEO-MATRIX.md`, 131 finished. `final\` also holds the 9 free-tutorial videos, which are not
classes.)

---

## 2. All classes and lessons

Columns: **State** = `guide_state` (general = no state). **Desc** = lesson body (or myth/fact) present. **Objective** =
a stated learning objective; no lesson has one (there is no field for it; only the class has a one-line `summary`).
**Video** = EN / ES in bucket; "ready on PC" = finished EN + ES files exist but are not uploaded. **Q** = quiz
questions that point at this lesson. **Src** = `sources` entries (official, dated). The 61 lessons first published in
migration 065 carry no `sources` by design: they hold no state facts and link to the Buyer's Guide, which cites the
office. **Dup** = near-copy of another lesson with a state name swapped: none found (highest word-set overlap between any
two lessons, state names masked, is 0.41; see note below). **Link issue** = structural problem found in a source link
(section 2b).

| Class | Lesson id | Title | State | Desc | Objective | Video EN/ES | Q | Src | Dup | Link issue |
|---|---|---|---|---|---|---|---|---|---|---|
| Start here | start-three-ways | Three ways to buy | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Start here | start-lien-deed | Lien states, deed states and redeemable deeds | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Start here | start-labels | What "Offered", "County by county" and "Not verified yet" mean | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Start here | start-first-minutes | Your first ten minutes on TAXACQ | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Start here | start-words | Words you will see | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-card | The card at a glance | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-number | What the number means | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-acquire | How to acquire | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-origins | Where each fact came from | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-not-verified | When the record says "not verified" | general | yes | no | no | 0 | 0 (Buyer's Guide link) | no | - |
| Reading a property record | record-pictures | Pictures, outlines and locations | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | available-check | Check before you commit | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | available-after | After you buy | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | auctions-check | Check before you commit | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | auctions-after | After you buy | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | liens-check | Check before you commit | general | yes | no | no - EN+ES ready on PC | 0 | 0 (Buyer's Guide link) | no | - |
| Each kind of sale, in depth | liens-after | After you buy | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Before you buy | before-who-can-buy | Who can buy | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Before you buy | before-not-foreclosure | Tax sale or mortgage foreclosure? | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Before you buy | before-liens-survive | Claims that may survive a tax sale | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Before you buy | before-redeemable-deed | Redeemable deeds | TX | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Before you buy | before-paid-course | Before you pay for a course | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-checklist | Your due-diligence checklist | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-slivers | Slivers, landlocked lots, condos and common areas | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-flood | Flood, wetlands and environmental flags | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-zoning | Zoning and land use | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-liens-occupancy | Liens, code cases and people living there | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Check from home | check-bid-sheet | The bid sheet | general | yes | no | no | 0 | 0 (Buyer's Guide link) | no | - |
| Money | money-full-cost | The full cost | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Money | money-budget | Budget to bid | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Money | money-paying | Cash, loans and lenders | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Money | money-taxes-after | Taxes after you buy | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| After you win | after-recording | Recording and your documents | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| After you win | after-deed-types | Deed types | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| After you win | after-quiet-title | Quiet title and title insurance | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| After you win | after-possession | Possession, occupants and insurance | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| After you win | after-selling | Selling what you bought | general | yes | no | no - EN+ES ready on PC | 0 | 0 (Buyer's Guide link) | no | - |
| After you win | after-surplus | Surplus money after a sale | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Bidding and certificates in depth | bid-how | How bidding works | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Bidding and certificates in depth | bid-premiums | Premiums, interest and payouts | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Bidding and certificates in depth | bid-assignments | County-held certificates and assignments | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Bidding and certificates in depth | bid-servicing | Servicing a certificate | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Bidding and certificates in depth | bid-tracking | Tracking many properties | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-counties | County Intelligence and the Buyer's Guide | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-compare | Compare properties side by side | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-alerts | Saved searches, Watch a county and alerts | general | yes | no | no | 0 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-research | My Research and the guided path | general | yes | no | no | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-public-pages | Sale calendar, low-amount lists and sold prices | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-helpers | Who can help you finish | general | yes | no | no - EN+ES ready on PC | 1 | 0 (Buyer's Guide link) | no | - |
| Using TAXACQ, every feature | using-language | Spanish, Listen and the app on your phone | general | yes | no | no | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-free-houses | (myth card) free houses for back taxes | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-pay-taxes | (myth card) paying overdue taxes | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-always-pays | (myth card) liens always pay | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-own-day-you-win | (myth card) own it the day you win | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-wipes-everything | (myth card) deed wipes every claim | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-lien-becomes-deed | (myth card) lien becomes a deed | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-every-auction | (myth card) every courthouse auction | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-tiny-lien | (myth card) tiny lien, expensive house | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-fixed-rate | (myth card) fixed certificate rate | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-cheapest-best | (myth card) cheapest is best | general | yes | no | yes/yes (in bucket) | 1 | 0 (Buyer's Guide link) | no | - |
| Myth vs fact | myth-list-is-total | (myth card) list figure is the total | general | yes | no | yes/yes (in bucket) | 0 | 0 (Buyer's Guide link) | no | - |
| State deep dives | fl-laft-1 | Find the official list | FL | yes | no | yes/yes (in bucket) | 0 | 2 | no | - |
| State deep dives | fl-laft-2 | Read one listing | FL | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |
| State deep dives | fl-laft-3 | Ask for the price, then buy | FL | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |
| State deep dives | fl-laft-4 | After you pay: the deed | FL | yes | no | yes/yes (in bucket) | 0 | 2 | no | - |
| State deep dives | fl-auctions-1 | Find the sale | FL | yes | no | no - EN+ES ready on PC | 0 | 3 | no | - |
| State deep dives | fl-auctions-2 | Read one sale day | FL | yes | no | no | 0 | 3 | no | - |
| State deep dives | fl-auctions-3 | Check the property and the title | FL | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| State deep dives | fl-auctions-4 | Deposit, bid and pay | FL | yes | no | no | 1 | 3 | no | - |
| State deep dives | fl-auctions-5 | Get the deed, and know what follows | FL | yes | no | no - EN+ES ready on PC | 0 | 4 | no | - |
| State deep dives | fl-certificates-1 | Know what is sold | FL | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | fl-certificates-2 | Understand the bidding | FL | yes | no | yes/yes (in bucket) | 0 | 3 | no | - |
| State deep dives | fl-certificates-3 | See the county-held list | FL | yes | no | no | 0 | 3 | no | - |
| State deep dives | fl-certificates-4 | Follow it to the end | FL | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | tx-tax-sales-1 | Find the sale | TX | yes | no | no - EN+ES ready on PC | 1 | 4 | no | - |
| State deep dives | tx-tax-sales-2 | Register and check first | TX | yes | no | no - EN+ES ready on PC | 1 | 3 | no | - |
| State deep dives | tx-tax-sales-3 | Bid, pay and get the deed | TX | yes | no | no - EN+ES ready on PC | 0 | 3 | no | - |
| State deep dives | tx-tax-sales-4 | Wait out the redemption period | TX | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| State deep dives | mi-tax-auctions-1 | Find the auction | MI | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | mi-tax-auctions-2 | Read the rules before you go | MI | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |
| State deep dives | mi-tax-auctions-3 | Pay and receive the deed | MI | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| State deep dives | la-adjudicated-1 | Know the two paths | LA | yes | no | no - EN+ES ready on PC | 1 | 4 | no | - |
| State deep dives | la-adjudicated-2 | Check that it is still available | LA | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| State deep dives | la-adjudicated-3 | Request it, and go to the sale | LA | yes | no | no - EN+ES ready on PC | 1 | 1 | no | - |
| State deep dives | az-state-cp-1 | Tell a lien from land | AZ | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | az-state-cp-2 | Use the State CP list | AZ | yes | no | yes/yes (in bucket) | 1 | 5 | no | - |
| State deep dives | az-state-cp-3 | Buy land the State holds | AZ | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | sc-tax-sales-1 | Find the delinquent tax sale | SC | yes | no | no - EN+ES ready on PC | 1 | 3 | no | L4 |
| State deep dives | sc-tax-sales-2 | Check, bid and pay | SC | yes | no | no - EN+ES ready on PC | 1 | 2 | no | L4 |
| State deep dives | sc-tax-sales-3 | Wait twelve months | SC | yes | no | no - EN+ES ready on PC | 0 | 4 | no | L4 |
| State deep dives | sc-tax-sales-4 | Try the Forfeited Land Commission | SC | yes | no | no - EN+ES ready on PC | 1 | 3 | no | - |
| State deep dives | wi-county-sales-1 | Find the county's sale page | WI | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| State deep dives | wi-county-sales-2 | Prepare a sealed bid | WI | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| State deep dives | wi-county-sales-3 | Pay and get the deed | WI | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | co-tax-liens-1 | Find the treasurer's lien sale | CO | yes | no | no - EN+ES ready on PC | 0 | 4 | no | L3, L5 |
| State deep dives | co-tax-liens-2 | Understand the premium | CO | yes | no | no - EN+ES ready on PC | 1 | 2 | no | L3, L5 |
| State deep dives | co-tax-liens-3 | Ask about county-held liens | CO | yes | no | no - EN+ES ready on PC | 1 | 3 | no | L5 |
| State deep dives | co-tax-liens-4 | Follow the lien to a deed | CO | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| State deep dives | mn-tax-forfeited-1 | Find the county's land sale | MN | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | mn-tax-forfeited-2 | Check the land and the costs | MN | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | mn-tax-forfeited-3 | Pay, or buy over the counter | MN | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| State deep dives | mo-tax-sales-1 | Know the August sale | MO | yes | no | no - EN+ES ready on PC | 1 | 6 | no | - |
| State deep dives | mo-tax-sales-2 | From certificate to deed | MO | yes | no | no - EN+ES ready on PC | 1 | 2 | no | L7 |
| State deep dives | mo-tax-sales-3 | Buy from the St. Louis land bank | MO | yes | no | no - EN+ES ready on PC | 1 | 4 | no | - |
| State deep dives | ok-resale-1 | Find the June resale | OK | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| State deep dives | ok-resale-2 | Bid and pay at the resale | OK | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| State deep dives | ok-resale-3 | Buy county-owned property | OK | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| State deep dives | pa-repository-1 | Tell the three sales apart | PA | yes | no | no - EN+ES ready on PC | 1 | 1 | no | - |
| State deep dives | pa-repository-2 | Bid on a repository property | PA | yes | no | no - EN+ES ready on PC | 1 | 4 | no | L1 |
| State deep dives | pa-repository-3 | Wait for the answer and the deed | PA | yes | no | no - EN+ES ready on PC | 1 | 3 | no | - |
| State deep dives | tn-tax-sales-1 | Understand the court sale | TN | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |
| State deep dives | tn-tax-sales-2 | Watch the redemption clock | TN | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |
| State deep dives | tn-tax-sales-3 | Make an offer on county land | TN | yes | no | yes/yes (in bucket) | 1 | 3 | no | L2 |
| State deep dives | al-state-land-1 | Open the State's list | AL | yes | no | no - EN+ES ready on PC | 1 | 3 | no | - |
| State deep dives | al-state-land-2 | Know what you would get | AL | yes | no | no - EN+ES ready on PC | 1 | 2 | no | L6 |
| State deep dives | al-state-land-3 | Ask for a quote, then decide | AL | yes | no | no - EN+ES ready on PC | 1 | 2 | no | L6 |
| State deep dives | wy-tax-sale-1 | Find the county sale | WY | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| State deep dives | wy-tax-sale-2 | Buy a certificate at the draw | WY | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| State deep dives | wy-tax-sale-3 | Hold it, then apply for a deed | WY | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| Practice case studies | case-studies-1 | Walk one Florida listing | FL | yes | no | no - EN+ES ready on PC | 1 | 4 | no | - |
| Practice case studies | case-studies-2 | Walk one Wisconsin offer | WI | yes | no | no - EN+ES ready on PC | 1 | 1 | no | - |
| Practice case studies | case-studies-3 | Walk one Oklahoma bid | OK | yes | no | no - EN+ES ready on PC | 1 | 3 | no | - |
| Practice case studies | case-studies-4 | Know when a record is not ready | LA | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| Due-diligence toolkit | due-diligence-toolkit-1 | Fill in the property checklist | general | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| Due-diligence toolkit | due-diligence-toolkit-2 | Check the map and the flood zone | general | yes | no | no | 1 | 1 | no | - |
| Due-diligence toolkit | due-diligence-toolkit-3 | Ask a title company the right questions | general | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| Due-diligence toolkit | due-diligence-toolkit-4 | Stop at a red flag | general | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| Budget to bid | budget-to-bid-1 | List every published cost | FL | yes | no | no - EN+ES ready on PC | 2 | 2 | no | - |
| Budget to bid | budget-to-bid-2 | Find the fees other offices add | general | yes | no | no - EN+ES ready on PC | 1 | 3 | no | L4 |
| Budget to bid | budget-to-bid-3 | Have the money ready on time | FL | yes | no | no - EN+ES ready on PC | 2 | 3 | no | - |
| After the sale | after-the-sale-1 | Pay, and get the deed recorded | general | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| After the sale | after-the-sale-2 | Know your deed and your title | general | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| After the sale | after-the-sale-3 | Take possession the legal way | general | yes | no | yes/yes (in bucket) | 1 | 3 | no | L4 |
| After the sale | after-the-sale-4 | Close the file and keep records | general | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| Certificates in depth | certificates-in-depth-1 | Compare how states take bids | general | yes | no | no - EN+ES ready on PC | 1 | 6 | no | L3 |
| Certificates in depth | certificates-in-depth-2 | Read the rate with care | general | yes | no | no - EN+ES ready on PC | 1 | 6 | no | L5 |
| Certificates in depth | certificates-in-depth-3 | Service it while you wait | general | yes | no | no - EN+ES ready on PC | 1 | 4 | no | L4 |
| Certificates in depth | certificates-in-depth-4 | Never miss the last date | general | yes | no | no - EN+ES ready on PC | 1 | 5 | no | - |
| Certificates in depth | certificates-in-depth-5 | Reach the deed, or the auction | general | yes | no | no - EN+ES ready on PC | 1 | 6 | no | L5 |
| Over-the-counter and land-bank buying | otc-land-bank-1 | Find lists with no auction day | general | yes | no | yes/yes (in bucket) | 1 | 6 | no | - |
| Over-the-counter and land-bank buying | otc-land-bank-2 | Ask for today's price | general | yes | no | yes/yes (in bucket) | 1 | 6 | no | - |
| Over-the-counter and land-bank buying | otc-land-bank-3 | Make an offer on paper | general | yes | no | yes/yes (in bucket) | 1 | 4 | no | - |
| Over-the-counter and land-bank buying | otc-land-bank-4 | Apply to a land bank | general | yes | no | yes/yes (in bucket) | 1 | 5 | no | - |
| Over-the-counter and land-bank buying | otc-land-bank-5 | Finish the packet and close | general | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| Quizzes and a certificate of completion | quizzes-certificate-1 | See how the quiz works | general | yes | no | no | 1 | 0 | no | - |
| Quizzes and a certificate of completion | quizzes-certificate-2 | Practise three questions | general | yes | no | no - EN+ES ready on PC | 1 | 2 | no | - |
| Quizzes and a certificate of completion | quizzes-certificate-3 | Take the final check | general | yes | no | no | 1 | 0 | no | - |
| Rule-change updates | rule-change-updates-1 | Colorado: seven years, not fifteen | CO | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| Rule-change updates | rule-change-updates-2 | Louisiana: a lien, not the property | LA | yes | no | yes/yes (in bucket) | 1 | 3 | no | - |
| Rule-change updates | rule-change-updates-3 | Florida: two clerks changed their pages | FL | yes | no | yes/yes (in bucket) | 1 | 2 | no | - |
| Rule-change updates | rule-change-updates-4 | Detroit: a new lot policy | MI | yes | no | yes/yes (in bucket) | 1 | 1 | no | - |

(Myth cards are named by topic here rather than by their full myth sentence.)

**Lessons with no quiz question (22):** `record-not-verified`, `liens-check`, `check-bid-sheet`, `after-selling`,
`using-alerts`, `using-language`, `myth-free-houses`, `myth-own-day-you-win`, `myth-wipes-everything`, `myth-tiny-lien`,
`myth-fixed-rate`, `myth-list-is-total`, `fl-laft-1`, `fl-laft-4`, `fl-auctions-1`, `fl-auctions-2`, `fl-auctions-5`,
`fl-certificates-2`, `fl-certificates-3`, `tx-tax-sales-3`, `sc-tax-sales-3`, `co-tax-liens-1`.

**Duplicates.** No state-swapped copies. Similarity was measured two ways: character-level ratio on the 90 privately
loaded lessons (`content\learn-content-import.json`, highest 0.57) and word-set Jaccard on all 151 production rows with
state names masked (highest 0.41, `co-tax-liens-4` vs `rule-change-updates-1`, which legitimately share the Colorado
SB26-144 facts). There is **topic-level overlap between classes**, which matters for a learning path (section 7):
After you win vs After the sale (recording, deed types, quiet title, possession); Money `money-budget` vs the Budget to
bid class; `check-checklist` vs `due-diligence-toolkit-1`; Bidding and certificates in depth vs Certificates in depth.
The three "Check before you commit" / "After you buy" titles in Each kind of sale are per ledger, not copies.

### 2b. Links

- **taxacq.com links in lessons (8 public paths):** `/guides/`, `/guides/lien-states`, `/guides/redemption`,
  `/guides/start`, `/list-your-company`, `/listings/1000-or-less`, `/listings/florida-sold-prices`,
  `/listings/sale-calendar`: all return 200. In-app routes used by `try` links (`#/auctions`, `#/counties`, `#/help`,
  `#/help?topic=how`, `#/lands`, `#/list`, `#/map`, `#/research`, `#/saved`) are pinned by `test_learn.py` against
  `routeFromHash()`.
- **Official sources:** 109 distinct source URLs. A sample of 30 (statutes, clerk / treasurer pages, the ones most
  quoted) was fetched: 29 returned 200, 1 returned 403 to a script. Structural issues found:

| Code | URL (shortened) | Issue | Lessons |
|---|---|---|---|
| L1 | fayettecountypa.org `.../View/9761/Repository-Update-10-7-2025` | A dated repository list from October 2025; the lesson tells the reader to use the newest list. Point to the Tax Claim Bureau page instead. | pa-repository-2 |
| L2 | public-sctn.epropertyplus.com `/landmgmtpub/remote/tenant/getPublicSettings` | A JSON API endpoint, not a page a reader can use. Keep only the `/landmgmtpub/app/base/landing` link. | tn-tax-sales-3 |
| L3 | leg.colorado.gov `crs2024-title-39.pdf` | The 2024 compilation predates SB26-144 (2026 Session Laws ch. 135), which changed lien life and the treasurer's-deed auction. Cite the 2026 compilation or the session law. | co-tax-liens-1, co-tax-liens-2, certificates-in-depth-1 |
| L4 | horrycountysc.gov `.../2026-tax-sale-information.docx` | Information sheet for the December 1, 2026 sale, which has now taken place. Re-check figures before the 2027 sale. | sc-tax-sales-1/2/3, budget-to-bid-2, after-the-sale-3, certificates-in-depth-3 |
| L5 | douglasco.gov treasurer pages | Answer 403 to scripted requests (likely bot protection; may open in a browser). Re-check by hand. | co-tax-liens-1/2/3, certificates-in-depth-2/5 |
| L6 | revenue.alabama.gov `.../2022/06/2017_05_...Instrucitons.pdf` | A 2017 instruction sheet. Confirm it is still the current procedure. | al-state-land-2, al-state-land-3 |
| L7 | revisor.mo.gov `section=140.405` | The 18-month deed-and-record deadline the lesson states is in **RSMo 140.410**, not 140.405 (verified). Add 140.410 as a source. | mo-tax-sales-2 |

---

## 3. Quiz audit (33 quizzes, 131 questions)

Every question was compared with the lesson it points to (`lesson_id`) and, where it states a legal fact, with the
primary source. The statute text was fetched on 2026-12-28 from the official site in each citation.

**Result: 0 wrong keyed answers. 3 doubtful items, 1 note.** All legal facts below are keyed correctly.

### 3a. Legal facts verified against primary law (keyed answer agrees)

| Question | Fact tested | Primary source |
|---|---|---|
| quiz-certificates-in-depth#4 | Florida certificate with no deed application or proceeding is void 7 years after issuance | Fla. Stat. 197.482(1) |
| quiz-state-fl#5, #6 | Florida certificate is a first lien; a deed application leads to a public sale | Fla. Stat. 197.102, 197.502, 197.542 |
| quiz-budget-to-bid#1 | Documentary stamp tax 70 cents per $100 | Fla. Stat. 201.02(1)(a); Pasco Clerk fees page |
| quiz-state-fl#2, #4; quiz-budget-to-bid#4 | Pasco: Lands Available closed in person (Florida-bank cashier's check or cash); balance due before 10 a.m. ET next business day; ACH deposits need five full business days | pascoclerk.com pages 201, 202, 204 (read 2026-12-28) |
| quiz-state-tx#1 | Sale on the first Tuesday of the month, 10 a.m.-4 p.m. | Tex. Tax Code 34.01; Tex. Prop. Code 51.002 |
| quiz-state-tx#3 | Homestead / agricultural land: redeem within two years (from deed recording); other property 180 days | Tex. Tax Code 34.21(a), (e) |
| quiz-state-az#2 | Certificate expires if no foreclosure action within ten years | A.R.S. 42-18127(A) |
| quiz-state-az#3 | Board of Supervisors sells State-held tax-deeded land | A.R.S. 42-18303 |
| quiz-state-sc#1; quiz-after-the-sale#3 | Twelve-month redemption after the delinquent tax sale | S.C. Code 12-51-90(A) |
| quiz-state-mo#1, #2 | Fourth Monday in August sale; certificate first; deed must be taken and recorded within 18 months or the lien is lost | RSMo 140.150/140.170, 140.290, **140.410** |
| quiz-state-tn#2 | Redemption runs from the order confirming the sale: 1 year if delinquent 5 years or less; 180 days if more than 5 and under 8; 90 days if 8 or more | T.C.A. 67-5-2701(a)(1) (CTAS manual) |
| quiz-state-wy#3 | Deed application after four years and within six; notice at least three months before | Wyo. Stat. 39-13-108 |
| quiz-state-ok#1 | Resale on the second Monday of June | 68 O.S. 3125 |
| quiz-state-wi#1 | County must advertise the sale and appraised value | Wis. Stat. 75.69(1) |
| quiz-rule-change-updates#1 | Colorado: new liens last at most seven years; pre-2026 certificates keep fifteen | SB26-144, 2026 Colo. Sess. Laws ch. 135 |
| quiz-rule-change-updates#2; quiz-state-la#1 (first half) | Louisiana since 2026-01-01 auctions a tax lien; monthly rate bid down from 1%, floor 0.7% | La. R.S. 47:2154(D) |
| quiz-state-mn#1 | County sells State-forfeited land, auction first | Minn. Stat. 282.01 |
| quiz-state-mi#1 | No redemption left at the auction (after the foreclosure judgment) | MCL 211.78k, 211.78m |
| quiz-after-you-win#5 | Surplus is not the buyer's | general; see Tyler v. Hennepin County, 598 U.S. 631 (2023) |

County-specific items (Eaton, Horry, Dane, Douglas, Ramsey, Sauk, Fayette, Oklahoma County, St. Louis LRA, Albany,
Alabama DOR) match the lesson text and its cited county page as recorded on the `checked` date; they were not all
re-fetched (see L4-L6 for the ones that need a re-check).

### 3b. Doubtful items (owner decision; DB rows)

| Row | Problem | Proposed correction | Citation |
|---|---|---|---|
| quiz-kinds-in-depth#3 | The keyed answer says the opening bid tells you nothing about value. That is true as a rule of caution, but in Florida the opening bid on homestead property must include one-half of the assessed value, so it is not wholly unrelated to value. | Reword the keyed option to "It is not an estimate of what the property is worth" and keep the explanation. | Fla. Stat. 197.502(6)(c) |
| quiz-otc-land-bank#3 | The keyed answer names two taxing districts; the statute requires the consent of each taxing district (county, municipality and school district). | Name all taxing districts in the keyed option, or ask "who else" as "the other taxing districts". | 72 P.S. 5860.627 |
| quiz-state-la#1 | The keyed definition ties "adjudicated property" only to titles acquired before 2026-01-01. Correct for the East Baton Rouge path the lessons follow, but the post-2026 chapter still provides for property to pass to a political subdivision in other cases. | Add "in these lessons" or "under the old law" to the keyed option; have the definition checked against R.S. 47:2196 ff. before the next edit. | La. R.S. 47:2121 ff. as amended effective 2026-01-01 - flagged for primary-source review, not asserted wrong |

**Note (no change to the key):** quiz-budget-to-bid#1 cites Pasco's fee page, which prints the rate as ".70 cents per
$100"; the statute rate is 70 cents. The keyed math is right; consider citing Fla. Stat. 201.02 in the explanation.

### 3c. Quiz design defects (not answer-key errors)

1. **15 quizzes have 3 questions with a 70 pass mark**, so 2 of 3 (66.7) fails and only a perfect score passes:
   `quiz-state-al, -az, -co, -la, -mi, -mn, -mo, -ok, -pa, -sc, -tn, -tx, -wi, -wy`, and `quiz-quizzes-certificate`.
2. **The State deep dives certificate needs all 15 state quizzes passed** (`submit_learn_quiz` completes a class only when
   every quiz of the course is passed). A learner who studies one state can never finish.
3. **Joke distractors** make answers guessable (an option no adult would choose): `quiz-myths#3`, `quiz-myths#4`,
   `quiz-otc-land-bank#4`, `quiz-otc-land-bank#5`, `quiz-bidding-in-depth#5`, `quiz-kinds-in-depth#5`,
   `quiz-check-from-home#1`, `quiz-after-the-sale#3`, `quiz-money#3`, `quiz-state-tn#3`, `quiz-state-sc#1`,
   `quiz-state-wy#1`, `quiz-state-mo#1`. Replace each with a plausible misconception.
4. A failed attempt returns only which questions were wrong and their `lesson_id`; the explanation (`why`) is shown only
   after a pass. That is intended (keeps the key private) and fine.

---

## 4. The student journey in code

| Step | Where | What happens | Can it be completed? |
|---|---|---|---|
| 1. Registration | `index.html` sign-in card; `app.js` `showApp()` (5546) | E-mail + password or Google; e-mail confirmation (Supabase built-in sender, rate-limited per hour, `app.js` `signUpErrorText`). | Yes. 22 accounts exist. |
| 2. Account approval | `is_approved()` = `profiles.approved` OR trial OR `open_access()` | `app_settings.open_access.enabled = true` ("Free period, owner 2026-11-22"), so every signed-in account is approved. | Yes, automatically. |
| 3. Find Learn | in-app footer "Video tutorials" -> `#/learn` (`app.js:24939`); Buyer's Guide hero (`buyers-guide.js:408`); search rows (`app.js:19998`) | Not in the header or account menu (menu is capped, `tests/audit/simpler-app.mjs`). | Hard: see section 5. |
| 4. Access request | `learn.js:216-259` -> `request_learn_access()` | One pending row per class; card shows "Requested". **No e-mail, no badge, no alert to the administrator** (`docs/learn.md`). | Only if the learner finds the button. 1 request in 12 days. |
| 5. Approval | admin.html People -> Course requests -> `admin_learn_decide()` | Manual; is seen only when the owner opens that admin card. The one request waited 3 days. | **Bottleneck.** Nobody is told a request is waiting, and the learner is not told when it is approved (no e-mail). |
| 6. Enrollment / open class | `learnAccess()` (`app.js:9754`), `learn_can_read()` | Reads `learn_grants` for `ALL` or the class. There is no separate enrollment; the grant is the enrollment. | Yes once granted. 20 of 22 accounts have no grant. |
| 7. Lesson | `toggleClass()` (`learn.js:263`), `loadLearnClass()`, `loadLearnExtras()` | Lessons, signed video URL (1 h), captions. 82 lessons show no video (62 because they were never uploaded). | Yes. |
| 8. Lesson completion | `learn.js:593-598` | "Mark as done" saves to **`localStorage` only**; `lesson_finished` goes to `product_events` only for signed-in users and is not tied to the class. The server never knows a lesson was finished; it is lost on another device or a cleared browser. | Works in the browser, **invisible to the business**. This is why "lessons completed" reads 0: it is not measured. |
| 9. Quiz | `learn_quiz()` / `submit_learn_quiz()` | Server-graded, pass 70, 20 tries a day. | Yes; 15 quizzes need a perfect score (3c.1). |
| 10. Class completion | inside `submit_learn_quiz()` | Inserts `learn_completions` when every quiz of the class is passed. | Yes, except State deep dives needs 15 state quizzes (3c.2). |
| 11. Certificate | `issue_learn_certificate()` | Needs the completion and a typed name 2-80 chars; printable page. | Yes, never reached. |

**Why 0 lessons are recorded as completed:**
1. **Access.** Classes are locked per account behind a manual grant. 20 of 22 accounts cannot open any class; the
   request button is three screens deep, triggers no alert, and the one request waited 3 days for approval.
2. **Measurement.** Lesson completion is never written to the database (browser storage only). Even a learner who
   finishes every lesson shows as 0. Only quiz attempts, completions and certificates are server-side, and the one
   learner with access has made 0 quiz attempts.
3. **Discovery** (section 5): the in-app Learn page is behind sign-in and linked only from a footer, a Buyer's Guide
   link and search results; the public landing page does not link to `/learn/` at all.

---

## 5. Activation blockers

- **Is Learn behind sign-in?** The in-app Learn page (`#/learn`, with the classes) is: the app shell is shown only by
  `showApp()` after a session exists. The 12 free tutorials are public at `/learn/<id>` and `/learn/` (in the sitemap),
  and `/learn/` lists the 19 classes as Locked with "Signed-in members can ask for access on the Learn page in the app"
  (`scripts/build_public_guides.py:1421`), with no link to sign up.
- **From the home page (taxacq.com):** the signed-out page's footer column titled "Learn" (`public/index.html:202-203`,
  same block in the 14 state pages) links to `/guides/start`, `/guides/`, YouTube ("Video tutorials", or the intro video
  player) and `/guides/start#states`. **No link to `/learn/` or to the classes.** The public guide pages' header does have
  "Learn".
- **Clicks to the first class lesson for a new visitor (best case):** home -> Create account (1) -> confirm e-mail
  (outside the site) -> sign in (2) -> app opens on the list -> scroll to footer "Video tutorials" (3) -> scroll to
  Classes -> "Request access to all classes" (4) -> **wait for a manual approval (days)** -> come back, "Open class" (5)
  -> open a lesson (6). Six clicks, an e-mail round-trip and an unbounded human wait.
- **Clicks to a free tutorial:** from a search engine, 0 (sitemap lists all 12). From the home page: no direct path;
  via Free county guides -> header Learn -> lesson = 3.
- The in-app footer label "Video tutorials" undersells the page (it holds lessons, classes, quizzes, state cards).
- Anonymous lesson reading on the public pages is not measured at all (`track()` requires a signed-in user).

---

## 6. Gap against the target curriculum

Status: **C** covered, **P** partial, **M** missing. "Lesson" = the best existing lesson id(s).

### Beginner foundation (10)

| # | Topic | Status | Lesson(s) |
|---|---|---|---|
| 1 | What a tax sale is and why property is sold | C | start-three-ways, before-not-foreclosure, free auctions-find |
| 2 | Lien vs deed vs redeemable deed vs hybrid | C | start-lien-deed, before-redeemable-deed, az-state-cp-1 |
| 3 | Over-the-counter, adjudicated, forfeited, land bank | C | otc-land-bank-1..5, la-adjudicated-1, mn-tax-forfeited-3 |
| 4 | Vocabulary | C | start-words |
| 5 | Redemption and the redemption period | C | before-redeemable-deed, liens-after, tn-tax-sales-2, tx-tax-sales-4 |
| 6 | Interest, premium, bid-down, rotational / random | C | bid-how, bid-premiums, certificates-in-depth-1/2 |
| 7 | Who can buy, registration, taxpayer forms | C | before-who-can-buy, tx-tax-sales-2 |
| 8 | How a sale day runs (online platforms, deposits, payment deadlines) | P | fl-auctions-4, budget-to-bid-3, ok-resale-2; no general "register on an online auction platform" lesson |
| 9 | Myths and risks | C | myths (11), free *-risks lessons |
| 10 | Reading an official notice / using official sources first | P | record-origins, rule-change-updates-4, start-labels; no lesson on reading a sale advertisement line by line |

### Research and due diligence (10)

| # | Topic | Status | Lesson(s) |
|---|---|---|---|
| 1 | Parcel identity: number, legal description, address | C | check-checklist, tx-tax-sales-2 |
| 2 | Title and surviving claims (federal liens, municipal, HOA) | P | before-liens-survive, check-liens-occupancy, due-diligence-toolkit-3; **IRS 120-day right of redemption and bankruptcy stays are only named in general terms** |
| 3 | Occupancy and inspection from the street | C | check-liens-occupancy |
| 4 | Flood, wetlands, environmental | C | check-flood, due-diligence-toolkit-2 |
| 5 | Zoning and land use | C | check-zoning |
| 6 | Access, slivers, landlocked, condos / common areas | C | check-slivers |
| 7 | Valuation (comparable sales, assessed vs market) | **M** | only a mention in money-budget; no lesson on estimating value |
| 8 | Costs and maximum bid | C | money-full-cost, money-budget, check-bid-sheet, budget-to-bid-1..3 |
| 9 | Reading GIS maps and the county record | P | record-pictures, due-diligence-toolkit-2 (no video for record-*) |
| 10 | Red flags and when to walk away | C | due-diligence-toolkit-4 |

### Acquisition and post-sale (8)

| # | Topic | Status | Lesson(s) |
|---|---|---|---|
| 1 | Bidding and paying | C | bid-how, fl-auctions-4, wi-county-sales-2 |
| 2 | Recording the deed | C | after-recording, after-the-sale-1 |
| 3 | Quiet title and title insurance | C | after-quiet-title, after-the-sale-2 |
| 4 | Possession and occupants (legal process) | C | after-possession, after-the-sale-3 |
| 5 | Surplus funds | C | after-surplus |
| 6 | Taxes, insurance and records after purchase | C | money-taxes-after, after-the-sale-4 |
| 7 | Selling / exit | P | after-selling (no quiz question, no video in bucket) |
| 8 | Certificate servicing to deed or foreclosure | C | bid-servicing, certificates-in-depth-3..5, az-state-cp-2 |

### State-specific real differences (15 states)

All 15 states in the data have a State deep dive group (FL 13 lessons, TX 4, SC 4, CO 4, MI/LA/AZ/WI/MN/MO/OK/PA/TN/AL/WY
3 each) and one state quiz. Partial spots: Florida's three paths are covered, but **Texas, Louisiana, Colorado, South
Carolina, Missouri, Pennsylvania and Alabama have no video in the bucket** (finished on the PC for all but three FL
lessons). Only one county is used per state in most states, so county-by-county variation is described, not shown.

**Summary:** foundation 8 C / 2 P / 0 M; research 7 C / 2 P / 1 M; post-sale 7 C / 1 P / 0 M.

---

## 7. Primary beginner path: "Learn to Buy Your First Tax-Sale Property"

Goal: one obvious path from zero to a first informed purchase, built from existing lessons. 24 existing lessons +
4 new ones, about 3 hours including videos.

| Module | Order | Lesson | Status | Video |
|---|---|---|---|---|
| 1. How tax sales work | 1 | start-three-ways | existing | ready on PC |
| | 2 | start-lien-deed | existing | ready on PC |
| | 3 | before-not-foreclosure | existing | in bucket |
| | 4 | before-redeemable-deed | existing | in bucket |
| | 5 | start-words | existing | ready on PC |
| | 6 | myth cards: myth-free-houses, myth-own-day-you-win, myth-wipes-everything, myth-list-is-total | existing | in bucket |
| 2. Pick your state and a property | 7 | start-labels | existing | ready on PC |
| | 8 | **NEW: "Your state's sale in one page"** - opens the learner's state group in State deep dives (data-driven: picks the `group` for the state chosen in the header) | new (wrapper, no new facts) | uses state videos |
| | 9 | record-card | existing | none (record) |
| | 10 | record-acquire | existing | none (record) |
| | 11 | record-number | existing | none (record) |
| 3. Check it from home | 12 | check-checklist | existing | ready on PC |
| | 13 | check-slivers | existing | none |
| | 14 | check-flood | existing | ready on PC |
| | 15 | check-zoning | existing | none |
| | 16 | check-liens-occupancy | existing | ready on PC |
| | 17 | before-liens-survive | existing | in bucket |
| | 18 | **NEW: "Federal liens, bankruptcy and other claims that change the plan"** (IRS redemption right, 26 U.S.C. 7425(d); automatic stay, 11 U.S.C. 362) | new | - |
| | 19 | **NEW: "What is it worth? Comparable sales without a paid tool"** | new | - |
| 4. Money and the bid | 20 | money-full-cost | existing | in bucket |
| | 21 | money-budget | existing | in bucket |
| | 22 | check-bid-sheet | existing | none |
| | 23 | **NEW: "Register, deposit and bid on an online sale"** (general; per-state facts stay in the Buyer's Guide) | new | - |
| | 24 | bid-how | existing | in bucket |
| 5. After you win | 25 | after-recording | existing | ready on PC |
| | 26 | after-quiet-title | existing | ready on PC |
| | 27 | after-possession | existing | ready on PC |
| | 28 | money-taxes-after | existing | in bucket |

Lessons to write: 4 (rows 8, 18, 19, 23). Row 8 is a wrapper, not new content. Free tutorials (`available-*`,
`auctions-*`, `liens-*`) stay public and are linked from module 1 as optional pre-reading.

**Final assessment.** 20 questions, server-graded with the existing `submit_learn_quiz()` machinery: 4 per module, at
least 12 reused from existing quizzes (start-here, check-from-home, money, after-you-win, before-you-buy, myths) and 8
new, including 2 drawn from the learner's state quiz. Pass mark 80 (16 of 20). Twenty tries a day as now; wrong
answers point to their lesson.

**Certificate rule.** Issue "Learn to Buy Your First Tax-Sale Property - completion of an educational course, not a
licence" when (a) every lesson in the path is marked finished on the server and (b) the final assessment is passed at
80 or more. Module quizzes are practice and do not block. Implementation: a new `learn_courses` row (`first-purchase`),
a path table (`learn_path_items(path_id, lesson_id, sort)`) so lessons are not copied out of their classes, a
server-side `learn_progress(user_id, lesson_id, finished_at)` table written by "Mark as done", and one final quiz in
`learn_quizzes` for the course. Needs a migration and owner approval.

**Access rule for the path.** Open to every signed-in account (no request), so it can be the default first thing a new
account sees.

---

## 8. Safe to fix now

**R** = repository only (frontend / scripts, ship in a normal PR). **DB** = needs a production database or storage
write (owner approval). Items are in order of impact.

| # | Kind | Where | Change |
|---|---|---|---|
| 1 | DB | `learn_can_read()` / `learn_grants` | While the free period lasts, open every class to every approved account: either `learn_can_read` returns `is_approved()` for all classes, or one `ALL` grant per approved profile (21 rows). Removes the manual gate that blocks 20 of 22 accounts. Keep the request flow for later paid classes. |
| 2 | DB (storage + `learn_videos`) | admin.html People -> "Class content and videos"; `scripts/prepare_course_videos.py` | Upload the 62 lessons whose EN + ES videos are finished in `C:\AI\taxacq-courses\final` (list in section 1 / section 2 "ready on PC"). Uses the administrator's session; must be done by the owner. Raises video coverage from 69 to 131 of 151. |
| 3 | DB (migration) | new `learn_progress` table; `public/learn.js:593-598`; `public/app.js` | Record "Mark as done" on the server for signed-in users (keep localStorage as the offline copy). Without it lesson completion cannot be measured. |
| 4 | R | `public/index.html:203` and the same footer line in `al/az/co/la/mi/mn/mo/ok/pa/sc/tn/tx/wi/wy.html` | Add `<li><a href="/learn/">Free lessons</a></li>` to the "Learn" footer column. |
| 5 | R | `public/app.js:24939` | Rename the in-app footer link "Video tutorials" (to `#/learn`) to "Lessons and classes"; add the matching `lang-es.js` entry. |
| 6 | R | `scripts/build_public_guides.py:1421` (public `/learn/` Classes paragraph) | Add a "Create a free account" link (`/?signup=1`) and one sentence on how to open the classes. |
| 7 | R | `public/learn.js:222` | Classes intro: say how long approval takes or, after item 1, replace with "Open any class" (no request). |
| 8 | R (product decision) | app header / account menu; `tests/audit/simpler-app.mjs` | Add "Learn" as a top-level entry; the menu cap test must be updated with it. |
| 9 | R | `public/index.html:210` and state pages | The footer "States" row lists 14 states; add Wyoming (`wy.html` exists). |
| 10 | DB | `learn_quiz_questions` quiz-kinds-in-depth#3, quiz-otc-land-bank#3, quiz-state-la#1 | Reword as in 3b. |
| 11 | DB | `learn_quizzes` quiz-state-* (14) and quiz-quizzes-certificate | Add a 4th question each, or set `pass_mark` to 66 for 3-question quizzes. |
| 12 | DB (function) | `submit_learn_quiz()` completion rule for `state-deep-dives` | Complete per state group (or issue a per-state certificate) instead of requiring all 15 state quizzes. |
| 13 | DB | `learn_quiz_questions` rows in 3c.3 (13 rows) | Replace joke distractors with plausible misconceptions. |
| 14 | DB | `learn_content` sources: pa-repository-2 (L1), tn-tax-sales-3 (L2), co-tax-liens-1/2 and certificates-in-depth-1 (L3), mo-tax-sales-2 (L7) | Replace or add the source URLs as in section 2b; re-check L4 (Horry, 6 lessons), L5 (Douglas, 5) and L6 (Alabama, 2) by hand. |
| 15 | DB | US spelling in `learn_content` after-selling, bid-how, check-checklist, check-liens-occupancy, check-slivers, quizzes-certificate-2/3, record-pictures, using-helpers; `learn_courses` quizzes-certificate; `learn_quiz_questions` quiz-case-studies#2, quiz-check-from-home#1/#2, quiz-otc-land-bank#3/#4, quiz-quizzes-certificate#3, quiz-using-taxacq-more#5 | neighbour -> neighbor, practise -> practice, centre -> center, colour/favourite -> color/favorite. "licence" -> "license" everywhere (also the certificate line in `public/learn.js` and `docs/learn.md` if kept consistent). |
| 16 | DB | `learn_quiz_questions` | Add at least one question for each of the 22 lessons that have none (section 2). |
| 17 | R | admin.html People tab | Show a count badge for pending course requests on the admin landing (until item 1 makes requests unnecessary). |
| 18 | DB (content) | new lessons | Write the 4 path lessons in section 7 and record the 20 missing videos (6 need the owner's signed-in demo window). |

Count: 18 items. 7 are repository-only (4, 5, 6, 7, 8, 9, 17). 11 need production database / storage writes or
migrations (1, 2, 3, 10, 11, 12, 13, 14, 15, 16, 18). Every DB item needs the owner's approval before anything is
written.

---

## Method and evidence

- Database: `information_schema`, `learn_*` tables, `storage.objects` (bucket `learn-videos`), `pg_get_functiondef` of
  `is_approved`, `open_access`, `learn_can_read`, `request_learn_access`, `learn_quiz`, `submit_learn_quiz`,
  `issue_learn_certificate`; `product_events` counts; `profiles` counts only.
- Code: `public/learn.js`, `public/app.js` (9659-9840, 18583, 24939, 4567, 5546), `public/index.html`,
  `scripts/build_public_guides.py`, `docs/learn.md`, `tests/python/test_learn.py`.
- Private folder (read only): `content\VIDEO-MATRIX.md`, `content\learn-content-import.json`, `final\` file names.
- Web: 8 taxacq.com paths and 30 official source URLs requested by status; statute text read for Fla. Stat. 197.482,
  Tex. Tax Code ch. 34, A.R.S. 42-18127, S.C. Code 12-51-90, RSMo 140.410, La. R.S. 47:2153-2154, SB26-144 session
  law, Wyo. Stat. title 39, CTAS manual (T.C.A. 67-5-2701), and Pasco Clerk pages 201/202/204.
- Not done: no sign-in, no browser session, no writes, no e-mail; county pages other than Pasco were not re-read.
