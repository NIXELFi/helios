-- Recording an order writes each part's share of its tax and shipping over the
-- one the estimate had. Undoing the order cleared the rest and kept that share.
-- The audit trail (purchasing.events) knows what was there before, also for
-- orders recorded before this.

-- undo_order() from 20261002000000; only the tax differs.
create or replace function purchasing.undo_order(p_ids uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_codes text;
begin
  if not pm.has_capability(auth.uid(), 'purchasing.order', null) then
    raise exception 'only execs undo orders' using errcode = '42501';
  end if;
  perform 1 from purchasing.items where id = any (p_ids) for update;
  select string_agg(code, ', ') into v_codes from purchasing.items
  where id = any (p_ids) and (finance_txn_id is not null or status not in ('ORDERED', 'BACKORDERED', 'SHIPPED', 'DELIVERED'));
  if v_codes is not null then
    raise exception 'only parts that are ordered and not yet received or matched to a charge can be undone: %', v_codes
      using errcode = '22023';
  end if;
  update purchasing.items i set
    tax_shipping_cents = case when t.item_id is null then i.tax_shipping_cents else t.was end,
    status = case when i.approved_at is not null then 'APPROVED' else 'READY' end,
    ready_at = coalesce(i.ready_at, now()),
    vendor_order_id = null, actual_total_cents = null, ordered_at = null, payment_method = '', paid_by = '',
    purchaser_id = null, carrier = '', tracking_number = '', tracking_status = '', est_delivery = null,
    shipped_at = null, delivered_at = null
  from purchasing.items x
  left join lateral (
    -- what the first change since the part was ordered wrote over
    select e.item_id, e.old_value::bigint as was
    from purchasing.events e
    where e.item_id = x.id and e.field = 'tax_shipping_cents'
      and e.at >= (select s.at from purchasing.events s
                   where s.item_id = x.id and s.field = 'status' and s.old_value in ('READY', 'APPROVED')
                     and s.new_value in ('ORDERED', 'BACKORDERED', 'SHIPPED', 'DELIVERED', 'RECEIVED', 'RECONCILED')
                   order by s.at desc, s.id desc limit 1)
    order by e.at, e.id limit 1
  ) t on true
  where x.id = any (p_ids) and i.id = x.id;
end; $$;

revoke all on function purchasing.undo_order(uuid[]) from public, anon;
grant execute on function purchasing.undo_order(uuid[]) to authenticated, service_role;
