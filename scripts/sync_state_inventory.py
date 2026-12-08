#!/usr/bin/env python3
"""Sync one activated state's adapter records into public.properties
(state-expansion sprint, 2026-09-30).

    python3 scripts/sync_state_inventory.py --state LA                 # live (SUPABASE_URL + SUPABASE_SERVICE_KEY)
    python3 scripts/sync_state_inventory.py --state LA --dry-run       # plan only, no request

Reads the rows `scripts/harvest_state_inventory.py` wrote with
`OtcRecord.to_properties_row()` (out/<state>_properties_rows.json - private,
never uploaded unencrypted) and upserts them on the table's own identity
(state, source, county, case_no). It refuses, before any request, unless:

  * the state is ACTIVATED (harvesters/governance/states.py);
  * the source is a PRODUCTION_VERIFIED registry row of that state with a
    runnable governance status;
  * the harvester's status file says the unit was read COMPLETE or
    INCOMPLETE (a FAILED / EMPTY / missing read syncs nothing - absence is
    for scripts/laft_lifecycle.py to judge, never this script).

Each row is stamped with the registry's publication decision
(publication_status - the frontend withholds anything not APPROVED*), its
ledger (ledger_type 'buy' for the AVAILABLE ledger) and harvester_source =
the source id. Public log discipline: counts only, never a row value.
"""
from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(REPO))
from harvesters.governance import states  # noqa: E402
from harvesters.governance.county_source_registry import RUNNABLE_GOVERNANCE, load_registry  # noqa: E402
from harvesters.governance.publication import PUBLISHABLE_STATUSES, effective_publication  # noqa: E402
from harvesters.ledgers import ledger_for_row, ledgers_for_source_id  # noqa: E402
from harvesters.ledgers import health as LH  # noqa: E402
from harvesters.ledgers import records as LR  # noqa: E402
from harvesters.otc.adapters.expansion import SOURCES as EXPANSION_SOURCES  # noqa: E402
from harvesters.governance.inventory_status import LISTED_AFTER_DUE_SOURCE_IDS  # noqa: E402
sys.path.insert(1, str(Path(__file__).resolve().parent))
from source_publication import collectable  # noqa: E402
sys.path.insert(0, str(HERE))
import field_provenance as FP  # noqa: E402
import laft_lifecycle as LL  # noqa: E402
import laft_status as LS  # noqa: E402
import rest_pages as RP  # noqa: E402
import write_diff as WD  # noqa: E402

REGISTRY = REPO / "data" / "county_source_registry.csv"
OUT = REPO / "out"
USER_AGENT = "taxdeed-scraper state-inventory-sync (+https://github.com/rodzmodzllc-max/taxdeed-scraper)"
BATCH = 200   # 2026-10-26: was 500; one 500-row Michigan batch crossed the 8 s statement timeout (run 374)
LEDGER_TYPE_FOR_SOURCE = {"laft": "buy", "auction": "auctions", "certificate": "lien"}
OBSERVED = frozenset({"COMPLETE", "INCOMPLETE"})


def _read_headers(key: str) -> dict:
    return {"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": USER_AGENT}


# Columns a county list can supply, recorded in field_provenance as
# source `county_list` (rank 2) so the statewide enrichment factory never
# overwrites them and a reader can tell list values from enriched ones.
LIST_FIELDS = ("parcel", "owner_name", "address", "legal_desc", "assessed", "market", "taxable_value", "land_value",
               "improvement_value", "acreage", "land_use", "tax_year", "latitude", "longitude", "certificate_no",
               "min_bid", "purchase_amount", "sale_date", "result_amount", "result_date",
               # 2026-10-27: published lot / building facts (ePropertyPlus tenants)
               "lot_sqft", "year_built", "living_area")
PLACEHOLDER_PREFIXES = ("Parcel ", "Case ")


NEVER_NULL_PATH_KEYS = ("purchase_url", "purchase_url_kind")

# ---------------------------------------------------------------------------
# Acquisition-evidence persistence (2026-10-05)
# ---------------------------------------------------------------------------
# PostgREST's merge-duplicates upsert REPLACES a jsonb column. A row carries
# the adapter's own otc_provenance (layer, identifier, coordinates ...), while
# the verified acquisition record - steps, office, contacts, form, evidence
# page - is written by the laft lifecycle / purchase-path engine into the SAME
# column. Sending the adapter's dict as-is erased that record: on 2026-10-04
# 3,500 East Baton Rouge rows kept purchase_path_type but lost the record.
# The sync now merges into the stored dict (stored_rows) and keeps verified
# evidence unless this read carries equal-or-richer evidence for the same
# path type. The group below moves together - never key by key, so evidence
# from two observations is never spliced into one record.
ACQUISITION_KEYS = ("acquisition", "purchase_evidence_url", "purchase_evidence_type", "purchase_evidence_title",
                    "purchase_instructions", "purchase_path_observed_on")
PATH_COLUMNS = ("purchase_path_type", "purchase_path_scope", "purchase_path_evidence", "purchase_path_observed_on",
                "purchase_url", "purchase_url_kind")
_CONTACT_KEYS = ("phone", "email", "address", "mailing_address", "application_url", "office", "payment")


def acquisition_strength(prov) -> tuple:
    """How much VERIFIED acquisition evidence an otc_provenance dict carries:
    (complete record, published steps + contact fields, has an evidence
    page). () when it carries none. Only what the source published counts."""
    if not isinstance(prov, dict):
        return ()
    acq = prov.get("acquisition")
    if not isinstance(acq, dict) or not acq.get("mode"):
        return ()
    steps = [s for s in (acq.get("steps") or []) if str(s).strip()]
    complete = bool(steps) and any(acq.get(k) for k in ("phone", "email", "address", "mailing_address", "application_url"))
    fields = len(steps) + sum(1 for k in _CONTACT_KEYS if acq.get(k))
    return (int(complete), fields, int(bool(acq.get("evidence_url") or prov.get("purchase_evidence_url"))))


