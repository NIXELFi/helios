-- Receipts of a request that is gone can be removed by who uploaded them.
--
-- Withdrawing removed the files first and then asked the server, which refuses
-- once an exec has looked: the request stood and its receipts were gone. The app
-- now withdraws first. By then finance.receipt_access finds no row and says no,
-- so the removal would quietly take nothing. The storage API reads before it
-- deletes, so both need a policy.
--
-- Rollback:
--   drop policy "receipts left over read" on storage.objects;
--   drop policy "receipts left over delete" on storage.objects;
--   drop function finance.receipt_left_over(text);

-- True when a receipt's reimbursement does not exist any more. A name of another
-- shape is never left over.
create or replace function finance.receipt_left_over(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select case when split_part(p_name, '/', 1) ~ '^[0-9]{1,18}$'
              then not exists (select 1 from finance.reimbursements r where r.id = split_part(p_name, '/', 1)::bigint)
              else false end;
$$;
revoke all on function finance.receipt_left_over(text) from public, anon;
grant execute on function finance.receipt_left_over(text) to authenticated;

drop policy if exists "receipts left over read" on storage.objects;
create policy "receipts left over read" on storage.objects for select to authenticated
  using (bucket_id = 'receipts' and owner_id = (select auth.uid())::text and finance.receipt_left_over(name));
drop policy if exists "receipts left over delete" on storage.objects;
create policy "receipts left over delete" on storage.objects for delete to authenticated
  using (bucket_id = 'receipts' and owner_id = (select auth.uid())::text and finance.receipt_left_over(name));
