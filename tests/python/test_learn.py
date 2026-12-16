"""Learn page lessons (public/learn.json, public/learn.js, docs/learn.md).

2026-12-14 (owner, course access): the FREE Learn page is four light tutorials - one per ledger (Available,
Auctions, Liens & Certificates; find it, buy it, the risks) and "How to use TAXACQ" (search, the map, the
watchlist) - each with its video. Everything else is a paid class, turned off for now: learn.json "paid" is only
the catalog (id, title, one line), shown as Locked with "Request access". The classes' lessons are NOT public:
they live in the database (learn_content, migrations 064 / 068; see test_migration_064_learn_course_access.py)
and are read only by an administrator or an account granted that class.

Content rules (unchanged): general education only - no digit anywhere, no advice wording, the disclaimer on every
lesson, and a Spanish entry in lang-es.js for every string a reader sees. No price on a class card.
"""
from __future__ import annotations

import hashlib
import html
import json
import re
import subprocess
import sys
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
LEARN = json.loads((REPO / "public" / "learn.json").read_text(encoding="utf-8"))
GUIDE = json.loads((REPO / "public" / "buyers-guide.json").read_text(encoding="utf-8"))
LEDGERS = {"AUCTIONS", "AVAILABLE", "LIENS_CERTIFICATES"}
STEPS = ["find", "check", "buy", "after", "risks"]
COURSE_ORDER = ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES", "using-taxacq"]
FREE_LESSONS = {"AVAILABLE": ["available-find", "available-buy", "available-risks"],
                "AUCTIONS": ["auctions-find", "auctions-buy", "auctions-risks"],
                "LIENS_CERTIFICATES": ["liens-find", "liens-buy", "liens-risks"],
                "using-taxacq": ["using-search", "using-map", "using-watchlist"]}
PAID = ["start-here", "reading-a-record", "kinds-in-depth", "before-you-buy", "check-from-home", "money", "after-you-win",
        "bidding-in-depth", "using-taxacq-more", "myths", "state-deep-dives", "case-studies", "due-diligence-toolkit",
        "budget-to-bid", "after-the-sale", "certificates-in-depth", "otc-land-bank", "quizzes-certificate",
        "rule-change-updates"]
# The app's own routes (public/app.js routeFromHash): a "Try it" link must open one of them.
APP_ROUTES = {"lands", "auctions", "certificates", "list", "dashboard", "map", "watchlist", "saved", "help", "profile",
              "counties", "research", "rules", "guide", "learn", "county"}


def lessons():
    for c in LEARN["courses"]:
        for lesson in c["lessons"]:
            yield c, lesson


def visible_strings():
    out = [LEARN["greeting"], LEARN["disclaimer"]] + [s["title"] for s in LEARN["steps"]]
    for c in LEARN["courses"]:
        out += [c["title"], c["summary"]]
    for _, lesson in lessons():
        out += [lesson["title"], *lesson["body"], *lesson["steps"]]
        out += [r["title"] for r in lesson.get("read", [])]
        if lesson.get("try"):
            out.append(lesson["try"]["label"])
    for s in LEARN["paid"]:
        out += [s["title"], s["text"]]
    return out


def test_four_free_tutorials_and_nothing_else_public():
    assert set(LEARN) == {"_comment", "version", "greeting", "disclaimer", "steps", "courses", "paid", "videos"}
    assert [c.get("id") or c["ledger"] for c in LEARN["courses"]] == COURSE_ORDER
    for c in LEARN["courses"]:
        key = c.get("id") or c["ledger"]
        assert [lesson["id"] for lesson in c["lessons"]] == FREE_LESSONS[key], key
        assert c["video"] == (c.get("ledger") or "intro"), "every tutorial keeps its video"
    for c in LEARN["courses"]:
        if c.get("ledger"):
            assert c["title"] == GUIDE["ledgers"][c["ledger"]], "course titles use the app's ledger names"
            assert [lesson["guide_step"] for lesson in c["lessons"]] == ["find", "buy", "risks"]
    assert next(c for c in LEARN["courses"] if c.get("id") == "using-taxacq")["title"] == "How to use TAXACQ"
    assert sum(len(c["lessons"]) for c in LEARN["courses"]) == 12


def test_paid_catalog_is_title_and_one_line_only():
    assert [p["id"] for p in LEARN["paid"]] == PAID
    for p in LEARN["paid"]:
        assert set(p) == {"id", "title", "text"}, "a class card carries no lessons, price, link or action"
        assert re.fullmatch(r"[a-z][a-z0-9-]+", p["id"]) and p["title"].strip() and p["text"].strip()
        assert not re.search(r"\$|\bprice|subscri|sign up|per month", p["text"], re.I), p


