# Property data quality report (2026-12-28)

Read-only audit of production `public.properties` (Supabase project `cqnnnvpbocafuvpzfbzu`), run 2026-12-28
~15:40 UTC with SELECT statements only. Nothing was written, no migration was applied, no URL was fetched.

This repository is public: the report carries counts, percentages, source ids, county names and SQL only. No
parcel, case number, address, owner or property-level URL appears here.

Definitions reused from: `docs/inventory-status.md` (status vocabulary, "absence is `closed`"),
`docs/publication-gate.md` (gate semantics; migration 031 is **not** applied - there is no `publication_state`
column in production), `docs/ledger-eligibility.md` (ledger names), `docs/mrv.md` (MRV references),
`docs/enrichment-gaps-2026-12-27.md` (known enrichment gaps), `scripts/publish_public_listings.py` (public-file
universe) and `public/app.js` (`isPublishable`, `unconfirmedRecord`, `isPastDue`, `detroitSubsetStatus`).

---

## 1. Headline numbers and reconciliation

### Three different "active" numbers exist. Only one of them is what a signed-in user sees.

| Name | SQL | Rows |
|---|---|---|
| **A. Total rows** | `select count(*) from properties` | **116,695** |
| **B. DB-active (the Dec 28 baseline)** | `select count(*) from properties where status = 'active'` | **94,293** |
| **C. App-visible (signed-in, approved account)** | definition C below | **62,750** |
| **D. Public-file universe (pre-remnant filter)** | definition D below | **53,279** |

**Reconciliation result:** the reported baseline (~94,300 active in 15 states) matches definition B **exactly,
per state and per ledger**:

| State | Baseline | B. DB-active | C. App-visible | B − C | Why the difference |
|---|---|---|---|---|---|
| MI | 31,670 | 31,670 | **1,914** | 29,756 | 29,702 Detroit Land Bank rows outside the customer subset (app.js `detroitSubsetStatus`: only "Marketed Structure For Sale" lots, then a 50 % hash = 56 of 120 shown; the 14 program rows never shown); 54 `mi_tax_sale_info_surplus` rows BLOCKED and not re-read since Dec 16 |
| AL | 15,918 | 15,918 | 15,918 | 0 | |
| MO | 12,642 | 12,642 | 12,642 | 0 | |
| PA | 8,137 | 8,137 | 8,137 | 0 | |
| AZ | 7,720 | 7,720 | 7,720 | 0 | (but see §3: 7,642 certificates = 2,319 distinct parcels) |
| TX | 5,194 | 5,194 | 5,177 | 17 | Available rows not confirmed by their source in 7 days (11 `tx_bexar_resale`, 6 `tx_pbfcm`) |
| LA | 4,790 | 4,790 | 4,790 | 0 | |
| FL | 3,771 | 3,771 | **2,017** | 1,754 | 1,750 lien certificates unconfirmed (1,518 LienHub rows **never** read back; 232 Sarasota rows not read since Dec 9); 4 Available rows stale (3 since Nov 3) |
| TN | 1,759 | 1,759 | 1,759 | 0 | |
| SC | 942 | 942 | 942 | 0 | |
| CO | 795 | 795 | 795 | 0 | |
| MN | 513 | 513 | 513 | 0 | |
| OK | 413 | 413 | 413 | 0 | |
| WI | 29 | 29 | 13 | 16 | 16 Dane auction rows whose sale date has passed but `status` is still `active` |
| WY | 0 | 0 | 0 | 0 | 253 rows, all closed (last read Oct 25) |
| **Total** | **~94,300** | **94,293** | **62,750** | **31,543** | |

| Ledger | Baseline | B. DB-active | C. App-visible |
|---|---|---|---|
| Available / OTC (`source='laft'`) | ~80,000 | 80,049 | 50,272 |
| Liens & certificates (`source='certificate'`) | ~10,200 | 10,205 | 8,455 |
| Auctions (`source='auction'`) | ~4,000 | 4,039 | 4,023 |

**Conclusion:** the 94,300 figure is a database count, not customer inventory. 33.5 % of it (31,543 rows) is
never shown to any non-admin user, and 94 % of that gap is a single Detroit source. Any marketing or home-page
number should use definition C (or D for the public pages), not B.