def merge_acquisition(row: dict, stored: dict | None) -> tuple[dict, dict, str]:
    """(otc_provenance to send, path columns to restore, outcome) for one row
    of the SAME identity (state, source, county, case_no) and the same
    harvester_source as `stored` - the caller guarantees that. Pure.

    - The stored dict is the base; the row's own non-blank keys overwrite it
      (adapter facts are refreshed, never lost to a blank).
    - Verified acquisition evidence (ACQUISITION_KEYS) is a unit:
        * a row that states a DIFFERENT, non-null path type than the stored
          one takes only its own evidence (never mixed across path types);
        * a row whose evidence is at least as strong as the stored one
          replaces it (a newer equal-or-richer observation);
        * otherwise the stored evidence is kept - a read that lacks the
          field, or carries weaker evidence, erases nothing.
    - An ACTIVE row that states no path (purchase_path_type null) over a
      stored verified path keeps the stored path columns too, so the record
      and the columns it belongs to stay together. A row that is no longer
      active sheds its path, as before (a closed listing has no acquisition
      path - scripts/harvest_expansion.py)."""
    new = row.get("otc_provenance") if isinstance(row.get("otc_provenance"), dict) else {}
    stored = stored or {}
    sprov = stored.get("otc_provenance") if isinstance(stored.get("otc_provenance"), dict) else {}
    merged = dict(sprov)
    # Keys the laft lifecycle owns (LL.LIFECYCLE_OTC_KEYS) are left to it once
    # it has stamped the row (its "harvester" key is stored): the lifecycle
    # runs right after this sync and writes its own value for them, so taking
    # the adapter's here made the two writers rewrite every row twice a run
    # (Louisiana, 2026-10-26). A row the lifecycle never stamped takes them.
    owned = frozenset(LL.LIFECYCLE_OTC_KEYS) if "harvester" in sprov else frozenset()
    merged.update({k: v for k, v in new.items() if not FP.is_blank(v) and k not in owned})
    stored_type = stored.get("purchase_path_type")
    states_path = "purchase_path_type" in row
    row_type = row.get("purchase_path_type") if states_path else stored_type
    active = str(row.get("status") or "active").lower() == "active"
    restore: dict = {}
    s_strength, n_strength = acquisition_strength(sprov), acquisition_strength(new)

    def take(src: dict) -> None:
        for k in ACQUISITION_KEYS:
            if k in src and not FP.is_blank(src[k]):
                merged[k] = src[k]
            else:
                merged.pop(k, None)

    if not s_strength:
        take(new)
        return merged, restore, ("acquisition_added" if n_strength else "no_acquisition")
    if states_path and row_type is None:
        if not active:
            take(new)
            return merged, restore, "acquisition_shed_not_active"
        if stored_type:
            restore = {k: stored.get(k) for k in PATH_COLUMNS if k in stored}
        take(sprov)
        return merged, restore, "acquisition_preserved"
    if stored_type and row_type and row_type != stored_type:
        take(new)
        return merged, restore, "acquisition_path_type_changed"
    if n_strength and n_strength >= s_strength:
        take(new)
        return merged, restore, "acquisition_replaced_equal_or_richer"
    take(sprov)
    return merged, restore, "acquisition_preserved"


# WI-3 (2026-11-09): a row-level path (purchase_path_engine.from_row_link)
# carries the harvest date as purchase_path_observed_on when the source's
# basis names no verified date, so an unchanged Dane WI path was rewritten
# every calendar day and every rewrite was an acquisition_evidence_changed
# event for watchers (detect_property_changes.py). When this read states the
# SAME path as the stored row (type, scope, URL, URL kind and evidence text),
# nothing about the path changed: the stored observation date is kept. A
# different path, or a stored row without a date, takes this read's date.
PATH_IDENTITY = ("purchase_path_type", "purchase_path_scope", "purchase_url", "purchase_url_kind", "purchase_path_evidence")


def keep_stored_path_date(row: dict, stored: dict | None) -> bool:
    """Keep the stored purchase_path_observed_on for an unchanged path (column
    and the otc_provenance copy). -> True when the stored date was kept."""
    if not stored or not row.get("purchase_path_type") or "purchase_path_observed_on" not in row:
        return False
    old = stored.get("purchase_path_observed_on")
    if FP.is_blank(old) or old == row.get("purchase_path_observed_on"):
        return False
    if any(row.get(k) != stored.get(k) for k in PATH_IDENTITY if k in row):
        return False
    row["purchase_path_observed_on"] = old
    prov = row.get("otc_provenance")
    if isinstance(prov, dict):
        prov = dict(prov)
        if "purchase_path_observed_on" in prov:
            prov["purchase_path_observed_on"] = old
        acq = prov.get("acquisition")
        if isinstance(acq, dict) and "observed_on" in acq:
            prov["acquisition"] = dict(acq, observed_on=old)
        row["otc_provenance"] = prov
    return True


def _record_source(source_id: str) -> str:
    """The properties.source a configured adapter source writes ('laft' /
    'auction' / 'certificate'); '' for a source no adapter configures."""
    from harvesters.otc.adapters import expansion as EX  # noqa: PLC0415
    for srcs in EX.SOURCES.values():
        for src in srcs:
            if src.config.source_id == source_id:
                return src.config.record_source
    return ""


def identity(row: dict) -> tuple:
    return (row.get("source"), row.get("county"), row.get("case_no"))


def account_key(value) -> str:
    """An account / case number with its separators removed, uppercased: the
    same CAD account written '01235-043-0100' by a county list and
    '012350430100' by a vendor feed (audit 2026-10-28 B4 / B20: 45 Bexar and
    12 Grayson accounts were each listed twice in one ledger because the
    vendor-wins rule compared the two spellings exactly). Leading zeros and
    every letter are kept; only spaces and punctuation go."""
    import re as _re  # noqa: PLC0415
    return _re.sub(r"[^0-9A-Za-z]", "", str(value or "")).upper()


def normalized_identity(row: dict) -> tuple:
    return (row.get("source"), row.get("county"), account_key(row.get("case_no")))


# A stored row in one of these pipeline statuses no longer holds its account:
# a county list may list it again under its own source.
GONE_ROW_STATUSES = frozenset({"closed", "expired", "gone", "sold", "redeemed", "cancelled", "canceled", "dropped",
                               "notfound", "delisted"})


