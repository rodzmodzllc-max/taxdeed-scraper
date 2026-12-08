"""Generic reader for the Texas tax-sale / resale PDF tables the delinquent-tax
law firms publish (PBFCM, MVBA). Pure parsing - no network.

Every firm's document is a pdfplumber-extractable table, but the column set
and order differ per client (observed live 2026-10-26 across 82 PBFCM and 7
MVBA documents): "Cause No: | Style of Case | Legal Description | Adjudged
Value | Estimated Minimum | Cad Account #", "Item No. | Cause No. | Legal
Description | Geographic ID | Minimum Bid", "TRACT | SUIT # | STYLE |
PROPERTY DESCRIPTION, APPROXIMATE ADDRESS, ACCT # | MIN BID", "Prop Id |
Legal Description | Suit #/Style of Suit | ... | Market Value", and more.
So nothing here is keyed to a firm or county: a header row is recognised by
its own words, each column is classified by its header text, and each data
row's values are read from the classified columns, with the source's own
in-cell labels ("Account #44517", "Adjudged Value: $89,680.00",
"Cause # 38470") taking precedence over a column guess.

What a row needs to be kept: an account (the appraisal district's
account / parcel id - the repository's identity for Texas, stored in
case_no) or, failing that, nothing - a cause number alone is never an
identity (one tax suit covers several parcels; CLAUDE.md, data-quality
sprint). Rows the document marks PULLED / CANCELLED / WITHDRAWN / SOLD /
REDEEMED / POSTPONED are skipped and counted, never stored as offered.

A figure is never invented: no minimum bid column -> min_bid None. A blank
bid-form table (columns such as "Amount of Offer" / "Your Bid" and no legal
description) is not a property list and is ignored.
"""
from __future__ import annotations

import io
import re
from dataclasses import dataclass, field

try:
    from harvesters.money import figure
except ImportError:  # run as a script from harvesters/
    from money import figure  # type: ignore

# --- header classification ----------------------------------------------------

_FIELD_PATTERNS: tuple[tuple[str, re.Pattern], ...] = (
    ("form", re.compile(r"amount\s+of\s+offer|amount\s+offered|your\s+bid|total\s+amount\s+of\s+bid|"
                        r"amount\s+accompanying|total\s+amount\s+offered|amount\s+of\s+payment|bid\s+amount|"
                        r"winning\s+bid|purchaser|winning\s+bidder|taxes\s+paid", re.I)),
    ("min_bid", re.compile(r"minimum|min\.?\s*bid|starting\s+bid|target\s+bid|orig\.?\s*min|\bbid\b", re.I)),
    ("value", re.compile(r"adjudged|appraised|market\s+value|tax\s+appraised", re.I)),
    ("cause", re.compile(r"cause|suit\s*(?:no\.?|#|number)|case\s*(?:no\.?|#|number)", re.I)),
    ("account", re.compile(r"account|acct|parcel|geographic|geo\s*code|prop(?:erty)?\.?\s*(?:id|number|no\b\.?|#)|app\.?\s*dist|cad\b|tax\s+account", re.I)),
    ("legal", re.compile(r"legal|property\s+description", re.I)),
    ("address", re.compile(r"address|location|situs", re.I)),
    ("item", re.compile(r"^\s*(item|tract|no\.?|#)\b", re.I)),
    ("notes", re.compile(r"notes?|status|sale\s+date|deed\s+date|struck|judgment", re.I)),
    ("style", re.compile(r"style|previous\s+owner|taxpayer|owner|name|styling", re.I)),
)
# A header row names at least two of these.
_HEADER_FIELDS = {"cause", "account", "legal", "min_bid", "value"}

_STATUS_WORDS = re.compile(r"\b(PULLED|CANCELL?ED|CANCEL|WITHDRAWN|WITHDRAWAL|SOLD|REDEEMED|POSTPONED|"
                           r"PAID\s+IN\s+FULL|BANKRUPTCY|STAYED)\b", re.I)
_MONEY = re.compile(r"\$\s*([0-9][0-9,]*(?:\.\d{1,2})?)")
# What follows a dollar figure the PDF broke in two ('$12, 345.00', '$1\n2,345.67').
_FIGURE_GOES_ON = re.compile(r"\s+[0-9][0-9,]*\.\d{2}(?!\d)|\s*\.\s*\d")

# A status word inside a name or a description is not the entry's status
# ('County vs Redeemed Christian Church', 'Stayed Acres'). It is one when it
# fills a line (after an item number, or with a date or a note after it),
# ends a line ('Church of the Redeemed' aside), or stands between asterisks.
_CLEAR_STATUS = re.compile(
    r"(?:(?:item|tract|lot|no\.?|#)?\s*\d*[A-Z]?\s*[.:)-]?\s*)?" + _STATUS_WORDS.pattern +
    r"(?:\s*[-:;,.*(/]|\s+(?:at|to|for|on|from|by|per|prior|before|\d)\b|\s*$)", re.I)
_TRAILING_STATUS = re.compile(r"(?:[.,;:*()/-]|(?<!the)(?<!of)\s)\s*" + _STATUS_WORDS.pattern + r"$", re.I)
_STARRED_STATUS = re.compile(r"\*+[^*\n]*" + _STATUS_WORDS.pattern + r"[^*\n]*\*+", re.I)


