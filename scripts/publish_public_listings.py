#!/usr/bin/env python3
"""Publish the small public files behind taxacq.com/listings/.

  python scripts/publish_public_listings.py            # read production, upload the files
  python scripts/publish_public_listings.py --dry-run  # read and count, upload nothing

The files go to the public Storage bucket `public-listings` (migration 050), never to git:
this repository is public and its history is permanent, so no property record is committed.

Which rows (stricter than the signed-in app wherever the two differ):
  - Available and Auctions only; status active / available, not delisted;
  - publication decision APPROVED*, or none recorded (the app's own rule, migration 039);
  - Available rows their source confirmed in the last 7 days; auctions from two days ahead;
  - never a homestead property, never an amount under $100;
  - never a source in SAMPLE_EXCLUDED: lists whose publisher's terms are disputed stay behind sign-in.
Which fields: county, kind, size, the published amount under the name its source gives it, the
sale date, when it was read, and the stored public aerial image. Never an address, parcel
number, official link (a free account opens those), owner, case number, coordinate, assessed value or internal id.

Four files, so a page still open on an older one keeps working:
  v1.json        the sample per state, at most PER_STATE properties;
  under-v1.json  "listed at $1,000 / $5,000 or less": how many match, and which of the v1.json properties do.
                 Opening bids and minimums are a separate group, because neither is a price;
  fl-sold-prices-v1.json  Florida opening bid and sold price per county, medians only, never a single sale.
                 see SOLD_PRICES_PUBLIC.
  new-v1.json    what is new in the last 7 days: counts per state and county. No property.
  calendar-v1.json  upcoming sale days: state, county, date, how many properties and the sale's official page. No property.
  stats-v1.json  the home page counters (2026-12-24): properties, counties and states a customer can see today, how many
                 of them have a verified way to buy, and how many official county sources were read in the last 3 days.
                 Counts only. See stats_query() / build_stats().
  After the upload, refresh_preview() rebuilds the signed-out county preview snapshot (migration 075).
  half-v1.json   "under half the county's value" (2026-12-24): how many listings have an opening amount or price under
                 half the county's own value (never a county value under $1,000), and which of the v1.json properties do,
                 each with its share as a whole percent. The county value itself is never published. See build_half().
Logs carry counts only.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import re
import statistics
import sys
import urllib.error
import urllib.request
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import remnant_rule  # noqa: E402
import rest_pages  # noqa: E402

BUCKET, OBJECT = "public-listings", "v1.json"
PER_STATE = 1       # owner, 2026-12-08 ("we giving too much before the sign up"): one example per state, all pages together
MEMBERS_ONLY = ("address", "url")      # never in a public file: they are what a free account opens
MIN_SHOWN = 8
MIN_AMOUNT = 100
STATES = ("AL", "AZ", "CO", "FL", "LA", "MI", "MN", "MO", "OK", "PA", "SC", "TN", "TX", "WI", "WY")
# Not counted and not sampled: the app shows customers only a subset of these two.
NOT_READ = ("mi_detroit_landbank_lots", "mi_detroit_landbank_programs")
# Auction rows the county keeps listing after their bid-due date and still sells by written offer
# (mirrors harvesters/governance/inventory_status.py LISTED_AFTER_DUE_SOURCE_IDS; tests keep the two equal).
# Published while their source re-read them in the last 7 days, never as an upcoming sale day.
LISTED_AFTER_DUE = frozenset({"wi_dane_tax_deed_auction"})
# Counted, never sampled (data/county_source_registry.csv: terms-of-service risk or rights under review).
SAMPLE_EXCLUDED = frozenset({"tx_mvba", "tx_pbfcm", "tx_govease", "tx_lgbs", "tx_realauction"})
COLUMNS = ("id", "state", "county", "source", "source_id", "address", "bid", "min_bid", "purchase_amount",
           "purchase_amount_kind", "prop_type", "land_use", "acreage", "sale_date", "homestead", "url_auction",
           "purchase_url", "list_url", "document_url", "last_seen_at", "list_as_of", "inventory_type",
           "photo_url", "photo_source", "photo_captured_year", "purchase_path_type", "assessed")
# Read to leave out small strips and easements (remnant_rule.py); only a yes/no "building on record" and a whole
# percent of the county's value ever reach a card (has_building(), value_pct()), never a figure from these columns.
REMNANT_COLUMNS = ("legal_desc", "dor_use_code", "lot_sqft", "year_built", "living_area", "bedrooms",
                   "improvement_value", "market", "land_value")
# Read only to count what is new (build_new); never put on a card.
NEW_COLUMNS = ("first_seen_at",)
AMOUNT_LABELS = {
    "MINIMUM_PURCHASE_AMOUNT": "Minimum purchase amount", "OPENING_BID": "Opening bid",
    "ORIGINAL_OPENING_BID": "Original opening bid", "FIXED_PURCHASE_PRICE": "Purchase price",
    "ESTIMATED_PURCHASE_PRICE": "Estimated purchase price", "PUBLISHED_AMOUNT_KIND_UNSPECIFIED": "Published amount",
}

UNDER_OBJECT = "under-v1.json"
CAPS = (1000, 5000)
NOT_A_PRICE = frozenset({"Opening bid", "Original opening bid", "Minimum bid", "Minimum purchase amount"})

# Florida sold prices: ON by the owner's decision of 2026-12-07, recorded in data/source_permissions.csv
# (fl_realauction closed_results, display) as a risk acceptance. No legal review was done and the vendor gave no
# permission; the same record names the terms on file. County medians only, never a single sale.
# False = nothing is read or uploaded, no page, link or sitemap entry.
SOLD_PRICES_PUBLIC = True
SOLD_OBJECT = "fl-sold-prices-v1.json"
CALENDAR_OBJECT = "calendar-v1.json"
NEW_OBJECT = "new-v1.json"
STATS_OBJECT = "stats-v1.json"
HALF_OBJECT = "half-v1.json"
HALF_SHARE = 0.5
# The under-half page only (owner, 2026-12-24: the page the ads point to; one example per state left it with one card):
# up to 3 properties of a state there. Every other page keeps PER_STATE.
HALF_PER_STATE = 3
# The listings index and a state's page: up to 2 more cards of a state, so a building and a share of value show (extras()).
MAX_EXTRAS = 2
HALF_MIN_VALUE = 1000                # a placeholder roll value under $1,000 would make anything look "under half"
# An amount of unstated kind is never compared with a value (the app's spreadApplies() rule).
HALF_UNCOMPARABLE = frozenset({"Published amount"})
STATS_SOURCE_DAYS = 3                # "checked daily": a source counts when it was read successfully this recently
NEW_DAYS = 7
MIN_SALES = 10                      # a county with fewer sales gets its count only, no statistic


def query(today: datetime.date, state: str) -> dict:
    week = (today - datetime.timedelta(days=7)).isoformat()
    return {
        "select": ",".join(COLUMNS + REMNANT_COLUMNS + NEW_COLUMNS), "state": f"eq.{state}", "status": "in.(active,available)",
        "delisted_at": "is.null",
        "and": (f"(or(publication_status.is.null,publication_status.in.(APPROVED,APPROVED_GRANDFATHERED)),"
                f"or(source_id.is.null,source_id.not.in.({','.join(NOT_READ)})),"
                f"or(and(source.eq.laft,last_seen_at.gte.{week}),"
                f"and(source.eq.auction,sale_date.gte.{today.isoformat()}),"
                f"and(source.eq.auction,source_id.in.({','.join(sorted(LISTED_AFTER_DUE))}),last_seen_at.gte.{week})))"),
    }


def https(u) -> str | None:
    u = str(u or "").strip()
    return u if re.match(r"^https://[A-Za-z0-9.-]+\.[A-Za-z]{2,}(?:[/?#]|$)", u) else None


def official_link(r: dict) -> str | None:
    """The property's own official page when the source has one, else the list it is on."""
    links = [https(r.get(k)) for k in ("purchase_url", "url_auction")]
    for u in links:
        if u and "/property/" in u:
            return u
    if r["source"] == "auction":
        return links[1] or https(r.get("list_url")) or https(r.get("document_url"))
    return https(r.get("list_url")) or links[1] or https(r.get("document_url")) or links[0]


