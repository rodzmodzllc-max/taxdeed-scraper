"""2026-12-16: the static Spanish pages (scripts/public_pages_es.py), the five legal pages added the same day, and
what a signed-out visitor no longer downloads."""
from __future__ import annotations

import re
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO / "scripts"))
import public_pages_es as ES  # noqa: E402

SITE = "https://taxacq.com"
NEW_LEGAL = ("accessibility.html", "copyright.html", "data-sources.html", "education-disclaimer.html", "partner-disclosure.html")


def path_of(rel: str) -> Path:
    return REPO / ((rel.strip("/") + "/index.html").lstrip("/") if rel.endswith("/") else rel.strip("/") + ".html")


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


@pytest.mark.parametrize("en,es", ES.ES_PAGES.items())
def test_each_spanish_page_is_paired_with_its_english_page(en, es):
    a, b = read(path_of(en)), read(path_of(es))
    for t in (a, b):
        for lang, rel in (("en", en), ("es", es), ("x-default", en)):
            assert f'<link rel="alternate" hreflang="{lang}" href="{SITE}{rel}">' in t, (en, lang)
    assert '<html lang="es">' in b and '<html lang="en">' in a
    assert f'<link rel="canonical" href="{SITE}{es}">' in b and f'<link rel="canonical" href="{SITE}{en}">' in a
    assert "Traducción no oficial" in b and "noindex" not in b
    assert f"<loc>{SITE}{es}</loc>" in read(REPO / "sitemap.xml")


@pytest.mark.parametrize("es", [e for e in ES.ES_PAGES.values() if e != "/es/"])
def test_official_wording_stays_in_english(es):
    en = next(k for k, v in ES.ES_PAGES.items() if v == es)
    quotes = re.findall(r"<blockquote.*?</blockquote>", read(path_of(en)), re.S)
    assert quotes == re.findall(r"<blockquote.*?</blockquote>", read(path_of(es)), re.S)


@pytest.mark.parametrize("es", ES.ES_PAGES.values())
def test_spanish_page_links_work(es):
    for href in re.findall(r'<a\b[^>]*\shref="(/[^"]*)"', read(path_of(es))):
        p = href.replace("&amp;", "&").split("#")[0].split("?")[0]
        if p and p != "/":
            f = path_of(p)
            assert f.exists() or (REPO / p.strip("/")).exists(), href


def test_no_english_sentence_is_left_on_a_spanish_page():
    words = re.compile(r"\b(the|and|with|which|your|you|property|sold)\b")
    for es in ES.ES_PAGES.values():
        t = read(path_of(es))
        t = re.sub(r"<(script|style|svg|blockquote)\b.*?</\1>", "", t, flags=re.S)
        t = re.sub(r'<p class="g-meta">.*?</p>', "", t, flags=re.S)
        for s in re.split(r"<[^>]+>", t):
            assert len(words.findall(s)) < 3, (es, s)


@pytest.mark.parametrize("name", NEW_LEGAL)
def test_new_legal_pages(name):
    t = read(REPO / "public" / name)
    assert "info@taxacq.com" in t
    assert not re.search(r"\bLLC\b|\bInc\b|registered agent|designated agent", re.sub(r"<!--.*?-->", "", t, flags=re.S)) or name == "copyright.html"
    assert not re.search(r"refund|money[- ]back", t, re.I)
    for home in ("index.html", "tx.html", "la.html"):
        assert f'href="{name}"' in read(REPO / "public" / home), home
    assert f"{SITE}/{name.removesuffix('.html')}</loc>" in read(REPO / "sitemap.xml")


def test_the_refund_text_is_only_a_draft():
    t = read(REPO / "docs/legal/draft-refund-cancellation-renewal.md")
    assert "draft for the owner's lawyer" in t.lower()
    assert not (REPO / "public/refunds.html").exists()


def test_map_modules_and_service_worker_wait_for_sign_in():
    for f in (REPO / "public").glob("*.html"):
        assert not re.search(r'<script[^>]*src="(explore|satellite-map)\.js"', read(f)), f.name
    app = read(REPO / "public/app.js")
    body = app[app.index("async function showApp() {"):]
    assert body.split("\n", 2)[1].strip() == "loadSignedInFiles();"
    assert 'for (const file of ["./explore.js", "./satellite-map.js"])' in app
