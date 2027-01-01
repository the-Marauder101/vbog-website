-- cost_p looked at bills of the last 60 days, then the price lists, then gave up with 0: an ingredient last bought 61 days ago
-- became free, and food cost and slippage went quiet. Now the last bill it was bought on is the final fallback. Nothing that had a cost changes.
create or replace function cost_p(p_item uuid, p_date date default current_date) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(
    (select round(sum(l.amount_p)::numeric / nullif(sum(l.qty * l.factor), 0))::bigint
       from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
      where l.item_id = p_item and b.status in ('received','confirmed','history') and b.deleted_at is null
        and b.bill_date between p_date - 60 and p_date and l.qty > 0 and l.amount_p > 0),
    (select round(price_p / unit_factor(p_item, unit))::bigint from price_purchase
      where item_id = p_item and valid_from <= p_date order by (vendor_id is null), valid_from desc limit 1),
    (select round(price_p / (1 + coalesce(setting_num('godown_markup_pct'), 0) / 100))::bigint
       from price_transfer where item_id = p_item and party_id is null and valid_from <= p_date order by valid_from desc limit 1),
    (select round(l.amount_p::numeric / nullif(l.qty * l.factor, 0))::bigint
       from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
      where l.item_id = p_item and b.status in ('received','confirmed','history') and b.deleted_at is null
        and b.bill_date < p_date and l.qty > 0 and l.amount_p > 0 and l.factor > 0 order by b.bill_date desc, b.created_at desc limit 1),
    0)
$$;
