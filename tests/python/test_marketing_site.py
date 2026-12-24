"""The signed-out home page says what TAXACQ is, in the company's voice (marketing plan, 2026-12-24)."""
from __future__ import annotations

import re
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
INDEX = (REPO / "public/index.html").read_text(encoding="utf-8")
LANG_ES = (REPO / "public/lang-es.js").read_text(encoding="utf-8")
BANNED = re.compile(r"early access|guarantee|\bdeal\b|small independent|tell (me|us) what|\bscore|\bROI\b|profit|wealth", re.I)


def _why() -> str:
    m = re.search(r'<div class="landing-why" aria-labelledby="landingWhyHead">(.*?)</div>', INDEX, re.S)
    assert m, "the Why TAXACQ block is on the home page"
    return m.group(1)


def test_why_taxacq_has_seven_points_zillow_first_and_no_typed_number():
    block = _why()
    points = re.findall(r"<li><b>(.*?)</b> (.*?)</li>", block)
    assert len(points) == 7
    assert points[0][0] == "Zillow doesn't list most county tax sale property."
    text = re.sub(r"<[^>]+>", "", block)
    assert not re.search(r"\d", text) and not BANNED.search(text)
    # Inside #landing, so it is shown only while the visitor is signed out.
    assert INDEX.index('<section id="landing"') < INDEX.index('class="landing-why"') < INDEX.index('id="landingFooter"')


def test_every_why_sentence_has_spanish():
    for head, body in re.findall(r"<li><b>(.*?)</b> (.*?)</li>", _why()):
        for s in (head, body):
            assert f'"{s.replace(chr(34), chr(92) + chr(34))}":' in LANG_ES, s
