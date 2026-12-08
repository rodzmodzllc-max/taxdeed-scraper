"""The one reader of a published figure (2026-12-08).

Every reader used to strip the non-digits out of a cell and join what was
left: a legal description "8 N 93 62 28" became $8,936,228, "$5,000 plus 2025
taxes" became $50,002,025 and "66 x 132" became 66,132 acres. The WHOLE cell
must be one figure, else there is no figure - never a guess.

The PowerShell ToNum functions (sync-laft-to-supabase.ps1,
sync-certificates-to-supabase.ps1, harvest_all_counties.ps1,
harvest_okaloosa_bid4assets.ps1) carry the same pattern;
tests/python/test_reader_safety.py keeps them in step."""
from __future__ import annotations

import math
import re

FIGURE = r"\$?\s*((?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]*)?|\.[0-9]+)\s*\**"
_FIGURE = re.compile(FIGURE)
_ACRES = re.compile(r"([^A-Za-z+]*?)\s*(?:\+/-)?\s*(?:ac|acres?)?\.?\s*(?:\+/-)?", re.I)


def figure(value) -> float | None:
    """The figure a cell publishes, >= 0, or None."""
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        return float(value) if math.isfinite(value) and value >= 0 else None
    m = _FIGURE.fullmatch(str(value).strip())
    return float(m.group(1).replace(",", "")) if m else None


def acres(value) -> float | None:
    """`figure`, with an acre unit or '+/-' around it allowed ('2.5 AC')."""
    if isinstance(value, str):
        m = _ACRES.fullmatch(value.strip())
        value = m.group(1) if m else None
    return figure(value)