def list_provenance(row: dict, stored, observed_at: str) -> dict:
    """The row's field_provenance after this read: the stored entries, with
    every column the county list supplied (a non-null value) stamped
    `county_list` and every list column the list now leaves blank dropped
    - but only where the stored entry was the list's own (an enrichment
    entry for a column the list never carries is kept verbatim)."""
    prov = (row.get("otc_provenance") or {}) if isinstance(row.get("otc_provenance"), dict) else {}
    merged = FP.load_provenance(stored)
    for col in LIST_FIELDS:
        if col not in row:
            continue
        value = row[col]
        if FP.is_blank(value) or (col == "address" and str(value).startswith(PLACEHOLDER_PREFIXES)):
            if (merged.get(col) or {}).get("source") == "county_list":
                merged.pop(col, None)
            continue
        meta = {"source_id": row.get("source_id"), "list_url": row.get("list_url"), "layer_url": prov.get("layer_url"),
                "adapter": prov.get("adapter"), "recorded_at": observed_at}
        if col in ("latitude", "longitude") and prov.get("coordinates"):
            meta["derived"] = prov["coordinates"]
        merged[col] = FP.provenance_entry("county_list", **meta)
    return merged


def rows_path(state: str) -> Path:
    return OUT / f"{state.lower()}_properties_rows.json"


def registry_rows(state: str, path: Path = REGISTRY) -> dict[str, object]:
    return {r.source_id: r for r in load_registry(path) if r.state == state}


def _placeholder(col: str, value) -> bool:
    return col == "address" and str(value or "").startswith(PLACEHOLDER_PREFIXES)


def keep_enriched_values(row: dict, stored: dict | None) -> int:
    """Never let a list's blank (or its "Parcel <id>" address placeholder)
    erase a value another source filled (2026-10-27). PostgREST bulk upserts
    send one key set per source, so a list column the list leaves blank on
    this row is sent as NULL - or as the placeholder - and merge-duplicates
    wrote that over the enrichment factory's address: 55 active Colorado
    rows on 2026-10-27 carried a statewide_parcel provenance entry for an
    address that had become "Parcel <id>" again, and the enricher put it
    back the next run (a write loop). For each list column this row leaves
    blank / placeholder whose STORED value is real and whose stored
    provenance names a source other than the list itself, the stored value
    is sent back unchanged. The list's own values always win. Returns how
    many columns were kept."""
    if not stored:
        return 0
    prov = FP.load_provenance(stored.get("field_provenance"))
    kept = 0
    for col in LIST_FIELDS:
        if col not in row or not (FP.is_blank(row[col]) or _placeholder(col, row[col])):
            continue
        value = stored.get(col)
        entry = prov.get(col)
        if FP.is_blank(value) or _placeholder(col, value) or not isinstance(entry, dict):
            continue
        if entry.get("source") in (None, "county_list"):
            continue
        row[col] = value
        kept += 1
    return kept + keep_list_values_on_identity_only_row(row, stored)


# Columns an identity-only row (below) leaves blank that the list itself
# published on an earlier read.
IDENTITY_ONLY_KEPT = ("owner_name", "address", "legal_desc", "assessed", "market", "taxable_value", "land_value",
                      "improvement_value", "acreage", "land_use", "min_bid", "purchase_amount", "sale_date", "certificate_no")


def keep_list_values_on_identity_only_row(row: dict, stored: dict | None) -> int:
    """Audit B10 (2026-10-29): a row the source published with ONLY its
    identifier (tabular.py marks it `otc_provenance.identity_only_row`) does
    not erase what the same list published on an earlier read - Oconee SC's
    17:56 read nulled the amount, description and owner of 213 of its 560
    rows while the county was updating the page, and the next read put some
    back (hundreds of spurious change events a day). The stored value is
    sent back; the stored amount keeps its stored kind with it."""
    prov = row.get("otc_provenance")
    if not stored or not isinstance(prov, dict) or not prov.get("identity_only_row"):
        return 0
    kept = 0
    for col in IDENTITY_ONLY_KEPT:
        if col in row and FP.is_blank(row[col]) and not FP.is_blank(stored.get(col)) and not _placeholder(col, stored.get(col)):
            row[col] = stored[col]
            kept += 1
            if col == "purchase_amount" and stored.get("purchase_amount_kind"):
                row["purchase_amount_kind"] = stored["purchase_amount_kind"]
    return kept


# Statuses of another source's stored row that a Texas county list may take
# over (TX-01): the vendor dropped the row. Never a recorded result ('sold',
# 'redeemed', ...): that row keeps its source.
TAKEOVER_ROW_STATUSES = frozenset({"closed", "dropped", "notfound"})


def takes_over_closed_row(prior: dict, other_active_sources: set[str], source_id: str) -> bool:
    """True when this source may take over `prior`, another source's stored row
    of the same identity: it is closed (not a result) and no other source holds
    the account in an ACTIVE row under any spelling."""
    if str((prior or {}).get("status") or "active").lower() not in TAKEOVER_ROW_STATUSES:
        return False
    return not (set(other_active_sources) - {source_id, ""})


