# TAXACQ 30-day growth plan: 2026-12-29 to 2027-01-27

This plan **integrates with what already runs.** It does not add a parallel effort:
- the twice-daily social runs (`taxacq-community-engagement`: 2+ reels a day on every active platform, plus stories);
- the follow campaign (`out/ads/follow-campaign.md`, mode B, caps per platform);
- weekday e-mail outreach (`taxacq-email-outreach`);
- the Sunday review (`taxacq-weekly-promotion-review`).

What changes is **what those runs post and where each post points**. The calendar below sets the theme for each day's existing posts. It is not extra volume.

**Owner constraints, all respected below:**
- free until the LLC launches 2027-01-10;
- no ad spend;
- facts only, with no investment, legal or tax advice and no promised returns;
- no question or poll posts;
- the home page stays as is unless the owner says yes;
- TAXACQ stays separate from RodzModz;
- Instagram only through Business Suite;
- X paused (human check), TikTok paused, Threads off;
- Spanish videos only in Spanish Facebook groups;
- caption-only videos (no computer voice);
- creators are reached by public comment only.

---

## 1. Baseline (2026-12-28)

| Metric | Value | Source |
|---|---|---|
| Accounts | 22, all approved | Supabase `profiles` |
| Tracked visits (`ref_visits`) | 50, all between 2026-12-23 and 2026-12-28 (about 1 week; tracking started 12-23) | Supabase |
| …of which on-site sign-up CTA clicks | `calendar` 15, `listings-*` 12 | These refs are set on TAXACQ's own CTAs (`CAL_SIGNUP = "?signup=1&ref=calendar"` in `build_public_guides.py`; `signupHref()` in `listings/listings.js`). **They measure intent on our pages, not where people came from.** |
| …from external channels | `yt-*` 7 (yt-story30 4, yt-channel 3), `producthunt` 3, `email-*` 3, `fb-*` 2, junk/test about 2 | Supabase |
| Top landing pages (tagged) | `/` 16, `/listings/` 4, `/guides/mn/` 4, state app pages 1–3 each | Supabase |
| Best reel | 232 views | Owner's baseline |
| YouTube | 1 subscriber, about 1,300 views in 28 days, 71 videos | Owner's baseline / follow-campaign.md |
| Facebook Page | 12 followers | follow-campaign.md |
| Instagram | 5 followers (Business Suite, Dec 27) | follow-campaign.md |
| In-app activity, last 30 days (includes admin and tests) | 18 users searched, 12 opened a property, 9 set an alert, 9 saved a search, 4 saved a property, 1 opened "How to acquire" | `product_events` |
| Learn | 19 classes / 151 lessons, **all locked** ("Request access"); 1 grant, 1 request, 0 completions, 0 quiz attempts, 0 certificates | `learn_*` tables |

**Two facts shape this plan:**
1. **The site's own pages (calendar, listings) already produce half the tagged intent.** Search traffic to those pages is the cheapest growth. The SEO fixes in `docs/audits/TAXACQ_SEO_AUDIT.md` (top 5) belong in week 1.
2. **The education targets cannot be met while every class is locked.** An enrollment needs a request plus an admin grant. **Owner decision needed in week 1:** open the "Start here" class (`learn_courses.id = 'start-here'`) to every signed-in account, by an `ALL`-style grant for that class or a change to the 064 access rule. Until then, count the 4 free public tutorials as the intro course, and say so in the weekly report.

---

## 2. Targets (by 2027-01-27)

| # | Target | Definition (so it can be counted) | Funnel assumption |
|---|---|---|---|
| 1 | **300 visits** | `ref_visits` rows from external refs (excluding `calendar`, `listings-*` and test refs), **plus** Cloudflare Web Analytics visits to `/tax-sale-calendar/*` and `/guides/*` from search (report both lines) | about 75 a week; 3× the current external rate, mostly from YouTube, groups and Pinterest |
| 2 | **15 new approved users** | `profiles` approved with `requested_at` in the window | about 5% of visits |
| 3 | **10 intro-course enrollments** | grants or access for `start-here` (or, if still locked, signed-in opens of the free tutorials; a `lesson_started` event is still to build) | 2 of 3 new users |
| 4 | **10 first lessons** | first lesson opened (needs the event; until then, first `learn_quiz_attempts` row per user) | – |
| 5 | **5 lessons completed** | `learn_completions` rows | – |
| 6 | **3 certificates** | `learn_certificates` rows | – |
| 7 | **10 qualified investor conversations** | a two-way exchange (e-mail reply, group thread or call) with someone who invests or plans to, in a covered state, logged in `out/ads/engagement-log.md` with date, state and what they use today | from replies to group answers, creator comments that get a response, `info@` inbound, and new users who answer the welcome e-mail |