### Definition C - app-visible (mirrors `public/app.js isPublishable()` for an approved, non-admin account)

Production `config.js` sets `publicationMode: "preview"` and `availableGate: "off"`, and `my_entitlement()`
(migration 027) does not exist, so every approved account is a "tester" in preview mode. RLS on `properties` is
only `is_approved()`; `get_properties_list()` returns every row of the state. The filtering happens in the browser:

```sql
select count(*) from properties p
where coalesce(status,'active') not in ('dropped','sold','notfound','closed')          -- isGone()
  and coalesce(publication_status,'') <> 'BLOCKED'                                     -- BLOCKED never shown
  and not coalesce(source='auction' and sale_date < current_date, false)               -- isPastDue()
  and not ( coalesce(status,'active') in ('active','available')                        -- unconfirmedRecord(), 7 days
            and not (source='auction' and sale_date is null)
            and (last_seen_at is null or last_seen_at < now() - interval '7 days'))
  and coalesce(source_id,'') <> 'mi_detroit_landbank_programs'                         -- Detroit subset
  and not (coalesce(source_id,'') = 'mi_detroit_landbank_lots'
           and trim(coalesce(inventory_status_raw,'')) <> 'Marketed Structure For Sale');
-- = 62,814; minus 64 structure rows outside the FNV-1a 50 % hash (computed in SQL with a
-- recursive CTE over the same "source_id|parcel" key app.js hashes: 56 of 120 in subset) = 62,750
```

Not modelled: `offCurrentSaleList()` (an auction absent from its county's latest read is labelled, can drop from
default views), `goneExpired()` and per-user hidden rows. These can only lower C slightly.

### Definition D - public listing files (`scripts/publish_public_listings.py query()`)

```sql
select count(*) from properties
where status in ('active','available') and delisted_at is null
  and (publication_status is null or publication_status in ('APPROVED','APPROVED_GRANDFATHERED'))
  and coalesce(source_id,'') not in ('mi_detroit_landbank_lots','mi_detroit_landbank_programs')
  and ((source='laft' and last_seen_at >= current_date - 7) or (source='auction' and sale_date >= current_date));
-- = 53,279 (50,216 Available + 3,063 Auctions; 248 state-county pairs; 14 states)
```

The publisher then drops small strips/easements (`remnant_rule.py`), which SQL cannot reproduce, so the live
`stats-v1.json` "properties" counter should be somewhat below 53,279. Liens are excluded from the public counter
by design. Note D uses `sale_date >= today` for auctions, so 960 active auctions with **no sale date** (SC 890,
MN 38, TX 32) are counted in C but not in D.

---

## 2. Distribution

### By state (DB-active, B)

Counties with active rows, active sources: AL 39 counties / 1 source; AZ 3 / 4; CO 8 / 9; FL 46 / 13; LA 3 / 3;
MI 11 / 8; MN 7 / 8; MO 4 / 4; OK 7 / 7; PA 13 / 13; SC 4 / 4; TN 1 / 1; TX 122 / 11; WI 6 / 6; WY 0 / 0.
**274 state-county pairs** have an active row (351 have any row): 230 with Available, 62 with Auctions, 35 with
Liens. 107 pairs have fewer than 10 rows; 63 have 100 or more.

### Concentration (top counties, DB-active)

| County | Active | App-visible | Share of B |
|---|---|---|---|
| Wayne, MI | 30,576 | ~874 | 32.4 % |
| Jefferson, AL | 11,456 | 11,456 | 12.1 % |
| St. Louis City, MO | 9,778 | 9,778 | 10.4 % |
| Maricopa, AZ | 7,679 | 7,679 | 8.1 % |
| East Baton Rouge, LA | 4,520 | 4,520 | 4.8 % |
| Jackson, MO | 2,575 | 2,575 | 2.7 % |
| Beaver, PA | 1,992 | 1,992 | 2.1 % |
| Philadelphia, PA | 1,767 | 1,767 | 1.9 % |
| Shelby, TN | 1,759 | 1,759 | 1.9 % |
| Allegheny, PA | 1,590 | 1,590 | 1.7 % |

