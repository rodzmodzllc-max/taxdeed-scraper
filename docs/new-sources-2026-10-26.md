# New sources sprint (2026-10-26)

**Owner decision, 2026-10-26:** "You need to find every fucking property and every source, and then we'll work on
the legal shit." Terms-of-service and licensing risk is accepted by the owner for **collection**. Every source below:

- holds owner-accepted INTERIM permission records in `data/source_permissions.csv` (`discover`, `fetch`, `parse`,
  `store`; `OWNER_PERMISSION_REQUIRED` + `INTERNAL_RISK_ACCEPTANCE`, effective 2026-10-26, expiring 2027-04-12),
  written by `scripts/add_owner_interim_permissions.py`, plus INTERIM `display` and `link` records (no `redistribute`);
- is **APPROVED for customer publication** on the owner's second decision of 2026-10-26 ("Do not block vendors. Post
  their shit"), exactly like main's publish-all-sources sources: registry restrictions "Owner approved customer
  publication 2026-10-26; legal review pending" (`expansion.PUBLICATION`, `OWNER_APPROVED_2026_10_26`);
- is collected for **every** ledger, auctions included: `source_publication.owner_collection()` lets the sprint's
  sources (`expansion.NEW_SOURCE_IDS`) through the collection rule; the permission record is still required.

Hard limits kept: no login, no CAPTCHA, no paywall, no IP evasion or proxy rotation; honest User-Agent; polite rate.

Structure was read live from the sandbox on 2026-10-26 (field names, counts, status vocabularies only) and validated
read-only on GitHub Actions with `job=evidence`, `evidence_scope=new_sources_validate` (no database credential; the
harvest prints counts and identifier shapes only).

## Implemented

