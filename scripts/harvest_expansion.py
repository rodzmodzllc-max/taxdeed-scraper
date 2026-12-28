#!/usr/bin/env python3
"""Harvest one six-state-expansion state's live-verified sources (MI, WY,
SC, CO, WI - harvesters/otc/adapters/expansion.py) through the shared
adapters (arcgis.py / tabular.py). Six-state sprint, 2026-10-01.

    python3 scripts/harvest_expansion.py --state MI                        # live
    python3 scripts/harvest_expansion.py --state MI --fixture mi_eaton_treasurer_sale=<page.json>

Refuses before any request unless the state is ACTIVATED and every source
is a PRODUCTION_VERIFIED, governance-runnable registry row with verified
columns. Per county it records COMPLETE / EMPTY (the source's own empty
statement or an empty layer) / FAILED (transport, error payload, unknown
shape - nothing read is trusted) in out/harvest_<st>_status.json, and
writes out/<st>_properties_rows.json for scripts/sync_state_inventory.py.
A county served by two sources (WI: current + previous sales) is FAILED if
either failed, else COMPLETE if any rows were read, else EMPTY.

Public log discipline: counts, statuses, URLs and identifier SHAPES (every
digit -> 9, every letter -> A) - never a row value.
"""
from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parent
sys.path.insert(0, str(HERE))
sys.path.insert(1, str(REPO))
from laft_status import ERROR_CATEGORIES, StatusRecorder, describe_exception  # noqa: E402
from harvesters.governance import states  # noqa: E402
from harvesters.governance.county_source_registry import RUNNABLE_GOVERNANCE, load_registry  # noqa: E402
from harvesters.otc.adapters import arcgis as AG, expansion as EX  # noqa: E402
from harvesters.otc.adapters.tabular import TabularListAdapter  # noqa: E402

OUT = REPO / "out"
REGISTRY = REPO / "data" / "county_source_registry.csv"
EXPANSION_EVIDENCE = REPO / "data" / "purchase_path_evidence_expansion.csv"
USER_AGENT = "taxdeed-scraper/1.0 (+https://github.com/rodzmodzllc-max/taxdeed-scraper; GitHub Actions)"
# County web pages: the same browser headers the Florida HTML harvester and the
# evidence capture use (a county WAF can refuse a bot User-Agent outright - the
# Morgan CO page did on 2026-09-30 while the capture's browser headers read it).
PAGE_HEADERS = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36",
                "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8", "Accept-Language": "en-US,en;q=0.9"}
PARSER_VERSION = "1"
CATEGORY_MAP = {"TRANSPORT": "TRANSPORT_CONNECTION", "SOURCE_ERROR": "PARSE_FORMAT_CHANGE"}


def transport_category(exc: BaseException) -> str:
    """The category of a failed document / page request. An HTTP answer keeps
    its own category: Navajo AZ answered HTTP 403 on every run from 2026-12-01
    and was recorded as a lost connection, which hid that the county's site
    refuses the collector. A refusal is recorded, never worked around.
    Anything without an HTTP status is a connection failure, as before."""
    category, _ = describe_exception(exc)
    return category if category.startswith(("TRANSPORT_", "ACCESS_")) else "TRANSPORT_CONNECTION"


def shape(v: str) -> str:
    return re.sub(r"[A-Za-z]", "A", re.sub(r"\d", "9", (v or "").strip()))


def dedupe(records, *, latest_sale: bool = False):
    """-> (records with one entry per (county, record_source, case_no), dropped count).

    Across tables (the default) the FIRST listing wins: SOURCES orders a
    county's current list before its previous-sales list. Within ONE table
    (`latest_sale=True`) a parcel listed twice keeps the repeat with the
    LATEST sale_date (WI-2, 2026-11-09: Dane WI lists its offerings in date
    order, so the first row of a re-offered parcel was the older 2026-06-02
    offering, with its older Minimum Bid, instead of the 2026-10-06 one). A
    repeat without a later date never displaces the kept row, so identical
    repeats (Morgan CO, audit B39) keep the first listing as before. The kept
    record stays at the position of the parcel's first listing."""
    index, out = {}, []
    for r in records:
        key = (r.county, r.record_source, r.case_no)
        if key not in index:
            index[key] = len(out)
            out.append(r)
            continue
        if latest_sale:
            kept = out[index[key]]
            if r.sale_date is not None and (kept.sale_date is None or r.sale_date > kept.sale_date):
                out[index[key]] = r
    return out, len(records) - len(out)


# WI-4 (2026-11-09): one status entry per (source, county), and
# laft_status.StatusRecorder._add replaces an earlier entry for the same
# pair. A source read from several tables (Dane WI's current table + its sold
# table, Green WI's current list + its previous sales) recorded only the LAST
# table: Dane's unit said 135 rows (the sold table) instead of 151, and Green's
# current list's EMPTY was replaced by the previous-sales COMPLETE 9. The
# tables of one unit are now one verdict: the worst read decides the status
# (FAILED > INCOMPLETE > COMPLETE > EMPTY - one failed table never lets a
# complete one close rows), and the row count is the unit's distinct listings
# after the cross-table de-dup.
_UNIT_RANK = {"FAILED": 3, "INCOMPLETE": 2, "COMPLETE": 1, "EMPTY": 0}


def _unit_status(res) -> str:
    st = res[1]
    if st in ("FAILED", "INCOMPLETE"):
        return st
    return "COMPLETE" if res[2] else "EMPTY"


def combine_unit_results(results, unit_rows=None, county=None):
    """[(cfg, status, rows, cat, detail, empty, url)] of one county -> one
    tuple per source_id, in first-read order. `unit_rows` maps
    (county, source_id) -> distinct records kept for that unit (the row
    count recorded for a COMPLETE / INCOMPLETE unit)."""
    by_sid: dict = {}
    for res in results:
        by_sid.setdefault(res[0].source_id, []).append(res)
    out = []
    for sid, group in by_sid.items():
        if len(group) == 1:
            res = group[0]
            if unit_rows is not None and _unit_status(res) in ("COMPLETE", "INCOMPLETE"):
                res = (res[0], res[1], unit_rows.get((county, sid), res[2]), *res[3:])
            out.append(res)
            continue
        worst = max(group, key=lambda g: _UNIT_RANK[_unit_status(g)])
        status = _unit_status(worst)
        total = sum(g[2] for g in group)
        if unit_rows is not None:
            total = unit_rows.get((county, sid), 0)
        if status in ("COMPLETE", "EMPTY"):
            status = "COMPLETE" if total else "EMPTY"
        details = "; ".join(dict.fromkeys(g[4] for g in group if g[4])) or None
        empty = next((g[5] for g in group if g[5]), None)
        out.append((group[0][0], status, total, worst[3], details, empty, group[0][6]))
    return out