def plan(state: str, rows: list[dict], registry: dict, status_units: dict[str, str], *, observed_at: str | None = None,
         stored_provenance: dict | None = None, stored_first_seen: dict | None = None,
         stored_rows: dict | None = None, keep_other_sources: bool = False,
         stored_values: dict | None = None) -> tuple[list[dict], dict]:
    """(rows to upsert, counts). Pure - no I/O. Raises ValueError when the
    state or a row's source may not be synced at all.

    Every row read this run is stamped `last_seen_at` = observed_at (the
    freshness the Dashboard and the stale check read) and its
    field_provenance merged from `stored_provenance` (identity -> stored
    jsonb). Rows are key-aligned PER SOURCE, not per batch: a column one
    source publishes is sent (NULL when that source's row leaves it blank),
    a column the source never publishes is not sent at all - so a value the
    enrichment factory filled is never nulled by another source's columns.

    `first_seen_at` is sent too (properties_seen_order_check requires
    last_seen_at >= first_seen_at): a row already stored keeps its stored
    value (`stored_first_seen`, identity -> timestamp), a new row is first
    seen at this run's observed_at - never the insert's later now() default.

    `stored_rows` (identity -> {harvester_source, otc_provenance, path
    columns}) is what the row's otc_provenance is MERGED into
    (merge_acquisition): verified acquisition evidence is never erased by a
    read that lacks it, and a stored row of another source is never used.

    `keep_other_sources` (Texas county lists, 2026-10-26): a row whose
    identity is already stored under ANOTHER source (an LGBS or RealAuction
    row of the same account) is not written at all - the upsert would
    otherwise take that row over, and each source closes only its own rows."""
    observed_at = observed_at or FP.now_iso()
    stored_provenance = stored_provenance or {}
    stored_first_seen = stored_first_seen or {}
    stored_rows = stored_rows or {}
    # The vendor-wins rule (keep_other_sources) by the normalized account: an
    # ACTIVE stored row of another source whose account differs from this
    # row's only in separators is the same property in the same ledger.
    other_by_account: dict[tuple, set[str]] = {}
    if keep_other_sources:
        for ident, prior in stored_rows.items():
            if not isinstance(ident, tuple) or len(ident) != 3 or not account_key(ident[2]):
                continue
            if str((prior or {}).get("status") or "active").lower() in GONE_ROW_STATUSES:
                continue
            key = (ident[0], ident[1], account_key(ident[2]))
            other_by_account.setdefault(key, set()).add(str((prior or {}).get("harvester_source") or ""))
    if not states.is_activated(state):
        raise ValueError(f"state {state} is not activated: {', '.join(states.activation_blockers(state))}")
    counts = {"input": len(rows), "upsert": 0, "skipped_unit_not_read": 0, "wrong_state": 0, "withheld_not_publishable": 0,
              "written_review_pending": 0}
    out: list[dict] = []
    keys: dict[str, set[str]] = {}
    for r in rows:
        if r.get("state") != state:
            counts["wrong_state"] += 1
            continue
        reg = registry.get(r.get("source_id") or "")
        if reg is None or not reg.is_production or reg.governance_status not in RUNNABLE_GOVERNANCE:
            raise ValueError(f"source {r.get('source_id')!r} is not a production, governance-approved {state} registry row")
        if unit_status(status_units, r.get("source_id"), r.get("county")) not in OBSERVED:
            counts["skipped_unit_not_read"] += 1
            continue
        if not collectable(reg, r.get("source") or "", "store"):
            # A BLOCKED source, or an auction / lien source without an APPROVED
            # publication decision: not written at all.
            counts["withheld_not_publishable"] += 1
            continue
        row = dict(r)
        # The source's review status rides on every row: an AVAILABLE source
        # awaiting review is written (admins and customer preview see it,
        # labelled) and the frontend keeps customers on the publication rule.
        row["publication_status"] = effective_publication(reg)
        if row["publication_status"] not in PUBLISHABLE_STATUSES:
            counts["written_review_pending"] += 1
        row["ledger_type"] = LEDGER_TYPE_FOR_SOURCE[row["source"]]
        row["harvester_source"] = reg.source_id
        # The ledger contract (harvesters/ledgers/records.py): a row whose
        # source / ledger_type / source id / fields belong to another ledger
        # is a classification bug and is never written (counts only).
        bad = LR.problems(row)
        if bad:
            counts["refused_ledger_contract"] = counts.get("refused_ledger_contract", 0) + 1
            continue
        row["last_seen_at"] = observed_at
        prior_row = (stored_values or {}).get(identity(row)) or {}
        judged = row if state in OWN_DATE_STATES else with_stored_sale_facts(row, prior_row)
        sale_passed = past_sale_date(judged, FP_ts(observed_at).date(), listed_now=True)
        if sale_passed:
            # Still listed, sale held, no result published: closed, never sold.
            row["status"] = "closed"
            row["otc_provenance"] = dict(row.get("otc_provenance") or {}, closed_past_sale=sale_passed)
            row["delisted_at"] = prior_row.get("delisted_at") or observed_at
            counts["closed_past_sale"] = counts.get("closed_past_sale", 0) + 1
        if str(row.get("status") or "active").lower() == "active":
            # Listed by this read, so not delisted: a re-listed row sheds the
            # delisted_at an earlier close-out wrote (2026-10-26: one active
            # Detroit row still carried one). A row the source itself marks
            # closed (a sold flag, a past-sales table) is not given one here.
            row["delisted_at"] = None
        first = stored_first_seen.get(identity(row)) if identity(row) in stored_first_seen else observed_at
        row["first_seen_at"] = first if first is None or FP_ts(first) <= FP_ts(observed_at) else observed_at
        row["field_provenance"] = list_provenance(row, stored_provenance.get(identity(row)), observed_at)
        kept = keep_enriched_values(row, (stored_values or {}).get(identity(row)))
        if kept:
            counts["enriched_values_kept"] = counts.get("enriched_values_kept", 0) + kept
        prior = stored_rows.get(identity(row))
        exact_other = prior is not None and prior.get("harvester_source") not in (None, reg.source_id)
        if keep_other_sources and not exact_other and other_by_account.get(normalized_identity(row), set()) - {reg.source_id, ""}:
            # Another source's ACTIVE row lists this account under another
            # spelling: the vendor row wins. This source's own earlier row of
            # the account (if any) is left as it is - not refreshed - and
            # scripts/texas_closeout.py closes it as superseded.
            counts["skipped_row_of_other_source"] = counts.get("skipped_row_of_other_source", 0) + 1
            counts["skipped_same_account_other_spelling"] = counts.get("skipped_same_account_other_spelling", 0) + 1
            continue
        if prior is not None and prior.get("harvester_source") not in (None, reg.source_id):
            if keep_other_sources and not takes_over_closed_row(prior, other_by_account.get(normalized_identity(row), set()),
                                                                reg.source_id):
                counts["skipped_row_of_other_source"] = counts.get("skipped_row_of_other_source", 0) + 1
                continue
            if keep_other_sources:
                # TX-01 (2026-11-08): another source's CLOSED row of the same
                # identity no longer holds the account - the vendor dropped
                # it. The unique (source, county, case_no) key leaves no room
                # for a second row, so this list's row takes the stored row
                # over; the vendor-wins rule still holds for ACTIVE rows.
                counts["took_over_closed_row_of_other_source"] = counts.get("took_over_closed_row_of_other_source", 0) + 1
            prior = None                        # another source's row: never a merge base
        if prior is not None:                    # a new row's own dict is sent unchanged
            prov, restore, outcome = merge_acquisition(row, prior)
            row["otc_provenance"] = prov
            row.update(restore)
            if outcome != "no_acquisition":
                # Reported only when it happens (counts only, never a value).
                counts[outcome] = counts.get(outcome, 0) + 1
            if keep_stored_path_date(row, prior):
                counts["path_date_kept_unchanged_path"] = counts.get("path_date_kept_unchanged_path", 0) + 1
        keys.setdefault(reg.source_id, set()).update(row)
        out.append(row)
    # A source whose rows do not state their own acquisition path (Louisiana:
    # the laft lifecycle writes it - purchase_path_type + purchase_url, tied by
    # migration 023's properties_purchase_path_url_check) never sends a NULL
    # purchase URL over that verified path. Sources that state the path on the
    # row (scripts/harvest_expansion.py) keep sending the pair with it, so the
    # pairing constraint always sees a consistent row.
    for sid in keys:
        if "purchase_path_type" not in keys[sid] and any(r.get("purchase_url") is None for r in out if r["harvester_source"] == sid):
            keys[sid].difference_update(NEVER_NULL_PATH_KEYS)
    # PostgREST bulk upserts need one key set per request: rows are aligned
    # on their own SOURCE's key set (upsert() sends one source per request).
    out = [{k: r.get(k) for k in sorted(keys[r["harvester_source"]])} for r in out]
    # Audit B23 (2026-10-29): key alignment above gives a row that OMITTED a
    # column its source publishes on other rows a NULL for it - after the
    # keep above ran, so the NULL went out over the enriched value. Saguache
    # CO: 552 of 900 rows publish no Deeded_Acres, the sync nulled their
    # parcel-layer acreage every run and the enricher wrote it back (two
    # writers taking turns). The keep runs again on the aligned row.
    for r in out:
        kept = keep_enriched_values(r, (stored_values or {}).get(identity(r)))
        if kept:
            counts["enriched_values_kept_after_alignment"] = counts.get("enriched_values_kept_after_alignment", 0) + kept
    counts["upsert"] = len(out)
    return out, counts


