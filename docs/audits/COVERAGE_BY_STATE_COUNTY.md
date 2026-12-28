# Coverage by state and county (2026-12-28)

Read-only snapshot of production (`properties`, `county_source_registry`), 2026-12-28. Counts and county names only.
Regenerate with the SQL at the end. Companion to `docs/audits/DATA_CHANGE_PROPOSALS.md`.

## Definitions

| Column | Meaning |
|---|---|
| Counties listed | every (state, county) that has a registry row (including candidate rows with no source) or a property row |
| Monitored | the county has at least one registry unit naming a `source_id`, or active rows from a source |
| With visible inventory | at least one row a signed-in, approved non-admin user can see (audit definition C, before the Detroit hash) |
| With a scheduled sale | at least one active auction row with `sale_date >= today` |
| Monitored, no current listings | monitored, zero visible rows (the source read fine and listed nothing, or every row is hidden) |
| Without an approved source | the county has rows or units, but no registry unit with `publication_status` APPROVED / APPROVED_GRANDFATHERED. **In Texas, 42 of these 53 counties have rows (almost all `tx_lgbs`) but no registry unit at all** (registry gap, see DATA_CHANGE_PROPOSALS §B2), not a permission problem; the rest hold only stale BLOCKED units (§B1) or unreviewed candidates |
| Approved source not reading cleanly | approved unit(s), none whose last attempt was COMPLETE/EMPTY with zero consecutive failures |
| Last registry success | `max(county_source_registry.last_success_at)` |
| Last row seen | `max(properties.last_seen_at)` |

Caveats: the production registry table is stale for 15 Texas units (shown BLOCKED/RESTRICTED there, approved in the
repository - §B1), so those counties appear here as "approved source not reading cleanly" or "without an approved
source" only if no other unit covers them. "Monitored" counts a registry unit even when the source is not harvested
on a schedule (e.g. Texas LGBS is read only by hand).

## Summary by state

| State | Counties listed | Monitored | With visible inventory | With a scheduled (future-dated) sale | Monitored, no current listings | Without an approved source | Approved source not reading cleanly | Visible rows | Last registry success | Last row seen |
|---|---|---|---|---|---|---|---|---|---|---|
| AL | 68 | 68 | 39 | 0 | 29 | 1 | 0 | 15,918 | 2026-12-28 | 2026-12-28 |
| AR | 1 | 1 | 0 | 0 | 1 | 1 | 0 | 0 | - | - |
| AZ | 4 | 4 | 3 | 0 | 1 | 0 | 1 | 7,720 | 2026-12-28 | 2026-12-28 |
| CO | 9 | 9 | 8 | 1 | 1 | 0 | 0 | 795 | 2026-12-28 | 2026-12-28 |
| FL | 67 | 65 | 42 | 33 | 23 | 0 | 2 | 2,017 | 2026-12-28 | 2026-12-28 |
| LA | 3 | 3 | 3 | 1 | 0 | 0 | 0 | 4,790 | 2026-12-28 | 2026-12-28 |
| MI | 78 | 78 | 5 | 0 | 73 | 0 | 0 | 1,978 | 2026-12-28 | 2026-12-28 |
| MN | 8 | 8 | 7 | 0 | 1 | 0 | 0 | 513 | 2026-12-28 | 2026-12-28 |
| MO | 4 | 4 | 4 | 0 | 0 | 0 | 0 | 12,642 | 2026-12-28 | 2026-12-28 |
| OK | 8 | 8 | 7 | 0 | 1 | 0 | 1 | 413 | 2026-12-28 | 2026-12-28 |
| PA | 13 | 13 | 13 | 1 | 0 | 0 | 2 | 8,137 | 2026-12-28 | 2026-12-28 |
| SC | 5 | 5 | 4 | 0 | 1 | 0 | 0 | 942 | 2026-12-28 | 2026-12-28 |
| TN | 1 | 1 | 1 | 0 | 0 | 0 | 0 | 1,759 | 2026-12-28 | 2026-12-28 |
| TX | 162 | 159 | 122 | 17 | 37 | 53 | 25 | 5,177 | 2026-12-27 | 2026-12-27 |
| WI | 7 | 7 | 5 | 1 | 2 | 0 | 0 | 13 | 2026-12-28 | 2026-12-28 |
| WY | 1 | 1 | 0 | 0 | 1 | 0 | 0 | 0 | 2026-11-08 | 2026-10-25 |
| **All** | **439** | **434** | **263** | **54** | **171** | **55** | **31** | **62,814** | | |

