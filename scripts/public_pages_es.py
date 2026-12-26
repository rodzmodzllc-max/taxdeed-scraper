"""Static Spanish versions of the main public pages (2026-12-16), for search engines and visitors without script.

build_public_guides.py builds each English page and hands it to spanish(); the result is written under /es/. The
words come from the Spanish the site already has - public/lang-es.js (labels, lessons) and data/buyers_guide_es.json
(verified guide answers) - plus data/public_pages_es.json, which holds what only these pages print. Nothing is
translated by a machine at build time: a sentence without Spanish stops the build, so a page is never half and half.

What stays in English on purpose: the official wording (quotes), source titles, citations, office names and place
names. The page says the translation is unofficial, and that the county guides and lessons it links to are in English.

A sentence is looked up whole. Inline tags are numbered marks in the key ("See <0>the list</0>."), and the Spanish
keeps the same marks; "#" stands for a number and "@" for a date, as in lang.js.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
PAGES_JSON = REPO / "data" / "public_pages_es.json"
ANSWERS_JSON = REPO / "data" / "buyers_guide_es.json"
LANG_JS = REPO / "public" / "lang-es.js"
SITE = "https://taxacq.com"
# English address -> Spanish address. "/" pairs with the short Spanish home page.
ES_PAGES = {"/": "/es/", "/guides/": "/es/guides/", "/guides/start": "/es/guides/start",
            "/guides/redemption": "/es/guides/redemption", "/guides/lien-states": "/es/guides/lien-states",
            "/learn/": "/es/learn/"}
NOTE = ('<p class="g-es-note" role="note">Traducción no oficial, hecha por TAXACQ. El texto oficial de cada oficina se '
        'muestra en inglés y es el que vale. Las guías de cada estado y condado, y las lecciones, se abren en inglés.</p>')
MONTHS = dict(zip("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(),
                  "ene feb mar abr may jun jul ago sep oct nov dic".split()))
DATE = re.compile(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) (\d{1,2}), (\d{4})\b")
NUMBER = re.compile(r"\d[\d,]*(?:\.\d+)?")
INLINE = {"a", "b", "strong", "span", "time", "em", "small", "br"}
TOKEN = re.compile(r"(<!--.*?-->|<[^>]+>)", re.S)
# Blocks copied as they are.
KEEP = re.compile(r"(<(script|style|svg|blockquote)\b.*?</\2>)", re.S)


def alternates(rel: str) -> str:
    """hreflang tags for an English page that has a Spanish version, else ''."""
    es = ES_PAGES.get(rel)
    if not es:
        return ""
    return (f'<link rel="alternate" hreflang="en" href="{SITE}{rel}">\n<link rel="alternate" hreflang="es" href="{SITE}{es}">\n'
            f'<link rel="alternate" hreflang="x-default" href="{SITE}{rel}">\n')


class Spanish:
    def __init__(self) -> None:
        js = LANG_JS.read_text(encoding="utf-8")
        pairs = re.findall(r'^("(?:[^"\\]|\\.)*"): ?("(?:[^"\\]|\\.)*"),?\s*$', js, re.M)
        self.table = {json.loads(k): json.loads(v) for k, v in pairs}
        self.table.update(json.loads(ANSWERS_JSON.read_text(encoding="utf-8")))
        own = json.loads(PAGES_JSON.read_text(encoding="utf-8")) if PAGES_JSON.exists() else {}
        self.table.update(own.get("strings", {}))
        self.names = set(own.get("same_in_spanish", []))
        self.patterns = [(re.compile(k + r"\Z"), v) for k, v in own.get("patterns", {}).items()]
        self.used: set[str] = set()
        self.missing: dict[str, str] = {}

    def lookup(self, s: str) -> str | None:
        if s in self.names or not re.search(r"[A-Za-z]{2}", re.sub(r"</?\d+/?>", "", s)):
            return s
        if s in self.table:
            self.used.add(s)
            return self.table[s]
        held: list[str] = []
        dates: list[str] = []
        key = DATE.sub(lambda m: (dates.append(f"{m[2]} {MONTHS[m[1]]} {m[3]}"), "@")[1], s)
        marks = re.split(r"(</?\d+/?>)", key)
        key = "".join(x if i % 2 else NUMBER.sub(lambda m: (held.append(m[0]), "#")[1], x) for i, x in enumerate(marks))
        if key == "@":
            return dates[0]
        if key in self.table:
            self.used.add(key)
            d, n = iter(dates), iter(held)
            return re.sub(r"[@#]", lambda m: next(d if m[0] == "@" else n), self.table[key])
        for rx, to in self.patterns:
            m = rx.match(s)
            if m:
                return re.sub(r"\\(\d)", lambda g: self.table.get(m[int(g[1])], m[int(g[1])]), to)
        return None

    def text(self, s: str, where: str) -> str:
        """One sentence (plain text or with numbered marks); unknown text is recorded as missing."""
        lead, core, tail = re.match(r"(\s*)(.*?)(\s*)\Z", s, re.S).groups()
        core = re.sub(r"\s+", " ", core)
        if not core:
            return s
        hit = self.lookup(core)
        if hit is None:
            self.missing.setdefault(core, where)
            hit = core
        return lead + hit + tail


def _link(href: str) -> str:
    """Internal links go to the Spanish page when there is one; the app and the listings open in Spanish."""
    h = html.unescape(href)
    if not h.startswith("/") or h.startswith("//"):
        return href
    path, hashmark, frag = h.partition("#")
    if path in ES_PAGES and not (path == "/" and frag):
        return html.escape(ES_PAGES[path] + hashmark + frag, quote=True)
    p, q, query = path.partition("?")
    if re.fullmatch(r"/|/[a-z]{2}|/listings/[a-z0-9-]*", p):
        query = "lang=es" + ("&" + query if query else "")
        return html.escape(f"{p}?{query}{hashmark}{frag}", quote=True)
    return href


def _attrs(es: Spanish, tag: str, where: str) -> str:
    for name in ("aria-label", "alt", "placeholder"):
        tag = re.sub(rf'(\s{name}=")([^"]+)(")',
                     lambda m: m[1] + html.escape(es.text(html.unescape(m[2]), where), quote=True) + m[3], tag)
    if re.match(r"<a\b", tag):
        tag = re.sub(r'(\shref=")([^"]*)(")', lambda m: m[1] + _link(m[2]) + m[3], tag)
    if re.match(r'<meta (?:name="description"|property="og:(?:title|description)")', tag):
        tag = re.sub(r'(content=")([^"]+)(")',
                     lambda m: m[1] + html.escape(es.text(html.unescape(m[2]), where), quote=True) + m[3], tag)
    return tag


def _segment(es: Spanish, tokens: list[str], where: str) -> str:
    """Text with inline tags: tags become numbered marks, the sentence is looked up, the tags come back."""
    if not re.search(r"[A-Za-z]{2}", "".join(t for t in tokens if not t.startswith("<"))):
        return "".join(_attrs(es, t, where) if t.startswith("<") else t for t in tokens)
    depth = low = 0
    for t in tokens:
        depth += 0 if not t.startswith("<") or t.startswith("<br") else -1 if t.startswith("</") else 1
        low = min(low, depth)
    if depth or low:      # a picture or icon split the link: each piece of text stands alone
        return "".join(_attrs(es, t, where) if t.startswith("<") else html.escape(es.text(html.unescape(t), where), quote=True)
                       for t in tokens)
    # Outer tags that wrap the whole sentence are not part of the key.
    if tokens[0].startswith("<") and not tokens[0].startswith("</") and len(tokens) > 2 and tokens[-1].startswith("</"):
        depth = 0
        for i, t in enumerate(tokens):
            if t.startswith("</"):
                depth -= 1
            elif t.startswith("<") and not t.startswith("<br"):
                depth += 1
            if depth == 0:
                break
        if i == len(tokens) - 1:
            return _attrs(es, tokens[0], where) + _segment(es, tokens[1:-1], where) + tokens[-1]
    # Only links or labels side by side (a menu): each is its own text.
    depth = 0
    loose = []
    for t in tokens:
        if t.startswith("<"):
            depth += 0 if t.startswith("<br") else -1 if t.startswith("</") else 1
        elif depth == 0 and re.search(r"\w", t):
            loose.append(t)
    if not loose and "".join(tokens).count("</") > 1:
        return "".join(_attrs(es, t, where) if t.startswith("<") else html.escape(es.text(html.unescape(t), where), quote=True)
                       for t in tokens)
    tags: list[tuple[str, str]] = []
    stack: list[int] = []
    key = ""
    for t in tokens:
        if t.startswith("<br"):
            tags.append((t, "")); key += f"<{len(tags) - 1}/>"
        elif t.startswith("</"):
            i = stack.pop(); tags[i] = (tags[i][0], t); key += f"</{i}>"
        elif t.startswith("<"):
            tags.append((_attrs(es, t, where), "")); stack.append(len(tags) - 1); key += f"<{len(tags) - 1}>"
        else:
            key += html.unescape(t)
    out = es.text(key, where)
    if sorted(re.findall(r"</?\d+/?>", out)) != sorted(re.findall(r"</?\d+/?>", key)):
        raise SystemExit(f"Spanish text lost a tag on {where}: {key}")
    esc = html.escape(re.sub(r"<(/?\d+/?)>", "\x01\\1\x02", out), quote=True)
    return re.sub("\x01(/?)(\\d+)/?\x02", lambda m: tags[int(m[2])][1 if m[1] else 0], esc)


def _meta(es: Spanish, block: str, where: str) -> str:
    """"Source: title · citation · office · Checked date": labels in Spanish, names as published."""
    block = re.sub(r">(Source|From|Office): ", lambda m: ">" + {"Source": "Fuente", "From": "De", "Office": "Oficina"}[m[1]] + ": ", block)
    block = block.replace("Checked <time", "Consultado el <time").replace("Official page</a>", "Página oficial</a>")
    return DATE.sub(lambda m: f"{m[2]} {MONTHS[m[1]]} {m[3]}", block)


def spanish(es: Spanish, page: str, rel: str) -> str:
    where = ES_PAGES[rel]
    out: list[str] = []
    held: list[str] = []

    def hold(m) -> str:
        held.append(m[0])
        return f"<!--keep{len(held) - 1}-->"

    page = KEEP.sub(hold, page)
    page = re.sub(r'<p class="g-meta">(?:Source|From|Office): .*?</p>', lambda m: (held.append(_meta(es, m[0], where)), f"<!--keep{len(held) - 1}-->")[1], page, flags=re.S)
    run: list[str] = []

    def flush() -> None:
        if run:
            out.append(_segment(es, run, where)); run.clear()

    for t in TOKEN.split(page):
        if not t:
            continue
        m = re.match(r"</?([a-z0-9]+)", t)
        if t.startswith("<!--"):
            # A held block inside a sentence (an icon in a link) ends the run; it is never translated.
            flush(); out.append(t)
        elif t.startswith("<") and m and m[1] in INLINE:
            run.append(t)
        elif t.startswith("<"):
            flush(); out.append(_attrs(es, t, where))
        else:
            run.append(t)
    flush()
    text = "".join(out)
    text = re.sub(r"<!--keep(\d+)-->", lambda m: _held(es, held[int(m[1])], where), text)
    text = text.replace('<html lang="en">', '<html lang="es">', 1)
    text = text.replace('<meta property="og:locale" content="en_US">',
                        '<meta property="og:locale" content="es_US">\n<meta property="og:locale:alternate" content="en_US">', 1)
    text = text.replace(f'<link rel="canonical" href="{SITE}{rel}">', f'<link rel="canonical" href="{SITE}{where}">', 1)
    text = text.replace(f'<meta property="og:url" content="{SITE}{rel}">', f'<meta property="og:url" content="{SITE}{where}">', 1)
    text = text.replace(f'<a class="g-top-cta" lang="es" hreflang="es" href="{where}">Español</a>',
                        f'<a class="g-top-cta" lang="en" hreflang="en" href="{rel if rel != "/" else "/?lang=en"}">English</a>', 1)
    i = text.index("</h1>") + len("</h1>")
    return text[:i] + "\n" + NOTE + text[i:]


def _held(es: Spanish, block: str, where: str) -> str:
    if not block.startswith('<script type="application/ld+json">'):
        return block
    body = json.loads(block[block.index(">") + 1:block.rindex("<")].replace("<\\/", "</"))

    def fix(node):
        if isinstance(node, dict):
            org = node.get("@type") == "Organization"
            return {k: (es.text(v, where) if k in ("name", "headline", "description") and isinstance(v, str) and not org
                        else "es" if k == "inLanguage"
                        else SITE + ES_PAGES[v[len(SITE):]] if k in ("url", "item") and not org and isinstance(v, str) and v[len(SITE):] in ES_PAGES
                        else fix(v)) for k, v in node.items()}
        return [fix(x) for x in node] if isinstance(node, list) else node

    return ('<script type="application/ld+json">' + json.dumps(fix(body), ensure_ascii=False, sort_keys=True).replace("</", "<\\/")
            + "</script>")
