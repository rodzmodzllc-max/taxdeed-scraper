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

## Added 2026-12-16: the biggest missing counties

The owner asked to add every missing county whose own office publishes a list. Same records as the batches above
(INTERIM, `INTERNAL_RISK_ACCEPTANCE`, expiring 2027-04-12; `redistribute` never granted), except New Orleans, whose
dataset states CC0 1.0. Every list was read live, read-only, on 2026-12-16 as `taxdeed-scraper/1.0` (counts only).
No other source below states a reuse licence. Owner columns are cut before a row exists.

| Source | Ledger | Kind | Rows | What is read |
|---|---|---|---|---|
| `la_nora_uncommitted` (Orleans) | Available | `csv` | 214 | New Orleans Redevelopment Authority, "Uncommitted Property Inventory" (data.nola.gov). No price. Its own inventory, not the City's adjudicated property. |
| `pa_philadelphia_lama_available` | Available | `arcgis` | 1,767 | The City layer behind the Philadelphia Land Bank's map: the four "Owned - Available" statuses only. No price. |
| `pa_beaver_repository` | Available | `pdf_columns` (new) | 1,992 | Repository list (file created 2026-09-01), read by column position; COST_TOTAL keeps "kind not stated". 182 mobile homes on leased land left out. |
| `pa_blair_repository` | Available | `pdf_table` | 96 | REPOSITORY_LIST.pdf, 2026-12-08. No figure. 25 trailers left out. |
| `pa_delaware_repository` | Available | `pdf_text_lines` | 247 | List updated 9/25/2026. One $1,000.00 starting bid for the whole list (process wording, not a row amount). |
| `pa_venango_repository` | Available | `pdf_text_blocks` | 323 | List updated November 9, 2026. Rows marked `*` (closed to bids), mobile homes and buildings without land left out (68). No figure. |
| `pa_elk_repository` | Available | `wp_posts` (new) | 40 | The Bureau's own posts, one per property. Building / mobile home posts left out (46). |
| `co_weld_county_held_liens` | Liens | `xls` (new) | 89 | December 2026 county-held liens; real-property accounts only (189 manufactured homes left out). |
| `co_clear_creek_county_held_liens` | Liens | `pdf_table` | 14 | Purchase price as printed for December 2026. Mostly part interests in mining claims. |
| `mn_polk_tax_forfeited` | Available | `html_table` | 0 | The page states "None available at this time" (EMPTY). |

Checked the same day and NOT added (nothing bypassed):

| County | What is there | Decision |
|---|---|---|
| Jefferson LA | No adjudicated-property list on jeffparish.gov | Records request |
| New Orleans LA (City adjudicated property) | Treasury sales suspended during a vendor change; no list | Records request |
| Oakland, Kent MI | Sold on Tax-Sale.info, already read (`mi_tax_sale_info_auction`). Oakland's own land site needs click-through terms | Already covered |
| Macomb MI | Unsold list was for the October 14 auction, held | Re-check mid-2027 |
| Travis TX | Resales listed on RealAuction, already read as `tx_realauction` | Already covered |
| St. Louis County MO | Post-third-sale page answers 403; its map layer dates from June 2025 | Records request |
| Nashville-Davidson TN | December 16 and January 20 sales cancelled; no list posted | Re-check when a sale is set |
| Knox, Hamilton TN | Sales held; results only | Re-check before the next sale |
| Denver CO | List only on the sale vendor's host | Records request for county-held liens |
| Milwaukee WI | One PDF per property, no list | Records request |
| Tulsa OK | Newspaper and office only | Records request |
| Pima AZ | Lien sale on a vendor host; no state-held list posted | Records request |
| Charleston SC | List of a sale already held | Re-check autumn 2027 |
| Cumberland PA | Two entries, one a mobile home | Too small; re-check |
| Clarion PA | List of 10-6-2026 is a scanned picture | Ask for a text file |
| Forest PA | Two rows dated 2017 | Stale |
| Wyoming, Tioga, Montour PA | Mobile homes without land (Tioga nearly all) | Not land |
| Armstrong PA | Bid forms only, no list | Records request |
| Berks, Lycoming, Adams PA | Bidding closed until March 2027 / 2028 / offers were due November 24 | Re-check |
| Warren, Indiana, Huntingdon PA | Pending rows marked by colour only / text mixed with owner names / 2024 list | Ask for a plain file |
| Fremont CO | 403 | Records request |
| Carlton MN | Sale closed October 20 | Re-check 2027 |