Reading the summary:

- **434 counties are monitored; 263 have something a user can see today; 54 have a dated upcoming sale.**
- Michigan: 78 monitored, 5 with visible inventory - the Tax-Sale.info auction catalogs are empty between seasons
  and Detroit is filtered to a subset.
- Alabama: 29 of 68 counties have no current state-held listings.
- Texas: of 53 counties without an approved unit, 42 are the LGBS / PBFCM registry gap (rows, no unit); 25 counties have an approved
  unit whose last read was not clean (vendor PDFs read INCOMPLETE, or the stale BLOCKED units).
- Wyoming: one county, all rows closed, last row seen 2026-10-25.
- The dated-sale column undercounts SC and MN: 890 SC and 38 MN auction rows have no sale date (§C).

## Detail by county

### AL

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Autauga | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Baldwin | 1 | 1 | 1 | 26 | 26 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Barbour | 1 | 1 | 1 | 3 | 3 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Bibb | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Blount | 1 | 1 | 1 | 3 | 3 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Bullock | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Butler | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Calhoun | 1 | 1 | 1 | 635 | 635 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Chambers | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Cherokee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Chilton | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Choctaw | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Clarke | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Clay | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Cleburne | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Coffee | 1 | 1 | 1 | 6 | 6 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Colbert | 1 | 1 | 1 | 12 | 12 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Conecuh | 1 | 1 | 1 | 5 | 5 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Coosa | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Covington | 1 | 1 | 1 | 7 | 7 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Crenshaw | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Cullman | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Dale | 1 | 1 | 1 | 9 | 9 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Dallas | 1 | 1 | 1 | 57 | 57 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| DeKalb | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Elmore | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Escambia | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Etowah | 1 | 1 | 1 | 586 | 586 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Fayette | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Franklin | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Geneva | 1 | 1 | 1 | 243 | 243 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Greene | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Hale | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Henry | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Houston | 1 | 1 | 1 | 52 | 52 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Jackson | 1 | 1 | 1 | 3 | 3 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Jefferson | 1 | 1 | 1 | 11,456 | 11,456 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Lamar | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Lauderdale | 1 | 1 | 1 | 3 | 3 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Lawrence | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Lee | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Limestone | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Lowndes | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Macon | 1 | 1 | 1 | 15 | 15 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Madison | 1 | 1 | 1 | 5 | 5 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Marengo | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Marion | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Marshall | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Mobile | 1 | 1 | 1 | 821 | 821 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Monroe | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Montgomery | 1 | 1 | 1 | 1,144 | 1,144 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Morgan | 1 | 1 | 1 | 47 | 47 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Perry | 1 | 1 | 1 | 14 | 14 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Pickens | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Pike | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Randolph | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Russell | 1 | 1 | 1 | 181 | 181 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Shelby | 1 | 1 | 1 | 167 | 167 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| St. Clair | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| STATEWIDE | 1 | 0 | 0 | 0 | 0 | 0 | - | - | - | no current listings; no approved source |
| Sumter | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Talladega | 1 | 1 | 1 | 373 | 373 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Tallapoosa | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Tuscaloosa | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Walker | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Washington | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Wilcox | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Winston | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |

### AR

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| STATEWIDE | 1 | 0 | 0 | 0 | 0 | 0 | - | - | - | no current listings; no approved source |

### AZ

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Greenlee | 1 | 1 | 1 | 19 | 19 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| La Paz | 1 | 1 | 1 | 22 | 22 | 0 | - | 2026-12-28 | 2026-12-27 |  |
| Maricopa | 3 | 2 | 2 | 7,679 | 7,679 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Navajo | 1 | 1 | 0 | 0 | 0 | 0 | - | - | - | no current listings; approved source not reading cleanly |