The top 5 counties hold 64,009 of 94,293 active rows (67.9 %). "Nationwide" coverage is, in row terms, five
metro-area lists.

### By source (DB-active, largest)

`mi_detroit_landbank_lots` 29,744 · `al_ador_transcripts` 15,918 · `mo_stl_lra_inventory` 9,778 ·
`az_maricopa_state_cp_list` 7,642 · `la_ebr_adjudicated` 4,520 · `tx_lgbs` (Available) 3,910 · `mo_kc_landbank` 2,575 ·
`pa_beaver_repository` 1,992 · `fl_realauction` 1,840 · `pa_philadelphia_lama_available` 1,767 ·
`tn_shelby_landbank` 1,759 · `pa_pittsburgh_city_property` 1,590 · `fl_lienhub_certificates` 1,518. 92 distinct
source ids have active rows; every active row has a `source_id` and a county (0 null).

### By status (all rows, `source × status × publication_status`)

| Ledger | active | closed | sold | dropped | notfound |
|---|---|---|---|---|---|
| auction | 4,039 | 12,209 | 426 | 8 | 0 |
| certificate | 10,205 | 167 | 0 | 0 | 56 |
| laft | 80,049 | 9,536 | 0 | 0 | 0 |

Active by `publication_status`: APPROVED 85,899 · APPROVED_GRANDFATHERED 4,747 · null 3,590 · BLOCKED 57.

---

## 3. Identity and duplicates

- **Uniqueness key confirmed** from `pg_constraint`: `properties_state_source_county_case_no_key UNIQUE (state,
  source, county, case_no)`, plus the `id` primary key. No other unique index.
- Duplicates on the key: **0** (`count(*) - count(distinct (state,source,county,case_no))`), 0 case-insensitive
  collisions, 0 null `case_no` (so the NULLs-are-distinct gap in the constraint is not being exploited today).
- **Cross-source duplicates** (same state + county + normalized parcel from two different `source_id`s, active):
  **0 groups.** One parcel group spans two ledgers from the same source id.
- **Same-source, same-parcel groups (active)**: 1,683 groups, 7,891 rows (6,208 surplus rows), normalized
  parcel = `regexp_replace(upper(parcel),'[^A-Z0-9]','','g')`:

| Source | Groups | Rows | Surplus | Interpretation |
|---|---|---|---|---|
| `az_maricopa_state_cp_list` | 1,278 | 6,601 | 5,323 | Several state-held certificates of purchase per parcel; each has its own certificate number, **`tax_year` is empty on all 7,642 rows**. Legitimate as certificates, but 7,642 "liens" = **2,319 parcels** |
| `tx_lgbs` | 268 | 883 | 615 | Same parcel listed more than once; 72 groups carry identical amounts (likely true repeats; needs a source check) |
| `fl_sarasota_tc_certificates` | 46 | 184 | 138 | Different tax years per parcel - legitimate |
| `tx_pbfcm` | 35 | 100 | 65 | 7 groups identical amounts |
| `al_ador_transcripts` | 22 | 47 | 25 | All 22 groups identical amounts - probable duplicates |
| others (CO Arapahoe 18, PA LAMA 8, TX MVBA 3, TX GovEase 4, CO Alamosa 1) | 34 | 76 | 42 | mixed |

Counting "properties" therefore overstates distinct parcels by about 6,200 rows, 86 % of it in Maricopa.

---

## 4. Field completeness (denominator: B, 94,293 active rows)