def _hash(text):
    return hashlib.sha256(re.sub(r"\s+", " ", text).strip().encode("utf-8")).hexdigest()[:20]


def _strings_of(path, text):
    """Every string a file holds: JSON / JS / SQL / Python literals, HTML text nodes, and whole lines."""
    out = [html.unescape(x) for x in re.findall(r">([^<>]{60,})<", text)] if path.suffix == ".html" else []
    for lit in re.findall(r'"(?:[^"\\\n]|\\.)*"', text):
        try:
            out.append(json.loads(lit))
        except ValueError:
            out.append(lit[1:-1])
    out += [x.replace("''", "'") for x in re.findall(r"'((?:[^'\n]|'')*)'", text)]
    return out + [ln.strip(" \t-*>#") for ln in text.splitlines()]


def test_no_locked_lesson_or_quiz_text_anywhere_in_the_repository():
    """The classes are paid and this repository is public (2026-12-16): the text is checked by hash, never stored here."""
    private = json.loads((REPO / "tests/python/fixtures/learn_private_hashes.json").read_text(encoding="utf-8"))
    hashes = set(private["hashes"])
    assert len(hashes) > 1000 and len(private["lessons_065"]) == 61
    files = [f for pat in ("public/*.js", "public/*.json", "public/*.html", "learn/*.html", "*.js", "*.json", "*.html", "docs/*.md",
                           "scripts/*.py", "scripts/migrations/06*.sql", "tests/*.mjs", "tests/audit/learn*.mjs", "tests/vendor/*.js") for f in REPO.glob(pat)]
    assert len(files) > 50
    # The checker itself works: a known free paragraph is found by the same route.
    learn = REPO / "public" / "learn.json"
    free = LEARN["courses"][0]["lessons"][0]["body"][0]
    assert _hash(free) in {_hash(s) for s in _strings_of(learn, learn.read_text(encoding="utf-8"))}
    for f in files:
        found = [s for s in _strings_of(f, f.read_text(encoding="utf-8", errors="ignore")) if len(s) >= 60 and _hash(s) in hashes]
        assert not found, (f.name, found[0][:60])
    sitemap = (REPO / "sitemap.xml").read_text(encoding="utf-8")
    for lesson, _ in private["lessons_065"]:
        assert f"/learn/{lesson}<" not in sitemap, lesson


def test_public_learn_pages_are_the_free_lessons_only():
    pages = sorted(f.stem for f in (REPO / "learn").glob("*.html"))
    assert pages == sorted(["index", *[i for ids in FREE_LESSONS.values() for i in ids]])
    index = (REPO / "learn" / "index.html").read_text(encoding="utf-8")
    for p in LEARN["paid"]:
        assert p["title"].replace("'", "&#x27;") in index or p["title"] in index, p["id"]
    assert "Myth vs fact</h2>" not in index


def test_try_and_read_links():
    tutorials = next(c for c in LEARN["courses"] if c.get("id") == "using-taxacq")
    for lesson in tutorials["lessons"]:
        assert lesson.get("try"), f"{lesson['id']}: every How to use TAXACQ lesson ends with Try it"
    for _, lesson in lessons():
        if lesson.get("try"):
            t = lesson["try"]
            assert set(t) == {"label", "href"} and t["label"].strip()
            m = re.fullmatch(r"#/([a-z]+)(?:\?[a-z]+=[a-z]+)?", t["href"])
            assert m and m.group(1) in APP_ROUTES, (lesson["id"], t["href"])
        for r in lesson.get("read", []):
            href = r["href"]
            if "{st}" in href:
                assert href == "/guides/{st}/over-the-counter", lesson["id"]
            elif href.endswith("/"):
                assert (REPO / href.strip("/") / "index.html").exists(), href
            else:
                assert (REPO / (href.lstrip("/") + ".html")).exists(), href
    seen = {lesson["id"]: lesson.get("see") for _, lesson in lessons() if lesson.get("see")}
    assert seen == {"available-find": "AVAILABLE", "auctions-find": "AUCTIONS", "liens-find": "LIENS_CERTIFICATES"}


def test_available_buy_names_the_acquisition_modes():
    buy = next(lesson for _, lesson in lessons() if lesson["id"] == "available-buy")
    text = " ".join(buy["body"])
    for word in ("online", "mail", "phone", "in person", "How to acquire"):
        assert word in text, word


