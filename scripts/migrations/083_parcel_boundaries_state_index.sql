-- 083_parcel_boundaries_state_index.sql (applied 2026-12-30)
-- Cards read the ids of a state's outlined properties from parcel_boundaries
-- (app.js fetchBoundaryIds, eq state, order property_id, 1,000 a page). With no
-- index on state, one Michigan page scanned the primary key and the wide rows
-- (6.7 s as postgres) and the signed-in read hit the 8 s limit (57014), so cards
-- showed no outlines. This index answers it from the index alone (0.25 s).
-- Additive; no data changes. Reversible: drop index parcel_boundaries_state_pid_idx.
create index if not exists parcel_boundaries_state_pid_idx on public.parcel_boundaries (state, property_id) include (source_id);