Broken readers checked the same day: Horry SC took its 2026 list down after the December 1 sale - the reader now
reports EMPTY (`past_cycle`) instead of an error, and stays an error when the list is missing BEFORE the sale. Sarasota's
page no longer links a county-held list at all (reader correct: FAILED, nothing closed; ask the Tax Collector for the
file). Escambia, Manatee and Union FL answer a Cloudflare 403 to a plain request too; never worked around. Charlotte FL
reads normally again (4 rows on 2026-12-16).

## County sweep, 2026-12-16

Every county website in the fifteen states was read for sale lists (1,166 sites, 979 opened, robots.txt respected). Nine
current buy-now lists were added the same day, each from the county's own page: county-held tax liens in El Paso (the
file's own total is 171), Arapahoe (the 235 certificates printed with a PIN; 283 more carry none and are not read),
Alamosa and Lake CO; Greenlee AZ over-the-counter liens; the Dauphin PA repository; the Jefferson MO Trustee list (rows
filled green or blue have an approved bid and are not read); the Lake MI land bank catalog (lots only one neighbour may
buy, NFS rows and unpriced rows are not read); Waukesha WI county-owned property. Left out on purpose: Butler PA (mostly coal
rights), Wyoming PA (mobile homes), Routt CO (mineral interests), Yavapai AZ (list dated April 2025).

## County list retry, 2026-12-22

Candidates left after the 187-county retry, each checked live on 2026-12-22 (plain HTTPS, robots.txt respected):

- **Added: Mercer County, PA** (`pa_mercer_repository`, Available). The Tax Claim Bureau's "Repository List" (a
  fixed-pitch report, printed 12-09-2026, 49 parcels; a mobile home on a leased lot is not read). Read with the new
  `pdf_fixed_pitch` document format: each character sits at its own column, so the owner column is cut away by position.
  No per-parcel price: the bureau's terms say all repository properties are sold for no less than $1,200.00.