def amount(r: dict) -> tuple[float | None, str]:
    kind = r.get("purchase_amount_kind")
    if r["source"] == "laft" and kind:
        v = float(r.get("purchase_amount") or 0)
        return (v, AMOUNT_LABELS[kind]) if v > 0 and kind in AMOUNT_LABELS else (None, "")
    if float(r.get("purchase_amount") or 0) > 0:
        return float(r["purchase_amount"]), AMOUNT_LABELS.get(kind, "Published amount")
    v = float(r.get("min_bid") or 0) or float(r.get("bid") or 0)
    return (v, "Minimum bid" if float(r.get("min_bid") or 0) else "Opening bid") if v > 0 else (None, "")


def kind_text(r: dict) -> str:
    for k in ("prop_type", "land_use"):
        t = re.sub(r"\s+", " ", str(r.get(k) or "")).strip()
        if 3 <= len(t) <= 40 and len(re.findall(r"[A-Za-z]", t)) >= 3:
            return t
    return ""


def listing(r: dict) -> dict | None:
    """The card for a row (public_card() is what leaves this script), or None when it may not or cannot be shown."""
    if r.get("homestead") or (r.get("source_id") or "") in SAMPLE_EXCLUDED or r["source"] not in ("laft", "auction"):
        return None
    address = re.sub(r"\s+", " ", str(r.get("address") or "")).strip()
    address = re.sub(r"(?:,? [A-Z]{2})? 0+$", "", address)   # "..., TX 00000": the source has no ZIP code
    address = re.sub(r"^0+ (?=[A-Za-z])", "", address)      # "0000000 Pine St": the source has no house number
    link = official_link(r)
    if not link or not (4 <= len(address) <= 90) or not r.get("county"):
        return None
    value, label = amount(r)
    if value is not None and value < MIN_AMOUNT:
        return None
    out = {"ledger": "auction" if r["source"] == "auction" else "available", "county": r["county"],
           "address": address, "url": link}
    if value is not None:
        out["amount"], out["amount_label"] = round(value, 2), label
    if r["source"] == "auction":
        out["sale_date"] = str(r["sale_date"])[:10]
    if kind_text(r):
        out["kind"] = kind_text(r)
    if float(r.get("acreage") or 0) >= 0.01:
        out["acres"] = round(float(r["acreage"]), 2)
    if r.get("last_seen_at"):
        out["read_on"] = str(r["last_seen_at"])[:10]
    if r.get("list_as_of"):
        out["list_as_of"] = str(r["list_as_of"])[:10]
    if r.get("inventory_type") == "ADJUDICATED_PROPERTY":
        out["dated_list"] = True            # never called available now (owner, 2026-09-30)
    pct = half_pct(r, out)
    if pct is not None:
        out["_half_pct"] = pct          # private: build_half() and sample() only; public_card() drops it
    share = value_pct(r, out)
    if share is not None:
        out["pct"] = share              # the amount as a whole percent of the county's value; the value is never sent
    if has_building(r):
        out["building"] = True          # the tax roll records a building (teaser cards, 2026-12-24)
    if https(r.get("photo_url")) and r.get("photo_source") == "usda_naip":
        out["photo"] = r["photo_url"]
        if r.get("photo_captured_year"):
            out["photo_year"] = int(r["photo_captured_year"])
    return out