| Check | SQL predicate (counts the failures) | Rows | % of B |
|---|---|---|---|
| Missing parcel id | `nullif(trim(coalesce(parcel,'')),'') is null` | 177 | 0.2 % |
| Missing address | `nullif(trim(coalesce(address,'')),'') is null` | 24 | 0.0 % |
| Address present but no house number or street word | `not (address ~ '[A-Za-z]{2}' and address ~ '[1-9]')` | 4,646 | 4.9 % |
| No structurally valid https link (any of `url_auction`, `purchase_url`, `list_url`, `document_url`; publisher regex `^https://host.tld(/|?|#|$)`) | | **0** | 0 % |
| No record-level link (`url_auction` or `purchase_url`) | | 2,880 (all TX) | 3.1 % |
| Auction ledger, no sale date | `source='auction' and sale_date is null` (denominator 4,039 auctions) | **960** | **23.8 % of auctions** (SC 890, MN 38, TX 32) |
| No amount | `coalesce(purchase_amount,0)<=0 and coalesce(min_bid,0)<=0 and coalesce(bid,0)<=0` | 69,028 | 73.2 % |
| - of which the source declares none (`purchase_amount_kind in ('NOT_PUBLISHED','QUOTED_ON_APPLICATION')`) | | 66,372 | 70.4 % |
| - of which undeclared (`purchase_amount_kind is null`) | | 2,645 | 2.8 % |
| Amount of unstated kind (`PUBLISHED_AMOUNT_KIND_UNSPECIFIED`) | | 16,468 | 17.5 % |
| Null `inventory_status` | | 43 | 0.0 % |

