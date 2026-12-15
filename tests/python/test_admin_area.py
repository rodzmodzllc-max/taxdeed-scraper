"""Admin area (/admin) - 2026-09-30.

What these pin (the browser behaviour itself is exercised by
tests/run_test.mjs's admin* checks against the stub's server model):

  * admin.js decides admin access ONLY from the server's answer - the
    signed-in user's own profiles.is_admin read under row-level security -
    and fails closed; it never reads browser storage for a role, never
    compares or stores a password;
  * the shell is hidden until that answer arrives and shows the identity as
    "Admin", never an e-mail address;
  * nothing credential-like is committed: .env.example carries names only,
    no source / test / fixture / doc holds a password literal for a real
    account, and when ADMIN_PASSWORD is present in the environment (a
    person's local run) its value appears in no tracked file.
"""
from __future__ import annotations

import os
import re
import subprocess
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
ADMIN_JS = (REPO / "public/admin.js").read_text(encoding="utf-8")
ADMIN_HTML = (REPO / "public/admin.html").read_text(encoding="utf-8")


def _code(js: str) -> str:
    """The script without // comments (so prose about storage or passwords
    in the header does not count as code)."""
    return "\n".join(line.split("//", 1)[0] if not line.lstrip().startswith("//") else "" for line in js.splitlines())


def _without_tester_marks(js: str) -> str:
    """Since 2026-12-14 (migration 064) the tester mark is the server's profiles.is_tester: admin.js keeps no
    browser-storage list any more, so nothing is cut out here."""
    return js


def test_a01b_tester_marks_are_the_servers_column_and_never_touch_access():
    block = ADMIN_JS[ADMIN_JS.index("// ---- Tester marks"):ADMIN_JS.index("// ---- end tester marks")]
    code = _code(block)
    assert "TESTER_KEY" not in code and "localStorage" not in code, "the per-browser list is gone"
    assert 'sb.rpc("admin_set_tester", { p_user: id, p_on: !!on })' in code
    for forbidden in ("approved", "leave(", "adminShell", "IS_ADMIN"):
        assert forbidden not in code, forbidden
    gate = ADMIN_JS[ADMIN_JS.index("async function serverSaysAdmin()"):ADMIN_JS.index("// ---- Tabs")]
    assert "isTester" not in gate and "localStorage" not in gate
    assert "is_tester" in ADMIN_JS and 'const ROLE_LABELS = { admin: "Admin", member: "Member", tester: "Tester"' in ADMIN_JS


def test_a01c_learn_classes_go_through_admin_functions_only():
    block = _code(ADMIN_JS[ADMIN_JS.index("// ---- Learn classes"):ADMIN_JS.index("// ---- end Learn classes")])
    for fn in ("admin_learn_grant", "admin_learn_revoke", "admin_learn_decide"):
        assert f'sb.rpc("{fn}"' in block, fn
    assert ".insert(" not in block and ".update(" not in block and ".delete(" not in block
    assert 'id="adminLearnRequestsList"' in ADMIN_HTML and 'data-tab="people" aria-labelledby="adminLearnRequestsLabel"' in ADMIN_HTML


def test_a01_admin_access_is_decided_by_the_servers_row_level_security_answer_only():
    code = _code(_without_tester_marks(ADMIN_JS))
    assert 'sb.from("profiles").select("is_admin").eq("id", user.id).maybeSingle()' in code
    assert "data.is_admin === true" in code and "!error" in code              # strict, fails closed on an error
    assert "sb.auth.getSession()" in code
    # No client-side role source of any kind.
    for forbidden in ("localStorage", "getItem(", "IS_ADMIN", "window.__", "document.cookie", "atob(", "jwt", "app_metadata"):
        assert forbidden not in code, forbidden
    # No password handling at all on this page.
    assert "password" not in code.lower() and "signInWithPassword" not in code
    # Refusal sends everyone else to the normal application, without keeping /admin in history.
    assert 'const APP_URL = "index.html";' in code and "location.replace(APP_URL)" in code
    assert "if (!user || !admin) { leave(); return; }" in code
    assert 'if (event === "SIGNED_OUT") leave();' in code
    assert "gate().catch(() => leave());" in code


