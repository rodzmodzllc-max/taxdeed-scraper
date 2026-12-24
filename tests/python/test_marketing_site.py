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


M071 = (REPO / "scripts/migrations/071_marketing_funnel.sql").read_text(encoding="utf-8")
APP = (REPO / "public/app.js").read_text(encoding="utf-8")
LEARN = (REPO / "public/learn.js").read_text(encoding="utf-8")


def test_071_first_touch_ref_is_written_once_by_the_owner_only():
    assert "add column if not exists first_ref text" in M071 and "profiles_first_ref_check" in M071
    fn = M071[M071.index("create or replace function public.set_my_first_ref"):M071.index("revoke all on function public.set_my_first_ref")]
    assert "security definer" in fn and "set search_path = public" in fn
    assert "where p.id = v_uid" in fn and "p.first_ref is null" in fn and "interval '2 days'" in fn
    assert "grant execute on function public.set_my_first_ref(text) to authenticated, service_role;" in M071
    assert "revoke all on function public.set_my_first_ref(text) from public, anon;" in M071


def test_071_signup_opens_store_a_ref_and_a_time_only_and_admins_read_them():
    table = M071[M071.index("create table if not exists public.signup_form_opens"):M071.index("alter table public.signup_form_opens")]
    assert set(re.findall(r"^\s+([a-z_]+) ", table, re.M)) == {"id", "ref", "created_at"}
    assert "revoke all on table public.signup_form_opens from public, anon, authenticated;" in M071
    assert "using ((select public.is_admin()))" in M071
    assert "grant execute on function public.record_signup_open(text) to anon, authenticated, service_role;" in M071


def test_071_keeps_every_event_of_044_and_adds_the_two_lesson_events():
    m044 = (REPO / "scripts/migrations/044_product_events_link_opened.sql").read_text(encoding="utf-8")
    old = set(re.findall(r"'([a-z_]+)'", re.search(r"check \(event in \((.*?)\)\);", m044, re.S).group(1)))
    new = set(re.findall(r"'([a-z_]+)'", re.search(r"check \(event in \((.*?)\)\);", M071, re.S).group(1)))
    assert new == old | {"lesson_started", "lesson_finished"}


def test_the_app_sends_the_ref_once_and_learn_reports_lessons():
    assert 'sb.rpc("set_my_first_ref", { p_ref: ref })' in APP and '"tdw_first_ref_sent:" + ME.id' in APP
    assert 'sb.rpc("record_signup_open", { p_ref: firstTouchRef() })' in APP and "if (signUp) recordSignupOpen();" in APP
    assert 'ctx.track("lesson_started", li.dataset.learnLesson)' in LEARN and 'ctx.track("lesson_finished", id)' in LEARN


M072 = (REPO / "scripts/migrations/072_admin_ref_funnel.sql").read_text(encoding="utf-8")


def test_072_funnel_is_admin_only_and_counts_never_lists_people():
    fn = M072[M072.index("create or replace function public.admin_ref_funnel"):]
    assert fn.index("if not coalesce(public.is_admin(), false) then") < fn.index("return query")
    assert "security definer" in fn and "set search_path = public" in fn
    assert "returns table (week date, ref text, visits bigint, signup_opens bigint, accounts bigint, searched bigint, alert_set bigint)" in fn
    assert "revoke all on function public.admin_ref_funnel(integer) from public, anon;" in M072
    assert "email" not in fn.lower()


def test_admin_funnel_card_reads_the_function():
    admin = (REPO / "public/admin.js").read_text(encoding="utf-8")
    html = (REPO / "public/admin.html").read_text(encoding="utf-8")
    assert 'sb.rpc("admin_ref_funnel", { p_weeks: weeks })' in admin and "refreshFunnel()," in admin
    assert 'id="funnel" data-tab="business"' in html and 'funnel: "business"' in admin


def test_no_public_page_or_builder_says_early_access():
    import subprocess
    out = subprocess.run(["git", "grep", "-il", "-e", "early access", "-e", "acceso anticipado", "--",
                          "guides", "es", "learn", "listings", "alerts", "public", "scripts", "data", "index.html",
                          ":!public/sw.js"], cwd=REPO, capture_output=True, text=True).stdout.split()
    assert out == [], out
    page = (REPO / "guides/index.html").read_text(encoding="utf-8")
    assert "TAXACQ is free to use today - no approval wait, no card." in page
