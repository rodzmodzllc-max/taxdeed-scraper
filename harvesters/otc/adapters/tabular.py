"""Generic header-mapped tabular list adapter (CSV text or an HTML table).

This is the mechanism most of the Texas government struck-off / resale
lists the audit found would need (Camp, Hood, Fayette, Montgomery, Collin,
Brazoria, Dallas, Tom Green, Trinity, Grayson publish HTML tables; Travis
publishes XLSX). It is deliberately configuration-driven: a county is a
`TabularConfig` naming its column labels, its inventory type and what its
amount column means - never a county-specific parser.

It does NOT fetch. Bytes go in, `OtcRecord`s come out. Running it against
a live source requires (a) a verified TabularConfig, which only exists
after a human has fetched the list and read its columns, and (b) a
`gate.evaluate_source()` decision of allowed=True. Neither exists for any
Texas government source today.
"""
from __future__ import annotations

import csv
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta

from ...money import figure
from ..model import AmountKind, InventoryType, OtcRecord, PurchaseUrlKind, SourceAuthority
from .property_page import PropertyPage


@dataclass(frozen=True)
class ColumnMap:
    """Source column label -> record field. Labels are matched after
    lower-casing and whitespace/punctuation collapse, like the FL
    harvesters' HEADER_MAP."""
    case_no: tuple[str, ...]
    parcel: tuple[str, ...] = ()
    address: tuple[str, ...] = ()
    legal_desc: tuple[str, ...] = ()
    amount: tuple[str, ...] = ()
    status: tuple[str, ...] = ()
    # Six-state sprint. A label ending in "*" matches any header that
    # STARTS with it (e.g. "purchase amount to*" for "Purchase Amount to
    # 10/31/2026" - the date in such a label is read as the list's as-of).
    owner_name: tuple[str, ...] = ()
    certificate_no: tuple[str, ...] = ()
    sale_date: tuple[str, ...] = ()
    result_amount: tuple[str, ...] = ()
    eligible_date: tuple[str, ...] = ()
    land_use: tuple[str, ...] = ()          # the source's own property type wording (AVAILABLE expansion)


# Fields that identify a row (or filter it) rather than describe it.
IDENTITY_FIELDS = frozenset({"case_no", "parcel", "status"})


PUBLISHED_SALE_DATE_GRACE = 30   # days after a config's published sale date it still dates rows


def published_sale_date(cfg, retrieved_at):
    """cfg.published_sale_date as a date, or None once it is more than
    PUBLISHED_SALE_DATE_GRACE days before the read."""
    if not cfg.published_sale_date:
        return None
    day = date.fromisoformat(cfg.published_sale_date[0])
    read = retrieved_at.date() if isinstance(retrieved_at, datetime) else retrieved_at
    return day if read <= day + timedelta(days=PUBLISHED_SALE_DATE_GRACE) else None