### CO

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Alamosa | 1 | 1 | 1 | 73 | 73 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Arapahoe | 1 | 1 | 1 | 235 | 235 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Clear Creek | 1 | 1 | 1 | 12 | 12 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Douglas | 2 | 2 | 2 | 155 | 155 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| El Paso | 1 | 1 | 1 | 171 | 171 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Lake | 1 | 1 | 1 | 49 | 49 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Morgan | 2 | 2 | 2 | 11 | 11 | 1 | 2027-02-03 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Saguache | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-11-30 | 2026-11-30 | no current listings |
| Weld | 1 | 1 | 1 | 89 | 89 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### FL

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Alachua | 3 | 3 | 2 | 128 | 28 | 24 | 2027-01-05 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Baker | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Bay | 3 | 3 | 2 | 3 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Bradford | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Brevard | 3 | 3 | 1 | 65 | 65 | 65 | 2027-01-14 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Broward | 2 | 2 | 1 | 59 | 55 | 55 | 2026-12-28 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Calhoun | 2 | 2 | 2 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Charlotte | 3 | 3 | 2 | 94 | 94 | 90 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Citrus | 3 | 3 | 2 | 76 | 74 | 68 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Clay | 3 | 3 | 2 | 7 | 7 | 7 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Collier | 1 | 1 | 0 | 0 | 0 | 0 | - | - | - | no current listings; approved source not reading cleanly |
| Columbia | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| DeSoto | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Dixie | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Duval | 3 | 3 | 2 | 349 | 227 | 226 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Escambia | 3 | 3 | 1 | 90 | 57 | 57 | 2027-01-06 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Flagler | 3 | 3 | 2 | 10 | 1 | 1 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Franklin | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Gadsden | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Gilchrist | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | 2026-12-15 | no current listings |
| Glades | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Gulf | 2 | 2 | 2 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Hamilton | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Hardee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Hendry | 2 | 2 | 2 | 11 | 11 | 11 | 2027-01-21 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Hernando | 3 | 3 | 2 | 31 | 6 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Highlands | 2 | 2 | 2 | 184 | 184 | 178 | 2026-12-30 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Hillsborough | 3 | 3 | 2 | 115 | 33 | 29 | 2027-01-07 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Holmes | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Indian River | 3 | 3 | 2 | 2 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Jackson | 1 | 1 | 1 | 30 | 30 | 30 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Jefferson | 0 | 0 | 0 | 0 | 0 | 0 | - | - | - | not monitored (candidate only) |
| Lafayette | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Lake | 3 | 3 | 2 | 74 | 61 | 57 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Lee | 3 | 3 | 2 | 255 | 255 | 254 | 2027-01-05 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Leon | 2 | 2 | 2 | 5 | 5 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Levy | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Liberty | 0 | 0 | 0 | 0 | 0 | 0 | - | - | - | not monitored (candidate only) |
| Madison | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Manatee | 2 | 2 | 1 | 1 | 1 | 1 | 2027-02-22 | 2026-12-28 | 2026-12-22 | scheduled sale |
| Marion | 2 | 2 | 2 | 141 | 141 | 139 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Martin | 3 | 3 | 2 | 3 | 0 | 0 | - | 2026-12-28 | 2026-12-16 | no current listings |
| Miami-Dade | 3 | 3 | 2 | 198 | 5 | 3 | 2027-01-07 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Monroe | 2 | 2 | 1 | 4 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Nassau | 2 | 2 | 1 | 12 | 3 | 3 | 2027-01-26 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Okaloosa | 2 | 2 | 1 | 1 | 0 | 0 | - | 2026-12-08 | - | no current listings |
| Okeechobee | 2 | 2 | 2 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Orange | 3 | 3 | 2 | 108 | 90 | 90 | 2027-01-07 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Osceola | 3 | 3 | 1 | 40 | 32 | 28 | 2027-01-19 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Palm Beach | 2 | 2 | 2 | 85 | 85 | 81 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Pasco | 3 | 3 | 2 | 141 | 29 | 24 | 2027-02-11 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Pinellas | 3 | 3 | 2 | 28 | 28 | 28 | 2027-01-20 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Polk | 2 | 2 | 2 | 120 | 120 | 101 | 2027-01-21 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Putnam | 2 | 2 | 2 | 110 | 110 | 57 | 2027-01-13 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Santa Rosa | 3 | 3 | 2 | 495 | 15 | 15 | 2027-01-11 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Sarasota | 4 | 4 | 2 | 234 | 2 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Seminole | 3 | 3 | 2 | 24 | 13 | 13 | 2027-01-14 | 2026-12-28 | 2026-12-28 | scheduled sale |
| St. Johns | 2 | 2 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| St. Lucie | 3 | 3 | 2 | 48 | 32 | 29 | 2027-01-11 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Sumter | 2 | 2 | 1 | 6 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Suwannee | 1 | 1 | 1 | 3 | 3 | 3 | 2027-01-07 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Taylor | 1 | 1 | 1 | 10 | 10 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Union | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-10-01 | - | no current listings; approved source not reading cleanly |
| Volusia | 3 | 3 | 2 | 254 | 26 | 16 | 2027-01-05 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Wakulla | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Walton | 4 | 4 | 2 | 44 | 2 | 2 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Washington | 2 | 2 | 2 | 55 | 55 | 55 | 2027-01-12 | 2026-12-28 | 2026-12-28 | scheduled sale |