def status_mark(text: str | None) -> str | None:
    """The status a free-text cell (style, description, address) states, else None."""
    m = _STARRED_STATUS.search(text or "")
    if m:
        return m.group(1).upper()
    for line in str(text or "").split("\n"):
        line = line.strip(" *-()[].")
        m = _CLEAR_STATUS.match(line) or _TRAILING_STATUS.search(line)
        if m:
            return m.group(1).upper()
    return None
_ACCOUNT_LABEL = re.compile(
    r"(?:CAD\s+)?(?:\bAccountt?|\bAcct\.?|\bPID|\bGeographic\s+ID|\bProp(?:erty)?\s+ID|\bParcel\s+(?:ID|No\.?|Number|#)|\bGEO\b)\s*(?:No\.?|Number|#|ID)?\s*[:#]?\s*"
    r"([A-Z0-9][A-Z0-9\-\./]{2,40})", re.I)
_TRAILING_R_ACCOUNT = re.compile(r"(?:[,;.]\s*|\s)(R\d{3,8})\s*(?:\([^()]*\))?\s*$")
_CAUSE_LABEL = re.compile(r"\b(?:Cause|Suit|Case)\s*(?:No\.?|Number|#)\s*[:#]?\s*([A-Z0-9][A-Z0-9,\-\./]{2,30})", re.I)
_VALUE_LABEL = re.compile(r"(?:Adjudged|Appraised|Market)\s+(?:Aggregate\s+)?Value[^$\d]{0,30}\$?\s*([0-9][0-9,]*(?:\.\d{1,2})?)", re.I)
_ADDRESS_LABEL = re.compile(r"(?:Approximate\s+)?(?:Property\s+)?Address(?:\s+per\s+CAD)?\s*:\s*([^\n;]{4,120})", re.I)
_ADDRESS_LINE = re.compile(r"^\d{1,6}\s+[A-Z0-9].{2,80}(?:,\s*[A-Z .]+)?(?:,?\s*TX\.?\s*\d{5}(?:-\d{4})?)?$", re.I)
_ADDRESS_TX = re.compile(r"(?:^|[),;]\s+)(\d{1,6}\s+[A-Za-z0-9 .'#-]{2,60},\s*[A-Za-z .]{2,40},?\s*(?:TX|Texas)\.?\s*\d{5}(?:-\d{4})?)")
_TX_ZIP_TAIL = re.compile(r"(?:,|\s)\s*(?:TX|Texas)\.?\s*\d{5}(?:-\d{4})?\s*$", re.I)


def address_in_cell(cell: str | None) -> str | None:
    """A situs address the cell carries after its legal description: the
    last line that starts with a house number, joined with the lines after
    it, when they end in 'TX 77506' / 'Texas 76513'. Or an address that
    follows '), ' / '; ' in a run-on description."""
    if not cell:
        return None
    lines = [l.strip() for l in str(cell).split("\n") if l.strip()]
    for i in range(len(lines) - 1, -1, -1):
        if re.match(r"^\d{1,6}\s+[A-Za-z0-9]", lines[i]):
            cand = " ".join(lines[i:])
            if _TX_ZIP_TAIL.search(cand) and len(cand) <= 120:
                return cand.strip(" ,;")
            break
    m = _ADDRESS_TX.search(re.sub(r"\s+", " ", str(cell)))
    return m.group(1).strip() if m else None
_ID_TOKEN = re.compile(r"^[A-Z0-9][A-Z0-9\-\./]{2,40}$", re.I)
_BARE_YEAR = re.compile(r"(?:19|20)\d\d")
_TAX_YEAR_PHRASE = re.compile(r"(?:Judgment\s+Through\s+)?Tax\s+Years?\s*:?\s*(?:(?:19|20)\d\d\s*(?:[-–,&]|and)?\s*)+", re.I)


def classify_header(text: str) -> set[str]:
    t = re.sub(r"\s+", " ", text or "").strip()
    if not t:
        return set()
    found = set()
    for name, pat in _FIELD_PATTERNS:
        if pat.search(t):
            found.add(name)
    # A bid-form column overrides the bid words it also contains.
    if "form" in found:
        found.discard("min_bid")
    return found


def _norm(cell) -> str:
    return re.sub(r"[ \t]+", " ", str(cell or "")).strip()


def _flat(cell) -> str:
    return re.sub(r"\s+", " ", str(cell or "")).strip()


def money(text: str | None) -> float | None:
    if not text:
        return None
    text = re.sub(r"(?<=\d),\s+(?=\d{3}(?!\d))", ",", text)   # '$12, 345.00'
    m = _MONEY.search(text)
    if m and "." not in m.group(1) and _FIGURE_GOES_ON.match(text, m.end()):
        return None   # a figure broken in two: no amount, never a piece of one
    raw = m.group(1) if m else None
    if raw is None:
        m2 = re.search(r"(?<![\w/.-])([0-9]{1,3}(?:,[0-9]{3})+(?:\.\d{2})?|[0-9]+\.\d{2})(?![\w/-])", text)
        raw = m2.group(1) if m2 else None
    if raw is None:
        return None
    try:
        v = float(raw.replace(",", ""))
    except ValueError:
        return None
    return v if v > 0 else None


