"""Learn page lessons (public/learn.json, public/learn.js, docs/learn.md).

Three free courses, one per ledger, five lessons each in the Buyer's Guide journey order, plus a fourth
course, "Before you buy" (2026-12-14: the questions beginners in the groups ask most - who can buy, tax sale
vs foreclosure, claims that may survive, redeemable deeds, before you pay for a course), and Myth vs fact
cards. Every lesson has a title, body paragraphs, 3-5 "what to do" steps and a journey step to link to in
the guide. Content
rules: general education only - no number, percentage or dollar amount anywhere (state and county facts
live in the sourced Buyer's Guide), no advice wording, the disclaimer on every lesson, and a Spanish
entry in lang-es.js for every string a reader sees. The "coming soon" cards carry no price.

2026-12-14, second pass (out/ads/learn-research/learn-coverage.md section 3): seven more free courses in four groups -
Start here, Reading a property record, Check from home, Money, After you win, Bidding and certificates in depth and
Using TAXACQ (how-to lessons, each ending with a "Try it" link that opens the real feature) - plus "Read more" links
to the public guides, "See ... now" links into the List, four more myth cards and the paid modules as Coming soon.
"""
from __future__ import annotations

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
GROUPS = ["start", "ledgers", "deeper", "tutorials"]
COURSE_ORDER = ["start-here", "reading-a-record", "AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES", "before-you-buy",
                "check-from-home", "money", "after-you-win", "bidding-in-depth", "using-taxacq"]
# The app's own routes (public/app.js routeFromHash): a "Try it" or "See" link must open one of them.
APP_ROUTES = {"lands", "auctions", "certificates", "list", "dashboard", "map", "watchlist", "saved", "help", "profile",
              "counties", "research", "rules", "guide", "learn", "county"}
BEFORE = ["before-who-can-buy", "before-not-foreclosure", "before-liens-survive", "before-redeemable-deed", "before-paid-course"]


def lessons():
    for c in LEARN["courses"]:
        for lesson in c["lessons"]:
            yield c, lesson


def visible_strings():
    out = [LEARN["greeting"], LEARN["disclaimer"]] + [s["title"] for s in LEARN["steps"]]
    for g in LEARN["groups"]:
        out += [g["title"], g["summary"]]
    for c in LEARN["courses"]:
        out += [c["title"], c["summary"]]
    for _, lesson in lessons():
        out += [lesson["title"], *lesson["body"], *lesson["steps"]]
        out += [r["title"] for r in lesson.get("read", [])]
        if lesson.get("try"):
            out.append(lesson["try"]["label"])
    for s in LEARN["coming_soon"]:
        out += [s["title"], s["text"]]
    for m in LEARN["myths"]:
        out += [m["myth"], m["fact"]]
    return out


def test_three_ledgers_five_lessons_each():
    courses = [c for c in LEARN["courses"] if c.get("ledger")]
    assert len(courses) == 3
    assert {c["ledger"] for c in courses} == LEDGERS
    for c in courses:
        assert c["title"] == GUIDE["ledgers"][c["ledger"]], "course titles use the app's ledger names"
        assert [lesson["guide_step"] for lesson in c["lessons"]] == STEPS


def test_courses_in_their_groups_and_order():
    assert [g["id"] for g in LEARN["groups"]] == GROUPS
    assert [c.get("id") or c["ledger"] for c in LEARN["courses"]] == COURSE_ORDER
    by_group = {g: [c.get("id") or c["ledger"] for c in LEARN["courses"] if c["group"] == g] for g in GROUPS}
    assert by_group == {"start": ["start-here", "reading-a-record"],
                        "ledgers": ["AVAILABLE", "AUCTIONS", "LIENS_CERTIFICATES", "before-you-buy"],
                        "deeper": ["check-from-home", "money", "after-you-win", "bidding-in-depth"],
                        "tutorials": ["using-taxacq"]}
    sizes = {c.get("id") or c["ledger"]: len(c["lessons"]) for c in LEARN["courses"]}
    assert sizes["start-here"] == 5 and sizes["reading-a-record"] == 6 and sizes["check-from-home"] == 6
    assert sizes["money"] == 4 and sizes["after-you-win"] == 6 and sizes["bidding-in-depth"] == 5
    assert sizes["using-taxacq"] == (10 if compare_on_main() else 9)
    for c in LEARN["courses"]:
        if not c.get("ledger"):
            assert re.fullmatch(r"[a-z-]+", c["id"]) and c["title"].strip() and c["summary"].strip()
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    assert "data-learn-group" in js and "lp-group-h" in js