### LA

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Caddo | 1 | 1 | 1 | 36 | 36 | 36 | 2027-01-22 | 2026-12-28 | 2026-12-28 | scheduled sale |
| East Baton Rouge | 1 | 1 | 1 | 4,520 | 4,520 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Orleans | 1 | 1 | 1 | 234 | 234 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### MI

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Alcona | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Alger | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Allegan | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Alpena | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Antrim | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Arenac | 2 | 2 | 2 | 7 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Baraga | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Barry | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Bay | 2 | 2 | 2 | 5 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Benzie | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Berrien | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Branch | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Calhoun | 2 | 2 | 2 | 215 | 215 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Cass | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Charlevoix | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Cheboygan | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Chippewa | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Clare | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Clinton | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Crawford | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Delta | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Dickinson | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Eaton | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | 2026-12-28 | no current listings |
| Emmet | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Genesee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Gladwin | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Gogebic | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Grand Traverse | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Gratiot | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Hillsdale | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Houghton | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Huron | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Ionia | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Iosco | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Iron | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Isabella | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Jackson | 2 | 2 | 2 | 20 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Kalamazoo | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Kalkaska | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Kent | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Keweenaw | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Lake | 2 | 2 | 1 | 88 | 88 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Lapeer | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Leelanau | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Lenawee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | 2026-12-28 | no current listings |
| Livingston | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Luce | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Mackinac | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Manistee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Marquette | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Mason | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Mecosta | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Menominee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Missaukee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Monroe | 2 | 2 | 2 | 11 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Montcalm | 2 | 2 | 2 | 2 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Montmorency | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Muskegon | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Oakland | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Oceana | 3 | 3 | 2 | 8 | 5 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Ogemaw | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Ontonagon | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Osceola | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Oscoda | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Otsego | 2 | 2 | 2 | 6 | 0 | 0 | - | 2026-12-16 | 2026-12-16 | no current listings |
| Ottawa | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Presque Isle | 2 | 2 | 2 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Roscommon | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Saginaw | 2 | 2 | 2 | 732 | 732 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Sanilac | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Schoolcraft | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Shiawassee | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| St. Clair | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| St. Joseph | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Tuscola | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | 2026-10-30 | no current listings |
| Van Buren | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |
| Wayne | 3 | 3 | 3 | 30,576 | 938 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Wexford | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-16 | - | no current listings |