def attach_purchase_paths(state: str, rows: list[dict], *, harvest_date: str, registry_path: Path = REGISTRY,
                          evidence=None) -> tuple[list[dict], int]:
    """The shared acquisition engine (scripts/purchase_path_engine.py) on
    this state's rows: a path only from a verified evidence row or the
    registry, and only on a row the source still lists as active - a
    completed / closed sale has no acquisition path. -> (rows, rows given a path)."""
    import purchase_path_engine as PPE  # noqa: PLC0415
    reg = {r.source_id: r for r in load_registry(registry_path) if r.state == state}
    # The six-state evidence lives in its own table (data/purchase_path_evidence_expansion.csv):
    # same columns, same verification rules, never mixed into the Florida AVAILABLE table.
    evidence = PPE.load_evidence(EXPANSION_EVIDENCE) if evidence is None else evidence
    n = 0
    # Every row states its path explicitly - a verified one or NULL - so a listing
    # that has closed (or whose evidence was withdrawn) sheds a path it once had,
    # and the URL / path-type pairing constraints always see a consistent row.
    blank = {"purchase_path_type": None, "purchase_path_scope": None, "purchase_path_evidence": None,
             "purchase_path_observed_on": None}
    for row in rows:
        row.update(blank)
        if row.get("status") != "active":
            continue
        path, _ = PPE.resolve(row, state=state, source_id=row["source_id"], county=row["county"],
                              registry_row=reg.get(row["source_id"]), evidence=evidence,
                              list_url=row.get("list_url"), document_url=row.get("document_url"), harvest_date=harvest_date)
        if path is None:
            continue
        row.update(path.columns())
        row["otc_provenance"] = {**(row.get("otc_provenance") or {}), **path.provenance()}
        n += 1
    return rows, n


def gate(state: str, registry_path: Path = REGISTRY, reg: dict | None = None) -> list[str]:
    """Why this state's sources may not run (empty = allowed). A source
    that is registered, live-verified and governance-runnable but whose
    PUBLICATION decision is not APPROVED* is not a problem here - it is
    simply not run (runnable_sources()); a source with no registry row, no
    production verification or unverified columns is a configuration error."""
    problems = []
    if not states.is_activated(state):
        problems.append(f"state {state} is not activated: {', '.join(states.activation_blockers(state))}")
    reg = reg if reg is not None else {r.source_id: r for r in load_registry(registry_path) if r.state == state}
    for src in EX.SOURCES.get(state, ()):
        cfg = src.config
        row = reg.get(cfg.source_id)
        if row is None or not row.is_production or row.governance_status not in RUNNABLE_GOVERNANCE:
            problems.append(f"{cfg.source_id}: not a production, governance-runnable registry row")
        if not cfg.columns_verified:
            problems.append(f"{cfg.source_id}: columns not verified against the live source")
    if not EX.SOURCES.get(state):
        problems.append(f"no expansion sources configured for {state}")
    return problems


def runnable_sources(state: str, reg: dict) -> tuple[list, list[tuple[str, str]]]:
    """(sources to request, [(source_id, publication decision)] not requested).

    Collection is decided by source_publication.collectable(), not by the
    customer publication decision: an APPROVED* source is requested, and so is
    an AVAILABLE (laft) source awaiting review (UNREVIEWED / RESTRICTED) - its
    rows are synced with that publication_status and shown to admins / customer
    preview, never as approved. A BLOCKED source, and an auction / lien source
    that is not publishable, makes zero requests (auction and certificate logic
    unchanged). Since 2026-10-12 a source must also hold a recorded `fetch`
    permission (data/source_permissions.csv); without one it is reported as
    PERMISSION_<reason> and makes zero requests."""
    import source_publication as SP  # noqa: PLC0415
    run, gated = [], []
    for src in EX.SOURCES.get(state, ()):
        row = reg.get(src.config.source_id)
        if SP.collectable(row, src.config.record_source):
            run.append(src)
        elif (src.config.source_id, SP.decision(row, src.config.record_source)) not in gated:
            gated.append((src.config.source_id, SP.decision(row, src.config.record_source)))
    return run, gated


XLSX_MAGIC = b"PK"          # an XLSX workbook is a zip archive
PDF_MAGIC = b"%PDF-"
XLS_MAGIC = b"\xd0\xcf\x11\xe0"          # a legacy Excel workbook (OLE compound file)
WP_PAGE = 100                # the largest page a WordPress listing returns in one request


def document_rows(data: bytes, cfg) -> tuple[list[list[str]], str]:
    """(table rows, format) of a downloaded list file, by its own magic
    bytes - never by its URL or name: an XLSX workbook (only the config's
    `document_sheet`) or a text PDF. Anything else raises ValueError."""
    from harvesters.otc.adapters.tabular import pdf_table_rows, workbook_sheet_rows  # noqa: PLC0415
    if data[:2] == XLSX_MAGIC:
        return workbook_sheet_rows(data, cfg.document_sheet), "XLSX"
    if data[:5] == PDF_MAGIC:
        return pdf_table_rows(data), "PDF"
    raise ValueError("neither an XLSX workbook nor a PDF")


def run_latest_dated_document(src, fetch_text, fetch_bytes, *, retrieved_at, fixture: str | None = None):
    """A list page that links one dated file per update (Fayette PA's
    'Repository Update M-D-YYYY'): read the page, follow the link whose file
    name carries the NEWEST date (config list_as_of_pattern), read that file
    (XLSX sheet or PDF) - list_as_of = that name's date. Offline (`fixture`)
    the fixture IS the document and its file name is the dated name.

    FAILED, never EMPTY: a transport error (TRANSPORT_CONNECTION), a page with
    no dated link while the configured sale is still ahead (PARSE_NO_TABLE), a file that is neither XLSX nor PDF, lacks
    the configured sheet, or yields no identifier row (PARSE_FORMAT_CHANGE).
    EMPTY only when every row read is a well-formed identifier carrying the
    source's own not-offered status (no malformed identifier at all), or no
    dated link once the configured published_sale_date has passed (past_cycle). -> (status, records, category, detail, empty_signal)."""
    import dataclasses  # noqa: PLC0415
    cfg = src.config
    doc_url = None
    try:
        if fixture:
            data, name = Path(fixture).read_bytes(), Path(fixture).name
        else:
            from harvesters.otc.adapters.tabular import latest_dated_link  # noqa: PLC0415
            picked = latest_dated_link(fetch_text(src.url), src.url, cfg)
            sale = cfg.published_sale_date
            if picked is None and sale and sale[0] < retrieved_at.date().isoformat():
                # The page was read and links no list, and the sale its list was for has been held (Horry SC took its
                # 2026 list down after the December 1 sale): no list is posted for the next sale yet.
                return "EMPTY", [], None, None, "past_cycle"
            if picked is None:
                return "FAILED", [], "PARSE_NO_TABLE", "no dated document linked on the list page", None
            doc_url = picked[0]
            data = fetch_bytes(doc_url)          # requests follows redirects
            name = doc_url.rstrip("/").rsplit("/", 1)[-1]
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
    run_cfg = dataclasses.replace(cfg, document_url=doc_url) if doc_url else cfg
    adapter = TabularListAdapter(run_cfg)
    try:
        rows, fmt = document_rows(data, cfg)
        recs = adapter.parse_rows(rows, retrieved_at=retrieved_at, document_name=name)
    except Exception as exc:  # noqa: BLE001 - an unreadable file is a format change, never "empty"
        return "FAILED", [], "PARSE_FORMAT_CHANGE", type(exc).__name__, None
    for r in recs:
        r.provenance["document"] = f"the list page's newest dated file ({fmt}" + (f", sheet {cfg.document_sheet!r})" if fmt == "XLSX" else ")")
    # Counts and the public file name only - never a row value.
    print(f"{cfg.source_id}: file={name} format={fmt} offered={len(recs)} excluded={adapter.excluded_status} "
          f"bad-id={adapter.rejected_ids}")
    if recs and unread_detail(adapter):
        return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", unread_detail(adapter), None
    if recs:
        return "COMPLETE", recs, None, None, None
    if adapter.excluded_status and not adapter.rejected_ids:
        # Every row a well-formed identifier carrying a not-offered status: the source's own statement.
        return "EMPTY", [], None, None, "no_offered_status"
    return "FAILED", [], "PARSE_FORMAT_CHANGE", f"no offered identifier row in {name} ({fmt})", None


