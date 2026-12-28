# TAXACQ monetization plan: proposal only (2026-12-28)

**Status: proposal. Nothing here is activated, priced on the site, or sent to anyone.** The owner's standing decisions:
- TAXACQ stays **free until the LLC launches on 2027-01-10**;
- **no ad spend** now;
- facts only: no investment, legal or tax advice, and no promised returns;
- the possible revenue direction (2026-12-08) is **advertising plus labelled listings of companies that help finish a purchase** (memory `taxacq-revenue-direction`). It is "a direction, not an order".

Every price below needs the owner's explicit yes, and the legal review the memory notes require before any paid listing (`taxacq-legal-review-later`).

---

## 1. What paid code already exists (audited in the repo and production today)

| Piece | Where | Production state (read 2026-12-28) |
|---|---|---|
| **Stripe subscription billing** | `supabase/functions/billing-checkout`, `billing-portal`, `stripe-webhook`; shared logic `supabase/functions/_shared/billing_core.js` (45 tests in `tests/billing/billing_core.test.mjs`) | **Off.** `config.js` `billing: { enabled: false, planName: "", priceDisplay: "" }`. No Stripe key exists. The functions are not deployed. |
| **Entitlement model** (admin > tester > customer > inactive; subscription states active / trial / cancelling / 7-day payment grace / payment_failed / cancelled) | `entitlementFor()` in `billing_core.js` = `public.entitlement_for()` in `scripts/migrations/027_commercial_billing_entitlements.sql` | **Migration 027 is not applied.** No `subscriptions` table and no `entitlement_for()` function in production. The app falls back to the approval flag. |
| **One price only** | `billing-checkout` takes `STRIPE_PRICE_ID` from the server. "Only the configured monthly price grants access" (`docs/commercial-layer.md`). `allow_promotion_codes` is hard-coded `false` (`billing_core.js` line 315). | A second tier, an annual price or a founding-member coupon each **needs a code change** (a price allow-list and/or promotion codes) and test updates. |
| **Paid-beta source scope** | `data/paid_beta_sources.csv` → `commercial-scope.json`. Enforced client-side (`isPaidBetaPublishable`) and by a RESTRICTIVE RLS policy in 027. | **Only 5 of 117 sources are paid-beta:** la_ebr_adjudicated, sc_york_tax_sale, mi_lenawee_tax_sale, mi_eaton_treasurer_sale, wi_green_tax_deed_sales. **A paying customer today would see a small fraction of what a free tester sees.** Florida, Texas and most other sources need a publication and reuse decision first. **This is the biggest blocker to charging.** |
| **7-day Guided trial** | migration 041. `profiles.trial_ends_at`; `app.js` around line 5242. | Live. A new account gets 7 days of the Guided view, then the Free preview, unless an admin approves it. All 22 accounts are approved. |
| **Open-access switch** | migration 043, `open_access()` | Exists, currently **false**. |
| **View tiers** | `app.js` `pageTier()`: `free` (Free preview: safe preview fields), `beginner` (Guided checklist), `pro` (full record) | Live. These are views, not paid gates. They are the natural free / paid seam. |
| **Locked Learn classes** | migration 064 (`learn_courses`, `learn_content`, `learn_grants`, `learn_access_requests`); 068 (videos, quizzes, certificates) | 19 classes / 151 lessons, all locked behind "Request access". No price, "nothing to pay". Production: 1 grant, 1 request, **0 completions, 0 quiz attempts, 0 certificates**. Free public part: 4 tutorials (12 lesson pages under `/learn/`). |
| **Company listings ("Who can help you finish")** | migration 055 `company_listings` (has a `sponsored` boolean); `list-your-company.html`; `partner-disclosure.html` promises a "Sponsored" label and that payment never changes what is said about a property | Table exists, **0 rows**. Listing is free ("There is no fee for a customer who finds you here"). No payment path exists. |
| **Watchlist cap** | migration 063 | 50 per account (applied). |
| **Legal pages** | `terms`, `privacy`, `acceptable-use`, `source-disclaimer`, `education-disclaimer`, `partner-disclosure` | Live, but `config.js legal.operatorName / governingLaw / effectiveDate` are blank. The LLC name must go in at launch. Pages are marked as needing counsel review. |