def compare_on_main():
    # The Compare tutorial ships only once the Compare feature itself is in the app (PR #389).
    return "data-action=\"compare\"" in (REPO / "public" / "app.js").read_text(encoding="utf-8")


def test_try_see_and_read_links():
    tutorials = next(c for c in LEARN["courses"] if c.get("id") == "using-taxacq")
    for lesson in tutorials["lessons"]:
        assert lesson.get("try"), f"{lesson['id']}: every Using TAXACQ lesson ends with Try it"
    with_try = [lesson for _, lesson in lessons() if lesson.get("try")]
    assert len(with_try) >= 18
    for lesson in with_try:
        t = lesson["try"]
        assert set(t) == {"label", "href"} and t["label"].strip()
        m = re.fullmatch(r"#/([a-z]+)(?:\?[a-z]+=[a-z]+)?", t["href"])
        if m:
            assert m.group(1) in APP_ROUTES, (lesson["id"], t["href"])
        else:
            assert re.fullmatch(r"/[a-z0-9/-]+", t["href"]) and (REPO / (t["href"].lstrip("/") + ".html")).exists(), (lesson["id"], t["href"])
    seen = {lesson["id"]: lesson.get("see") for _, lesson in lessons() if lesson.get("see")}
    assert seen == {"available-find": "AVAILABLE", "auctions-find": "AUCTIONS", "liens-find": "LIENS_CERTIFICATES"}
    for _, lesson in lessons():
        for r in lesson.get("read", []):
            assert set(r) == {"title", "href"} and r["title"].strip()
            href = r["href"]
            if "{st}" in href:
                assert href == "/guides/{st}/over-the-counter", lesson["id"]
                assert (REPO / "guides" / "fl" / "over-the-counter.html").exists()
            elif href.endswith("/"):
                assert (REPO / href.strip("/") / "index.html").exists(), href
            else:
                assert (REPO / (href.lstrip("/") + ".html")).exists(), href
    reads = {lesson["id"]: [r["href"] for r in lesson.get("read", [])] for _, lesson in lessons()}
    assert "/guides/start" in reads["available-find"] and "/guides/{st}/over-the-counter" in reads["available-find"]
    assert "/guides/lien-states" in reads["liens-find"]
    for lid in ("available-after", "auctions-after", "liens-after"):
        assert "/guides/redemption" in reads[lid], lid
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    for hook in ("data-learn-try", "data-learn-see", "data-learn-read-more", "stateSells(ctx.state, \"AVAILABLE\")"):
        assert hook in js, hook


def test_available_buy_names_the_acquisition_modes():
    buy = next(lesson for _, lesson in lessons() if lesson["id"] == "available-buy")
    text = " ".join(buy["body"])
    for word in ("online", "mail", "phone", "in person", "How to acquire"):
        assert word in text, word


def test_before_you_buy_course():
    others = [c for c in LEARN["courses"] if c.get("id") == "before-you-buy"]
    c = others[0]
    ledger_idx = max(i for i, x in enumerate(LEARN["courses"]) if x.get("ledger"))
    assert c["title"] == "Before you buy" and LEARN["courses"][ledger_idx + 1] is c, "it follows the three ledger courses"
    assert [lesson["id"] for lesson in c["lessons"]] == BEFORE
    for lesson in c["lessons"]:
        assert lesson["ledger"] in LEDGERS, "a lesson outside a ledger course names the ledger its guide link opens"
    by_id = {lesson["id"]: lesson for lesson in c["lessons"]}
    # Redeemable deeds: the Texas guide is the sourced example.
    red = by_id["before-redeemable-deed"]
    assert red["guide_state"] == "TX" and "TX" in GUIDE["states"] and red["guide_step"] == "after"
    text = lambda i: " ".join([by_id[i]["title"], *by_id[i]["body"], *by_id[i]["steps"]])
    assert "LLC" in text("before-who-can-buy") and "outside the United States" in text("before-who-can-buy")
    assert "taxpayer identification number" in text("before-who-can-buy"), "the IRS taxpayer form, named without its number"
    assert "IRS" in text("before-liens-survive") and "easements" in text("before-liens-survive") and "code" in text("before-liens-survive")
    assert "redeemable deed" in text("before-redeemable-deed") and "Texas" in text("before-redeemable-deed")
    assert "mortgage" in text("before-not-foreclosure")
    # Before you pay for a course: neutral, names no one.
    course = text("before-paid-course")
    for name in ["Tax Lien Code", "Ted Thomas", "RealPropPro", "FastLien", "NTLA"]:
        assert name.lower() not in course.lower(), name
    assert "refund" in course