OKTR_PAUSE_SECONDS = 1.5      # between two requests to oktaxrolls.com (county page, then its file)


def run_linked_document(src, fetch_text, fetch_bytes, *, retrieved_at, fixture: str | None = None, sleep=None):
    """A county page that links its list file from a menu (oktaxrolls.com,
    Oklahoma, 2026-12-10): read the page, follow its ONE link matching the
    config's document_link_pattern (the file name changes with each upload, so
    it is never pinned), read that text PDF as tables (`pdf_table`) or text
    blocks (`pdf_text_blocks`). list_as_of = the date the document prints
    (text_as_of_pattern), else a date in its file name. Offline (`fixture`) the
    fixture IS the document.

    FAILED, never EMPTY: a transport error, a page with no list link or two
    different ones (PARSE_NO_TABLE), a file that is not a PDF or yields no
    identifier row (PARSE_FORMAT_CHANGE - a scanned list too). EMPTY only on the
    document's own statement that nothing is listed (document_empty_patterns,
    with no identifier anywhere in its text).
    -> (status, records, category, detail, empty_signal)."""
    import time  # noqa: PLC0415
    from harvesters.otc.adapters.tabular import find_document_link  # noqa: PLC0415
    cfg = src.config
    if cfg.hop_link_pattern and not fixture:
        return run_hopped_documents(src, fetch_text, fetch_bytes, retrieved_at=retrieved_at, sleep=sleep)
    pause = sleep or time.sleep
    doc_url = link_text = None
    try:
        if fixture:
            data, name = Path(fixture).read_bytes(), Path(fixture).name
        else:
            pause(OKTR_PAUSE_SECONDS)
            try:
                picked = find_document_link(fetch_text(src.url), src.url, cfg)
            except ValueError as exc:
                return "FAILED", [], "PARSE_NO_TABLE", str(exc), None
            if picked is None:
                return "FAILED", [], "PARSE_NO_TABLE", "no list link on the county page", None
            doc_url, link_text = picked
            pause(OKTR_PAUSE_SECONDS)
            data = fetch_bytes(doc_url)
            name = doc_url.rstrip("/").rsplit("/", 1)[-1]
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
    out = _read_linked_file(cfg, data, name, doc_url, link_text, retrieved_at=retrieved_at)
    if out[0] == "READ":
        _, recs, adapter, sale_day = out
        if sale_day is not None and sale_day < retrieved_at.date():
            print(f"{cfg.source_id}: file={name} prints a sale date that has passed - not read")
            return "EMPTY", [], None, None, "past_cycle"
        return _linked_outcome(recs, adapter, name)
    return out


def _read_linked_file(cfg, data, name, doc_url, link_text, *, retrieved_at):
    """One linked list file read by the config's document_format.
    -> ("READ", records, adapter, printed sale date) or a final outcome tuple
    (status, records, category, detail, empty_signal)."""
    import dataclasses  # noqa: PLC0415
    from harvesters.otc.adapters.tabular import (  # noqa: PLC0415
        list_as_of_from_name, pdf_marked_ids, pdf_table_rows, pdf_text, text_as_of, text_block_rows, text_line_rows,
        text_sale_date, xls_rows)
    magic, what = (XLS_MAGIC, "an XLS workbook") if cfg.document_format == "xls" else (PDF_MAGIC, "a PDF")
    if not data.startswith(magic):
        return "FAILED", [], "PARSE_FORMAT_CHANGE", f"linked file {name} is not {what}", None
    run_cfg = dataclasses.replace(cfg, document_url=doc_url) if doc_url else cfg
    adapter = TabularListAdapter(run_cfg)
    try:
        text = "" if cfg.document_format == "xls" else pdf_text(data)
        if (cfg.document_empty_patterns and not re.search(cfg.id_pattern or r"(?!)", text)
                and any(re.search(p, text, re.I) for p in cfg.document_empty_patterns)):
            print(f"{cfg.source_id}: file={name} states that nothing is listed")
            return "EMPTY", [], None, None, "empty_marker"
        if cfg.document_format == "pdf_text_blocks":
            missed: list[int] = []
            rows = text_block_rows(text, cfg.block_start, cfg.line_pattern, cfg.line_columns,
                                   id_pattern=cfg.id_pattern, unread=missed)
            adapter.unread_rows += len(missed)
        elif cfg.document_format == "pdf_text_lines":
            missed = []
            rows = text_line_rows(text.splitlines(), cfg.line_pattern, cfg.line_columns, id_pattern=cfg.id_pattern,
                                  unread=missed)
            adapter.unread_rows += len(missed)
        elif cfg.document_format == "xls":
            rows = xls_rows(data)
        elif cfg.document_format == "pdf_fixed_pitch":
            from harvesters.otc.adapters.tabular import fixed_pitch_lines, fixed_pitch_rows  # noqa: PLC0415
            lines = fixed_pitch_lines(data)
            if any(not any(label in line for line in lines) for label in cfg.header_required):
                raise ValueError("the report's column labels are missing")
            rows = fixed_pitch_rows(lines, cfg.fixed_pitch_columns, cfg.fixed_pitch_record)
        else:
            rows = pdf_table_rows(data)
        recs = adapter.parse_rows(rows, retrieved_at=retrieved_at, document_name=name)
        if cfg.offered_fills:
            marked = pdf_marked_ids(data, cfg.id_pattern, cfg.offered_fills)
            adapter.excluded_status += sum(r.case_no in marked for r in recs)
            recs = [r for r in recs if r.case_no not in marked]
    except Exception as exc:  # noqa: BLE001 - an unreadable file is a format change, never "empty"
        return "FAILED", [], "PARSE_FORMAT_CHANGE", type(exc).__name__, None
    if cfg.text_id_pattern:
        printed = {m.group(0) for m in re.finditer(r"(?<![\w-])(?:" + cfg.text_id_pattern + r")(?![\w-])", text)}
        adapter.unread_rows += len(printed - {r.case_no for r in recs})
    as_of = text_as_of(text, cfg)
    if as_of is None and link_text:
        as_of = list_as_of_from_name(link_text, cfg)
    for r in recs:
        r.provenance["document"] = f"the list file the county page links ({cfg.document_format})"
        if as_of is not None and r.list_as_of is None:
            r.list_as_of = as_of
            r.provenance["list_as_of"] = "the date the document prints for its list"
    sale_day = text_sale_date(text, cfg)
    if sale_day is not None and cfg.record_source == "auction":
        for r in recs:
            if r.sale_date is None:
                r.sale_date = sale_day
                r.provenance["sale_date"] = "the sale / bid date the document prints"
    # Counts and the public file name only - never a row value.
    print(f"{cfg.source_id}: file={name} format={cfg.document_format} rows={len(recs)} excluded={adapter.excluded_status} "
          f"bad-id={adapter.rejected_ids} unread={adapter.unread_rows} as_of={'yes' if as_of else 'no'}"
          + (f" sale_date={sale_day.isoformat()}" if sale_day else ""))
    return "READ", recs, adapter, sale_day


def _linked_outcome(recs, adapter, name):
    if recs and unread_detail(adapter):
        return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", unread_detail(adapter), None
    if recs:
        return "COMPLETE", recs, None, None, None
    return "FAILED", [], "PARSE_FORMAT_CHANGE", f"no identifier row in {name} (a scanned or changed list)", None