URLs were checked for structure only; no link was fetched, so dead links are not measured here
(`source_link_checks` holds the project's own link-check history).

---

## 5. Freshness (`last_seen_at` = the row was on its source's list at the last successful read)

| Ledger | ≤1 d | 1-3 d | 3-7 d | 7-30 d | >30 d | never |
|---|---|---|---|---|---|---|
| auction | 3,700 | 322 | 1 | 16 | 0 | 0 |
| certificate | 8,455 | 0 | 0 | 232 | 0 | **1,518** |
| laft | 74,310 | 5,664 | 0 | 71 | 4 | 0 |
| **Total** | 86,465 | 5,986 | 1 | 319 | 4 | 1,518 |

**Active rows not seen in >7 days: 323; >30 days: 4; never seen: 1,518** (total 1,841 = 2.0 % of B).

Every source with a stale active row, against the cadence recorded in `county_source_registry.update_frequency`
(all of these say "read daily" or "read on each run"):

| Source | Active | Never | >7 d | >30 d | Last success | Registry last attempt / max consecutive failures |
|---|---|---|---|---|---|---|
| `fl_lienhub_certificates` | 1,518 | 1,518 | - | - | **never** | FAILED / 56 |
| `fl_sarasota_tc_certificates` | 232 | 0 | 232 | 0 | Dec 9 | FAILED / 31 |
| `mi_tax_sale_info_surplus` | 54 | 0 | 54 | 0 | Dec 16 | COMPLETE/EMPTY / 0 |
| `tx_pbfcm` | 403 | 0 | 22 | 0 | Dec 27 | mixed / 0 |
| `tx_bexar_resale` | 12 | 0 | 11 | 0 | Dec 27 | COMPLETE / 0 |
| `fl_laft_orange` | 3 | 0 | 3 | 3 | Nov 3 | COMPLETE / 0 |
| `fl_laft_html` | 76 | 0 | 1 | 1 | Dec 28 | partly FAILED / 37 |

Gaps in the gate: 16 `tx_pbfcm` **auction** rows with no sale date were last seen Dec 2-8 and are still shown,
because `unconfirmedRecord()` exempts auctions with no sale date. 16 Dane (WI) auctions whose sale date has passed
still carry `status='active'`. `first_seen_at` is null on 2,020 active rows (1,518 LienHub, 496 Available, 6
auctions), so "new this week" counts cannot include them.

---

## 6. Status certainty

- **Ended rows that cannot say why they ended: 21,807** - every `closed` / `dropped` / `notfound` row whose
  `inventory_status` is `closed` (auction 12,048, laft 9,536, certificate 223). By design (`inventory-status.md`)
  absence from a list is `closed`, never "sold" or "redeemed"; the app labels them "Left feed / Left the list".
  None carries `result_amount` or `result_date`.
- Only 149 auction rows carry a source-stated `sold` lifecycle (143 with a result). `auction_events` holds 6,901
  events: 439 sold, 1,036 redeemed, **5,426 unknown (78.6 %)**.
- **Inconsistent:** 426 Florida auction rows have `status='sold'` but `inventory_status='closed'` and no result
  amount - two columns disagree about the same fact.
- **Active rows whose current status is not source-stated:** 1,750 FL certificates `inventory_status='unknown'`
  (withheld by the app), 20 Available + 16 auction rows `unknown`, 43 auctions null; 953 auctions and 15,349
  Available rows have `inventory_status='active'` = "Listed", meaning on the list with no availability wording (see §7).
- **Null `publication_status`: 8,321 rows, all Florida** (3,590 active): `fl_realauction` 6,422, `fl_lienhub_certificates`
  1,667, `fl_sarasota_tc_certificates` 232. Their registry rows are APPROVED_GRANDFATHERED / APPROVED, so this is
  an unstamped column, not a pending review. The app and the publisher both treat null as publishable
  (`isCustomerPublishable`, publisher `publication_status.is.null`), so it changes nothing customers see today;
  it would hide them all the day migration 031 (NULL = not visible) is applied without the writer run.
- **Row stamp contradicts the registry:** 251 active rows are stamped APPROVED* while their (state, source,
  county) registry unit is BLOCKED or RESTRICTED - `tx_pbfcm` 168 (BLOCKED), `tx_hctax` 82 (RESTRICTED),
  `tx_mvba` 1 (BLOCKED). The app reads only the row stamp, so these are shown. A further 3,575 active `tx_lgbs` /
  `tx_pbfcm` rows match no registry unit by county name (naming mismatch), so their unit decision is unchecked.

---

## 7. Classification

Rule (existing columns only, first match wins):

```sql
case
 when source='auction'                                   then 'Auction'
 when source='certificate'                               then 'Lien/certificate'
 when inventory_type='ADJUDICATED_PROPERTY'              then 'Adjudicated'
 when inventory_type in ('STATE_HELD_TAX_LAND','STRUCK_OFF_HELD_IN_TRUST') then 'County/state-held'
 when inventory_status='resale_inventory'                then 'Resale'
 when inventory_status='available_otc'                   then 'Available-OTC'
 when source_id ~ '(forfeit|tfl_|settlement_sale|crowwing_otc)' then 'Tax-forfeited'
 when source_id ~ '(county_owned|repository|trustee|post_third|uncommitted|tax_deeded_land|tax_deed|tax_foreclos|trust_property)'
                                                         then 'County/state-held'
 else 'Unknown'
end
```

| Class | DB-active | App-visible | In the "Available" ledger |
|---|---|---|---|
| Available-OTC (source states "for sale"/"available") | 44,857 | 15,169 | yes |
| County/state-held (AL state land, TX struck-off, PA repository, OK county-owned, ...) | 21,367 | 21,356 | yes |
| Lien/certificate | 10,205 | 8,455 | no |
| **Unknown** | **4,912** | **4,834** | **yes** |
| Adjudicated (LA) | 4,520 | 4,520 | yes |
| Auction | 4,039 | 4,023 | no |
| Resale (TX LGBS) | 3,907 | 3,907 | yes |
| Tax-forfeited (MN, SC) | 486 | 486 | yes |
| **Total** | 94,293 | 62,750 | |

Unknown = land-bank lists with no per-row availability wording (`mo_kc_landbank`, `mi_wayne/saginaw/calhoun/lake/oceana`
land banks), vendor lists with no inventory type (`tx_pbfcm` and `tx_mvba` Available rows), `mi_tax_sale_info_surplus`,
and 4 FL rows of unknown status.

**Are unknowns shown as Available?** Yes at the ledger level, no at the row level. All 4,834 visible Unknown rows
sit in the ledger the navigation calls "Available"; each row's own pill reads "Listed" (app.js
`STATUS_PILL_LABEL`), never "Available over the counter". More broadly, of the 50,272 rows a user sees under
"Available", only **15,169 (30.2 %)** carry a source-stated availability wording; the rest are state-held,
struck-off, repository, adjudicated, resale, forfeited or unknown, each with a different acquisition route.

---

## 8. Enrichment by state (denominator: app-visible rows of the state, definition C before the 64-row Detroit hash)

