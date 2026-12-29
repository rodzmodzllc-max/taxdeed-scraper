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
ALLOWED = {"ledger", "county", "address", "url", "amount", "amount_label", "sale_date", "kind", "acres", "read_on", "pct", "building",
           "list_as_of", "dated_list", "photo", "photo_year"}
PUBLIC = ALLOWED - {"address", "url"}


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
    def pick(rows, day=TODAY):
        return pub.sample(pub.candidates(rows, day))

    def pick3(rows, day=TODAY):
        return pub.sample(pub.candidates(rows, day), 3)
    assert pub.PER_STATE == 1 and len(pick(rows)) == 1
    s = pick3(rows)
    assert [c["ledger"] for c in s] == ["auction", "available", "available"]
    assert len({c["county"] for c in s}) == 3 and "Soon" not in {c["county"] for c in s}
    assert s == pick3(list(reversed(rows)), TODAY + datetime.timedelta(days=1))
    assert len(pick3(rows[:2])) == 2 and [c["ledger"] for c in pick3(rows[60:])] == ["auction"] * 3
    assert pick([]) == []
    assert 300 in [c["amount"] for c in pick(rows + [low(500, 300, county="C1", address="LOT 4")])]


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
        t = re.sub(r"\$(?:1,000|5,000) or less|under \$100\b|county value under \$1,000", "", t)   # page names and rules, not a property's amount
        assert not re.search(r"\$\d", t), p
    assert not list((REPO / "listings").glob("*.json"))     # the sample lives in Storage, never in git


def low(i, amount, **kw):
    return row(i, purchase_amount=amount, purchase_amount_kind="PUBLISHED_AMOUNT_KIND_UNSPECIFIED", **kw)


def auction(i, bid, **kw):
    return row(i, **{"source": "auction", "source_id": "fl_realauction", "purchase_amount": None, "purchase_amount_kind": None,
                     "bid": bid, "sale_date": "2026-12-20", "url_auction": "https://x.gov/a", **kw})


def test_low_amount_file_keeps_the_row_rules_and_counts_only_what_matches():
    rows = {"FL": [low(1, 1000), low(2, 1000.01), low(3, 5000), low(4, 5001), low(5, 99), low(6, 500, homestead=True),
                   low(7, 500, list_url=None), low(8, 500, source="certificate"),
                   row(9, purchase_amount=0, purchase_amount_kind="NOT_PUBLISHED", bid=0),
                   auction(10, 900), auction(11, 900, sale_date="2026-12-08")],
            "TX": [low(20, 500, state="TX", source_id=s) for s in sorted(pub.SAMPLE_EXCLUDED)]}
    d = pub.build_under(rows, TODAY, "2026-12-07T00:00:00+00:00")
    assert {c: {g: v["total"] for g, v in x.items()} for c, x in d["caps"].items()} == {
        "1000": {"amounts": 1, "bids": 1}, "5000": {"amounts": 3, "bids": 1}}
    for x in d["caps"].values():
        for v in x.values():
            for c in v["listings"]:
                assert set(c) <= PUBLIC | {"state"} and c["amount"] >= pub.MIN_AMOUNT


def test_a_bid_is_never_among_the_prices():
    kinds = list(pub.AMOUNT_LABELS)
    prices = set()
    for r in [row(i, purchase_amount=500, purchase_amount_kind=k) for i, k in enumerate(kinds)] + [auction(50, 500)]:
        x = pub.build_under({"FL": [r]}, TODAY, "n")["caps"]["1000"]
        assert x["amounts"]["total"] + x["bids"]["total"] == 1
        prices |= {c["amount_label"] for c in x["amounts"]["listings"]}
        assert all("bid" in c["amount_label"].lower() or "Minimum" in c["amount_label"] for c in x["bids"]["listings"])
    assert prices == {"Purchase price", "Estimated purchase price", "Published amount"}


