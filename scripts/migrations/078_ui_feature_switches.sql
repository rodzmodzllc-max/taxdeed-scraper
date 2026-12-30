-- 078_ui_feature_switches.sql (2026-12-29). WRITTEN, NOT APPLIED - applying it is an owner decision.
-- Needs 043 (app_settings) and is_admin(). Re-runnable.
--
-- One switch per customer-facing feature that is built but not yet placed (owner, 2026-12-29:
-- "built and ready to switch on and off once I figure out how we're going to organize it").
-- Each switch is off, test or on - the same three words the alert e-mail switch (053) uses:
--   off  - nobody sees it;
--   test - administrators see it on the live site, in place, so the owner can judge the layout;
--   on   - every customer sees it.
-- A switch decides what the app SHOWS only. It never grants access to data: every table keeps its
-- own row-level security. An unknown or missing key reads as off.
--
-- Stored as one app_settings row, key 'ui_features', value {"<key>": "off|test|on", ...}.
-- The keys are the app's own list (public/app.js UI_FEATURE_KEYS, public/ui-features.json); a key the app does not know is
-- ignored, so the database never needs to change when a feature is added.
--
-- Rollback: drop function public.get_ui_features(); drop function public.admin_set_ui_feature(text, text);
--   delete from public.app_settings where key = 'ui_features';

begin;

insert into public.app_settings (key, value, updated_at)
values ('ui_features', '{}'::jsonb, now())
on conflict (key) do nothing;

-- Read by everybody, signed in or not: the switches are not secret, and the signed-out pages
-- (the sign-in page's free-alerts line) need them too.
create or replace function public.get_ui_features()
returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce((select value from public.app_settings where key = 'ui_features'), '{}'::jsonb);
$$;

create or replace function public.admin_set_ui_feature(p_key text, p_mode text)
returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if public.is_admin() is not true then
    raise exception 'admin_set_ui_feature: administrators only' using errcode = '42501';
  end if;
  if p_key is null or p_key !~ '^[a-z][a-z0-9_]{1,39}$' then
    raise exception 'admin_set_ui_feature: bad key' using errcode = '22023';
  end if;
  if p_mode is null or p_mode not in ('off', 'test', 'on') then
    raise exception 'admin_set_ui_feature: off, test or on' using errcode = '22023';
  end if;
  insert into public.app_settings (key, value, updated_at)
  values ('ui_features', jsonb_build_object(p_key, p_mode), now())
  on conflict (key) do update
    set value = coalesce(public.app_settings.value, '{}'::jsonb) || jsonb_build_object(p_key, p_mode), updated_at = now();
  return public.get_ui_features();
end $$;

comment on function public.get_ui_features() is
  '078: the customer-facing feature switches (off / test / on) - display only, never access.';

revoke all on function public.get_ui_features() from public;
grant execute on function public.get_ui_features() to anon, authenticated, service_role;
revoke all on function public.admin_set_ui_feature(text, text) from public, anon;
grant execute on function public.admin_set_ui_feature(text, text) to authenticated;

commit;