# Past-sale close (MI-2, 2026-11-08). Some county layers keep publishing an
# auction's rows after the sale is held (Lenawee MI: 35 rows of the
# 2026-10-06 sale; Eaton MI: 2 of 2026-10-22), so the absence close-out
# never fires and the rows stayed 'active' - server-side counts that read
# status='active' (exports, alerts, saved-search matching, coverage) counted
# them as live auctions. A listed auction row whose sale date is more than
# PAST_SALE_GRACE_DAYS past, with no result published, is written 'closed'
# - never 'sold' (a result comes only from the source's own flag / price,
# which model.py already turns into 'closed' + result fields). The same
# terms as scripts/texas_closeout.py's past-sale close. Not for:
#   * LISTED_AFTER_DUE_SOURCE_IDS (Dane WI): the stored date is a bid
#     deadline on a standing table, and a listed parcel is still offered;
#   * Texas: stored rows are closed by texas_closeout.py, which keeps the
#     vendor / county-list ownership rules. A county-list row that the list
#     ITSELF dates to a sale already held is sent 'closed' here too
#     (2026-12-07, OWN_DATE_STATES): Jefferson's page still links the notice of
#     its December 1 sale, so all 132 rows were re-sent 'active' on every run.
#     Only the date this read published counts, never the stored one - a new
#     notice whose date was not read must not close on the old sale's date.
PAST_SALE_GRACE_DAYS = 1
PAST_SALE_EXCLUDED_STATES = frozenset({"TX"})
OWN_DATE_STATES = PAST_SALE_EXCLUDED_STATES


def with_stored_sale_facts(row: dict, stored: dict | None) -> dict:
    """The row as past_sale_date() should judge it: a sale date / result the
    read leaves blank comes from the stored row (2026-11-09: the Lenawee and
    Eaton MI layers publish no date attribute - the stored 2026-10-06 /
    2026-10-22 dates are kept by per-source key alignment - so the listed
    past-sale close never fired, and the stored-row close below would have
    closed them after every upsert re-opened them). A date the read itself
    publishes always wins. Pure; the returned dict is only read."""
    if not stored:
        return row
    out = dict(row)
    for col in ("sale_date", "result_amount", "result_date"):
        if FP.is_blank(out.get(col)) and not FP.is_blank(stored.get(col)):
            out[col] = stored[col]
    return out


def past_sale_date(row: dict, today, *, listed_now: bool = False) -> str | None:
    """The row's sale date (YYYY-MM-DD) when it is a listed, still-active
    auction row past its sale with no result, else None. Pure. `listed_now`:
    the row is this run's own read, so Texas is judged too (on its own date)."""
    from datetime import date, timedelta  # noqa: PLC0415
    if row.get("source") != "auction" or str(row.get("status") or "active").lower() != "active":
        return None
    if row.get("state") in PAST_SALE_EXCLUDED_STATES and not listed_now:
        return None
    if (row.get("source_id") or row.get("harvester_source")) in LISTED_AFTER_DUE_SOURCE_IDS:
        return None
    if row.get("result_amount") not in (None, "") or row.get("result_date") not in (None, ""):
        return None
    try:
        sale = date.fromisoformat(str(row.get("sale_date") or "")[:10])
    except ValueError:
        return None                       # no (parseable) sale date: never closed on a guess
    return sale.isoformat() if sale < today - timedelta(days=PAST_SALE_GRACE_DAYS) else None


def FP_ts(value: str):
    """A comparable instant for an ISO timestamp (PostgREST or FP.now_iso)."""
    from datetime import datetime, timezone  # noqa: PLC0415
    t = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
    return t if t.tzinfo else t.replace(tzinfo=timezone.utc)


CLOSEABLE = frozenset({"COMPLETE", "EMPTY"})


def row_status_sources() -> set[str]:
    """Sources that publish each row's own status (sold / offered): a row
    leaving their offered rows is the source's statement, so the close-out
    backstop does not apply. Read off the adapters' own configurations."""
    out = {"tx_lgbs"}
    for src in (s for group in EXPANSION_SOURCES.values() for s in group):
        cfg = src.config
        fields = getattr(cfg, "fields", None)
        if any(getattr(cfg, k, None) for k in ("status_include", "status_exclude", "amount_sold_pattern", "offered", "excluded")) \
                or getattr(fields, "sold_flag", None):
            out.add(cfg.source_id)
    return out


