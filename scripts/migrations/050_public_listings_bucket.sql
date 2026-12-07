-- 050: the bucket behind the signed-out listings page (2026-12-07).
--
-- scripts/publish_public_listings.py writes ONE file here, v1.json: a small
-- sample of customer-visible listings per state (taxacq.com/listings/). The
-- bucket is public to read. It gets no storage policy, so only the service
-- role can write. No table, policy or grant on public.* changes: an anonymous
-- visitor still cannot read public.properties.
-- Rollback: delete v1.json, then the bucket.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('public-listings', 'public-listings', true, 1048576, array['application/json'])
on conflict (id) do nothing;
