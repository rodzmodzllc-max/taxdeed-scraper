# Oklahoma county-owned lists on oktaxrolls.com (survey, 2026-12-10)

oktaxrolls.com hosts the official County Treasurer sites for 73 Oklahoma counties. Pittsburg County's Treasurer wrote
on 2026-12-10 that its county-owned list is under Menu -> "County Owned". This survey read every county page on
2026-12-10:

- Only plain HTTPS GETs with a browser user agent (the site answers 403 to curl's default agent).
- Requests were at least 1 s apart. No proxy, no login.
- **Counts only.** No property row, parcel number or owner name is recorded here.

All 73 pages answered 200. A county counts as having a list when its Menu links a file whose own text, file name or
menu heading says "County Owned" (or "Commissioner Owned" / "Acquired at Resale"). Bid forms, instructions and
procedures are excluded.

## Counties read by TAXACQ (seven sources, `ok_<county>_county_owned`, AVAILABLE)

The harvester finds the link on the county page on every run (`harvest_expansion.py` kind `linked_document`). It never
uses a pinned file URL: the file names change with each upload.

| County | Menu heading / link text | File | List date | Read (fixture run on the live file) |
|---|---|---|---|---|
| Pittsburg | County Owned List / County Owned | PDF, text blocks | "UPDATED: 10/13/2026" | COMPLETE, 28 parcels |
| Garvin | COUNTY OWNED / COUNTY OWNED PROPERTY Jul 23 2026 | PDF table | "as of 7/23/26" | INCOMPLETE, 30 parcels + 1 printed parcel the table splits (closes nothing) |
| Le Flore | County owned properties / County Owned Properties | PDF table | "LAST UPDATED 10/29/2025" | COMPLETE, 25 parcels |
| Ottawa | County-Owned Properties List & Bid Process / County Properties List | PDF table | file name 10-01-2026 | COMPLETE, 96 parcels |
| Caddo | Other Links / COUNTY OWNED PROPERTY | PDF table (account numbers) | none printed (file 2026-06-16) | COMPLETE, 30 accounts |
| Mayes | Delinquent Tax Info / County Owned Property | PDF table | none printed (file 2025-06) | COMPLETE, 11 parcels |
| Rogers | Delinquent Tax Info / County Owned Property | PDF | - | EMPTY: the county states it has no county-owned property |

Total: 220 rows across six counties, plus one stated-empty county.

What the reader takes from each list:

- **Identifier:** the parcel number as printed. Caddo prints only an account number (`ACCT #`), so its identifier is
  `case_no` alone.
- **Other fields:** the legal description where the list has one, the county, and `list_as_of` from the list's own
  date (Ottawa: its file name).
- **Amounts**, only where the list prints one:
  - Caddo "Beginning Bid" is an `OPENING_BID`; its procedures require a deposit of the starting bid plus estimated publication costs.
  - Garvin "Amount", Le Flore "TOTAL" (taxes plus liens) and Mayes "AMT DUE AT SALE" are kept as
    `PUBLISHED_AMOUNT_KIND_UNSPECIFIED`.
  - Pittsburg and Ottawa print no price.
- **Never mapped:** owner and "previous owner" columns, and Pittsburg's parenthesised names.

A line or block that does not match in full is never a row: the read becomes INCOMPLETE and closes nothing. The same
applies to a parcel number printed in the file that the reader did not read.

## Counties with a link but no usable list (not read)

| County | Why |
|---|---|
| Beckham, Comanche | Word (.docx) file |
| Washington | Word (.doc) file |
| Grady ("Commissioner Owned Property"), Hughes, Jefferson ("Acquired at Resale"), Osage (as of 9-22-26), Pushmataha, Sequoyah (updated 9/9/2026) | scanned image PDFs, no text layer (OCR not used) |
| Carter | the PDF's table extracts broken (cells run across rows) |
| Seminole (UPDATED 06/29/2026, about 14 parcels) | parcel numbers extract with spaces inside them, so a parcel cannot be read as printed |
| Stephens (about 66 parcels) | the owner name sits on the same text line as the parcel, with no table, so it cannot be cut out safely |
| Logan (dated Feb 11 2021), Wagoner (revised June 12, 2019; 363 accounts) | stale lists |
| Pottawatomie | links a Google Drive folder off the Treasurer's site |

## Counties without a county-owned link

The other 51 county pages link no county-owned list. Many link only resale or excess-resale lists: those are auction
or surplus lists, not AVAILABLE inventory.

## Governance

Owner decision 2026-10-26: collect every county source, with legal review pending. Each source holds INTERIM
`discover` / `fetch` / `parse` / `store` / `display` / `link` records:

- `OWNER_PERMISSION_REQUIRED` / `INTERNAL_RISK_ACCEPTANCE`, expiring 2027-04-12;
- `redistribute` is never granted.

Publication is APPROVED under the same decision. None of the pages publishes a reuse licence.