### MN

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Crow Wing | 1 | 1 | 1 | 153 | 153 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Hennepin | 1 | 1 | 1 | 7 | 7 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Hubbard | 1 | 1 | 1 | 7 | 7 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Itasca | 2 | 2 | 2 | 6 | 6 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Polk | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Ramsey | 2 | 2 | 2 | 34 | 34 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| St. Louis | 1 | 1 | 1 | 275 | 275 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Wright | 1 | 1 | 1 | 31 | 31 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### MO

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Greene | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Jackson | 1 | 1 | 1 | 2,575 | 2,575 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Jefferson | 1 | 1 | 1 | 285 | 285 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| St. Louis City | 1 | 1 | 1 | 9,778 | 9,778 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### OK

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Caddo | 1 | 1 | 1 | 30 | 30 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Garvin | 1 | 1 | 0 | 30 | 30 | 0 | - | - | 2026-12-28 | approved source not reading cleanly |
| Le Flore | 1 | 1 | 1 | 25 | 25 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Mayes | 1 | 1 | 1 | 11 | 11 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Oklahoma | 1 | 1 | 1 | 193 | 193 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Ottawa | 1 | 1 | 1 | 96 | 96 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Pittsburg | 1 | 1 | 1 | 28 | 28 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Rogers | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |

