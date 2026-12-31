-- 084_properties_list_covering_index.sql (applied 2026-12-30)
-- get_properties_list pages a state ordered by county, case_no, id with
-- "(p_ledger_type is null or ledger_type = ...)" and the same for status. Its
-- generic plan used properties_state_county_case_id_idx but fetched every row to
-- test ledger_type / status: one deep Michigan page took 10-28 s (HTTP 500 on
-- the live site). Carrying both columns in the index makes it index-only
-- (2.4 s for the deepest page). Additive; no data changes.
-- Reversible: drop index properties_state_county_case_id_cov_idx.
create index if not exists properties_state_county_case_id_cov_idx on public.properties (state, county, case_no, id) include (ledger_type, status);