**Conclusion.** A single monthly subscription can be switched on with configuration, a deploy and migration 027, and no new code. Three things stand in the way:
- (1) the LLC and its Stripe account;
- (2) publication and reuse decisions, so the paid scope is worth paying for;
- (3) counsel review of the terms.

---

## 2. Competitor price points (cited; not verified on vendors' live pages)

| Product | Price | Source and caveat |
|---|---|---|
| Florida OTC list seller (Facebook group) | **$500 + $50/month** | Seller's own claim in a tax-deed group. Memory `taxacq-pricing-reference` and `out/ads/group-feedback-2026-12-07.md`. Not tested. TAXACQ shows Florida Lands Available free. |
| Title search / quiet title (group quotes) | $350 / $2,000 to $5,000+ | Same memory file. These are services, not data. Relevant to the company-listing side. |
| LienScout Pro | $49–$199/month, 14-day trial | `docs/competitive-matrix.md` row 12. Search-index summary, about 633 days old. |
| LienSuite | $79/month; single county $27–$39 | Same, indexed. |
| Bidlytics | $39.90–$79.90/month | Same, indexed. |
| Tax Sale Resources | Research Standard $79/month, Pro $149/month, Premier $499/month | Aggregator listings (Capterra, GetApp, SaaSworthy), web search 2026-12-28. The vendor's own pricing page shows different tiers. **Treat as unclear.** |
| LienScope | $39/month or $390/year; $79/month or $790/year | Aggregator (Capterra), 2026-12-28. A different product, a rough comparison only. |
| Bid4Assets and other auction venues | Free registration | Indexed. Venues earn from sellers and fees, not research. |

**Read:** the market for cross-county tax-sale research sits at **about $39–$79 a month for an individual**, with $149+ for power users. Nobody verified credible entry pricing below $39.

---

## 3. Personas

| Persona | Who | What they need from TAXACQ | Will they pay? |
|---|---|---|---|
| **Beginner learner** | New to tax sales, from Facebook or YouTube, often one state | Plain explanations, the calendar, "what does this listing mean", a course with a certificate | Low for data. Moderate for a structured course. Price-sensitive. Biggest top-of-funnel. |
| **Active part-time investor** | Buys 1–5 properties a year in 1–3 states. Today checks county sites by hand. | Every list in one place, new-listing alerts in their counties, OTC / Available inventory, the official link, a watchlist | **The core payer.** Compares against $39–$79 tools and the $50/month Florida list. |
| **Power investor / small fund** | Multi-state, bids at many sales | Coverage breadth, exports, history (removed ≠ sold), bulk alerts | Pays $79–$149+ if coverage and freshness are proven. TAXACQ cannot claim this yet (`competitive-matrix.md`: "Cannot claim yet"). |
| **Service company** | Title, survey, quiet-title attorneys, closing agents | Visibility to buyers who just found a property in their county | Would pay for a labelled listing. **RESPA risk:** see section 8. |

---

## 4. Free vs paid boundary (proposed)

**Principle.** The free side is what makes TAXACQ discoverable and trusted: the calendar, the guides, the counts, the official links, the intro education. Paid is *time saved and nothing missed*: full records across states, alerts, history, exports and the full course library. Never paywall the official source link or safety information (risks, redemption, "removed is not sold").

| Capability | Free (account) | Investor (paid) | Notes |
|---|---|---|---|
| Tax-sale calendar, state and county guides, public listings counts and examples | ✓ (no account) | ✓ | The SEO and acquisition surface. Never paywalled. |
| Search and map, all states | ✓ Free preview view (`pageTier() = free`) | ✓ Full record (`pro`) and Guided (`beginner`) | Reuses the existing view tiers. |
| Official source and county "How to acquire" link | ✓ | ✓ | Keep free: trust, and it fits the "navigate to the official source" positioning. |
| Watchlist | 5 | 50 (current cap) | Gate by count. Server trigger exists (063). |
| Saved searches and alerts (in-app) | 1 saved search, in-app only | Unlimited, plus daily or weekly e-mail and push | Alert e-mail exists (`saved-search-email`, `push-alerts`, 053/054). |
| Lifecycle history (first seen, status changes, removed ≠ sold) | Latest state only | Full timeline | – |
| CSV export | – | ✓ (rate-limited) | Must respect each source's reuse terms. Export only paid-beta-cleared sources. |
| Learn: "Start here" class with quiz and certificate | **✓ free** (recommend opening it now) | ✓ | Today it is locked. It cannot drive enrollment or SEO while locked. |
| Learn: the other 18 classes | Titles only | ✓ all classes, quizzes and certificates | Bundled. No separate course SKU at first. |