---

## 3. Channel priorities

| Rank | Channel | Why | What to do in the existing runs |
|---|---|---|---|
| 1 | **Search → calendar and guides** (owned) | The calendar is the top intent source. Event schema is already live. Durable and free. | Ship SEO fixes #1–#5 in week 1. Every social post about a sale date links the calendar page, not the home page. |
| 2 | **YouTube** (Shorts plus 1 long video a week) | The only external channel with repeat visits (yt-story30, yt-channel). Search-durable. | Keep 2 Shorts a day. Add **one 5–8 minute screen walk a week**: "How to find tax sale property in <state>" with the calendar and listings pages. Caption-only. |
| 3 | **Facebook groups** (answers with links) | `fb-landinvest` is the best-converting single group link so far | Answer actual questions with the fact plus the matching guide or calendar link. Service posts only where group rules allow. |
| 4 | **Pinterest** | Evergreen: a calendar pin keeps sending visits for months | 1 pin a day per board: state calendar card, state guide card, "what is OTC land" card. Each links the exact page. |
| 5 | **Facebook Page and Instagram** (reels and stories) | Low reach today (12 and 5 followers), but the same assets are reused at no extra cost | Cross-post from the runs. Instagram through Business Suite only. |
| 6 | **E-mail** (creators and companies) | High-value but slow. Drafts wait for the owner's yes. | Use the existing `influencer-message.md` template and its `?ref=email-<name>` links. |
| 7 | Directories (Product Hunt and others) | 3 visits so far | Keep listings current. No new effort. |
| Paused | X, TikTok, Threads | Human check / signed out / off | – |

---

## 4. Ref / UTM conventions (consistent with the live `?ref=` scheme)

- **The `ref` is the tracked field.** `boot.js` records `?ref=` (or, when it is absent, `utm_source-utm_campaign` joined and cut to 40 characters) through `record_ref_visit()`. That function accepts only `^[a-z0-9_-]{1,40}$`. The first-touch ref is kept in localStorage and on the profile (`first_ref`, migration 071).
- **Format:** `<channel>-<format><n>[-<topic>]`. Lowercase, hyphens, 40 characters at most. The weekly query splits on the first `-`, so the channel prefix must be first.

| Channel prefix | Examples (existing ones kept) |
|---|---|
| `yt` | `yt-channel` (bio), `yt-reel31-fl-cal`, `yt-story30`, `yt-long1-tx` |
| `fb` | `fb-bio`, `fb-reel31-otc`, `fb-<groupslug>` (for example `fb-landinvest`), `fb-story-mi` |
| `ig` | `ig-bio`, `ig-reel31-fl-cal`, `ig-story-la` |
| `pin` | `pin-cal-fl`, `pin-guide-tx`, `pin-otc-la` |
| `email` | `email-<shortname>` (creators), `email-co-<shortname>` (companies) |
| `es` | Spanish group posts: `es-fb-<groupslug>` (keeps Spanish measurable apart) |
| `ad` | Reserved for after launch, only with the owner's budget: `ad-<platform>-<angle>` |

- **Do not** use the internal refs (`calendar`, `listings-*`) on external links: they would mix with the on-page CTA count.
- UTM parameters are optional. If a platform adds them, they are harmless: `ref` wins when present.
- Profile links: `?ref=fb-bio` (**still missing on the Facebook Page**, per follow-campaign.md), `?ref=yt-channel` (done), `?ref=ig-bio`, `?ref=pin-bio`.

---

## 5. Content-to-landing-page matrix