| State | Rows | Coordinates | Photo | Flood checked | County value | Amount | Address w/ number | MRV extra reference |
|---|---|---|---|---|---|---|---|---|
| AL | 15,918 | 91.8 % | 0.5 % | 91.8 % | 6.1 % | 0.0 % | 100.0 % | 0 % |
| MO | 12,642 | 97.5 % | 5.9 % | 97.6 % | 81.3 % | 22.7 % | 99.5 % | 0 % |
| PA | 8,137 | 54.6 % | 3.2 % | 54.5 % | 5.8 % | 33.9 % | 81.1 % | 0 % |
| AZ | 7,720 | 95.5 % | 0.0 % | 95.5 % | 0.0 % | 100.0 % | 97.9 % | 0 % |
| TX | 5,177 | 92.8 % | 54.0 % | 92.7 % | 96.7 % | 74.2 % | 97.0 % | 0 % |
| LA | 4,790 | 95.3 % | 26.5 % | 94.2 % | 94.4 % | 0.0 % | 99.9 % | 0 % |
| FL | 2,017 | 98.3 % | 8.2 % | 98.3 % | 96.2 % | 99.2 % | 79.4 % | 0 % |
| MI | 1,978 | 93.3 % | 16.7 % | 93.8 % | 8.3 % | 48.2 % | 74.0 % | 0 % |
| TN | 1,759 | 99.9 % | 43.8 % | 99.9 % | 99.8 % | 100.0 % | 62.0 % | 0 % |
| SC | 942 | 97.9 % | 78.9 % | 97.9 % | 93.8 % | 5.5 % | 85.8 % | 0 % |
| CO | 795 | 53.3 % | 10.8 % | 53.3 % | 30.7 % | 90.7 % | 93.6 % | 0 % |
| MN | 513 | 15.0 % | 8.0 % | 15.0 % | 12.3 % | 90.8 % | 98.8 % | 0 % |
| OK | 413 | 40.4 % | 40.4 % | 40.4 % | 0.0 % | 69.7 % | 99.3 % | 0 % |
| WI | 13 | 15.4 % | 0.0 % | 0.0 % | 0.0 % | 92.3 % | 100.0 % | 0 % |
| **All** | 62,814 | **88.1 %** | **11.9 %** | **88.0 %** | **41.9 %** | **37.3 %** | **94.1 %** | **0 %** |

Predicates: coordinates `latitude and longitude not null`; photo `nullif(photo_url,'') is not null`; flood
`flood_checked_at is not null`; value `market > 0 or assessed > 0`; amount as §4; MRV extra reference = a row in
`property_value_estimates` (the table has **0 rows**: RentCast is not running, so the only possible MRV references
are the county value and in-browser comparables, see `docs/mrv.md`). Comparables are computed in the browser and
are not measured here.

---

## 9. Composite completion score

Per row, 12 binary checks, each worth 1/12. No row is excluded: certificates and auctions are scored on the same 12
checks as Available rows.

- Core (8): parcel present; address with a house number and a street word; record-level https link
  (`url_auction` or `purchase_url`); amount > 0; coordinates; `last_seen_at` within 7 days; source-stated status
  (`inventory_status not in (null,'unknown','active')`); acquisition route (auctions: `sale_date` present; others:
  `purchase_path_type` present and not `none_published`).
- Enrichment (4): photo; flood checked; county value; external value estimate.

```sql
avg((f_parcel+f_addr+f_link+f_amt+f_xy+f_fresh+f_status+f_route+e_photo+e_flood+e_value+e_est)/12.0)
```

| Denominator | Core (8 checks) | Composite (12 checks) |
|---|---|---|
| App-visible, 62,814 rows | **83.3 %** | **67.3 %** |
| DB-active, 94,293 rows | - | **67.1 %** |

By state (composite, app-visible): TN 83.8 · FL 80.9 · MO 73.3 · TX 72.2 · LA 67.1 · AL 65.9 · AZ 65.7 · SC 63.8 ·
CO 63.8 · MI 60.3 · PA 57.1 · OK 52.5 · MN 45.7 · WI 44.9.

The freshness check is ~100 % on the visible set by construction (the app hides unconfirmed rows); on the active set
it is 98.0 %. The two checks that cap the score for everyone are photo (11.9 %) and external estimate (0 %).

---

## 10. Limitations

- C is a SQL re-implementation of browser logic; `offCurrentSaleList()`, `goneExpired()` and per-user hidden rows
  are not modelled. The Detroit hash was reproduced in SQL and matched to 56 of 120 rows, but `parcel || case_no`
  edge cases (whitespace-only parcel) could differ by a row or two.
