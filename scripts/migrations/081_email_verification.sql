-- 081_email_verification.sql
--
-- "Verify your e-mail" for new password accounts (owner, 2026-12-30: "add a
-- verify your email step so we can ensure no fake sign ups", "Yes build the
-- email verification, switched on").
--
-- 1. The switch: app_settings.email_verification = {"mode": "on"}. The
--    self-signup Edge Function reads it; without the row it keeps the old
--    behaviour (account created already confirmed, nothing sent).
-- 2. public.signup_awaiting_confirmation(email): does an account with this
--    address exist and still wait for confirmation? Used only by the
--    self-signup function (service role) to decide whether "Send the link
--    again" sends anything. Not callable by visitors or customers.
-- 3. A confirmed address is the approval: when auth.users.email_confirmed_at
--    goes from empty to set (the person opened the link), the profile is
--    approved, so the owner no longer approves each new account by hand. The
--    existing approval trigger then queues the usual welcome e-mail.
--    Admins can still remove access as before (access_revoked_at).

insert into public.app_settings (key, value, updated_at)
values ('email_verification', jsonb_build_object('mode', 'on', 'reason', 'Owner turned on, 2026-12-30'), now())
on conflict (key) do update set value = excluded.value, updated_at = now();

create or replace function public.signup_awaiting_confirmation(p_email text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from auth.users u
     where lower(u.email) = lower(trim(p_email))
       and u.email_confirmed_at is null
       and u.deleted_at is null);
$$;
revoke all on function public.signup_awaiting_confirmation(text) from public, anon, authenticated;
grant execute on function public.signup_awaiting_confirmation(text) to service_role;

create or replace function public.approve_on_email_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
     set approved = true
   where id = new.id
     and approved is not true
     and access_revoked_at is null;
  return new;
end;
$$;
revoke all on function public.approve_on_email_confirmed() from public, anon, authenticated;

drop trigger if exists on_auth_user_email_confirmed on auth.users;
create trigger on_auth_user_email_confirmed
  after update of email_confirmed_at on auth.users
  for each row
  when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.approve_on_email_confirmed();
