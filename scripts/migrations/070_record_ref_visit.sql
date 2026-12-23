-- 070_record_ref_visit.sql (2026-12-23)
--
-- How a signed-out page records a tagged visit (069's ref_visits table): boot.js
-- calls this function through the REST API with the public (publishable) key.
-- It replaces the planned ref-visit edge function, which could not be deployed.
--
-- The function inserts exactly one row of { ref, page } and the time, and only
-- when both match the table's own patterns; anything else is ignored without an
-- error. It reads nothing and returns nothing. The table itself stays closed to
-- anon and authenticated (069); only this function writes for them.
-- Idempotent.

create or replace function public.record_ref_visit(p_ref text, p_page text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_ref  text := lower(coalesce(p_ref, ''));
  v_page text := split_part(split_part(coalesce(nullif(p_page, ''), '/'), '?', 1), '#', 1);
begin
  if v_ref !~ '^[a-z0-9_-]{1,40}$' then return; end if;
  if v_page = '' then v_page := '/'; end if;
  if v_page !~ '^/[A-Za-z0-9/_.-]{0,159}$' then return; end if;
  insert into public.ref_visits (ref, page) values (v_ref, v_page);
end;
$$;

revoke all on function public.record_ref_visit(text, text) from public;
grant execute on function public.record_ref_visit(text, text) to anon, authenticated, service_role;