def run_hopped_documents(src, fetch_text, fetch_bytes, *, retrieved_at, sleep=None):
    """A list page linking one page per notice (Caddo LA, 2026-12-28), each
    notice page linking exactly one list file: every notice is read, its own
    printed sale date kept. A notice whose date has passed is skipped. Any
    page or file that cannot be read makes the run FAILED (nothing closes);
    a page with no notice link is FAILED too, never EMPTY.
    -> (status, records, category, detail, empty_signal)."""
    import time  # noqa: PLC0415
    from harvesters.otc.adapters.tabular import find_document_link, hop_links  # noqa: PLC0415
    cfg = src.config
    pause = sleep or time.sleep
    recs_all, unread, past, read = [], 0, 0, 0
    try:
        pages = hop_links(fetch_text(src.url), src.url, cfg.hop_link_pattern)
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
    if not pages:
        return "FAILED", [], "PARSE_NO_TABLE", "no notice page linked from the list page", None
    for page in pages:
        try:
            pause(OKTR_PAUSE_SECONDS)
            picked = find_document_link(fetch_text(page), page, cfg)
            if picked is None:
                return "FAILED", [], "PARSE_NO_TABLE", "a notice page links no list file", None
            doc_url, link_text = picked
            pause(OKTR_PAUSE_SECONDS)
            data = fetch_bytes(doc_url)
        except ValueError as exc:
            return "FAILED", [], "PARSE_NO_TABLE", str(exc), None
        except Exception as exc:  # noqa: BLE001
            status = getattr(getattr(exc, "response", None), "status_code", None)
            return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
        name = doc_url.rstrip("/").rsplit("/", 1)[-1]
        if not data.startswith(PDF_MAGIC):
            return "FAILED", [], "PARSE_FORMAT_CHANGE", f"linked file {name} is not a PDF", None
        out = _read_linked_file(cfg, data, name, doc_url, link_text, retrieved_at=retrieved_at)
        if out[0] != "READ":
            return out
        _, recs, adapter, sale_day = out
        if sale_day is not None and sale_day < retrieved_at.date():
            past += 1
            continue
        if not recs:
            return "FAILED", [], "PARSE_FORMAT_CHANGE", f"no identifier row in {name} (a scanned or changed list)", None
        read += 1
        unread += adapter.unread_rows
        recs_all.extend(recs)
    print(f"{cfg.source_id}: notices read={read} past={past} rows={len(recs_all)} unread={unread}")
    if not recs_all:
        return "EMPTY", [], None, None, "past_cycle"
    if unread:
        return "INCOMPLETE", recs_all, "PARSE_FORMAT_CHANGE", f"{unread} listed row(s) not read", None
    return "COMPLETE", recs_all, None, None, None


def run_html_text_blocks(src, fetch_text, *, retrieved_at, fixture: str | None = None):
    """A county page printing its list as labelled text (St. Croix / Wood WI,
    2026-12-28): the page text after cfg.text_after, read as text blocks
    (block_start / line_pattern / line_columns). A block that does not match is
    an unread row (INCOMPLETE); a missing section heading or no block at all is
    FAILED (never EMPTY - neither page states an empty list in that section).
    -> (status, records, category, detail, empty_signal)."""
    from harvesters.otc.adapters.tabular import html_page_text, text_block_rows  # noqa: PLC0415
    cfg = src.config
    try:
        html = Path(fixture).read_text(encoding="utf-8") if fixture else fetch_text(src.url)
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
    adapter = TabularListAdapter(cfg)
    try:
        missed: list[int] = []
        rows = text_block_rows(html_page_text(html, cfg.text_after), cfg.block_start, cfg.line_pattern, cfg.line_columns,
                               id_pattern=cfg.id_pattern, unread=missed)
        adapter.unread_rows += len(missed)
        recs = adapter.parse_rows(rows, retrieved_at=retrieved_at, document_name=src.url.rsplit("/", 1)[-1])
    except Exception as exc:  # noqa: BLE001 - an unreadable page is a format change, never "empty"
        return "FAILED", [], "PARSE_FORMAT_CHANGE", type(exc).__name__, None
    print(f"{cfg.source_id}: page rows={len(recs)} bad-id={adapter.rejected_ids} unread={adapter.unread_rows}")
    if recs and unread_detail(adapter):
        return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", unread_detail(adapter), None
    if recs:
        return "COMPLETE", recs, None, None, None
    return "FAILED", [], "PARSE_NO_TABLE", "no listing block in the page section", None


def unread_detail(adapter) -> str | None:
    """Why a list that gave rows was not read in full (count only), else None."""
    return f"{adapter.unread_rows} listed row(s) not read" if adapter.unread_rows else None


AL_PAUSE_SECONDS = 4          # between two transcript files: one file at a time, politely
_AL_PAGE: dict = {}           # one run's read of the ADOR page: {"links": {...}} or {"failed": (category, detail)}


def run_al_transcript(src, fetch_text, fetch_bytes, *, retrieved_at, fixture: str | None = None, sleep=None):
    """One county transcript of the Alabama Department of Revenue
    (harvesters/otc/adapters/alabama_transcripts.py). The land-sales page is
    read ONCE per run and every file link comes from it by its county label; a
    page that could not be read, or a county whose link is missing, is FAILED.
    A refusal (HTTP 401 / 403 / 429) ends the run's requests to the site: the
    files not read are FAILED with the same category, and nothing closes.
    Offline, `fixture` is a directory holding <county code>.pdf per file (one
    without a file is FAILED). -> (status, records, category, detail, empty_signal)."""
    from harvesters.otc.adapters import alabama_transcripts as ALT  # noqa: PLC0415
    import time  # noqa: PLC0415
    cfg = src.config
    doc_url = None
    try:
        if fixture:
            data = (Path(fixture) / f"{cfg.code}.pdf").read_bytes()
        else:
            if not _AL_PAGE:
                _AL_PAGE["links"] = ALT.transcript_links(fetch_text(src.url), src.url)
                print(f"{cfg.source_id}: {len(_AL_PAGE['links'])} transcript file(s) linked on the page")
            if "failed" in _AL_PAGE:
                return "FAILED", [], _AL_PAGE["failed"][0], f"not requested: {_AL_PAGE['failed'][1]}", None
            doc_url = ALT.link_for(cfg, _AL_PAGE["links"])
            if doc_url is None:
                return "FAILED", [], "PARSE_NO_TABLE", f"no transcript linked for '{cfg.label}' on the page", None
            (sleep or time.sleep)(AL_PAUSE_SECONDS)
            data = fetch_bytes(doc_url)
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        cat, detail = transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else "")
        if not fixture and (not _AL_PAGE or status in (401, 403, 429)):
            _AL_PAGE["failed"] = (cat, detail)
        return "FAILED", [], cat, detail, None
    try:
        parse = ALT.read_file(cfg, data, retrieved_at=retrieved_at, document_url=doc_url)
    except Exception as exc:  # noqa: BLE001 - an unreadable file is a format change, never "empty"
        return "FAILED", [], "PARSE_FORMAT_CHANGE", type(exc).__name__, None
    status, cat, detail = ALT.read_outcome(parse, today=retrieved_at.date())
    # Counts and the county label only - never a row value.
    print(f"{cfg.source_id}: {cfg.label}: list dated {parse.list_as_of} pages={parse.pages} rows={len(parse.records)} "
          f"rejected={parse.rejected} no-parcel={parse.parcel_dropped} description-withheld={parse.description_withheld}")
    if status == "FAILED":
        return "FAILED", [], cat, detail, None
    return status, parse.records, cat, detail, ("empty_list" if status == "EMPTY" else None)