def plain_number(text: str | None) -> float | None:
    """A value written without a dollar sign ('Adjudged Value: 175110')."""
    if not text:
        return None
    m = re.search(r"([0-9][0-9,]*(?:\.\d{1,2})?)", text)
    if not m:
        return None
    try:
        v = float(m.group(1).replace(",", ""))
    except ValueError:
        return None
    return v if v > 0 else None


def _looks_like_id(tok: str) -> bool:
    tok = tok.strip().strip(",;")
    if not _ID_TOKEN.match(tok) or not any(c.isdigit() for c in tok):
        return False
    if re.fullmatch(r"\$?[0-9,]+\.\d{2}", tok):  # a money figure
        return False
    if re.fullmatch(r"\d{1,2}[-/]\w{2,3}[-/]\d{2,4}", tok):  # a date
        return False
    return len(re.sub(r"\D", "", tok)) >= 3


def first_id(text: str | None) -> str | None:
    """The first token of a cell that looks like an identifier. Spaces inside
    a broken-across-lines id ('11000-03000-00000-\\n000000') are joined."""
    if not text:
        return None
    lines = [l.strip() for l in str(text).split("\n") if l.strip()]
    for i, line in enumerate(lines):
        for tok in line.split():
            tok = tok.strip().strip(",;:")
            if _looks_like_id(tok):
                # Rejoin an id the PDF wrapped at a hyphen.
                if tok.endswith("-") and i + 1 < len(lines):
                    nxt = lines[i + 1].split()[0] if lines[i + 1].split() else ""
                    if nxt and re.fullmatch(r"[A-Z0-9\-]+", nxt, re.I):
                        tok = tok + nxt
                return tok.rstrip("-/.,")
    return None


def first_cause(text: str | None) -> str | None:
    """A cause / suit number as the cause column prints it (first token of
    the first line). Unlike an account it may carry a thousands comma
    ('30,346', 'T15,426')."""
    if not text:
        return None
    for line in str(text).split("\n"):
        for tok in line.split():
            tok = tok.strip().strip(";:").rstrip(".,/-")
            if (re.fullmatch(r"[A-Z0-9][A-Z0-9,\-\./]{1,30}", tok, re.I) and sum(c.isdigit() for c in tok) >= 3
                    and not re.fullmatch(r"\d{1,2}[-/]\w{2,3}[-/]\d{2,4}", tok)):  # a judgment date, not a cause
                return tok
        break
    return first_id(text)


# --- row model ------------------------------------------------------------------

@dataclass
class SaleTableRow:
    account: str | None
    cause: str | None
    legal: str | None
    address: str | None
    min_bid: float | None
    value: float | None
    raw_status: str | None = None


@dataclass
class TableReadResult:
    rows: list[SaleTableRow] = field(default_factory=list)
    skipped_status: int = 0        # PULLED / CANCELLED / ... rows
    skipped_no_account: int = 0    # data-looking rows with no identifiable account
    # Entries the document sells as one package of several properties
    # ('Accounts #R1 and #R2', 'PARCEL 15906 AND 15907', one PID cell naming
    # two ids): read and understood, but one bid covers several accounts, so
    # they are counted, never split or stored under one id.
    skipped_package: int = 0
    tables_seen: int = 0
    tables_used: int = 0
    chars: int = 0                 # extractable text characters (0 = image-only document)
    text: str = ""                 # the document's text (first pages), for signals only
    pages_unread: int = 0          # pages past read_pdf's limit

    @property
    def signal(self) -> str:
        if self.chars == 0:
            return "IMAGE_ONLY"
        if self.rows:
            return "ROWS"
        if self.tables_used == 0:
            return "NO_TABLE"
        return "NO_ROWS"


def _header_like(row: list) -> bool:
    """A row that can only be part of a header: no money, no long id, short cells."""
    cells = [_flat(c) for c in row]
    if any(_MONEY.search(c) for c in cells):
        return False
    for c in cells:
        if len(c) > 45:
            return False
        if any(sum(ch.isdigit() for ch in tok) >= 4 for tok in c.split()):
            return False
    return True


def _merge_header(rows: list[list], start: int) -> tuple[list[str], int]:
    """The header text per column, merging the header-only rows that follow
    (some documents split one header across up to six rows - 'Cause No:' /
    'District Court:' / 'Judgment Date:' each on its own row). Returns
    (texts, index of the first data row)."""
    head = [_flat(c) for c in rows[start]]
    nxt = start + 1
    while nxt < len(rows) and nxt - start < 7 and len(rows[nxt]) == len(head) and _header_like(rows[nxt]):
        head = [f"{a} {_flat(b)}".strip() for a, b in zip(head, rows[nxt])]
        nxt += 1
    return head, nxt


def _is_header(row: list) -> bool:
    fields = set()
    for c in row:
        fields |= classify_header(_flat(c))
    if any(_MONEY.search(_flat(c)) for c in row):
        return False
    # A header names columns; it never carries an identifier or a paragraph.
    # A data row that wrapped onto the next page ('..., CAUSE #4733, ...' /
    # '63030-00303-01600-000900', Chambers County's sale list, 2026-11-30)
    # names two fields by its words but is data; taking it for a header
    # re-labelled every column of the rest of the document.
    for c in row:
        t = _flat(c)
        if len(t) > 150 or any(sum(ch.isdigit() for ch in tok) >= 5 for tok in t.split()):
            return False
    return len(fields & _HEADER_FIELDS) >= 2 or ("legal" in fields and ("style" in fields or "cause" in fields))