def test_every_lesson_has_title_body_steps_and_a_guide_step():
    guide_steps = {s["id"] for s in GUIDE["journey"]["steps"]}
    for c, lesson in lessons():
        assert (lesson.get("ledger") or c.get("ledger") or "AUCTIONS") in LEDGERS, lesson["id"]
        assert lesson["title"].strip()
        assert isinstance(lesson["body"], list) and 1 <= len(lesson["body"]) <= 3 and all(p.strip() for p in lesson["body"])
        assert isinstance(lesson["steps"], list) and 3 <= len(lesson["steps"]) <= 5 and all(st.strip() for st in lesson["steps"])
        assert lesson["guide_step"] in guide_steps, f"{lesson['id']}: not a Buyer's Guide journey step"


def test_no_percentages_or_dollar_amounts_anywhere():
    for text in visible_strings():
        assert not re.search(r"\d", text), text


@pytest.mark.parametrize("phrase", ["good deal", "great deal", "guarantee", "you will earn", "profit", "returns of", "should buy", "should invest", "safe investment", "risk-free"])
def test_no_advice_or_promise_wording(phrase):
    for text in visible_strings():
        low = text.lower()
        if phrase == "guarantee":
            assert "guarantee" not in low or "does not guarantee" in low, text
        else:
            assert phrase not in low, text


def test_disclaimer_and_class_hooks():
    assert LEARN["disclaimer"] == "Educational only. Not legal, tax or investment advice."
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    for hook in ("data-learn-disclaimer", "data.disclaimer", "data-learn-paid", "data-learn-class=", "data-learn-request",
                 "data-learn-class-open", "ctx.loadLearnClass", "ctx.requestLearnAccess", "ctx.learnAccess", "body_es"):
        assert hook in js, hook
    app = (REPO / "public" / "app.js").read_text(encoding="utf-8")
    for hook in ('sb.rpc("request_learn_access"', 'from("learn_content")', 'from("learn_grants")', "learnAccess, requestLearnAccess, loadLearnClass"):
        assert hook in app, hook
    # The search answers open free tutorials only.
    topics = app[app.index("GS_ANSWER_TOPICS"):][:3000]
    free = {i for ids in FREE_LESSONS.values() for i in ids}
    for lid in re.findall(r'"([a-z]+-[a-z]+)", "(?:AVAILABLE|AUCTIONS|LIENS_CERTIFICATES)"', topics):
        assert lid in free, lid


def test_every_visible_string_has_spanish():
    out = subprocess.run(["node", "-e", "global.window={};require('./public/lang-es.js');process.stdout.write(JSON.stringify(window.TDW_ES.strings))"],
                         cwd=REPO, capture_output=True, text=True, encoding="utf-8")
    if out.returncode != 0:
        pytest.skip("node not available")
    es = json.loads(out.stdout)
    missing = [t for t in visible_strings() if t not in es]
    assert not missing, missing
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    for t in ["Free tutorials", "Classes", "Locked", "Requested", "Unlocked", "Request access", "Request access to all classes",
              "Open class", "Close class", "A quick tour of TAXACQ", "Request sent. An administrator will review it."]:
        assert t in js, t
        assert t in es, t


def test_learn_files_are_mirrored_and_precached():
    workflow = (REPO / ".github" / "workflows" / "sync-public-to-root.yml").read_text(encoding="utf-8")
    sw = (REPO / "public" / "sw.js").read_text(encoding="utf-8")
    headers = (REPO / "public" / "_headers").read_text(encoding="utf-8")
    for f in ("learn.js", "learn.css", "learn.json"):
        assert f" {f} " in workflow
        assert f'"/{f}"' in sw
        assert f"/{f}\n  Cache-Control: no-cache" in headers
        assert (REPO / f).read_bytes() == (REPO / "public" / f).read_bytes()


# ---- Learn by state (2026-12-10) ---------------------------------------------------------------------------
# public/learn-states.json: per state and ledger, the record's eligibility (copied from data/state_ledgers.csv by
# scripts/build_learn_eligibility.py - the same record as the Buyer's Guide), the state's own name, a summary,
# key facts and the official sources. State facts may hold statute numbers (the no-digit rule above is for the
# course lessons only). learn.json "videos" maps each ledger, and the not-offered clip, to a same-origin file.
STATES_FILE = REPO / "public" / "learn-states.json"
LEARN_STATES = json.loads(STATES_FILE.read_text(encoding="utf-8"))