def test_a02_the_shell_is_hidden_until_verified_and_names_only_admin():
    assert '<main class="admin-shell" id="adminShell" hidden>' in ADMIN_HTML
    assert '<meta name="robots" content="noindex, nofollow">' in ADMIN_HTML
    assert '<script type="module" src="admin.js"></script>' in ADMIN_HTML
    # Only the two external scripts; no inline script (the site's CSP forbids them anyway).
    assert re.findall(r"<script[^>]*>", ADMIN_HTML) == ['<script src="config.js">', '<script type="module" src="admin.js">']
    assert "@" not in ADMIN_HTML                                               # no e-mail address anywhere
    assert 'document.getElementById("adminIdentity").textContent = "Admin";' in ADMIN_JS
    # No governance / database / activation control on this page.
    # 2026-12-14 (master plan section 6): the one form is the county list-request tracker
    # (public.outreach_requests, administrators only under RLS, migration 066); nothing else.
    outreach = re.search(r'<form class="biz-outreach-form" id="adminOutreachForm" hidden>.*?</form>', ADMIN_HTML, re.S)
    assert outreach and ADMIN_HTML.count("<form") == 1
    rest = ADMIN_HTML.replace(outreach.group(0), "")
    for word in ("<form", "<input", "delete", "activate", "publication_status"):
        assert word not in rest.lower(), word


def test_a03_the_app_shows_the_admin_link_only_from_the_server_read_profile():
    app = (REPO / "public/app.js").read_text(encoding="utf-8")
    assert 'IS_ADMIN = !!(profile && profile.is_admin);\n  // The account menu\'s "Admin area" link' in app
    assert 'if (adminLink) adminLink.hidden = !IS_ADMIN;' in app
    for page in ("public/index.html", "public/tx.html"):
        html = (REPO / page).read_text(encoding="utf-8")
        # 2026-12-14: no admin link in public markup; app.js adds the href for an admin only.
        assert '<a class="account-item" id="adminAreaLink" role="menuitem" hidden>Admin area</a>' in html, page
        assert 'href="admin.html"' not in html and 'href="/admin' not in html, page
    assert 'if (IS_ADMIN) el.setAttribute("href", "admin.html"); else el.removeAttribute("href");' in app
    # The normal sign-in is untouched: still Supabase Auth's own password grant.
    assert "await sb.auth.signInWithPassword({ email, password });" in app


def test_a04_deployment_wiring():
    headers = (REPO / "public/_headers").read_text(encoding="utf-8")
    assert "/admin\n  X-Robots-Tag: noindex, nofollow" in headers and "/admin.html\n  X-Robots-Tag: noindex, nofollow" in headers
    sync = (REPO / ".github/workflows/sync-public-to-root.yml").read_text(encoding="utf-8")
    assert "admin.html admin.js" in sync
    pw = (REPO / ".github/workflows/playwright-test.yml").read_text(encoding="utf-8")
    assert "/tmp/serve/admin.html" in pw and "grep -q 'importmap' /tmp/serve/admin.html" in pw
    for f in ("admin.html", "admin.js"):
        assert (REPO / f).read_text(encoding="utf-8") == (REPO / "public" / f).read_text(encoding="utf-8"), f


def test_c01_env_example_names_variables_and_carries_no_value():
    lines = [l for l in (REPO / ".env.example").read_text(encoding="utf-8").splitlines() if l.strip() and not l.startswith("#")]
    assert lines == ["ADMIN_EMAIL=", "ADMIN_PASSWORD=", "NORMAL_EMAIL=", "NORMAL_PASSWORD="]
    gi = (REPO / ".gitignore").read_text(encoding="utf-8")
    assert ".env\n.env.*\n!.env.example" in gi


