"""County records-search links (owner, 2026-11-30): data/county_records_offices.csv
-> public/county-records.json, shown as "Check title & liens" on every property page.
"""
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO))
from harvesters.sources import county_records as CR  # noqa: E402

APP = (REPO / "public" / "app.js").read_text(encoding="utf-8")


def row(**kw):
    base = {c: "" for c in CR.COLUMNS}
    base.update({"state": "FL", "county": "Levy", "land_records_office": "Clerk of Court",
                 "land_records_url": "https://levyclerk.example.gov/official-records", "land_records_access": "FREE",
                 "evidence_url": "https://levyclerk.example.gov/", "verified_on": "2026-11-30"})
    base.update(kw)
    return base


def test_the_table_follows_every_rule():
    assert CR.problems() == []


def test_the_public_file_is_current():
    r = subprocess.run([sys.executable, "scripts/build_county_records.py", "--check"], cwd=REPO, capture_output=True, text=True)
    assert r.returncode == 0, r.stdout + r.stderr


def test_a_deep_link_to_one_record_is_refused():
    bad = CR.problems([row(land_records_url="https://x.example.gov/search?caseNumber=2024-CA-1")])
    assert any("deep link" in p for p in bad)


def test_an_in_person_office_needs_an_address_or_phone():
    bad = CR.problems([row(land_records_access="IN_PERSON", land_records_url="https://x.example.gov/contact")])
    assert any("in person" in p for p in bad)
    ok = CR.problems([row(land_records_access="IN_PERSON", land_records_url="https://x.example.gov/contact",
                          office_address="1 Courthouse Sq", office_phone="(352) 555-0100")])
    assert ok == []


def test_a_link_needs_the_page_it_was_found_on_and_a_date():
    assert any("found on" in p for p in CR.problems([row(evidence_url="")]))
    assert any("verified_on" in p for p in CR.problems([row(verified_on="soon")]))


def test_build_keeps_offline_counties_and_drops_empty_ones():
    doc = CR.build([row(), row(county="Dixie", land_records_url="", land_records_access="IN_PERSON",
                                office_address="214 NE Hwy 351", office_phone="(352) 498-1200",
                                offline_note="Records searched in person"),
                    row(county="Empty", land_records_url="", land_records_access="", evidence_url="")])
    fl = doc["states"]["FL"]
    assert fl["Levy"]["land"]["url"].startswith("https://") and fl["Levy"]["court"] is None
    assert fl["Dixie"]["land"]["access"] == "IN_PERSON" and fl["Dixie"]["office_phone"] == "(352) 498-1200"
    assert "Empty" not in fl


def test_the_property_page_box_never_claims_to_check_title():
    body = APP[APP.index("function titleLiensHtml("):]
    assert "TAXACQ does not check title" in body
    assert 'data-section="titleliens"' in body
    assert "${titleLiensHtml(p)}" in APP