def refused_by_backstop(closing: list[dict], active: list[dict], units: dict, today: str) -> set[tuple]:
    """(source id, ledger, county) units whose close-out is refused: the read
    misses more than half of the unit's real listings
    (laft_status.close_out_collapsed). Not counted: a row whose identifier is
    not one, a row whose sale day has passed (it leaves every list). An EMPTY
    read carries the source's own empty signal and is not refused. Pure."""
    def unit(r):
        return (r.get("harvester_source"), r.get("source"), r.get("county"))

    real = [r for r in active if counts_as_listing(r, today)]
    missing = {r["id"] for r in closing}
    exempt = row_status_sources()
    out = set()
    for u in {unit(r) for r in closing}:
        if u[0] in exempt or unit_status(units, u[0], u[2]) == "EMPTY":
            continue
        mine = [r for r in real if unit(r) == u]
        if LS.close_out_collapsed(len(mine), sum(r["id"] in missing for r in mine)):
            out.add(u)
    return out


def counts_as_listing(r: dict, today: str) -> bool:
    return LS.plausible_identifier(r.get("case_no"), kind="case_no") and not (
        r.get("sale_date") and str(r["sale_date"])[:10] < today)


def plan_close(state: str, harvested: list[dict], stored: list[dict], units: dict[str, str], source_ids: set[str],
               *, today: str | None = None) -> list[dict]:
    """Stored ACTIVE rows of this state's own production sources that a
    COMPLETE or EMPTY read of their county no longer lists -> closed. Pure.
    Absence is only 'closed' (the list dropped it) - never sold, redeemed or
    any other result; an INCOMPLETE / FAILED / unread county closes nothing,
    and neither does a read that lost most of the list (refused_by_backstop)."""
    today = today or FP.now_iso()[:10]
    seen = {(r.get("source"), r.get("county"), r.get("case_no")) for r in harvested if r.get("state") == state}
    out, active = [], []
    for r in stored:
        if r.get("state") != state or r.get("status") != "active" or r.get("harvester_source") not in source_ids:
            continue
        # Ledger isolation: a source's read closes only rows of a ledger that
        # source feeds (harvesters/ledgers SOURCE_LEDGERS); a row of another
        # ledger - or an unclassifiable one - is never closed by this read.
        ledger = ledger_for_row(r)
        if ledger is None or ledger not in ledgers_for_source_id(str(r.get("harvester_source") or "")):
            continue
        if not LH.closeable(ledger, unit_status(units, r.get("harvester_source"), r.get("county"))):
            continue
        active.append(r)
        if (r.get("source"), r.get("county"), r.get("case_no")) not in seen:
            out.append(r)
    refused = refused_by_backstop(out, active, units, today)
    kept = [r for r in out if (r.get("harvester_source"), r.get("source"), r.get("county")) in refused
            and counts_as_listing(r, today)]
    if kept:
        print(f"{state}: close-out refused for {len(refused)} list(s) - {len(kept)} row(s) absent, more than half of each "
              "list's active rows")
    keep = {r["id"] for r in kept}
    return [{"id": r["id"], "status": "closed", "delisted_at": FP.now_iso()} for r in out if r["id"] not in keep]


def plan_stored_past_sale_close(state: str, stored: list[dict], source_ids: set[str], today) -> list[dict]:
    """CO-5 (2026-11-08). Stored ACTIVE auction rows of this state's own
    sources whose stored sale date is more than PAST_SALE_GRACE_DAYS past,
    with no result -> closed. Pure. The listed rows of this run are handled
    by plan() (closed_past_sale); this covers the rows the read did NOT list
    - including a county whose read FAILED (Morgan CO: one 2026-10-28 row
    frozen at its last read while every later read failed). The stored rows
    are read AFTER this run's upsert, so a row the source re-listed with a
    new date is judged on that new date. Closed only, never sold: a
    re-listing writes it active again."""
    out = []
    for r in stored:
        if r.get("state") != state or r.get("harvester_source") not in source_ids:
            continue
        sale = past_sale_date(r, today)
        if sale:
            out.append({"id": r["id"], "status": "closed", "delisted_at": FP.now_iso()})
    return out


def stored_active(base: str, key: str, state: str, source_ids: set[str]) -> list[dict]:
    """Every stored active row of these sources - keyset pages with a bounded
    retry (rest_pages): an offset read sorted the whole state per page and
    crossed the statement timeout under load (HTTP 500)."""
    return RP.read_all(base, "properties", _read_headers(key),
                       {"select": "id,state,source,county,case_no,status,harvester_source,sale_date,result_amount,result_date", "state": f"eq.{state}",
                        "status": "eq.active", "harvester_source": f"in.({','.join(sorted(source_ids))})"},
                       attempts=SYNC_READ_ATTEMPTS, backoff=SYNC_READ_BACKOFF)


# The sync's own population reads ride out a longer overload episode than the
# default 2 / 4 / 8 s (audit B43, 2026-10-29: the 2026-10-27 episode lasted
# minutes and every expansion sync stopped on its first read): 5, 10, 20,
# 40, 80 s - about 2.5 minutes - before the read gives up.
SYNC_READ_ATTEMPTS = 6
SYNC_READ_BACKOFF = 5.0


def patch_query(base: str, key: str, query: str, body: dict) -> None:
    """One PATCH of `properties` filtered by a ready PostgREST query string
    (idempotent: retried on a transient failure - rest_pages.send_idempotent)."""
    RP.send_idempotent(lambda: urllib.request.Request(
        f"{base.rstrip('/')}/rest/v1/properties?{query}", data=json.dumps(body).encode(), method="PATCH",
        headers={"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": USER_AGENT,
                 "Content-Type": "application/json", "Prefer": "return=minimal"}), timeout=60)


def close_rows(base: str, key: str, closes: list[dict]) -> None:
    for c in closes:
        RP.send_idempotent(lambda c=c: urllib.request.Request(
            f"{base.rstrip('/')}/rest/v1/properties?id=eq.{c['id']}", data=json.dumps({k: v for k, v in c.items() if k != "id"}).encode(),
            method="PATCH", headers={"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": USER_AGENT,
                                     "Content-Type": "application/json", "Prefer": "return=minimal"}), timeout=60)


# Worst first: a county-level fallback is only as good as its weakest read.
_FALLBACK_ORDER = ("FAILED", "INCOMPLETE", "COMPLETE", "EMPTY")