@dataclass(frozen=True)
class TabularConfig:
    source_id: str
    state: str
    county: str
    source_authority: SourceAuthority
    inventory_type: InventoryType | None
    columns: ColumnMap
    amount_kind: AmountKind = AmountKind.NOT_PUBLISHED   # what the amount column IS, from its label
    list_url: str | None = None
    document_url: str | None = None
    purchase_url: str | None = None
    purchase_url_kind: PurchaseUrlKind | None = None
    # Every row of this table is a PAST sale listing (e.g. a "Previous Sales" table):
    # the record is closed; a result is stored only where a price column publishes one.
    past_listing: bool = False
    # Audit B10 (2026-10-29): a list whose every row normally carries its data
    # cells. A row published with only its identifier is marked
    # `identity_only_row` and the runner reads the list INCOMPLETE. Off by
    # default: several lists publish legitimately sparse rows (Oceana MI).
    data_cells_expected: bool = False
    # Regex with one group capturing a date in the DOCUMENT NAME/TITLE,
    # e.g. r"(\d{1,2}\.\d{1,2}\.\d{2,4})" for "6.2.2026_Resale_List.pdf".
    list_as_of_pattern: str | None = None
    list_as_of_formats: tuple[str, ...] = ("%m.%d.%Y", "%m.%d.%y", "%Y%m%d", "%m/%d/%Y", "%Y-%m-%d")
    columns_verified: bool = False   # True only after a human read the live list
    notes: str = ""
    record_source: str = "laft"      # "laft" | "certificate" | "auction" (six-state sprint)
    # Table selection when a page carries several tables with the same
    # columns: a header label every chosen table must / must not carry.
    header_required: tuple[str, ...] = ()
    header_forbidden: tuple[str, ...] = ()
    # Phrases that, alone in the table's first data row, are the source's own
    # statement that the table is empty (e.g. "no current sales").
    empty_phrases: tuple[str, ...] = ()
    # Five-state sprint. `empty_patterns`: regexes that, matching the only data
    # row, are the source's own statement that no list is posted (e.g. "The
    # 2026 Tax Sale is scheduled for <date>." in place of the list).
    empty_patterns: tuple[str, ...] = ()
    # 2026-11-30: a statement in the PAGE text (outside any table) that the
    # list is no longer posted - Oconee SC after its sale: "The 2026
    # Delinquent Tax Sale has concluded. The tax sale property list is no
    # longer available." Read only when no row was read; never a guess.
    page_empty_patterns: tuple[str, ...] = ()
    # The HTML id of the one table to read, when a page carries several
    # tables with the same columns (Dane County WI: available vs sold).
    table_id: str | None = None
    # A regex on the AMOUNT cell with named groups `bid` and `price` for a
    # source that writes a completed sale into it (Dane County WI:
    # "$1234.00 SOLD - $5678.00"): bid = the published minimum bid, price =
    # the published sale price, and the row's status is the source's own
    # word ("SOLD"). A cell that does not match is read as a plain amount.
    amount_sold_pattern: str | None = None
    # Per-row links the source publishes, by link text (lower-case, exact):
    # link text -> PurchaseUrlKind value (e.g. {"bid form": "bid_form"}).
    # Only a link on the row itself, on the source's own host, is taken.
    row_links: tuple[tuple[str, str], ...] = ()
    # AVAILABLE sprint (2026-10-02). A regex the identifier cell must match in
    # full: a row whose "identifier" is a note line or a word (a workbook's
    # footer, a section label) is not a property and is counted, never kept.
    id_pattern: str | None = None
    # AVAILABLE expansion (2026-10-04). The source's OWN status words that mean
    # the row is offered (e.g. St. Louis LRA Parcel_Status "Available"). When
    # set, a row whose status cell is any other word - or blank - is counted
    # (`excluded_status`) and never kept: availability is the source's
    # statement, never inferred from presence on a mixed inventory list.
    status_include: tuple[str, ...] = ()
    # The source's own status words that mean the row is NOT offered right now
    # (e.g. Fayette PA's "Bid Received": a bid is pending the taxing bodies'
    # consent). Counted in `excluded_status`, never kept.
    status_exclude: tuple[str, ...] = ()
    # Audit B22 (2026-10-29). The sale date the county publishes for this
    # whole list on its own page or document, when the list itself carries
    # no date column: (ISO date, where it is stated, quoted). Applied only to
    # an auction row with no date of its own, and only until
    # PUBLISHED_SALE_DATE_GRACE days after that date - a config left behind
    # after the county posts next year's list never dates the new rows.
    published_sale_date: tuple[str, str] | None = None
    # 2026-10-26 (Fayette PA): the ONE workbook sheet a source's XLSX list is
    # read from (matched case- and whitespace-insensitively). Other sheets -
    # e.g. a "Completed" sheet of finished sales - are never read.
    document_sheet: str | None = None

    # Acquisition-path sprint (2026-10-25). The source's own per-property page
    # (harvesters/otc/adapters/property_page.py), attached by
    # attach_property_pages(). `property_page_listed_url` names the source's own
    # file of the identifiers its page actually shows (St. Louis LRA: the
    # 'LRA Property For Sale' CSV - a parcel absent from it reads "No records
    # found" on the page); `property_page_listed_column` is that file's
    # identifier column. Without it every row with a valid identifier gets the
    # link.
    property_page: PropertyPage | None = None
    property_page_listed_url: str | None = None
    property_page_listed_column: str | None = None
    # Arizona (2026-11-30). A PDF whose rows are text lines, not a table
    # (Navajo's back-tax list): `line_pattern` is a regex whose groups are the
    # cells named by `line_columns` (the source's own column labels). A line the
    # pattern does not match is not a row - never a guess.
    line_pattern: str | None = None
    line_columns: tuple[str, ...] = ()
    # A list file the page builds in the browser (Maricopa's Blazor page:
    # a blob: download, no static URL). `browser_clicks` are the visible link
    # texts clicked in order to reach the button; `browser_button` is the
    # button's text and `browser_button_context` text its parent must carry
    # (so a different file's button is never clicked).
    browser_clicks: tuple[str, ...] = ()
    browser_button: str | None = None
    browser_button_context: str | None = None
    # Oklahoma county treasurers on oktaxrolls.com (2026-12-10). The list file
    # is linked from the county page's menu and its file name changes with each
    # upload ("county_owned_property5.pdf"), so it is found on every run, never
    # pinned: `document_link_pattern` (regex, case-insensitive) is matched
    # against the link's own text, its menu heading and its file name;
    # `document_link_exclude` (matched against the link text and file name only)
    # drops bid forms and instructions. Exactly one distinct file must match.
    document_link_pattern: str | None = None
    document_link_exclude: str | None = None
    # How the linked file is read: "pdf_table" (pdfplumber's tables, header-mapped)
    # or "pdf_text_blocks" (a list printed as text, one record per block).
    document_format: str = "pdf_table"
    # pdf_text_blocks: a record begins at a line matching `block_start` (full
    # match) and runs to the next one; its lines joined by newlines must match
    # `line_pattern` in full (re.DOTALL), its groups being the cells named by
    # `line_columns`. A block that does not match is never a row.
    block_start: str | None = None
    # The list's own date printed in the document ("UPDATED: 10/13/2026"): a
    # regex whose group 1 is the date. Never the retrieval or upload date.
    text_as_of_pattern: str | None = None
    # The document's own statement that nothing is listed ("Currently, we do not
    # have any county owned property"). Read only when no identifier is found.
    document_empty_patterns: tuple[str, ...] = ()
    # Every distinct match of this regex in the document text must be a record
    # read; each one missing counts as an unread row (the read is INCOMPLETE).
    text_id_pattern: str | None = None
    # Big-county lists (2026-12-16). Rows the list itself marks as not land (or
    # not open to bids): (mapped field, regex searched in that cell as printed). A matching
    # row is read, counted as excluded and never becomes a record.
    exclude_rows: tuple[tuple[str, str], ...] = ()
    # Mapped fields whose cell the PDF prints with stray spaces inside one
    # identifier ("0 1 . 0 8-03.."): every space is removed, nothing else.
    compact: tuple[str, ...] = ()
    # A text PDF with ruled-less columns at fixed positions: (label, left x) per
    # column, in order. A None label is a column never read - the owner's name
    # is cut away by position before any text of it is kept.
    pdf_columns: tuple[tuple[str | None, float], ...] = ()
    # A fixed-pitch (Courier) report, document_format "pdf_fixed_pitch" (Mercer
    # PA, 2026-12-22): (label, first character column) per column, in order. A
    # record is a line whose own text matches `fixed_pitch_record` (from its
    # start); continuation lines are never rows. A None label is a column never
    # read - the owner's name is cut away by character position.
    fixed_pitch_columns: tuple[tuple[str | None, int], ...] = ()
    fixed_pitch_record: str | None = None
    # The county page and its file are requested as taxdeed-scraper/1.0 (every
    # source added since 2026-12-16), not with browser headers.
    project_user_agent: bool = False
    # Cell fill colours (RGB, 0-1) under which a row of a PDF table is still
    # offered; a row on any OTHER fill is marked by the county and is not read
    # (Jefferson MO: green / blue = "an approved bid waiting on" payment).
    offered_fills: tuple[tuple[float, float, float], ...] = ()
    # New sources round (2026-12-28). `text_sale_date_pattern`: the sale /
    # bid date the document itself prints (group 1), for auction rows - each
    # notice its own date (Caddo LA's sealed-bid notices, Manitowoc WI's bid
    # deadline). A notice whose printed date has passed is not read.
    text_sale_date_pattern: str | None = None
    # `hop_link_pattern`: the list page links one page per notice (Caddo's
    # event pages, matched by URL, same host); each of those pages must link
    # exactly one document (document_link_pattern). Every notice is read.
    hop_link_pattern: str | None = None
    # html_text_blocks (2026-12-28): a county page printing its list as
    # labelled text, not a table (St. Croix / Wood WI). Only the page text
    # after `text_after` (regex, first match) is read, so a different section
    # of the page (sealed-bid sales) is never mistaken for this list.
    text_after: str | None = None


