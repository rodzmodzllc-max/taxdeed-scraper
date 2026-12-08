"""Alabama Department of Revenue (ADOR) county transcripts: tax-delinquent
property held by the State (Alabama's AVAILABLE source; docs/alabama.md).

THE SOURCE. ADOR's page "Tax Delinquent Property and Land Sales"
(`LAND_SALES_URL`, read live 2026-12-07) says, in its own words:

  * "Below is a listing by county of tax delinquent properties currently in
    State inventory. ... The transcripts are updated weekly. This listing does
    not contain the physical address of the property."
  * "You may request a price quote for state-held tax delinquent property by
    submitting an electronic application. Once your price quote is processed it
    will be emailed to you."                        -> QUOTED_ON_APPLICATION
  * "If the state has held a tax sale certificate less than three years, the
    purchaser will be issued an assignment of the certificate. If the state has
    held the tax sale certificate over three years, a tax deed will be issued
    to the purchaser. Note: neither an assignment nor a tax deed gives the
    holder clear title to the parcel."

It links one PDF per county, 68 files (Jefferson has two: Birmingham and
Bessemer). Every file is headed "TRANSCRIPT OF TAX DELINQUENT LAND AVAILABLE
FOR SALE" with its own date. There is no status column: a property that is
sold or redeemed leaves the list at a later weekly update.

COLUMNS (ADOR's "How To Read The Transcript"). CO. = county code, YR. = "the
year the property sold to the state", C/S# = "the certificate of sale number
assigned by this office", PARCEL ID, DESCRIPTION (legal description).

NEVER READ: the NAME column (the person the property was assessed to) and the
"Amt Bid at Tax Sale" under it (what was due at the county's tax sale years
ago - not the State's price). Both are printed left of the CO. column, and only
characters right of it are ever turned into text, so neither can reach a
record, a log or a description. CLASS and CODE are checked for shape, not kept.

NAMES INSIDE A DESCRIPTION. A small number of descriptions (69 of 15,938 on
2026-12-07) carry a county clerk's note about a person - who an earlier tax
certificate went to, who lives there, whose estate it is. `PERSON_NOTE` finds
those wordings and the whole description is withheld (the row stays, with its
parcel number and the State's own document). A plat or survey named after
somebody is part of the legal description and stays.

IDENTITY. C/S# is eight digits: the county code, the two-digit year sold and a
serial number. All 15,938 rows read on 2026-12-07 carry one, unique across
the State, agreeing with the row's own CO. and YR. columns. A row that
disagrees, repeats a number or does not have this shape makes the county's read
INCOMPLETE - which closes nothing.

THE FILE LINK is taken from the page by its county label (`transcript_links`)
and never constructed. A county whose link is missing is FAILED.

This module imports no HTTP client: `read_file()` takes the page's HTML and the
PDF's bytes.
"""
from __future__ import annotations

import hashlib
import html as _html
import io
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from urllib.parse import urljoin, urlsplit

from ..model import AmountKind, InventoryType, OtcRecord, PurchaseUrlKind, SourceAuthority
from .alabama import ADOR_LAND_SALES_URL as LAND_SALES_URL, ALABAMA_COUNTIES

__all__ = ["APPLY_URL", "DIVISION_URL", "INSTRUCTIONS_URL", "LAND_SALES_URL", "SOURCE_ID", "TRANSCRIPTS", "TranscriptConfig",
           "TranscriptParse", "full_year", "parse_pages", "read_outcome", "pdf_pages", "read_file", "transcript_links"]

STATE = "AL"
SOURCE_ID = "al_ador_transcripts"
HOST = "www.revenue.alabama.gov"
# ADOR's "How To Read The Transcript of Tax Delinquent Property".
INSTRUCTIONS_URL = ("https://www.revenue.alabama.gov/wp-content/uploads/2022/06/"
                    "2017_05_DelinquentPropert_CountyTranscriptInstrucitons.pdf")
# The Property Tax Division's page links the application portal as "Apply For
# Tax Delinquent Property". The portal needs an account: linked, never read.
DIVISION_URL = "https://www.revenue.alabama.gov/division/property-tax/"
APPLY_URL = "https://stateofalabamaalsf.tylerhost.net/"