| Content type | Landing page | Ref pattern | Why that page |
|---|---|---|---|
| "Sale dates this week / month in <state>" reel or pin | `/tax-sale-calendar/<st>` | `yt-reelN-<st>-cal`, `pin-cal-<st>` | Dated rows; sign-up CTA already tagged `calendar` |
| "All upcoming sales" round-up | `/tax-sale-calendar/` | `fb-reelN-cal` | 84 events across states |
| State opportunity: "X Available / OTC properties listed in <state> today" | `/listings/<st>` | `fb-reelN-<st>-otc` | Shows the count. The CTA is tagged `listings-<st>`. |
| Price-band demo ("listed at $1,000 or less") | `/listings/1000-or-less` or `/listings/5000-or-less` | `yt-reelN-under1k` | A factual filter, not a "deal" claim |
| County explainer ("How <County> sells tax property") | `/guides/<st>/<county>` | `fb-<groupslug>` | Has the notify-me form. Only for counties with verified answers. |
| Beginner education (lien vs deed, redemption, what OTC means) | `/guides/start`, `/guides/redemption`, `/learn/<lesson>` | `yt-reelN-edu-<topic>` | The 4,476-word start guide is the best beginner page |
| Platform demo ("find a county-held lot in 20 seconds", "set an alert") | `/learn/using-search`, `/learn/using-watchlist`, or `/` | `yt-reelN-demo-<topic>` | Shows the product. The home page is fine as a landing page; it is not being changed. |
| Course promotion (once "Start here" is open) | `/learn/` | `yt-reelN-course` | Enrollment target |
| Company directory | `/list-your-company` | `email-co-<name>` | B2B side |
| Spanish (Spanish groups only) | `/es/`, `/es/guides/` | `es-fb-<groupslug>` | – |

---

## 6. 30-day content calendar

**Mix.** Per the 2026-12-24 marketing plan, **two of every three posts show the product** (state opportunities or demos) and one teaches.
- **E** = education; **S** = state opportunity; **D** = real platform demo (screen recording of the live site).

**Daily volume is unchanged** (the existing runs):
- 2 reels a day across YouTube, Facebook and Instagram;
- stories on Facebook, Instagram and YouTube;
- 1 pin a day.

**YouTube long-form:** one a week (marked **LONG**).

**Every date-based post must read the date from the live calendar page that day.** Never from this plan: sale dates change.