---

## 5. Pricing architecture (proposed)

**Launch (fits the existing one-price code):**
- **TAXACQ Investor: $39/month**, cancel any time.
- 7-day free trial: already built (041). Keep it.
- Existing 22 testers keep tester access (precedence admin > tester > customer is already coded).

**Why $39:**
- It sits at the bottom of the verified competitor band (LienScope $39, Bidlytics $39.90, LienScout from $49, LienSuite and Tax Sale Resources $79).
- It is under the $50/month the Florida list seller charges for one state's OTC list.
- TAXACQ's coverage claims are not yet proven, so it should not price above the band. Starting at $39 leaves room to raise prices for new subscribers later, while honoring existing ones.

**Phase 2 (after about 30 paying users; each step needs a small code change: a price allow-list in `billing_core.js`, `plan_key`s, and tests):**
- **Annual: $390/year** (2 months free), the same `customer` entitlement.
- **Founding member: $29/month for life of subscription**, for the first 100 subscribers. Implement as a Stripe coupon, which needs `allow_promotion_codes` true or a coupon applied server-side. Never in the browser.
- **Pro: $79/month.** Multi-state e-mail alerts at higher frequency, exports, full history and priority source requests. Launch only once coverage and freshness are measured well enough to claim (see `docs/competitive-matrix.md`).

**B2B: company listings (separate from subscriptions):**
- Free basic listing stays free (as promised on `/list-your-company`).
- Optional **"Sponsored" placement: flat $49/month per state**, clearly labelled as `partner-disclosure.html` already promises. Never priced per lead, per click or per closed deal (section 8).

