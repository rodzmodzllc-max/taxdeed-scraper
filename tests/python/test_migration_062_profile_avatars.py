"""Migration 062: your picture (profiles.avatar_url / avatar_color, the avatars bucket).

Static checks: the file splits into whole statements (dollar-quoted bodies and
strings respected), every storage policy is PERMISSIVE and scoped to the
caller's own auth.uid() folder of the avatars bucket, profiles gets no UPDATE
policy, and the app's colour keys match the check constraint. If pglast is
installed, every statement is also parsed by the PostgreSQL parser.
"""
from __future__ import annotations

import re
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[2]
SQL = (REPO / "scripts" / "migrations" / "062_profile_avatars.sql").read_text(encoding="utf-8")
APP = (REPO / "public" / "app.js").read_text(encoding="utf-8")
OWN_FOLDER = "bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text"


def statements(sql: str) -> list[str]:
    """Split on top-level semicolons; skip -- comments, 'strings' and $tag$ bodies."""
    out, buf, i, n = [], [], 0, len(sql)
    while i < n:
        c = sql[i]
        if sql.startswith("--", i):
            j = sql.find("\n", i)
            i = n if j < 0 else j + 1
            continue
        if c == "'":
            j = i + 1
            while True:
                j = sql.index("'", j)
                if sql.startswith("''", j):
                    j += 2
                    continue
                break
            buf.append(sql[i:j + 1]); i = j + 1
            continue
        m = re.match(r"\$[A-Za-z_]*\$", sql[i:])
        if m:
            tag = m.group(0)
            j = sql.index(tag, i + len(tag))
            buf.append(sql[i:j + len(tag)]); i = j + len(tag)
            continue
        if c == ";":
            stmt = "".join(buf).strip()
            if stmt:
                out.append(stmt)
            buf = []
        else:
            buf.append(c)
        i += 1
    assert not "".join(buf).strip(), "text after the last statement"
    return out


STMTS = statements(SQL)


def test_the_file_is_whole_statements_in_one_transaction():
    assert STMTS[0].lower() == "begin" and STMTS[-1].lower() == "commit"
    first = re.compile(r"^(begin|commit|alter table|do|comment on|create or replace function|revoke|grant|insert into|drop policy if exists|create policy)\b", re.I)
    for s in STMTS:
        assert first.match(s), s[:80]
        assert s.count("(") == s.count(")"), s[:80]


def test_parses_with_the_postgres_parser_when_available():
    pglast = pytest.importorskip("pglast")
    for s in STMTS:
        pglast.parse_sql(s)


def _policies():
    return [s for s in STMTS if s.lower().startswith("create policy")]


def test_four_storage_policies_one_per_command_all_permissive():
    pols = _policies()
    cmds = sorted(re.search(r"for (select|insert|update|delete)", p).group(1) for p in pols)
    assert cmds == ["delete", "insert", "select", "update"]
    for p in pols:
        assert "on storage.objects as permissive" in p
        assert "to authenticated" in p
        assert "restrictive" not in p.lower()


def test_every_policy_clause_is_scoped_to_the_callers_own_folder():
    for p in _policies():
        clauses = re.findall(r"(using|with check) \((.*?)\)\s*(?=with check|$)", p, re.S)
        assert clauses, p
        for _, body in clauses:
            assert body.strip() == OWN_FOLDER, body
    # update checks both the old row and the new one
    upd = next(p for p in _policies() if "for update" in p)
    assert "using (" in upd and "with check (" in upd


def test_no_policy_or_grant_opens_profiles_to_direct_writes():
    low = SQL.lower()
    assert not re.search(r"create policy[^;]+on public\.profiles", low)
    assert not re.search(r"grant [^;]*(update|insert)[^;]* on public\.profiles", low)
    fn = next(s for s in STMTS if "function public.set_my_avatar" in s)
    assert "security definer" in fn and "set search_path = public" in fn
    assert "where id = uid" in fn and "auth.uid()" in fn
    assert "avatars/' || uid::text || '/" in fn
    assert "revoke all on function public.set_my_avatar(text, text) from public, anon;" in SQL
    assert "grant execute on function public.set_my_avatar(text, text) to authenticated;" in SQL


def test_bucket_is_public_read_small_images_only():
    ins = next(s for s in STMTS if s.lower().startswith("insert into storage.buckets"))
    assert "('avatars', 'avatars', true," in ins
    assert "array['image/webp', 'image/png', 'image/jpeg']" in ins
    assert "on conflict (id) do nothing" in ins


def test_app_colours_match_the_check_constraint():
    sql_keys = re.findall(r"'(\w+)'", re.search(r"avatar_color in \(([^)]+)\)", SQL).group(1))
    app_keys = re.findall(r'\["(\w+)", "#[0-9A-F]{6}"', re.search(r"const AVATAR_COLORS = \[(.+?)\];", APP, re.S).group(1))
    assert sql_keys == app_keys and len(app_keys) == 6


def test_the_app_falls_back_when_062_is_missing():
    assert 'select("avatar_url,avatar_color")' in APP
    assert "isMissingColumn" in APP and "AVATAR_LOCAL_KEY" in APP
    assert 'sb.rpc("set_my_avatar"' in APP