def public_card(c: dict) -> dict:
    return {k: v for k, v in c.items() if k not in MEMBERS_ONLY and not k.startswith("_")}


def is_bid(c: dict) -> bool:
    return c["ledger"] == "auction" or c["amount_label"] in NOT_A_PRICE


def candidates(rows: list[dict], today: datetime.date, with_rows: bool = False) -> list:
    """Every card that may be shown, best first: each county's fullest record, then each county's second...
    The tie-break changes weekly, so the page rotates without flickering between two runs of one week.
    with_rows: (card, row) pairs, for a count that needs a column the card never carries (build_half)."""
    week = "{}-{}".format(*today.isocalendar()[:2])
    soonest = (today + datetime.timedelta(days=2)).isoformat()
    counties: dict[tuple, list] = defaultdict(list)
    for r in rows:
        c = listing(r)
        if not c or (c["ledger"] == "auction" and c["sale_date"] < soonest):
            continue
        full = (4 * bool(re.match(r"[1-9]\d* ", c["address"])) + 3 * ("amount" in c) + 2 * ("photo" in c)
                + ("acres" in c))
        tie = hashlib.sha256(f"{week}:{r['id']}".encode()).hexdigest()
        counties[c["ledger"], c["county"]].append((-full, tie, c, r))
    ranked = []
    for cards in counties.values():
        cards.sort(key=lambda x: x[:2])
        ranked += [(i, *card) for i, card in enumerate(cards)]
    ranked.sort(key=lambda x: x[:3])
    return [(x[3], x[4]) for x in ranked] if with_rows else [x[3] for x in ranked]


