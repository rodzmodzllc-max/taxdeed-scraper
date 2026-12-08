"""Pasco prints a legal description under each property; its pieces are never properties (2026-12-08)."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import harvest_laft_pdfs as h  # noqa: E402

HEAD = ["Tax Deed #", "Tax Certificate #", "Sale Date", "Initial Bid", "Parcel #"]


def test_legal_lines_under_a_numbered_property_are_not_properties():
    rows = h._rows_from_table([
        HEAD, ["", "", "", "", ""],
        ["*", "***2099XX000001TDAX", "XX Escheate", "d to County 09/17/20", "28****"],
        ["2099XX000001TDAXXX", "1800001", "09/18/2099", "$3,492.73", "01-02-03-0120-00A00-0100"],
        ["", "SAMPLE SUB", "PB 5 PG 4", "THE SOUTH 140.00", "FT TH S88DEG 38' 10"],
        ["", "FT TO POB", "OTHER", "OR 1397 PG", "964"],
        ["2099XX000002TDAXXX", "1800002", "09/18/2099", "$2,204.95", "01-02-03-0120-00A00-0200"],
        ["", "", "", "", "Page 1"]], "Pasco", "https://example.gov/list.pdf", h.RejectLog())
    assert [(r["case_no"], r["parcel"]) for r in rows] == [
        ("2099XX000001TDAXXX", "01-02-03-0120-00A00-0100"), ("2099XX000002TDAXXX", "01-02-03-0120-00A00-0200")]


def test_a_list_without_case_numbers_keeps_its_parcels():
    for head, row in ((["Parcel #", "Initial Bid"], ["010203040506", "$100.00"]),
                      (["Tax Deed #", "Parcel #", "Initial Bid"], ["", "010203040506", "$100.00"])):
        assert [r["parcel"] for r in h._rows_from_table([head, row], "Volusia", "https://example.gov/l.pdf")] == ["010203040506"]