| Day | Date | Theme (E/S/D) | YouTube | Facebook (Page + groups) | Instagram (Business Suite) | Pinterest | Landing / ref |
|---|---|---|---|---|---|---|---|
| 1 | Mon 12-29 | S: January sale dates, all states | Short: scroll `/tax-sale-calendar/` | Reel + group answers that link the calendar | Same reel | Pin: "Tax sale calendar 2027" | `/tax-sale-calendar/` · `*-reel-cal` |
| 2 | Tue 12-30 | D: search → open a listing → official source | Short | Reel | Reel | Pin: Florida calendar card | `/learn/using-search` · `*-demo-search` |
| 3 | Wed 12-31 | E: tax lien vs tax deed | Short | Reel | Reel + story | Pin: lien vs deed card | `/guides/start` · `*-edu-liendeed` |
| 4 | Thu 1-1 | S: Florida sale dates in January (from the FL calendar) | Short | Reel | Reel | Pin: FL calendar | `/tax-sale-calendar/fl` · `*-fl-cal` |
| 5 | Fri 1-2 | D: set a county alert | Short | Reel | Reel | Pin: "Alerts" card | `/learn/using-watchlist` · `*-demo-alert` |
| 6 | Sat 1-3 | S: Texas monthly sales (dates from the TX calendar) | Short + **LONG 1: "Find tax sale property in Texas"** | Reel | Reel | Pin: TX calendar | `/tax-sale-calendar/tx` · `yt-long1-tx` |
| 7 | Sun 1-4 | E: what "redemption" means | Short | Reel | Story | Pin: redemption card | `/guides/redemption` · `*-edu-redeem` · **weekly report** |
| 8 | Mon 1-5 | S: Louisiana adjudicated / available count | Short | Reel | Reel | Pin: LA OTC | `/listings/la` · `*-la-otc` |
| 9 | Tue 1-6 | D: map view of one county | Short | Reel | Reel | Pin: MI listings | `/learn/using-map` · `*-demo-map` |
| 10 | Wed 1-7 | E: what over-the-counter / "available" land is | Short | Reel | Reel + story | Pin: OTC card | `/learn/available-find` · `*-edu-otc` |
| 11 | Thu 1-8 | S: Michigan listings by county | Short | Reel | Reel | Pin: MI guide | `/listings/mi` · `*-mi` |
| 12 | Fri 1-9 | D: Start-here class walkthrough (if opened) or the free tutorials | Short | Reel | Reel | Pin: Learn card | `/learn/` · `*-course` |
| 13 | Sat 1-10 | **LLC launch day:** "TAXACQ, Tax Acquisition Intelligence" brand intro (facts only; no pricing unless the owner decides) | Short + **LONG 2: "How TAXACQ reads county lists"** | Reel, plus pinned Page post | Reel | Pin: brand card | `/` · `*-launch` |
| 14 | Sun 1-11 | E: auction registration basics (deposit, registration deadline) | Short | Reel | Story | Pin | `/learn/auctions-buy` · `*-edu-register` · **weekly report** |
| 15 | Mon 1-12 | S: all upcoming sales, next 14 days | Short | Reel | Reel | Pin | `/tax-sale-calendar/` · `*-cal-14d` |
| 16 | Tue 1-13 | D: "How to acquire" section on an Available property | Short | Reel | Reel | Pin | `/listings/` · `*-demo-acquire` |
| 17 | Wed 1-14 | E: tax lien certificate risks (no return promised) | Short | Reel | Reel + story | Pin | `/learn/liens-risks` · `*-edu-lienrisk` |
| 18 | Thu 1-15 | S: Pennsylvania / Oklahoma listings | Short | Reel | Reel | Pin | `/listings/pa` · `*-pa` |
| 19 | Fri 1-16 | D: filter "listed at $5,000 or less" (a filter, not a deal claim) | Short | Reel | Reel | Pin | `/listings/5000-or-less` · `*-under5k` |
| 20 | Sat 1-17 | S: Minnesota / Wisconsin guide | Short + **LONG 3: "Find tax sale property in Florida"** | Reel | Reel | Pin | `/guides/mn/` · `yt-long3-fl` |
| 21 | Sun 1-18 | E: due diligence before you bid (title, liens that survive, access) | Short | Reel | Story | Pin | `/guides/start` · `*-edu-dd` · **weekly report** |
| 22 | Mon 1-19 | S: South Carolina / Tennessee | Short | Reel | Reel | Pin | `/listings/sc` · `*-sc` |
| 23 | Tue 1-20 | D: watchlist plus a sale-day reminder | Short | Reel | Reel | Pin | `/learn/using-watchlist` · `*-demo-watch` |
| 24 | Wed 1-21 | E: Available risks (as-is, back taxes, access) | Short | Reel | Reel + story | Pin | `/learn/available-risks` · `*-edu-asis` |
| 25 | Thu 1-22 | S: Missouri / Colorado | Short | Reel | Reel | Pin | `/listings/mo` · `*-mo` |
| 26 | Fri 1-23 | D: certificate on finishing a class (if open) | Short | Reel | Reel | Pin | `/learn/` · `*-cert` |
| 27 | Sat 1-24 | S: February sale dates | Short + **LONG 4: "Over-the-counter tax land, state by state"** | Reel | Reel | Pin | `/tax-sale-calendar/` · `yt-long4-otc` |
| 28 | Sun 1-25 | E: how to read a county's official list | Short | Reel | Story | Pin | `/learn/available-buy` · `*-edu-readlist` · **weekly report** |
| 29 | Mon 1-26 | S: Arizona / Alabama guides | Short | Reel | Reel | Pin | `/guides/az/` · `*-az` |
| 30 | Tue 1-27 | D: the full path: calendar → listing → official source | Short | Reel | Reel | Pin | `/tax-sale-calendar/` · `*-demo-path` · **30-day review** |

`*` means the channel prefix plus format and number, for example `yt-reel41-fl-cal`.

**Hooks.** Plain statements, never questions to the audience, for example:
- "Every county posts its sale list differently."
- "These Florida sales are on the calendar this month."

**Captions.** One link each, tagged. No "deal", "profit", "cheap" or "guaranteed".

---

## 7. Investor conversations (target 10)

**Sources**, all consistent with the outreach rules:
- **Group answers:** when someone replies to a factual answer, continue in the thread with facts and the matching guide. Log it.
- **New users:** the existing welcome or approval e-mail. A reply counts.
- **`info@taxacq.com` inbound.**
- **Creator comments** that get a reply: public, as Taxacq.

**Log each conversation** in `out/ads/engagement-log.md`: date, channel, state, what they use today, and what they pay today (from their own words; no survey or poll).

**Scope:** these conversations also supply the willingness-to-pay evidence the monetization plan needs. Any private message or call is the owner's, or needs his yes.

---

## 8. Week-by-week focus