@dataclass(frozen=True)
class TranscriptConfig:
    """One transcript file. `label` is the page's own link text; `code` is the
    county code the document itself prints (CO.) and every C/S# starts with."""
    county: str
    code: str
    label: str
    source_id: str = SOURCE_ID
    state: str = STATE
    record_source: str = "laft"
    source_authority: SourceAuthority = SourceAuthority.GOVERNMENT_DIRECT
    inventory_type: InventoryType = InventoryType.STATE_HELD_TAX_LAND
    amount_kind: AmountKind = AmountKind.QUOTED_ON_APPLICATION
    list_url: str = LAND_SALES_URL
    purchase_url: str = DIVISION_URL
    purchase_url_kind: PurchaseUrlKind = PurchaseUrlKind.PURCHASE_INSTRUCTIONS
    columns_verified: bool = True
    notes: str = ("ADOR 'Transcripts of Delinquent Property': 'a listing by county of tax delinquent properties currently in "
                  "State inventory', 'updated weekly'; each file is headed 'Transcript of tax delinquent land available for "
                  "sale' and dated. Identifier = C/S# (certificate of sale number). No street address and no price: the State "
                  "e-mails a price quote after an application. The NAME column and the amount bid at the county tax sale are "
                  "never read. Under three years in State hands the buyer gets an assignment of the certificate, over three "
                  "years a tax deed; neither gives clear title (the page's own words).")


# The page's 68 links (read 2026-12-07). The code is the one each document
# prints; it is not alphabetical for the first three and Jefferson has two.
_FIRST = (("Jefferson", "01", "Jefferson-Birmingham"), ("Mobile", "02", "Mobile"), ("Montgomery", "03", "Montgomery"))
_OTHERS = sorted(ALABAMA_COUNTIES - {"Jefferson", "Mobile", "Montgomery"}, key=str.lower)
TRANSCRIPTS: tuple[TranscriptConfig, ...] = tuple(
    [TranscriptConfig(county=c, code=n, label=label) for c, n, label in _FIRST]
    + [TranscriptConfig(county=c, code=f"{i:02d}", label=c) for i, c in enumerate(_OTHERS, 4)]
    + [TranscriptConfig(county="Jefferson", code="68", label="Jefferson-Bessemer")])
assert len(TRANSCRIPTS) == 68 and {t.county for t in TRANSCRIPTS} == set(ALABAMA_COUNTIES)

_LINK = re.compile(r"<a\b[^>]*?href=[\"']([^\"']+\.pdf)[\"'][^>]*>(.*?)</a>", re.I | re.S)


def _label_key(text: str) -> str:
    return re.sub(r"[^a-z]", "", _html.unescape(re.sub(r"<[^>]+>", " ", text)).lower())


def transcript_links(page_html: str, page_url: str = LAND_SALES_URL) -> dict[str, str]:
    """{label key: file URL} of the transcript PDFs the page links, from the
    page itself. A label that leads to two different files is dropped (which
    one is the county's is then unknown), and so is a link off ADOR's host."""
    out: dict[str, str] = {}
    clash: set[str] = set()
    for href, text in _LINK.findall(page_html or ""):
        key = _label_key(text)
        url = urljoin(page_url, _html.unescape(href).strip())
        parts = urlsplit(url)
        if not key or parts.scheme != "https" or parts.hostname != HOST or "property-tax-transcripts" not in parts.path.lower():
            continue
        if out.setdefault(key, url) != url:
            clash.add(key)
    return {k: v for k, v in out.items() if k not in clash}


def link_for(cfg: TranscriptConfig, links: dict[str, str]) -> str | None:
    return links.get(_label_key(cfg.label))


# ---------------------------------------------------------------------------
# The PDF: pages -> (header lines, columns found, body lines right of CO.)
# ---------------------------------------------------------------------------
HEADER_AGENCY = re.compile(r"STATE OF ALABAMA-DEPARTMENT OF REVENUE-PROPERTY TAX DIVISION\s+DATE\s*:\s*(\d{1,2}/\d{1,2}/\d{4})")
HEADER_TITLE = "TRANSCRIPT OF TAX DELINQUENT LAND AVAILABLE FOR SALE"
# CO. YR. C/S# CLASS CODE [PARCEL ID] - the whole text left of DESCRIPTION.
RECORD = re.compile(r"(?P<co>\d{2}) (?P<yr>\d{2}) (?P<cs>\d{8}) (?P<cls>\d|NA) (?P<code>\d{1,3})(?: (?P<parcel>\S+))?")
PARCEL = re.compile(r"(?=.*\d)[0-9A-Za-z.\-]{4,40}")

# A clerk's note about a person inside the DESCRIPTION column (see the module
# text). Any match withholds the whole description; it is never cut and kept.
PERSON_NOTE = re.compile(
    r"\b(?:TAX(?:ES)?|SALE|SOLD|ISSUED|TRANS(?:FERRED)?|ASSIGNED|CONVEYED|DEED(?:ED)?|CERT|REDEEMED|PAID)\s*(?:TO|BY|FROM)\b"
    r"(?!\s*(?:STATE\b|WILL\b|SD\b|P\.?O\.?B|PT\b|\#?\d|THE\b|CERT))"
    r"|\bFROM\s*:|\bTO\s*:\s*\#?[A-Z]|DECEASED|\bDECD\b|\(DEC\)|\bOWNERS?\b|\bASSESSED WITH\b|\bEX TX\b|\d HEIRS\b"
    r"|\bHEIRS [A-Z]|(?:&|\bAND) ?WIFE\b|\bHUSBAND\b|\bTRUSTEE\b|\bEST(?:ATE)? OF [A-Z]|\bLIVES\b|\bEXECUT(?:OR|RIX)\b"
    r"|\bGUARDIAN\b|\bC/O\b|\bFORMERLY OF\b|\bRECEIVES MAIL\b", re.I)


