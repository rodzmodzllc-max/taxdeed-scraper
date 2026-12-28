# Production data-change proposals (2026-12-28)

Prepared read-only against production Supabase project `cqnnnvpbocafuvpzfbzu` (SELECT statements only) and the
repository at this commit. **Nothing in this document has been run. Every UPDATE below is marked NOT RUN and needs
the owner's explicit approval.** No source permission was changed and none is proposed.

This repository is public: this file carries counts, source ids, county names and SQL only. Row ids and
before/after examples are in the private working file (`taxacq-private/audits-2026-12-28/DATA_CHANGE_PACKAGES_PRIVATE.md`,
not in this repository).

Snapshot: `properties` 116,695 rows, 94,293 `status='active'` (identical to
`docs/audits/PROPERTY_DATA_QUALITY_REPORT.md`, so the database had not changed between the two reads).

| Package | Audit said | Verified count | Recommendation | Data write needed? |
|---|---|---|---|---|
| A. WI past-sale "active" auctions | 16 (Dane) | **16** (all `wi_dane_tax_deed_auction`) | **Do not close.** The county still lists all 16 as available and accepts written offers after the sealed-bid date. Fix the app so they are shown correctly. | **No** (code only) |
| B1. TX rows APPROVED* vs registry BLOCKED/RESTRICTED | 251 | **251** (`tx_pbfcm` 168, `tx_hctax` 82, `tx_mvba` 1) | The rows match the repository's current decision; the **production registry table is stale** on 15 units. Align the table (owner approval), fix the sync gap in code. Suppression SQL supplied only as an alternative. | Owner decision |
| B2. TX rows with no registry unit | 3,575 | **3,575** (`tx_lgbs` 3,564, `tx_pbfcm` 11) | Not a name-normalization problem: the registry has no unit for those counties. Generate the units from the existing roster. **0 rows change visibility.** | Registry inserts via the existing sync job |
| C. Auctions with no sale date | SC ~890, MN ~38 | **SC 890** (York 853, Oconee 37), **MN 38** (Wright 31, Hennepin 7); TX 32 | No date is present in anything harvested for SC/MN. Code paths proposed; no hand backfill. | Only through future harvests |
| D. Public counts | - | see §D | Use **eligible for public display (53,279; live `stats-v1.json` after the remnant filter)** in marketing | No |

---

## A. Wisconsin - Dane County auction rows past their bid-due date

### Exact scope

- Table/fields: `public.properties` - `status`, `inventory_status`, `delisted_at`, `otc_provenance`.
- Rows: **16**, all `state='WI'`, `source='auction'`, `source_id='wi_dane_tax_deed_auction'`, `county='Dane'`,
  `status='active'`, `sale_date < current_date`. Bid-due dates: 2022-10-25 (1), 2024-10-22 (1), 2026-10-06 (14).
