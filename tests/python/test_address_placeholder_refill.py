"""2026-11-30: the tax roll's site address must replace a sync placeholder.

The syncs write "Parcel <p>" / "Account <case>" / "Case <c>" when a list
publishes no address. Those carry digits, so is_junk_address() (house-number
rule) read them as real and the FDOR site address never replaced them; rows
are enriched once, so they kept the placeholder for good. fetch_erased_rows()
now also re-reads enriched rows that still hold a placeholder.
"""
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))
# The module reads these at import; set them only for the import so no later
# test in the run sees a database configured (test_six_state_expansion g01).
_saved = {k: os.environ.get(k) for k in ("SUPABASE_URL", "SUPABASE_SERVICE_KEY")}
os.environ.setdefault("SUPABASE_URL", "http://localhost")
os.environ.setdefault("SUPABASE_SERVICE_KEY", "x")
try:
    import enrich_property_details as E  # noqa: E402
finally:
    for _k, _v in _saved.items():
        if _v is None:
            os.environ.pop(_k, None)
        else:
            os.environ[_k] = _v


def test_sync_placeholders_are_not_addresses():
    for a in ("Parcel 402306402008", "Case 24-1163", "Account R12345", "Parcel #12-34", "Address not published"):
        assert E.is_junk_address(a), a


def test_real_addresses_are_kept():
    for a in ("123 Main St, Punta Gorda, FL 33950", "4 Parcel Rd", "10 Case Ave"):
        assert not E.is_junk_address(a), a


def test_refill_reads_enriched_rows_that_still_hold_a_placeholder(monkeypatch):
    calls = []

    class Resp:
        def __init__(self, rows): self.rows = rows
        def raise_for_status(self): pass
        def json(self): return self.rows

    def fake_get(url, headers=None, params=None, timeout=None):
        calls.append(params)
        if "or" in params:
            return Resp([{"id": 1, "county": "Charlotte", "parcel": "402306402008", "address": "Parcel 402306402008"},
                         {"id": 2, "county": "Charlotte", "parcel": "x", "address": "12 Real St, Punta Gorda, FL"}])
        return Resp([])

    monkeypatch.setattr(E.requests, "get", fake_get)
    out = E.fetch_erased_rows(50)
    assert [r["id"] for r in out.get("Charlotte", [])] == [1]
    assert any("address.ilike.Parcel *" in (p.get("or") or "") for p in calls)
