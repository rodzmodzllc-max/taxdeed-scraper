"""The signed-out listings pages (taxacq.com/listings/) and the sample behind them (2026-12-07)."""
from __future__ import annotations

import datetime
import json
import re
import subprocess
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
import publish_public_listings as pub  # noqa: E402

TODAY = datetime.date(2026, 12, 7)
ALLOWED = {"ledger", "county", "address", "url", "amount", "amount_label", "sale_date", "kind", "acres", "read_on",
           "list_as_of", "dated_list", "photo", "photo_year"}


def row(i=1, **kw):
    r = {c: None for c in pub.COLUMNS}
    r.update(id=f"id-{i}", state="FL", county="Leon", source="laft", source_id="fl_laft_leon", address="1449  TEST DR",
             purchase_amount=9814.21, bid=9814.21, purchase_amount_kind="OPENING_BID", last_seen_at="2026-12-06T10:00:00Z",
             list_url="https://example.gov/list")
    r.update(kw)
    return r


def test_card_carries_only_public_fields_and_the_source_name_for_the_amount():
    c = pub.listing(row(owner_name="SOMEONE", parcel="123", case_no="9", acreage=0.5, prop_type="Vacant"))
    assert set(c) <= ALLOWED
    assert c["address"] == "1449 TEST DR" and c["amount_label"] == "Opening bid" and c["amount"] == 9814.21
    assert not {"SOMEONE", "123", "id-1"} & {str(v) for v in c.values()}
    for col in ("owner_name", "parcel", "case_no", "latitude", "legal_desc"):
        assert col not in pub.COLUMNS


def test_rows_that_never_reach_the_public_page():
    assert pub.listing(row(homestead=True)) is None
    assert pub.listing(row(source="certificate")) is None
    assert pub.listing(row(purchase_amount=1)) is None
    assert pub.listing(row(list_url="http://example.gov/list")) is None
    assert pub.listing(row(list_url="javascript:alert(1)")) is None
    for s in pub.SAMPLE_EXCLUDED:
        assert pub.listing(row(source_id=s)) is None
    no_price = pub.listing(row(purchase_amount=0, purchase_amount_kind="NOT_PUBLISHED", bid=0))
    assert "amount" not in no_price


def test_a_zero_house_number_is_dropped():
    assert pub.listing(row(address="0000000 Pine St"))["address"] == "Pine St"


def test_auction_amounts_and_links():
    a = pub.listing(row(source="auction", purchase_amount=None, purchase_amount_kind=None, bid=5000, sale_date="2026-12-20",
                        url_auction="https://leon.realtaxdeed.com/x"))
    assert (a["amount_label"], a["sale_date"], a["url"]) == ("Opening bid", "2026-12-20", "https://leon.realtaxdeed.com/x")
    own = pub.listing(row(purchase_url="https://public-x.epropertyplus.com/property/1"))
    assert own["url"].endswith("/property/1")


def test_sample_spreads_counties_mixes_both_lists_and_is_stable_within_a_week():
    rows = [row(i, county=f"C{i % 5}") for i in range(60)]
    rows += [row(100 + i, county=f"C{i % 4}", source="auction", sale_date="2026-12-20", purchase_amount_kind=None,
                 purchase_amount=None, url_auction="https://x.gov/a") for i in range(40)]
    rows.append(row(999, county="Soon", source="auction", sale_date="2026-12-08", url_auction="https://x.gov/a"))
    s = pub.sample(rows, TODAY)
    assert len(s) == pub.PER_STATE and [c["ledger"] for c in s].count("auction") == 6
    assert len({c["county"] for c in s if c["ledger"] == "available"}) == 5
    assert "Soon" not in {c["county"] for c in s}
    assert s == pub.sample(list(reversed(rows)), TODAY + datetime.timedelta(days=1))
    assert len(pub.sample(rows[:4], TODAY)) == 4


def test_query_is_the_customer_rule():
    q = pub.query(TODAY, "FL")
    assert q["status"] == "in.(active,available)" and q["delisted_at"] == "is.null"
    assert "APPROVED_GRANDFATHERED" in q["and"] and "last_seen_at.gte.2026-11-30" in q["and"]
    assert "sale_date.gte.2026-12-07" in q["and"] and "source.eq.certificate" not in q["and"]


def test_pages_are_current_and_hold_no_property_data():
    r = subprocess.run([sys.executable, str(REPO / "scripts/build_public_listings_pages.py"), "--check"],
                       capture_output=True, text=True, cwd=REPO)
    assert r.returncode == 0, r.stdout + r.stderr
    states = json.loads((REPO / "public/buyers-guide.json").read_text(encoding="utf-8"))["states"]
    assert set(states) == set(pub.STATES)
    js = (REPO / "listings/listings.js").read_text(encoding="utf-8")
    assert f"/{pub.BUCKET}/{pub.OBJECT}" in js and "innerHTML" not in js
    for p in (REPO / "listings").glob("*.html"):
        t = p.read_text(encoding="utf-8")
        assert 'src="/boot.js"' in t and "?signup=1&amp;ref=listings" in t and "<script>" not in t
        assert not re.search(r"\$\d", t), p
    assert not list((REPO / "listings").glob("*.json"))     # the sample lives in Storage, never in git


def test_the_bucket_is_written_by_the_service_role_only():
    sql = (REPO / "scripts/migrations/050_public_listings_bucket.sql").read_text(encoding="utf-8")
    assert "create policy" not in sql.lower() and "'public-listings'" in sql