def test_one_example_per_state_and_never_its_address_or_link():
    """Owner, 2026-12-08: "we giving too much before the sign up". One per state, all pages together."""
    rows = {"OK": [low(i, 300 + i * 30, state="OK", county=f"O{i % 4}") for i in range(200)],
            "MI": [low(1000 + i, 300, state="MI", county=f"M{i % 6}") for i in range(60)]
            + [auction(5000 + i, 700, state="MI", county="Wayne") for i in range(9)],
            "AZ": [low(2000, 300, state="AZ", county="Maricopa")]}
    v1, under = pub.build(rows, TODAY, "n"), pub.build_under(rows, TODAY, "n")
    public = {st: {json.dumps(c, sort_keys=True) for c in s["listings"]} for st, s in v1["states"].items()}
    assert {st: len(s["listings"]) for st, s in v1["states"].items()} == {"OK": 1, "MI": 1, "AZ": 1}
    text = json.dumps([v1, under])
    assert "TEST DR" not in text and "http" not in text
    for groups in under["caps"].values():
        for g in groups.values():
            for c in g["listings"]:
                assert json.dumps({k: v for k, v in c.items() if k != "state"}, sort_keys=True) in public[c["state"]]
    x = under["caps"]["1000"]
    assert x["amounts"]["total"] == 24 + 60 + 1 and x["bids"]["total"] == 9        # the counts stay the full counts
    assert {c["state"] for c in x["amounts"]["listings"]} == {"OK", "MI", "AZ"}


def test_a_pushed_branch_never_publishes():
    import yaml
    wf = yaml.safe_load((REPO / ".github/workflows/public-listings.yml").read_text(encoding="utf-8"))
    assert wf[True]["push"]["branches"] == ["main"]


def test_calendar_is_counts_per_county_and_day_with_the_sales_own_page():
    def a(i, **o):
        return {**auction(i, 500), "county": "Bay", "sale_date": "2099-01-05", "last_seen_at": TODAY.isoformat(), "list_url": None,
                "url_auction": "https://bay.example.gov/sale?d=1", **o}
    rows = {"FL": [a(1), a(2), a(3, sale_date="2099-01-04", county="Lake", url_auction="https://x.example.gov/1"),
                   a(4, sale_date="2099-01-04", county="Lake", url_auction="https://x.example.gov/2"),
                   a(5, county="Old", last_seen_at="2020-01-01")],
            "TX": [a(6, source_id="tx_lgbs")]}
    d = pub.build_calendar(rows, TODAY, "n")
    read = TODAY.isoformat()
    assert d == {"generated_at": "n", "sales": [
        {"date": "2099-01-04", "state": "FL", "county": "Lake", "properties": 2, "read_on": read},
        {"date": "2099-01-05", "state": "FL", "county": "Bay", "properties": 2, "read_on": read, "url": "https://bay.example.gov/sale?d=1"}]}
    for f in ("sitemap.xml", "listings/index.html", "guides/start.html"):
        assert "/listings/sale-calendar" in (REPO / f).read_text(encoding="utf-8"), f


def test_sold_prices_are_medians_per_county_and_small_counties_get_a_count_only():
    def sales(county, n):
        return [{"id": f"x{i}", "county": county, "scheduled_sale_date": f"2026-10-{i + 1:02d}", "opening_bid": 1000 + i,
                 "winning_bid": (1000 + i) * 2} for i in range(n)]
    d = pub.build_sold(sales("Bay", 10) + sales("Lake", 9), "n")
    assert (d["sales"], d["from"], d["to"]) == (19, "2026-10-01", "2026-10-10")
    assert d["counties"] == [{"county": "Bay", "sales": 10, "from": "2026-10-01", "to": "2026-10-10", "median_opening_bid": 1004,
                              "median_sold_price": 2009, "median_sold_to_opening": 2.0}]
    assert d["too_few"] == [{"county": "Lake", "sales": 9}]
    q = pub.sold_query()
    assert q["outcome"] == "eq.sold" and not re.search("case|parcel|address|bidder|url|property_id", q["select"])
    assert pub.build_sold([], "n")["counties"] == []