@dataclass(frozen=True)
class Page:
    """One page with everything left of the CO. column already gone."""
    header: tuple[str, ...]                 # the lines above the column headings
    columns: bool                           # the column headings were found, in order
    lines: tuple[tuple[str, str], ...]      # (text under CO...PARCEL ID, text under DESCRIPTION)


def _words_by_line(words, tolerance: float = 2.5):
    lines: list[list] = []
    for w in sorted(words, key=lambda w: (w["top"], w["x0"])):
        if lines and abs(lines[-1][0]["top"] - w["top"]) <= tolerance:
            lines[-1].append(w)
        else:
            lines.append([w])
    return [sorted(line, key=lambda w: w["x0"]) for line in lines]


def pdf_pages(data: bytes) -> list[Page]:
    """The transcript's pages. The column positions come from each page's own
    headings; the NAME and amount columns are cut off before any text is built."""
    import pdfplumber  # noqa: PLC0415 - only the PDF sources need it
    out: list[Page] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        for page in pdf.pages:
            words = page.extract_words()
            heads = {}
            for line in _words_by_line(words):
                texts = [w["text"] for w in line]
                if "CO." in texts and "C/S#" in texts and "DESCRIPTION" in texts:
                    heads = {w["text"]: w for w in line}
                    break
            if not heads:
                # An empty county's file is the two title lines and nothing else.
                # Any other text is kept as a shape only ("#"), never as words.
                all_lines = [" ".join(w["text"] for w in line) for line in _words_by_line(words)]
                known = tuple(t for t in all_lines if HEADER_AGENCY.fullmatch(t) or t == HEADER_TITLE)
                out.append(Page(known, False, tuple(("#", "") for _ in range(len(all_lines) - len(known)))))
                page.close()
                continue
            head_top, head_bottom = heads["CO."]["top"], heads["CO."]["bottom"]
            left, desc = heads["CO."]["x0"] - 1, heads["DESCRIPTION"]["x0"] - 1
            header = tuple(" ".join(w["text"] for w in line) for line in _words_by_line([w for w in words if w["bottom"] <= head_top]))
            body = [c for c in page.chars if c["top"] >= head_bottom - 1 and c["x0"] >= left]
            from pdfplumber.utils import extract_words  # noqa: PLC0415
            ident = extract_words([c for c in body if c["x0"] < desc])
            text = extract_words([c for c in body if c["x0"] >= desc])
            lines = []
            for line in _words_by_line([dict(w, part=0) for w in ident] + [dict(w, part=1) for w in text]):
                lines.append((" ".join(w["text"] for w in line if w["part"] == 0), " ".join(w["text"] for w in line if w["part"] == 1)))
            out.append(Page(header, True, tuple(lines)))
            page.close()
    return out


# ---------------------------------------------------------------------------
# Pages -> records
# ---------------------------------------------------------------------------
@dataclass
class TranscriptParse:
    records: list[OtcRecord] = field(default_factory=list)
    list_as_of: date | None = None
    pages: int = 0
    bad_pages: int = 0              # a page without ADOR's own two title lines, or with another date
    unknown_lines: int = 0          # text under CO...PARCEL ID that is not a record
    orphan_lines: int = 0           # a description line before any record
    county_mismatch: int = 0        # CO. or the C/S# prefix is not this file's county code
    year_mismatch: int = 0          # the C/S# year is not the row's own YR.
    duplicate_identifier: int = 0
    description_withheld: int = 0   # the description names a person (PERSON_NOTE); the record is kept without it
    parcel_dropped: int = 0         # PARCEL ID blank or not a parcel number (record kept without it)

    @property
    def rejected(self) -> int:
        return self.county_mismatch + self.year_mismatch + self.duplicate_identifier

    @property
    def drift(self) -> int:
        return self.rejected + self.bad_pages + self.unknown_lines + self.orphan_lines


def full_year(two_digits: str, list_date: date) -> int:
    """The YR. column's two digits as a year: the latest one not after the
    list's own date ('26' on a 2026 list is 2026, '83' is 1983)."""
    year = list_date.year - list_date.year % 100 + int(two_digits)
    return year if year <= list_date.year else year - 100


