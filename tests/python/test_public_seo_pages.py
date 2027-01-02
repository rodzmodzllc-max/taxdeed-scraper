"""Public SEO pages built by scripts/build_public_guides.py (2026-12-14, SEO audit C2, C3, A1).

Pins:
  - /learn/ and one /learn/<lesson-id> page per lesson in public/learn.json, each with the lesson text, the disclaimer,
    a link into the app's #/learn?lesson= and to the matching Buyer's Guide step;
  - /guides/lien-states groups every state by its LIENS_CERTIFICATES eligibility in data/state_ledgers.csv, never
    calls a state "not offered" without NOT_OFFERED evidence, and links only VERIFIED answers;
  - /guides/<st>/over-the-counter exists exactly for the states whose AVAILABLE eligibility is OFFERED or
    COUNTY_DEPENDENT, and links the listings page and the app;
  - /list-your-company is root-only, has the site header and footer, an example marked "Example" and the form unchanged;
  - every page is well-formed, script-free (JSON-LD, /boot.js, the analytics beacon; the company page also its own
    form helper), indexable, with a canonical link, a BreadcrumbList and a title and description no other page uses;
  - every page is in the sitemap.
"""
from __future__ import annotations

import csv
import html
import json
import re
from pathlib import Path

import pytest

from test_public_guides import Checker, target  # noqa: E402  (tests/python is on sys.path under pytest)

REPO = Path(__file__).resolve().parents[2]
GUIDES, LEARN = REPO / "guides", REPO / "learn"
COMPANY = REPO / "list-your-company.html"
DOC = json.loads((REPO / "public/buyers-guide.json").read_text(encoding="utf-8"))
LEARN_DOC = json.loads((REPO / "public/learn.json").read_text(encoding="utf-8"))
with (REPO / "data/state_ledgers.csv").open(encoding="utf-8", newline="") as f:
    ELIG = {(r["state"], r["ledger"]): r["eligibility"] for r in csv.DictReader(f)}
SELLS = ("OFFERED", "COUNTY_DEPENDENT")
LESSONS = [(c, l) for c in LEARN_DOC["courses"] for l in c["lessons"]]
OTC = sorted(st for st in DOC["states"] if ELIG.get((st, "AVAILABLE")) in SELLS)


def read(p: Path) -> str:
    return p.read_text(encoding="utf-8")


def text_of(p: Path) -> str:
    t = read(p)
    return html.unescape(re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t[t.index("<main"):t.index("</main>")])))


def all_public_pages() -> list[Path]:
    return sorted(GUIDES.rglob("*.html")) + sorted(LEARN.rglob("*.html")) + [COMPANY]


NEW_PAGES = ([LEARN / "index.html"] + [LEARN / f"{l['id']}.html" for _, l in LESSONS] + [GUIDES / "lien-states.html"]
             + [GUIDES / st.lower() / "over-the-counter.html" for st in OTC] + [COMPANY])


def rel_of(p: Path) -> str:
    r = "/" + p.relative_to(REPO).as_posix()
    return r[:-len("index.html")] if r.endswith("/index.html") else r[:-len(".html")]


def test_learn_pages_follow_learn_json():
    assert {p.name for p in LEARN.glob("*.html")} == {"index.html"} | {f"{l['id']}.html" for _, l in LESSONS}
    index = read(LEARN / "index.html")
    for course, lesson in LESSONS:
        page = read(LEARN / f"{lesson['id']}.html")
        words = text_of(LEARN / f"{lesson['id']}.html")
        assert f'href="/learn/{lesson["id"]}"' in index, lesson["id"]
        for para in lesson["body"] + lesson.get("steps", []):
            assert para in words, (lesson["id"], para[:40])
        assert LEARN_DOC["disclaimer"] in words, lesson["id"]
        assert f'href="/#/learn?lesson={lesson["id"]}"' in page, lesson["id"]
        ledger = lesson.get("ledger") or course["ledger"]
        assert re.search(rf'href="/[a-z]{{0,2}}#/guide\?ledger={ledger}&amp;step={lesson["guide_step"]}"', page), lesson["id"]
        # 2026-12-14: Try it (the app's own page, or a public page), See ... now (the List) and Read more (guides).
        if lesson.get("try"):
            href = lesson["try"]["href"]
            want = "/" + href if href.startswith("#/") else href
            assert f'href="{html.escape(want)}">Try it: {html.escape(lesson["try"]["label"])}</a>' in page, lesson["id"]
        if lesson.get("see"):
            slug = {"AVAILABLE": "lands", "AUCTIONS": "auctions", "LIENS_CERTIFICATES": "certificates"}[lesson["see"]]
            assert f'href="/#/{slug}"' in page, lesson["id"]
        for r in lesson.get("read", []):
            if "{st}" in r["href"]:
                for st in OTC:
                    assert f'href="{r["href"].replace("{st}", st.lower())}"' in page, (lesson["id"], st)
            else:
                assert f'href="{r["href"]}"' in page, (lesson["id"], r["href"])
    # 2026-12-14: the paid classes are a catalog only - title and one line, "Locked", no lesson link, no price.
    for item in LEARN_DOC["paid"]:
        assert html.escape(item["title"]) in index, item["id"]
        assert f'href="/learn/{item["id"]}"' not in index
    assert "Locked" in index and "$" not in text_of(LEARN / "index.html")