def link_property_pages(cfg, recs, fetch_text, *, offline: bool) -> int:
    """The source's own per-property page on each record (tabular.attach_property_pages).
    When the config names the source's listed-on-page file, it is read first; a
    failed read links nothing and drops nothing (the rows keep their listing page
    as the acquisition path). Offline (fixture) runs make no request. Counts only."""
    from harvesters.otc.adapters.tabular import attach_property_pages, listed_ids  # noqa: PLC0415
    if getattr(cfg, "property_page", None) is None or not recs:
        return 0
    listed = None
    if cfg.property_page_listed_url:
        if offline or fetch_text is None:
            print(f"{cfg.source_id}: per-property pages not linked (offline run; the listed-on-page file is not read)")
            return 0
        try:
            listed = listed_ids(fetch_text(cfg.property_page_listed_url), cfg.property_page_listed_column)
        except Exception as exc:  # noqa: BLE001 - never fatal: the rows stay, unlinked
            print(f"{cfg.source_id}: per-property pages not linked ({type(exc).__name__} reading the listed-on-page file)")
            return 0
    n = attach_property_pages(recs, cfg, listed)
    print(f"{cfg.source_id}: per-property page linked on {n} of {len(recs)} row(s)"
          + (f" (listed-on-page file: {len(listed)} identifier(s))" if listed is not None else ""))
    return n


def services_root(layer_url: str) -> str | None:
    """'https://host/<org>/arcgis/rest/services' for an ArcGIS layer URL, else None."""
    m = re.match(r"^(https://[^?#]+?/rest/services)/", layer_url or "")
    return m.group(1) if m else None


def newer_services(cfg, listing: dict) -> list[str]:
    """Service names in an ArcGIS `/rest/services?f=json` listing that match
    cfg.successor_service_pattern for a year LATER than the configured
    layer's own year. Names only - a services listing carries no row."""
    pat = re.compile(cfg.successor_service_pattern, re.IGNORECASE)
    m = re.search(r"/rest/services/(?:[^/]+/)*?([^/]+)/(?:Feature|Map)Server", cfg.layer_url or "")
    own = pat.search(m.group(1)) if m else None
    if not own:
        return []
    own_year = int(own.group("year"))
    out = []
    for svc in (listing or {}).get("services") or []:
        name = str((svc or {}).get("name") or "").rsplit("/", 1)[-1]
        hit = pat.search(name)
        if hit and int(hit.group("year")) > own_year and name not in out:
            out.append(name)
    return sorted(out)


def successor_check(cfg, fetch_json) -> list[str] | None:
    """WY-2 (2026-11-08): a superseded, year-named list is never read again,
    so the county's NEXT list would go unnoticed. One request for the org's
    services listing (names only); a ::warning when a later year's service is
    published. Never fatal; never changes the read's status. None = not
    checked (no pattern, no transport, or the listing could not be read)."""
    if not getattr(cfg, "successor_service_pattern", None) or fetch_json is None:
        return None
    root = services_root(cfg.layer_url)
    if not root:
        return None
    try:
        listing = fetch_json(f"{root}?f=json")
    except Exception as exc:  # noqa: BLE001 - a discovery check never stops the run
        print(f"{cfg.source_id} [{cfg.county}]: next-list check not done ({type(exc).__name__} reading the services listing)")
        return None
    newer = newer_services(cfg, listing)
    if newer:
        print(f"::warning title=harvest_{cfg.state.lower()}::{cfg.source_id} [{cfg.county}]: the county's ArcGIS org now "
              f"publishes a later list service: {', '.join(newer)} - wire it in harvesters/otc/adapters/expansion.py "
              f"after checking its fields (this source is superseded and is not read)")
    else:
        print(f"{cfg.source_id} [{cfg.county}]: next-list check - no later list service published yet")
    return newer