### PA

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Allegheny | 1 | 1 | 1 | 1,590 | 1,590 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Beaver | 1 | 1 | 1 | 1,992 | 1,992 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Blair | 1 | 1 | 0 | 96 | 96 | 0 | - | 2026-12-27 | 2026-12-27 | approved source not reading cleanly |
| Dauphin | 1 | 1 | 1 | 256 | 256 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Delaware | 1 | 1 | 1 | 247 | 247 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Elk | 1 | 1 | 1 | 40 | 40 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Erie | 1 | 1 | 1 | 160 | 160 | 0 | - | 2026-12-28 | 2026-12-27 |  |
| Fayette | 1 | 1 | 1 | 366 | 366 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Mercer | 1 | 1 | 1 | 48 | 48 | 0 | - | 2026-12-28 | 2026-12-27 |  |
| Monroe | 1 | 1 | 1 | 879 | 879 | 879 | 2027-02-10 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Philadelphia | 1 | 1 | 1 | 1,767 | 1,767 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Schuylkill | 1 | 1 | 0 | 378 | 378 | 0 | - | 2026-12-27 | 2026-12-27 | approved source not reading cleanly |
| Venango | 1 | 1 | 1 | 318 | 318 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### SC

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Georgetown | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Greenville | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | - | no current listings |
| Horry | 2 | 2 | 2 | 51 | 51 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Oconee | 1 | 1 | 1 | 37 | 37 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| York | 1 | 1 | 1 | 853 | 853 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### TN

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Shelby | 1 | 1 | 1 | 1,759 | 1,759 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### TX

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Anderson | 1 | 1 | 0 | 1 | 1 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Angelina | 1 | 1 | 1 | 25 | 25 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Aransas | 1 | 1 | 1 | 6 | 6 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Archer | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Atascosa | 1 | 1 | 1 | 57 | 57 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Austin | 1 | 0 | 0 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Bandera | 1 | 1 | 0 | 66 | 66 | 12 | 2027-01-05 | 2026-12-25 | 2026-12-27 | approved source not reading cleanly; scheduled sale |
| Bastrop | 1 | 1 | 0 | 2 | 2 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Baylor | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Bee | 0 | 0 | 0 | 14 | 14 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Bell | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-11-04 | no current listings; approved source not reading cleanly |
| Bexar | 1 | 1 | 1 | 86 | 75 | 16 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Bosque | 0 | 0 | 0 | 7 | 7 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Bowie | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-11-26 | no current listings; approved source not reading cleanly |
| Brazoria | 2 | 1 | 0 | 1 | 1 | 0 | - | - | 2026-12-08 | approved source not reading cleanly |
| Brazos | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Brewster | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Brooks | 0 | 0 | 0 | 9 | 9 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Brown | 1 | 1 | 0 | 27 | 27 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Caldwell | 2 | 2 | 2 | 2 | 2 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Calhoun | 1 | 0 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; no approved source |
| Cameron | 2 | 2 | 2 | 59 | 59 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Camp | 0 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Cass | 0 | 0 | 0 | 28 | 28 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Chambers | 1 | 0 | 0 | 19 | 19 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Cherokee | 1 | 1 | 0 | 10 | 10 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Childress | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Clay | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Collin | 1 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | no approved source |
| Comal | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | - | no current listings; approved source not reading cleanly |
| Concho | 0 | 0 | 0 | 5 | 5 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Crockett | 0 | 0 | 0 | 4 | 4 | 4 | 2027-01-05 | - | 2026-12-27 | rows but no registry unit; scheduled sale |
| Dallas | 2 | 2 | 2 | 547 | 547 | 30 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Dawson | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Delta | 0 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Denton | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-11-02 | no current listings |
| Dickens | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-11-03 | no current listings |
| Dimmit | 1 | 1 | 1 | 74 | 74 | 30 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Donley | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Duval | 0 | 0 | 0 | 4 | 4 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Ector | 0 | 0 | 0 | 50 | 50 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| El Paso | 1 | 1 | 1 | 42 | 42 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Ellis | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Erath | 1 | 1 | 0 | 2 | 2 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Falls | 1 | 1 | 0 | 11 | 11 | 0 | - | - | 2026-12-27 | approved source not reading cleanly |
| Fannin | 0 | 0 | 0 | 5 | 5 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Fayette | 0 | 0 | 0 | 0 | 0 | 0 | - | - | - | not monitored (candidate only) |
| Foard | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Fort Bend | 1 | 0 | 0 | 14 | 14 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Franklin | 0 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Frio | 0 | 0 | 0 | 14 | 14 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Galveston | 3 | 3 | 3 | 177 | 177 | 15 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Goliad | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Gonzales | 0 | 0 | 0 | 11 | 11 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Grayson | 2 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Gregg | 3 | 2 | 1 | 41 | 41 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Grimes | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Guadalupe | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Hall | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Hamilton | 0 | 0 | 0 | 7 | 7 | 5 | 2027-01-05 | - | 2026-12-27 | rows but no registry unit; scheduled sale |
| Hardeman | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Hardin | 2 | 2 | 1 | 13 | 13 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Harris | 2 | 1 | 1 | 489 | 489 | 113 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Harrison | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-11-26 | no current listings; approved source not reading cleanly |
| Haskell | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Hays | 1 | 1 | 1 | 18 | 18 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Henderson | 1 | 1 | 0 | 11 | 11 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Hidalgo | 1 | 0 | 0 | 59 | 59 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Hill | 2 | 2 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Hood | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Hopkins | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Houston | 1 | 1 | 1 | 5 | 5 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Howard | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Hunt | 1 | 1 | 1 | 79 | 79 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Jack | 1 | 1 | 0 | 15 | 15 | 0 | - | 2026-12-08 | 2026-12-08 | approved source not reading cleanly |
| Jackson | 1 | 1 | 1 | 15 | 15 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Jasper | 2 | 2 | 0 | 163 | 157 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Jefferson | 2 | 1 | 1 | 181 | 181 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Jim Hogg | 0 | 0 | 0 | 3 | 3 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Jim Wells | 1 | 1 | 1 | 23 | 23 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Johnson | 2 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Jones | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Kaufman | 1 | 1 | 1 | 12 | 12 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Kent | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Kerr | 0 | 0 | 0 | 4 | 4 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Kinney | 0 | 0 | 0 | 0 | 0 | 0 | - | - | 2026-11-02 | not monitored (candidate only) |
| Kleberg | 0 | 0 | 0 | 9 | 9 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Knox | 1 | 1 | 1 | 7 | 7 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| La Salle | 0 | 0 | 0 | 8 | 8 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Lamar | 0 | 0 | 0 | 42 | 42 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Leon | 1 | 1 | 1 | 84 | 84 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Liberty | 2 | 2 | 2 | 115 | 115 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Limestone | 0 | 0 | 0 | 4 | 4 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Live Oak | 0 | 0 | 0 | 35 | 35 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Llano | 1 | 1 | 1 | 10 | 10 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Lubbock | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Lynn | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Madison | 0 | 0 | 0 | 3 | 3 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Marion | 0 | 0 | 0 | 18 | 18 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Matagorda | 2 | 1 | 1 | 100 | 100 | 26 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Maverick | 2 | 1 | 1 | 19 | 19 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| McLennan | 1 | 1 | 1 | 46 | 46 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Midland | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Milam | 2 | 1 | 0 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 | approved source not reading cleanly |
| Mitchell | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Montague | 1 | 1 | 1 | 15 | 15 | 6 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Montgomery | 3 | 3 | 3 | 290 | 290 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Morris | 0 | 0 | 0 | 6 | 6 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Nacogdoches | 1 | 0 | 0 | 2 | 2 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Navarro | 0 | 0 | 0 | 208 | 208 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Newton | 1 | 1 | 1 | 4 | 4 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Nolan | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Nueces | 1 | 1 | 1 | 66 | 66 | 8 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Orange | 2 | 2 | 2 | 225 | 225 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Palo Pinto | 2 | 2 | 2 | 0 | 0 | 0 | - | 2026-12-27 | 2026-11-02 | no current listings |
| Panola | 1 | 1 | 0 | 1 | 1 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Parker | 1 | 1 | 1 | 12 | 12 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Pecos | 0 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Polk | 0 | 0 | 0 | 20 | 20 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Potter | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Rains | 0 | 0 | 0 | 0 | 0 | 0 | - | - | 2026-12-01 | not monitored (candidate only) |
| Randall | 1 | 1 | 1 | 3 | 3 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Red River | 0 | 0 | 0 | 17 | 17 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Reeves | 1 | 1 | 1 | 2 | 2 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Robertson | 0 | 0 | 0 | 5 | 5 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Rockwall | 0 | 0 | 0 | 3 | 3 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Runnels | 1 | 0 | 0 | 1 | 1 | 0 | - | 2026-12-25 | 2026-12-27 | no approved source |
| Rusk | 1 | 1 | 0 | 1 | 1 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Sabine | 0 | 0 | 0 | 1 | 1 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| San Jacinto | 1 | 0 | 0 | 78 | 78 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| San Patricio | 1 | 1 | 1 | 109 | 109 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Scurry | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | 2026-12-02 | no current listings |
| Shelby | 0 | 0 | 0 | 13 | 13 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Smith | 2 | 2 | 2 | 19 | 19 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Starr | 0 | 0 | 0 | 51 | 51 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Stonewall | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-27 | - | no current listings |
| Sutton | 0 | 0 | 0 | 5 | 5 | 5 | 2027-01-05 | - | 2026-12-27 | rows but no registry unit; scheduled sale |
| Tarrant | 1 | 1 | 1 | 407 | 407 | 17 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Throckmorton | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Titus | 0 | 0 | 0 | 4 | 4 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Tom Green | 0 | 0 | 0 | 8 | 8 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Travis | 1 | 1 | 1 | 1 | 1 | 1 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Trinity | 2 | 2 | 2 | 285 | 285 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Tyler | 1 | 1 | 1 | 39 | 39 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Upshur | 1 | 1 | 1 | 15 | 15 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Upton | 0 | 0 | 0 | 2 | 2 | 2 | 2027-01-05 | - | 2026-12-27 | rows but no registry unit; scheduled sale |
| Uvalde | 1 | 0 | 0 | 6 | 6 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Val Verde | 1 | 1 | 0 | 30 | 30 | 0 | - | 2026-12-25 | 2026-12-27 | approved source not reading cleanly |
| Van Zandt | 1 | 1 | 1 | 8 | 8 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Victoria | 1 | 1 | 1 | 55 | 55 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Walker | 1 | 0 | 0 | 12 | 12 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |
| Waller | 1 | 1 | 1 | 36 | 36 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Washington | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Wichita | 2 | 2 | 2 | 16 | 16 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Wilbarger | 1 | 1 | 1 | 8 | 8 | 8 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Williamson | 1 | 1 | 0 | 0 | 0 | 0 | - | 2026-12-25 | 2026-12-02 | no current listings; approved source not reading cleanly |
| Wilson | 1 | 1 | 1 | 6 | 6 | 0 | - | 2026-12-27 | 2026-12-27 |  |
| Wise | 0 | 0 | 0 | 6 | 6 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Wood | 0 | 0 | 0 | 18 | 18 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Young | 1 | 1 | 1 | 8 | 8 | 8 | 2027-01-05 | 2026-12-27 | 2026-12-27 | scheduled sale |
| Zapata | 0 | 0 | 0 | 11 | 11 | 0 | - | - | 2026-12-27 | rows but no registry unit |
| Zavala | 1 | 0 | 0 | 18 | 18 | 0 | - | 2026-12-27 | 2026-12-27 | no approved source |

