# TAXACQ Learn: course classification (free vs premium)

Date: 2026-12-28. Status: **proposal, nothing applied.** No price is set or published here, no payment is active, and
no database row was changed. Every count below was read from production (Supabase `cqnnnvpbocafuvpzfbzu`, SELECT only)
on 2026-12-28 and from the private course folder (read only).

Owner direction (2026-12-28): classes become paid products soon. Not all 19 classes are free. Free introductory
content attracts and converts; premium content earns.

**This repository is public.** Lessons are described here in our own words from reading their production rows; no
lesson text, quiz question or answer is reproduced. Learners are never named.

Related: `docs/audits/LEARN_COMPLETION_AUDIT.md` (lesson-by-lesson status), `docs/education/VIDEO_TO_LESSON_MAP_62.md`,
`docs/education/ENTITLEMENT_ARCHITECTURE.md`, `docs/business/TAXACQ_MONETIZATION_PLAN.md`.

---

## 1. Result

| | Courses | Lessons |
|---|---|---|
| **FREE** courses | **6** | 37 |
| **PREMIUM** courses | **13** | 114 |
| of which free *preview* lessons inside premium courses | - | 20 (5 named lessons + one "find the sale" lesson per state, 15; Florida's is `fl-auctions-1`) |
| Lessons a free account can read | - | **57 of 151** |
| Lessons that need Education Premium | - | **94 of 151** |
| New lessons to write for the free beginner path | - | 4 (one is a wrapper with no new facts) |

Principles used for the split:

1. **Safety stays free.** Anything that stops a beginner losing money (myths, surviving claims, "a deed is not a clean
   title", lawful possession, "before you pay for a course") is free. This matches the monetization plan's rule
   "never paywall safety information".
2. **Product help stays free.** Lessons that teach TAXACQ's own screens drive property research and retention;
   paywalling them would cut the investor funnel.
3. **Premium = depth, state specifics, worksheets, worked cases and ongoing updates.** That is where the time saved is.
4. **Each premium course is teased by at least one free lesson** (section 4), so the free path ends at a clear,
   specific "next class".

### 1a. Commercial facts the owner should weigh

- **The classes are short.** Every class is 4-13 minutes of lessons plus a quiz (state deep dives: about 75 minutes
  across 15 states, 4-6 minutes per state). The whole premium library is about 2.5 hours. Selling single 6-minute
  courses separately is unlikely to work; **an Education Premium bundle** (all premium classes, quizzes, certificates
  and rule-change updates) is the realistic first product. Per-course sale stays possible in the design.
- **Overlap inside premium** (audit section 2): After you win vs After the sale; Money (`money-budget`) vs Budget to
  bid; Bidding and certificates in depth vs Certificates in depth; `check-checklist` vs `due-diligence-toolkit-1`.
  A buyer paying for both of a pair will notice. Recommend presenting them as tracks (section 5) and merging or
  differentiating before charging.
- **27 of the 94 premium lessons were public until 2026-12-14** (they are 27 of the 61 lessons seeded by migration 065:
  `kinds-in-depth` 6, `check-from-home` 6, `money` 4, `after-you-win` 6, `bidding-in-depth` 5). Their text is no longer
  in the current repository, but it remains in the public repository's git history and was served in the public
  `learn.json` before that date. Premium value for these 27 rests on the videos, quizzes, certificate and any rewrite,
  not on secrecy of the text. See `ENTITLEMENT_ARCHITECTURE.md` section 1.6.
- **Fix before charging** (audit 3c): State deep dives completes only after all 15 state quizzes; 15 three-question
  quizzes need a perfect score at pass mark 70; 13 joke distractors. A paying learner will hit these first.

---

## 2. All 19 courses

Columns: **Lessons** = production `learn_content` rows. **Video** = lessons with EN + ES video in the bucket today /
finished on the PC but not uploaded (`VIDEO_TO_LESSON_MAP_62.md`) / none. **Est. time** = the larger of (EN video
minutes measured with ffprobe) and (lesson words at 150 wpm), plus 0.5 min per quiz question; rounded. **Q** = quiz
questions. **Prereq** = recommended order; nothing is enforced except where stated.

| # | Course id | Title | Lessons | What it actually teaches (from the lesson rows) | Tier | Reason (one line) | Prereq | Video (bucket / PC / none) | Q | Est. time |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `start-here` | Start here | 5 | Why governments sell for unpaid taxes and the three things they sell; lien, deed and redeemable-deed states; what TAXACQ's "Offered / County by county / Not verified yet" labels mean; a first-ten-minutes tour of the site; a glossary of the words on sale notices. | **FREE** | The front door: converts visitors and makes every other class understandable. | none | 0 / 4 / 1 | 5 | ~9 min |
| 2 | `reading-a-record` | Reading a property record | 6 | How to read a TAXACQ property card: the stamp and kind of sale, what a figure is and is not, the "How to acquire" block, where each fact came from, what a gap ("not verified") means, and what aerial pictures do and do not show. | **FREE** | Product onboarding: makes property research (the investor product) usable and trusted. | Start here | 0 / 0 / 6 | 5 | ~10 min |
| 3 | `kinds-in-depth` | Each kind of sale, in depth | 6 | For Available, Auctions and Liens & Certificates: what to check before committing money, and what happens after you buy (deed or certificate, recording, redemption, payout). | **PREMIUM** | Depth beyond the 12 free public tutorials (find / buy / risks) per kind of sale. | Start here | 0 / 6 / 0 | 5 | ~10 min |
| 4 | `before-you-buy` | Before you buy | 5 | Who may buy (people, companies, buyers abroad, tax forms in general terms); tax sale vs mortgage foreclosure; claims that can survive a tax sale; redeemable deeds (Texas example); a neutral checklist before paying for any course. | **FREE** | Safety and trust; a "before you pay for a course" lesson cannot sit behind a paywall. | Start here | 5 / 0 / 0 | 5 | ~10 min |
| 5 | `check-from-home` | Check from home | 6 | Due diligence from a desk: an ordered checklist; slivers, landlocked lots and condo common areas; flood, wetlands and environmental flags; zoning vs land-use codes; liens, code cases and occupants; TAXACQ's bid-sheet checklist. | **PREMIUM** (`check-checklist` free preview) | Core research skill that saves money; the checklist itself is the free teaser. | Start here, Reading a record | 0 / 3 / 3 | 5 | ~9 min |
| 6 | `money` | Money | 4 | The full cost beyond the list figure; setting a written limit by working backwards from value; how buyers pay (wires, certified funds, deposits, lenders); taxes and insurance after you own it. | **PREMIUM** (`money-full-cost` free preview) | Budgeting depth; the "full cost" warning stays free. | Start here | 4 / 0 / 0 | 4 | ~7 min |
| 7 | `after-you-win` | After you win | 6 | Recording the deed; tax-deed types and warranties; quiet title and title insurance; possession through the courts, occupants and insurance; selling a tax-sale property; surplus money and whose it is. | **PREMIUM** (`after-recording`, `after-possession` free previews) | Post-sale depth; recording and lawful possession stay free for safety. | Start here | 0 / 6 / 0 | 5 | ~10 min |
| 8 | `bidding-in-depth` | Bidding and certificates in depth | 5 | Bid-up vs bid-down vs other methods; premiums, interest and payouts on redemption; buying county-held certificates and assignments; servicing a certificate (later taxes); tracking many properties in My Research. | **PREMIUM** (`bid-how` free preview) | Investor-level method; how bidding works in general is the teaser. | Start here | 5 / 0 / 0 | 5 | ~9 min |
| 9 | `using-taxacq-more` | Using TAXACQ, every feature | 7 | County Intelligence and the Buyer's Guide; Compare; saved searches, Watch a county and alerts; My Research; the public pages (calendar, low-amount lists, sold prices); who can help finish a purchase; Spanish, Listen and installing the app. | **FREE** | Feature help drives search, saves, alerts and return visits; never paywall product help. | none | 0 / 3 / 4 | 5 | ~9 min |
| 10 | `myths` | Myth vs fact | 11 | Eleven common beliefs (free houses for back taxes, liens always pay, own it the day you win, the deed wipes every claim, fixed certificate rate, cheapest is best, list figure is the total, ...) each with the general fact and a Buyer's Guide link. | **FREE** | Top-of-funnel and shareable; protects beginners from the most common losses. | none | 11 / 0 / 0 | 5 | ~13 min |
| 11 | `state-deep-dives` | State deep dives | 58 | One group per state (FL 13 lessons in three paths; TX, SC, CO 4; MI, LA, AZ, WI, MN, MO, OK, PA, TN, AL, WY 3): where the official list or sale is, registration, deposits, bidding method, payment deadlines, redemption, deed, and the county-held / over-the-counter path, each with dated official sources and one example county. | **PREMIUM** (one "find the sale" lesson per state free: 15 previews; Florida = `fl-auctions-1`) | The most specific, most researched content; the per-state "find the sale" lesson is the teaser and points to official sources. | Start here | 28 / 27 / 3 | 48 (15 quizzes) | ~75 min (4-6 min a state) |
| 12 | `case-studies` | Practice case studies | 4 | Four worked walk-throughs of real public records (Florida county list, Wisconsin county offer, Oklahoma county-owned bid, a Louisiana open-data row that is not ready), owner names left out. | **PREMIUM** | Applied practice is classic paid value. | Check from home | 0 / 4 / 0 | 4 | ~7 min |
| 13 | `due-diligence-toolkit` | Due-diligence toolkit | 4 | A fillable property checklist; appraiser and flood maps; questions to take to a title company; red flags that mean stop and get it in writing. | **PREMIUM** | Worksheets and checklists are paid tools. | Check from home | 3 / 0 / 1 | 4 | ~7 min |
| 14 | `budget-to-bid` | Budget to bid | 3 | A worksheet that adds every published cost (Pasco, FL example), fees other offices add (three official examples), and payment deadlines and deposits. | **PREMIUM** | Worksheet-based; overlaps Money, so sell inside a track. | Money | 0 / 3 / 0 | 5 | ~6 min |
| 15 | `after-the-sale` | After the sale | 4 | Paying and recording (Florida example), deed and title, lawful possession, surplus, and closing the file with records. | **PREMIUM** | Post-sale checklist; overlaps After you win (merge or differentiate). | After you win | 4 / 0 / 0 | 4 | ~6 min |
| 16 | `certificates-in-depth` | Certificates in depth | 5 | How states take bids; reading a maximum rate with care; servicing a certificate and later taxes; expiry limits; reaching the deed or the auction; a tracking sheet. | **PREMIUM** | Lien-investor depth; overlaps Bidding in depth. | Bidding in depth | 0 / 5 / 0 | 5 | ~8 min |
| 17 | `otc-land-bank` | Over-the-counter and land-bank buying | 5 | Lists with no auction day; asking for today's price; paper offers (appraised value, committee approval); land-bank applications and intended use; a complete application packet. | **PREMIUM** | Specific, procedural, time-saving. | Start here | 5 / 0 / 0 | 5 | ~7 min |
| 18 | `quizzes-certificate` | Quizzes and a certificate of completion | 3 | How class quizzes work, a three-question practice, and how the dated completion certificate is earned (not a license). | **FREE** | Explains the certificate that premium classes award; it is a teaser, not content. | none | 0 / 1 / 2 | 3 | ~4 min |
| 19 | `rule-change-updates` | Rule-change updates | 4 | Dated notes when an official rule changes: Colorado lien term (SB26-144), Louisiana's 2026 lien sale, two Florida clerk page changes, Detroit Land Bank lot policy. | **PREMIUM** | Ongoing value that justifies renewal; the underlying rules remain free in the Buyer's Guide and state guides. | none | 4 / 0 / 0 | 4 | ~6 min |

Totals: 151 lessons; video in bucket 69, finished on PC 62, none 20 (matches the audit). Free courses: about 55 minutes.
Premium courses: about 2 h 35 min including state deep dives.

**Alternative the owner may prefer:** make `rule-change-updates` free for trust (law changes are safety facts). This
document keeps it premium because the same facts stay free in the Buyer's Guide, and a premium "what changed" feed is
the clearest reason to renew.

---

## 3. Free beginner path: "Learn to Buy Your First Tax-Sale Property"

A new free course (`first-purchase`, tier FREE) built from existing lessons through a path table, so no lesson is
copied out of its class (design in `ENTITLEMENT_ARCHITECTURE.md`). It is open to every signed-in account with no
request. It is deliberately leaner than the audit's 28-step draft (section 7 of the audit): it teaches enough to make
a first *informed* decision and hands each deeper topic to a named premium class.

Status: **existing** = row in production; **preview** = an existing lesson in a premium course, readable free;
**NEW** = still to write. Video: bucket / PC (finished, not uploaded) / none.

| Module | # | Lesson id | Title | Course | Status | Video | Teases (premium) |
|---|---|---|---|---|---|---|---|
| 1. How tax sales work | 1 | `start-three-ways` | Three ways to buy | start-here | existing | PC | kinds-in-depth, otc-land-bank |
| | 2 | `start-lien-deed` | Lien states, deed states and redeemable deeds | start-here | existing | PC | certificates-in-depth, bidding-in-depth |
| | 3 | `before-not-foreclosure` | Tax sale or mortgage foreclosure? | before-you-buy | existing | bucket | - |
| | 4 | `before-redeemable-deed` | Redeemable deeds | before-you-buy | existing | bucket | state-deep-dives (Texas) |
| | 5 | `start-words` | Words you will see | start-here | existing | PC | bidding-in-depth |
| | 6 | `myth-free-houses`, `myth-own-day-you-win`, `myth-wipes-everything`, `myth-list-is-total` | four myth cards | myths | existing | bucket | after-you-win, due-diligence-toolkit, money |
| 2. Your state and one property | 7 | `start-labels` | What the Offered / County by county / Not verified labels mean | start-here | existing | PC | state-deep-dives |
| | 8 | `start-first-minutes` | Your first ten minutes on TAXACQ | start-here | existing | none | using-taxacq-more (free) |
| | 9 | **NEW-1** | Your state's sale in one page | first-purchase | **NEW (wrapper)**: opens the learner's state preview lesson and the free Buyer's Guide state page; no new facts | uses state video | **state-deep-dives** |
| | 10 | `record-card` | The card at a glance | reading-a-record | existing | none | - |
| | 11 | `record-number` | What the number means | reading-a-record | existing | none | money, budget-to-bid |
| | 12 | `record-acquire` | How to acquire | reading-a-record | existing | none | otc-land-bank |
| 3. Check it from home | 13 | `check-checklist` | Your due-diligence checklist | check-from-home | **preview** | PC | **check-from-home, due-diligence-toolkit** |
| | 14 | `before-liens-survive` | Claims that may survive a tax sale | before-you-buy | existing | bucket | due-diligence-toolkit |
| | 15 | **NEW-2** | Federal liens, bankruptcy and other claims that change the plan (IRS right of redemption, 26 U.S.C. 7425(d); automatic stay, 11 U.S.C. 362) | first-purchase | **NEW** | - | after-the-sale |
| | 16 | **NEW-3** | What is it worth? Comparable sales without a paid tool | first-purchase | **NEW** (fills the audit's only "missing" topic) | - | case-studies |
| 4. Money and the bid | 17 | `money-full-cost` | The full cost | money | **preview** | bucket | **money, budget-to-bid** |
| | 18 | **NEW-4** | Register, deposit and bid on an online sale (general; per-state facts stay in the Buyer's Guide) | first-purchase | **NEW** | - | state-deep-dives |
| | 19 | `bid-how` | How bidding works | bidding-in-depth | **preview** | bucket | **bidding-in-depth, certificates-in-depth** |
| 5. After you win | 20 | `after-recording` | Recording and your documents | after-you-win | **preview** | PC | **after-you-win, after-the-sale** |
| | 21 | `after-possession` | Possession, occupants and insurance | after-you-win | **preview** (safety: lawful process only) | PC | after-the-sale |

Counts: 20 existing lessons (4 of them myth cards, 5 previews) + 4 NEW (1 wrapper) + the learner's one state preview.
Estimated time: about 45 minutes including the final check. Videos: 7 of the 20 existing lessons (`start-three-ways`,
`start-lien-deed`, `start-words`, `start-labels`, `check-checklist`, `after-recording`, `after-possession`) are only
on the PC and need the upload in `VIDEO_TO_LESSON_MAP_62.md`; `start-first-minutes` and the 3 `record-*` lessons have
no video (the `record-*` ones need the owner's signed-in demo window).

**Final check:** 20 questions, server-graded by the existing `submit_learn_quiz()`, pass mark 80 (16 of 20); at least
12 reused from existing quiz questions that point at path lessons, 8 new (covering NEW-2..NEW-4 and the state
preview lesson). State quizzes stay with the premium State deep dives. Wrong answers point to their lesson, as today.

**Certificate:** "Learn to Buy Your First Tax-Sale Property - completion of a free educational course, not a license",
issued when every path lesson is marked finished **on the server** (`learn_progress`, new) and the final check is
passed. The free certificate is distinct from premium class certificates.

**End of path (the conversion moment):** a single screen listing the five premium tracks in section 5, each with the
preview lesson the learner just finished. No price is shown until the owner sets one.

---

## 4. Which free lessons tease which premium course

| Free lesson(s) | Premium course it points to |
|---|---|
| `start-three-ways`, `record-acquire` | `kinds-in-depth`, `otc-land-bank` |
| `start-lien-deed`, `start-words`, `myth-fixed-rate`, `myth-always-pays`, `myth-lien-becomes-deed`, `bid-how` (preview) | `bidding-in-depth`, `certificates-in-depth` |
| `start-labels`, `before-who-can-buy`, `before-redeemable-deed`, the 15 state preview lessons | `state-deep-dives` |
| `record-number`, `myth-list-is-total`, `myth-cheapest-best`, `money-full-cost` (preview) | `money`, `budget-to-bid` |
| `record-origins`, `record-not-verified`, `record-pictures`, `before-liens-survive`, `myth-wipes-everything`, `check-checklist` (preview) | `check-from-home`, `due-diligence-toolkit`, `case-studies` |
| `myth-own-day-you-win`, `after-recording` (preview), `after-possession` (preview), `using-helpers` | `after-you-win`, `after-the-sale` |
| `using-research` | `certificates-in-depth` (tracking sheet), `bidding-in-depth` (`bid-tracking`) |
| `quizzes-certificate-1..3` | every premium course's certificate |
| `before-redeemable-deed` (Texas), state previews for CO and LA | `rule-change-updates` |

Every premium course has at least one free teaser.

---

## 5. Suggested premium tracks (how to present the 13 premium courses)

Not new products; a way to show the bundle and hide the overlap.

| Track | Courses | Lessons |
|---|---|---|
| Due diligence | check-from-home, due-diligence-toolkit, case-studies | 14 |
| Money and bidding | money, budget-to-bid, bidding-in-depth, certificates-in-depth | 17 |
| Buying paths | kinds-in-depth, otc-land-bank | 11 |
| After the sale | after-you-win, after-the-sale | 10 |
| Your state | state-deep-dives (one group per state) | 58 |
| Updates (ongoing) | rule-change-updates | 4 |

---

## 6. What applying this needs (all owner decisions; none done)

1. Approve the split (6 free / 13 premium, 20 previews) or edit it.
2. Apply the entitlement migration (`docs/education/draft_migration_learn_entitlements.sql`, DRAFT) after review.
3. Upload the 62 finished videos (`VIDEO_TO_LESSON_MAP_62.md`).
4. Write NEW-1..NEW-4 and the 20-question final check, privately (not in this repository).
5. Fix the quiz defects listed in section 1a before taking money.
6. Set prices only after the legal pre-sale blockers (`docs/legal/pre-sale-blockers.md`) are cleared.