def _column_map(head: list[str]) -> dict[int, set[str]]:
    """Each column's fields. A column with a blank header takes the fields of
    its labelled neighbour (right first, then left): some documents draw the
    header one cell off the data it labels."""
    base = {i: classify_header(h) for i, h in enumerate(head)}
    out = dict(base)
    for i, f in base.items():
        if f:
            continue
        for j in (i + 1, i - 1):
            if j in base and base[j] and not (j == i + 1 and base.get(i + 2) == set() and False):
                out[i] = set(base[j])
                break
    return out


def _extract_row(cells: list, colmap: dict[int, set[str]], _shifted: bool = False) -> tuple[SaleTableRow | None, str]:
    texts = [_norm(c) for c in cells]
    joined = "\n".join(t for t in texts if t)
    if not joined.strip():
        return None, "blank"

    def cols(name):
        return [texts[i] for i, f in colmap.items() if i < len(texts) and name in f and texts[i]]

    # Status: in any non-legal cell, or a standalone line of the legal cell.
    status, unclear = None, False
    for i, t in enumerate(texts):
        f = colmap.get(i, set())
        if not t:
            continue
        if "legal" in f and len(t) > 60:
            for line in t.split("\n"):
                m = _STATUS_WORDS.fullmatch(line.strip(" *-()"))
                if m:
                    status = m.group(1).upper()
            # A starred status marker after the description on the same line
            # ('..., R32238 ***** PULLED *****', Trinity County's sale list).
            m = re.search(r"\*{2,}\s*" + _STATUS_WORDS.pattern + r"\s*\*{2,}", t, re.I)
            if m:
                status = m.group(1).upper()
            continue
        if f & {"style", "legal", "address"}:
            mark = status_mark(t)
            if mark:
                status = mark
            elif "style" not in f and _STATUS_WORDS.search(t):
                unclear = True
            continue
        m = _STATUS_WORDS.search(t)
        if m:
            status = m.group(1).upper()
    if not status and unclear:
        return None, "unclear_status"   # offered or not, the row does not say: unread, never guessed
    if status:
        return SaleTableRow(None, None, None, None, None, None, raw_status=status), "status"

    legal_cells = cols("legal")
    legal = max(legal_cells, key=len) if legal_cells else None
    if legal is None:
        # The longest text cell with letters is the description when the
        # column headers did not line up with the data.
        cand = [t for i, t in enumerate(texts) if t and re.search(r"[A-Za-z]{4}", t) and not colmap.get(i, set()) & {"style", "cause"}]
        legal = max(cand, key=len) if cand else None
        if legal and len(legal) < 15:
            legal = None

    # Account: the account column (a short cell - a long one is a description
    # the header drew over), else the source's own in-cell label
    # ("Account #44517", "GEO: 100-0072-0005-00000").
    account = None
    for t in cols("account"):
        if len(t) > 80:
            # A long account cell is a description the header drew over -
            # unless its first line is one identifier on its own and the rest
            # a note under it ('12.3456.78.90123' / '**Note** ...', Willis ISD).
            head_line = t.split("\n", 1)[0].strip()
            if len(head_line.split()) == 1 and _looks_like_id(head_line):
                account = head_line.rstrip("-.,;:")
                break
            continue
        # "Parcel Number & Cause Number" columns: the first id is the parcel.
        # A tax year printed in the column ('Judgment Through Tax Year: 2025',
        # '2026 TAXES' under a bid drawn one column off) is never an account.
        account = first_id(_TAX_YEAR_PHRASE.sub(" ", t))
        if account and _BARE_YEAR.fullmatch(account):
            account = None
        if account:
            break
    if account is None:
        # The first label that carries an identifier: an earlier word that
        # only looks like a label ('Georgetown' before 'Account #R123456',
        # Williamson's sale list) must not hide the real one.
        for m in _ACCOUNT_LABEL.finditer(joined.replace("\n", " ")):
            if _looks_like_id(m.group(1)):
                account = m.group(1)
                break
    lone_id_cells = []
    # Only for an entry that prints a figure: a wrapped line that is just a
    # ZIP code ('75401') is never an account.
    if account is None and any(_MONEY.search(t) for t in texts if t):
        # The table drew its columns one off (Brazoria County's sale list,
        # 2026-11-30: the Geographic ID under 'Legal Description', the bid
        # under 'Geographic ID'): a cell that holds nothing but one
        # identifier, outside the cause / item / money columns, is the
        # account. A cell of two or more such ids is a package (below).
        for i, t in enumerate(texts):
            if not t or colmap.get(i, set()) & {"cause", "item", "min_bid", "value"}:
                continue
            lines = [l.strip() for l in t.split("\n") if l.strip()]
            if lines and all(len(l.split()) == 1 and _looks_like_id(l) and not _BARE_YEAR.fullmatch(l)
                             and not _MONEY.search(l) for l in lines):
                if len(lines) == 1:
                    if not _shifted and "account" not in colmap.get(i, set()):
                        # Read the row again with the columns moved over by
                        # the offset that puts this id under the account
                        # header and a dollar figure under the bid header.
                        for k in (1, 2, 3):
                            moved = {c: colmap.get(c + k, set()) for c in range(len(texts))}
                            if "account" in moved[i] and any(
                                    texts[c] and _MONEY.search(texts[c]) and "min_bid" in moved[c] for c in moved):
                                return _extract_row(cells, moved, _shifted=True)
                    account = lines[0]
                    break
                lone_id_cells.append(t)
    if account is None and legal:
        # A description that ends in the appraisal district's real-property
        # account, unlabelled ('..., Volume 123 and Page 456, R12345'), with
        # at most a parenthetical note after it (Trinity County's sale list).
        m = _TRAILING_R_ACCOUNT.search(_flat(legal))
        if m:
            account = m.group(1)
    if account is not None:
        # "R08335/460520000002003", "12805/ R12805": the first form is the identity.
        account = account.split("/")[0].rstrip("-.,;:") or None
        if account and not _looks_like_id(account):
            account = None
    cause = None
    m = _CAUSE_LABEL.search(joined.replace("\n", " "))
    if m and _looks_like_id(m.group(1)):
        cause = m.group(1).rstrip(".;,/-")
    if cause is None:
        for i, f in colmap.items():
            if i < len(texts) and "cause" in f and "account" not in f and texts[i]:
                cause = first_cause(texts[i])
                if cause:
                    break
    if cause is None:
        # A combined "Parcel Number & Cause Number" cell: the second id.
        for t in cols("account"):
            ids = [tok for tok in re.split(r"\s+", t) if _looks_like_id(tok.strip(",;:"))]
            if len(ids) >= 2:
                cause = ids[1].strip(",;:")
                break
    if account and cause and account == cause:
        cause = None

    min_bid = None
    for t in cols("min_bid"):
        min_bid = money(t)
        if min_bid is not None:
            break
    value = None
    m = _VALUE_LABEL.search(joined.replace("\n", " "))
    if m:
        value = plain_number(m.group(1))
    if value is None:
        for t in cols("value"):
            if "min_bid" in colmap.get(texts.index(t), set()):
                continue
            value = money(t) or figure(t) or None
            if value is not None:
                break

    address = None
    m = _ADDRESS_LABEL.search(joined)
    if m:
        address = m.group(1).strip(" ,;")
    if address is None:
        for t in cols("address"):
            if t and t is not legal:
                address = _flat(t)
                break
    if address is None and legal:
        address = address_in_cell(legal)
    if address and len(address) > 160:
        address = address[:160]

    if not account:
        if _is_package(joined, cols("account") + lone_id_cells):
            return None, "package"
        return None, "no_account"
    return SaleTableRow(account=account, cause=cause, legal=_flat(legal) if legal else None,
                        address=address, min_bid=min_bid, value=value), "row"