def state_meta_codes():
    app = (REPO / "public" / "app.js").read_text(encoding="utf-8")
    block = app[app.index("const STATE_META = {"):app.index("const STATE_CODES")]
    return re.findall(r"^\s*([A-Z]{2}): \{ name:", block, re.M)


def test_learn_states_file_is_valid():
    assert isinstance(LEARN_STATES.get("states"), dict) and LEARN_STATES["states"]
    for code, st in LEARN_STATES["states"].items():
        assert re.fullmatch(r"[A-Z]{2}", code) and st["name"].strip()
        for ledger, x in st["ledgers"].items():
            assert ledger in LEDGERS
            assert "offered" not in x, (code, ledger, "Learn keeps no second, hand-written offered answer")
            assert x["eligibility"] in ELIGIBILITIES, (code, ledger)
            assert isinstance(x["summary"], str) and x["summary"].strip(), (code, ledger)
            assert isinstance(x["key_facts"], list) and all(isinstance(f, str) and f.strip() for f in x["key_facts"])
            assert isinstance(x["sources"], list)
            for s in x["sources"]:
                assert s["title"].strip() and s["url"].strip(), (code, ledger)


def test_every_app_state_in_the_file_has_three_ledgers():
    codes = state_meta_codes()
    assert codes, "STATE_META not found in app.js"
    covered = [c for c in codes if c in LEARN_STATES["states"]]
    assert covered, "no STATE_META state is in learn-states.json"
    for c in covered:
        assert set(LEARN_STATES["states"][c]["ledgers"]) == LEDGERS, c


def test_yes_and_no_cite_an_https_source():
    for code, st in LEARN_STATES["states"].items():
        for ledger, x in st["ledgers"].items():
            if x["eligibility"] in {"OFFERED", "COUNTY_DEPENDENT", "NOT_OFFERED"}:
                assert any(s["url"].startswith("https://") for s in x["sources"]), (code, ledger)


# ---- One truth for "is this sold in this state" (2026-12-14) ------------------------------------------------
# Audit: Learn said "Not sold in Wyoming" for Auctions while the app listed Albany's lien sale there, and "Not
# sold in Texas" for Liens while the Buyer's Guide said "Not established". Learn now reads the same record:
# data/state_ledgers.csv eligibility == learn-states.json eligibility == buyers-guide.json offered.
ELIGIBILITIES = {"OFFERED", "NOT_OFFERED", "COUNTY_DEPENDENT", "NOT_VERIFIED", "SOURCE_RESTRICTED"}


def ledger_records():
    import csv
    with (REPO / "data" / "state_ledgers.csv").open(encoding="utf-8", newline="") as f:
        return {(r["state"], r["ledger"]): (r["eligibility"] or "NOT_VERIFIED") for r in csv.DictReader(f)}


def test_learn_eligibility_is_the_ledger_record():
    rec = ledger_records()
    for code, st in LEARN_STATES["states"].items():
        for ledger, x in st["ledgers"].items():
            assert x["eligibility"] == rec.get((code, ledger), "NOT_VERIFIED"), (code, ledger)


def test_learn_and_buyers_guide_agree_on_offered():
    for code, st in GUIDE["states"].items():
        for ledger, g in st["ledgers"].items():
            assert LEARN_STATES["states"][code]["ledgers"][ledger]["eligibility"] == g["offered"], (code, ledger)


def test_learn_eligibility_copy_is_current():
    out = subprocess.run([sys.executable, "scripts/build_learn_eligibility.py", "--check"], cwd=REPO, capture_output=True, text=True)
    assert out.returncode == 0, out.stdout + out.stderr


def test_not_sold_only_from_a_not_offered_record():
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    # The card's look comes from the record's eligibility, never from a hand-written field.
    assert "x.offered" not in js
    assert 'v === "NOT_OFFERED" ? "NO"' in js
    assert "Not verified yet for" in js and "Not confirmed yet for" not in js
    for code, st in LEARN_STATES["states"].items():
        for ledger, x in st["ledgers"].items():
            if x["eligibility"] == "NOT_OFFERED":
                continue
            # A card that is not NOT_OFFERED never says, in its own name or first words, that the state does not sell it.
            assert not re.match(r"None\b", x["local_name"]), (code, ledger, x["local_name"])
            assert not re.match(r"^[A-Z][\w .]+ (does not|no longer) (sell|offer)", x["summary"]), (code, ledger)


def test_not_offered_caption_names_no_single_ledger():
    vtt = (REPO / "media" / "not-offered.en.vtt").read_text(encoding="utf-8")
    assert "Pick Available or Auctions" not in vtt
    assert re.search(r"Open one of the other two lists\s+to see what this state does sell\.", vtt)
    assert LEARN["videos"]["notOffered"]["captions"].startswith("/media/not-offered.en.vtt?v=")


