-- Profile pictures are public display assets, but each user may only upload
-- or delete objects inside their own UUID folder.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'driftpost-avatars',
  'driftpost-avatars',
  true,
  3145728,
  array['image/jpeg', 'image/png', 'image/webp', 'image/avif']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

create policy "users upload own Driftpost avatar"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'driftpost-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);

create policy "users delete own Driftpost avatar"
on storage.objects for delete to authenticated
using (
  bucket_id = 'driftpost-avatars'
  and (storage.foldername(name))[1] = (select auth.uid()::text)
);
