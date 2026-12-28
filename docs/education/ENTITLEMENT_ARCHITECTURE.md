# TAXACQ Learn: education entitlement architecture

Date: 2026-12-28. Status: **current state verified (read only); design proposed; nothing applied.** The draft SQL is
`docs/education/draft_migration_learn_entitlements.sql` ("DRAFT — NOT APPLIED — needs owner approval"). No payment
provider is chosen or active, no price is set, no e-mail is sent.

Sources for section 1: production Supabase `cqnnnvpbocafuvpzfbzu` read with SELECT only (`pg_policies`,
`information_schema.role_table_grants`, `pg_proc` / `pg_get_functiondef`, `has_function_privilege`, `storage.buckets`,
`storage.objects` counts), `public/app.js` 9747-9810, `public/learn.js`, `docs/learn.md`, migrations 064 / 065 / 068 /
027. **Access was tested by reading policies, grants and function bodies, not by calling the API as a user.**

---

## 1. Current state

### 1.1 Gates in one table

| Object | Anonymous (`anon`) | Signed-in (`authenticated`) | What decides |
|---|---|---|---|
| `learn_courses` (catalog: id, title, summary) | no table grant | SELECT; permissive `true`, restrictive `is_approved()` | Every approved account sees the 19 titles. |
| `learn_content` (lesson bodies, EN + ES) | no grant | SELECT; permissive "admin or granted", restrictive `is_approved()` | `is_admin()` or a `learn_grants` row for the class or `ALL`. |
| `learn_videos` (which lesson has a video, storage paths) | no grant | same pattern as `learn_content` | grant or admin |
| `learn_quizzes` (quiz titles, pass mark) | no grant | same pattern | grant or admin |
| `learn_quiz_questions` (questions, options, **answer key**) | no grant | **no grant, no policy** | Read only through `learn_quiz()` (no key) and `submit_learn_quiz()` (key and explanation only after a pass). Both `SECURITY DEFINER`, both call `learn_can_read(course)` first. |
| `learn_quiz_attempts`, `learn_completions`, `learn_certificates` | no grant | SELECT own rows; restrictive `is_approved()` | Written only by the definer functions. |
| `learn_grants` | no grant | SELECT own or admin | Written by `admin_learn_grant`, `admin_learn_decide` (admin only); `admin_learn_revoke` deletes the row. |
| `learn_access_requests` | no grant | SELECT own or admin | `request_learn_access()` inserts one pending row per account and class. |
| Bucket `learn-videos` | **private** (`public = false`), 50 MB limit, `video/mp4` + `text/vtt` only, 276 objects | SELECT policy "admin or granted read" on the object's first folder (= class id); restrictive `is_approved()`; insert / update / delete admin only | The app calls `createSignedUrl(path, 3600)` with the user's session, so the storage SELECT policy is the check. |

Functions (all `SECURITY DEFINER`, `search_path = public`, none executable by `anon`):

- `learn_can_read(course)` = signed in **and** `is_approved()` **and** (`is_admin()` or a grant for the class or `ALL`).
  Not executable by clients directly; used inside `learn_quiz()` / `submit_learn_quiz()`.
- `is_approved()` = `profiles.approved` or an unexpired trial or `open_access()`. `open_access()` reads
  `app_settings.open_access.enabled`, which is **true** ("Free period, owner 2026-11-22"), so all 22 accounts are
  approved. Approval does **not** open classes: only a grant does.
- `issue_learn_certificate()` needs `is_approved()` and a `learn_completions` row; `submit_learn_quiz()` writes the
  completion when every quiz of the class is passed.

Production counts (2026-12-28): 1 grant (`ALL`), 1 request (approved after 3 days), 0 quiz attempts, 0 completions, 0
certificates. Migration 027 (investor billing: `billing_customers`, `subscriptions`, `entitlement_for()`) is **not
applied**: no billing, subscription or entitlement table exists in production.

### 1.2 Other buckets (none holds lesson content)

`property-photos` (public, 14,194 objects), `public-listings` (public, 7 JSON files), `avatars` (public, 0),
`tax-auction-documents` (public, 0). None is used by Learn.