- D excludes the publisher's remnant filter, so the live public counter will be lower than 53,279.
- `current_date` / `now()` are UTC; the app uses the browser's local date, so counts near midnight can shift by the
  rows of one sale day.
- No URL was fetched: link validity is structure only.
- Registry joins use (state, source_id, lower(county)); 3,575 TX rows found no unit because of county naming, so the
  BLOCKED/RESTRICTED finding in §6 is a floor.
- Classification uses columns as stored; a source whose `inventory_type` is wrong is classified wrong.
- Same-parcel groups use a punctuation-stripped parcel string; formats that differ by more than punctuation across
  sources are not caught, so the cross-source duplicate count (0) is a floor.

---

## 11. Prioritized fix list

`[WRITE]` = needs a production write or scheduled job change (owner approval). `[CODE]` = repository/code or doc change only.

1. **Stop quoting 94,300 as customer inventory.** Use definition C (62,750) in-app and D in public copy; state the
   Detroit subset and the certificate/parcel distinction. `[CODE]` (copy, stats builder) - no data change.
2. **Florida liens: 1,750 active rows nobody can see.** LienHub has never been read back (56 consecutive failures);
   Sarasota has failed since Dec 9. Either restore the reads or close/withhold the rows at the source level so the
   DB count stops carrying them. `[WRITE]` (harvester fix + lifecycle run).
3. **Registry/row publication mismatch (251 rows) and 3,575 unmatched TX rows.** Re-run the publication stamp from
   the registry, and normalize TX county names so every row maps to a unit. Decide whether `tx_hctax` (RESTRICTED)
   and the BLOCKED `tx_pbfcm` counties should be visible. `[WRITE]` + owner/legal decision.
4. **Stamp `publication_status` on the 8,321 Florida rows** before migration 031 is ever applied, or they will all
   disappear. `[WRITE]`.
5. **Auctions without a sale date (960, 24 % of auctions).** SC York/Oconee and MN lists publish a sale but the
   rows carry no date; they cannot appear on the sale calendar, and the 7-day unconfirmed gate skips them
   (16 stale TX rows still shown). Fill the date at the county/sale level; make `unconfirmedRecord()` apply to
   dateless auctions. `[WRITE]` (data) + `[CODE]` (gate).
6. **Close passed-sale auctions promptly** (16 WI Dane rows still `active` after their date) and reconcile the 426
   FL rows with `status='sold'` / `inventory_status='closed'`. `[WRITE]`.
7. **Separate "Available" from "Listed/held".** Only 30 % of the Available ledger is source-stated available. Add a
   class chip or sub-filter (Available OTC / state-held / struck-off / repository / adjudicated / resale /
   forfeited / listed-unknown) using the rule in §7. `[CODE]`.
8. **Maricopa certificates: fill `tax_year`, and count parcels as well as certificates** (7,642 rows = 2,319
   parcels). `[WRITE]` (tax year) + `[CODE]` (counts).
9. **Probable duplicates**: 22 AL groups and 72 TX LGBS / 7 PBFCM groups with identical amounts for the same parcel.
   Investigate the source keys; collapse true repeats. `[WRITE]`.
10. **Enrichment gaps with the biggest reach:** county value in AL (6 %), PA (6 %), AZ (0 %), MI (8 %); coordinates and
    flood in PA (55 %), CO (53 %), MN (15 %), OK (40 %); amount fields in AL/LA, where the source publishes none, need
    "quoted on application" copy rather than a blank. Value estimates: `property_value_estimates` is empty (needs the
    RentCast key + migration 045, owner decision). Photos: 11.9 %, storage budget is an owner decision.
    `[WRITE]` (enrichment jobs) / owner decisions.
11. **Outcome capture:** 21,807 ended rows and 78.6 % of auction events have no outcome. Read each county's
    closed/cancelled pages where terms allow. `[WRITE]` (new harvest) - longer term.
12. **`first_seen_at` null on 2,020 active rows** - backfill from `updated_at` or the first observation so "new this
    week" is complete. `[WRITE]`.