**Ads (owner's 2026-12-08 direction):**
- Display ads only on public guide and calendar pages, never inside the property record.
- Only after the LLC exists, the privacy policy is updated, and the owner says yes.
- Expected yield at today's traffic (about 50 tracked visits a week) is negligible. This is a later lever, not a launch lever.

**One-line proposal:** free calendar, guides, search preview and intro course. **Investor $39/month** (7-day trial; $390/year and a $29 founding rate in phase 2). Pro $79/month later. Labelled Sponsored company listings at a flat $49/month per state. All of it after the LLC launch, the paid-scope decisions and counsel review.

---

## 6. Value proposition (by persona; facts only)

- **Part-time investor:** "Published county tax-sale lists from 14 states in one search: auctions, land the county sells without an auction, and tax lien certificates. Each listing links to its official source and shows when it was last read. Get an e-mail when a new listing appears in your counties."
- **Beginner:** "Learn how tax sales work, state by state, from the official rules, then see real listings and the county's own steps. Free intro class and certificate."
- **Company:** "Be listed where buyers look for help finishing a tax-sale purchase in your county. Paid placement is always labelled Sponsored."

**Never say:**
- deals, profit, returns, "cheap houses" or "guaranteed";
- that TAXACQ sells property;
- that TAXACQ has more coverage than any named competitor.

---

## 7. Upgrade moments (where the paywall prompt appears)

These moments come from the event data already tracked (`product_events`, last 30 days). The counts include admin and test accounts:
- `session_start` 279 (22 users);
- `search_performed` 222 (18);
- `property_viewed` 65 (12);
- `alert_created` 28 (9);
- `saved_search_created` 19 (9);
- `property_saved` 8 (4);
- `acquisition_section_viewed` 2 (1).

| Moment | Event | Prompt |
|---|---|---|
| Creates a second saved search, or turns on e-mail alerts | `saved_search_created`, `alert_created` | "E-mail alerts for all your counties are part of Investor." **Alerts are the strongest signal: 9 of 22 users set one.** |
| Adds the 6th watchlist property | `property_saved` / watchlist | "Watch up to 50 properties." |
| Opens the full record or history | `property_viewed` → `pro` tier | Show the Guided view free. Full timeline on Investor. |
| Trial day 5 and day 7 | trial banner (041) | A plain reminder with what they used ("you saved 3 searches"). |
| Finishes the free "Start here" class | `learn_completions` | "The next 18 classes, with certificates, are part of Investor." |
| Arrives from a calendar sale-day row | `ref=calendar` CTA | Free sign-up first. Never a paywall at first touch. |

---

## 8. Risks and assumptions

| Risk / assumption | Why it matters | Mitigation |
|---|---|---|
| **Paid scope is tiny** (5 of 117 sources) | Charging $39 for LA, SC and a few MI and WI sources while testers see FL and TX would be misleading, and would churn customers. | Before launch, record publication and reuse decisions for the FL LAFT and RealAuction, TX and MI sources (`docs/commercial-layer.md` section 3). Or launch paid only for states where scope is cleared, and say so on the plan screen. |
| **Source terms and reuse** | Some enrichment (Colorado State OIT parcels) prohibits resale. LienHub refuses reads. TX sources are under REVIEW_REQUIRED or BLOCKED. | Keep the `paid_beta_sources.csv` gate. Exports only from cleared sources. Memory rule: free official sources are added when their terms allow reuse; ask when terms are silent. |
| **RESPA §8 (12 CFR 1024.14)** | Paying or receiving a fee for *referring* settlement-service business (title, closing) is prohibited. | Sponsored listings are flat-fee advertising at fair value, not tied to referrals, leads or closings. No revenue share with title companies. **Counsel review first** (memory `taxacq-revenue-direction`). |
| **"Free and educational" wording sent to counties** | Counties gave lists or answers expecting a free educational use. | Review the outreach log (`out/ads/email-outreach-log.md`) for what was promised to each county before paywalling their data. Keep calendar, guides and official links free regardless. |
| **No advice / no promised returns** | Education and earnings disclaimers exist. The FTC treats earnings claims in course marketing strictly. | Course marketing shows what is learned, never outcomes. Keep `education-disclaimer` linked at every paywall. |
| **Willingness to pay is untested** | 0 tester interviews (`docs/competitive-matrix.md`); 22 accounts, all approved free. | In the 30-day plan: 10 qualified investor conversations, asking what they use now and what they pay, not "would you pay". |
| **Billing never run end to end in production** | 027 unapplied; functions undeployed. | Stripe **test mode** end to end on a preview deploy before live keys (`docs/commercial-layer.md` section 6). |
| **Assumption: the LLC is ready 2027-01-10** | Stripe account, legal operator name and tax registration depend on it. | Do not set `billing.enabled` before `legal.operatorName` is filled. |
| **Assumption: $39 is acceptable** | Based on indexed, partly old competitor prices. | Confirm LienScout, LienSuite and Bidlytics pricing on their live pages (a browser that can reach them). Revisit after the first 30 conversations. |

---

## 9. Retention

- **Alerts are the habit.** "New in your counties" e-mails (daily or weekly) and sale-day reminders from the watchlist. The infrastructure exists (053, 054). Make sure e-mail delivery is on for paying users.
- **Weekly "Sale days in the next 14 days" e-mail** per followed state, from `calendar-v1.json`.
- **Course progress** with certificates (068): visible progress on the account.
- **Cancellation flow:** the Stripe portal already allows cancel at period end. Add a one-question exit reason (not a poll on social media; an in-app form is fine).
- **Metrics:** monthly churn, the share of paid users with at least one alert, weekly active paid users, and alert-to-property-view rate.

---

## 10. Activation checklist (for the owner, after 2027-01-10; not done)

1. LLC formed. Fill `config.js legal.*`. Counsel reviews terms, privacy and partner-disclosure.
2. Publication and reuse decisions recorded for each source a paying customer should see. Rebuild `commercial-scope.json`. Apply the scope rows deliberately.
3. Stripe (LLC account): product "TAXACQ Investor", one $39 monthly price, customer portal, restricted key.
4. Deploy `stripe-webhook` (`--no-verify-jwt`), `billing-checkout` and `billing-portal`. Set their secrets. Register the webhook events (`docs/commercial-layer.md` section 6).
5. Apply migration 027 with explicit authorization.
6. Set `billing.enabled: true`, `planName`, and `priceDisplay: "$39 a month"`.
7. Run end to end in Stripe test mode, then switch to live keys.
8. Open the "Start here" class free for everyone (an admin grant, or a change to the 064 access rule).