### WI

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Dane | 1 | 1 | 1 | 16 | 0 | 0 | - | 2026-12-28 | 2026-12-28 | no current listings |
| Green | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-12-28 | 2026-12-28 | no current listings |
| Manitowoc | 1 | 1 | 1 | 1 | 1 | 1 | 2027-01-11 | 2026-12-28 | 2026-12-28 | scheduled sale |
| Sauk | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| St. Croix | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Waukesha | 1 | 1 | 1 | 9 | 9 | 0 | - | 2026-12-28 | 2026-12-28 |  |
| Wood | 1 | 1 | 1 | 1 | 1 | 0 | - | 2026-12-28 | 2026-12-28 |  |

### WY

| County | Source units | Approved units | Approved + last read OK | Active rows | Visible rows | Scheduled-sale rows | Next sale | Last registry success | Last row seen | Flags |
|---|---|---|---|---|---|---|---|---|---|---|
| Albany | 1 | 1 | 1 | 0 | 0 | 0 | - | 2026-11-08 | 2026-10-25 | no current listings |

## SQL

```sql
with p as (
select state, county,
 count(*) filter (where status='active') active_rows,
 count(*) filter (where coalesce(status,'active') not in ('dropped','sold','notfound','closed') and coalesce(publication_status,'')<>'BLOCKED'
   and not coalesce(source='auction' and sale_date<current_date,false)
   and not (coalesce(status,'active') in ('active','available') and not (source='auction' and sale_date is null) and (last_seen_at is null or last_seen_at < now()-interval '7 days'))
   and coalesce(source_id,'')<>'mi_detroit_landbank_programs'
   and not (coalesce(source_id,'')='mi_detroit_landbank_lots' and trim(coalesce(inventory_status_raw,''))<>'Marketed Structure For Sale')) visible,
 count(*) filter (where status='active' and source='auction' and sale_date>=current_date) sched_rows,
 min(sale_date) filter (where status='active' and source='auction' and sale_date>=current_date) next_sale,
 max(last_seen_at) last_seen
from properties group by 1,2),
r as (
select state, county,
 count(*) filter (where source_id is not null and coalesce(source_id,'')<>'') units,
 count(*) filter (where source_id<>'' and publication_status in ('APPROVED','APPROVED_GRANDFATHERED')) approved_units,
 count(*) filter (where source_id<>'' and publication_status in ('APPROVED','APPROVED_GRANDFATHERED')
                    and coalesce(consecutive_failures,0)=0 and last_attempt_status in ('COMPLETE','EMPTY')) ok_units,
 max(last_success_at) last_success
from county_source_registry group by 1,2)
select coalesce(p.state,r.state) st, coalesce(p.county,r.county) county, coalesce(r.units,0) units,
 coalesce(r.approved_units,0) appr, coalesce(r.ok_units,0) ok, coalesce(p.active_rows,0) act, coalesce(p.visible,0) vis,
 coalesce(p.sched_rows,0) sched, p.next_sale, r.last_success::date ls, p.last_seen::date lseen
from p full join r on r.state=p.state and lower(r.county)=lower(p.county)
order by 1,2;
```
