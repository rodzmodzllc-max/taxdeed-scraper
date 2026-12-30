-- 079_competitor_prices.sql (2026-12-29). WRITTEN, NOT APPLIED - applying it is an owner decision.
-- Needs is_admin(). Re-runnable.
--
-- The owner's competitor price line (owner, 2026-12-29: "this should all be saved as a database for
-- a price line and see what we have"). One row per competitor plan, read from the competitors' own
-- public pages, with the source links and the date read. Reference only: no price of TAXACQ's is
-- decided here, and nothing customer-facing reads this table.
--
-- Administrators read it (Admin > Competitors); nobody else, signed in or not. The rows are loaded
-- by an administrator from the research file kept outside this public repository
-- (out/research/competitors-<date>.csv), through admin_load_competitor_prices(jsonb).
--
-- Rollback: drop function public.admin_competitor_prices(); drop function public.admin_load_competitor_prices(jsonb);
--   drop table public.competitor_prices;

begin;

create table if not exists public.competitor_prices (
  id bigint generated always as identity primary key,
  checked_on date not null,
  competitor text not null,
  plan text not null default '',
  url text not null default '',
  price_monthly_usd text not null default '',
  price_annual_usd text not null default '',
  trial text not null default '',
  free_tier text not null default '',
  paywalled_features text not null default '',
  per_use_fees text not null default '',
  states_covered text not null default '',
  counties_claimed text not null default '',
  sale_types text not null default '',
  features text not null default '',
  alerts text not null default '',
  export text not null default '',
  map text not null default '',
  results_history text not null default '',
  valuation_or_comps text not null default '',
  title_lien_tools text not null default '',
  mobile_app text not null default '',
  data_source text not null default '',
  data_source_basis text not null default '',
  data_source_evidence_url text not null default '',
  update_frequency text not null default '',
  complaints text not null default '',
  praise text not null default '',
  source_urls text not null default '',
  created_at timestamptz not null default now(),
  unique (checked_on, competitor, plan)
);

alter table public.competitor_prices enable row level security;
revoke all on public.competitor_prices from public, anon, authenticated;
grant all on public.competitor_prices to service_role;

-- Read: administrators only.
create or replace function public.admin_competitor_prices()
returns setof public.competitor_prices
language plpgsql stable security definer set search_path = public as $$
begin
  if public.is_admin() is not true then
    raise exception 'admin_competitor_prices: administrators only' using errcode = '42501';
  end if;
  return query select * from public.competitor_prices order by checked_on desc, competitor, plan;
end $$;

-- Load: administrators only. Takes the research file's rows as a JSON array of objects whose keys
-- are the column names above (date_checked -> checked_on). A row for the same date, competitor and
-- plan is replaced, so loading the same file twice changes nothing.
create or replace function public.admin_load_competitor_prices(p_rows jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare r jsonb; n integer := 0;
begin
  if public.is_admin() is not true then
    raise exception 'admin_load_competitor_prices: administrators only' using errcode = '42501';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'admin_load_competitor_prices: an array of rows' using errcode = '22023';
  end if;
  for r in select * from jsonb_array_elements(p_rows) loop
    if coalesce(r->>'competitor', '') = '' or coalesce(r->>'date_checked', '') !~ '^\d{4}-\d{2}-\d{2}$' then continue; end if;
    insert into public.competitor_prices (checked_on, competitor, plan, url, price_monthly_usd, price_annual_usd, trial,
      free_tier, paywalled_features, per_use_fees, states_covered, counties_claimed, sale_types, features, alerts,
      export, map, results_history, valuation_or_comps, title_lien_tools, mobile_app, data_source, data_source_basis,
      data_source_evidence_url, update_frequency, complaints, praise, source_urls)
    values ((r->>'date_checked')::date, r->>'competitor', coalesce(r->>'plan', ''), coalesce(r->>'url', ''),
      coalesce(r->>'price_monthly_usd', ''), coalesce(r->>'price_annual_usd', ''), coalesce(r->>'trial', ''),
      coalesce(r->>'free_tier', ''), coalesce(r->>'paywalled_features', ''), coalesce(r->>'per_use_fees', ''),
      coalesce(r->>'states_covered', ''), coalesce(r->>'counties_claimed', ''), coalesce(r->>'sale_types', ''),
      coalesce(r->>'features', ''), coalesce(r->>'alerts', ''), coalesce(r->>'export', ''), coalesce(r->>'map', ''),
      coalesce(r->>'results_history', ''), coalesce(r->>'valuation_or_comps', ''), coalesce(r->>'title_lien_tools', ''),
      coalesce(r->>'mobile_app', ''), coalesce(r->>'data_source', ''), coalesce(r->>'data_source_basis', ''),
      coalesce(r->>'data_source_evidence_url', ''), coalesce(r->>'update_frequency', ''), coalesce(r->>'complaints', ''),
      coalesce(r->>'praise', ''), coalesce(r->>'source_urls', ''))
    on conflict (checked_on, competitor, plan) do update set
      url = excluded.url, price_monthly_usd = excluded.price_monthly_usd, price_annual_usd = excluded.price_annual_usd,
      trial = excluded.trial, free_tier = excluded.free_tier, paywalled_features = excluded.paywalled_features,
      per_use_fees = excluded.per_use_fees, states_covered = excluded.states_covered, counties_claimed = excluded.counties_claimed,
      sale_types = excluded.sale_types, features = excluded.features, alerts = excluded.alerts, export = excluded.export,
      map = excluded.map, results_history = excluded.results_history, valuation_or_comps = excluded.valuation_or_comps,
      title_lien_tools = excluded.title_lien_tools, mobile_app = excluded.mobile_app, data_source = excluded.data_source,
      data_source_basis = excluded.data_source_basis, data_source_evidence_url = excluded.data_source_evidence_url,
      update_frequency = excluded.update_frequency, complaints = excluded.complaints, praise = excluded.praise,
      source_urls = excluded.source_urls;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.admin_competitor_prices() from public, anon;
grant execute on function public.admin_competitor_prices() to authenticated;
revoke all on function public.admin_load_competitor_prices(jsonb) from public, anon;
grant execute on function public.admin_load_competitor_prices(jsonb) to authenticated;

commit;