def test_new_this_week_is_counts_only_and_says_when_a_county_was_just_added():
    new, old = "2026-12-06T10:00:00+00:00", "2026-11-01T10:00:00+00:00"
    day = datetime.date(2026, 12, 8)
    def row(i, county, seen, **kw):
        return {**low(f"n{i}", 500, state="FL", county=county), "first_seen_at": seen, "address": "1 SECRET ST", **kw}
    rows = ([row(i, "Added", new) for i in range(6)] + [row(i, "Bay", old) for i in range(5)]
            + [row(9, "Bay", new, source="auction", sale_date="2099-01-05"), row(8, "Dade", new, source_id="tx_lgbs"), row(7, "Few", new)])
    d = pub.build_new({"FL": rows, "GA": [row(1, "X", old)]}, day, "n")
    assert d["since"] == "2026-12-01" and set(d["states"]) == {"FL"}
    fl = d["states"]["FL"]
    assert fl["total"] == 9 and fl["members_only"] == 1
    assert fl["counties"] == [{"county": "Added", "available": 6, "auctions": 0, "added": True},
                              {"county": "Bay", "available": 0, "auctions": 1}, {"county": "Few", "available": 1, "auctions": 0}]
    assert "SECRET" not in json.dumps(d) and "Dade" not in json.dumps(d)
    page = (REPO / "listings/new-this-week.html").read_text(encoding="utf-8")
    assert "New means new on TAXACQ" in page and "/listings/new-this-week" in (REPO / "sitemap.xml").read_text(encoding="utf-8")


def test_sold_prices_are_on_only_with_the_owners_decision_on_file():
    """The page is public by the owner's recorded risk acceptance, never by an invented approval."""
    import csv
    with open(REPO / "data/source_permissions.csv", encoding="utf-8", newline="") as f:
        rows = [r for r in csv.DictReader(f) if (r["source_id"], r["dataset"], r["operation"]) ==
                ("fl_realauction", "closed_results", "display")]
    assert [(r["status"], r["evidence_type"]) for r in rows] == [("OWNER_PERMISSION_REQUIRED", "INTERNAL_RISK_ACCEPTANCE")]
    assert "OWNER DECISION 2026-12-07" in rows[0]["evidence_ref"]
    assert pub.SOLD_PRICES_PUBLIC is True
    assert "Past prices do not predict a sale" in (REPO / "listings/florida-sold-prices.html").read_text(encoding="utf-8")
    for f in ("sitemap.xml", "listings/index.html", "listings/1000-or-less.html"):
        assert "florida-sold-prices" in (REPO / f).read_text(encoding="utf-8")


