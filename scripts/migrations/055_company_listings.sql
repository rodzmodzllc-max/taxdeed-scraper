-- 055_company_listings.sql
--
-- The free company directory (owner, 2026-12-08: "Yes build"). A title company,
-- surveyor, attorney and so on fills in the form on /list-your-company;
-- supabase/functions/company-listing stores it here as 'pending'. A person
-- approves or declines it in the admin area. Only an approved listing is shown
-- in "Who can help you finish".
--
-- No client role reads or writes the table itself, administrators included:
-- an RLS or column grant to `authenticated` would reach every signed-in
-- customer, and the row holds the submitter's contact e-mail. Everything goes
-- through the three functions below. `status` and `sponsored` are never taken
-- from a visitor; `sponsored` can be set by the service role only (no screen
-- sets it, nothing is charged).

begin;

create table if not exists public.company_listings (
  id                 uuid primary key default gen_random_uuid(),
  status             text not null default 'pending' check (status in ('pending', 'approved', 'declined')),
  sponsored          boolean not null default false,
  company_name       text not null check (char_length(company_name) between 2 and 120),
  service            text not null check (service in ('title', 'survey', 'attorney', 'insurance', 'property_check', 'cleanup_repairs', 'other')),
  state              text not null check (state ~ '^[A-Z]{2}$'),
  whole_state        boolean not null default false,
  counties           text[] not null default '{}' check (cardinality(counties) <= 80 and char_length(array_to_string(counties, ',')) <= 3000),
  phone              text not null default '' check (phone = '' or phone ~ '^[0-9+(). -]{7,30}( ?(x|ext\.?) ?[0-9]{1,6})?$'),
  website            text not null default '' check (website = '' or (char_length(website) <= 300 and website ~ '^https://[^\s"''<>]+$')),
  contact_email      text not null check (char_length(contact_email) <= 254 and contact_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),  -- never public
  licence_number     text not null default '' check (char_length(licence_number) <= 60),
  licence_office     text not null default '' check (char_length(licence_office) <= 120),
  description        text not null default '' check (char_length(description) <= 400),
  accepted_terms_at  timestamptz not null,
  created_at         timestamptz not null default now(),
  reviewed_at        timestamptz,
  reviewed_by        uuid,
  constraint company_listings_area check (whole_state or cardinality(counties) > 0),
  constraint company_listings_contact check (phone <> '' or website <> '')
);

-- The same form sent twice waits for review once.
create unique index if not exists company_listings_one_pending
  on public.company_listings (lower(contact_email), lower(company_name), service, state) where status = 'pending';
create index if not exists company_listings_recent on public.company_listings (created_at);
create index if not exists company_listings_shown on public.company_listings (state) where status = 'approved';

alter table public.company_listings enable row level security;
revoke all on public.company_listings from public, anon, authenticated;
grant all on public.company_listings to service_role;

-- What anyone may read: the approved listings of one state, public fields only.
create or replace function public.company_listings_for(p_state text)
returns table (id uuid, company_name text, service text, state text, whole_state boolean, counties text[],
               phone text, website text, licence_number text, licence_office text, description text, sponsored boolean)
language sql stable security definer set search_path = public as $$
  select l.id, l.company_name, l.service, l.state, l.whole_state, l.counties,
         l.phone, l.website, l.licence_number, l.licence_office, l.description, l.sponsored
    from public.company_listings l
   where l.status = 'approved' and l.state = upper(p_state)
   order by l.sponsored desc, lower(l.company_name), l.id
   limit 500;
$$;
revoke all on function public.company_listings_for(text) from public, anon, authenticated;
grant execute on function public.company_listings_for(text) to anon, authenticated, service_role;

-- The review list: pending first, oldest first. Administrators only.
create or replace function public.admin_company_listings()
returns setof public.company_listings
language plpgsql stable security definer set search_path = public as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'administrators only' using errcode = '42501';
  end if;
  return query select * from public.company_listings l
    order by (l.status <> 'pending'), (l.status <> 'approved'), l.created_at, l.id limit 500;
end;
$$;
revoke all on function public.admin_company_listings() from public, anon, authenticated;
grant execute on function public.admin_company_listings() to authenticated;

-- approve / decline set the status; remove deletes the row (and the e-mail in it).
create or replace function public.admin_company_listing_action(p_id uuid, p_action text)
returns text
language plpgsql security definer set search_path = public as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'administrators only' using errcode = '42501';
  end if;
  if p_action in ('approve', 'decline') then
    update public.company_listings
       set status = case p_action when 'approve' then 'approved' else 'declined' end,
           reviewed_at = now(), reviewed_by = auth.uid()
     where id = p_id;
  elsif p_action = 'remove' then
    delete from public.company_listings where id = p_id;
  else
    raise exception 'unknown action' using errcode = '22023';
  end if;
  if not found then
    raise exception 'no such listing' using errcode = 'P0002';
  end if;
  return p_action;
end;
$$;
revoke all on function public.admin_company_listing_action(uuid, text) from public, anon, authenticated;
grant execute on function public.admin_company_listing_action(uuid, text) to authenticated;

commit;