@pytest.mark.parametrize("phrase", ["good deal", "great deal", "you will earn", "profit", "should buy", "should invest", "safe investment", "risk-free"])
def test_state_text_gives_no_advice(phrase):
    for st in LEARN_STATES["states"].values():
        for x in st["ledgers"].values():
            for text in [x["summary"], *x["key_facts"]]:
                assert phrase not in text.lower(), text


def test_videos_setting_is_same_origin_or_empty():
    videos = LEARN["videos"]
    assert set(k for k in videos if not k.startswith("_")) == LEDGERS | {"notOffered", "intro"}
    for k, v in videos.items():
        if k.startswith("_"):
            continue
        for field in ("url", "captions"):
            u = v[field]
            assert u == "" or (u.startswith("/") and not u.startswith("//")), (k, field, u)


def test_every_video_has_its_spanish_version():
    """Owner, 2026-12-15: with Spanish chosen everything switches, the videos too."""
    js = (REPO / "public" / "app.js").read_text(encoding="utf-8")
    for k, v in LEARN["videos"].items():
        if k.startswith("_"):
            continue
        for field in ("url", "captions"):
            en, es = v[field], v["es"][field]
            assert ".es." in es and (REPO / es.split("?")[0].lstrip("/")).stat().st_size > 100, (k, field, es)
            assert (REPO / en.split("?")[0].lstrip("/")).exists()
        assert (REPO / v["es"]["url"].split("?")[0].lstrip("/")).stat().st_size < 25 * 1024 * 1024, "Cloudflare Pages takes files up to 25 MiB"
    intro = LEARN["videos"]["intro"]
    for u in (intro["url"], intro["captions"], intro["es"]["url"], intro["es"]["captions"]):
        assert f'"{u}"' in js, u


def test_learn_by_state_spanish():
    out = subprocess.run(["node", "-e", "global.window={};require('./public/lang-es.js');process.stdout.write(JSON.stringify(window.TDW_ES))"],
                         cwd=REPO, capture_output=True, text=True, encoding="utf-8")
    if out.returncode != 0:
        pytest.skip("node not available")
    es = json.loads(out.stdout)
    assert all(isinstance(p, list) and len(p) == 2 for p in es["patterns"]), "a pattern is not a [rule, text] pair"
    strings, patterns = es["strings"], [p[0] for p in es["patterns"]]
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    needed = ["Learn by state", "Pick a state to see the three kinds of sale there. Every fact names its official source.",
              "State summaries are shown in English, like their official sources.", "State", "Called here", "Key facts",
              "Video coming soon", "Watch the video", "Source", "Checked @", "Close video", "Open the Buyer's Guide",
              "See how the other kinds of sale work:",
              "We have not confirmed from an official source that this kind of sale is offered in this state. Check the Buyer's Guide and ask the county before you act.",
              "The state summaries could not be loaded right now.",
              "How buying from an Available list works", "How a tax sale auction works", "How liens and certificates work",
              "When a kind of sale is not offered in a state",
              "Watch the Available video", "Watch the Auctions video", "Watch the Liens & Certificates video",
              "Try it", "Read more", "See Available properties now", "See auctions now", "See liens and certificates now"]
    for t in needed:
        assert t.split("@")[0].strip() in js, f"not drawn by learn.js any more: {t}"
        assert t in strings, t
    for p in ["Offered in (.+)", "Offered county by county in (.+)", "Offered parish by parish in (.+)", "Not sold in (.+)", "Not verified yet for (.+)"]:
        assert p in patterns, p
    # The state text itself stays in English, like the Buyer's Guide answers.
    assert js.count("data-no-lang") >= 5


def test_learn_states_mirrored_and_precached():
    workflow = (REPO / ".github" / "workflows" / "sync-public-to-root.yml").read_text(encoding="utf-8")
    sw = (REPO / "public" / "sw.js").read_text(encoding="utf-8")
    headers = (REPO / "public" / "_headers").read_text(encoding="utf-8")
    assert " learn-states.json " in workflow
    assert '"/learn-states.json"' in sw
    assert "/learn-states.json\n  Cache-Control: no-cache" in headers
    assert (REPO / "learn-states.json").read_bytes() == STATES_FILE.read_bytes()
    assert "paidClasses: false" in (REPO / "public" / "app.js").read_text(encoding="utf-8")
