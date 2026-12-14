# Dead official source links: re-check (2026-12-14)

Source: the public-site audit of 2026-12-12 (`out/ads/learn-research/audit-public-seo.md`, section 4) listed
16 official links cited by the public guides as dead: 13 answered 404, 2 errored and 1 answered 503.

## What was done

Each URL was traced to where it comes from and then opened again on 2026-12-14. The requests were one at a time, at
1 request a second, with a browser user agent: a GET, plus a HEAD for comparison. Every document was also read to
check that the guide's quoted text is still in it.

**Result: none of the 16 links is dead, so no URL was replaced or removed.** The audit's 404s are what these servers
send to a HEAD request. The same URL answers a GET with the real page or PDF.
- The Florida clerks' Pioneer TaxSmart / TaxDeed portals answer HEAD with 404.
- The CivicPlus `DocumentCenter/View/...` documents answer HEAD with 404 too.

The repository's own checker (`scripts/check_source_links.py`) already handles this: a HEAD 404 is confirmed with a
GET before a link is called BROKEN. Run over these 16 URLs on 2026-12-14, it reported:
- 15 OK;
- 1 ERROR / TIMEOUT for the slow Pennsylvania statute host. curl fetched the same URL as a PDF (200) the same minute.

## Link table

| # | URL (cited on) | Comes from | Audit | 2026-12-14 (GET) | Quote still on the page | Change |
|---|---|---|---|---|---|---|
| 1 | `https://online.levyclerk.com/TaxSmartWeb` (/guides/fl/levy) | `data/buyers_guide_answers.csv`, `data/laft_pioneer_counties.csv` -> registry, `data/purchase_path_evidence.csv`, `data/state_rules.csv` | 404 | 200 "Search - TaxDeed" (HEAD 404) | yes (3 answers) | none |
| 2 | `https://or.hernandoclerk.com/TaxSmart/` (/guides/fl/hernando) | same tables as row 1 | 404 | 200 "Search - TaxDeed" (HEAD 404) | yes (2) | none |
| 3 | `https://or.martinclerk.com/taxsmartweb` (/guides/fl/martin) | answers, Pioneer CSV -> registry | 404 | 200 "Search - TaxDeed" (HEAD 404) | yes (2) | none |
| 4 | `https://records2.baycoclerk.com/TaxDeed` (/guides/fl/bay) | answers, Pioneer CSV -> registry | 404 | 200 "Search - TaxDeed" (HEAD 404) | yes (2) | none |
| 5 | `https://search.citrusclerk.org/TaxSmartWeb` (/guides/fl/citrus) | answers, Pioneer CSV -> registry, evidence, rules | 404 | 200 "Search - TaxDeed" (HEAD 404) | yes (2) | none |
| 6 | `https://vctaxcollector.org/taxes/tax-certificate-info.html` (/guides/fl/volusia) | answers | TLS error | 200; GoDaddy chain valid (Python and curl) | yes (4) | none |
| 7 | `https://www.sarasotataxcollector.gov/services/tax-services/property-tax/tax-cert-sale` (/guides/fl/sarasota) | answers, `build_county_source_registry.py` (Sarasota certificates) | 500 | 200 | `how_to_buy` yes; `office` **changed** (see below) | none |
| 8 | `https://www.dentoncounty.gov/DocumentCenter/View/9104/Sale-FAQs-PDF` (/guides/tx/denton) | answers | 404 | 200 PDF (HEAD 404) | yes (5) | none |
| 9 | `https://www.parkercountytx.gov/DocumentCenter/View/13282/...April-7-2026` (/guides/tx/parker) | answers | 404 | 200 PDF (HEAD 404) | yes (1) | none |
| 10 | `https://www.randallcounty.gov/DocumentCenter/View/286/Property-Listing-PDF` (/guides/tx/randall) | answers | 404 | 200 PDF (HEAD 404) | yes (4) | none |
| 11 | `https://www.randallcounty.gov/DocumentCenter/View/287/Bidder-Registration-Procedures-PDF` (/guides/tx/randall) | answers | 404 | 200 PDF (HEAD 404) | yes (2) | none |
| 12 | `https://www.fayettecountypa.org/DocumentCenter/View/5598/Repository-Affidavit` (/guides/pa/fayette) | answers | 404 | 200 PDF (HEAD 404) | yes (3) | none |
| 13 | `https://www.fayettecountypa.org/DocumentCenter/View/5599/Repository-Bid-Form` (/guides/pa/fayette) | answers, `data/purchase_path_evidence_expansion.csv` | 404 | 200 PDF (HEAD 404) | yes (2) | none |
| 14 | `https://www.greencountywi.org/DocumentCenter/View/2103/Tax-Deed-Bid-Form` (/guides/wi/green) | answers, expansion evidence | 404 | 200 PDF (HEAD 404) | yes (4) | none |
| 15 | `https://www.gtcountysc.gov/DocumentCenter/View/1587/FLC-Procedures-and-Bid-Apps-PDF` (/guides/sc/georgetown) | answers, registry, `sc_flc.py` | 404 | 200 PDF (HEAD 404) | yes (5) | none |
| 16 | `https://www.palegis.us/statutes/unconsolidated/...SessYr=1947&ActNum=0542...` (/guides/pa/) | answers | 503 | 200 PDF with curl; checker TIMEOUT | not re-read | none |

"Comes from" names the hand-edited tables. Everything else that carries the URL is generated from them and rebuilt by
its own script:
- `public/buyers-guide.json` and `guides/**`;
- `county-intelligence.json`, `source-inventory.json`, `acquisition-evidence.json` and `state-rules.json`;
- `data/county_source_registry.csv` and `data/current_state/state-coverage.json`.

No input changed, so no generated file changed.

## What did change

- **`scripts/check_source_links.py` now also checks every URL in `public/buyers-guide.json`.** These are the Buyer's
  Guide and public county-guide sources, about 565 distinct URLs. The audit's section 5 item 4 asked for this.
  Before, a guide's "official source" link was checked only if it also appeared in the registry or the
  acquisition evidence.
  - Tests: `tests/python/test_check_source_links.py::test_buyers_guide_sources_are_checked` and
    `::test_guide_path_is_the_published_buyers_guide`.

## Follow-up, not done here (a content change, not a dead link)

**The Sarasota `office` answer's quote has drifted.**
- The answer (LIENS_CERTIFICATES, verified 2026-10-29) quotes: "Complete the online form to request purchase of a
  county-held certificate(s)."
- That sentence is no longer on the Tax Collector's page.
- The page now says: "To purchase a county-held certificate, please read the Tax Certificate Sale Policy & Buyer
  Agreement. Submitting a request to purchase a county-held certificate serves as confirmation that you have read and
  agree to be bound by the terms..."
- The link works. The answer should be re-captured with `scripts/capture_buyers_guide.py`, then the CLAUDE.md
  procedure for a changed page applies: answer, evidence row, versioned rule with its history row, then every
  `build_*` file.

**The Parker County notice (row 9) is for a sale held on 2026-04-07.** The document is live and its quote still
matches. It is dated evidence for where and how the constable sale is held, but a newer notice would be a better
citation at the next capture.
