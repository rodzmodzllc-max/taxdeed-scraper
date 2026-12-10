-- 062: your picture on the profile (2026-12-09). APPLIED to production 2026-12-10
-- (migration name 062_profile_avatars, with the owner's yes).
--
-- The account redesign (app.js "Account, profile, help and footer") shows a
-- photo or company logo in the header, the account menu and #/profile, or the
-- person's initials on one of six brand colours. Until this migration exists
-- the app reads 42703 for the two columns and keeps the colour in the browser
-- (localStorage tdw_avatar_v1); nothing breaks.
--
-- What it adds:
--   1. profiles.avatar_url   - the public address of the picture, or null.
--      profiles.avatar_color - one of six colour keys, or null.
--   2. public.set_my_avatar(url, colour) - the ONLY way a person writes those
--      two columns. profiles keeps no UPDATE policy for its owner (an own-row
--      UPDATE policy would also let the owner write approved / is_admin /
--      access_grant, because authenticated holds the table-level UPDATE grant
--      that migration 015 left in place). The function writes the caller's own
--      row only, and only these two columns.
--   3. A public-read Storage bucket `avatars` (small images only) and four
--      policies on storage.objects that let a signed-in person read, add,
--      replace and remove objects under THEIR OWN folder only:
--      avatars/<auth.uid()>/... The app uploads avatars/<uid>/avatar.webp.
--
-- RLS note (CLAUDE.md, PERMISSIVE/RESTRICTIVE lesson): the four storage
-- policies are PERMISSIVE (the default kind), one per command, so each command
-- has a permissive policy that grants it; no RESTRICTIVE policy is added. No
-- existing policy on profiles or storage.objects is dropped or changed.
--
-- The picture file is removed by the app through the Storage API when the
-- person removes it or deletes the account (Supabase refuses direct row
-- removal from storage.objects in SQL).
--
-- Rollback (in this order):
--   drop policy if exists "avatars: own folder read"   on storage.objects;
--   drop policy if exists "avatars: own folder insert" on storage.objects;
--   drop policy if exists "avatars: own folder update" on storage.objects;
--   drop policy if exists "avatars: own folder remove" on storage.objects;
--   drop function if exists public.set_my_avatar(text, text);
--   then empty and remove the bucket in the dashboard, and drop the two
--   columns and the constraints by hand.

begin;

-- 1. the two columns -------------------------------------------------------
alter table public.profiles add column if not exists avatar_url text;
alter table public.profiles add column if not exists avatar_color text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'profiles_avatar_color_check') then
    alter table public.profiles add constraint profiles_avatar_color_check
      check (avatar_color is null or avatar_color in ('forest', 'pine', 'moss', 'brass', 'clay', 'teal'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'profiles_avatar_url_check') then
    alter table public.profiles add constraint profiles_avatar_url_check
      check (avatar_url is null or (length(avatar_url) <= 500 and avatar_url ~ '^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/'));
  end if;
end;
$$;

comment on column public.profiles.avatar_url is
  'Public address of the person''s picture in the avatars bucket (their own folder), or null. Written only by set_my_avatar() (062).';
comment on column public.profiles.avatar_color is
  'Colour key for the initials when there is no picture: forest, pine, moss, brass, clay or teal (062).';

-- 2. the one writer --------------------------------------------------------
create or replace function public.set_my_avatar(p_avatar_url text, p_avatar_color text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  uid uuid := auth.uid();
begin
  if uid is null then
    raise exception 'set_my_avatar: no signed-in user' using errcode = '28000';
  end if;
  -- A picture must sit in the caller's own folder of the avatars bucket.
  if p_avatar_url is not null
     and p_avatar_url !~ ('^https://[a-z0-9-]+\.supabase\.co/storage/v1/object/public/avatars/' || uid::text || '/[A-Za-z0-9._-]+(\?v=[0-9]+)?$') then
    raise exception 'set_my_avatar: the picture must be in your own folder' using errcode = '22023';
  end if;
  if p_avatar_color is not null and p_avatar_color not in ('forest', 'pine', 'moss', 'brass', 'clay', 'teal') then
    raise exception 'set_my_avatar: unknown colour' using errcode = '22023';
  end if;
  update public.profiles
     set avatar_url = p_avatar_url,
         avatar_color = p_avatar_color
   where id = uid;
end;
$$;

revoke all on function public.set_my_avatar(text, text) from public, anon;
grant execute on function public.set_my_avatar(text, text) to authenticated;

-- 3. the bucket and its policies -------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 524288, array['image/webp', 'image/png', 'image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "avatars: own folder read" on storage.objects;
create policy "avatars: own folder read"
  on storage.objects as permissive for select to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: own folder insert" on storage.objects;
create policy "avatars: own folder insert"
  on storage.objects as permissive for insert to authenticated
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: own folder update" on storage.objects;
create policy "avatars: own folder update"
  on storage.objects as permissive for update to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

drop policy if exists "avatars: own folder remove" on storage.objects;
create policy "avatars: own folder remove"
  on storage.objects as permissive for delete to authenticated
  using (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
