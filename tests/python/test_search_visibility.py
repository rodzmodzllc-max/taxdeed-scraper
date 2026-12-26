"""Search visibility pass (2026-12-26). Pins what the built public pages carry for search engines and share previews:

  - every indexable public page has a description, a canonical link, Open Graph and a large Twitter card with the
    1200x628 share image, and JSON-LD;
  - county and state guides describe their VERIFIED answers as a FAQPage - only answers that are on the page;
  - guide URLs in the sitemap carry a lastmod (the newest verified date the page shows);
  - /learn/ lists the YouTube reels and describes each as a VideoObject with its upload date;
  - Spanish pages say es_US in og:locale;
  - the generated state pages describe themselves (WebPage + BreadcrumbList) with their own state and address.
"""
from __future__ import annotations

import html
import json
import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SKIP_DIRS = {"public", "tests", "docs", "out", "supabase", "scripts", "data", "harvesters", "alerts", "node_modules", ".github"}


def pages() -> list[Path]:
    out = []
    for p in REPO.rglob("*.html"):
        rel = p.relative_to(REPO)
        if rel.parts[0] in SKIP_DIRS or rel.name.startswith("google") or rel.name in ("404.html", "admin.html"):
            continue
        if "noindex" in p.read_text(encoding="utf-8", errors="replace"):
            continue
        out.append(p)
    return out


def ld_blocks(text: str) -> list[dict]:
    out = []
    for m in re.finditer(r'<script type="application/ld\+json">(.*?)</script>', text, re.S):
        d = json.loads(m.group(1))
        out += d.get("@graph", [d]) if isinstance(d, dict) else d
    return out


@pytest.mark.parametrize("page", pages(), ids=lambda p: str(p.relative_to(REPO)))
def test_every_public_page_has_search_and_share_tags(page):
    s = page.read_text(encoding="utf-8")
    for tag in ('name="description"', 'rel="canonical"', 'property="og:title"', 'property="og:description"',
                'property="og:image"', 'name="twitter:card"'):
        assert tag in s, tag
    assert ld_blocks(s), "no JSON-LD"
    assert '<img' not in s or all('alt=' in i for i in re.findall(r"<img\b[^>]*>", s))


def test_guides_share_a_large_card():
    s = (REPO / "guides/fl/pasco.html").read_text(encoding="utf-8")
    assert 'og:image" content="https://taxacq.com/icons/share-1200x628.png"' in s
    assert 'twitter:card" content="summary_large_image"' in s
    assert (REPO / "icons/share-1200x628.png").is_file()


def test_county_guide_faq_holds_only_answers_on_the_page():
    s = (REPO / "guides/fl/pasco.html").read_text(encoding="utf-8")
    faq = [b for b in ld_blocks(s) if b.get("@type") == "FAQPage"]
    assert len(faq) == 1 and faq[0]["mainEntity"]
    shown = html.unescape(re.sub(r"<[^>]+>", " ", s))
    for q in faq[0]["mainEntity"]:
        assert q["@type"] == "Question" and q["acceptedAnswer"]["@type"] == "Answer"
        assert q["acceptedAnswer"]["text"] in shown, q["name"]
        assert q["name"].split(": ", 1)[1] in shown


def test_guide_urls_carry_a_lastmod():
    sm = (REPO / "sitemap.xml").read_text(encoding="utf-8")
    assert re.search(r"<loc>https://taxacq.com/guides/fl/pasco</loc><lastmod>\d{4}-\d{2}-\d{2}</lastmod>", sm)


def test_learn_lists_the_reels_as_videos():
    s = (REPO / "learn/index.html").read_text(encoding="utf-8")
    vids = [b for b in ld_blocks(s) if b.get("@type") == "VideoObject"]
    assert len(vids) == 10 and len({v['contentUrl'] for v in vids}) == 10
    for v in vids:
        vid = v["contentUrl"].rsplit("/", 1)[1]
        assert f'href="https://www.youtube.com/shorts/{vid}"' in s
        assert re.match(r"\d{4}-\d{2}-\d{2}T", v["uploadDate"]) and v["thumbnailUrl"] and v["name"] and v["description"]


def test_spanish_pages_say_spanish():
    s = (REPO / "es/index.html").read_text(encoding="utf-8")
    assert 'og:locale" content="es_US"' in s and '<html lang="es"' in s


@pytest.mark.parametrize("code,name", [("al", "Alabama"), ("mi", "Michigan"), ("tx", "Texas"), ("la", "Louisiana")])
def test_state_pages_describe_their_own_state(code, name):
    s = (REPO / f"{code}.html").read_text(encoding="utf-8")
    page = next(b for b in ld_blocks(s) if b.get("@type") == "WebPage")
    assert page["url"] == f"https://taxacq.com/{code}" and page["about"]["name"] == name
    crumbs = next(b for b in ld_blocks(s) if b.get("@type") == "BreadcrumbList")
    assert crumbs["itemListElement"][-1]["item"] == f"https://taxacq.com/{code}"


def test_county_and_state_guides_offer_search_free_and_share_links():
    for rel in ("guides/fl/pasco.html", "guides/fl/index.html"):
        s = (REPO / rel).read_text(encoding="utf-8")
        go = s[s.index('<p class="g-go">'):]
        go = go[:go.index("</p>")]
        assert ">Search free</a>" in go and "?signup=1" in go
        share = s[s.index('<p class="g-share"'):]
        share = share[:share.index("</p>")]
        url = "https%3A%2F%2Ftaxacq.com%2F" + rel.replace("index.html", "").replace(".html", "").replace("/", "%2F")
        for host in ("facebook.com/sharer", "x.com/intent/post", "linkedin.com/sharing", "wa.me/", "mailto:"):
            assert host in share
        assert url in share
        assert "<script" not in share


def test_guide_article_carries_author_image_and_a_zoned_date():
    s = (REPO / "guides/fl/pasco.html").read_text(encoding="utf-8")
    art = next(b for b in ld_blocks(s) if b.get("@type") == "Article")
    assert art["author"]["name"] == "TAXACQ" and art["image"].endswith("share-1200x628.png")
    assert re.fullmatch(r"\d{4}-\d{2}-\d{2}T00:00:00\+00:00", art["dateModified"])