def parse_pages(cfg: TranscriptConfig, pages: list[Page], *, retrieved_at: datetime, document_url: str | None = None,
                document_sha256: str | None = None) -> TranscriptParse:
    out = TranscriptParse(pages=len(pages))
    rows: list[dict] = []
    for page in pages:
        dates = [m.group(1) for m in (HEADER_AGENCY.search(t) for t in page.header) if m]
        stamp = None
        if len(dates) == 1:
            try:
                stamp = datetime.strptime(dates[0], "%m/%d/%Y").date()
            except ValueError:
                stamp = None
        if stamp is None or HEADER_TITLE not in page.header or (out.list_as_of and stamp != out.list_as_of):
            out.bad_pages += 1
        out.list_as_of = out.list_as_of or stamp
        for ident, desc in page.lines:
            if ident:
                m = RECORD.fullmatch(ident)
                if not m:
                    out.unknown_lines += 1
                    continue
                rows.append({**m.groupdict(), "desc": [desc] if desc else []})
            elif desc:
                if rows:
                    rows[-1]["desc"].append(desc)
                else:
                    out.orphan_lines += 1
    seen: set[str] = set()
    for r in rows:
        cs = r["cs"]
        if r["co"] != cfg.code or cs[:2] != cfg.code:
            out.county_mismatch += 1
            continue
        if cs[2:4] != r["yr"]:
            out.year_mismatch += 1
            continue
        if cs in seen:
            out.duplicate_identifier += 1
            continue
        seen.add(cs)
        parcel = r["parcel"] if PARCEL.fullmatch(r["parcel"] or "") else None
        out.parcel_dropped += parcel is None
        desc = re.sub(r"\s+", " ", " ".join(r["desc"])).strip() or None
        withheld = bool(desc and PERSON_NOTE.search(desc))
        out.description_withheld += withheld
        prov = {
            "adapter": "alabama_transcripts",
            "identifier": "C/S# (certificate of sale number), as published",
            "list_as_of": "the date printed at the top of the county's transcript",
            "normalized_status": "AVAILABLE_FOR_SALE",
            "source_status_text": "currently in State inventory",
            "amount": "no price is published: the State e-mails a quote after an application",
        }
        if out.list_as_of:
            prov["year_sold_to_state"] = full_year(r["yr"], out.list_as_of)
        if withheld:
            prov["legal_desc"] = "withheld: the State's description names a person"
        if cfg.label != cfg.county:
            prov["division"] = cfg.label
        out.records.append(OtcRecord(
            state=cfg.state, county=cfg.county, case_no=cs, source_id=cfg.source_id, source_authority=cfg.source_authority,
            inventory_type=cfg.inventory_type, retrieved_at=retrieved_at, parcel=parcel,
            legal_desc=None if withheld else desc, amount=None, amount_kind=cfg.amount_kind,
            # No purchase_url on the row: the acquisition path (ADOR's steps, office and
            # application link) is the evidence table's, data/purchase_path_evidence_expansion.csv.
            list_url=cfg.list_url, document_url=document_url,
            list_as_of=out.list_as_of, source_status_text="currently in State inventory", document_sha256=document_sha256,
            record_source=cfg.record_source, provenance=prov))
    return out


# The page says "updated weekly". A file whose own date is this old is no
# longer a weekly list: its rows may be read, but its absences prove nothing.
MAX_LIST_AGE_DAYS = 45


def read_outcome(parse: TranscriptParse, *, today: date) -> tuple[str, str | None, str | None]:
    """(COMPLETE | EMPTY | INCOMPLETE | FAILED, category, detail). EMPTY only
    for ADOR's own dated title page with nothing under it. Counts only."""
    n = len(parse.records)
    if parse.list_as_of is None or (not n and parse.drift):
        return "FAILED", "PARSE_FORMAT_CHANGE", "not a transcript this reader knows"
    if parse.drift:
        return "INCOMPLETE", "PARSE_FORMAT_CHANGE", (
            f"pages={parse.bad_pages} lines={parse.unknown_lines + parse.orphan_lines} county={parse.county_mismatch} "
            f"year={parse.year_mismatch} repeated={parse.duplicate_identifier}")
    if (today - parse.list_as_of).days > MAX_LIST_AGE_DAYS:
        return "INCOMPLETE", "PARSE_FORMAT_CHANGE", f"the transcript is dated {parse.list_as_of.isoformat()}; the page says weekly"
    return ("COMPLETE", None, None) if n else ("EMPTY", None, None)


def read_file(cfg: TranscriptConfig, data: bytes, *, retrieved_at: datetime, document_url: str | None) -> TranscriptParse:
    if data[:5] != b"%PDF-":
        raise ValueError("not a PDF")
    return parse_pages(cfg, pdf_pages(data), retrieved_at=retrieved_at, document_url=document_url,
                       document_sha256=hashlib.sha256(data).hexdigest())