- All 16: `publication_status='APPROVED'`, `inventory_status='active'`, `last_seen_at = 2026-12-28 09:34 UTC`
  (read by today's harvest), no `result_amount`.

### Evidence (county's own page, read 2026-12-28, low volume)

- `https://treasurer.danecounty.gov/taxdeedauction` "Available Parcels" table: **17 rows = 16 distinct parcels**
  (one parcel is listed twice, with bid-due dates 2026-06-02 and 2026-10-06). Every one of the 16 DB rows is on that
  table; none is on the "Sold Parcels" table (135 rows).
- The county's Tax Deed Details page
  (`https://treasurer.danecounty.gov/Property-Owner-Info/foreclosure/Tax-Deed-Details`) says offers can still be made
  after the sealed-bid date: "the treasurer may sell the parcel at anytime thereafter to any person making an offer
  at or exceeding the appraised value."

### Why the harvester did not close them - not a bug

`scripts/sync_state_inventory.py past_sale_date()` closes a listed auction row more than one day past its sale date
(`closed`, never `sold`; `tests/python/test_expansion_past_sale_close.py`). It deliberately skips
`LISTED_AFTER_DUE_SOURCE_IDS = {"wi_dane_tax_deed_auction"}` (`harvesters/governance/inventory_status.py`, audit F38,
2026-10-29), because Dane's stored `sale_date` is a bid deadline on a standing available-parcels table and the
county moves sold parcels to its own sold table. The county's page confirms that design today. Close-out of Dane
rows happens correctly by absence: 4 rows of the 2026-10-06 bid date are already `closed` after leaving the table.

Closing these 16 rows would contradict the source. Marking them `sold` would be false.

### The actual defect (code, not data)

The app hides them anyway: `app.js isPastDue()` hides every auction whose `sale_date` is past, with no exception for
`LISTED_AFTER_DUE_SOURCE_IDS`; the public publisher (`publish_public_listings.py`) also requires
`sale_date >= current_date`. So the source says "still for sale", the database says `active`, and the customer sees
nothing. They inflate DB-active (B) by 16 while visible is 13 for the whole state.

Proposed code fix (no data change):

1. `app.js` / `public/app.js`: `isPastDue(p)` returns false when `p.source_id` is in a new `LISTED_AFTER_DUE`
   set mirroring the Python constant, and the card/kicker reads "Bid date passed - county still lists this parcel;
   written offers at or above the appraised value (Dane County Treasurer)". Calendar views keep excluding them (no
   upcoming date).
2. `scripts/publish_public_listings.py query()`: include `source_id in LISTED_AFTER_DUE` auction rows with
   `last_seen_at >= current_date - 7` instead of the `sale_date >= current_date` test.
3. Tests: one Playwright stub row and one publisher unit test.

User-facing effect of the fix: WI visible rows 13 -> 29; Dane parcels appear as post-sale offers with the county's
own wording, never as an upcoming auction.

### SQL (NOT RUN, NOT RECOMMENDED) - only if the owner overrules the county evidence

```sql
-- NOT RUN. NOT RECOMMENDED: the county still lists these parcels as available.
begin;
create table if not exists audit_backup_wi_dane_20261228 as
  select id, status, inventory_status, delisted_at, otc_provenance from properties
  where state='WI' and source='auction' and source_id='wi_dane_tax_deed_auction'
    and status='active' and sale_date < current_date;          -- expect 16
update properties p
   set status='closed', delisted_at=now(),
       otc_provenance = coalesce(p.otc_provenance,'{}'::jsonb) || jsonb_build_object('closed_past_sale', p.sale_date::text, 'closed_by', 'owner-approved manual close 2026-12-28')
 where p.id in (select id from audit_backup_wi_dane_20261228);  -- expect 16
commit;
```

Note: the next daily harvest would re-read the parcels as listed and set them back to `active` (the sync writes
presence), so this change would not even persist.

Rollback:

```sql
update properties p set status=b.status, inventory_status=b.inventory_status, delisted_at=b.delisted_at, otc_provenance=b.otc_provenance
from audit_backup_wi_dane_20261228 b where p.id=b.id;
```

Verification:

```sql
select status, count(*) from properties
where state='WI' and source='auction' and source_id='wi_dane_tax_deed_auction' and sale_date < current_date
group by 1;   -- today: active 16, closed 108
```

---

## B. Texas publication and registry

### B1. 251 rows stamped APPROVED* whose production registry unit says BLOCKED / RESTRICTED

Exact scope (`public.properties`, `state='TX'`, `status='active'`, joined to `public.county_source_registry` on
state, source_id, lower(county)):

| source_id | ledger | Row stamp | Prod registry unit | Rows | Counties |
|---|---|---|---|---|---|
| `tx_pbfcm` | Available | APPROVED_GRANDFATHERED | BLOCKED | 168 | 11 |
| `tx_hctax` | Auctions | APPROVED | RESTRICTED | 82 | 1 (Harris) |
| `tx_mvba` | Available | APPROVED_GRANDFATHERED | BLOCKED | 1 | 1 |
| **Total** | | | | **251** | |