def test_myth_vs_fact_cards():
    myths = LEARN["myths"]
    assert 5 <= len(myths) <= 12
    ids = [m["id"] for m in myths]
    assert len(ids) == len(set(ids)) and all(re.fullmatch(r"myth-[a-z-]+", i) for i in ids)
    for want in ["myth-free-houses", "myth-always-pays", "myth-own-day-you-win", "myth-tiny-lien", "myth-fixed-rate",
                 "myth-cheapest-best", "myth-list-is-total"]:
        assert want in ids, want
    for m in myths:
        assert set(m) <= {"id", "ledger", "guide_step", "guide_state", "myth", "fact"}
        assert m["myth"].strip() and m["fact"].strip()
        assert m["ledger"] in LEDGERS and m["guide_step"] in STEPS, "every card links to its Buyer's Guide step"
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    assert "data-learn-myths" in js and "data-learn-myth-guide" in js
    myths_js = js[js.index("function mythsHtml"):js.index("function soonHtml")]
    assert "data-learn-disclaimer" in myths_js, "the disclaimer closes the myth cards too"


def test_every_lesson_has_title_body_steps_and_a_guide_step():
    guide_steps = {s["id"] for s in GUIDE["journey"]["steps"]}
    ids = set()
    for c, lesson in lessons():
        assert (lesson.get("ledger") or c.get("ledger")) in LEDGERS, lesson["id"]
        assert lesson.get("guide_state", "TX") in GUIDE["states"], lesson["id"]
        assert lesson["id"] not in ids and re.fullmatch(r"[a-z-]+", lesson["id"])
        ids.add(lesson["id"])
        assert lesson["title"].strip()
        assert isinstance(lesson["body"], list) and 1 <= len(lesson["body"]) <= 3 and all(p.strip() for p in lesson["body"])
        assert isinstance(lesson["steps"], list) and 3 <= len(lesson["steps"]) <= 5 and all(s.strip() for s in lesson["steps"])
        assert lesson["guide_step"] in guide_steps, f"{lesson['id']}: not a Buyer's Guide journey step"
    assert len(ids) == (62 if compare_on_main() else 61)


def test_no_percentages_or_dollar_amounts_anywhere():
    for text in visible_strings():
        assert not re.search(r"\d\s*%", text), text
        assert not re.search(r"\$\s*\d", text), text
        # Stronger than the brief: no digits at all - every number belongs in the sourced guide.
        assert not re.search(r"\d", text), text


@pytest.mark.parametrize("phrase", ["good deal", "great deal", "guarantee", "you will earn", "profit", "returns of", "should buy", "should invest", "safe investment", "risk-free"])
def test_no_advice_or_promise_wording(phrase):
    for text in visible_strings():
        low = text.lower()
        if phrase == "guarantee":
            # Only ever used to say a certificate does NOT guarantee a return.
            assert "guarantee" not in low or "does not guarantee" in low, text
        else:
            assert phrase not in low, text


def test_disclaimer_and_coming_soon_cards():
    assert LEARN["disclaimer"] == "Educational only. Not legal, tax or investment advice."
    js = (REPO / "public" / "learn.js").read_text(encoding="utf-8")
    assert "data-learn-disclaimer" in js and "data.disclaimer" in js
    soon = LEARN["coming_soon"]
    # The paid modules P1-P9 (learn-coverage.md section 4d), shown only as "Coming soon".
    assert [s["id"] for s in soon] == ["state-deep-dives", "case-studies", "due-diligence-toolkit", "budget-to-bid",
                                       "after-the-sale", "certificates-in-depth", "otc-land-bank", "quizzes-certificate",
                                       "rule-change-updates"]
    for s in soon:
        assert set(s) == {"id", "title", "text"}, "no price, link or action on a coming-soon card"
        assert not re.search(r"\$|price|\bpay\b|subscribe|sign up", s["text"], re.I), s


def test_every_visible_string_has_spanish():
    out = subprocess.run(["node", "-e", "global.window={};require('./public/lang-es.js');process.stdout.write(JSON.stringify(window.TDW_ES.strings))"],
                         cwd=REPO, capture_output=True, text=True, encoding="utf-8")
    if out.returncode != 0:
        pytest.skip("node not available")
    es = json.loads(out.stdout)
    missing = [t for t in visible_strings() if t not in es]
    assert not missing, missing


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
    assert set(k for k in videos if not k.startswith("_")) == LEDGERS | {"notOffered"}
    for k, v in videos.items():
        if k.startswith("_"):
            continue
        for field in ("url", "captions"):
            u = v[field]
            assert u == "" or (u.startswith("/") and not u.startswith("//")), (k, field, u)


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
