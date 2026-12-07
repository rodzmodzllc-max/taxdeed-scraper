#!/usr/bin/env python3
"""Publish the small public sample of real listings behind taxacq.com/listings/.

  python scripts/publish_public_listings.py            # read production, upload v1.json
  python scripts/publish_public_listings.py --dry-run  # read and count, upload nothing

The file goes to the public Storage bucket `public-listings` (migration 050), never to git:
this repository is public and its history is permanent, so no property record is committed.

Which rows (stricter than the signed-in app wherever the two differ):
  - Available and Auctions only; status active / available, not delisted;
  - publication decision APPROVED*, or none recorded (the app's own rule, migration 039);
  - Available rows their source confirmed in the last 7 days; auctions from two days ahead;
  - never a homestead property, never an amount under $100;
  - never a source in SAMPLE_EXCLUDED: lists whose publisher's terms are disputed stay behind sign-in.
Which fields: address, county, kind, size, the published amount under the name its source gives it, the
sale date, the official link, when it was read, and the stored public aerial image. Never an owner, case number,
coordinate, assessed value or internal id; a parcel number only where the list names the property by nothing else.
Logs carry counts only.
"""
from __future__ import annotations

import argparse
import datetime
import hashlib
import json
import os
import re
import sys
import urllib.request
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import rest_pages  # noqa: E402

BUCKET, OBJECT = "public-listings", "v1.json"
PER_STATE = 12
MIN_AMOUNT = 100
STATES = ("AZ", "CO", "FL", "LA", "MI", "MN", "MO", "OK", "PA", "SC", "TN", "TX", "WI", "WY")
# Not counted and not sampled: the app shows customers only a subset of these two.
NOT_READ = ("mi_detroit_landbank_lots", "mi_detroit_landbank_programs")
# Counted, never sampled (data/county_source_registry.csv: terms-of-service risk or rights under review).
SAMPLE_EXCLUDED = frozenset({"tx_mvba", "tx_pbfcm", "tx_govease", "tx_lgbs", "tx_realauction"})
COLUMNS = ("id", "state", "county", "source", "source_id", "address", "bid", "min_bid", "purchase_amount",
           "purchase_amount_kind", "prop_type", "land_use", "acreage", "sale_date", "homestead", "url_auction",
           "purchase_url", "list_url", "document_url", "last_seen_at", "list_as_of", "inventory_type",
           "photo_url", "photo_source", "photo_captured_year")
AMOUNT_LABELS = {
    "MINIMUM_PURCHASE_AMOUNT": "Minimum purchase amount", "OPENING_BID": "Opening bid",
    "ORIGINAL_OPENING_BID": "Original opening bid", "FIXED_PURCHASE_PRICE": "Purchase price",
    "ESTIMATED_PURCHASE_PRICE": "Estimated purchase price", "PUBLISHED_AMOUNT_KIND_UNSPECIFIED": "Published amount",
}


def query(today: datetime.date, state: str) -> dict:
    week = (today - datetime.timedelta(days=7)).isoformat()
    return {
        "select": ",".join(COLUMNS), "state": f"eq.{state}", "status": "in.(active,available)",
        "delisted_at": "is.null",
        "and": (f"(or(publication_status.is.null,publication_status.in.(APPROVED,APPROVED_GRANDFATHERED)),"
                f"or(source_id.is.null,source_id.not.in.({','.join(NOT_READ)})),"
                f"or(and(source.eq.laft,last_seen_at.gte.{week}),"
                f"and(source.eq.auction,sale_date.gte.{today.isoformat()})))"),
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
    """The public card for a row, or None when it may not or cannot be shown."""
    if r.get("homestead") or (r.get("source_id") or "") in SAMPLE_EXCLUDED or r["source"] not in ("laft", "auction"):
        return None
    address = re.sub(r"\s+", " ", str(r.get("address") or "")).strip()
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
    if https(r.get("photo_url")) and r.get("photo_source") == "usda_naip":
        out["photo"] = r["photo_url"]
        if r.get("photo_captured_year"):
            out["photo_year"] = int(r["photo_captured_year"])
    return out


def sample(rows: list[dict], today: datetime.date, n: int = PER_STATE) -> list[dict]:
    """Up to `n` cards: both lists where a state has both, spread over counties, fullest records first.
    The tie-break changes weekly, so the page rotates without flickering between two runs of one week."""
    week = "{}-{}".format(*today.isocalendar()[:2])
    soonest = (today + datetime.timedelta(days=2)).isoformat()
    by: dict[str, dict[str, list]] = {"auction": defaultdict(list), "available": defaultdict(list)}
    for r in rows:
        c = listing(r)
        if not c or (c["ledger"] == "auction" and c["sale_date"] < soonest):
            continue
        full = (4 * bool(re.match(r"[1-9]\d* ", c["address"])) + 3 * ("amount" in c) + 2 * ("photo" in c)
                + ("acres" in c))
        tie = hashlib.sha256(f"{week}:{r['id']}".encode()).hexdigest()
        by[c["ledger"]][c["county"]].append((-full, tie, c))
    queues = {}
    for ledger, counties in by.items():
        q = []
        for cards in counties.values():
            cards.sort(key=lambda x: x[:2])
            q += [(i, *card) for i, card in enumerate(cards[:n])]
        q.sort(key=lambda x: x[:3])          # every county's best card, then every county's second...
        queues[ledger] = [x[3] for x in q]
    half = n // 2
    auctions = queues["auction"][:max(half, n - len(queues["available"]))]
    return (auctions + queues["available"][:n - len(auctions)])[:n]


def build(read, today: datetime.date, now: str) -> dict:
    out = {"generated_at": now, "states": {}}
    for st in STATES:
        rows = read(query(today, st))
        out["states"][st] = {"available": sum(r["source"] == "laft" for r in rows),
                             "auctions": sum(r["source"] == "auction" for r in rows),
                             "listings": sample(rows, today)}
    return out


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args(argv)
    base, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_SERVICE_KEY"]
    headers = {"apikey": key, "Authorization": f"Bearer {key}", "Accept": "application/json"}
    now = datetime.datetime.now(datetime.timezone.utc)
    doc = build(lambda q: rest_pages.read_all(base, "properties", headers, q, patient=True),
                now.date(), now.isoformat(timespec="seconds"))
    for st, s in doc["states"].items():
        print(f"{st}: {s['available']} available, {s['auctions']} auctions, {len(s['listings'])} shown")
    shown = sum(len(s["listings"]) for s in doc["states"].values())
    if shown < 40:      # a broken read never replaces the last good file
        print(f"::error::only {shown} listings to show; the published file is left as it was")
        return 1
    if args.dry_run:
        return 0
    req = urllib.request.Request(
        f"{base}/storage/v1/object/{BUCKET}/{OBJECT}", method="POST",
        data=json.dumps(doc, ensure_ascii=False, separators=(",", ":")).encode(),
        headers={**headers, "Content-Type": "application/json", "x-upsert": "true", "cache-control": "max-age=600"})
    with urllib.request.urlopen(req, timeout=60) as res:
        print(f"uploaded {OBJECT}: HTTP {res.status}, {shown} listings")
    return 0


if __name__ == "__main__":
    sys.exit(main())
