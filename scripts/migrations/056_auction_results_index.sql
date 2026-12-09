-- 056: the app's auction-results read (2026-12-08).
--
-- Every app load reads the source-published results
-- (auction_event_observations where feed = 'closed', oldest first). Nothing
-- indexed that question: about 2,900 of 197,000 rows were found by reading the
-- whole table, and with the table not in memory the server cancelled it at its
-- 8 s limit (seen on iPhone and Android, 2026-12-08). The index holds the
-- columns the app selects, so the table itself need not be read.
--
-- The four read policies are the same rule, asked once per statement instead
-- of once per row - the form public.properties already uses. ALTER POLICY
-- keeps each policy's kind, command and role.
--
-- No data, column or grant changes. Rollback: drop the index; set each
-- policy's USING back to public.is_approved().
-- Building the index blocks writes to this one table for a few seconds: run it
-- when no harvest is running.

create index if not exists auction_event_observations_closed_idx
  on public.auction_event_observations (observed_at)
  include (event_id, raw_status, outcome, lifecycle, evidence_url, feed)
  where feed = 'closed';

alter policy "auction_event_observations: approved read" on public.auction_event_observations
  using ((select public.is_approved()));
alter policy "auction_events: approved read" on public.auction_events
  using ((select public.is_approved()));
alter policy "inventory_status_observations: approved read" on public.inventory_status_observations
  using ((select public.is_approved()));
alter policy "property_change_events: approved read" on public.property_change_events
  using ((select public.is_approved()));