def unit_status(units: dict, source_id, county) -> str | None:
    """The status of ONE source's read of ONE county. A per-source entry
    ((source_id, county) key) decides for that source alone; a bare county
    key is the fallback for status files whose entries name no source."""
    return LH.unit_status(units, source_id, county)


def _entries(path: Path) -> list[dict]:
    if not path.exists():
        return []
    data = json.loads(path.read_text(encoding="utf-8"))
    entries = data.get("counties") if isinstance(data, dict) else data
    if isinstance(entries, dict):
        entries = [{"county": k, **v} for k, v in entries.items()]
    return [e for e in entries or [] if isinstance(e, dict)]


def _rank(status: str) -> int:
    return _FALLBACK_ORDER.index(status) if status in _FALLBACK_ORDER else 0


def status_units(path: Path) -> dict[str, str]:
    """{county: status} = the WORST status any entry of that county reports
    (FAILED > INCOMPLETE > COMPLETE > EMPTY). The fallback for rows whose
    source has no entry of its own (source_units)."""
    out: dict[str, str] = {}
    for e in _entries(path):
        county, status = str(e.get("county")), str(e.get("status"))
        if county not in out or _rank(status) < _rank(out[county]):
            out[county] = status
    return out


def source_units(path: Path) -> dict[tuple[str, str], str]:
    """{(source_id, county): status} - one source's own read of one county.
    2026-10-09: a single merged county verdict let a failed Detroit programs
    read hide the complete Detroit lots read, so 30,706 lot rows were not
    synced and kept their 2026-10-06 last read."""
    return {(str(e["source_id"]), str(e.get("county"))): str(e.get("status")) for e in _entries(path) if e.get("source_id")}


def units_for(path: Path) -> dict:
    """{(source_id, county): status} plus the source-less county fallback,
    through the ledger health reader (harvesters/ledgers/health.py):
      * an EMPTY / COMPLETE entry from a read that failed at transport or
        parse, or an EMPTY without an empty signal, reads INCOMPLETE;
      * the bare-county fallback is built ONLY from entries that name no
        source - one source's (or one ledger's) read of a county never
        stands in for another source's (2026-10-13; before, the fallback was
        the worst of every entry, so a source with no entry of its own took
        a sibling's COMPLETE and its rows could be closed by that read)."""
    return LH.ledger_units(_entries(path))


STORED_PAGE = 250  # rows per keyset page of the wide stored-row read


def stored_provenance(base: str, key: str, state: str, source_ids: set[str], first_seen: dict | None = None,
                      rows_out: dict | None = None, full_out: dict | None = None) -> dict:
    """identity -> the stored field_provenance of this state's rows from
    these sources (every status), so a sync merges into it. When
    `first_seen` is given it is filled with identity -> stored first_seen_at;
    when `rows_out` is given, with identity -> the stored harvester_source,
    otc_provenance and acquisition path columns (merge_acquisition); when
    `full_out` is given, with identity -> the whole stored row, so main()
    writes only rows whose values changed (scripts/write_diff.py)."""
    out: dict = {}
    select = "*" if full_out is not None else ("id,source,county,case_no,status,field_provenance,first_seen_at,harvester_source,otc_provenance,"
                                               + ",".join(PATH_COLUMNS))
    # Smaller pages for this wide read (audit B13, 2026-10-29): building the
    # JSON of 1,000 whole Louisiana rows took 1.2 s with the database quiet
    # and crossed the 8 s statement timeout (HTTP 500) on loaded runs.
    rows = RP.read_all(base, "properties", _read_headers(key),
                       {"select": select, "state": f"eq.{state}",
                        "harvester_source": f"in.({','.join(sorted(source_ids))})"},
                       page=STORED_PAGE, attempts=SYNC_READ_ATTEMPTS, backoff=SYNC_READ_BACKOFF)
    for r in rows:
        out[identity(r)] = r.get("field_provenance")
        if first_seen is not None:
            first_seen[identity(r)] = r.get("first_seen_at")
        if rows_out is not None:
            rows_out[identity(r)] = {k: r.get(k) for k in ("harvester_source", "status", "otc_provenance", *PATH_COLUMNS)}
        if full_out is not None:
            full_out[identity(r)] = r
    return out


def upsert(base: str, key: str, rows: list[dict]) -> int:
    groups: dict[str, list[dict]] = {}
    for r in rows:
        groups.setdefault(r.get("harvester_source") or "", []).append(r)
    return sum(_upsert(base, key, g) for g in groups.values())


# A batch that hits the statement timeout (PostgREST HTTP 500, code 57014) or
# a transient gateway error is retried in halves: a timed-out statement is
# rolled back whole, and the upsert is idempotent on its conflict key, so a
# retry can neither double-write nor leave half a batch. 2026-10-25 run
# 40208807557: one 500-row Michigan batch crossed the 8 s timeout while
# other state jobs were writing, and the whole sync stopped there.
MIN_BATCH = 50
RETRY_PAUSE = 2.0
TRANSIENT_STATUSES = frozenset({502, 503, 504, 520, 521, 522, 523, 524})


def _transient(status: int, code) -> bool:
    return status in TRANSIENT_STATUSES or (status == 500 and str(code) == "57014")


def _upsert(base: str, key: str, rows: list[dict], *, post=None, sleep=None) -> int:
    import time  # noqa: PLC0415
    post = post or (lambda chunk: _post_chunk(base, key, chunk))
    sleep = sleep or time.sleep
    requests = 0

    def send(chunk: list[dict]) -> None:
        nonlocal requests
        try:
            post(chunk)
            requests += 1
            return
        except urllib.error.HTTPError as exc:
            # Public log: PostgREST's code + message name the constraint / column; its
            # `details` can echo the failing row, so it is never printed.
            try:
                err = json.loads(exc.read().decode("utf-8", "replace"))
            except ValueError:
                err = {}
            if not _transient(exc.code, err.get("code")) or len(chunk) <= MIN_BATCH:
                raise SystemExit(f"::error title=sync::upsert rejected: HTTP {exc.code} {err.get('code')} "
                                 f"{str(err.get('message'))[:200]}") from None
            print(f"::warning title=sync::a {len(chunk)}-row batch failed transiently "
                  f"(HTTP {exc.code} {err.get('code')}); retrying it in halves")
        sleep(RETRY_PAUSE)
        mid = len(chunk) // 2
        send(chunk[:mid])
        send(chunk[mid:])

    for i in range(0, len(rows), BATCH):
        send(rows[i:i + BATCH])
    return requests


