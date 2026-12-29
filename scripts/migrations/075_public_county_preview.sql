-- 075_public_county_preview.sql
-- "See listings before you sign up" (owner approved, 2026-12-29). A visitor who
-- is not signed in picks a state and a county on the sign-in page and sees a
-- short, real list for that county (at most 12 cards) and how many listings the
-- county has, with one button to sign up free.
-- NOT applied to production by this change - applying it is the owner's call.
-- Until it is applied the app finds no function (PGRST202) and the block stays
-- hidden; sign-in is never affected.
--
-- Why a snapshot (materialized view) and not a live read of properties:
-- anon's statement timeout is short, and a live count over properties for one
-- county read 11,456 heap rows in 13 s (Jefferson AL, measured read-only on
-- production 2026-12-29); the statewide county list took 10.6 s. The snapshot
-- holds only the safe columns below (~60k narrow rows), so both reads below
-- take milliseconds. It is refreshed by public.refresh_public_preview(), which
-- scripts/publish_public_listings.py calls after each publish (twice a day,
-- service_role only). Time rules (7-day confirmation, passed sale dates) are
-- applied again at read time, and the 12 shown rows are re-checked against
-- properties (still active, not delisted, source decision still approved), so
-- a stale snapshot can only ever show LESS, never a closed or blocked row.
--
-- Which rows (the same rules as migrations 039/040 and app.js isPublishable(),
-- and, for what is SHOWN, the stricter public-file rules of
-- scripts/publish_public_listings.py):
--   counted (the "N listings" total):
--     - status 'active', not delisted;
--     - source decision APPROVED / APPROVED_GRANDFATHERED / not recorded
--       (BLOCKED / UNREVIEWED / RESTRICTED never);
--     - not the two Detroit Land Bank sources (the app shows customers only a
--       subset of them);
--     - migration 031's per-row decision when that column exists: only
--       CUSTOMER_PUBLISHED (looked up once per refresh, as 039 does);
--     - confirmed by its own source in the last 7 days (every ledger: the
--       app's unconfirmed Available / certificate / auction rules);
--     - auctions: a sale date today or later (or a county that keeps selling
--       after the due date by written offer - wi_dane_tax_deed_auction).
--   shown (a card) only when also:
--     - Available or Auctions (no lien certificate card);
--     - not a homestead;
--     - not a source whose terms keep it behind sign-in (SAMPLE_EXCLUDED in
--       publish_public_listings.py: tx_mvba, tx_pbfcm, tx_govease, tx_lgbs,
--       tx_realauction);
--     - no published amount under $100.
--
-- Returned per card: ledger (auction / available), state, county, sale date
-- (auctions), availability status (the inventory_status code; none for a dated
-- adjudicated list), the published amount with its kind, acreage (2 decimals),
-- land use. Plus the county's total.
-- NEVER returned: parcel, case or certificate number, owner, address, city,
-- coordinates, photo, any link, document, legal description, values, the row's
-- id, provenance or publication internals. The table has no city column.
-- No pagination parameter: 12 is fixed.

create materialized view if not exists public.public_preview_rows as
select
  p.id,
  p.state,
  p.county,
  p.source,
  p.sale_date,
  case when p.inventory_type = 'ADJUDICATED_PROPERTY' then null
       else nullif(btrim(p.inventory_status), '') end as availability,
  a.amount,
  a.amount_kind,
  case when p.acreage > 0 then round(p.acreage, 2) end as acreage,
  left(coalesce(nullif(btrim(p.prop_type), ''), nullif(btrim(p.land_use), '')), 60) as land_use,
  p.last_seen_at,
  (p.source = 'auction' and coalesce(p.source_id, '') in ('wi_dane_tax_deed_auction')) as listed_after_due,
  (p.source in ('auction', 'laft')
   and not coalesce(p.homestead, false)
   and coalesce(p.source_id, '') not in ('tx_mvba', 'tx_pbfcm', 'tx_govease', 'tx_lgbs', 'tx_realauction')
   and (a.amount is null or a.amount >= 100)) as showable
from public.properties p
-- Which figure is the published amount, and what the source calls it
-- (publish_public_listings.py amount(); NOT_PUBLISHED is never a figure).
cross join lateral (
  select case
    when p.purchase_amount_kind = 'NOT_PUBLISHED' then 0
    when p.source = 'laft' and p.purchase_amount_kind is not null then 1
    when p.purchase_amount > 0 then 2
    when p.min_bid > 0 then 3
    when p.bid > 0 then 4
    else 0 end as pick
) k
cross join lateral (
  select
    case k.pick
      when 1 then case when p.purchase_amount > 0 and p.purchase_amount_kind in
                  ('MINIMUM_PURCHASE_AMOUNT', 'OPENING_BID', 'ORIGINAL_OPENING_BID', 'FIXED_PURCHASE_PRICE',
                   'ESTIMATED_PURCHASE_PRICE', 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED')
                  then round(p.purchase_amount, 2) end
      when 2 then round(p.purchase_amount, 2)
      when 3 then round(p.min_bid, 2)
      when 4 then round(p.bid, 2)
    end as amount,
    case k.pick
      when 1 then case when p.purchase_amount > 0 and p.purchase_amount_kind in
                  ('MINIMUM_PURCHASE_AMOUNT', 'OPENING_BID', 'ORIGINAL_OPENING_BID', 'FIXED_PURCHASE_PRICE',
                   'ESTIMATED_PURCHASE_PRICE', 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED')
                  then p.purchase_amount_kind end
      when 2 then case when p.purchase_amount_kind in
                  ('MINIMUM_PURCHASE_AMOUNT', 'OPENING_BID', 'ORIGINAL_OPENING_BID', 'FIXED_PURCHASE_PRICE',
                   'ESTIMATED_PURCHASE_PRICE') then p.purchase_amount_kind
                  else 'PUBLISHED_AMOUNT_KIND_UNSPECIFIED' end
      when 3 then 'MINIMUM_BID'
      when 4 then 'OPENING_BID'
    end as amount_kind
) a
where p.status = 'active'
  and p.delisted_at is null
  and (p.publication_status is null or p.publication_status in ('APPROVED', 'APPROVED_GRANDFATHERED'))
  and coalesce(p.source_id, '') not in ('mi_detroit_landbank_lots', 'mi_detroit_landbank_programs')
  and p.source in ('auction', 'laft', 'certificate')
  and p.last_seen_at is not null
  and (p.source <> 'auction' or p.sale_date is not null
       or coalesce(p.source_id, '') in ('wi_dane_tax_deed_auction'))
  and (not exists (select 1 from pg_catalog.pg_attribute att
                   where att.attrelid = 'public.properties'::regclass
                     and att.attname = 'publication_state'
                     and att.attnum > 0 and not att.attisdropped)
       or to_jsonb(p) ->> 'publication_state' = 'CUSTOMER_PUBLISHED');

comment on materialized view public.public_preview_rows is
  '075: snapshot of the safe columns behind the signed-out county preview. Never granted to anon / authenticated; read through get_public_preview() / get_public_preview_counties() only. Refreshed by refresh_public_preview().';

create unique index if not exists public_preview_rows_id_idx on public.public_preview_rows (id);
create index if not exists public_preview_rows_state_county_idx on public.public_preview_rows (state, county);

-- Supabase grants new relations in public to anon / authenticated by default.
revoke all on public.public_preview_rows from public, anon, authenticated;

-- ---- The county picker: every state / county with at least one card --------
create or replace function public.get_public_preview_counties()
returns table(state text, county text, listings bigint)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select m.state, m.county, count(*) as listings
  from public.public_preview_rows m
  where m.last_seen_at >= now() - interval '7 days'
    and (m.source <> 'auction' or m.sale_date >= current_date or m.listed_after_due)
  group by m.state, m.county
  having bool_or(m.showable)
  order by m.state, m.county;
$$;

comment on function public.get_public_preview_counties() is
  '075: signed-out county picker - state, county and how many listings it has, only counties with at least one previewable card.';

-- ---- One county: at most 12 cards and the county's total ---------------------
create or replace function public.get_public_preview(p_state text, p_county text)
returns table(
  ledger text,
  state text,
  county text,
  sale_date date,
  availability text,
  amount numeric,
  amount_kind text,
  acreage numeric,
  land_use text,
  total_count bigint
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with live as (
    select m.id, m.state, m.county, m.source, m.sale_date, m.availability, m.amount, m.amount_kind,
           m.acreage, m.land_use, m.showable
    from public.public_preview_rows m
    where m.state = upper(btrim(p_state))
      and m.county = btrim(p_county)
      and length(p_county) <= 80
      and m.last_seen_at >= now() - interval '7 days'
      and (m.source <> 'auction' or m.sale_date >= current_date or m.listed_after_due)
  ), total as (
    select count(*) as n from live
  )
  select
    case l.source when 'auction' then 'auction' else 'available' end as ledger,
    l.state,
    l.county,
    case when l.source = 'auction' then l.sale_date end as sale_date,
    case when l.source = 'auction' then null else l.availability end as availability,
    l.amount,
    l.amount_kind,
    l.acreage,
    l.land_use,
    (select n from total) as total_count
  from live l
  join public.properties p on p.id = l.id
  where l.showable
    and p.status = 'active'
    and p.delisted_at is null
    and (p.publication_status is null or p.publication_status in ('APPROVED', 'APPROVED_GRANDFATHERED'))
  order by (l.amount is null), l.sale_date nulls last, l.id
  limit 12;
$$;

comment on function public.get_public_preview(text, text) is
  '075: signed-out county preview - at most 12 safe cards (ledger, state, county, sale date, availability, amount + kind, acreage, land use) and the county total. Never a parcel, case, owner, address, coordinate, photo or link.';

-- ---- Refresh: service_role only (scripts/publish_public_listings.py) --------
create or replace function public.refresh_public_preview()
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout = '120s'
as $$
begin
  refresh materialized view concurrently public.public_preview_rows;
end;
$$;

comment on function public.refresh_public_preview() is
  '075: rebuilds the signed-out preview snapshot. service_role only.';

revoke all on function public.get_public_preview_counties() from public;
revoke all on function public.get_public_preview(text, text) from public;
revoke all on function public.refresh_public_preview() from public, anon, authenticated;
grant execute on function public.get_public_preview_counties() to anon, authenticated, service_role;
grant execute on function public.get_public_preview(text, text) to anon, authenticated, service_role;
grant execute on function public.refresh_public_preview() to service_role;