def run_source(src, fetch_json, fetch_text, *, retrieved_at, fixture: str | None = None, fetch_bytes=None, post_text=None):
    """-> (status, records, category, detail, empty_signal)."""
    cfg = src.config
    if getattr(cfg, "superseded", None) and not fixture:
        # The county's own pages say this list's sale is over and name the
        # next one (Albany WY: the 2026 sale; owner decision 2026-10-26 to
        # close its rows). No request is made; the read is EMPTY with its own
        # signal, so the sync's close-out closes the stored rows - closed, never
        # sold (no result is published).
        return "EMPTY", [], None, None, "superseded_list"
    if src.kind == "arcgis":
        if fixture:
            payload = json.loads(Path(fixture).read_text(encoding="utf-8"))
            fj = lambda url: payload  # noqa: E731 - one page fixture
            if getattr(cfg, "keyset", False):
                import dataclasses  # noqa: PLC0415 - a one-page fixture has no object-id batches to walk
                cfg = dataclasses.replace(cfg, keyset=False)
        else:
            fj = fetch_json
        res = AG.fetch_all(cfg, fj, retrieved_at=retrieved_at)
        if res.outcome == "FAILED":
            return "FAILED", [], CATEGORY_MAP.get(res.error_category, res.error_category), res.error_detail, None
        if res.duplicates_collapsed:
            print(f"  {cfg.source_id}: {res.duplicates_collapsed} identical repeat listing(s) on one page collapsed (count only)")
        if res.outcome == "EMPTY" and res.skipped_cycle:
            # Every row belongs to a sale cycle the county has published no date
            # for (e.g. last year's list): no current inventory - its own signal.
            return "EMPTY", [], None, None, "past_cycle"
        return res.outcome, res.records, None, None, ("empty_layer" if res.outcome == "EMPTY" else None)
    if src.kind == "epropertyplus":
        # Tennessee (2026-10-08): a land bank's ePropertyPlus portal, paged.
        from harvesters.otc.adapters import epropertyplus as EPP  # noqa: PLC0415
        if fixture:
            pages = json.loads(Path(fixture).read_text(encoding="utf-8"))
            pages = pages if isinstance(pages, list) else [pages]
            fj = lambda url: pages[min(int(re.search(r"page=(\d+)", url).group(1)), len(pages)) - 1]  # noqa: E731
        else:
            fj = fetch_json
        res = EPP.fetch_all(cfg, fj, retrieved_at=retrieved_at)
        if res.outcome == "FAILED":
            return "FAILED", [], res.error_category, res.error_detail, None
        print(f"{cfg.source_id}: portal size={res.size} read={res.rows_read} offered={len(res.records)} "
              f"not-offered={res.excluded_status} bad-id={res.rejected_ids} duplicate={res.duplicates} "
              f"shared-point-coordinates-withheld={res.shared_point_withheld}")
        if res.outcome == "INCOMPLETE":
            return "INCOMPLETE", res.records, res.error_category, res.error_detail, None
        return res.outcome, res.records, None, None, ("no_offered_status" if res.outcome == "EMPTY" else None)
    if src.kind == "paged_table":
        # New-sources sprint (2026-10-26): a server-side paged HTML table (Genesee County Land Bank, MI).
        from harvesters.otc.adapters import paged_table as PT  # noqa: PLC0415
        if fixture:
            pages = json.loads(Path(fixture).read_text(encoding="utf-8"))   # [page 1 html, page 2 html, ...]
            it = iter(pages)

            def pt(url, data):
                return next(it)
        else:
            pt = post_text
        if pt is None:
            return "FAILED", [], "UNKNOWN", "no POST transport", None
        res = PT.fetch_all(cfg, pt, retrieved_at=retrieved_at, sleep=(lambda s: None) if fixture else None)
        print(f"{cfg.source_id}: pages={res.pages} listings={res.total} read={res.rows_read} kept={len(res.records)} "
              f"not-offered={res.excluded_status} bad-id={res.rejected_ids} unanswered-parts={res.unanswered_parts}")
        if res.outcome == "FAILED":
            return "FAILED", [], res.error_category, res.error_detail, None
        return res.outcome, res.records, None, None, ("empty_list" if res.outcome == "EMPTY" else None)
    if src.kind == "tax_sale_info":
        # New-sources sprint (2026-10-26): Tax-Sale.info catalogs (Michigan).
        from harvesters.otc.adapters import tax_sale_info as TSI  # noqa: PLC0415
        if fixture:
            pages = json.loads(Path(fixture).read_text(encoding="utf-8"))   # {url: text}

            def ft(url):
                return pages[url]
        else:
            ft = fetch_text
        res = TSI.fetch_county(cfg, ft, retrieved_at=retrieved_at)
        if res.outcome == "FAILED":
            return "FAILED", [], res.error_category, res.error_detail, None
        if res.catalogs:
            print(f"{cfg.source_id} [{cfg.county}]: catalogs={res.catalogs} read={res.rows_read} kept={len(res.records)} "
                  f"no-parcel={res.rejected}")
        if res.outcome == "INCOMPLETE":
            return "INCOMPLETE", res.records, res.error_category, res.error_detail, None
        return res.outcome, res.records, None, None, ("no_catalog_listed" if res.outcome == "EMPTY" else None)
    if src.kind == "sc_flc_pdf":
        from harvesters.otc.adapters import sc_flc  # noqa: PLC0415
        try:
            data = Path(fixture).read_bytes() if fixture else fetch_bytes(src.url)
        except Exception as exc:  # noqa: BLE001
            status = getattr(getattr(exc, "response", None), "status_code", None)
            return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
        res = sc_flc.parse_document(cfg.source_id, data, retrieved_at=retrieved_at)
        outcome = sc_flc.outcome(res)
        if outcome == "FAILED":
            return "FAILED", [], "PARSE_FORMAT_CHANGE", res.error or f"rejected={dict(res.rejected)}", None
        # Greenville SC (2026-12-10): an EMPTY read on the county's own statement carries that signal.
        empty = "empty_marker" if res.empty_statement else "no_qualifying_row"
        return outcome, res.records, None, None, (empty if outcome == "EMPTY" else None)
    if src.kind == "xlsx_flc_lists":
        from harvesters.otc.adapters import sc_flc  # noqa: PLC0415
        try:
            html = fetch_text(src.url)
            links = sc_flc.year_list_links(html, src.url)
            current = [(y, u) for y, u in links if sc_flc.list_year_past_redemption(y, retrieved_at.date())]
            recs, rejected, unread = [], 0, 0
            for year, url in current:
                adapter = TabularListAdapter(cfg)
                for r in adapter._records(sc_flc.xlsx_rows(fetch_bytes(url)), retrieved_at=retrieved_at, document_name=None):
                    r.provenance["tax_sale_year"] = f"the '{year} FLC List' workbook (past the redemption period)"
                    r.provenance["document"] = url
                    recs.append(r)
                rejected += adapter.rejected_ids
                unread += adapter.unread_rows
        except Exception as exc:  # noqa: BLE001
            status = getattr(getattr(exc, "response", None), "status_code", None)
            return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
        if not links:
            return "FAILED", [], "PARSE_NO_TABLE", "no '<YEAR> FLC List' workbook linked", None
        if rejected:
            print(f"{cfg.source_id}: {rejected} non-identifier row(s) skipped (note lines / section words)")
        if current and not recs:
            # Lists past redemption exist but no row carried an identifier: a format change, never "empty".
            return "FAILED", [], "PARSE_FORMAT_CHANGE", f"no identifier row in {len(current)} list(s)", None
        if recs and unread:
            return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", f"{unread} listed row(s) not read", None
        return ("COMPLETE", recs, None, None, None) if recs else ("EMPTY", [], None, None, "no_list_past_redemption")
    if src.kind == "al_transcript":
        return run_al_transcript(src, fetch_text, fetch_bytes, retrieved_at=retrieved_at, fixture=fixture)
    if src.kind == "linked_document":
        return run_linked_document(src, fetch_text, fetch_bytes, retrieved_at=retrieved_at, fixture=fixture)
    if src.kind == "latest_dated_document":
        return run_latest_dated_document(src, fetch_text, fetch_bytes, retrieved_at=retrieved_at, fixture=fixture)
    if src.kind == "wp_posts":
        # Elk County PA (2026-12-16): one post per property on the county's own site, read once as JSON.
        from harvesters.otc.adapters.tabular import labelled_posts_rows  # noqa: PLC0415
        try:
            posts = json.loads(Path(fixture).read_text(encoding="utf-8")) if fixture else fetch_json(src.url)
        except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
            status = getattr(getattr(exc, "response", None), "status_code", None)
            return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
        if not isinstance(posts, list):
            return "FAILED", [], "PARSE_FORMAT_CHANGE", "the listing is not a list of posts", None
        if not posts:
            return "EMPTY", [], None, None, "empty_list"
        adapter = TabularListAdapter(cfg)
        keep = tuple(x for x in cfg.line_columns if adapter.field_for(x))
        recs = adapter.parse_rows(labelled_posts_rows(posts, cfg.line_columns, keep), retrieved_at=retrieved_at)
        print(f"{cfg.source_id}: posts={len(posts)} offered={len(recs)} excluded={adapter.excluded_status} "
              f"bad-id={adapter.rejected_ids}")
        unread = len(posts) - len(recs) - adapter.excluded_status
        if len(posts) >= WP_PAGE:
            return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", "the listing fills its page; more posts may exist", None
        if not recs:
            return "FAILED", [], "PARSE_FORMAT_CHANGE", "no post carrying the configured labels", None
        if unread:
            return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", f"{unread} listed row(s) not read", None
        return "COMPLETE", recs, None, None, None
    if src.kind == "html_text_blocks":
        return run_html_text_blocks(src, fetch_text, retrieved_at=retrieved_at, fixture=fixture)
    if src.kind in ("csv", "pdf_table", "browser_csv", "pdf_text_lines", "xlsx", "pdf_columns"):
        # AVAILABLE expansion (2026-10-04): a published CSV file (St. Louis LRA)
        # or a text PDF's tables (Fayette PA repository list). Arizona
        # (2026-11-30): a CSV the page builds in the browser (Maricopa State CP,
        # read by a headless click - browser_download_text) and a text PDF
        # printed as lines (Navajo back-tax list - pdf_text_line_rows).
        try:
            if src.kind == "csv":
                text = Path(fixture).read_text(encoding="utf-8-sig") if fixture else fetch_text(src.url)
            elif src.kind == "browser_csv":
                text = Path(fixture).read_text(encoding="utf-8-sig") if fixture else browser_download_text(cfg)
            else:
                data = Path(fixture).read_bytes() if fixture else fetch_bytes(src.url)
        except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
            status = getattr(getattr(exc, "response", None), "status_code", None)
            return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
        adapter = TabularListAdapter(cfg)
        name = src.url.rsplit("/", 1)[-1]
        try:
            if src.kind in ("csv", "browser_csv"):
                recs = adapter.parse_csv(text.lstrip("\ufeff"), retrieved_at=retrieved_at, document_name=name)
            elif src.kind == "xlsx":
                # 2026-12-10 (Erie PA): one workbook at a fixed URL, its configured
                # sheet (document_sheet; "*" = the only sheet). Not a workbook -> FAILED.
                from harvesters.otc.adapters.tabular import workbook_sheet_rows  # noqa: PLC0415
                if data[:2] != XLSX_MAGIC:
                    raise ValueError("not an XLSX workbook")
                recs = adapter.parse_rows(workbook_sheet_rows(data, cfg.document_sheet),
                                          retrieved_at=retrieved_at, document_name=name)
            elif src.kind == "pdf_text_lines":
                from harvesters.otc.adapters.tabular import pdf_text_line_rows  # noqa: PLC0415
                missed: list[int] = []
                recs = adapter.parse_rows(pdf_text_line_rows(data, cfg.line_pattern, cfg.line_columns,
                                                             id_pattern=cfg.id_pattern, unread=missed),
                                          retrieved_at=retrieved_at, document_name=name)
                adapter.unread_rows += len(missed)
            elif src.kind == "pdf_columns":
                from harvesters.otc.adapters.tabular import pdf_column_rows, pdf_text  # noqa: PLC0415
                cells = pdf_column_rows(data, cfg.pdf_columns)
                recs = adapter.parse_rows(cells, retrieved_at=retrieved_at, document_name=name)
                if cfg.text_id_pattern:
                    printed = set(re.findall(rf"(?m)^(?:{cfg.text_id_pattern})(?= )", pdf_text(data)))
                    adapter.unread_rows += len(printed - {row[0] for row in cells if row})
            else:
                from harvesters.otc.adapters.tabular import pdf_table_rows  # noqa: PLC0415
                recs = adapter.parse_rows(pdf_table_rows(data), retrieved_at=retrieved_at, document_name=name)
        except Exception as exc:  # noqa: BLE001 - an unreadable file is a format change, never "empty"
            return "FAILED", [], "PARSE_FORMAT_CHANGE", type(exc).__name__, None
        if adapter.rejected_ids or adapter.excluded_status:
            print(f"{cfg.source_id}: {adapter.rejected_ids} non-identifier row(s), "
                  f"{adapter.excluded_status} row(s) whose own status is not an offer - skipped")
        link_property_pages(cfg, recs, fetch_text, offline=bool(fixture))
        if recs and unread_detail(adapter):
            return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", unread_detail(adapter), None
        if recs:
            return "COMPLETE", recs, None, None, None
        if adapter.excluded_status and not adapter.rejected_ids:
            # Every row read, none carrying the source's own offered status: the source's statement.
            return "EMPTY", [], None, None, "no_offered_status"
        return "FAILED", [], "PARSE_NO_TABLE", "no row carrying the configured columns", None
    # html_table
    try:
        html = Path(fixture).read_text(encoding="utf-8") if fixture else fetch_text(src.url)
    except Exception as exc:  # noqa: BLE001 - transport failure is FAILED, never zero
        status = getattr(getattr(exc, "response", None), "status_code", None)
        return "FAILED", [], transport_category(exc), f"{type(exc).__name__}" + (f" HTTP {status}" if status else ""), None
    adapter = TabularListAdapter(cfg)
    recs = adapter.parse_html_table(html, retrieved_at=retrieved_at)
    link_property_pages(cfg, recs, fetch_text, offline=bool(fixture))
    if adapter.rejected_ids or adapter.excluded_status:
        print(f"{cfg.source_id}: {adapter.rejected_ids} non-identifier row(s), "
              f"{adapter.excluded_status} row(s) whose own status is not an offer - skipped")
    if recs and adapter.identity_only_rows:
        # Audit B10 (2026-10-29): rows published with every data cell blank
        # (the county mid-update) are not a complete read - nothing closes,
        # and the sync keeps those rows' stored list values.
        return ("INCOMPLETE", recs, "PARSE_FORMAT_CHANGE",
                f"{adapter.identity_only_rows} row(s) published with only their identifier", None)
    if unread_detail(adapter):
        return "INCOMPLETE", recs, "PARSE_FORMAT_CHANGE", unread_detail(adapter), None
    if recs:
        return "COMPLETE", recs, None, None, None
    if adapter.empty_statement:
        return "EMPTY", [], None, None, "empty_marker"
    if getattr(cfg, "page_empty_patterns", ()) and page_states_empty(html, cfg.page_empty_patterns):
        return "EMPTY", [], None, None, "sale_concluded"
    print(f"{cfg.source_id}: no table carrying the configured columns; page structure {table_header_digest(html)}")
    return "FAILED", [], "PARSE_NO_TABLE", "no table carrying the configured columns", None