def test_a_run_uploads_each_good_file_and_never_reads_sales_while_they_are_off(monkeypatch):
    monkeypatch.setattr(pub, "SOLD_PRICES_PUBLIC", False)
    tables, sent = [], {}

    def read(base, table, headers, q, **kw):
        tables.append(table)
        if table == "county_source_registry":
            return [{"id": i, "source_id": f"s{i % 7}", "county": f"C{i}"} for i in range(40)]
        st = q["state"][3:]
        return ([{**low(f"{st}{i}", 500, state=st, county=f"C{i % 5}"), "purchase_path_type": "x" if i % 2 else None}
                 for i in range(80)]
                + [auction(f"h{st}{i}", 900, state=st, county=f"C{i % 5}", market=20000, sale_date="2099-01-05") for i in range(3)]
                + [{**auction("a" + st, 9000), "state": st, "sale_date": "2099-01-05", "last_seen_at": "2099-01-01"}])
    monkeypatch.setenv("SUPABASE_URL", "https://x.invalid")
    monkeypatch.setenv("SUPABASE_SERVICE_KEY", "test")
    monkeypatch.setattr(pub.rest_pages, "read_all", read)
    monkeypatch.setattr(pub, "upload", lambda base, headers, name, doc: sent.update({name: doc}) or 200)
    refreshed = []
    monkeypatch.setattr(pub, "refresh_preview", lambda base, headers: refreshed.append(base) or "refreshed (HTTP 204)")
    assert pub.main(["--dry-run"]) == 0 and not sent and not refreshed
    assert pub.main([]) == 0
    assert refreshed == ["https://x.invalid"]                                   # migration 075's snapshot, after the upload
    assert set(sent) == {"v1.json", "under-v1.json", "calendar-v1.json", "new-v1.json", "stats-v1.json", "half-v1.json"}
    assert set(tables) == {"properties", "county_source_registry"}
    states = sent["v1.json"]["states"]
    assert {k: sent["stats-v1.json"][k] for k in ("properties", "counties", "states", "with_path", "sources")} == {
        "properties": sum(v["available"] + v["auctions"] for v in states.values()), "counties": 15 * 6,               # five list counties and the auction's own, per state
        "states": 15, "with_path": 15 * 40, "sources": 40}
    assert set(sent["v1.json"]) == {"generated_at", "states"}                   # the first file keeps its shape
    assert max(len(json.dumps(d)) for d in sent.values()) < 1048576             # the bucket's size limit
    sent.clear()
    monkeypatch.setattr(pub.rest_pages, "read_all", lambda *a, **k: [])
    assert pub.main([]) == 1 and not sent                                       # a broken read replaces nothing


def test_low_amount_pages_say_what_the_amount_is_not():
    js = (REPO / "listings/listings.js").read_text(encoding="utf-8")
    assert pub.UNDER_OBJECT in js and pub.SOLD_OBJECT in js
    index = (REPO / "listings/index.html").read_text(encoding="utf-8")
    sitemap = (REPO / "sitemap.xml").read_text(encoding="utf-8")
    for cap in pub.CAPS:
        t = (REPO / f"listings/{cap}-or-less.html").read_text(encoding="utf-8")
        assert "may not be the full cost" in t and "An opening bid is not a price" in t and "See every property free" in t
        assert f'data-cap="{cap}"' in t and "cloudflareinsights" in t and f"ref=listings-under-{cap}" in t
        assert f"/listings/{cap}-or-less" in index and f"https://taxacq.com/listings/{cap}-or-less<" in sitemap


def test_the_bucket_is_written_by_the_service_role_only():
    sql = (REPO / "scripts/migrations/050_public_listings_bucket.sql").read_text(encoding="utf-8")
    assert "create policy" not in sql.lower() and "'public-listings'" in sql


def test_home_counters_count_exactly_the_rows_the_listings_page_counts():
    """The sign-in page's counters (2026-12-24) come from the same rows as v1.json, so the numbers agree everywhere."""
    by_state = {"FL": [{"id": 1, "state": "FL", "county": "Leon", "source": "laft", "purchase_path_type": "county_instructions"},
                       {"id": 2, "state": "FL", "county": "Leon", "source": "auction", "purchase_path_type": None},
                       {"id": 3, "state": "FL", "county": "Bay", "source": "laft", "purchase_path_type": None}],
                "TX": [{"id": 4, "state": "TX", "county": "Leon", "source": "auction", "purchase_path_type": "x"}]}
    s = pub.build_stats(by_state, [{"source_id": "a", "county": "Leon"}, {"source_id": "a", "county": "Leon"},
                                   {"source_id": "a", "county": "Bay"}], "2026-12-24T00:00:00+00:00")
    assert (s["properties"], s["counties"], s["states"], s["with_path"], s["sources"]) == (4, 3, 2, 2, 2)
    doc = pub.build(by_state, TODAY, "x")
    assert s["properties"] == sum(v["available"] + v["auctions"] for v in doc["states"].values())
    assert not hasattr(pub, "stats_query") and "purchase_path_type" in pub.COLUMNS


