# Available and Auctions gap list (2026-12-27)

The owner asked: "what else can we do to improve what we already have in Available and Auctions?" The main session
measured the gaps on active rows. This file is the work list, with what each item found and what shipped. It exists so
that nothing is done twice. Read it before starting any of these items.

The rules for every item: free official sources only; respect robots.txt; no Cloudflare or CAPTCHA workarounds; no
scripting of RealAuction, LienHub, TaxSys, Bid4Assets or tax-sale.info. One PR per item. Counts are from production,
read-only, on 2026-12-27.

| # | Item | Status |
|---|------|--------|
| 1 | PA auctions: address, value, building, flood | Partly possible. See below. |
| 2 | TX auctions: CAD links, building facts, how to buy | Not started |
| 3 | FL auctions: photos, street-number addresses | Not started |
| 4 | Appraiser search links outside Florida | Not started |
| 5 | Michigan value, building and price | Not started |
| 6 | Alabama address, value and location | Not started |
| 7 | PA repository value and use; flood | Not started |
| 8 | Texas data quality: market values that are not the parcel's | See below |
| 9 | Florida Available: address and purchase path | Not started |
| 10 | Missouri price | Not started |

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