def sample(cards: list[dict], n: int = PER_STATE) -> list[dict]:
    """The only `n` properties of a state a visitor with no account can see, on any page. One low published amount
    when the state has one (the low-amount pages draw from these same cards), both lists where it has both, and a
    new county each time when there is one."""
    picked: list[dict] = []

    def take(fits) -> bool:
        if len(picked) >= n:
            return False
        left = [c for c in cards if fits(c) and not any(c is p for p in picked)]
        used = {p["county"] for p in picked}
        best = next((c for c in left if c["county"] not in used), left[0] if left else None)
        if best:
            picked.append(best)
        return best is not None

    # The lowest cap first, and within it a card that is also under half the county's value when there is one, so
    # the one example also serves /listings/under-half (2026-12-24: 1,503 counted there, sample of 0).
    any(take(lambda c: "amount" in c and c["amount"] <= cap and is_bid(c) == bid and (half <= ("_half_pct" in c)))
        for cap in CAPS for half in (True, False) for bid in (False, True))
    take(lambda c: "_half_pct" in c)
    for ledger in ("auction", "available"):
        if not any(p["ledger"] == ledger for p in picked):
            take(lambda c: c["ledger"] == ledger)
    while take(lambda c: c["ledger"] == "available") or take(lambda c: True):
        pass
    return sorted(picked, key=lambda c: c["ledger"] != "auction")


def read_rows(read, today: datetime.date) -> dict[str, list[dict]]:
    """Small strips and easements are never counted or shown (owner, 2026-12-10; remnant_rule.py)."""
    return {st: [r for r in read(query(today, st)) if not remnant_rule.is_remnant(r)] for st in STATES}


def build_under(rows_by_state: dict[str, list[dict]], today: datetime.date, now: str) -> dict:
    """How many listings have a published amount at or under each cap, and which of the state samples are among them."""
    out = {"generated_at": now, "caps": {str(cap): {g: {"total": 0, "counties": set(), "listings": []}
                                                    for g in ("amounts", "bids")} for cap in CAPS}}
    for st, rows in rows_by_state.items():
        cards = candidates(rows, today)
        public = sample(cards)
        for c in cards:
            for cap in CAPS:
                if "amount" not in c or c["amount"] > cap:
                    continue
                g = out["caps"][str(cap)]["bids" if is_bid(c) else "amounts"]
                g["total"] += 1
                g["counties"].add((st, c["county"]))
                if any(c is p for p in public):
                    g["listings"].append({"state": st, **public_card(c)})
    for groups in out["caps"].values():
        for g in groups.values():
            g["counties"] = len(g["counties"])
    return out


def county_value(r: dict) -> float:
    """The county's own value, as the app reads it (marketOf): market, else assessed."""
    return float(r.get("market") or 0) or float(r.get("assessed") or 0)


def half_pct(r: dict, card: dict) -> int | None:
    """The card's amount as a whole percent of the county's own value, when it is under half; else None.
    Never for a county value under HALF_MIN_VALUE or an amount whose kind cannot be compared."""
    if "amount" not in card or card["amount_label"] in HALF_UNCOMPARABLE:
        return None
    value = county_value(r)
    if value < HALF_MIN_VALUE or card["amount"] >= HALF_SHARE * value:
        return None
    return max(1, round(100 * card["amount"] / value))


def value_pct(r: dict, card: dict) -> int | None:
    """The card's amount as a whole percent of the county's own value, when it is below that value; else None.
    Same comparability rules as half_pct(): never for an amount of unstated kind or a county value under HALF_MIN_VALUE."""
    if "amount" not in card or card["amount_label"] in HALF_UNCOMPARABLE:
        return None
    value = county_value(r)
    if value < HALF_MIN_VALUE or card["amount"] >= value:
        return None
    return max(1, round(100 * card["amount"] / value))


def has_building(r: dict) -> bool:
    """The tax roll records a building: a year built, a living area, bedrooms, or an improvement value of $1,000+."""
    return (any(float(r.get(k) or 0) > 0 for k in ("year_built", "living_area", "bedrooms"))
            or float(r.get("improvement_value") or 0) >= 1000)