### 1.3 Can premium content be read without a grant?

| Route | Result | Why |
|---|---|---|
| REST `GET /rest/v1/learn_content` with the public anon key | **No** | `anon` has no privilege on any `learn_*` table. |
| Same, signed in, no grant | **No** (0 rows) | Permissive policy requires admin or a grant. |
| RPC `learn_quiz` / `submit_learn_quiz` without a grant | **No** | Both raise "this class is locked". The question table has no client privilege at all. |
| Public storage URL `/object/public/learn-videos/...` | **No** | Bucket is private. |
| Signed URL / authenticated object download without a grant | **No** | Storage SELECT policy requires admin or a grant for the folder's class. |
| A signed URL made by a granted learner, passed to someone else | **Yes, for up to 1 hour** | Signed URLs are bearer links (`LEARN_VIDEO_SECONDS = 3600`). Inherent to signed URLs; shorten for premium. |
| Revoking a grant | Access ends at the next request; a signed URL already issued keeps working until it expires (max 1 h). | |
| **Public repository history** | **Yes, for older lesson text** | The 61 lessons first seeded by migration 065 (`start-here`, `reading-a-record`, `kinds-in-depth`, `before-you-buy`, `check-from-home`, `money`, `after-you-win`, `bidding-in-depth`, `using-taxacq-more`, `myths`) were removed from the file on 2026-12-16 but remain in git history (stated in the file header and `docs/learn.md`), and were served in the public `learn.json` / `lang-es.js` before 2026-12-14. **27 of them are proposed premium** (`COURSE_CLASSIFICATION.md` 1a). The current tree holds none: three sampled locked sentences, EN and ES, have 0 matches. Videos, quiz questions and keys, and the 90 later lessons were never committed. |

**Answer: through the live product, no** (database, RPC and storage each enforce the grant server-side). **The
exception is text that was public before 2026-12-14 and stays in the public git history**, plus the inherent
one-hour bearer nature of a signed video URL.

### 1.4 What is missing for paid classes

1. No product, no source, no expiry, no audit: a grant is a permanent yes/no with a free-text note.
2. The gate is tied to `is_approved()`: once the free period ends, a paying learner would also need manual approval.
3. All-or-nothing per class: no free tier, no free preview lesson, no outline of a locked class.
4. Lesson progress lives only in browser `localStorage`.
5. Requests notify nobody; approval waited 3 days; no "comp" or expiry option.
6. No promo codes and no place for a payment provider to write.

---

## 2. Design

### 2.1 Products and tiers

| Concept | Where | Notes |
|---|---|---|
| Course tier | `learn_courses.access_tier` = `free` / `premium` (NULL = premium, safe default) | 6 free, 13 premium (`COURSE_CLASSIFICATION.md`). |
| Free preview lesson | `learn_content.free_preview` | 20 lessons inside premium classes. |
| Product | `learn_products(id, kind, title, status, default_days, provider, provider_price_ref)` | `kind`: `course`, `bundle`, `subscription`, `path`. `status`: `draft` / `active` / `retired` (only affects what is offered, never an existing entitlement). No price column: prices live with the provider when one is chosen. |
| What a product opens | `learn_product_courses(product_id, course_id)`; `*` = every class | Seeds: `education-all` (bundle, admin use), `education-premium` (subscription, draft), `course-<id>` for each of the 19 classes (draft). |
| **Education Premium** | product `education-premium` | All premium classes, quizzes, certificates, rule-change updates. |
| **Investor Premium** | **not** a Learn product; it is the investor entitlement of migration 027 (`entitlement_for()`, not applied) | Kept separate: neither implies the other. A future combined offer = one row in each system, sold together. |

### 2.2 Entitlements

`learn_entitlements(id, user_id, product_id, source, starts_at, expires_at, granted_by, note, external_ref, revoked_at,
revoked_by, revoke_reason, created_at, updated_at)`

- `source`: `free` | `purchase` | `subscription` | `admin` | `promo`. (Free *courses* need no row; `free` is for a
  free-for-a-period grant of a premium product.)
- Active = not revoked, `starts_at <= now()`, `expires_at` NULL or in the future. Checked at read time, so expiry needs
  no scheduled job.
