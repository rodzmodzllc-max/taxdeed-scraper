# Source audit: collect, hard no, failing (2026-11-30)

The owner asked, on 2026-11-30: "since we are not selling it, let's get all the sources and figure out which ones need hard NO's".

This audit is read-only. It uses the registry, permissions, office replies, the candidate files and a counts-only read of production `county_source_registry`. No county or vendor site was requested.

**What counts as a hard no.** Collecting the source would need any of these:
- getting past a login, a CAPTCHA or a bot challenge;
- a paywall;
- ignoring a written refusal;
- disguising the client or routing around an IP block.

Not selling the data does not change any of these. They are access controls and refusals, not commercial terms.

## 1. Hard no

| Source | Affected | Why | Evidence | Legitimate way in |
|---|---|---|---|---|
| LienHub (`fl_lienhub_certificates`) | 32 FL certificate counties | Cloudflare challenge: 403 on every read, never a success | production registry; `data/buyers_guide_answers.csv:455` | A data agreement with Grant Street, or each Tax Collector's own county-held list (the Sarasota model) |
| TaxSys (`<county>.county-taxes.com`) | St. Lucie, Hillsborough and every TaxSys county | Cloudflare 403 challenge | `docs/review/fl-certificate-sources-2026-10-26.md` | A licence, or a Chapter 119 records request |
| ScraperAPI fallback (`fl_laft_html`) | Escambia, Union, Columbia | A commercial proxy used to route around a county's IP block | `data/source_permissions.csv:58` | Remove it; ask each Clerk to allowlist the runner, or file a records request |
| Orange County Comptroller (`fl_laft_orange`) | Orange FL Lands Available | Written refusal of automated collection | `data/office_replies.csv:2` | Written authorization |
| RealAuction (FL deeds, realTDM, TX) | 46 FL + 12 realTDM + 24 TX sites | Written refusal (ticket 914220); **owner decision pending** | `office_replies.csv:4-5`, `docs/source-permissions.md` | The owner records an override, or collection stops. About 1,900 live rows. |
| Volusia Clerk | Volusia Lands Available | Disclaimer prohibits republication; owner decision pending | `office_replies.csv:6` | A Chapter 119 records request |
| Indian River Clerk | Indian River Lands Available | "No permission for any commercial activities"; owner decision pending | `office_replies.csv:7` | A written request |
| Broward, Baker | FL Lands Available | Cloudflare "Attention Required" challenge | registry notes 2026-10-26 | A records-request e-mail |
| `tx_ctsa` | TX | Paywall | `harvesters/governance/permissions.py` | A subscription |
| Hidalgo TX RealAuction calendar | Hidalgo auctions | Login wall | CLAUDE.md | An account |
| OKMaps parcels (enrichment) | OK | Vendor agreement forbids download | `office_replies.csv:8` | A licence |
| Eaton MI parcels (enrichment) | MI | Click-through licence | `data/enrichment_source_catalog.csv` | The owner accepts the licence |
| Street View | all | Project policy | catalog | none |

## 2. Collectable now, not collected

| Source | What it needs | Effort |
|---|---|---|
| Genesee MI land bank | Scheduling. The recovery code is written. | S |
| LGBS statewide (8 of its counties registered today) | Widen the county roster | S–M |
| TX county lists: Brazoria, Grayson, Gregg, Jefferson resale, Johnson | A runner probe, then adapters | M each |
| TX: Collin, Fayette (OCR), Jim Wells, Bee, Gonzales | Adapters | M–L |
| MI: state land bank, Manistee, Lenawee land bank | Adapters; Lenawee also needs an identifier strategy | M |
| SC FLC: Lancaster, Abbeville; York re-read in January; Oconee FLC | Adapters on `sc_flc.py` | M |
| WI: Kenosha, Douglas | Adapters | M |
| AL / AR / AZ | Live sources for the existing adapters, then state activation | M each |
| WV Auditor | Owner decision plus a parser | M |
| FL Tax Collector certificate lists (Charlotte, Citrus, Collier, Hernando, Martin, Orange, Bay) | A runner read, Sarasota model | M |

No public source of record exists for:
- UT, until May 2027;
- MS;
- Lands Available in FL Collier, Gilchrist, Jackson, Liberty, Monroe, Nassau, Okaloosa and Suwannee.

## 3. Collected but failing (fixable)

| Units | State | Fix |
|---|---|---|
| Pioneer FL: Bay, Clay, Hernando, Levy, Martin, Palm Beach, St. Johns | 5xx | Retry with backoff, within Citrus's written limit |
| Pioneer FL: Citrus, Walton | 404 | Re-capture the moved URLs |
| `sc_oconee_tax_sale_list` | PARSE_NO_TABLE ×22, last good read 560 rows on Nov 10 | Treat a removed list as seasonal or EMPTY, not FAILED |
| `tx_mvba` (7 counties INCOMPLETE, 4 never attempted), `tx_pbfcm` (6 INCOMPLETE, Hidalgo never attempted) | INCOMPLETE | Fix the PDF table parse and paging |
| `fl_laft_html` Lafayette | PARSE_NO_TABLE | Parser update |

Not failures:
- Brevard: its PDF is procedural only.
- The 75 Michigan auction counties: seasonal.

## Top actions by listings gained

1. **RealAuction decision.** Covers about 1,900 rows.
2. **FL county-held certificate lists**, to replace LienHub (up to 32 counties).
3. **LGBS statewide roster.**
4. **MVBA / PBFCM parse fixes.** 17 units.
5. **Oconee seasonal handling.** 560 rows.
6. **Genesee MI land bank.**
7. **Pioneer retries and moved URLs.**
8. **Five TX county lists.**
9. **AL / AR / AZ live sources.**
10. **Remove the ScraperAPI fallback**, and send records requests to Broward, Baker, Volusia and Indian River.