def test_the_sign_in_page_reads_the_counters_and_types_no_number():
    for page in ("index.html", "tx.html", "la.html", "mi.html"):
        html = (REPO / "public" / page).read_text(encoding="utf-8")
        box = re.search(r'<ul class="auth-stats" id="authStats"[^>]*hidden>(.*?)</ul>', html, re.S)
        assert box and not re.search(r"\d", re.sub(r"<[^>]+>", "", box.group(1))), page
        # Owner, 2026-12-24: no "Search properties" button before an account exists.
        assert "auth-cta-btn" not in html and "Search properties</a>" not in html, page
        assert "Every county tax sale list, verified, in one search." in html and "early access" not in html, page
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    # Owner, 2026-12-24: signed-out visitors see no properties and no live counts.
    # Owner, 2026-12-27: the moving cards are back; the live counts stay off.
    assert not re.search(r"^installHomeStats\(\);", app, re.M) and re.search(r"^installSignupPreview\(\);", app, re.M)


def test_under_half_counts_comparable_amounts_and_never_publishes_the_value():
    """half-v1.json (2026-12-24): an opening amount or price under half the county's own value."""
    rows = {"FL": [auction(1, 4000, market=10000),            # 40%: counted
                   auction(2, 5000, market=10000),            # exactly half: not under
                   auction(3, 400, market=900),               # county value under $1,000: left out
                   auction(4, 300, assessed=2000),            # no market, assessed is the county value: 15%
                   low(5, 200, market=10000),                 # an amount of unstated kind is never compared
                   auction(6, 900)],                          # no county value: left out
            "TX": [auction(7, 1000, state="TX", county="Bexar", market=50000)]}
    h = pub.build_half(rows, TODAY, "2026-12-24T00:00:00+00:00")
    assert (h["total"], h["counties"], h["states"]) == (3, 2, 2)
    assert all(set(c) <= PUBLIC | {"state", "pct"} for c in h["listings"])
    assert not any(k in c for c in h["listings"] for k in ("market", "assessed", "value", "address", "url"))
    assert {c["pct"] for c in h["listings"]} <= {40, 15, 2}


def test_every_counted_page_has_a_sample():
    """2026-12-24: /listings/under-half said "1,503 properties" and "a sample of 0": the one example per state was a
    low amount that was not under half. The example is now a low amount that is also under half when one exists."""
    fl = ([auction(i, 3000, county=f"C{i % 5}") for i in range(40)]                     # low, no county value
          + [auction(100 + i, 20000, county="Big", market=90000) for i in range(30)]    # under half, not low
          + [auction(200, 900, county="Small", market=10000)])                          # low and under half
    tx = ([auction(300 + i, 800, state="TX", county="Bexar") for i in range(10)]
          + [auction(400, 4000, state="TX", county="Harris", market=50000)])
    rows = {"FL": fl, "TX": tx}
    under, half = pub.build_under(rows, TODAY, "n"), pub.build_half(rows, TODAY, "n")
    assert half["total"] == 32 and half["listings"]
    # The under-half page alone may show up to 3 of a state (owner, 2026-12-24): Florida's own example first, then
    # a new county each time; Texas's Harris row is under half even though Texas's one example (Bexar) is not.
    fl_half = [c for c in half["listings"] if c["state"] == "FL"]
    assert [c["county"] for c in fl_half][0] == "Small" and len(fl_half) == pub.HALF_PER_STATE == 3
    assert {c["county"] for c in fl_half} == {"Small", "Big"}
    assert [c["county"] for c in half["listings"] if c["state"] == "TX"] == ["Harris"]
    assert all(set(c) <= PUBLIC | {"state", "pct"} for c in half["listings"])
    # Every other page keeps one per state.
    assert all(len([c for g in under["caps"][str(cap)].values() for c in g["listings"] if c["state"] == st]) <= pub.PER_STATE
               for cap in pub.CAPS for st in ("FL", "TX"))
    assert not pub.empty_samples(under, half)
    assert pub.empty_samples(under, {**half, "listings": []}) == ["/listings/under-half"]
    for cap in pub.CAPS:
        assert any(g["listings"] for g in under["caps"][str(cap)].values()), cap