def build_half(rows_by_state: dict[str, list[dict]], today: datetime.date, now: str) -> dict:
    """How many listings open (or are priced) at under half the county's own value, and up to HALF_PER_STATE of each state.
    Counted over the same cards as every other public page; the share is a whole percent, the value is never sent."""
    out = {"generated_at": now, "share": HALF_SHARE, "min_value": HALF_MIN_VALUE, "total": 0, "listings": []}
    counties, states = set(), set()
    for st, rows in rows_by_state.items():
        cards = candidates(rows, today)
        public = sample(cards)
        half = [c for c in cards if "_half_pct" in c]
        # The state's own example first, then other matches, a new county each time while there is one (candidates()
        # ranks each county's best card before any county's second).
        shown = [c for c in half if any(c is p for p in public)]
        for c in half:
            if len(shown) >= HALF_PER_STATE:
                break
            if not any(c is s for s in shown):
                shown.append(c)
        for c in half:
            out["total"] += 1
            counties.add((st, c["county"]))
            states.add(st)
        out["listings"] += [{"state": st, **public_card(c), "pct": c["_half_pct"]} for c in shown]
    out["counties"], out["states"] = len(counties), len(states)
    return out


def empty_samples(under: dict, half: dict) -> list[str]:
    """Pages whose headline counts properties but which have none to show: the run fails so it is seen
    (2026-12-24: /listings/under-half said 1,503 and "a sample of 0")."""
    out = [f"/listings/{cap}-or-less" for cap, groups in under["caps"].items()
           if sum(g["total"] for g in groups.values()) and not any(g["listings"] for g in groups.values())]
    return out + (["/listings/under-half"] if half["total"] and not half["listings"] else [])


def build_calendar(rows_by_state: dict[str, list[dict]], today: datetime.date, now: str) -> dict:
    """One line per county and sale day, from auctions their source confirmed in the last 7 days. Counts, never a property."""
    week = (today - datetime.timedelta(days=7)).isoformat()
    by: dict[tuple, list] = defaultdict(list)
    for st, rows in rows_by_state.items():
        for r in rows:
            if (r["source"] == "auction" and r.get("county") and r.get("sale_date") and (r.get("source_id") or "") not in SAMPLE_EXCLUDED
                    and str(r["sale_date"])[:10] >= today.isoformat()      # a LISTED_AFTER_DUE row past its bid date is no sale day
                    and str(r.get("last_seen_at") or "")[:10] >= week):
                by[(str(r["sale_date"])[:10], st, r["county"])].append(r)
    sales = []
    for (date, st, county), rows in sorted(by.items()):
        sale = {"date": date, "state": st, "county": county, "properties": len(rows),
                "read_on": max(str(r["last_seen_at"])[:10] for r in rows)}
        links = {https(r.get("list_url")) or https(r.get("url_auction")) for r in rows}
        if len(links) == 1 and None not in links:       # the sale's own page, never one property's
            sale["url"] = links.pop()
        sales.append(sale)
    return {"generated_at": now, "sales": sales}


def build_new(rows_by_state: dict[str, list[dict]], today: datetime.date, now: str) -> dict:
    """What TAXACQ first saw in the last NEW_DAYS days, counted per state and county: never a property.
    A county whose whole list is that new was only just added here, and says so (`added`): its properties
    are new on TAXACQ, not new at the county. Counties of a SAMPLE_EXCLUDED source are counted in the state
    total and not named, as on the other public pages."""
    since = (today - datetime.timedelta(days=NEW_DAYS)).isoformat()
    states = {}
    for st, rows in rows_by_state.items():
        by: dict[str, dict] = defaultdict(lambda: {"available": 0, "auctions": 0, "all": 0})
        total = hidden = 0
        for r in rows:
            if r["source"] not in ("laft", "auction") or not r.get("county"):
                continue
            named = (r.get("source_id") or "") not in SAMPLE_EXCLUDED
            fresh = str(r.get("first_seen_at") or "")[:10] >= since
            if named:
                by[r["county"]]["all"] += 1
            if not fresh:
                continue
            total += 1
            if named:
                by[r["county"]]["available" if r["source"] == "laft" else "auctions"] += 1
            else:
                hidden += 1
        counties = []
        for c, v in by.items():
            n = v["available"] + v["auctions"]
            if n:
                counties.append({"county": c, "available": v["available"], "auctions": v["auctions"],
                                 **({"added": True} if n == v["all"] and n >= 5 else {})})
        if total:
            counties.sort(key=lambda c: (-(c["available"] + c["auctions"]), c["county"]))
            states[st] = {"total": total, "members_only": hidden, "counties": counties}
    return {"generated_at": now, "since": since, "states": states}