def _post_chunk(base: str, key: str, chunk: list[dict]) -> None:
    # The upsert is idempotent on its conflict key. A gateway error (502 /
    # 503 / 504 / 52x) or a connection error / read timeout is retried on the
    # SAME chunk with backoff (audit B43, 2026-10-29); a statement timeout
    # (500 57014) and every other HTTP error reach _upsert unchanged, which
    # halves or stops exactly as before.
    def make():
        return urllib.request.Request(
            f"{base.rstrip('/')}/rest/v1/properties?on_conflict=state,source,county,case_no",
            data=json.dumps(chunk).encode(), method="POST",
            headers={"apikey": key, "Authorization": f"Bearer {key}", "User-Agent": USER_AGENT, "Content-Type": "application/json",
                     "Prefer": "resolution=merge-duplicates,return=minimal"})
    RP.send_idempotent(make, timeout=120, retry_statuses=RP.RETRY_STATUSES - {500})


def changed_columns_lines(state: str, diag: dict, limit: int = 12) -> list[str]:
    """One log line per source: which columns made its stored rows 'changed'
    (names and row counts only, most frequent first) - MO-1's diagnostic."""
    lines = []
    for sid in sorted(diag):
        cols = sorted(diag[sid].items(), key=lambda kv: (-kv[1], kv[0]))
        shown = ", ".join(f"{name}={n}" for name, n in cols[:limit])
        more = f" (+{len(cols) - limit} more)" if len(cols) > limit else ""
        lines.append(f"{state} changed columns [{sid or 'unknown'}]: {shown}{more}")
    return lines


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--state", required=True)
    ap.add_argument("--rows", default=None)
    ap.add_argument("--status", required=True, help="the harvester's status file (per-unit COMPLETE / INCOMPLETE / ...)")
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--keep-other-sources", action="store_true",
                    help="never write a row whose identity is stored under another source (it would take that row over)")
    ap.add_argument("--close-absent", action="store_true",
                    help="close stored active rows a COMPLETE / EMPTY county read no longer lists (status 'closed' only)")
    args = ap.parse_args(argv)
    path = Path(args.rows) if args.rows else rows_path(args.state)
    if not path.exists():
        print(f"{args.state}: no rows file ({path.name}) - nothing to sync")
        return 0
    rows = json.loads(path.read_text(encoding="utf-8"))
    url, key = os.environ.get("SUPABASE_URL"), os.environ.get("SUPABASE_SERVICE_KEY")
    import source_publication as SP  # noqa: PLC0415 - registry + latest valid admin review
    reg, _ = SP.registry_with_reviews(args.state) if (url and key and not args.dry_run) else SP.registry_with_reviews(args.state, reviews={})
    stored, first_seen, stored_rows, stored_full = {}, {}, {}, {}
    if url and key and not args.dry_run and states.is_activated(args.state):
        stored = stored_provenance(url, key, args.state, {sid for sid, r in reg.items() if r.is_production} or {"-"},
                                   first_seen=first_seen, rows_out=stored_rows, full_out=stored_full)
    try:
        to_send, counts = plan(args.state, rows, reg, units_for(Path(args.status)), stored_provenance=stored,
                               stored_first_seen=first_seen, stored_rows=stored_rows,
                               keep_other_sources=args.keep_other_sources, stored_values=stored_full)
    except ValueError as exc:
        print(f"::error title=sync_{args.state.lower()}::{exc} - 0 requests made")
        return 2
    print(f"{args.state} sync plan: " + ", ".join(f"{k}={v}" for k, v in counts.items()))
    if stored_full:
        # Write only what changed (2026-10-26 production overload): an
        # unchanged row is not re-upserted; it is re-stamped at most once per
        # write_diff.FRESH_HOURS so its last_seen_at still records the read.
        # 2026-10-27: a row due only its re-stamp is not re-upserted whole;
        # its id goes to the paced last_seen_at PATCH below (write_diff).
        observed_at = next((r["last_seen_at"] for r in to_send if r.get("last_seen_at")), None)
        diag = WD.changed_column_counts(to_send, stored_full, identity, group=lambda r: r.get("harvester_source") or "")
        to_send, restamp_ids, diff = WD.split_restamps(to_send, stored_full, identity)
        print(f"{args.state} write plan: " + ", ".join(f"{k}={v}" for k, v in diff.items()))
        for line in changed_columns_lines(args.state, diag):
            print(line)
    else:
        restamp_ids, observed_at = [], None
    if args.dry_run or not (to_send or restamp_ids or args.close_absent):
        return 0
    if not url or not key:
        print(f"::error title=sync_{args.state.lower()}::SUPABASE_URL / SUPABASE_SERVICE_KEY not set - 0 requests made")
        return 2
    n = upsert(url, key, to_send) if to_send else 0
    print(f"{args.state}: upserted {len(to_send)} row(s) in {n} request(s)")
    if restamp_ids:
        sent, failed = WD.run_restamps(restamp_ids, observed_at or FP.now_iso(),lambda q, body: patch_query(url, key, q, body))
        print(f"{args.state}: re-stamped last_seen_at on {len(restamp_ids)} unchanged row(s) in {sent} request(s), "
              f"{failed} batch(es) failed")
    if args.close_absent:
        # Only sources this run may publish: a gated source's stored rows are never
        # 'closed' by another source's read of the same county.
        source_ids = {sid for sid, r in reg.items() if r.is_production and collectable(r, _record_source(sid), "store")}
        units = units_for(Path(args.status))
        active = stored_active(url, key, args.state, source_ids)
        closes = plan_close(args.state, rows, active, units, source_ids)
        close_rows(url, key, closes)
        print(f"{args.state}: closed {len(closes)} row(s) no longer listed by a COMPLETE / EMPTY county read")
        closing = {c["id"] for c in closes}
        past = [c for c in plan_stored_past_sale_close(args.state, active, source_ids, FP_ts(FP.now_iso()).date())
                if c["id"] not in closing]
        close_rows(url, key, past)
        print(f"{args.state}: closed {len(past)} stored row(s) whose sale date has passed with no result (never sold)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