def test_lien_states_page_uses_eligibility_and_verified_answers_only():
    page = read(GUIDES / "lien-states.html")
    words = text_of(GUIDES / "lien-states.html")
    for st, state in DOC["states"].items():
        e = ELIG.get((st, "LIENS_CERTIFICATES"), "NOT_VERIFIED")
        sec = re.search(rf'<section class="l-state" id="st-{st.lower()}">(.*?)</section>', page, re.S)
        assert sec, st
        label = {"OFFERED": "Sold statewide", "COUNTY_DEPENDENT": "Depends on the county",
                 "NOT_VERIFIED": "Not verified yet"}.get(e)
        assert label and f'<span class="g-scope">{label}</span>' in sec.group(1), (st, e)
        if e == "NOT_VERIFIED":
            assert "is not verified yet" in sec.group(1), st
        assert "Not offered" not in sec.group(1), st          # never without NOT_OFFERED evidence (none on file)
    own = re.sub(r'<article class="g-answer">.*?</article>', " ", page, flags=re.S)     # official answers are quoted as is
    assert "NOT_OFFERED" in ELIG.values() or not re.search(
        r"\bnot sold\b|do(es)? not sell|not offered", re.sub(r"<[^>]+>", " ", own), re.I)
    assert page.count('<article class="g-answer">') == page.count('Source: <a href="https://')


def test_over_the_counter_pages_exist_for_available_states_only():
    have = sorted(p.parent.name.upper() for p in GUIDES.glob("*/over-the-counter.html"))
    assert have == OTC and OTC
    for st in OTC:
        page = read(GUIDES / st.lower() / "over-the-counter.html")
        app = "/" if st == "FL" else f"/{st.lower()}"
        assert f'href="/listings/{st.lower()}"' in page and f'href="{app}#/lands"' in page, st
        assert '<section class="g-ledger" data-ledger="AVAILABLE"' in page or "g-cta" in page, st
        assert f'href="/guides/{st.lower()}/"' in page, st
    for st in DOC["states"]:
        if st not in OTC:
            assert not (GUIDES / st.lower() / "over-the-counter.html").exists(), st
    assert "Lands Available" not in text_of(GUIDES / "tx/over-the-counter.html")


def test_company_page_is_root_only_with_the_form_unchanged():
    assert COMPANY.exists() and not (REPO / "public/list-your-company.html").exists()
    flow = read(REPO / ".github/workflows/sync-public-to-root.yml")
    assert " list-your-company.html " not in re.search(r'FILES="([^"]+)"', flow).group(0).replace('"', " ")
    page = read(COMPANY)
    form = re.search(r'<form class="lc-form".*?</form>', page, re.S).group(0)
    assert 'method="post" action="https://cqnnnvpbocafuvpzfbzu.supabase.co/functions/v1/company-listing"' in form
    names = re.findall(r'name="([a-z_]+)"', form)
    assert names == ["company_name", "service", "description", "state", "whole_state", "counties", "phone", "website",
                     "licence_number", "licence_office", "email", "company_fax", "represents", "terms"]
    assert '<header class="g-top">' in page and '<footer class="g-foot site-footer"' in page
    ex = re.search(r'<figure class="lc-example".*?</figure>', page, re.S).group(0)
    assert '<span class="lc-example-tag">Example</span>' in ex and "not real" in ex and "@" not in ex
    words = text_of(COMPANY)
    for s in ("Who sees it", "What a listing shows", "free now", "never shown"):
        assert s in words, s
    assert 'src="/list-your-company.js"' in page and 'href="/list-your-company.css"' in page


@pytest.mark.parametrize("p", NEW_PAGES, ids=lambda p: p.relative_to(REPO).as_posix())
def test_new_pages_are_well_formed_indexable_and_linked(p):
    text = read(p)
    c = Checker()
    c.feed(text)
    assert not c.errors and c.stack == [], c.errors
    allowed = {"application/ld+json", "/boot.js", "https://static.cloudflareinsights.com/beacon.min.js"}
    if p == COMPANY:
        allowed.add("/list-your-company.js")
    if LEARN in p.parents:
        allowed.add("/learn/progress.js")      # 2027-01-02: lesson ticks in localStorage (no inline script)
    assert set(c.scripts) <= allowed and "/boot.js" in c.scripts
    assert "<script>" not in text                                 # no inline script
    for href in c.hrefs:
        if href.startswith("/") and not href.startswith("//"):
            path = re.split(r"[?#]", href.lstrip("/"))[0]
            assert not path or target("/" + path).exists() or (REPO / path).exists(), href
    for a in c.ext_links:
        if "fonts.googleapis.com" not in a["href"]:
            assert a["href"].startswith(("https://", "mailto:")) and "noopener" in (a.get("rel") or ""), a
    lds = [json.loads(m) for m in re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)]
    assert any(x.get("@type") == "BreadcrumbList" for x in lds)
    assert f'<link rel="canonical" href="https://taxacq.com{rel_of(p)}">' in text
    assert "noindex" not in text and text.count("<h1") == 1


def test_titles_and_descriptions_are_unique():
    titles, descs = {}, {}
    for p in all_public_pages():
        t = read(p)
        titles.setdefault(re.search(r"<title>(.*?)</title>", t).group(1), []).append(p)
        descs.setdefault(re.search(r'<meta name="description" content="([^"]*)"', t).group(1), []).append(p)
    assert not {k: v for k, v in titles.items() if len(v) > 1}
    assert not {k: v for k, v in descs.items() if len(v) > 1}


def test_sitemap_lists_the_new_pages():
    locs = set(re.findall(r"<loc>([^<]+)</loc>", read(REPO / "sitemap.xml")))
    for p in NEW_PAGES:
        assert f"https://taxacq.com{rel_of(p)}" in locs, p
    assert not (REPO / "public/learn").exists()                  # root-only, never mirrored
