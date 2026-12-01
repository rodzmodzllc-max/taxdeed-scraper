-- 046 (2026-11-30, owner): "would like the admin page to be more inclusive
-- including deleting users or extending trial or canceling them".
--
-- Three admin-only actions on an account, and the free-period switch, each a
-- SECURITY DEFINER function that checks public.is_admin() FIRST and raises
-- for anyone else (42501). Nothing here widens a customer's access:
--
--   * admin_account_action(user, action, days)
--       'extend_trial' - trial_ends_at = (the later of now and the current end)
--                        + days (1..365); a cancelled account is restored.
--       'cancel'       - approved = false, trial_ends_at = now(),
--                        access_revoked_at = now(). The account keeps its
--                        sign-in but reads nothing, EVEN WHILE THE FREE PERIOD
--                        (043's open_access) IS ON - see open_access() below.
--       'restore'      - access_revoked_at = null (the account is then
--                        admitted exactly as before the cancel: approval,
--                        trial date or the free period).
--       'approve'      - approved = true, approved_at = now(), revocation
--                        cleared (the same write admin.js's Approve makes).
--     An admin can never cancel or change another administrator or itself
--     here (so the last admin cannot lock the site out).
--   * admin_delete_account(user) - deletes the auth user; every user table
--     (notes, favorites, hidden, bid_list, research_*, saved_searches,
--     alert_preferences, user_alerts, product_events, pricing_feedback,
--     profiles -> account_notifications) references auth.users / profiles
--     ON DELETE CASCADE (read from pg_constraint 2026-11-30), so one delete
--     removes the account and everything it owns. Never an administrator,
--     never the caller.
--   * admin_set_open_access(enabled) - turns 043's free period on or off.
--
-- open_access() (043) gains one condition: an account an admin cancelled
-- (access_revoked_at set) is never admitted by the free period. is_approved()
-- is NOT changed: a cancel already clears approval and ends the trial, so
-- its first clause is false, and its open_access() clause is now false too.

alter table public.profiles add column if not exists access_revoked_at timestamptz;
comment on column public.profiles.access_revoked_at is
  '046: set when an administrator cancels the account (admin_account_action ''cancel''). While set, the free period (open_access) does not admit the account.';

create or replace function public.open_access()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
     and coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'open_access'), false)
     and not exists (select 1 from public.profiles where id = auth.uid() and access_revoked_at is not null);
$$;
revoke all on function public.open_access() from public, anon;
grant execute on function public.open_access() to authenticated, service_role;

create or replace function public.admin_account_action(p_user uuid, p_action text, p_days integer default 7)
returns table (user_id uuid, approved boolean, trial_ends_at timestamptz, access_revoked_at timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  target public.profiles%rowtype;
begin
  if not public.is_admin() then
    raise exception 'admin_account_action: administrators only' using errcode = '42501';
  end if;
  if p_user is null or p_user = auth.uid() then
    raise exception 'admin_account_action: not on your own account' using errcode = '22023';
  end if;
  select * into target from public.profiles where id = p_user;
  if not found then
    raise exception 'admin_account_action: no such account' using errcode = 'P0002';
  end if;
  if target.is_admin then
    raise exception 'admin_account_action: not on an administrator' using errcode = '22023';
  end if;
  if p_action = 'extend_trial' then
    if p_days is null or p_days < 1 or p_days > 365 then
      raise exception 'admin_account_action: days must be 1..365' using errcode = '22023';
    end if;
    update public.profiles p
       set trial_ends_at = greatest(coalesce(p.trial_ends_at, now()), now()) + make_interval(days => p_days),
           access_revoked_at = null
     where p.id = p_user;
  elsif p_action = 'cancel' then
    update public.profiles p
       set approved = false, trial_ends_at = now(), access_revoked_at = now()
     where p.id = p_user;
  elsif p_action = 'restore' then
    update public.profiles p set access_revoked_at = null where p.id = p_user;
  elsif p_action = 'approve' then
    update public.profiles p
       set approved = true, approved_at = coalesce(p.approved_at, now()), access_revoked_at = null
     where p.id = p_user;
  else
    raise exception 'admin_account_action: unknown action %', p_action using errcode = '22023';
  end if;
  return query select p.id, p.approved, p.trial_ends_at, p.access_revoked_at from public.profiles p where p.id = p_user;
end;
$$;
revoke all on function public.admin_account_action(uuid, text, integer) from public, anon;
grant execute on function public.admin_account_action(uuid, text, integer) to authenticated;

create or replace function public.admin_delete_account(p_user uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admin_delete_account: administrators only' using errcode = '42501';
  end if;
  if p_user is null or p_user = auth.uid() then
    raise exception 'admin_delete_account: not your own account' using errcode = '22023';
  end if;
  if exists (select 1 from public.profiles where id = p_user and is_admin) then
    raise exception 'admin_delete_account: not an administrator' using errcode = '22023';
  end if;
  delete from auth.users where id = p_user;
  if not found then
    raise exception 'admin_delete_account: no such account' using errcode = 'P0002';
  end if;
end;
$$;
revoke all on function public.admin_delete_account(uuid) from public, anon;
grant execute on function public.admin_delete_account(uuid) to authenticated;

create or replace function public.admin_set_open_access(p_enabled boolean)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.is_admin() then
    raise exception 'admin_set_open_access: administrators only' using errcode = '42501';
  end if;
  insert into public.app_settings (key, value, updated_at)
  values ('open_access', jsonb_build_object('enabled', coalesce(p_enabled, false), 'reason', 'Set from the admin area', 'by', auth.uid()), now())
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return coalesce(p_enabled, false);
end;
$$;
revoke all on function public.admin_set_open_access(boolean) from public, anon;
grant execute on function public.admin_set_open_access(boolean) to authenticated;

-- The admin area shows the switch's state: one boolean, administrators only.
create or replace function public.admin_open_access_state()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select case when public.is_admin()
    then coalesce((select (value->>'enabled')::boolean from public.app_settings where key = 'open_access'), false)
    else null end;
$$;
revoke all on function public.admin_open_access_state() from public, anon;
grant execute on function public.admin_open_access_state() to authenticated;
