# Available and Auctions gap list (2026-12-27)

The owner asked: "what else can we do to improve what we already have in Available and Auctions?" The main session
measured the gaps on active rows. This file is the work list, with what each item found and what shipped. It exists so
that nothing is done twice. Read it before starting any of these items.

The rules for every item: free official sources only; respect robots.txt; no Cloudflare or CAPTCHA workarounds; no
scripting of RealAuction, LienHub, TaxSys, Bid4Assets or tax-sale.info. One PR per item. Counts are from production,
read-only, on 2026-12-27.

| # | Item | Status |
|---|------|--------|
| 1 | PA auctions: address, value, building, flood | Done for location and lot size (#459). Address and value: none free. |
| 2 | TX auctions: CAD links, building facts, how to buy | Harris how-to-buy done (#461); Dallas CAD links in #465. Rest: no verified page. |
| 3 | FL auctions: photos, street-number addresses | Address fix done (#462). Photos: storage budget (owner). |
| 4 | Appraiser search links outside Florida | Done for Dallas, Hennepin, St. Louis City and Philadelphia (#465). |
| 5 | Michigan value, building and price | Not fillable from a free source (see below). |
| 6 | Alabama address, value and location | Jefferson and Montgomery done (#464). |
| 7 | PA repository value and use; flood | Philadelphia done (#463). |
| 8 | Texas data quality | Rule done (#460). |
| 9 | Florida Available: address and purchase path | Address via #462. Purchase path: no page publishes one (see below). |
| 10 | Missouri price | Not published per parcel (see below). |

## 1. PA auctions (879 rows)

**Source.** All 879 rows are one source, Monroe County's repository auction list (`pa_monroe_repository_auction`).
The rows had no address, value, building facts, location or flood data.

**How the list identifies a property.** Each row prints two identifiers:

- **"Parcel id"** is the county's tax code (district.map.block.lot, for example `NN.NNA.N-NN.NN`). It is the row's
  identity, and it was also stored as the parcel.
- **"Map #"** is the county's 14-digit PIN. This is the identifier on the county parcel map: PASDA's
  `MonroeCounty/MapServer/1`, field MAPNUMBER. The list printed a 14-digit Map # on 80 of 80 rows checked.

**The fix (shipped).**

- The parcel is now read from the list's Map #. The tax code stays the row's identity (`case_no`), so no row is
  re-keyed.
- A new enrichment layer, `pa_monroe_pasda_parcels`, joins on MAPNUMBER by exact match. It fills the coordinates (the
  parcel outline's centroid) and the lot size (the outline's area, labelled as derived).
- With coordinates in place, the existing flood and aerial-picture steps can run on these rows.

**What is not possible.** The PASDA layer publishes only the PIN and the outline. Monroe County sells its assessment
data: its GIS fee schedule lists "parcel data for the entire County with Assessment data" at $3,000. No free official
source was found for the address, value, land use or building facts. Third-party resellers exist, but they are paid
and are not used.

## 8. Texas data quality

**Orange County trust property (`tx_orange_trust_property`).** Only one row carried 2,087,858; it is not repeated
across rows. The figure came from the TxGIO StratMap market value for that account. The same record's land value
(5,134) plus improvement value (28,241) is about 33,000, so 2,087,858 is a total over several accounts, not this
parcel's value.

**LGBS (`tx_lgbs`).** 120 rows show a market value more than 20 times the price. Most of these are real:

- On 65 of them, the county's market value agrees with its own land plus improvement values. A minimum bid far below
  value is normal in a Texas tax suit.
- Five rows are clearly wrong. Their market value is more than 3 times the same record's land plus improvements.
- 48 rows have no land/improvement split, so there is nothing to check them against. They are left as they are.

**The rule (shipped in its own PR).** In the parcel enrichment (`parcels.market_not_the_parcels`), a market value more
than 3 times the same record's land plus improvement values is never written. If the same source wrote one earlier,
the next enrichment run clears it. A value from another source is never cleared.

## Outcomes of the remaining items (2026-12-27)

### 2. TX auctions

- **Harris.** 81 of 82 rows on the Tax Office's own sale list (`tx_hctax`) had no how-to-buy. The Tax Office's sale page was already verified, but it was only applied to the LGBS Harris rows. #461 also applies it to `tx_hctax`, scoped to AUCTIONS.
- **No verified page yet** for: Dallas, Matagorda and Nueces (RealAuction calendars); Dimmit, Jack, Wilbarger and Young (PBFCM); Wichita (GovEase); Bandera (MVBA). Each needs a county page captured by `job=evidence` before it gets a how-to-buy.
- **Building facts.** TxGIO StratMap publishes no building fields. The Harris CAD layer, which does publish them, already runs.

### 3. FL auctions

- **Addresses.** 427 of 1,848 rows have no house number. 176 of those were already matched to the FDOR roll, but the ZIP code's digits made `is_junk_address()` keep the listing's street. #462 replaces it with the roll's numbered situs line.
- **Photos.** 1,821 of these rows have coordinates and already show the live USDA aerial. Stored photos are capped by the 950 MB storage budget; changing that is the owner's decision.

### 4. Appraiser links

- **Verified and added** (#465): Dallas CAD account, Hennepin PID, St. Louis City parcel, Philadelphia OPA account. Each link was opened with a real number and showed that property.
- **No working link found, so none added:**
  - Tarrant (TAD 404; its robots file disallows everything);
  - Harris (403);
  - Allegheny (RealEstate page 404/500);
  - Jackson MO and Ramsey MN (certificate error, timeout);
  - Detroit, Shelby TN and East Baton Rouge (404).

### 5. Michigan

- **Detroit Land Bank lots** (29,744 rows) are tax-exempt vacant lots. They have no SEV or taxable value; land value is already filled on 29,632.
- **Price.** DLBA sells under program policies, not per-parcel prices.
- **Year built.** Most of these are vacant land.
- **Lead for later:** Saginaw (732 rows; values on 118).

### 6. Alabama

- **Jefferson** (11,456 rows) and **Montgomery** (1,144) were already joined for coordinates. #464 also maps the address and the values.
- **Mobile** stays coordinates-only: its licence limits use to placing tax-sale listings.
- **The other county layers** are coordinates-only until their fields and terms are read.

### 7. PA repository

- **Philadelphia** (1,767 rows, #463): the City's OPA properties, read through the Carto SQL API, give market value, category, use and lot area. The OPA number matched on 39 of 40 sampled rows.
- **Pittsburgh / Allegheny:** the assessment site's record pages answer 404/500; WPRDC's CKAN is not yet wired.
- **Beaver, Schuylkill and Fayette:** no free value layer found (Fayette's assessment site is click-through).

### 9. Florida Available

- **Placeholder addresses** remain only on rows already matched to the roll, which has no numbered situs for them (vacant land).
- **Purchase path.** The earlier evidence runs (36858070184, 36865836152) found:
  - Putnam and Polk: no Lands Available purchase step on the official pages;
  - Hillsborough: no first-action contact;
  - Palm Beach and Lee: 403.

### 10. Missouri

- **St. Louis LRA** (9,778 rows) publishes no price in either inventory CSV. Sales are by offer under LRA policy; side lots are sold under a separate side-lot policy.
- **Kansas City and Jefferson County** are already 100% priced.