def listed_ids(text: str, column: str) -> set[str]:
    """The identifiers in the source's own listed-on-page CSV. A file
    without the column is a format change: ValueError, never an empty set."""
    reader = csv.DictReader(io.StringIO(text.lstrip("\ufeff")))
    if column not in (reader.fieldnames or []):
        raise ValueError(f"listed-ids file has no {column!r} column")
    return {(r.get(column) or "").strip() for r in reader if (r.get(column) or "").strip()}


def attach_property_pages(records: list[OtcRecord], cfg: TabularConfig, listed: set[str] | None) -> int:
    """Give each record the source's own per-property page as its purchase
    URL (property scope). `listed` = the identifiers the source says its page
    shows; None when the config names no such file. Rows without a page keep
    whatever they had - nothing is dropped. -> the number of rows linked."""
    page = cfg.property_page
    if page is None:
        return 0
    if cfg.property_page_listed_url and listed is None:
        return 0                     # the listed file could not be read: no link is guessed
    n = 0
    for r in records:
        if listed is not None and r.case_no not in listed:
            continue
        url = page.url_for(r.case_no)
        if not url:
            continue
        r.purchase_url, r.purchase_url_kind = url, page.kind
        r.provenance.update(page.provenance())
        if cfg.property_page_listed_url:
            r.provenance["purchase_url_listed_in"] = cfg.property_page_listed_url
        n += 1
    return n


# Cell tokens a source uses for "no value here" (never a published value).
NOT_A_VALUE = frozenset({"na", "none", "", "situs not available"})   # after _norm: "N/A" -> "na", "-" / "--" -> ""; Maricopa AZ: "SITUS NOT AVAILABLE"

def _norm(label: str) -> str:
    key = re.sub(r"[^a-z0-9()#. ]", "", (label or "").strip().lower())
    return re.sub(r"\s+", " ", key).strip()


def _amount(text: str | None) -> float | None:
    return figure(text)


# A date, a money figure or a phone number is never an identifier.
_NOT_AN_ID = re.compile(r"\d{1,2}[/-]\d{1,2}[/-]\d{2,4}|\$.*|\d{1,3}(?:,\d{3})*\.\d{2}|\(?\d{3}\)?[ -]\d{3}-\d{4}")


def identifier_like(text: str) -> bool:
    """The gate for a list without its own `id_pattern`: short, with a digit
    and no word ('TOTAL', 'Page 2 of 3', 'Parcels marked * were removed')."""
    return (len(text) <= 40 and re.search(r"\d", text) is not None and not re.search(r"[A-Za-z]{4}", text)
            and not _NOT_AN_ID.fullmatch(text))


def carries_identifier(text: str) -> bool:
    """Is a rejected identifier cell a property the reader could not read
    ('01-02-0004 & 01-02-0005', a digit too many) and not a note or a footer?
    Then the list was not read in full."""
    return (len(re.findall(r"\d", text)) >= 6 and not re.search(r"[A-Za-z]{4}", text)
            and not _NOT_AN_ID.fullmatch(text))


def list_as_of_from_name(name: str | None, cfg: TabularConfig) -> date | None:
    """The list's own date from its document name - or None. Never today."""
    if not name or not cfg.list_as_of_pattern:
        return None
    m = re.search(cfg.list_as_of_pattern, name)
    if not m:
        return None
    for fmt in cfg.list_as_of_formats:
        try:
            return datetime.strptime(m.group(1), fmt).date()
        except ValueError:
            continue
    return None


DATE_IN_LABEL = re.compile(r"(\d{1,2}/\d{1,2}/\d{4})")


def _date(text: str | None) -> date | None:
    # A date may carry a time after it ("10/6/2026 1:00 PM" - a bid deadline).
    token = (text or "").strip().split(" ")[0]
    for fmt in ("%m/%d/%Y", "%m/%d/%y", "%Y-%m-%d"):
        try:
            return datetime.strptime(token, fmt).date()
        except ValueError:
            continue
    return None


