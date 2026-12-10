"""Small strips and easements (owner, 2026-12-10): one rule, two implementations.

"Customers should not be shown little slivers, sidewalks, small docks or boat
slips, easements and similar unusable remnants." This module and isRemnant() /
remnantReason() in public/app.js decide the same thing;
tests/python/fixtures/remnant_cases.json pins both to the same answers. Change
them together.

A row is a remnant when the record itself says so, or when it is tiny and has
no building:

* text - the land use / kind of property names it (the source's own word
  "Sliver", an easement, a right of way, a common area, submerged land, a
  cemetery, a boat slip); a Florida DOR use code for residential common
  elements (09), rights of way (94) or submerged land (95); or the legal
  description BEGINS with one ("EASEMENT ...", "R/W ...", "COMMON AREA ...",
  "BOAT SLIP 12", "RETENTION POND ..."). A description that only mentions
  one ("LOT 4 ... SUBJECT TO EASEMENT", "LESS R/W") is a normal parcel.
* size - a known size under REMNANT_MAX_SQFT (1,000 sq ft, about 0.023
  acre) with no building on record. Measured on production 2026-12-10:
  Pittsburgh row-house lots of 1,000-1,300 sq ft and the Detroit / St. Louis
  / Shelby lots of 2,500-5,000 sq ft stay.

Display only: nothing is closed, deleted or rewritten.
"""
from __future__ import annotations

import re

REMNANT_MAX_SQFT = 1000
REMNANT_DOR_CODES = frozenset({"09", "9", "94", "95"})
USE_RX = re.compile(r"\b(sliver|easement|right[- ]of[- ]way|common (area|element)|submerged|cemetery|boat slip)", re.I)
LEAD_RX = re.compile(r"^\s*(?:(?:all|part|pt|that part|a strip|strip) (?:of )?)?(?:the |an? )?", re.I)
LEGAL_RX = (
    re.compile(r"^(utility |drainage |access |ingress[ /&-]*(and )?egress |private |road(way)? )?easement", re.I),
    re.compile(r"^(right[- ]of[- ]way|r/w|row\b(?!\s*house))", re.I),
    re.compile(r"^common (area|element|ground|property)", re.I),
    re.compile(r"^(drainage|retention|detention|storm ?water)( pond| area| tract| parcel| ditch| canal|\b)", re.I),
    re.compile(r"^((boat|wet) )?(slip|dock)( no\.?| #| [0-9a-z]{1,5}\b)", re.I),
    re.compile(r"^cemetery", re.I),
    re.compile(r"^(sidewalk|(vac(ated)?\.? )?alley|ingress|buffer|submerged|private road|road ?bed|utility strip|landscape buffer)", re.I),
)
ANYWHERE_RX = re.compile(r"\b(unbuildable|non-?buildable|landlocked strip)\b", re.I)


def _num(v):
    try:
        return None if v is None or v == "" else float(v)
    except (TypeError, ValueError):
        return None


def size_sqft(row: dict):
    """The published acreage in square feet, else the lot area."""
    a, sf = _num(row.get("acreage")), _num(row.get("lot_sqft"))
    return a * 43560 if a and a > 0 else sf if sf and sf > 0 else None


def has_building(row: dict) -> bool:
    for k in ("year_built", "living_area", "bedrooms"):
        if (_num(row.get(k)) or 0) > 0:
            return True
    if (_num(row.get("improvement_value")) or 0) > 100:
        return True
    m, land = _num(row.get("market")), _num(row.get("land_value"))
    return m is not None and m > 0 and land is not None and m - land > 100


def remnant_reason(row: dict):
    """"text", "size" or None."""
    use = " ".join(str(row.get(k) or "") for k in ("land_use", "prop_type"))
    if USE_RX.search(use) or str(row.get("dor_use_code") or "").strip() in REMNANT_DOR_CODES:
        return "text"
    legal = str(row.get("legal_desc") or "")
    lead = LEAD_RX.sub("", legal, count=1)
    if any(rx.search(lead) for rx in LEGAL_RX) or ANYWHERE_RX.search(legal):
        return "text"
    sf = size_sqft(row)
    if sf is not None and sf < REMNANT_MAX_SQFT and not has_building(row):
        return "size"
    return None


def is_remnant(row: dict) -> bool:
    return remnant_reason(row) is not None