| State | Source id | Ledger | What | Live count 2026-10-26 |
|---|---|---|---|---|
| MO | `mo_kc_landbank` | Available | Land Bank of Kansas City, MO - ePropertyPlus `public-kclb` (list presence; one Clay row and the vendor's test row excluded) | 2,575 |
| PA | `pa_pittsburgh_city_property` | Available | City of Pittsburgh city-owned property - ePropertyPlus `public-pgh`, `s_custom_0010 = 'Available for Sale'` | 1,590 of 2,933 |
| MI | `mi_wayne_county_landbank` | Available | Wayne County Land Bank - ePropertyPlus `public-wclb`, `available = 'Y'` | 810 of 841 |
| MI | `mi_saginaw_landbank` | Available | Saginaw County Land Bank - ePropertyPlus `public-sclb` (list presence; no price) | 712 |
| MI | `mi_calhoun_landbank` | Available | Calhoun County Land Bank - ePropertyPlus `public-cclb` (list presence) | 219 |
| MI | `mi_tax_sale_info_auction` | Auctions | Tax-Sale.info (Title Check, LLC) upcoming county auction catalogs - Oct 30, 2026 No Reserve Auction (46 counties); one registry row per county of the 2026 season (75) | 753 |
| MI | `mi_tax_sale_info_surplus` | Available | Tax-Sale.info surplus (unsold, first come first served) catalogs, 8 counties | 57 |
| SC | `sc_horry_tax_sale` | Auctions | Horry County Treasurer's newest dated delinquent real-estate list (Dec 1, 2026 sale); FLC Bid Amount = opening bid | 2,343 |
| CO | `co_saguache_tax_sale` | Auctions | Saguache County "2026 Tax Sale" ArcGIS layer (tax lien sale list) | 900 |
| MN | `mn_hubbard_tfl_otc` | Available | Hubbard County tax-forfeited land, `Sales_Status = 'OTC'` | 16 |
| MN | `mn_stpaul_hra_properties` | Available | Saint Paul HRA land held for resale, Marketing Status 5 (available on the open market) | 32 |

New adapter code: `harvesters/otc/adapters/tax_sale_info.py`, `harvesters/otc/adapters/paged_table.py`; ePropertyPlus
per-portal options (`offered=()` list presence, `excluded`, `county_field`, `status_field`; the `required_fields` change
is the same as the Cook County PR #181); tabular `document_sheet="*"`; runner kinds `tax_sale_info`, `paged_table`.

Runner validation: `job=evidence`, `evidence_scope=new_sources_validate`, run 40387071809 (2026-10-26, no database
credential) - every source in the table read COMPLETE with the counts above (Tax-Sale.info: 46 county auction catalogs
COMPLETE, the rest EMPTY `no_catalog_listed`; surplus: 7 COMPLETE, Presque Isle EMPTY).

## Found, not implemented (and why)

- **Genesee County Land Bank (Flint, MI)** - ~10,670 listings ("Search All Properties", 427 pages of 25, a server-side
  session-paged table). Reader built and tested (`paged_table.py`, config `expansion.MI_GENESEE_LANDBANK`: one
  FindTWP township / city part at a time, a failed part restarted, the parts must add up to the full search), but
  **held**: the site answers HTTP 500 at random about every 50-60 pages (and on six township filters every time), and a
  500 mid-session moves its page cursor; Flint quadrant 40 (123 pages) failed on all three attempts in the sandbox.
  Runner run 40387071809 also FAILED it (HTTPError). Next: split the Flint quadrants further (FindPropclass within
  FindTWP), then schedule it.

- **Wright County MN tax-forfeited parcels** (38 'Open', auction starting price) - `expansion.MN_WRIGHT_TAX_FORFEIT`,
  held until 2026-10-27 because the Minnesota page's customer copy said no auction source was tracked. That copy now
  names Wright County (owner approval 2026-10-27); the config is in `SOURCES["MN"]` / `NEW_TABLE_SOURCES`, the ledger
  map, `data/state_ledgers.csv` (MN AUCTIONS TRACKED) and the INTERIM permission records, and runs in the MN expansion leg.
- **CivicSource (Louisiana adjudicated / tax sales: Orleans, Jefferson and other parishes)** - the site's TLS chain
  fails verification from the sandbox; not probed from a runner yet.
- **South Carolina county tax sale lists** (Greenville, Charleston, Richland, Lexington, Berkeley, Spartanburg ...):
  lists are newspaper ads or not posted as files; Spartanburg / Berkeley return 403 to a scripted read; Richland 503.
- **Washington County PA upset / judicial sale layers** (266 / 83): sale dates 2026-09-30 and 2026-06-24 - past.
- **St. Louis County MO "Post Third" layer** (1,091): last edited June 2025 - stale.
- **Mille Lacs MN** (8 'SALEABLE'): no sale type or price - availability not stated.
- **Davidson TN, Tulsa OK**: no list file published (newspaper / office only).
- **Milwaukee County foreclosed / county-owned layers**: mortgage foreclosures and ownership, not tax-sale offers.
- **Philadelphia (PA)** is in PR #184, **Cook County (IL)** in PR #181 - not duplicated here.

## Front-end wiring still needed (not done here: app.js is owned by another session)

- `COORD_SOURCE_COORDINATES` (app.js) / `harvesters/sources/coordinates.py`: the new land-bank portals publish their own
  points (`LAND_BANK_GIS`), the Tax-Sale.info catalogs their own lat/long; the two tables are pinned equal, so they were
  left unchanged - rows read "Origin not recorded" until both are updated.
- `AVAILABLE_PROGRAMS` (program names per source id) and the MN auctions copy above.

## Added 2026-12-01: Sauk County, WI (Available)

- `wi_sauk_tax_foreclosure_otp`: the Sauk County Treasurer's "Properties for Sale by Offer to Purchase"
  (www.co.sauk.wi.us/treasurer/sauk-county-properties-sale-offer-purchase). The page's map draws the
  TaxParcelsForSale service, whose layer 0 is the whole county parcel layer (50,916 features); the parcels
  offered carry PSTLADDRESS = 'OFFER TO PURCHASE' (2 on 2026-12-01; the 'SEALED BID' mark: 0). Read live
  read-only 2026-12-01: COMPLETE, 2 rows. Same owner decision as this sprint (INTERIM records, APPROVED,
  legal review pending). No price is mapped: an offer must meet or exceed the appraised value "listed for the
  parcel", but the layer's only figure sits unlabelled at the start of the land-records note (LRSNOTES), which
  is never mapped. The map service returns no geometry, so no coordinates. The Offer to Purchase form, office
  and payment terms are a verified acquisition evidence row; Wisconsin's Available ledger is now TRACKED.

Not added the same day:
- Teller County, CO county-held liens (DocumentCenter/View/4497): the only list is dated 12/11/25, so its
  "Current Purchase Price" column is almost a year old, and it is an OCR'd scan whose identifiers are garbled
  on several rows ("NOD26608", "RD056853", dates like "11/15102"). The site also began answering with a
  Cloudflare challenge during the read; nothing was bypassed.
- St. Croix County, WI (sccwi.gov/708/Tax-Deed-Property): two parcels published as free text, not a table or
  layer; needs its own parser. Morgan County, CO county-held certificates were already collected
  (`co_morgan_county_held_certificates`).

## Added 2026-12-10: Hennepin County, MN (Auctions) and Greenville County, SC (Available)

Owner, 2026-12-10: "We need to get these properties on this site... every county." Same owner decision as this
sprint (INTERIM discover / fetch / parse / store / display / link records expiring 2027-04-12, never redistribute;
publication APPROVED, legal review pending). Each list was opened live, read-only, that day.

- `mn_hennepin_tax_forfeit`: the county's tax-forfeited land page (hennepincounty.gov/tfl) says "Properties for sale
  are listed on our tax-forfeited land inventory site" - the ePropertyPlus portal public-hennepin. Live read:
  147 rows, all Hennepin; currentStatus For Sale-Auction 25, For Sale-Adjacent Owner 14, Sold 62, Purchase in
  Process 29, Sold-Pending Claims Review 13, Forfeited 4. Only For Sale-Auction is read (AUCTIONS; the county sells
  by online auction; the portal publishes no sale date). Adjacent-owner offers are not open to the public and are
  never read. Amount = the portal's own custom field labelled "Opening Bid" (d_custom_0007, 2 of 25 rows;
  minimumBid is 0 / empty on every offered row and is not read). Points are the portal's own (8 of 25).
  Read COMPLETE, 25 rows.
- `sc_greenville_forfeited_land`: the Treasurer's page links "FLC Properties" (pdf/FLCProperties.pdf). Live read: one
  page, no table, "Currently there are no Forfeited Land Properties available. Please check back." (document
  metadata 2024-12-17). `sc_flc.GREENVILLE` reads EMPTY (`empty_marker`) on that statement only; any document
  without it reads FAILED (`FORMAT_NOT_YET_OBSERVED`) until a populated list's columns have been observed - no
  column map is guessed and no false EMPTY can close a row.

Checked the same day and NOT added (nothing bypassed):
- Baker, FL - bakerclerk.com/wp-content/uploads/Lands-Available.pdf: Cloudflare "Just a moment..." challenge (403).
- Escambia, FL - public.escambiaclerk.com/taxsale/landsavailable.asp: Cloudflare challenge (403), as before.
- Richland, SC - Forfeited-Land-Available page: Akamai "Access Denied" (403), as on 2026-10-02.
- Travis, TX - the given resale list URL answers 404; the Tax Office's foreclosed-property page now sends resales
  to travis.texas.realforeclose.com (RealAuction, already read as `tx_realauction` for auctions; RealAuction refused
  automated collection, owner decision pending - not added as a second reader).
- Washington, MN - the tax-forfeited land page publishes its one parcel as prose (no table, file or layer); its
  2nd auction was 2026-12-07.
- Charleston, SC - the Delinquent Tax page's RP-Tax-Sale-Listing.xlsx (1,174 rows) is the list for the sale held
  2026-11-09 (past); the Sealed-Bid-list.xlsx is the 2022 tax sale's. Neither is current inventory.

## Added 2026-12-10 (second batch): La Paz AZ, Erie and Schuylkill PA, St. Louis / Itasca / Crow Wing MN

Same owner decision and records as the batch above (INTERIM discover / fetch / parse / store / display / link,
`INTERNAL_RISK_ACCEPTANCE`, expiring 2027-04-12; APPROVED). Each list was read live, read-only, on 2026-12-10
(counts only):

| Source | Ledger | Kind | Rows | What is read |
|---|---|---|---|---|
| `az_lapaz_tax_deeded_land` | Available | `pdf_text_lines` | 22 | "2026 Compiled Tax Deeded Properties for Sale" (dated 4-06-2026): `Parcel # <id> $<total taxes, interest, dues, penalties & costs>`; the former-owner lines are never read. Written bid on the Board's form. |
| `pa_erie_repository` | Available | `xlsx` (new runner kind) | 160 | The Tax Sales page's "Repository List" workbook; 7 rows marked `PENDING` are not offered. No per-parcel figure (one $250.00 minimum). |
| `pa_schuylkill_repository` | Available | `pdf_table` | 378 | "Repository Listing as of 7-13-26": PARCEL / PROPERTY LOCATION / OPENING BID; the OWNER column is never mapped. |
| `mn_stlouis_settlement_sale` | Available | `pdf_text_lines` | 275 | Winter 2026-27 settlement sale "Available" book: one line per tract, PIN and the listed total price (sold over the counter, first come first served). |
| `mn_itasca_tax_forfeited_otc` | Available | `pdf_text_lines` | 6 | 2026 OTC General Listing (revised 8/18/2026): PID and appraised value. |
| `mn_itasca_emv_auction` | Auctions | `pdf_text_lines` | 21 | EMV Auction Listing 12-14-2026: PID and EMV (the starting figure). A figure printed with a stray space ("$ 2 ,413,800.00") is joined inside its money cell only. |
| `mn_crowwing_otc` | Available | `pdf_table` | 153 | 2026 Over the Counter List 12/08/2026: RE Code(s), Description, Sales Price. |

Checked, not added: Mohave AZ (over-the-counter window ended 2026-11-30, no list linked); Macomb MI (both 2026
auctions held); Kalamazoo MI land bank (0 offered rows); Butler and Mercer PA (owner and description printed as one
line, figures historical); Pine MN (3 tracts inside a resolution PDF); Aitkin MN (flyer, no table); Forest WI and El
Paso CO (April 2026 lists, stale); Langlade WI (no list link); Tuscaloosa AL (rows lead with names; the State already
holds that inventory, `al_ador_transcripts`).

Refused to an automated client (403 / challenge) - never worked around: Baker County Clerk of Court FL, Escambia
County Clerk of the Circuit Court & Comptroller FL, Richland County SC Forfeited Land Commission, Pinal County
Treasurer AZ, Yavapai County AZ, Racine County Treasurer WI, Rock County Treasurer WI, and oktaxrolls.com (the host of
several Oklahoma county treasurers' lists).