def browser_download_text(cfg, *, timeout_ms: int = 120_000) -> str:
    """The text of a file a page builds in the browser (Arizona 2026-11-30:
    Maricopa's Blazor page offers the State CP list only as a blob: download).
    Opens cfg.list_url headless with the project's User-Agent, clicks the
    visible links in cfg.browser_clicks, then the one button whose text is
    cfg.browser_button AND whose parent text carries cfg.browser_button_context
    - never another file's button. No form is filled, nothing is logged in.
    Any failure raises: the read is FAILED, never zero rows."""
    from playwright.sync_api import sync_playwright  # noqa: PLC0415 - only this source kind needs it
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page(user_agent=USER_AGENT, accept_downloads=True)
            page.goto(cfg.list_url, wait_until="load", timeout=timeout_ms)
            # A Blazor page ignores clicks until its circuit has connected (2026-12-01: the
            # first run clicked at once and found no button). Settle, click, and wait for
            # the button to appear; one more click if the first was swallowed.
            page.wait_for_timeout(6_000)
            target = page.get_by_text(cfg.browser_button, exact=True).first
            for text in cfg.browser_clicks:
                for attempt in range(3):
                    page.locator("a", has_text=text).first.click(timeout=timeout_ms)
                    try:
                        target.wait_for(state="visible", timeout=20_000)
                        break
                    except Exception:  # noqa: BLE001 - retried; the count check below decides
                        page.wait_for_timeout(3_000)
            buttons = [b for b in page.get_by_text(cfg.browser_button, exact=True).all()
                       if cfg.browser_button_context.lower() in (b.evaluate("e => e.parentElement.innerText") or "").lower()]
            if len(buttons) != 1:
                raise RuntimeError(f"{len(buttons)} '{cfg.browser_button}' button(s) beside '{cfg.browser_button_context}'")
            with page.expect_download(timeout=timeout_ms) as dl:
                buttons[0].click()
            path = dl.value.path()
            return Path(path).read_text(encoding="utf-8-sig")
        finally:
            browser.close()


def page_states_empty(html: str, patterns) -> bool:
    """The page's own words (tags, scripts and styles stripped) match one of
    the source's configured "list no longer posted" statements."""
    import html as _html  # noqa: PLC0415
    text = re.sub(r"<(script|style)\b.*?</\1>", " ", html or "", flags=re.S | re.I)
    text = _html.unescape(re.sub(r"<[^>]+>", " ", text))
    text = re.sub(r"\s+", " ", text)
    return any(re.search(p, text, re.I) for p in patterns)