Production registry units involved: 15 - `tx_pbfcm` Austin, Chambers, Fort Bend, Hidalgo, Matagorda, Maverick, Milam,
Nacogdoches, San Jacinto, Uvalde, Walker, Zavala (BLOCKED); `tx_mvba` Calhoun, Runnels (BLOCKED); `tx_hctax` Harris
(RESTRICTED).

**Finding: the row stamps are right and the production table is stale.**

- `data/county_source_registry.csv` (the source of truth the publication gate reads) has every one of these 15 units
  as `APPROVED_GRANDFATHERED` (`tx_pbfcm`, `tx_mvba`; restriction text "Owner decision 2026-10-26: vendor unblocked
  ... legal review pending") or `APPROVED` (`tx_hctax`, "Owner approved customer publication 2026-10-26; legal review
  pending"). Before 2026-10-26 the 12 PBFCM counties were the vendor's BLOCKED_VENDOR_ONLY units
  (`data/audit/source_register_2026-10-12.csv`), which is what the production table still shows.
- `scripts/publication_gate.py` stamps rows from **one decision per source_id** (`publication.decisions_by_source`,
  from the CSV), never per county; it writes back to the table only for an applied admin review.
- `scripts/sync_registry_to_supabase.py` treats `publication_status` / `restrictions` as **insert-only** ("never
  changes an existing row's publication_status / restrictions"). So the 2026-10-26 unblocking reached the CSV and the
  rows but never the 15 existing table rows. **This is a code gap, not a data error.**
- Separately, `data/source_permissions.csv` still records `tx_pbfcm` / `tx_mvba` `redistribute` and `enrich` as
  BLOCKED / PROHIBITION_FOUND, and `display`/`fetch` as LEGAL_REVIEW_REQUIRED under an interim internal risk acceptance
  that expires 2027-04-12; `tx_hctax` is OWNER_PERMISSION_REQUIRED. That is the legal question; it is the owner's, and
  this document does not change it.

Option 1 - **recommended** - align the production registry table with the CSV (no row visibility changes):

```sql
-- NOT RUN. Needs owner approval (it writes the registry table's publication columns).
begin;
create table if not exists audit_backup_registry_tx_20261228 as
  select id, state, county, source_id, publication_status, restrictions from county_source_registry
  where state='TX' and source_id in ('tx_pbfcm','tx_mvba','tx_hctax') and publication_status in ('BLOCKED','RESTRICTED');  -- expect 15
update county_source_registry set publication_status='APPROVED_GRANDFATHERED',
  restrictions='Owner decision 2026-10-26: vendor unblocked, terms-of-service / robots.txt risk accepted by the owner, legal review pending (interim internal risk acceptance in data/source_permissions.csv, expires 2027-04-12)'
 where id in (select id from audit_backup_registry_tx_20261228 where source_id in ('tx_pbfcm','tx_mvba'));  -- expect 14
update county_source_registry set publication_status='APPROVED',
  restrictions='Owner approved customer publication 2026-10-26; legal review pending. The source publishes no explicit reuse licence; this is the owner''s internal risk acceptance, not the source''s permission. Show only what the source publishes; no inferred results.'
 where id in (select id from audit_backup_registry_tx_20261228 where source_id='tx_hctax');  -- expect 1
commit;
```

(Preferred execution path instead of hand SQL: the code fix below, then `job=registry` with `--apply`.)

Code fix: in `scripts/sync_registry_to_supabase.py`, reconcile `publication_status` / `restrictions` from the CSV for
an existing row **unless** a later `source_publication_reviews` row exists for that (state, source_id) - the admin
review stays authoritative, the committed decision stops being silently dropped. Test: a stale BLOCKED table row with
an APPROVED_GRANDFATHERED CSV row and no review is patched; the same row with a later RESTRICTED review is left alone.

User-facing effect: none (the app and publisher read the row stamp, which already says APPROVED*). Admin Publication
panel stops showing BLOCKED for sources the owner unblocked.

Option 2 - only if the owner decides these sources must **not** be shown (owner/legal decision; it reverses the
2026-10-26 decision for these counties):

```sql
-- NOT RUN. Owner/legal decision required. Not durable on its own: the next publication_gate.py run re-stamps
-- the rows from the CSV source decision. To make it durable, record a RESTRICTED source_publication_reviews row
-- (admin panel) for tx_pbfcm / tx_mvba / tx_hctax - which hides EVERY county of those sources, not only these.
begin;
create table if not exists audit_backup_tx_pub_20261228 as
  select p.id, p.publication_status from properties p
  join county_source_registry r on r.state=p.state and r.source_id=p.source_id and lower(r.county)=lower(p.county)
  where p.state='TX' and p.status='active' and r.publication_status in ('BLOCKED','RESTRICTED')
    and p.publication_status in ('APPROVED','APPROVED_GRANDFATHERED');   -- expect 251
update properties set publication_status='BLOCKED'
 where id in (select id from audit_backup_tx_pub_20261228);              -- expect 251
commit;
```

Rollback (first line for option 2, second line for option 1):

```sql
update properties p set publication_status=b.publication_status from audit_backup_tx_pub_20261228 b where p.id=b.id;
update county_source_registry r set publication_status=b.publication_status, restrictions=b.restrictions
  from audit_backup_registry_tx_20261228 b where r.id=b.id;
```

Verification:

```sql
select p.source_id, p.publication_status, r.publication_status reg, count(*)
from properties p join county_source_registry r on r.state=p.state and r.source_id=p.source_id and lower(r.county)=lower(p.county)
where p.state='TX' and p.status='active' and (r.publication_status in ('BLOCKED','RESTRICTED') or p.publication_status='BLOCKED')
group by 1,2,3;   -- today: 3 groups totalling 251; after option 1: 0 rows
```

User-facing effect of option 2: TX visible rows 5,177 -> 4,926 (Harris loses its 82 county-published auction rows,
11 PBFCM counties lose 168 Available rows, 1 MVBA row).

### B2. 3,575 active rows with no matching registry unit

| source_id | ledger | Rows | Counties | Registry units for this source in production |
|---|---|---|---|---|
| `tx_lgbs` | Available | 3,495 | 86 | 8 (Galveston, Goliad, Hardin, Jim Wells, Leon, Liberty, Maverick, Van Zandt) |
| `tx_lgbs` | Auctions | 69 | 4 (Harris 31, Tarrant 17, Bexar 16, Hamilton 5) | same 8 |
| `tx_pbfcm` | Auctions | 11 | 3 (Sutton 5, Crockett 4, Upton 2) | 65 (none of these 3) |
| **Total** | | **3,575** | | |

**Finding: not a name mismatch.** Every county name on these rows is a clean Texas county name ("Dallas",
"Harris", "El Paso", ...); there is simply no registry unit for (tx_lgbs, county). Cause:
`scripts/build_county_source_registry.py` builds `tx_lgbs` units from `TX_LGBS_PRODUCTION` (8 counties, Sept 2026),
while LGBS rows now come from 94 counties via `lgbs_available_refresh.py`. The repository already holds the measured
roster `data/tx_lgbs_observed_county_roster.csv` (95 counties; 93 of the 94 production counties are on it - Grayson
is the exception; DeWitt, Philadelphia and San Augustine are on the roster with no rows today). PBFCM's three auction
counties are missing from `data/tx_vendor_counties.csv` because they were first read after 2026-10-26.

Proposed code fix (no hand SQL):

1. `build_county_source_registry.py tx_rows()`: build `tx_lgbs` units from the roster CSV (plus any county with
   production rows), same fields as today (`APPROVED_GRANDFATHERED`, the existing tx_lgbs restriction/notes).
2. `data/tx_vendor_counties.csv`: add `tx_pbfcm` Sutton, Crockett, Upton (AUCTIONS) from the harvest's own read.
3. Regenerate the CSV; run `job=registry` (`sync_registry_to_supabase.py --apply`), which INSERTs missing units.
4. Test: every (state, source_id, county) with an active row has a registry unit (`test_registry_covers_rows`).

Expected inserts: ~87 `tx_lgbs` units + 3 `tx_pbfcm` units (exact count printed by the sync's plan step).

**Visibility after the fix: 0 rows become visible, 0 become hidden.** The row stamp is per source (tx_lgbs and
tx_pbfcm are APPROVED_GRANDFATHERED source-wide) and the new units carry the same value. What changes: coverage and
freshness pages gain a unit for 90 counties (customers stop reading "No read of this source has been recorded yet"),
and the §6 registry-join audit no longer has an unchecked remainder.

Verification:

```sql
select p.source_id, count(*) from properties p
left join county_source_registry r on r.state=p.state and r.source_id=p.source_id and lower(r.county)=lower(p.county)
where p.state='TX' and p.status='active' and r.id is null group by 1;   -- today: tx_lgbs 3,564; tx_pbfcm 11; after: 0
```

Rollback: delete the inserted units by their `evidence_ref` / `updated_at` of the sync run (the sync never deletes;
the rollback is `delete from county_source_registry where state='TX' and source_id in ('tx_lgbs','tx_pbfcm') and
updated_at >= '<run start>' and last_success_at is null;`).

---

## C. Auctions with no sale date

| State | source_id | County | Active rows | What the harvested source holds | Can the date be read from what we already harvest? |
|---|---|---|---|---|---|
| SC | `sc_york_tax_sale` | York | 853 | ArcGIS layer `Tax_Sale_Properties_2025_View` (last edited 2026-09-29), `TAX_YEAR` 2026. Its `SaleDate` / `DateSold` / `SALEDATE*` fields are the parcel's last **deed transfer** (CAMA), not the tax sale - must never be used. | **No.** The county's sale-information document returned 404 (Oct) and the county site answers 403 to automated reads (today). |
| SC | `sc_oconee_tax_sale_list` | Oconee | 37 | HTML table; config `published_sale_date=2026-11-09` with a 30-day grace (`tabular.PUBLISHED_SALE_DATE_GRACE`), so rows read after 2026-12-09 correctly get no date. The page today shows a ~40-row list with **no date and no year**. Rows first seen 2026-12-11. | **No.** The page no longer prints a date. |
| MN | `mn_wright_tax_forfeit` | Wright | 31 | ArcGIS "Tax Forfeited Parcels", Status 'Open'; auctions run on the county's PublicSurplus page, each with its own close date. | **No** - the close dates are on PublicSurplus, which is not read. |
| MN | `mn_hennepin_tax_forfeit` | Hennepin | 7 | ePropertyPlus portal, `currentStatus='For Sale-Auction'`; the portal has no date field. | **No** - the schedule is on the county's TFL page, which is not read. |
| TX | `tx_govease` 16, `tx_pbfcm` 16 | Wichita, Jack, Brazoria | 32 | PBFCM rows carry a sale PDF whose name holds the month (01-2027 Jack, 12-2026 Brazoria). | PBFCM: probably yes (PDF text). GovEase: not checked. |

Proposed code paths (no hand backfill; each writes `sale_date` only from a date the county prints, with
`otc_provenance.sale_date` quoting it, as every dated adapter already does):

1. **York SC** - `ArcGisLayerConfig.published_sale_date` already exists. Add it to `SC_YORK` from a capture of the
   county's own "Tax Sale Information" document (evidence job, quoted wording). **Priority: the 2026 sale date is
   unverified (South Carolina county sales are commonly held in the autumn or early December); if it has already happened, these 853 rows (91 % of SC's visible
   rows) are post-sale and should then close via the existing `past_sale_date()` path once dated.** Needs a manual
   read of the county page by the owner (automated reads refused).
2. **Oconee SC** - add `text_sale_date_pattern` (the 2026-12-28 mechanism in `tabular.py`) for the county's
   "scheduled for <date>" sentence, and an admin look at what the post-sale December list is (the November sale
   concluded; a re-listing, a second sale, or the Forfeited Land Commission's offer each need a different ledger).
3. **Hennepin MN** - give `EppConfig` an optional page-text date read (reuse `tabular.text_sale_date`) on
   `MN_HENNEPIN_TFL_PAGE`.
4. **Wright MN** - read each PublicSurplus auction's close date; new host, so a terms check first
   (`docs/source-permissions.md` process) - owner item.
5. **PBFCM TX** - add a `text_sale_date_pattern` for the sale PDFs' printed sale date.
6. Gate fix (`app.js unconfirmedRecord()`): stop exempting dateless auctions from the 7-day freshness test (16 TX rows
   last seen Dec 2-8 are still shown).

Verification after a harvest:

```sql
select state, source_id, count(*) filter (where sale_date is null) no_date, count(*) total
from properties where source='auction' and status='active' group by 1,2 having count(*) filter (where sale_date is null) > 0;
-- today: SC York 853, SC Oconee 37, MN Wright 31, MN Hennepin 7, TX GovEase 16, TX PBFCM 16 (= 960)
```

User-facing effect: dated rows appear on the sale calendar and in the public listing files (which require a future
date); past-dated rows close instead of lingering as "Sale not scheduled".

---

## D. Public counts

Definitions (all SQL below runs as-is; `current_date` is UTC):

| Measure | Definition |
|---|---|
| Total stored | every row of `properties` |
| DB-active | `status='active'` |
| Eligible for public display | the public listing publisher's query (`scripts/publish_public_listings.py`), before the remnant filter |
| Currently visible (signed-in app) | `app.js isPublishable()` re-implemented (audit definition C), before the Detroit 50 % hash (which removes 64 MI rows: 62,814 -> 62,750) |
| Active auctions (scheduled) | visible, `source='auction'`, `sale_date >= current_date` |
| Auctions without a date | visible, `source='auction'`, `sale_date is null` |
| Available ledger | visible, `source='laft'` (of which OTC = `inventory_status='available_otc'`, resale = `resale_inventory`) |
| Liens / certificates | visible, `source='certificate'` |
| Unknown status | active, `inventory_status is null or 'unknown'` |

| State | Stored | DB-active | Eligible public | Visible (app) | Auctions scheduled | Auctions no date | Available ledger | of which OTC | of which resale | Liens/certs | Active, unknown status |
|---|---|---|---|---|---|---|---|---|---|---|---|
| AL | 15,939 | 15,918 | 15,918 | 15,918 | 0 | 0 | 15,918 | 0 | 0 | 0 | 0 |
| AZ | 7,785 | 7,720 | 59 | 7,720 | 0 | 0 | 59 | 0 | 0 | 7,661 | 0 |
| CO | 1,717 | 795 | 1 | 795 | 1 | 0 | 0 | 0 | 0 | 794 | 0 |
| FL | 8,557 | 3,771 | 2,017 | 2,017 | 1,840 | 0 | 177 | 177 | 0 | 0 | 1,754 |
| LA | 11,437 | 4,790 | 4,790 | 4,790 | 36 | 0 | 4,754 | 0 | 0 | 0 | 36 |
| MI | 34,137 | 31,670 | 1,858 | 1,978 (1,914 after hash) | 0 | 0 | 1,978 | 120 | 0 | 0 | 0 |
| MN | 567 | 513 | 475 | 513 | 0 | 38 | 475 | 41 | 0 | 0 | 7 |
| MO | 12,651 | 12,642 | 12,642 | 12,642 | 0 | 0 | 12,642 | 9,778 | 0 | 0 | 0 |
| OK | 415 | 413 | 413 | 413 | 0 | 0 | 413 | 0 | 0 | 0 | 0 |
| PA | 8,278 | 8,137 | 8,137 | 8,137 | 879 | 0 | 7,258 | 3,357 | 0 | 0 | 0 |
| SC | 3,846 | 942 | 52 | 942 | 0 | 890 | 52 | 0 | 0 | 0 | 0 |
| TN | 2,164 | 1,759 | 1,759 | 1,759 | 0 | 0 | 1,759 | 1,759 | 0 | 0 | 0 |
| TX | 8,775 | 5,194 | 5,145 | 5,177 | 306 | 32 | 4,839 | 0 | 3,907 | 0 | 27 |
| WI | 174 | 29 | 13 | 13 | 1 | 0 | 12 | 1 | 0 | 0 | 0 |
| WY | 253 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 |
| **All** | **116,695** | **94,293** | **53,279** | **62,814 (62,750)** | **3,063** | **960** | **50,336** | **15,233** | **3,907** | **8,455** | **1,824** |

Notes: AZ liens are 7,661 certificates on about 2,319 distinct parcels (audit §3). The "Available ledger" includes
state-held, struck-off, repository, adjudicated, resale, forfeited and land-bank rows; only the OTC column carries a
source-stated "available" wording. AZ/CO eligible-public figures are small because liens are excluded from the public
files by design.

SQL (one statement, per state with a total row):

```sql
with b as (
select state, source, status, sale_date, inventory_status,
 (coalesce(status,'active') not in ('dropped','sold','notfound','closed')
  and coalesce(publication_status,'') <> 'BLOCKED'
  and not coalesce(source='auction' and sale_date < current_date, false)
  and not (coalesce(status,'active') in ('active','available') and not (source='auction' and sale_date is null)
           and (last_seen_at is null or last_seen_at < now() - interval '7 days'))
  and coalesce(source_id,'') <> 'mi_detroit_landbank_programs'
  and not (coalesce(source_id,'')='mi_detroit_landbank_lots' and trim(coalesce(inventory_status_raw,'')) <> 'Marketed Structure For Sale')) as vis,
 (status in ('active','available') and delisted_at is null
  and (publication_status is null or publication_status in ('APPROVED','APPROVED_GRANDFATHERED'))
  and coalesce(source_id,'') not in ('mi_detroit_landbank_lots','mi_detroit_landbank_programs')
  and ((source='laft' and last_seen_at >= current_date - 7) or (source='auction' and sale_date >= current_date))) as pub
from properties)
select coalesce(state,'ALL') state, count(*) stored,
 count(*) filter (where status='active') db_active,
 count(*) filter (where pub) eligible_public,
 count(*) filter (where vis) visible_app,
 count(*) filter (where vis and source='auction' and sale_date >= current_date) auctions_scheduled,
 count(*) filter (where vis and source='auction' and sale_date is null) auctions_nodate,
 count(*) filter (where vis and source='laft') available,
 count(*) filter (where vis and source='certificate') liens,
 count(*) filter (where status='active' and (inventory_status is null or inventory_status='unknown')) active_unknown_status
from b group by rollup(state) order by state nulls last;
```

### Which number to use in marketing

**Use "eligible for public display": 53,279 today, and in practice the live `stats-v1.json` counter the publisher
writes after the remnant filter (somewhat lower).** It is the only number that (a) a visitor can see on the public
pages, (b) excludes stale, blocked, past-sale and undated rows, and (c) is recomputed on every publish. Phrase it as
"over 50,000 properties currently listed by official sources across 14 states", rounded down, with the as-of date.

Do not quote 116,695 (includes closed history), 94,293 (one Detroit source is a third of it and mostly never shown),
or lien certificates as "properties" (AZ certificates outnumber their parcels about 3 to 1). In-app copy for signed-in
users may use the visible figure (62,750), stated as "records", with liens shown separately.
