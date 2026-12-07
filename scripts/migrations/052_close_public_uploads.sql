-- 052: nobody can upload to the unused tax-auction-documents bucket (2026-12-07).
--
-- Two policies let anyone, signed in or not, add or overwrite files in this public
-- Storage bucket. It was empty and no code has ever used it. Only the two write
-- policies go; the bucket and its read policy stay.
-- Rollback (re-opens public uploads):
--   create policy "Allow Public Uploads" on storage.objects for insert to public
--     with check (bucket_id = 'tax-auction-documents');
--   create policy "Allow Public Updates" on storage.objects for update to public
--     using (bucket_id = 'tax-auction-documents');

drop policy if exists "Allow Public Uploads" on storage.objects;
drop policy if exists "Allow Public Updates" on storage.objects;