_PACKAGE_LABELLED = re.compile(
    r"\b(?:Accounts|Accts|Parcels?|PIDs?|Prop(?:erty)?\s*IDs?|Tax\s*IDs?)\s*(?:No\.?|Numbers?|#)?\s*[:#]?\s*#?\s*"
    r"[A-Z]?\d[A-Z0-9\-./]*\s*,?\s*(?:and|&)\s*#?\s*[A-Z]?\d", re.I)


def _is_package(joined: str, account_cells: list[str]) -> bool:
    """An entry that sells several properties under one bid: the source's
    own words name two or more accounts ('Accounts #R21199 and #R58604',
    Grimes County; 'PARCEL 15906 AND 15907', Nacogdoches County), or the
    account cell lists several ids, one per line ('Tract 78: 6010' ...,
    Chambers County's resale list). Never split, never stored under one id."""
    if _PACKAGE_LABELLED.search(re.sub(r"\s+", " ", joined or "")):
        return True
    for cell in account_cells:
        lines = [l for l in str(cell).split("\n") if l.strip()]
        with_id = [l for l in lines if any(_looks_like_id(t.strip(",;:")) for t in l.split())]
        if len(with_id) >= 2:
            return True
    return False


_ITEM_NUMBER = re.compile(r"\d{1,4}\.?")


def _starts_entry(row: list, colmap: dict[int, set[str]]) -> bool:
    """A row that opens a new list entry: an item number in the item
    column, or a cause number in a cause column."""
    for i, f in colmap.items():
        if i >= len(row):
            continue
        t = _flat(row[i])
        if not t:
            continue
        if "item" in f and _ITEM_NUMBER.fullmatch(t):
            return True
        if "cause" in f and "account" not in f and (_ITEM_NUMBER.fullmatch(t) or first_cause(_norm(row[i]))):
            return True
    return False


def _bid_money(row: list, colmap: dict[int, set[str]]) -> bool:
    return any(i < len(row) and "min_bid" in f and _MONEY.search(_flat(row[i])) for i, f in colmap.items())


def _merge_rows(rows: list[list]) -> list[str]:
    """One entry drawn over several table rows, column by column, in order."""
    width = max(len(r) for r in rows)
    return ["\n".join(_norm(r[i]) for r in rows if i < len(r) and _norm(r[i])) for i in range(width)]


