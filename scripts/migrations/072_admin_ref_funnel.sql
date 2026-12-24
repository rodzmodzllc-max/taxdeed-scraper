-- 072: the admin funnel page (owner's marketing plan, 2026-12-24, part 3).
--
-- admin_ref_funnel(weeks): per week and first-touch ref - visits (ref_visits, 069/070),
-- sign-up form opened (signup_form_opens, 071), accounts created (profiles.first_ref, 071;
-- '(none)' for an account that came with no ref), and of those accounts how many searched
-- and how many set an alert or a saved search (product_events). Visits and form opens are
-- counted in the week they happened; account outcomes in the week the account was created.
-- Admins only: is_admin() is checked first. Requires 071. Idempotent.

create or replace function public.admin_ref_funnel(p_weeks integer default 12)
returns table (week date, ref text, visits bigint, signup_opens bigint, accounts bigint, searched bigint, alert_set bigint)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_since timestamptz := date_trunc('week', now()) - make_interval(weeks => greatest(1, least(coalesce(p_weeks, 12), 104)) - 1);
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'admins only' using errcode = '42501';
  end if;
  return query
  with v as (
    select date_trunc('week', r.created_at)::date wk, r.ref, count(*) n
      from public.ref_visits r where r.created_at >= v_since group by 1, 2
  ), s as (
    select date_trunc('week', o.created_at)::date wk, coalesce(o.ref, '(none)') ref, count(*) n
      from public.signup_form_opens o where o.created_at >= v_since group by 1, 2
  ), a as (
    select date_trunc('week', u.created_at)::date wk, coalesce(p.first_ref, '(none)') ref, p.id
      from public.profiles p join auth.users u on u.id = p.id
     where u.created_at >= v_since
  ), acc as (
    select a.wk, a.ref, count(*) n,
           count(*) filter (where exists (select 1 from public.product_events e where e.user_id = a.id and e.event = 'search_performed')) searched,
           count(*) filter (where exists (select 1 from public.product_events e where e.user_id = a.id and e.event in ('alert_created', 'saved_search_created'))) alerted
      from a group by 1, 2
  ), keys as (
    select wk, ref from v union select wk, ref from s union select wk, ref from acc
  )
  select k.wk, k.ref, coalesce(v.n, 0), coalesce(s.n, 0), coalesce(acc.n, 0), coalesce(acc.searched, 0), coalesce(acc.alerted, 0)
    from keys k
    left join v on v.wk = k.wk and v.ref = k.ref
    left join s on s.wk = k.wk and s.ref = k.ref
    left join acc on acc.wk = k.wk and acc.ref = k.ref
   order by k.wk desc, coalesce(acc.n, 0) desc, coalesce(v.n, 0) desc, k.ref;
end;
$$;
revoke all on function public.admin_ref_funnel(integer) from public, anon;
grant execute on function public.admin_ref_funnel(integer) to authenticated, service_role;