def sources_query(today: datetime.date) -> dict:
    since = (today - datetime.timedelta(days=STATS_SOURCE_DAYS)).isoformat()
    return {"select": "id,source_id,county", "verification_status": "eq.PRODUCTION_VERIFIED",
            "publication_status": "in.(APPROVED,APPROVED_GRANDFATHERED)", "last_success_at": f"gte.{since}"}


def build_stats(rows_by_state: dict[str, list[dict]], sources: list[dict], now: str) -> dict:
    """The three home page counters and the sources line, counted over exactly the rows the listings page counts
    (read_rows: the same query, the same strips and easements left out), so every number on the site agrees:
    `properties` is the sum of every state's available + auctions in v1.json. A county is a (state, county) pair."""
    rows = [r for rs in rows_by_state.values() for r in rs if r["source"] in ("laft", "auction")]
    return {"generated_at": now, "properties": len(rows),
            "counties": len({(r["state"], r["county"]) for r in rows if r.get("county")}),
            "states": len({r["state"] for r in rows}),
            "with_path": sum(bool(r.get("purchase_path_type")) for r in rows),
            "sources": len({(s.get("source_id"), s.get("county")) for s in sources}),
            "source_days": STATS_SOURCE_DAYS}


def sold_query() -> dict:
    """Only a sale the auction site itself reported as sold, with both figures. No case, parcel, link or buyer is read."""
    return {"select": "id,county,scheduled_sale_date,opening_bid,winning_bid", "state": "eq.FL", "source": "eq.auction",
            "outcome": "eq.sold", "opening_bid": "gt.0", "winning_bid": "gt.0"}


def build_sold(rows: list[dict], now: str) -> dict:
    by = defaultdict(list)
    for r in rows:
        by[r["county"]].append((str(r["scheduled_sale_date"])[:10], float(r["opening_bid"]), float(r["winning_bid"])))
    days = sorted(s[0] for v in by.values() for s in v)
    out = {"generated_at": now, "state": "FL", "sales": len(days), "min_sales": MIN_SALES,
           "from": days[0] if days else None, "to": days[-1] if days else None, "counties": [], "too_few": []}
    for county, v in sorted(by.items()):
        if len(v) < MIN_SALES:
            out["too_few"].append({"county": county, "sales": len(v)})
            continue
        out["counties"].append({
            "county": county, "sales": len(v), "from": min(v)[0], "to": max(v)[0],
            "median_opening_bid": round(statistics.median(s[1] for s in v)),
            "median_sold_price": round(statistics.median(s[2] for s in v)),
            "median_sold_to_opening": round(statistics.median(s[2] / s[1] for s in v), 1)})
    return out


def extras(cards: list[dict], public: list[dict]) -> list[dict]:
    """For the listings index and the state's own page only (owner, 2026-12-24): a card with a building on record and a
    card with a share of the county's value, when the state has them and its one example shows neither. At most
    MAX_EXTRAS; never the example itself. Every other page keeps the one example."""
    out: list[dict] = []
    for fits, key in ((lambda c: c.get("building"), lambda c: ("pct" not in c, c.get("pct", 0))),
                      (lambda c: "pct" in c, lambda c: (0, c["pct"]))):
        if any(fits(c) for c in public + out):
            continue
        left = sorted((c for c in cards if fits(c) and not any(c is p for p in public)), key=key)
        if left and len(out) < MAX_EXTRAS:
            out.append(left[0])
    return out


