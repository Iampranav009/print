-- SEC-07: Enforce server-side size and MIME restrictions on the private 'documents' bucket.
update storage.buckets
set
  file_size_limit = 52428800, -- 50 MiB
  allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png']
where id = 'documents';