- Never deleted: revocation sets `revoked_at` / `revoked_by` / `revoke_reason`. Idempotency key
  `(user_id, source, external_ref)` for migrated grants (`learn_grants:<course>`), requests (`request:<id>`), promos
  and provider events.
- Clients read only their own rows (and admins all); only definer functions write.
- **Existing grants are preserved:** each `learn_grants` row becomes an `admin` entitlement (`ALL` -> `education-all`,
  a class -> `course-<id>`). `learn_grants` stays; a trigger mirrors the old admin UI's grant / revoke into
  entitlements, so the current People tab keeps working unchanged.

### 2.3 One server-side check, used by every read

| Function | Used by |
|---|---|
| `learn_member()` = signed in and access not revoked | restrictive policy on every Learn table and the bucket (replaces `is_approved()` for Learn only) |
| `learn_has_entitlement(course)` (caller only) | `learn_can_read` |
| `learn_can_read(course)` = member and (admin or free class or active entitlement). **Same signature as today**, so `learn_quiz()` and `submit_learn_quiz()` follow it with no edit | `learn_quizzes` policy, both quiz RPCs, `request_learn_access` |
| `learn_can_read_lesson(lesson)` = `learn_can_read(course)` or (`free_preview` and member) | `learn_content`, `learn_videos` policies; `learn_mark_done`; outline |
| `learn_can_read_object(name)` = `<course>/<lesson>.<ext>` must match a real lesson of that class, then the lesson check | `learn-videos` storage SELECT policy (so `createSignedUrl` is refused for a locked lesson) |
| `learn_course_outline(course)` | locked class card: lesson titles, preview / readable / has-video flags; never a body |

Quizzes stay class-level: preview readers cannot take a premium quiz. Free classes' quizzes and certificates work for
every member.

### 2.4 Premium video delivery

- Keep `learn-videos` **private**; keep the `<course>/<lesson>` layout.
- Signed URLs are created with the learner's own session, so the storage policy (2.3) is the server-side check.
- Shorten `LEARN_VIDEO_SECONDS` from 3600 to about 900 for premium lessons (frontend constant; the player asks again on
  expiry).
- Later option (separate approval): an edge function `learn-video-url` that runs the same check and signs with the
  service role; storage SELECT can then be admin-only, and each issue can be logged.

### 2.5 Admin request workflow

1. Learner taps **Request access** -> `request_learn_access()` (unchanged signature; now records `product_id`, and
   answers `granted` for a free class).
2. Trigger -> `learn_admin_queue` row + `learn_audit_log` "request_created".
3. Notify the administrator: the admin landing shows a badge from `admin_learn_pending()`. **Sending** e-mail / push
   from the queue is a later, separately approved sender (marks `sent_at`); nothing sends in this draft.
4. Administrator decides with `admin_learn_decide_v2(request, 'approve' | 'comp' | 'deny', expires_at, note)`:
   approve or comp create an `admin` entitlement (comp = complimentary, usually with an expiry); deny records
   `declined`. Direct actions: `admin_learn_entitle(user, product, expires_at, note)`,
   `admin_learn_revoke_entitlement(id, reason)`.
5. Every entitlement insert / change and every request status change is written to `learn_audit_log` (admin read).
6. Learner sees the class open (`my_learn_entitlements()` for the account page).

### 2.6 Progress preservation

`learn_progress(user_id, lesson_id, finished_at)` written by `learn_mark_done(lesson, done)` (needs read access to the
lesson). No foreign key to the lesson and no deletion on expiry: a learner whose access ends keeps progress, attempts,
completions and certificates, and finds them again on renewal. The browser copy (`tdw_learn_done_v1`) stays as the
offline cache; the app uploads it once after sign-in.

### 2.7 Certificates

- Earned by a completion; `submit_learn_quiz()` can only record a completion while the class is readable, so a premium
  certificate always reflects a period of entitlement.
- Never withdrawn when the entitlement ends. Wording unchanged: "Completion of an educational course, not a license".
- Gate changes from `is_approved()` to `learn_member()`.
- The free path `first-purchase` issues its own, clearly free, certificate.

