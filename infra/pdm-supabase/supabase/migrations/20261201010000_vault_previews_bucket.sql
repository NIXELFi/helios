-- Pictures cut out of stored SolidWorks versions by the edge function
-- vault-preview. Private, and with no policy on purpose: only the function
-- (service role) reads and writes it, after checking the caller against pdm RLS.
--
-- Applied 2026-11-30. Additive. Without it Helios shows the kind tile, as before.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('vault-previews', 'vault-previews', false, 8388608, array['image/png'])
on conflict (id) do nothing;
