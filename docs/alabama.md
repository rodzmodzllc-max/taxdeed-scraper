# Alabama (2026-12-07)

Alabama is a production state with one source, shown under **Available**: the
Alabama Department of Revenue's (ADOR) list of tax-delinquent property the
State holds, published as one "transcript" PDF per county.

`docs/alabama-onboarding.md` describes the earlier, search-index adapter for
ADOR's search page (`al_ador_state_land`). Its address now answers 404, and
that source stays disabled.

## What the list is, and is not

- **It is** property that was offered at a county tax sale, not bought there,
  and sold to the State. ADOR offers it by application.
- **It is not an auction.** Nothing has a sale date.
- **It has no price.** ADOR e-mails a quote after an electronic application.
  The quote must be paid within 10 calendar days of its date.
- **It has no street address**, only the parcel ID and the assessor's description.
- **What a buyer receives depends on the holding time.** Held less than three
  years: an assignment of the tax sale certificate, not a deed. Over three
  years: a tax deed. ADOR says neither one gives clear title.
- The list gives only the YEAR of the sale to the State. A property sold three
  years before the list could be on either side, and the page says so.
- Some descriptions name a partial or mineral interest. The text is shown as
  the State wrote it.

## The source, read live 2026-12-07

Page: `https://www.revenue.alabama.gov/property-tax/tax-delinquent-property-and-land-sales/`.
It links 68 PDFs, updated weekly: 67 counties, with two files for Jefferson
(Birmingham and Bessemer). All 68 were dated 11/25/2026.

| Measure | Result |
|---|---|
| Rows | 15,938, all with a distinct C/S# |
| Files with property / empty | 40 / 28 (39 counties / 28 counties) |
| Rows not read or rejected | 0 |
| Largest | Jefferson 11,457; Montgomery 1,143; Mobile 822; Calhoun 635; Etowah 586 |
| No parcel ID | 1 |
| No description | 153: 84 blank in the source, 69 withheld (below) |
| Parcels with several certificates | 22 (all kept: each C/S# is its own record; the daily check reports them, it does not fail on them) |
| Years sold to the State | 1952 to 2026 |

The identity (`case_no`) is the C/S#: county code, year and serial number.

## Never read, never stored

- **The name column** (who the property was assessed to) and **the amount
  columns** (including the amount bid at the county sale, which is not a price).
  They are cut off by position before any text is taken from the page
  (`pdf_pages`).
- **Clerks' notes about people.** Some descriptions carry one, such as who paid
  or who lives there. `PERSON_NOTE` withholds the whole description of such a
  row. It works on telling phrases, so a bare name in a description can still
  pass. Subdivisions and surveys named after people stay.

## Safety of the read

- Links are taken from the page by county label, on ADOR's own host only. A
  missing or doubled link is FAILED. No link is ever constructed.
- One file at a time, 4 seconds apart. A 401, 403 or 429 stops every later
  request of the run.
- A file is COMPLETE only when every row fits: the county code and year agree
  with the C/S#, there are no duplicates, every page carries the same date, and
  the list is at most 45 days old. EMPTY needs the page's own title and nothing
  else. Both Jefferson files must be read for Jefferson to count.
- Only a COMPLETE or EMPTY county closes rows, and leaving the list means
  `closed`, never sold.
- **At most once a day.** The expansion job runs twice a day. The Alabama leg's
  `daily` step skips a run within 20 hours of the last one. A person's manual
  run always reads.

## Permission

- ADOR states no reuse licence. The owner was told that, was recommended
  Alabama, and answered "Do all" on 2026-12-07. This is an owner risk
  acceptance. It is not the State's permission and not a legal review.
- `data/source_permissions.csv` records it as `OWNER_PERMISSION_REQUIRED` /
  `INTERNAL_RISK_ACCEPTANCE`, effective 2026-12-07, expiring 2027-04-12.
  `redistribute` is not granted.

## Volume

About 16,000 rows add roughly 17% to `properties` and, at the table's current
average, about 90 MB. No migration is needed. The estimated job time is under 25
minutes of the 45 allowed. Michigan, with about twice the rows, is the precedent.
The rows have no coordinates, so there is no flood or imagery work for them, and
the Map shows county counts instead of pins.

## Where it lives

- Parser: `harvesters/otc/adapters/alabama_transcripts.py`
- Configuration: `harvesters/otc/adapters/expansion.py` (`SOURCES["AL"]`)
- Runner: `scripts/harvest_expansion.py` (`run_al_transcript`)
- Buying process: `data/purchase_path_evidence_expansion.csv`
- Page: `public/al.html` (from `scripts/build_state_page.py`), `alabamaStateHeld()` in `public/app.js`
- Tests: `tests/python/test_alabama_transcripts.py`, `tests/audit/alabama-page.mjs` (synthetic values only)