def read_tables(tables: list[list[list]]) -> TableReadResult:
    """Read already-extracted tables (pdfplumber `extract_tables()` output,
    page after page). A table with no header of its own continues the
    previous header when it has the same column count."""
    res = TableReadResult()
    colmap: dict[int, set[str]] | None = None
    width = None
    # The entry being read. One entry can be drawn over several table rows,
    # even across a page break: its item / cause number opens it, and its
    # minimum bid, adjudged value or account can sit on the rows under it
    # (Harris Pct 4, Brazoria, Calhoun sale lists, read 2026-11-30).
    group: list[list] = []
    group_map: dict[int, set[str]] | None = None

    def flush():
        nonlocal group, group_map
        if group and group_map is not None:
            merged = _merge_rows(group) if len(group) > 1 else group[0]
            r, why = _extract_row(merged, group_map)
            if why == "status":
                res.skipped_status += 1
            elif why == "package":
                res.skipped_package += 1
            elif why == "unclear_status":
                res.skipped_no_account += 1
            elif why == "no_account":
                # A wrapped continuation of the previous row carries no id: not a property.
                if any(_MONEY.search(_flat(c)) for c in merged):
                    res.skipped_no_account += 1
            elif r is not None:
                res.rows.append(r)
        group, group_map = [], None

    for table in tables:
        res.tables_seen += 1
        if not table:
            continue
        start = None
        for i, row in enumerate(table[:8]):
            if _is_header(row):
                start = i
                break
        if start is not None:
            # Header fragments drawn above the row that names two fields.
            while (start > 0 and _header_like(table[start - 1])
                   and any(classify_header(_flat(c)) for c in table[start - 1])):
                start -= 1
            head, first = _merge_header(table, start)
            cm = _column_map(head)
            allf = set().union(*cm.values()) if cm else set()
            if "form" in allf and "legal" not in allf:
                flush()
                colmap, width = None, None  # a blank bid form, not a list
                continue
            flush()   # a header of its own: the entry above it is complete
            colmap, width = cm, len(head)
            body = table[first:]
            carried = False
        elif colmap is not None and len(table[0]) == width:
            body = table   # the same list continued on the next page
            carried = True   # its first rows may finish the entry the last page began
        else:
            flush()
            continue
        res.tables_used += 1
        fields = set().union(*colmap.values()) if colmap else set()
        # Rows are grouped into entries only where the list numbers its entries
        # (an item or cause column) and prints a minimum bid. A row that opens
        # no entry is the rest of the entry above it when it adds no second
        # bid and either the entry has no account yet (the account sits on a
        # later row) or the row has none of its own (a wrapped value, bid or
        # description). A row with its own account and no item number - one
        # tract of a several-tract item - stays its own row, as it always was.
        groupable = "min_bid" in fields and any(
            ("item" in f) or ("cause" in f and "account" not in f) for f in colmap.values())
        for row in body:
            if _is_header(row) or not any(_flat(c) for c in row):
                continue
            if (groupable and group and group_map is colmap and not _starts_entry(row, colmap)
                    and not (_bid_money(row, colmap) and any(_bid_money(g, colmap) for g in group))):
                current = _extract_row(_merge_rows(group), colmap)[1]
                own = _extract_row(row, colmap)[1]
                # ... and never when the row would cost the entry the account
                # it already has (a next entry's 'No. 11 PULLED' line drawn in
                # the description column, Scurry County's sale list).
                # A page that opens with the rest of the last page's entry - its
                # second tract's account and description (Chambers County) -
                # belongs to that entry even with an account of its own.
                # A status line with no figure of its own under an entry that
                # already reads is the next entry's status, not this one's.
                # Nor does a row that reads on its own join an entry the list
                # marked PULLED / CANCELLED ('Tract 11. PULLED' / 'Tract 12. ...').
                if (current == "row" and own == "status"
                        and not any(_MONEY.search(_flat(c)) for c in row)) or (current == "status" and own == "row"):
                    pass
                elif (current != "row" or own != "row" or carried) and not (
                        current == "row" and _extract_row(_merge_rows(group + [row]), colmap)[1] == "no_account"):
                    group.append(row)
                    continue
            flush()
            carried = False
            group, group_map = [row], colmap
            if not groupable:
                flush()
    flush()
    return res


def read_pdf(data: bytes, max_pages: int = 80) -> TableReadResult:
    """Extract and read every table of a PDF document."""
    import pdfplumber  # noqa: PLC0415 - heavy, only when a document is read

    tables: list[list[list]] = []
    chars = 0
    text_parts: list[str] = []
    plain_parts: list[str] = []
    layout_parts: list[str] = []
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        pages_unread = max(0, len(pdf.pages) - max_pages)
        for n, page in enumerate(pdf.pages[:max_pages]):
            chars += len(page.chars)
            plain = page.extract_text() or ""
            plain_parts.append(plain)
            if n < 2:
                text_parts.append(plain)
            tables.extend(page.extract_tables())
            layout_parts.append(page.extract_text(layout=True) or "")
    res = read_tables(tables)
    if not res.rows and chars and _LOT_LIST_HEADER.search("\n".join(plain_parts)):
        # The header sits in the page text, above header-less tables.
        lot_res = read_lot_list(tables)
        if lot_res.rows or lot_res.skipped_status or lot_res.skipped_no_account or lot_res.skipped_package:
            lot_res.tables_seen = res.tables_seen
            res = lot_res
    if not res.rows and not res.skipped_package and chars:
        # No ruled table: the 'CASE # / JUDGMENT AMOUNT / VALUE AT TIME OF
        # JUDGMENT / ACCOUNT #' resale layout is plain positioned text.
        text_res = read_case_layout("\n".join(layout_parts))
        if not (text_res.rows or text_res.skipped_status or text_res.skipped_no_account):
            # Nor that: the 'Cause #: / Tax ID: / Property Description:'
            # labelled-entry list (PBFCM's City of Cleveland resale list).
            text_res = read_label_layout("\n".join(plain_parts))
        if text_res.rows or text_res.skipped_status or text_res.skipped_no_account:
            text_res.tables_seen = res.tables_seen
            res = text_res
    res.pages_unread = pages_unread
    res.chars = chars
    res.text = "\n".join(text_parts)
    return res