def _tracked_text_files():
    out = subprocess.run(["git", "ls-files"], cwd=REPO, capture_output=True, text=True, check=True).stdout.split()
    for name in out:
        p = REPO / name
        if p.suffix.lower() in (".png", ".jpg", ".jpeg", ".ico", ".pdf", ".xlsx", ".zip", ".gz", ".dbf", ".shp") or not p.is_file():
            continue
        try:
            yield name, p.read_text(encoding="utf-8")
        except (UnicodeDecodeError, OSError):
            continue


def test_c02_no_admin_credential_is_committed():
    # No password literal is ever compared or assigned for a real account.
    pattern = re.compile(r"(password|passwd|ADMIN_PASSWORD)\s*(===|==|=|:)\s*[\"'][^\"'\s]{6,}[\"']", re.I)
    allowed = {"tests/vendor/supabase-stub.js"}      # fixture passwords of fake example.com accounts
    for name, text in _tracked_text_files():
        if name in allowed:
            continue
        assert not pattern.search(text), name
    stub = (REPO / "tests/vendor/supabase-stub.js").read_text(encoding="utf-8")
    assert set(re.findall(r'password: "([^"]+)"', stub)) == {"fixture-normal-pass", "fixture-admin-pass", "fixture-provider-pass"}
    assert set(re.findall(r'email: "([^"]+)", password:', stub)) == {"normal@example.com", "admin@example.com", "provider-user@example.com"}
    # When a person runs this with the real value in their environment, it must appear nowhere.
    secret = os.environ.get("ADMIN_PASSWORD")
    if secret:
        for name, text in _tracked_text_files():
            assert secret not in text, name


def test_c03_the_live_check_never_prints_a_credential():
    src = (REPO / "scripts/admin_auth_smoke.py").read_text(encoding="utf-8")
    prints = re.findall(r"print\((.*)\)", src)
    for p in prints:
        for name in ("admin_email", "admin_password", "normal_email", "normal_password", "access_token", "session"):
            assert name not in p, p
    assert 'os.environ.get("ADMIN_PASSWORD")' in src and "/auth/v1/token?grant_type=password" in src


# --- Public sign-up with mandatory admin approval (2026-09-30) ---------------

APP_JS = (REPO / "public/app.js").read_text(encoding="utf-8")
APPROVE_UPDATE = '.update({ approved: true, approved_at: new Date().toISOString() })'
PENDING_SELECT = 'sb.from("profiles").select("id,email,requested_at").eq("approved", false).order("requested_at")'


def test_s01_the_admin_area_uses_the_existing_approval_mechanism():
    """/admin lists and approves pending accounts with the very same query and
    update as the application's own admin panel - the server's profiles row
    under the admin RLS policy - and nothing else."""
    code = _code(ADMIN_JS)
    for text in (APP_JS, code):
        assert PENDING_SELECT in text and APPROVE_UPDATE in text
    # Approving is the only write; there is no reject / delete / role change.
    # 2026-12-14: the county list-request tracker (migration 066) is the only other write, one insert and one
    # update on public.outreach_requests (administrators only under RLS); still no delete, no upsert, no role change.
    tracker = 'await sb.from("outreach_requests").update(row).eq("id", Number(id)) : await sb.from("outreach_requests").insert(row);'
    assert code.count(tracker) == 1
    rest = code.replace(tracker, "")
    assert rest.count(".update(") == 1 and ".delete(" not in rest and ".insert(" not in rest and ".upsert(" not in code
    assert "is_admin: true" not in code and "is_admin:true" not in code
    # The pending list loads only after the server said admin.
    gate_body = code.split("async function gate()", 1)[1].split("\n}\n", 1)[0]
    # (2026-12-07: each tab's data is read by loadTab, which initTabs / gate call.)
    refused = gate_body.index("if (!user || !admin) { leave(); return; }")
    assert refused < gate_body.index("initTabs();") < gate_body.index('await loadTab("people");')
    assert "refreshPending()" in code.split("const TAB_LOADERS = {", 1)[1].split("const TAB_LOADS", 1)[0]
    assert 'id="adminPendingList"' in ADMIN_HTML and 'id="adminPendingStatus"' in ADMIN_HTML