def test_the_half_page_never_says_a_sample_of_zero():
    """The teaser pages (2026-12-24) say no "sample of N" at all: a page with nothing to show says so instead."""
    js = (REPO / "listings/listings.js").read_text(encoding="utf-8")
    assert "This is a sample of" not in js
    assert 'if (!doc.total || !list.length) return message("No listings under half' in js


def test_cards_carry_the_share_of_value_and_a_building_but_never_the_figures_behind_them():
    """Teaser cards (owner, 2026-12-24): the amount as a whole percent of the county's value, and whether the roll
    records a building. Never the value, the year built, the living area or the improvement value."""
    c = pub.listing(row(market=50000, year_built=1978, living_area=1200, improvement_value=40000))
    assert c["pct"] == 20 and c["building"] is True
    shown = {str(v) for v in pub.public_card(c).values()}
    assert not {"50000", "1978", "1200", "40000"} & shown
    assert "pct" not in pub.listing(row(market=5000))                      # amount above the value: no share
    assert "pct" not in pub.listing(row(market=500))                       # a county value under $1,000 is left out
    assert "pct" not in pub.listing(row(market=50000, purchase_amount_kind="PUBLISHED_AMOUNT_KIND_UNSPECIFIED"))
    assert "building" not in pub.listing(row(improvement_value=500))       # a shed-sized value is not a building


def test_sample_pages_are_minimal():
    """Owner, 2026-12-24: a headline, one line, a few cards and one sign-up button; nothing else above the button."""
    for p in (REPO / "listings").glob("*.html"):
        if p.stem in ("sale-calendar", "new-this-week", "florida-sold-prices"):
            continue
        t = p.read_text(encoding="utf-8")
        top = t[t.index('<div class="l-teaser">'):t.index('<div class="l-cta">')]
        assert top.count("<h1>") == 1 and top.count("<p ") == 2 and "<nav" not in top and "l-know" not in t, p
        assert t.count("See every property free") == 1 and "?signup=1&amp;ref=listings" in t[t.index('<div class="l-cta">'):], p
    js = (REPO / "listings/listings.js").read_text(encoding="utf-8")
    assert "var SHOW = 4;" in js and "Address, parcel, map outline and county link: free with an account" in js


def test_index_and_state_pages_get_a_building_and_a_share_when_the_state_has_them():
    """Owner, 2026-12-24: the index and a state's page show a card with a building and one with a share of the county's
    value when the data has them, even as a second card of a state. The low-amount pages keep the one example."""
    rows = {"FL": [low(i, 300 + i, county=f"C{i % 4}") for i in range(20)]                       # the low example
            + [row(100, purchase_amount=9000, county="Built", market=60000, year_built=1990)]     # building, 15%
            + [row(101, purchase_amount=9000, county="Cheap", market=900000)]}                    # 1%
    v1 = pub.build(rows, TODAY, "n")
    fl = v1["states"]["FL"]
    assert len(fl["listings"]) == 1 and "building" not in fl["listings"][0] and "pct" not in fl["listings"][0]
    assert [c["county"] for c in fl["extras"]] == ["Built"] and fl["extras"][0]["pct"] == 15     # one card covers both
    assert all(set(c) <= PUBLIC for c in fl["extras"]) and "TEST DR" not in json.dumps(v1)
    plain = pub.build({"OK": [low(i, 300, state="OK") for i in range(5)]}, TODAY, "n")
    assert plain["states"]["OK"]["extras"] == []                                                  # nothing to add
    under = pub.build_under(rows, TODAY, "n")
    assert all(c["county"] not in ("Built", "Cheap") for g in under["caps"]["5000"].values() for c in g["listings"])