class TabularListAdapter:
    def __init__(self, cfg: TabularConfig) -> None:
        self.cfg = cfg
        # A label may fill several fields (e.g. CERT # is both the record id
        # and the certificate number), so each maps to a tuple of fields.
        self._lookup: dict[str, tuple[str, ...]] = {}
        self._prefixes: list[tuple[str, str]] = []
        for field_name, labels in vars(cfg.columns).items():
            for label in labels:
                if label.endswith("*"):
                    self._prefixes.append((_norm(label[:-1]), field_name))
                else:
                    self._lookup[_norm(label)] = self._lookup.get(_norm(label), ()) + (field_name,)
        self.empty_statement = False
        self.label_as_of: date | None = None
        self._row_links: list[dict[str, str]] = []
        self.rejected_ids = 0
        # Properties the list carries and this read did not: a rejected cell
        # that holds an identifier, a row of another table with the same
        # header, a text line that opens with an identifier but did not match.
        # The runner then reads the list INCOMPLETE.
        self.unread_rows = 0
        # Rows carrying only their identifier while the list's header names
        # data columns (audit B10, 2026-10-29: Oconee SC published 213 of its
        # 562 rows with Owner / Description / Total Tax Due blank while the
        # county was updating the list). Counted; the runner reads such a
        # list INCOMPLETE and the sync never lets those blanks erase values.
        self.identity_only_rows = 0
        self.excluded_status = 0

    def field_for(self, label: str) -> tuple[str, ...] | None:
        """Every record field a column label fills (None = not a mapped column)."""
        key = _norm(label)
        if key in self._lookup:
            return self._lookup[key]
        for prefix, field_name in self._prefixes:
            if key.startswith(prefix):
                return (field_name,)
        return None

    def _table_ok(self, rows: list[list[str]]) -> bool:
        labels = {_norm(c) for r in rows[:3] for c in r}
        if any(_norm(x) not in labels for x in self.cfg.header_required):
            return False
        return not any(_norm(x) in labels for x in self.cfg.header_forbidden)

    # ---- inputs --------------------------------------------------------------
    def parse_csv(self, text: str, *, retrieved_at: datetime, document_name: str | None = None) -> list[OtcRecord]:
        reader = csv.reader(io.StringIO(text))
        rows = [r for r in reader if any(c.strip() for c in r)]
        return self._records(rows, retrieved_at=retrieved_at, document_name=document_name)

    def parse_rows(self, rows: list[list[str]], *, retrieved_at: datetime, document_name: str | None = None) -> list[OtcRecord]:
        """Rows already split into cells (a PDF table, a workbook)."""
        rows = [[re.sub(r"\s+", " ", c or "").strip() for c in r] for r in rows if any((c or "").strip() for c in r)]
        return self._records(rows, retrieved_at=retrieved_at, document_name=document_name)

    def parse_html_table(self, html: str | bytes, *, retrieved_at: datetime, document_name: str | None = None) -> list[OtcRecord]:
        from bs4 import BeautifulSoup
        from urllib.parse import urljoin, urlsplit
        soup = BeautifulSoup(html, "html.parser")
        best: list[list[str]] = []
        best_links: list[dict[str, str]] = []
        best_score = 0
        best_table, read = None, []
        wanted = {t: k for t, k in self.cfg.row_links}
        host = urlsplit(self.cfg.list_url or "").hostname
        tables = soup.find_all("table", id=self.cfg.table_id) if self.cfg.table_id else soup.find_all("table")
        for table in tables:
            trs = [tr for tr in table.find_all("tr") if tr.find_all(["th", "td"])]
            rows = [[c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])] for tr in trs]
            links = []
            for tr in trs:
                found = {}
                for a in tr.find_all("a", href=True):
                    kind = wanted.get(a.get_text(" ", strip=True).lower())
                    href = urljoin(self.cfg.list_url or "", a["href"].strip())
                    if kind and href.startswith("https://") and urlsplit(href).hostname == host:
                        found[kind] = href
                links.append(found)
            if not rows or not self._table_ok(rows):
                continue
            score = max((sum(1 for c in r if self.field_for(c)) for r in rows), default=0)
            read.append((table, rows))
            if score > best_score:
                best_table = table
                best, best_links, best_score = rows, links, score
        self._row_links = best_links
        self.unread_rows += self._other_tables_rows(best_table, best, read)
        return self._records(best, retrieved_at=retrieved_at, document_name=document_name)

    def _other_tables_rows(self, chosen, chosen_rows: list[list[str]], read: list) -> int:
        """Identifiers of the page's other tables with the chosen table's own
        header (a list drawn as several tables) that the chosen one lacks."""
        idx, fields = self._find_header(chosen_rows)
        if idx is None:
            return 0
        head = [_norm(c) for c in chosen_rows[idx]]
        col = next((i for i, f in enumerate(fields) if f and "case_no" in f), None)

        def ids(rows):
            return {r[col] for r in rows if col is not None and col < len(r) and r[col]
                    and (re.fullmatch(self.cfg.id_pattern, r[col]) if self.cfg.id_pattern else identifier_like(r[col]))}
        known, missed = ids(chosen_rows), set()
        for table, rows in read:
            if table is chosen or chosen in table.parents or table in chosen.parents:
                continue          # a table inside the list, or the layout table around it
            if any([_norm(c) for c in r] == head for r in rows):
                missed |= ids(rows) - known
        return len(missed)

    # ---- core ------------------------------------------------------------------
    def _records(self, rows: list[list[str]], *, retrieved_at: datetime, document_name: str | None) -> list[OtcRecord]:
        header_idx, fields = self._find_header(rows)
        if header_idx is None:
            return []
        # Every input path (CSV, PDF rows, workbook rows - not only HTML tables)
        # must carry the required headers; a status filter needs the status
        # column itself. Without them the list is not the configured one: no
        # rows, never an "everything filtered out" empty.
        labels = {_norm(c) for c in rows[header_idx]}
        if any(_norm(x) not in labels for x in self.cfg.header_required):
            return []
        if (self.cfg.status_include or self.cfg.status_exclude) and not any(f and "status" in f for f in fields):
            return []
        as_of = list_as_of_from_name(document_name, self.cfg)
        # A date written into a matched header ("Purchase Amount to 10/31/2026")
        # is the list's own as-of date for that figure.
        for cell, f in zip(rows[header_idx], fields):
            m = DATE_IN_LABEL.search(cell or "") if f else None
            if m and _date(m.group(1)):
                self.label_as_of = _date(m.group(1))
        body = rows[header_idx + 1:]
        links = self._row_links[header_idx + 1:] if self._row_links else [{} for _ in body]
        only = " ".join(c for c in body[0] if c.strip()) if len(body) == 1 else ""
        if len(body) == 1 and (any(_norm(p) == _norm(only) for p in self.cfg.empty_phrases)
                               or any(re.search(p, only, re.I) for p in self.cfg.empty_patterns)):
            self.empty_statement = True
            return []
        data_fields = {f for fs in fields if fs for f in fs} - IDENTITY_FIELDS
        out: list[OtcRecord] = []
        for raw, row_links in zip(body, links + [{}] * (len(body) - len(links))):
            values: dict[str, str] = {}
            for i, fs in enumerate(fields):
                # A cell the source fills with a "not applicable" token carries no value.
                if fs and i < len(raw) and raw[i].strip() and _norm(raw[i]) not in NOT_A_VALUE:
                    for f in fs:
                        values[f] = re.sub(r"\s+", "", raw[i]) if f in self.cfg.compact else raw[i].strip()
            if not values.get("case_no"):
                continue
            if [_norm(c) for c in raw] == [_norm(c) for c in rows[header_idx]]:
                continue                      # the header repeated on a later page / sheet
            if not (re.fullmatch(self.cfg.id_pattern, values["case_no"]) if self.cfg.id_pattern
                    else identifier_like(values["case_no"])):
                self.rejected_ids += 1
                self.unread_rows += carries_identifier(values["case_no"])
                continue
            if self.cfg.status_include and _norm(values.get("status", "")) not in {_norm(s) for s in self.cfg.status_include}:
                self.excluded_status += 1
                continue
            if self.cfg.status_exclude and _norm(values.get("status", "")) in {_norm(s) for s in self.cfg.status_exclude}:
                self.excluded_status += 1
                continue
            # The raw cell, not `values`: a mark such as Venango's "*" (closed to bids) holds no letter or digit.
            if any(re.search(p, raw[i], re.I) for f, p in self.cfg.exclude_rows
                   for i, fs in enumerate(fields) if fs and f in fs and i < len(raw)):
                self.excluded_status += 1
                continue
            sold_price = None
            status_text = values.get("status")
            if self.cfg.amount_sold_pattern and values.get("amount"):
                m = re.search(self.cfg.amount_sold_pattern, values["amount"])
                if m:
                    values["amount"] = m.group("bid")
                    sold_price = _amount(m.group("price"))
                    status_text = "SOLD"
            amount = _amount(values.get("amount")) if "amount" in values else None
            kind = self.cfg.amount_kind if amount is not None else AmountKind.NOT_PUBLISHED
            prov = {
                "adapter": "tabular",
                "columns": {f: True for f in values},
                "amount": (f"column {self.cfg.columns.amount[0]!r} = {kind.value}" if amount is not None else "no amount column value"),
            }
            if self.cfg.data_cells_expected and data_fields and not (set(values) & data_fields):
                self.identity_only_rows += 1
                prov["identity_only_row"] = True
            if as_of:
                prov["list_as_of"] = f"parsed from document name {document_name!r}"
            elif self.label_as_of:
                as_of = self.label_as_of
                prov["list_as_of"] = "the date written in the amount column's own header"
            if values.get("eligible_date"):
                prov["date_eligible_for_auction"] = values["eligible_date"]
            result_amount = _amount(values.get("result_amount")) if "result_amount" in values else None
            if sold_price is not None:
                result_amount = sold_price
                prov["result"] = f"the amount cell's own 'SOLD - <price>' wording (a completed sale, as published)"
            sale_date = _date(values.get("sale_date")) if "sale_date" in values else None
            if sale_date is None and self.cfg.record_source == "auction":
                sale_date = published_sale_date(self.cfg, retrieved_at)
                if sale_date is not None:
                    prov["sale_date"] = f"the county's published sale date: {self.cfg.published_sale_date[1]}"
            if result_amount is not None and "result" not in prov:
                prov["result"] = f"column {self.cfg.columns.result_amount[0]!r} as published (a completed sale)"
            purchase_url, purchase_kind = self.cfg.purchase_url, self.cfg.purchase_url_kind
            if row_links and self.cfg.record_source == "auction" and status_text is None:
                kind_name, href = next(iter(row_links.items()))
                purchase_url, purchase_kind = href, PurchaseUrlKind(kind_name)
                prov["purchase_url"] = f"the row's own '{next(t for t, k in self.cfg.row_links if k == kind_name)}' link"
            out.append(OtcRecord(
                state=self.cfg.state, county=self.cfg.county, case_no=values["case_no"],
                source_id=self.cfg.source_id, source_authority=self.cfg.source_authority,
                inventory_type=self.cfg.inventory_type, retrieved_at=retrieved_at,
                parcel=values.get("parcel"), address=values.get("address"), legal_desc=values.get("legal_desc"),
                amount=amount, amount_kind=kind,
                list_url=self.cfg.list_url, document_url=self.cfg.document_url,
                purchase_url=purchase_url, purchase_url_kind=purchase_kind,
                list_as_of=as_of, source_status_text=status_text, provenance=prov,
                record_source=self.cfg.record_source, owner_name=values.get("owner_name"),
                certificate_no=values.get("certificate_no"), land_use=values.get("land_use"),
                listing_closed=self.cfg.past_listing,
                published_outcome="sold" if sold_price is not None else None,
                sale_date=sale_date if self.cfg.record_source == "auction" else None,
                result_amount=result_amount if self.cfg.record_source == "auction" else None,
                result_date=sale_date if (result_amount is not None and self.cfg.record_source == "auction") else None,
            ))
        return out

    def _find_header(self, rows: list[list[str]]) -> tuple[int | None, list[str | None]]:
        best_idx, best_fields, best_score = None, [], 1
        for idx, row in enumerate(rows):
            fields = [self.field_for(c) for c in row]
            score = sum(1 for f in fields if f)
            if score > best_score:
                best_idx, best_fields, best_score = idx, fields, score
        return best_idx, best_fields