def table_header_digest(html: str, *, max_tables: int = 6, max_cells: int = 12) -> str:
    """What tables a page carries, for a public log: the count, and each table's
    first-row cell texts (column headings), digits masked, 40 characters each.
    Structure only - never a data row (2026-11-07: Morgan CO's deed-auction page
    stopped matching and the sandbox cannot read the page)."""
    import re  # noqa: PLC0415
    try:
        from bs4 import BeautifulSoup  # noqa: PLC0415
    except ImportError:
        return "unavailable (bs4 not installed)"
    soup = BeautifulSoup(html or "", "html.parser")
    tables = soup.find_all("table")
    parts = []
    for tb in tables[:max_tables]:
        row = tb.find("tr")
        cells = row.find_all(["th", "td"]) if row else []
        heads = [re.sub(r"\d", "9", " ".join(c.get_text(" ", strip=True).split()))[:40] for c in cells[:max_cells]]
        parts.append(f"[{' | '.join(heads)}]")
    return f"{len(tables)} table(s) " + (" ".join(parts) if parts else "(none)")


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--state", required=True)
    ap.add_argument("--fixture", action="append", default=[], help="SOURCE_ID=path (offline; no request)")
    ap.add_argument("--out-dir", default=str(OUT))
    a = ap.parse_args(argv)
    st = a.state.upper()
    fixtures = dict(f.split("=", 1) for f in a.fixture)
    import source_publication as SP  # noqa: PLC0415
    reg, review_report = SP.registry_with_reviews(st) if not fixtures else SP.registry_with_reviews(st, reviews={})
    problems = gate(st, reg=reg)
    if problems and not fixtures:
        for p in problems:
            print(f"::error title=harvest_{st.lower()}::{p} - 0 requests made")
        return 2
    out = Path(a.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    retrieved_at = datetime.now(timezone.utc).replace(microsecond=0)
    fetch_json = fetch_text = fetch_bytes = post_text = None
    if not fixtures:
        import requests  # noqa: PLC0415 - only after the gate passed
        session = requests.Session()
        session.headers["User-Agent"] = USER_AGENT

        def fetch_json(url):
            r = session.get(url, timeout=60)
            r.raise_for_status()
            return r.json()

        page_headers = dict(PAGE_HEADERS)      # emptied for a source configured with project_user_agent

        def fetch_text(url):
            r = session.get(url, timeout=60, headers=page_headers)
            r.raise_for_status()
            return r.text

        def fetch_bytes(url):
            r = session.get(url, timeout=60, headers=page_headers)
            r.raise_for_status()
            return r.content

        def post_text(url, data):
            # A form POST in the same session (cookies kept): server-side paged tables.
            r = session.post(url, data=data, timeout=60, headers=PAGE_HEADERS)
            r.raise_for_status()
            return r.text
    sources, gated = runnable_sources(st, reg)
    if fixtures:
        # Offline (tests): every configured source with a fixture is parsed;
        # nothing is synced from a fixture run.
        sources = [s for s in EX.SOURCES.get(st, ()) if s.config.source_id in fixtures]
        gated = [g for g in gated if g[0] not in fixtures]
    for sid, why in gated:
        print(f"{st} {sid} GATED publication={why} - 0 requests (an APPROVED review in the admin panel enables it)")
    per_county = defaultdict(list)
    records = []
    for src in sources:
        cfg = src.config
        if not fixtures:
            page_headers.clear()
            if not getattr(cfg, "project_user_agent", False):
                page_headers.update(PAGE_HEADERS)
        try:
            status, recs, cat, detail, empty = run_source(src, fetch_json, fetch_text, retrieved_at=retrieved_at,
                                                         fixture=fixtures.get(cfg.source_id), fetch_bytes=fetch_bytes,
                                                         post_text=post_text)
        except Exception as exc:  # noqa: BLE001 - one source never stops the others
            status, recs, cat, detail, empty = "FAILED", [], "UNKNOWN", type(exc).__name__, None
        # A record that fails validation is dropped (never written) and its
        # county read is INCOMPLETE - nothing is closed on an untrusted read.
        valid = [r for r in recs if not r.validate()]
        invalid = len(recs) - len(valid)
        # Audit B39 (2026-10-29): Morgan CO's deed-auction page read 105 rows of
        # which only 7 were distinct (each listing repeated), and the status file
        # recorded 105 - the registry's last row count overstated the source 15x.
        # A source's repeats of its own identity are one listing: counted and
        # reported here, never in the row count.
        valid, repeats = dedupe(valid, latest_sale=True)
        if repeats:
            print(f"::warning title=harvest_{st.lower()}::{cfg.source_id} [{cfg.county}]: {repeats} repeat listing(s) of "
                  f"an identifier already read from the same source (count only; row count is the distinct listings)")
        if invalid and status == "COMPLETE":
            status = "INCOMPLETE"
        if empty == "superseded_list" and not fixtures:
            successor_check(cfg, fetch_json)
        per_county[cfg.county].append((cfg, status, len(valid), cat, detail, empty, src.url))
        records += valid
        shapes = dict(Counter(shape(r.case_no) for r in valid).most_common(4))
        print(f"{st} {cfg.source_id} [{cfg.county}] {status} rows={len(valid)} invalid={invalid} "
              f"publication={SP.decision(reg.get(cfg.source_id))} id_shapes={shapes}"
              + (f" category={cat}" if cat else "") + (f" detail={detail}" if detail else "") + (f" empty={empty}" if empty else ""))
    # One identity per (county, source, case_no) - the upsert's conflict target; a batch
    # carrying it twice is rejected whole by Postgres. The FIRST source listing it wins
    # (SOURCES orders a county's current list before its previous-sales list).
    records, dupes = dedupe(records)
    if dupes:
        print(f"{st}: {dupes} duplicate identifier(s) dropped (first listing kept)")
    recorder = StatusRecorder(f"expansion_{st.lower()}", source_class="GOVERNMENT_DIRECT", source_id=f"expansion_{st.lower()}",
                              parser_version=PARSER_VERSION, path=out / f"harvest_{st.lower()}_status.json", state=st)
    # One status entry per (source, county) - never one merged verdict per
    # county. 2026-10-09: Detroit Land Bank lots read COMPLETE (30,706 rows)
    # while Detroit's programs layer (same county, Wayne) FAILED; the merged
    # county entry said FAILED, so the sync skipped every lot row and 30,758
    # rows kept their 2026-10-06 last read. Each source's own read now
    # decides what of THAT source is written or closed.
    unit_rows = Counter((r.county, r.source_id) for r in records)
    for county, results in per_county.items():
        for cfg, status, rows, cat, detail, empty, url in combine_unit_results(results, unit_rows, county):
            sid = cfg.source_id
            if status == "FAILED":
                cat = cat if cat in ERROR_CATEGORIES else "UNKNOWN"
                recorder.failed(county, cat, f"{sid}: {detail or cat}", source_url=url, source_id=sid)
            elif status == "INCOMPLETE":
                recorder.incomplete(county, "PARSE_FORMAT_CHANGE", f"{sid}: {detail or 'record(s) failed validation'}",
                                    row_count=rows, source_url=url, parse_ok=True, source_id=sid)
            elif rows:
                recorder.complete(county, rows, source_url=url, source_id=sid)
            else:
                recorder.empty(county, empty or "empty_layer", source_url=url, source_id=sid)
    recorder.write()
    (out / f"harvest_{st.lower()}.json").write_text(json.dumps([r.to_harvest_row() for r in records], indent=2, sort_keys=True, default=str), encoding="utf-8")
    prows, paths = attach_purchase_paths(st, [r.to_properties_row() for r in records], harvest_date=retrieved_at.date().isoformat())
    (out / f"{st.lower()}_properties_rows.json").write_text(json.dumps(prows, indent=2, sort_keys=True, default=str), encoding="utf-8")
    print(f"{st}: verified acquisition path on {paths} of {sum(1 for r in prows if r.get('status') == 'active')} active row(s)")
    review = Counter(SP.decision(reg.get(r.source_id)) for r in records)
    print(f"{st}: {len(records)} record(s) across {len(per_county)} county unit(s); by source publication status: {dict(review)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