_CASE_START = re.compile(r"^(\s*)(\d{2,4}-?\d{3,6}(?:-[A-Z0-9]+)?)\s+\$\s*([0-9][0-9,]*\.\d{2})")
_HCAD_ACCOUNT = re.compile(r"\b(\d{3}-\d{3}-\d{3}-\d{4}|\d{13}|\d{10,12})\b")
_SOLD_NOTE = re.compile(r"\bSold\s+at\s+the\b|\bSOLD\b|\bREDEEMED\b|\bPULLED\b|\bWITHDRAWN\b", re.I)


def read_case_layout(text: str) -> TableReadResult:
    """The text-positioned resale list ('CASE # | JUDGMENT AMOUNT | VALUE AT
    THE TIME OF JUDGMENT | ACCOUNT #'). An entry starts at a line that opens
    with a case number followed by a dollar figure and runs to the next such
    line. The judgment amount is the list's own figure (min_bid), the value
    is the value at judgment, the account is the first appraisal-district
    account number in the entry. An entry the list marks sold is skipped."""
    res = TableReadResult()
    if not re.search(r"CASE\s*#", text or "", re.I) or not re.search(r"JUDGMENT", text or "", re.I):
        return res
    lines = (text or "").split("\n")
    starts = [i for i, line in enumerate(lines) if _CASE_START.match(line)]
    if not starts:
        return res
    res.tables_used = 1
    for k, i in enumerate(starts):
        end = starts[k + 1] if k + 1 < len(starts) else min(len(lines), i + 14)
        entry = lines[i:end]
        for j, line in enumerate(entry[1:], 1):
            if re.search(r"If you would like|Prices listed|^\s*\*(?!\*)|Full Judgment Offer", line, re.I):
                entry = entry[:j]
                break
        m = _CASE_START.match(entry[0])
        cause = m.group(2)
        if _SOLD_NOTE.search("\n".join(entry)):
            chunks = "\n".join(c for line in entry for c in re.split(r"\s{2,}", line))
            if re.search(r"\bSold\s+at\s+the\b", chunks, re.I) or status_mark(chunks):
                res.skipped_status += 1
            else:
                res.skipped_no_account += 1   # the word inside a name or description: unread
            continue
        amounts = _MONEY.findall(entry[0])
        min_bid = money("$" + amounts[0]) if amounts else None
        value = money("$" + amounts[1]) if len(amounts) > 1 else None
        acct = _HCAD_ACCOUNT.search(" ".join(entry))
        if not acct:
            res.skipped_no_account += 1
            continue
        col = entry[0].find("$")
        left = [line[:col].strip() for line in entry[1:] if line[:col].strip()]
        legal = " ".join(left[1:]) or None  # left[0] is the previous owner, never stored
        address = None
        for line in entry[1:]:
            right = line[col:].strip() if col > 0 else line.strip()
            mm = re.fullmatch(r"(\d{1,6}\s+[A-Za-z][A-Za-z0-9 .'#-]{2,50})", right)
            if mm and not _HCAD_ACCOUNT.search(mm.group(1)):
                address = mm.group(1).strip()
                break
        res.rows.append(SaleTableRow(account=acct.group(1), cause=cause, legal=legal, address=address,
                                     min_bid=min_bid, value=value))
    return res


_LOT_LIST_HEADER = re.compile(r"^\s*Subdivision\s+Name\s+Section\s+Blk\s+Lots\s+PID\s*#\s+Value\s+Court\s+Cost\s+Suit\s*#\s*$",
                              re.I | re.M)


