-- Clearing a part's price or quantity left the old total standing, so a part
-- with no price still counted against its budget. The total goes with the price
-- it came from. The app follows the same rule (withTotal in partCells.ts), and
-- both are held to tests/price-total.fixture.json.

-- update_item() from 20261003000000; only the estimate block differs.
create or replace function purchasing.update_item(p_id uuid, p_patch jsonb)
returns purchasing.items language plpgsql security definer set search_path = '' as $$
declare
  v_item purchasing.items; v_old purchasing.items; v_exec boolean := purchasing.is_exec(); k text;
  v_requester_fields text[] := array['title', 'priority', 'justification', 'needed_by', 'vendor',
    'product_url', 'part_number', 'quantity', 'unit_price_cents', 'tax_shipping_cents',
    'total_estimate_cents', 'notes', 'helios_ref', 'funding_source'];
  v_buyer_fields text[] := array['vendor_order_id', 'actual_total_cents', 'carrier', 'tracking_number',
    'est_delivery', 'payment_method', 'paid_by', 'ordered_at'];
begin
  if auth.uid() is null then raise exception 'authentication required' using errcode = '42501'; end if;
  select * into v_item from purchasing.items where id = p_id for update;
  if not found then raise exception 'no such item' using errcode = 'P0002'; end if;
  v_old := v_item;
  -- checked before looking at the patch, so an empty one can't read an item
  if not (v_exec or purchasing.can_request_item(p_id)) then
    raise exception 'you can only edit items for your own subteam' using errcode = '42501';
  end if;
  if jsonb_typeof(p_patch) <> 'object' then raise exception 'nothing to change' using errcode = '22023'; end if;
  perform purchasing.check_amounts(p_patch);
  for k in select jsonb_object_keys(p_patch) loop
    if not (k = any (v_requester_fields) or k = any (v_buyer_fields)) then
      raise exception 'field % cannot be edited', k using errcode = '22023';
    end if;
    if not v_exec then
      if k = any (v_buyer_fields) then
        raise exception 'only execs can set %', k using errcode = '42501';
      end if;
      if not purchasing.can_request_item(p_id) then
        raise exception 'you can only edit items for your own subteam' using errcode = '42501';
      end if;
      if v_item.status not in ('PLANNED', 'READY') then
        raise exception 'only execs can edit an item once it is approved' using errcode = '42501';
      end if;
    end if;
  end loop;

  update purchasing.items set
    title                = case when p_patch ? 'title' then left(btrim(p_patch ->> 'title'), 200) else title end,
    priority             = case when p_patch ? 'priority' then p_patch ->> 'priority' else priority end,
    justification        = case when p_patch ? 'justification' then coalesce(p_patch ->> 'justification', '') else justification end,
    needed_by            = case when p_patch ? 'needed_by' then nullif(p_patch ->> 'needed_by', '')::date else needed_by end,
    vendor               = case when p_patch ? 'vendor' then nullif(btrim(p_patch ->> 'vendor'), '') else vendor end,
    product_url          = case when p_patch ? 'product_url' then coalesce(p_patch ->> 'product_url', '') else product_url end,
    part_number          = case when p_patch ? 'part_number' then coalesce(p_patch ->> 'part_number', '') else part_number end,
    quantity             = case when p_patch ? 'quantity' then nullif(p_patch ->> 'quantity', '')::numeric else quantity end,
    unit_price_cents     = case when p_patch ? 'unit_price_cents' then nullif(p_patch ->> 'unit_price_cents', '')::bigint else unit_price_cents end,
    tax_shipping_cents   = case when p_patch ? 'tax_shipping_cents' then nullif(p_patch ->> 'tax_shipping_cents', '')::bigint else tax_shipping_cents end,
    total_estimate_cents = case when p_patch ? 'total_estimate_cents' then nullif(p_patch ->> 'total_estimate_cents', '')::bigint else total_estimate_cents end,
    notes                = case when p_patch ? 'notes' then coalesce(p_patch ->> 'notes', '') else notes end,
    helios_ref           = case when p_patch ? 'helios_ref' then coalesce(p_patch ->> 'helios_ref', '') else helios_ref end,
    funding_source       = case when p_patch ? 'funding_source' then left(btrim(coalesce(p_patch ->> 'funding_source', '')), 100) else funding_source end,
    vendor_order_id      = case when p_patch ? 'vendor_order_id' then nullif(p_patch ->> 'vendor_order_id', '') else vendor_order_id end,
    actual_total_cents   = case when p_patch ? 'actual_total_cents' then nullif(p_patch ->> 'actual_total_cents', '')::bigint else actual_total_cents end,
    carrier              = case when p_patch ? 'carrier' then coalesce(p_patch ->> 'carrier', '') else carrier end,
    tracking_number      = case when p_patch ? 'tracking_number' then coalesce(p_patch ->> 'tracking_number', '') else tracking_number end,
    est_delivery         = case when p_patch ? 'est_delivery' then nullif(p_patch ->> 'est_delivery', '')::date else est_delivery end,
    payment_method       = case when p_patch ? 'payment_method' then coalesce(p_patch ->> 'payment_method', '') else payment_method end,
    paid_by              = case when p_patch ? 'paid_by' then coalesce(p_patch ->> 'paid_by', '') else paid_by end,
    ordered_at           = case when p_patch ? 'ordered_at' then nullif(p_patch ->> 'ordered_at', '')::date else ordered_at end
  where id = p_id
  returning * into v_item;

  -- Keep the estimate in step with quantity x unit price unless it was set
  -- directly. Without both there is nothing to work it out from: an estimate
  -- that came from them goes, one typed or quoted by hand stays.
  if (p_patch ? 'quantity' or p_patch ? 'unit_price_cents' or p_patch ? 'tax_shipping_cents')
     and not p_patch ? 'total_estimate_cents' then
    if v_item.quantity is not null and v_item.unit_price_cents is not null then
      update purchasing.items
         set total_estimate_cents = round(v_item.quantity * v_item.unit_price_cents)::bigint + coalesce(v_item.tax_shipping_cents, 0)
       where id = p_id returning * into v_item;
    elsif v_old.quantity is not null and v_old.unit_price_cents is not null
       and v_old.total_estimate_cents = round(v_old.quantity * v_old.unit_price_cents)::bigint + coalesce(v_old.tax_shipping_cents, 0) then
      update purchasing.items set total_estimate_cents = null where id = p_id returning * into v_item;
    end if;
  end if;

  -- Approvals are for what was asked. If what is being bought or what it
  -- costs changes while it waits, earlier approvals no longer count.
  if v_old.status = 'READY' and (
       v_item.title is distinct from v_old.title or v_item.vendor is distinct from v_old.vendor
    or v_item.product_url is distinct from v_old.product_url or v_item.part_number is distinct from v_old.part_number
    or v_item.quantity is distinct from v_old.quantity or v_item.unit_price_cents is distinct from v_old.unit_price_cents
    or v_item.tax_shipping_cents is distinct from v_old.tax_shipping_cents
    or v_item.total_estimate_cents is distinct from v_old.total_estimate_cents
    or v_item.actual_total_cents is distinct from v_old.actual_total_cents) then
    delete from purchasing.approvals where item_id = p_id;
    if found then
      insert into purchasing.events (actor_id, item_id, field, new_value)
      values (auth.uid(), p_id, 'approval', 'reset: the item changed while waiting for approval');
    end if;
  end if;
  return v_item;
end; $$;

revoke all on function purchasing.update_item(uuid, jsonb) from public, anon;
grant execute on function purchasing.update_item(uuid, jsonb) to authenticated, service_role;