def build(rows_by_state: dict[str, list[dict]], today: datetime.date, now: str) -> dict:
    out = {"generated_at": now, "states": {}}
    for st, rows in rows_by_state.items():
        cards = candidates(rows, today)
        public = sample(cards)
        out["states"][st] = {"available": sum(r["source"] == "laft" for r in rows),
                             "auctions": sum(r["source"] == "auction" for r in rows),
                             "listings": [public_card(c) for c in public],
                             "extras": [public_card(c) for c in extras(cards, public)]}
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    base, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"}
    now = datetime.datetime.now(datetime.timezone.utc)
    stamp = now.isoformat(timespec="seconds")
    rows = read_rows(lambda q: rest_pages.read_all(base, "properties", headers, q, patient=True), now.date())
    doc = build(rows, now.date(), stamp)
    for st, s in doc["states"].items():
        print(f"{st}: {s['available']} available, {s['auctions']} auctions, {len(s['listings'])} shown")
    shown = sum(len(s["listings"]) for s in doc["states"].values())
    if shown < MIN_SHOWN:      # a broken read never replaces the last good file
        print(f"::error::only {shown} listings to show; the published file is left as it was")
        return 1
    files = {OBJECT: doc}
    under = build_under(rows, now.date(), stamp)
    for cap, groups in under["caps"].items():
        print(f"${cap} or less: " + ", ".join(f"{g} {v['total']} in {v['counties']} counties, {len(v['listings'])} shown"
                                              for g, v in groups.items()))
    ok = sum(v["total"] for v in under["caps"][str(max(CAPS))].values()) >= 10
    if ok:
        files[UNDER_OBJECT] = under
    else:
        print(f"::error::too few low-amount listings; {UNDER_OBJECT} is left as it was")
    half = build_half(rows, now.date(), stamp)
    print(f"under half the county value: {half['total']} in {half['counties']} counties, {len(half['listings'])} shown")
    if half["total"] >= 10:
        files[HALF_OBJECT] = half
    else:                                # a broken read never replaces the last good file
        ok = False
        print(f"::error::too few listings under half the county value; {HALF_OBJECT} is left as it was")
    for page in empty_samples(under, half):
        ok = False
        print(f"::error::{page} counts properties but has none to show")
    cal = build_calendar(rows, now.date(), stamp)
    print(f"calendar: {len(cal['sales'])} sale days in {len({(s['state'], s['county']) for s in cal['sales']})} counties")
    if cal["sales"]:
        files[CALENDAR_OBJECT] = cal
    else:
        ok = False
        print(f"::error::no upcoming sale; {CALENDAR_OBJECT} is left as it was")
    new = build_new(rows, now.date(), stamp)
    print(f"new in {NEW_DAYS} days: " + ", ".join(f"{st} {s['total']}" for st, s in new["states"].items()))
    files[NEW_OBJECT] = new              # an empty week is a true answer, not an error
    stats = build_stats(rows, rest_pages.read_all(base, "county_source_registry", headers, sources_query(now.date()), patient=True),
                        stamp)
    print("home counters: " + ", ".join(f"{k} {stats[k]}" for k in ("properties", "counties", "states", "with_path", "sources")))
    if stats["properties"] >= 1000 and stats["counties"] >= 10:
        files[STATS_OBJECT] = stats
    else:                                # a broken read never replaces the last good counters
        ok = False
        print(f"::error::too few properties for the home counters; {STATS_OBJECT} is left as it was")
    if SOLD_PRICES_PUBLIC:
        sold = build_sold(rest_pages.read_all(base, "auction_events", headers, sold_query(), patient=True), stamp)
        print(f"FL sold prices: {sold['sales']} sales, {len(sold['counties'])} counties with statistics")
        if sold["counties"]:
            files[SOLD_OBJECT] = sold
        else:
            ok = False
            print(f"::error::no county has enough sales; {SOLD_OBJECT} is left as it was")
    if not args.dry_run:
        for name, body in files.items():
            print(f"uploaded {name}: HTTP {upload(base, headers, name, body)}")
        print(f"signed-out county preview: {refresh_preview(base, headers)}")
    return 0 if ok else 1


def refresh_preview(base: str, headers: dict) -> str:
    """Rebuild the signed-out county preview snapshot (migration 075's public_preview_rows).
    Never fails the run: before 075 is applied the function does not exist, and a failed
    refresh only leaves the previous snapshot (whose time rules are re-applied at read time)."""
    req = urllib.request.Request(f"{base}/rest/v1/rpc/refresh_public_preview", method="POST", data=b"{}",
                                 headers={**headers, "Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=180) as res:
            return f"refreshed (HTTP {res.status})"
    except urllib.error.HTTPError as e:
        return "not set up yet (migration 075 not applied)" if e.code == 404 else f"left as it was (HTTP {e.code})"
    except Exception as e:  # noqa: BLE001 - a network failure leaves the last snapshot
        return f"left as it was ({type(e).__name__})"


def upload(base: str, headers: dict, name: str, doc: dict) -> int:
    req = urllib.request.Request(
        f"{base}/storage/v1/object/{BUCKET}/{name}", method="POST",
        data=json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode(),
        headers={**headers, "Content-Type": "application/json", "x-upsert": "true", "cache-control": "max-age=600"})
    with urllib.request.urlopen(req, timeout=60) as res:
        return res.status


if __name__ == "__main__":
    sys.exit(main())
