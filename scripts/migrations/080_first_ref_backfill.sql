-- 080_first_ref_backfill.sql (2026-12-30). WRITTEN, NOT APPLIED - applying it is an owner decision.
-- Needs 071 (applied in production). Re-runnable. Optional: the sign-up attribution fix in the
-- app (app.js / boot.js, 2026-12-30) works without it; this only fills older accounts.
--
-- Every account had profiles.first_ref NULL on 2026-12-30. Accounts made before 071 (2026-12-24)
-- could never get one (set_my_first_ref did not exist, and now refuses accounts older than two
-- days), but app.js has put the browser's first-touch ref on each session_start event since
-- 2026-11-30. This copies, once, for accounts that still have no first_ref:
--   1. the ref the e-mail sign-up stored in user_metadata (first_ref, 2026-12-30), else
--   2. the ref of the account's earliest session_start that carried one.
-- First touch wins: a row that already has a first_ref is never changed. Test refs (zz-*) are
-- skipped. Only first_ref / first_ref_at are written; nothing is deleted. No grants change.

with meta as (
  select u.id, lower(u.raw_user_meta_data->>'first_ref') ref,
         case when coalesce(u.raw_user_meta_data->>'first_ref_seen_at', '') ~ '^\d{4}-\d{2}-\d{2}T[0-9:.]{5,15}Z$'
              then (u.raw_user_meta_data->>'first_ref_seen_at')::timestamptz else u.created_at end at
    from auth.users u
   where lower(coalesce(u.raw_user_meta_data->>'first_ref', '')) ~ '^[a-z0-9_-]{1,40}$'
),
sess as (
  select distinct on (e.user_id) e.user_id id, lower(e.props->>'ref') ref, e.created_at at
    from public.product_events e
   where e.event = 'session_start'
     and lower(e.props->>'ref') ~ '^[a-z0-9_-]{1,40}$'
   order by e.user_id, e.created_at
),
pick as (
  select coalesce(m.id, s.id) id,
         case when m.ref is not null then m.ref else s.ref end ref,
         case when m.ref is not null then m.at else s.at end at
    from meta m full join sess s on s.id = m.id
)
update public.profiles p
   set first_ref = k.ref, first_ref_at = k.at
  from pick k
 where p.id = k.id
   and p.first_ref is null
   and k.ref is not null
   and k.ref not like 'zz-%';
