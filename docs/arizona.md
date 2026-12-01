# Arizona (2026-11-30)

Owner instruction, 2026-11-30: "add arizona". Arizona was registered on
2026-09-30 as a gated state, on search-index evidence for one Maricopa source
(`harvesters/otc/adapters/arizona.py`, `az_maricopa_state_cp`). The CSV hosts
that adapter names (`soa.` / `ftp.treasurer.maricopa.gov`) no longer resolve.
This pass reads the counties' own pages live and activates the state with
three sources.

## How the sources were read

The pages were read live from a workstation on 2026-11-30:

- plain HTTPS, User-Agent `taxdeed-scraper/1.0`;
- no form submitted, no account, no login;
- no challenge worked around.

The Maricopa State CP list exists only as a file the Treasurer's page builds
in the browser (Blazor, a `blob:` download). The harvester opens the page
headless and clicks the page's own "CSV file" button, the one beside
"available State CP" (`scripts/harvest_expansion.py`
`browser_download_text`).

## Sources

| Source id | Ledger | County | What it is | Read 2026-11-30 |
|---|---|---|---|---|
| `az_maricopa_state_cp_list` | LIENS & CERTIFICATES | Maricopa | Treasurer's available State CP (assignments) list, "updated daily" | 5,731 rows, 5,719 certificates, 1,595 parcels |
| `az_maricopa_tax_deeded_land` | AVAILABLE (POST_SALE) | Maricopa | "Unsold Previously Offered Parcel List": tax-deeded land the State holds after an auction found no buyer | 37 parcels (list dated 10-05-2026) |
| `az_navajo_back_tax_auction` | AUCTIONS | Navajo | Back Tax Land: parcels deeded to the State in 2026, online auction from January 25, 2027 (publicsurplus.com) | 162 parcels |

### Maricopa State CP list

- **Columns:** `Parcel Number, Year, Certificate Number, Full Cash Value, CP Date, Tax Amount, Interest Amount, Fee Amount, Total Amount, NA1..NA5, City, State, Zip Code, Situs Address, Situs City, Situs State, Situs Zip Code`.
- **Owner columns:** NA1-NA5 and City / State / Zip Code are the owner's name and mailing address. They are never mapped.
- **Mapping:** the certificate number is `case_no` and `certificate_no`; the undashed APN is the parcel; the situs address is the address. "SITUS NOT AVAILABLE" (4,036 rows) is the source's no-value token, so no address is stored.
- **Amount:** `Total Amount` is tax + interest + fee as published. The page does not say it is the assignment price, so the amount's kind is `PUBLISHED_AMOUNT_KIND_UNSPECIFIED`.
- **How to buy, as the Treasurer's page says:**
  - "assignments are unsold tax liens that are struck to the State of Arizona, and available for purchase by bidders through an assignment. The interest earned on an assignment is the 16% statutory maximum";
  - "Assignment purchasers must have a bidder number".

### Maricopa unsold tax-deeded land

- **Format:** a PDF table. Its header is split over two rows; "TOTAL DUE AT CONVEYANCE TO STATE" is kept as published, kind unspecified, because no minimum bid is stated.
- **Owner column:** PREVIOUS OWNER is never mapped.
- **How to buy:** offers go on the county's "Parcel Offer Form - Previously Offered/Unsold", and the Board of Supervisors decides.

### Navajo back-tax land

- **Format:** a text PDF printed as lines, not a table.
  - Each row is the APN, the previous owner and the legal description, then the "Minimum Due".
  - Owner and legal description run together on the line, so only the APN and the Minimum Due are read (`line_pattern`).
  - A legal-description continuation line is never a row.
- **Amount:** "The minimum bid is the total amount due", so the amount is the `OPENING_BID`.
- **Sale date:** January 25, 2027, the date the list states.

## Not collected, and why

- **February tax-lien sales:** Maricopa, Pima and Cochise state that theirs run on RealAuction (`*.arizonataxsale.com`). RealAuction has refused automated collection (the owner's decision is pending), so these are never read.
- **Maricopa Reports-page map:** its layer (`ParcelLienDelinquent`) states "government internal use only ... commercial intent, resale or distribution ... prohibited" without written authorization. Not used.
- **Blocked by challenges:**
  - Cloudflare challenge: treasurer.pinal.gov, apachecountyaz.gov, coconino.az.gov, graham.az.gov, santacruzcountyaz.gov, and navajocountyaz.gov's Departments pages.
  - Akamai 403: yumacountyaz.gov.
  - Nothing behind them was read.
- **Read but not configured yet:**
  - Navajo's State-held lien table (only one of 24 books loads without a form POST).
  - La Paz's tax-deeded list (22 parcels, text blocks).
  - Mohave's monthly over-the-counter list (3 parcels; its URL changes monthly).
  - Yavapai's tax-deed list (dated 04/02/2025, stale).

## Permission

- **No reuse licence:** no page states one. Every operation runs on INTERIM records in `data/source_permissions.csv`: `OWNER_PERMISSION_REQUIRED` / `INTERNAL_RISK_ACCEPTANCE`, effective 2026-11-30, expiring 2027-04-12.
- **Not granted:** `redistribute`.
- **Status:** legal review pending.

## Where it lives

- **Configuration:** `harvesters/otc/adapters/expansion.py` (`AZ_*`, `SOURCES["AZ"]`).
- **State evidence:** `harvesters/governance/states.py` (`EXPANSION_EVIDENCE["AZ"]`).
- **Registry:** rows generated by `scripts/build_county_source_registry.py`.
- **Workflow:** the `expansion` job's `AZ` matrix leg installs headless Chromium for the Maricopa click.
- **Frontend:**
  - `public/az.html` (from `scripts/build_state_page.py`);
  - `public/az-counties.svg` and the centroids (from `scripts/build_state_basemap.py --fips 04`);
  - the per-state tables in `app.js` / `explore.js` / `satellite-map.js`.
- **Tests:** `tests/python/test_arizona_sources.py`, with fixtures in `tests/python/fixtures/arizona/` (live column names, synthetic values).
