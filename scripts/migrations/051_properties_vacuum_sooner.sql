-- 051: clean up public.properties soon after each harvest (2026-12-07).
--
-- The counts migration 049 indexed were still cancelled at 8 s. Every harvest
-- rewrites most rows, and until a vacuum marks those pages visible an index-only
-- count re-reads each row: 43,213 heap fetches and 14.8 s for the Available count,
-- measured in production. The default waits for about 18,000 changed rows; this
-- waits for about 3,200. A table setting only: no data, column, policy or grant.
-- Rollback: alter table public.properties reset
--   (autovacuum_vacuum_scale_factor, autovacuum_vacuum_threshold);

alter table public.properties set (autovacuum_vacuum_scale_factor = 0.03, autovacuum_vacuum_threshold = 500);