| Week | Dates | Site work (repo session) | Distribution focus |
|---|---|---|---|
| 1 | 12-29 → 1-04 | SEO top-5 fixes (audit section 9). Owner decision: open "Start here". Add `fb-bio` ref on the Facebook Page. | Calendar and January dates; YouTube LONG 1 |
| 2 | 1-05 → 1-11 | `lesson_started` / `lesson_completed` events (marketing plan "still to build"). LLC details into `config.js legal.*`. | LLC launch day 1-10; course posts if open |
| 3 | 1-12 → 1-18 | County guide data block (SEO fix #2) live; check GSC Events report | State opportunities; YouTube LONG 3 |
| 4 | 1-19 → 1-27 | Review against targets; prepare paid-scope decisions (monetization plan section 8) | February dates; 30-day review |

---

## 9. Weekly reporting template (Sunday; append to follow-campaign.md "Weekly results")

```
## Week ending YYYY-MM-DD

### Traffic
| Source | Visits (ref_visits) | Δ vs last week |
|---|---|---|
| yt | | |
| fb | | |
| ig | | |
| pin | | |
| email | | |
| es | | |
| other / directories | | |
| **External total** | | |
| On-site CTA: calendar | | |
| On-site CTA: listings-* | | |
| Search (Cloudflare Web Analytics / GSC clicks to /tax-sale-calendar, /guides) | | |

### Accounts and use
| Metric | This week | 30-day total | Target |
|---|---|---|---|
| New approved users | | | 15 |
| New users with first_ref (by channel) | | | – |
| Searched / opened a property / set an alert | | | – |

### Learn
| Metric | This week | Total | Target |
|---|---|---|---|
| Intro enrollments | | | 10 |
| First lessons | | | 10 |
| Lessons completed | | | 5 |
| Certificates | | | 3 |

### Conversations
| Qualified investor conversations (engagement-log) | | | 10 |

### Followers (from follow-campaign.md)
FB __ / YT __ / IG __ / Pinterest __

### Best post this week (views → visits by ref)
### What to stop / do more of next week (by visits and accounts, not views)
```

**Queries (Supabase, SELECT only):**

```sql
-- external visits by channel, last 7 days (excludes on-site CTA refs)
select split_part(ref,'-',1) src, count(*) from ref_visits
where created_at > now() - interval '7 days'
  and ref <> 'calendar' and ref not like 'listings%'
group by 1 order by 2 desc;

-- on-site CTA clicks
select ref, count(*) from ref_visits
where created_at > now() - interval '7 days' and (ref = 'calendar' or ref like 'listings%')
group by 1 order by 2 desc;

-- new accounts and first-touch channel
select split_part(coalesce(first_ref,'none'),'-',1) src, count(*), count(*) filter (where approved) approved
from profiles where requested_at > now() - interval '7 days' group by 1;

-- learn funnel
select (select count(*) from learn_grants) grants,
       (select count(*) from learn_quiz_attempts where created_at > now() - interval '7 days') quiz_attempts,
       (select count(*) from learn_completions) completions,
       (select count(*) from learn_certificates) certificates;

-- in-app activity, last 7 days
select event, count(*), count(distinct user_id) from product_events
where created_at > now() - interval '7 days' group by 1 order by 2 desc;
```

Column names were checked on 2026-12-28 for `ref_visits` (ref, page, created_at), `profiles` (`requested_at`, `first_ref`, `approved`, `is_admin`, `is_tester`), `product_events` (event, user_id, created_at), `learn_quiz_attempts` (user_id, created_at) and `learn_completions` (user_id, completed_at). **Exclude admin and test accounts** (`is_admin`, `is_tester`) from user counts.

---

## 10. Blockers and owner decisions

1. **Open "Start here" to everyone.** Without it, the education targets (3–6) are not reachable.
2. **Facebook Page bio link** → `https://taxacq.com/?ref=fb-bio`. Needs the Taxacq session in Chrome; check for running RodzModz sessions first.
3. **Approve the e-mail drafts** waiting in the outreach log: creators and companies.
4. **Google Search Console access**, to pull impressions and queries for the SEO audit's measurement section.
5. **Untagged search visits are invisible in `ref_visits`.** Optional small change in `boot.js`: record `org-<referrer host>` (for example `org-google`) when there is no ref and `document.referrer` is an external search engine. The first-touch rule stays unchanged.