- **Not added:** Bexar TX (the resale list is a scanned page with machine-read text that gets account numbers wrong);
  York PA (the repository notice is a scanned image; the bureau sells the current list for $50 - the owner's call);
  Yuma AZ (the county's documents now return 404; the 2027 sale's list is not posted); Kandiyohi MN (the page lists no
  parcels); Douglas MN and Miller MO (robots.txt closes the list files to automated reads); Clearfield PA (the tax sale
  list link returns 404; no repository list); Union PA (only the past September 2026 upset list); Escambia AL (the
  State's own list of its tax-delinquent land in the county is already read through `al_ador_transcripts`).

## New sources round, 2026-12-27/28 (thinnest states first)

Owner, 2026-12-28: "work on the sources". Every list below was read live, read-only, on 2026-12-27 from the county or
parish's own site as `taxdeed-scraper/1.0` (robots.txt read, counts only). Same records as the batches above (INTERIM,
`INTERNAL_RISK_ACCEPTANCE`, expiring 2027-04-12; `redistribute` never granted). No source states a reuse licence.

| Source | Ledger | Kind | Rows | What is read |
|---|---|---|---|---|
| `la_caddo_adjudicated_bids` (Caddo) | Auctions | `linked_document` + `hop_link_pattern` (new) | 36 | The Parish of Caddo's "Adjudicated Property Details" page links one event page per sealed-bid sale; each links its "Public Notice" PDF. One row per "Property N: - COSTS - $x, <legal> (<geographic number>)"; the sale date is the bid opening the notice prints (2027-01-22, 2027-01-27). No minimum bid; COSTS are not a price and are not read. A notice whose date has passed is skipped. |
| `mo_greene_post_third` (Greene) | Available | `linked_document`, `pdf_text_lines` | 4 | Collector of Revenue "Properties Available for Sale under RSMo 140.250" (post-third offer), updated 10/9/2026. Parcel, location and the delinquent tax; the owner's name before the parcel number is skipped. |
| `wi_manitowoc_tax_foreclosed` (Manitowoc) | Auctions | `linked_document`, `pdf_text_blocks` | 1 | Class One Notice, 1st round (s. 75.69): sealed bids at no less than the appraised value, due 01.11.2027 (the row's sale date). The file name changes each round; the link is read from the Foreclosed Property page. |
| `wi_stcroix_tax_deed` (St. Croix) | Available | `html_text_blocks` (new) | 1 | Tax Deed Property page, section "Properties - No Bid Deadline" only: PIN, description, minimum bid required. |
| `wi_wood_tax_deed_otc` (Wood) | Available | `html_text_blocks` | 1 | Treasurer's Tax Deed page, section "Over the Counter Sales" only (the sealed-bid section is never read as this list). |

**Wyoming (asked: why the harvest stopped on 2026-10-25).** It did not stop: the `expansion` WY leg runs daily and read
Albany County on 2026-12-27 as EMPTY (`superseded_list`). The county's own pages name the next sale (August 13, 2027);
the 2026 layer is the finished sale's first list, so all 253 rows are `closed` (never `sold`). The daily successor
check (`successor_service_pattern`) reports "no later list service published yet". No other Wyoming county posts a
current list or county-held certificates online (Laramie, Uinta, Carbon, Park, Goshen, Natrona, Sweetwater, Campbell,
Sheridan, Fremont checked): the lists appear in the newspaper before each summer sale.

Checked and NOT added (nothing bypassed):

| Place | What is there | Decision |
|---|---|---|
| Florida: Bradford, Calhoun, Columbia, Dixie, Gulf, Hamilton, Hardee, Holmes, Madison (+ DeSoto, Wakulla) | Lands Available pages state an empty list (Gulf dated 2026-12-15; Holmes February 2026; Bradford April 2026) | Nothing to read; re-check |
| Florida: Collier, Gilchrist, Jefferson, Lafayette, Liberty | No Lands Available page (Collier's list browser loops a cookie check; Jefferson's file is upcoming sales, labelled blocks) | Re-check |
| Florida: Okeechobee, St. Johns | Lands Available only through the Pioneer TaxSmart portal | Not a list file |
| Florida: Baker, Union, Glades | 403 (Glades' link goes to a municode document that answers 403) | Records request |
| Cass MN | Over-the-counter PDFs are on cassweb, but every page of the county's own site answers 403 | Not read |
| Anoka MN | Notice of 4 parcels; the January 7-14 resale covers only those unsold in November, and the notice does not say which | Not read (would guess) |
| Park, Teller, Larimer CO | County-held lien lists dated December 2024 / December 2025 | Stale; re-check after the 2026 lists post |
| Newberry SC | FLC list "Updated June 2025", about 3 rows | Stale |
| Montgomery, Blount, Anderson TN | Lists of sales already held; next lists about a month before each sale | Re-check |
| Calcasieu Parish, City of Monroe LA; Kershaw, Dorchester SC; Conejos CO; Lyon MN; Marathon, Fond du Lac WI; Apache, Gila, Santa Cruz, Coconino AZ | 403 | Records request |
| Apache AZ: Over-the-Counter Tax Lien List (county Treasurer PDF, dated April 1, 2026) | Rechecked 2026-12-28: the PDF and robots.txt both answer with a Cloudflare challenge page (403) | Not read; records request or the county allowing automated reads |
| Oklahoma: Canadian, Rogers, Grady, Mayes | Lists only on oktaxrolls.com (403 to automated reads) | Not read |
| Laurens SC | laurenscounty.us redirects to an unrelated site | Not followed |
| Outagamie, Eau Claire, Winnebago, Jefferson WI; Morrison, Olmsted, Waseca MN; Garfield, Mesa, Jefferson, Delta CO; Madison TN; Livingston, St. John LA | Sales only on a vendor host | Excluded |
| Oneida WI | Last round's bids closed 2026-07-31 | Re-check next round |