def pdf_table_rows(data: bytes) -> list[list[str]]:
    """Every table row of a text PDF, page after page (pdfplumber's own table
    finder; a header repeated on each page is just another row - the id
    pattern rejects it). A scanned PDF yields no rows (never a guess)."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    rows: list[list[str]] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            for table in page.extract_tables() or []:
                rows.extend([[c if c is not None else "" for c in r] for r in table])
    return rows


def pdf_marked_ids(data: bytes, id_pattern: str, offered_fills) -> set[str]:
    """Identifiers printed on a cell fill that is not one of `offered_fills`."""
    import pdfplumber  # noqa: PLC0415
    marked: set[str] = set()
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = [w for w in page.extract_words() if re.fullmatch(id_pattern, w["text"])]
            for r in page.rects:
                c = r.get("non_stroking_color")
                c = tuple(c) * 3 if isinstance(c, (tuple, list)) and len(c) == 1 else c
                if not r.get("fill") or not isinstance(c, (tuple, list)) or len(c) != 3 or r["height"] < 4:
                    continue
                if any(all(abs(a - b) <= 0.05 for a, b in zip(c, ok)) for ok in offered_fills):
                    continue
                marked |= {w["text"] for w in words if r["top"] <= (w["top"] + w["bottom"]) / 2 <= r["bottom"]}
    return marked


_SPACED_MONEY = re.compile(r"\d[\d ,]*\.\d{2}")
_MONEY_SPACES = re.compile(r" ")


def pdf_text_line_rows(data: bytes, pattern: str, columns: tuple[str, ...], *, id_pattern: str | None = None,
                       unread: list[int] | None = None) -> list[list[str]]:
    """The rows of a text PDF whose list is printed as lines: a header row
    (`columns`, the source's own labels) then one row per line `pattern`
    matches in full, its groups as the cells. A scanned PDF yields only the
    header - no rows, never a guess. `unread` gets one entry per line that
    opens with an identifier (`id_pattern`) and did not match."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        lines = [line for page in pdf.pages for line in (page.extract_text() or "").splitlines()]
    return text_line_rows(lines, pattern, columns, id_pattern=id_pattern, unread=unread)


def text_line_rows(lines, pattern: str, columns: tuple[str, ...], *, id_pattern: str | None = None,
                   unread: list[int] | None = None) -> list[list[str]]:
    """pdf_text_line_rows' rule over lines already extracted from the PDF."""
    rx = re.compile(pattern)
    rows: list[list[str]] = [list(columns)]
    for line in lines:
        m = rx.fullmatch(line.strip())
        if m:
            # A money cell the PDF printed with a stray space inside it
            # ("$ 2 ,413,800.00", Itasca MN 2026-12-10) is one figure.
            rows.append([_MONEY_SPACES.sub("", g) if g and _SPACED_MONEY.fullmatch(g) else (g or "")
                         for g in m.groups()])
        elif unread is not None and id_pattern and re.match(id_pattern, line.strip()):
            unread.append(1)
    return rows


COLUMN_TOLERANCE = 3.0      # points: a cell's first word starts at its column's left edge


def column_rows(pages, columns: tuple[tuple[str | None, float], ...]) -> list[list[str]]:
    """Rows of a list printed at fixed column positions (Beaver County PA: an
    Excel query saved as a PDF, no ruling lines). `pages` = each page's words
    ({"text", "x0", "top"}). A word belongs to the last column starting at or
    left of it; a word of an unnamed column (the owner) is dropped there and
    then. A cell whose first word does not start at the column's left edge is
    text that ran over from the column before it: the whole cell is blank,
    never a guess. The first line must carry every configured label, else
    ValueError (the layout changed)."""
    named = [i for i, (label, _) in enumerate(columns) if label]
    rows: list[list[str]] = [[columns[i][0] for i in named]]
    header_seen = False
    for words in pages:
        lines: list[tuple[float, list[dict]]] = []
        for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
            if lines and abs(lines[-1][0] - w["top"]) <= COLUMN_TOLERANCE:
                lines[-1][1].append(w)
            else:
                lines.append((w["top"], [w]))
        for _, line in lines:
            cells: list[list[dict]] = [[] for _ in columns]
            for w in sorted(line, key=lambda w: w["x0"]):
                col = max((i for i, (_, x) in enumerate(columns) if x - COLUMN_TOLERANCE <= w["x0"]), default=None)
                if col is not None and columns[col][0]:
                    cells[col].append(w)
            row = [" ".join(w["text"] for w in cells[i])
                   if cells[i] and abs(cells[i][0]["x0"] - columns[i][1]) <= COLUMN_TOLERANCE else "" for i in named]
            if not header_seen:
                if [_norm(c) for c in row] != [_norm(c) for c in rows[0]]:
                    raise ValueError("the list's column labels are not at their configured positions")
                header_seen = True
            elif any(row):
                rows.append(row)
    if not header_seen:
        raise ValueError("no text on the page (a scanned list)")
    return rows


def pdf_column_rows(data: bytes, columns: tuple[tuple[str | None, float], ...]) -> list[list[str]]:
    """column_rows over a text PDF's own words."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return column_rows([page.extract_words() for page in pdf.pages], columns)


def fixed_pitch_lines(data: bytes) -> list[str]:
    """Every text line of a fixed-pitch PDF report, each character at its own
    column (x0 / the font's one character width). A page whose characters do
    not share one width is not a fixed-pitch report: ValueError."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    out: list[str] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            chars = [c for c in page.chars if c["text"].strip()]
            widths = {round(c["width"], 2) for c in chars}
            if not chars:
                raise ValueError("no text on the page (a scanned list)")
            if len(widths) != 1:
                raise ValueError("the list is not a fixed-pitch report")
            pitch = widths.pop()
            lines: dict[int, dict[int, str]] = {}
            for c in chars:
                lines.setdefault(round(c["top"]), {})[int(round(c["x0"] / pitch))] = c["text"]
            for top in sorted(lines):
                cols = lines[top]
                out.append("".join(cols.get(i, " ") for i in range(max(cols) + 1)))
    return out


def fixed_pitch_rows(lines: list[str], columns: tuple[tuple[str | None, int], ...], record: str) -> list[list[str]]:
    """Rows of a fixed-pitch report: one row per line matching `record` from its
    start, cut at the configured character columns; unnamed columns are
    dropped before any of their text is kept. No record line = ValueError."""
    named = [i for i, (label, _) in enumerate(columns) if label]
    rows: list[list[str]] = [[columns[i][0] for i in named]]
    rx = re.compile(record)
    for line in lines:
        if not rx.match(line):
            continue
        bounds = [start for _, start in columns] + [None]
        rows.append([re.sub(r"\s+", " ", line[bounds[i]:bounds[i + 1]]).strip() for i in named])
    if len(rows) == 1:
        raise ValueError("no record line in the report")
    return rows


def xls_rows(data: bytes) -> list[list[str]]:
    """Every non-empty row of the ONLY sheet of a legacy Excel (.xls) workbook
    (Weld County CO). Several sheets = not the configured list (KeyError)."""
    import xlrd  # noqa: PLC0415 - only the .xls source needs it
    book = xlrd.open_workbook(file_contents=data)
    if book.nsheets != 1:
        raise KeyError("workbook has more than one sheet; the source's single list sheet is expected")
    sheet = book.sheet_by_index(0)
    rows = [[_cell(v) for v in sheet.row_values(i)] for i in range(sheet.nrows)]
    return [r for r in rows if any(r)]


def labelled_posts_rows(posts: list[dict], labels: tuple[str, ...], keep: tuple[str, ...]) -> list[list[str]]:
    """Rows of a county's own WordPress listing (Elk County PA: one post per
    property, "Ref: ... Address: ... Parcel Number: ... Owner: ..."). `labels`
    = every label a post prints, so each value ends where the next label
    starts; only `keep` leaves this function - the owner's never does. The
    first column is the post's "Details", else its title ("VACANT LAND ONLY ...
    "). A label counts when a colon or a digit follows it (one post
    prints "Parcel Number 04-..." without the colon)."""
    import html as _html  # noqa: PLC0415

    def plain(node) -> str:
        text = re.sub(r"<[^>]+>", " ", (node or {}).get("rendered") or "")
        return re.sub(r"\s+", " ", _html.unescape(text)).strip()
    rows: list[list[str]] = [["Title", *keep]]
    split = re.compile("(" + "|".join(re.escape(label) for label in labels) + r")\s*(?::|(?=\d))")
    for post in posts:
        parts = split.split(plain(post.get("content")))
        values = dict(zip(parts[1::2], (v.strip() for v in parts[2::2])))
        title, details = plain(post.get("title")), values.get("Details", "")
        rows.append([details or title, *(values.get(label, "") for label in keep)])
    return rows


def pdf_text(data: bytes) -> str:
    """Every page's text of a PDF, joined by newlines ('' for a scanned PDF)."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return "\n".join(page.extract_text() or "" for page in pdf.pages)


def text_block_rows(text: str, start: str, pattern: str, columns: tuple[str, ...], *, id_pattern: str | None = None,
                    unread: list[int] | None = None) -> list[list[str]]:
    """The rows of a list printed as text blocks (Pittsburg County OK: a
    date line, an account line, the parcel line, then the legal description
    lines). A block begins at a line `start` matches in full and runs to the
    next; its lines joined by newlines must match `pattern` in full (DOTALL) -
    its groups are the cells named by `columns`, after a header row of
    `columns`. A block that does not match, or a line before the first block
    carrying an identifier, adds one entry to `unread` (the list was not read
    in full) - never a guessed row."""
    rx = re.compile(pattern, re.DOTALL)
    blocks: list[list[str]] = []
    for line in (ln.strip() for ln in text.splitlines()):
        if not line:
            continue
        if re.fullmatch(start, line):
            blocks.append([line])
        elif blocks:
            blocks[-1].append(line)
        elif unread is not None and id_pattern and re.search(id_pattern, line):
            unread.append(1)
    rows: list[list[str]] = [list(columns)]
    for block in blocks:
        m = rx.fullmatch("\n".join(block))
        if m:
            rows.append([g or "" for g in m.groups()])
        elif unread is not None:
            unread.append(1)
    return rows


AS_OF_FORMATS = ("%m/%d/%Y", "%m.%d.%Y", "%m/%d/%y", "%m-%d-%Y", "%m-%d-%y", "%B %d, %Y", "%b %d %Y", "%B %d %Y")


def text_as_of(text: str, cfg: TabularConfig) -> date | None:
    """The list's own printed date (cfg.text_as_of_pattern, group 1) - or None."""
    if not cfg.text_as_of_pattern:
        return None
    m = re.search(cfg.text_as_of_pattern, text or "", re.I)
    if not m:
        return None
    token = re.sub(r"\s+", " ", m.group(1)).strip()
    for fmt in AS_OF_FORMATS:
        try:
            return datetime.strptime(token, fmt).date()
        except ValueError:
            continue
    return None


def text_sale_date(text: str, cfg: TabularConfig) -> date | None:
    """The sale / bid date the document prints (cfg.text_sale_date_pattern,
    group 1) - or None."""
    if not cfg.text_sale_date_pattern:
        return None
    m = re.search(cfg.text_sale_date_pattern, text or "", re.I)
    if not m:
        return None
    token = re.sub(r"\s+", " ", m.group(1)).strip()
    for fmt in AS_OF_FORMATS:
        try:
            return datetime.strptime(token, fmt).date()
        except ValueError:
            continue
    return None


def hop_links(html: str | bytes, base_url: str, pattern: str) -> list[str]:
    """Every distinct https link on the page's own host whose URL matches
    `pattern` (the pages a list page links, one per notice), in page order."""
    from urllib.parse import urljoin, urlsplit  # noqa: PLC0415
    from bs4 import BeautifulSoup  # noqa: PLC0415
    host = urlsplit(base_url).hostname
    out: list[str] = []
    for a in BeautifulSoup(html, "html.parser").find_all("a", href=True):
        href = urljoin(base_url, a["href"].strip()).split("#", 1)[0]
        parts = urlsplit(href)
        if parts.scheme == "https" and parts.hostname == host and re.search(pattern, href, re.I) and href not in out:
            out.append(href)
    return out


def html_page_text(html: str | bytes, after: str | None = None) -> str:
    """A page's visible text, one line per text node; with `after`, only the
    text following the first match of that regex (None when it is absent)."""
    from bs4 import BeautifulSoup  # noqa: PLC0415
    soup = BeautifulSoup(html, "html.parser")
    for tag in soup(["script", "style", "noscript"]):
        tag.decompose()
    text = soup.get_text("\n", strip=True)
    if after:
        m = re.search(after, text)
        if not m:
            raise ValueError("the page's list section heading is missing")
        text = text[m.end():]
    return text


def find_document_link(html: str | bytes, base_url: str, cfg: TabularConfig) -> tuple[str, str] | None:
    """(url, link text) of the one file a county page links for this list, by
    cfg.document_link_pattern over the link's text, its menu heading and its
    file name (cfg.document_link_exclude drops forms and instructions). Only
    https links on the page's own host count. None when no link matches;
    ValueError when two different files match (never a guess)."""
    from urllib.parse import unquote, urljoin, urlsplit  # noqa: PLC0415
    from bs4 import BeautifulSoup  # noqa: PLC0415
    host = urlsplit(base_url).hostname
    found: dict[str, str] = {}
    soup = BeautifulSoup(html, "html.parser")
    base = soup.find("base", href=True)          # a page's own <base href> decides what its relative links mean
    for a in soup.find_all("a", href=True):
        href = urljoin(urljoin(base_url, base["href"]) if base else base_url, a["href"].strip())
        parts = urlsplit(href)
        if parts.scheme != "https" or parts.hostname != host:
            continue
        text = a.get_text(" ", strip=True)
        name = unquote(parts.path.rstrip("/").rsplit("/", 1)[-1])
        heading = ""
        menu = a.find_parent("ul")
        owner = menu.find_parent("li") if menu is not None else None
        head = owner.find("a", recursive=False) if owner is not None else None
        if head is not None and head is not a:
            heading = head.get_text(" ", strip=True)
        if not re.search(cfg.document_link_pattern or r"(?!)", " | ".join((text, heading, name)), re.I):
            continue
        if cfg.document_link_exclude and re.search(cfg.document_link_exclude, f"{text} | {name}", re.I):
            continue
        found.setdefault(href, text)
    if len(found) > 1:
        raise ValueError(f"{len(found)} different files match the list link")
    return next(iter(found.items()), None)


def _cell(value) -> str:
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def workbook_sheet_rows(data: bytes, sheet: str | None) -> list[list[str]]:
    """Every non-empty row of ONE named sheet of an XLSX workbook, as text
    cells. A workbook without that sheet (or no sheet configured) raises
    KeyError - the list is not the configured one, never an empty list."""
    if not sheet:
        raise KeyError("no workbook sheet configured for this source")
    import openpyxl  # noqa: PLC0415 - only the XLSX sources need it
    wb = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    names = {re.sub(r"\s+", " ", n).strip().lower(): n for n in wb.sheetnames}
    # "*" (2026-10-26, Horry SC): the workbook's ONLY sheet - a workbook with
    # several sheets is not the configured one (KeyError), never a guess.
    if sheet == "*":
        if len(wb.sheetnames) != 1:
            raise KeyError("workbook has more than one sheet; the source's single list sheet is expected")
        name = wb.sheetnames[0]
    else:
        name = names.get(re.sub(r"\s+", " ", sheet).strip().lower())
    if name is None:
        raise KeyError(f"workbook has no {sheet!r} sheet")
    rows: list[list[str]] = []
    for r in wb[name].iter_rows(values_only=True):
        cells = [_cell(c) for c in r]
        if any(cells):
            rows.append(cells)
    return rows


def latest_dated_link(html: str | bytes, base_url: str, cfg: TabularConfig) -> tuple[str, date] | None:
    """(url, date) of the link on a list page whose file name carries the
    newest date by the config's `list_as_of_pattern` - or None. Only https
    links on the page's own host are considered; the date is the one in the
    file name (the county's own label for the list), never the retrieval
    date. Ties keep the lexically greatest URL (deterministic)."""
    from urllib.parse import unquote, urljoin, urlsplit  # noqa: PLC0415
    from bs4 import BeautifulSoup  # noqa: PLC0415
    host = urlsplit(base_url).hostname
    best: tuple[str, date] | None = None
    for a in BeautifulSoup(html, "html.parser").find_all("a", href=True):
        href = urljoin(base_url, a["href"].strip())
        parts = urlsplit(href)
        if parts.scheme != "https" or parts.hostname != host:
            continue
        when = list_as_of_from_name(unquote(parts.path.rstrip("/").rsplit("/", 1)[-1]), cfg)
        if when is None:
            continue
        if best is None or (when, href) > (best[1], best[0]):
            best = (href, when)
    return best


# The Texas government-direct lists the audit found, and why each is a
# candidate rather than a configured adapter. `blocker` is what a human
# must do before a TabularConfig can exist. None of these is fetched by
# anything in this repository. (Bexar, Hood, Montgomery, Orange and Trinity
# left this list on 2026-10-26: scripts/harvest_tx_county_sales.py reads
# their lists in production.)
TX_CANDIDATES: tuple[tuple[str, str, str, str], ...] = (
    # county, expected format, adapter family, blocker
    ("Travis", "XLSX", "tabular (needs an XLSX reader - openpyxl not a dependency yet)", "fetch ResaleList.xlsx; read columns; terms"),
    ("Grayson", "PORTAL", "tabular (HTML) if the portal renders a table server-side", "fetch; confirm rendering; terms"),
    ("Camp", "HTML_TABLE", "tabular (HTML)", "fetch; read columns; terms"),
    ("Fayette", "HTML_TABLE", "tabular (HTML)", "fetch; read columns; terms"),
    ("Collin", "HTML_TABLE", "tabular (HTML)", "fetch; read columns; terms"),
    ("Brazoria", "HTML_TABLE", "tabular (HTML)", "fetch; read columns; terms"),
    ("Dallas", "HTML_TABLE", "tabular (HTML) or a downloadable list", "fetch; locate the list file; terms"),
    ("Jefferson", "PDF", "PDF header-map (scripts/harvest_laft_pdfs.py pattern)", "fetch dated PDFs; distinguish resale list from sale notice; terms"),
    ("Gregg", "PDF", "PDF header-map", "fetch; read columns; terms"),
    ("Jim Wells", "PDF", "PDF header-map", "fetch; read columns; terms; reconcile with the LGBS rows"),
    ("Tom Green", "HTML_TABLE", "tabular (HTML) + procedures PDF", "fetch; read columns; terms"),
)
