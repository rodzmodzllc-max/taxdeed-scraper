"""Learn page lessons (public/learn.json, public/learn.js, docs/learn.md).

Three free courses, one per ledger, five lessons each in the Buyer's Guide journey order; every lesson
has a title, body paragraphs, 3-5 "what to do" steps and a journey step to link to in the guide. Content
rules: general education only - no number, percentage or dollar amount anywhere (state and county facts
live in the sourced Buyer's Guide), no advice wording, the disclaimer on every lesson, and a Spanish
entry in lang-es.js for every string a reader sees. The "coming soon" cards carry no price.
"""
from __future__ import annotations

import json
import re
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
LEARN = json.loads((REPO / "public" / "learn.json").read_text(encoding="utf-8"))
GUIDE = json.loads((REPO / "public" / "buyers-guide.json").read_text(encoding="utf-8"))
LEDGERS = {"AUCTIONS", "AVAILABLE", "LIENS_CERTIFICATES"}
STEPS = ["find", "check", "buy", "after", "risks"]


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
    for s in LEARN["coming_soon"]:
        out += [s["title"], s["text"]]
    return out


def test_three_ledgers_five_lessons_each():
    courses = LEARN["courses"]
    assert len(courses) == 3
    assert {c["ledger"] for c in courses} == LEDGERS
    for c in courses:
        assert c["title"] == GUIDE["ledgers"][c["ledger"]], "course titles use the app's ledger names"
        assert [lesson["guide_step"] for lesson in c["lessons"]] == STEPS


def test_every_lesson_has_title_body_steps_and_a_guide_step():
    guide_steps = {s["id"] for s in GUIDE["journey"]["steps"]}
    ids = set()
    for c, lesson in lessons():
        assert lesson["id"] not in ids and re.fullmatch(r"[a-z-]+", lesson["id"])
        ids.add(lesson["id"])
        assert lesson["title"].strip()
        assert isinstance(lesson["body"], list) and 1 <= len(lesson["body"]) <= 3 and all(p.strip() for p in lesson["body"])
        assert isinstance(lesson["steps"], list) and 3 <= len(lesson["steps"]) <= 5 and all(s.strip() for s in lesson["steps"])
        assert lesson["guide_step"] in guide_steps, f"{lesson['id']}: not a Buyer's Guide journey step"
    assert len(ids) == 15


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
    assert [s["id"] for s in soon] == ["county-walkthroughs", "county-checklists", "live-qa", "case-studies"]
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
# public/learn-states.json: per state and ledger, offered YES / NO / UNCLEAR, the state's own name, a summary,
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
            assert x["offered"] in {"YES", "NO", "UNCLEAR"}, (code, ledger)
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
            if x["offered"] in {"YES", "NO"}:
                assert any(s["url"].startswith("https://") for s in x["sources"]), (code, ledger)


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
              "Watch the Available video", "Watch the Auctions video", "Watch the Liens & Certificates video"]
    for t in needed:
        assert t.split("@")[0].strip() in js, f"not drawn by learn.js any more: {t}"
        assert t in strings, t
    for p in ["Offered in (.+)", "Not sold in (.+)", "Not confirmed yet for (.+)"]:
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