def test_s02_sign_up_never_asks_for_approval_or_a_role():
    """The client sends profile details only; approved / is_admin are the
    database's defaults (handle_new_user inserts id + email)."""
    profile = APP_JS.split("const profile = {", 1)[1].split("};", 1)[0]
    assert "first_name: firstName" in profile
    call = APP_JS.split("await sb.auth.signUp({", 1)[1].split("});", 1)[0]
    assert "data: profile" in call
    fn_call = APP_JS.split('sb.functions.invoke("self-signup"', 1)[1].split(");", 1)[0]
    assert "...profile" in fn_call
    for text in (profile, call, fn_call):
        for word in ("approved", "is_admin", "role"):
            assert word not in text, word
    # The server-side path stores only the five profile fields, already
    # confirmed, and never sets approval or a role.
    # Validation and creation live in _shared/signup_request.js (2026-10-09);
    # the handler only reaches createUser through handleSignup.
    fn = (REPO / "supabase/functions/self-signup/index.ts").read_text(encoding="utf-8")
    req = (REPO / "supabase/functions/_shared/signup_request.js").read_text(encoding="utf-8")
    # 2026-12-08: only the name is required at sign-up.
    assert 'PROFILE_FIELDS = Object.freeze(["first_name", "last_name"]);' in req
    assert 'OPTIONAL_PROFILE_FIELDS = Object.freeze(["address", "company", "phone"]);' in req
    assert "email_confirm: true, user_metadata: v.meta" in req
    assert "handleSignup(body, (attrs) => admin.auth.admin.createUser(attrs))" in fn
    for src in (fn, req):
        code = "\n".join(l for l in src.splitlines() if not l.strip().startswith("//"))
        for word in ("approved", "is_admin", "app_metadata"):
            assert word not in code, word


def test_s03_signups_disabled_error_gets_a_clear_message():
    assert "function signUpErrorText(error)" in APP_JS
    assert "/signups? not allowed/i.test(msg)" in APP_JS
    assert 'authMsg.textContent = signUpErrorText(error);' in APP_JS
    assert "then sign in. TAXACQ is free during early access." in APP_JS   # 043 (free period)
    # A new account without approval sees the pending screen, never the app.
    # Paid beta (2026-10-05): the same rule, now beside the server's entitlement.
    # Without one (migration 027 not applied), an unapproved account is never
    # let in: it gets the pending screen (showPlanOrPending(null) has no
    # entitlement, so it can only show pending); with one, only access = true
    # enters.
    # 2026-11-12 sprint: entering the app also offers the first-run welcome;
    # 041 (owner, 2026-11-17): an unapproved account inside its server-set
    # 7-day trial enters too (is_approved() admits it); otherwise pending.
    # 043 (owner, 2026-11-22): while the server's open-access switch is on,
    # every signed-in account enters too.
    assert "if (approved || onTrial || OPEN_ACCESS) { showApp(); afterEntryBillingRoute(); maybeShowWelcome(); if (onTrial) showTrialBanner(); }\n  else showPlanOrPending(null);" in APP_JS
    assert "if (!cfg.enabled || !ent || !planGate) { if (planGate) planGate.hidden = true; showPending(); return; }" in APP_JS
    assert "if (ent.access) { showApp(); afterEntryBillingRoute(); maybeShowWelcome(); }\n    else showPlanOrPending(ent);" in APP_JS


def test_s04_docs_name_the_manual_dashboard_setting():
    admin = (REPO / "docs/admin.md").read_text(encoding="utf-8")
    prod = (REPO / "docs/production-configuration.md").read_text(encoding="utf-8")
    for text in (admin, prod):
        assert "Allow new users to sign up" in text
    assert "Signups not allowed for this instance" in admin
