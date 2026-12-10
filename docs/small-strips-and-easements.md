# Small strips and easements (2026-12-10)

Owner: customers should not be shown little slivers, sidewalks, small docks or
boat slips, easements and similar unusable remnants. Non-buildable land that is
still a real parcel may stay; tiny strips may not. Larger land should be easy to
find.

## The rule

One rule, two implementations, pinned to the same answers by
`tests/python/fixtures/remnant_cases.json`:

- `isRemnant(p)` / `remnantReason(p)` in `public/app.js`
- `is_remnant(row)` / `remnant_reason(row)` in `scripts/remnant_rule.py`

A row is a remnant when either of these holds:

- **text**: one of these names it:
  - the land use or kind of property: the source's own word "Sliver", an
    easement, a right of way, a common area or element, submerged land, a
    cemetery or a boat slip;
  - a Florida DOR use code: 09 (residential common elements), 94 (rights of
    way) or 95 (submerged land). Code 96 (waste land, swamp) stays, because it
    is a real parcel;
  - the legal description, when it **begins** with one of them: "EASEMENT ...",
    "A STRIP OF R/W ...", "COMMON AREA TRACT A", "RETENTION POND ...", "BOAT
    SLIP 14", "CEMETERY LOT ...", "VAC ALLEY ...", or the word "unbuildable".
    A description that only mentions one is a normal parcel: "LOT 4 ...
    SUBJECT TO EASEMENT", "... LESS R/W", "ROW HOUSE ...".
- **size**: the size is known and under 1,000 sq ft (about 0.023 acre), and
  the record has no building on it: no year built, living area, bedrooms or
  improvement value, and no building value (market minus land).

## Why 1,000 sq ft

Measured read-only on production on 2026-12-10, counting active rows only:

- Under 0.03 acre (about 1,300 sq ft) would also have hidden about 105
  Pittsburgh lots of 1,000 to 1,300 sq ft. Those are row-house lots, and they
  are buildable.
- The Detroit, St. Louis and Shelby lots (2,500 to 5,000 sq ft) are far above
  either threshold.

Text and size together hide about 980 active rows:

| State | Hidden | Ledgers |
| --- | --- | --- |
| FL | 290 | 7 auction, 19 Available, 264 lien certificates (mostly DOR 94 / 95 parcels) |
| MO | 293 | 229 of them the St. Louis LRA's own "Residential Vacant - Sliver" |
| PA | 159 | |
| OK | 84 | |
| MI | 69 | |
| AL | 40 | |
| TX | 31 | |
| CO | 5 | |
| LA | 5 | |
| SC | 5 | |
| MN | 2 | |

## Where it applies

It is display only: no row is closed, deleted or rewritten.

- **The app:** `applyLedgerRows()` drops remnants from `ALL` for everyone
  except an admin, unless the customer ticks "Show small strips and easements
  (N)" in Filters. Because they leave `ALL`, the list, the map, counts, Home,
  global search and exports all agree. A remnant on screen carries the stamp
  "Small strip / easement" (`cardStamp()` key `remnant`, which the Merged look
  shows too). Admins always see remnants, with the label.
- **Saved searches and alerts:** a remnant matches only a search saved with
  "Show small strips and easements" ticked (`include_remnants`).
- **Public listings pages:** `scripts/publish_public_listings.py` never counts
  or samples a remnant.

## Larger land

- The size control on Available (`#acreageMin`) has 1+ / 5+ / 10+ acres
  choices (`#acreQuick`). A second tap on a choice clears it.
- Sort has "Size, largest first" (`sizeDesc`). A size that is not on record
  sorts last.
