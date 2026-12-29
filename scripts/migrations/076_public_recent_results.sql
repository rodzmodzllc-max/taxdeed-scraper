-- 076_public_recent_results.sql
-- A real past sale on the sign-in page (owner approved, 2026-12-29): one short
-- line under the sign-in form, rotating through up to 10 recent auction results
-- the county itself published, e.g.
--   "Putnam County, FL · Dec 16: opened at $1,423, sold for $3,300."
-- NOT applied to production by this change - applying it is the owner's call.
-- Until it is applied the app finds no function (PGRST202) and the line stays
-- hidden; sign-in is never affected.
--
-- Which results (docs/auction-outcomes.md):
--   - auction_events.outcome = 'sold' with the county's own wording
--     outcome_raw = 'Auction Sold'. winning_bid is written only when the sale-day
--     page prints a figure beside "Amount" (scripts/auction_outcomes.py), so the
--     sold amount is always the county-published one;
--   - the sale (outcome_effective_date, else scheduled_sale_date) in the last 90
--     days and not in the future;
--   - sold amount > opening bid > 0;
--   - the listing's source decision APPROVED / APPROVED_GRANDFATHERED / not
--     recorded, never a homestead, never the Detroit Land Bank sources;
--   - at most 2 results per county, newest first, 10 in all.
-- Returned: state, county, sale date, opening bid and sold amount (whole
-- dollars), acreage (2 decimals). NEVER returned: parcel, case or certificate
-- number, owner, bidder or buyer (winning_bidder_ref is never read), address,
-- coordinates, photo, any link, the row's id.
-- Speed: auction_events is small (7k rows on 2026-12-29); the candidates are
-- picked from it first and only 30 rows are looked up in properties by primary
-- key (3.6 ms measured read-only on production, EXPLAIN ANALYZE, 2026-12-29).
-- No snapshot needed.

create or replace function public.get_public_recent_results()
returns table(
  state text,
  county text,
  sale_date date,
  opening_bid numeric,
  sold_amount numeric,
  acreage numeric
)
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  with c as (
    select e.id, e.property_id, e.state, e.county,
           coalesce(e.outcome_effective_date, e.scheduled_sale_date) as sale_date,
           e.opening_bid, e.winning_bid,
           row_number() over (partition by e.state, e.county
                              order by coalesce(e.outcome_effective_date, e.scheduled_sale_date) desc, e.id) as rn
    from public.auction_events e
    where e.outcome = 'sold'
      and e.outcome_raw = 'Auction Sold'
      and e.opening_bid > 0
      and e.winning_bid > e.opening_bid
      and coalesce(e.outcome_effective_date, e.scheduled_sale_date) between current_date - 90 and current_date
      and e.property_id is not null
      and coalesce(e.state, '') <> ''
      and coalesce(e.county, '') <> ''
  ), top as (
    select * from c where c.rn <= 2 order by c.sale_date desc, c.id limit 30
  )
  select t.state,
         t.county,
         t.sale_date,
         round(t.opening_bid) as opening_bid,
         round(t.winning_bid) as sold_amount,
         case when p.acreage > 0 then round(p.acreage, 2) end as acreage
  from top t
  join public.properties p on p.id = t.property_id
  where (p.publication_status is null or p.publication_status in ('APPROVED', 'APPROVED_GRANDFATHERED'))
    and not coalesce(p.homestead, false)
    and coalesce(p.source_id, '') not in ('mi_detroit_landbank_lots', 'mi_detroit_landbank_programs')
  order by t.sale_date desc, t.id
  limit 10;
$$;

comment on function public.get_public_recent_results() is
  '076: signed-out sign-in page - up to 10 recent county-published auction results (state, county, sale date, opening bid, sold amount, acreage). Nothing that identifies a property or a person.';

revoke all on function public.get_public_recent_results() from public;
grant execute on function public.get_public_recent_results() to anon, authenticated, service_role;