def read_lot_list(tables: list[list[list]]) -> TableReadResult:
    """The trust-land lot list whose header is page text, not a table row:
    'Subdivision Name | Section | Blk | Lots | PID# | Value | Court Cost |
    Suit #' (MVBA's Bandera County trust list, read 2026-11-09). The PID#
    is the appraisal district's property id (the account); the description
    is the list's own subdivision / section / block / lots, nothing added;
    'Value' is the list's value; the list publishes no price (min_bid None).
    A row naming two PIDs ('123456 and 123457') is one package for two
    properties: counted as a package (skipped_package), never split or
    stored under one id."""
    res = TableReadResult()
    for table in tables:
        res.tables_seen += 1
        if not table or len(table[0]) != 8:
            continue
        res.tables_used += 1
        for row in table:
            cells = [_flat(c) for c in row]
            if not any(cells) or _LOT_LIST_HEADER.search(" ".join(cells)):
                continue
            if _STATUS_WORDS.search(" ".join(cells)):
                if status_mark(cells[0]) or _STATUS_WORDS.search(" ".join(cells[1:])):
                    res.skipped_status += 1
                else:
                    res.skipped_no_account += 1   # the word inside a subdivision's name: unread
                continue
            subdivision, section, block, lots, pid, value, _cost, suit = cells
            if len(pid.split()) != 1 or not _looks_like_id(pid):
                ids = [t for t in re.split(r"\s+(?:and|&)\s+|\s*,\s*", pid) if t.strip()]
                if len(ids) >= 2 and all(_looks_like_id(t) for t in ids):
                    res.skipped_package += 1   # one package for several properties
                elif pid or _MONEY.search(value):
                    res.skipped_no_account += 1
                continue
            legal = ", ".join(x for x in (subdivision, section and f"Section {section}", block and f"Blk {block}",
                                          lots and (lots if re.match(r"[A-Za-z]", lots) else f"Lots {lots}"))
                               if x) or None
            res.rows.append(SaleTableRow(account=pid, cause=suit if re.search(r"\d", suit) else None, legal=legal,
                                         address=None, min_bid=None, value=money(value)))
    return res


_LABEL_START = re.compile(r"^\s*Cause\s*#\s*:\s*(\S.*)?$", re.I)
_LABEL_FIELD = re.compile(r"^\s*(Tax\s*ID|Account(?:\s*(?:No\.?|Number|#))?|Address|Property\s+Description|"
                          r"\d{4}\s+Value|Struck-?Off\s+amount|Minimum\s+Bid|Judgment|Sale)\s*:\s*(.*)$", re.I)


def read_label_layout(text: str) -> TableReadResult:
    """The labelled-entry list: one property per block of 'Label: value'
    lines, each block opening with 'Cause #:' - 'Cause #: / Judgment: /
    Sale: / Struck-Off amount: / Tax ID: / Address: / Property
    Description: (several lines) / 2026 Value:' (PBFCM's City of Cleveland
    resale list, read 2026-11-09). The account is the 'Tax ID' (its first
    form when it carries two, 'R08335/4605...'-style, as the table reader
    does); the struck-off amount - which the list itself says 'was the
    minimum bid at the initial tax sale' - is the list's figure, as the
    'MINIMUM BID AT ORIGINAL TAX SALE' column is in the table layout; the
    value is the dated value line. A block without a Tax ID is counted as
    unread, never stored. A block the list marks sold / pulled is skipped."""
    res = TableReadResult()
    lines = (text or "").split("\n")
    starts = [i for i, line in enumerate(lines) if _LABEL_START.match(line)]
    if not starts:
        return res
    res.tables_used = 1
    for k, i in enumerate(starts):
        end = starts[k + 1] if k + 1 < len(starts) else len(lines)
        block = lines[i:end]
        fields: dict[str, str] = {}
        current = None
        for line in block[1:]:
            fm = _LABEL_FIELD.match(line)
            if fm:
                key = re.sub(r"\s+", " ", fm.group(1)).strip().lower()
                key = "value" if re.fullmatch(r"\d{4} value", key) else key
                current = key
                fields[current] = fm.group(2).strip()
                if key == "value":
                    current = None   # the block's last field; what follows is the list's own notes
            elif current == "property description" and line.strip():
                fields[current] += " " + line.strip()
            else:
                current = None
        if _STATUS_WORDS.search(" ".join(fields.get(k, "") for k in ("judgment", "sale", "struck-off amount"))):
            res.skipped_status += 1
            continue
        tax_id = fields.get("tax id") or next((v for k2, v in fields.items() if k2.startswith("account")), "")
        account = (tax_id.split()[0] if tax_id.split() else "").split("/")[0].rstrip("-.,;:")
        if not account or not _looks_like_id(account):
            res.skipped_no_account += 1
            continue
        cause = first_cause(_LABEL_START.match(block[0]).group(1) or "")
        amount = fields.get("struck-off amount") or fields.get("minimum bid")
        res.rows.append(SaleTableRow(
            account=account, cause=cause, legal=_flat(fields.get("property description")) or None,
            address=_flat(fields.get("address")) or None, min_bid=money(amount),
            value=money(fields.get("value"))))
    return res


_MONTHS = "JANUARY|FEBRUARY|MARCH|APRIL|MAY|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER"
_SALE_DATE = re.compile(rf"\b({_MONTHS})\s+(\d{{1,2}})(?:ST|ND|RD|TH)?,?\s+(20\d\d)\b", re.I)


def sale_date_from_text(text: str) -> str | None:
    """The sale date a sale document states in its heading: the first
    'MONTH D, YYYY' within the first 400 characters. Never a guess from a
    file name or from 'the first Tuesday'."""
    head = (text or "")[:400]
    m = _SALE_DATE.search(head)
    if not m:
        return None
    month = _MONTHS.split("|").index(m.group(1).upper()) + 1
    day = int(m.group(2))
    if not 1 <= day <= 31:
        return None
    return f"{int(m.group(3)):04d}-{month:02d}-{day:02d}"