### 2.8 Coupons / promos

`learn_promo_codes(code, product_id, days, max_redemptions, redeemed, starts_at, ends_at, active, created_by)` (admin
read only; inactive by default) and `learn_promo_redemptions`. `learn_redeem_promo(code)` creates a `promo`
entitlement, one per account per code, with the same answer for unknown, inactive and used-up codes, and 10 failed
tries a day per account. Provider discount coupons (on a paid price) are separate and live with the provider.

### 2.9 Payment-provider integration points (no provider chosen or activated)

| Point | Hook |
|---|---|
| Offer | `learn_products` with `status = 'active'` and `provider_price_ref` set. |
| Checkout | A future edge function creates the provider checkout for (user, product); never in the browser. |
| Webhook (paid, renewed) | `service_learn_entitle(user, product, 'purchase' | 'subscription', external_ref, starts_at, expires_at)`: idempotent on `external_ref`; a renewal extends the same row. Executable by `service_role` only. |
| Webhook (refund, cancel at period end, chargeback) | `service_learn_end(user, source, external_ref, reason)`. |
| Records | Provider event log, customer mapping, tax: reuse the 027 pattern (`billing_events` idempotency table) when the provider is chosen; keep Education and Investor products distinct. |
| Before any of it | `docs/legal/pre-sale-blockers.md`, refund terms (`docs/legal/draft-refund-cancellation-renewal.md`), owner's price decision. |

---

## 3. Migration plan

### 3.1 Steps (each needs the owner's yes)

1. **Review** `draft_migration_learn_entitlements.sql`; move it to `scripts/migrations/0NN_learn_entitlements.sql`
   with a test in the style of `tests/python/test_migration_068_learn_videos_quizzes.py` (scratch PostgreSQL).
   The draft has **not** been executed anywhere; there was no local PostgreSQL in this session.
2. **Frontend first, feature-detected** (repository PR): `learn.js` shows free classes as Open, premium classes with
   their outline (`learn_course_outline`) and preview lessons, Mark as done calls `learn_mark_done` when it exists,
   admin People tab uses `admin_learn_decide_v2` / badge when they exist; `LEARN_VIDEO_SECONDS` 900 for premium.
   Before the migration the app behaves exactly as today.
3. **Apply** the SQL as one transaction in the Supabase SQL editor (it creates policies on `storage.objects`, which
   needs the project owner role).
4. **Verify** with the queries at the end of the SQL file; check one free class, one preview lesson, one locked
   lesson and its video with a test account.
5. Later, separately: upload the 62 videos; write the path lessons; fix quiz defects; choose a provider.

### 3.2 Rollback

The commented block at the end of the SQL file restores today's `learn_can_read`, the "admin or granted" and
"approved only" policies, the storage policies, and removes the new triggers. It **deletes no data**: new tables stay
(inert, RLS on, no client write). `learn_grants` was never changed, so access returns exactly to today's grants.

### 3.3 Exact user-facing effect

| Who (production 2026-12-28) | Today | After the migration (with the step-2 frontend) |
|---|---|---|
| Anonymous visitor | Public `/learn/` titles and 12 free tutorials | Unchanged. |
| 20 signed-in accounts with no grant | 19 classes Locked; Request access | **6 free classes open** (37 lessons, their quizzes and certificates) and **20 preview lessons** readable, no request. 13 premium classes still Locked, now showing their lesson titles; Request access unchanged (no price). |
| The 1 account with the `ALL` grant | Everything | Unchanged (migrated to an `education-all` admin entitlement, no expiry). |
| Administrator | Everything | Unchanged, plus decide v2 (approve / comp / deny with expiry), pending badge, audit log. |
| Any account with `access_revoked_at` | Nothing | Nothing (blocked by `learn_member()`). |
| After the free period ends (`open_access` off) | Non-approved accounts lose everything | Non-approved accounts **keep the free classes**; premium follows the entitlement only (a buyer needs no manual approval). |

Nobody loses access. No class is sold, priced or charged by this migration. Lesson completion starts to be recorded on
the server, which makes "lessons completed" measurable for the first time.
