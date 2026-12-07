-- 049: indexes for the admin page's reads of public.properties (2026-12-07).
--
-- The admin Overview counts the live rows of each ledger, and Needs attention
-- looks up which counties carry a dead link. public.properties had no index for
-- either question, so each one scanned the whole table (about 13 s measured,
-- 91,250 rows) and was cancelled by the server's 8 s statement limit: the page
-- printed "not available" and "this list may be missing items".
--
-- No data, column, policy or grant changes. Rollback: drop the five indexes.
-- last_seen_at is deliberately NOT indexed: it is rewritten by every harvest,
-- and indexing it would make each of those writes update every index.
-- Building them blocks writes to the table for about a minute: run it when no
-- harvest is running.

create index if not exists properties_ledger_status_idx
  on public.properties (ledger_type, status);

create index if not exists properties_live_url_auction_idx
  on public.properties (url_auction)
  where url_auction is not null and status in ('active', 'available');

create index if not exists properties_live_document_url_idx
  on public.properties (document_url)
  where document_url is not null and status in ('active', 'available');

create index if not exists properties_live_list_url_idx
  on public.properties (list_url)
  where list_url is not null and status in ('active', 'available');

create index if not exists properties_live_purchase_url_idx
  on public.properties (purchase_url)
  where purchase_url is not null and status in ('active', 'available');
