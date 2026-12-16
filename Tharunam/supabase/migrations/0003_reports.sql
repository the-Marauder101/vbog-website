-- Tharunam Ops: what the owner sees (PRD M6, M7, M8). Views run with the caller's rights (security_invoker),
-- so a shop user only ever sees their own shop.

-- ---------- expected use from sales × recipes ----------
create view expected_use with (security_invoker = true) as
with sold as (
  select o.location_id, o.business_date, s.menu_item_id, sum(s.qty) qty
    from sales_lines s join sales_orders o on o.id = s.order_id
   where not o.cancelled and s.menu_item_id is not null
   group by 1, 2, 3)
select sold.location_id, sold.business_date, r.item_id, sum(sold.qty * r.qty_base) qty_base
  from sold cross join lateral recipe_explode(sold.menu_item_id, sold.business_date) r
 group by 1, 2, 3;

-- ---------- stock ----------
create view count_points with (security_invoker = true) as
select distinct on (c.location_id, l.item_id, c.business_date)
       c.location_id, l.item_id, c.business_date, l.qty, c.kind
  from stock_counts c join stock_count_lines l on l.count_id = c.id
 where c.kind <> 'spot_check'
 order by c.location_id, l.item_id, c.business_date, c.submitted_at desc;

create view stock_on_hand with (security_invoker = true) as
with last as (
  select distinct on (location_id, item_id) location_id, item_id, business_date, qty
    from count_points order by location_id, item_id, business_date desc)
select k.location_id, k.item_id, last.business_date last_count_date, last.qty last_count_qty,
       coalesce(last.qty, 0) + coalesce((select sum(m.qty_base) from stock_moves m where m.location_id = k.location_id and m.item_id = k.item_id
                                          and m.business_date > coalesce(last.business_date, '1900-01-01')), 0) qty_base
  from (select distinct location_id, item_id from stock_moves union select location_id, item_id from count_points) k
  left join last on last.location_id = k.location_id and last.item_id = k.item_id;

-- ---------- slippage: between two counts of an item, actual use vs what sales say should have been used ----------
create view slippage with (security_invoker = true) as
with p as (
  select cp.*, lag(cp.business_date) over w prev_date, lag(cp.qty) over w prev_qty
    from count_points cp window w as (partition by cp.location_id, cp.item_id order by cp.business_date))
select p.location_id, p.item_id, p.prev_date from_date, p.business_date to_date, p.prev_qty open_qty, p.qty close_qty,
       coalesce(mv.in_qty, 0) in_qty, coalesce(mv.out_qty, 0) out_qty, coalesce(mv.wastage_qty, 0) wastage_qty,
       p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty actual_use,
       coalesce(ex.qty, 0) expected_use,
       p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0) - coalesce(mv.wastage_qty, 0) unexplained_qty,
       cost_p(p.item_id, p.business_date) unit_cost_p,
       round((p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0) - coalesce(mv.wastage_qty, 0))
             * cost_p(p.item_id, p.business_date))::bigint unexplained_p,
       round(coalesce(mv.wastage_qty, 0) * cost_p(p.item_id, p.business_date))::bigint wastage_p,
       case when coalesce(ex.qty, 0) > 0
            then round((p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0)) / ex.qty * 100, 1) end slip_pct,
       ex.qty is null and exists (select 1 from recipe_lines rl where rl.item_id = p.item_id) no_sales_data
  from p
  left join lateral (
    select sum(m.qty_base) filter (where m.kind in ('purchase','transfer_in','production_in','opening','correction') and m.qty_base > 0) in_qty,
           -sum(m.qty_base) filter (where m.kind in ('transfer_out','staff_issue','production_out') or (m.kind = 'correction' and m.qty_base < 0)) out_qty,
           -sum(m.qty_base) filter (where m.kind = 'wastage') wastage_qty
      from stock_moves m where m.location_id = p.location_id and m.item_id = p.item_id
       and m.business_date > p.prev_date and m.business_date <= p.business_date) mv on true
  left join lateral (
    select sum(e.qty_base) qty from expected_use e where e.location_id = p.location_id and e.item_id = p.item_id
       and e.business_date > p.prev_date and e.business_date <= p.business_date) ex on true
 where p.prev_date is not null;

-- ---------- money per shop per day ----------
create or replace function food_cats() returns text[] language sql immutable as $$
  select array['beverage_raw','food','bakery','dairy','produce','spices','provisions']
$$;

create view location_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(gross_p) gross_p, sum(discount_p) disc_p, sum(tax_p) tax_p, count(*) orders
    from sales_orders where not cancelled group by 1, 2),
sales as (
  select coalesce(s.location_id, t.location_id) location_id, coalesce(s.business_date, t.business_date) business_date,
         coalesce(s.gross_p, t.gross_p) gross_p, coalesce(s.gross_p - s.disc_p, t.net_p) net_p, coalesce(s.tax_p, t.tax_p) tax_p,
         coalesce(s.orders, 0) orders
    from s full join sales_day_totals t on t.location_id = s.location_id and t.business_date = s.business_date),
mv as (
  select m.location_id, m.business_date,
    sum(m.cost_p) filter (where m.kind in ('purchase','transfer_in','production_in') and i.category = any (food_cats())) food_in_p,
    -sum(m.cost_p) filter (where m.kind = 'staff_issue' and i.category = any (food_cats())) staff_issue_food_p,
    -sum(m.cost_p) filter (where m.kind = 'staff_issue' and not (i.category = any (food_cats())) and i.category <> 'staff_food') staff_issue_other_p,
    sum(m.cost_p) filter (where m.kind in ('purchase','transfer_in') and i.category = 'staff_food') staff_food_in_p,
    sum(m.cost_p) filter (where m.kind in ('purchase','transfer_in') and i.category in ('disposables','packaging')) disposables_in_p,
    sum(m.cost_p) filter (where m.kind in ('purchase','transfer_in') and i.category in ('housekeeping','hygiene','equipment','serveware','other')) consumables_in_p,
    -sum(m.cost_p) filter (where m.kind = 'wastage') wastage_p,
    sum(round(m.qty_base * (tl.price_p - tl.cost_p))) filter (where m.kind = 'transfer_in') godown_markup_p
  from stock_moves m join items i on i.id = m.item_id left join transfer_lines tl on tl.id = m.transfer_line_id
  where m.kind <> 'transfer_out'
  group by 1, 2)
select k.location_id, k.business_date,
       coalesce(sales.gross_p, 0) gross_p, coalesce(sales.net_p, 0) net_p, coalesce(sales.tax_p, 0) tax_p, coalesce(sales.orders, 0) orders,
       coalesce(mv.food_in_p, 0) - coalesce(mv.staff_issue_food_p, 0) food_cost_p,
       coalesce(mv.disposables_in_p, 0) - coalesce(mv.staff_issue_other_p, 0) disposables_p, coalesce(mv.consumables_in_p, 0) consumables_p,
       coalesce(mv.staff_food_in_p, 0) + coalesce(mv.staff_issue_food_p, 0) + coalesce(mv.staff_issue_other_p, 0) staff_food_p,
       coalesce(mv.wastage_p, 0) wastage_p, coalesce(mv.godown_markup_p, 0) godown_markup_p
  from (select location_id, business_date from sales union select location_id, business_date from mv) k
  left join sales on sales.location_id = k.location_id and sales.business_date = k.business_date
  left join mv on mv.location_id = k.location_id and mv.business_date = k.business_date;

-- ---------- vendor dues by cycle, net of open claims ----------
create view bill_totals with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.location_id, b.bill_date, b.bill_no, b.status,
       coalesce(b.printed_total_p, (select sum(amount_p) from purchase_bill_lines l where l.bill_id = b.id) + b.tax_total_p + b.delivery_p + b.round_off_p, 0) total_p,
       b.bill_date + cycle_days(v) due_date
  from purchase_bills b join vendors v on v.id = b.vendor_id
 where b.deleted_at is null and b.status in ('received','confirmed') and not v.is_internal;

create view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(bt.billed_p, 0) billed_p,
       coalesce(pay.paid_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(bt.billed_p, 0) - coalesce(pay.paid_p, 0) balance_p,
       coalesce(bt.billed_p, 0) - coalesce(pay.paid_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due
  from vendors v
  left join (select vendor_id, sum(total_p) billed_p,
                    sum(total_p) filter (where due_date < current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) overdue_p,
                    sum(total_p) filter (where due_date between current_date and current_date + 7 and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) due_7d_p,
                    min(bill_date) filter (where not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) oldest_unpaid,
                    min(due_date) filter (where due_date >= current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) next_due
               from bill_totals group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(amount_p) paid_p from payments where deleted_at is null group by 1) pay on pay.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

-- statement mismatches: what the vendor says we owe vs what our bills and payments say
create view statement_check with (security_invoker = true) as
select s.id, s.vendor_id, v.name vendor, s.account, s.as_of, s.closing_p stated_p,
       coalesce((select sum(total_p) from bill_totals b where b.vendor_id = s.vendor_id and b.bill_date <= s.as_of), 0)
       - coalesce((select sum(amount_p) from payments p where p.vendor_id = s.vendor_id and p.paid_on <= s.as_of and p.deleted_at is null), 0) ours_p,
       s.source
  from vendor_statements s join vendors v on v.id = s.vendor_id;

-- ---------- prices ----------
create view price_history with (security_invoker = true) as
select b.vendor_id, l.item_id, b.bill_date, b.location_id, round(l.rate_p / nullif(l.factor, 0))::bigint rate_base_p, l.unit, b.id bill_id, b.bill_no
  from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
 where b.deleted_at is null and b.status <> 'void' and l.item_id is not null and l.rate_p > 0 and b.bill_date is not null;

create view price_drift with (security_invoker = true) as
with h as (select *, row_number() over (partition by vendor_id, item_id order by bill_date desc) rn from price_history)
select h.vendor_id, h.item_id, max(h.rate_base_p) filter (where rn = 1) last_p, max(h.bill_date) filter (where rn = 1) last_date,
       max(h.rate_base_p) filter (where rn = 2) prev_p, min(h.rate_base_p) min_p, max(h.rate_base_p) max_p, count(*) bills,
       round((max(h.rate_base_p) - min(h.rate_base_p))::numeric / nullif(min(h.rate_base_p), 0) * 100, 1) spread_pct
  from h group by 1, 2;

create view transfer_price_conflicts with (security_invoker = true) as
select t.transfer_date, tl.item_id, array_agg(distinct tl.price_p order by tl.price_p) prices, count(distinct t.id) transfers
  from transfer_lines tl join transfers t on t.id = tl.transfer_id
 where t.deleted_at is null and tl.qty > 0
 group by 1, 2 having count(distinct tl.price_p) > 1;

-- ---------- vendor scorecard ----------
create view vendor_scorecard with (security_invoker = true) as
select v.id vendor_id, v.name,
       count(distinct b.id) bills,
       count(distinct b.id) filter (where 'TOTAL_MISMATCH' = any (b.flags)) total_mismatches,
       count(distinct b.id) filter (where 'LIKELY_KEYING_ERROR' = any (b.flags) or 'LINE_MATH' = any (b.flags)) keying_errors,
       count(distinct b.id) filter (where 'RATE_DRIFT' = any (b.flags)) price_changes,
       count(distinct b.id) filter (where 'HAND_MARKED_SHORT' = any (b.flags) or exists (select 1 from claims c join purchase_bill_lines l on l.id = c.bill_line_id where l.bill_id = b.id)) short_bills,
       coalesce((select sum(value_p) from claims c where c.vendor_id = v.id), 0) claims_p,
       coalesce((select sum(value_p) from claims c where c.vendor_id = v.id and c.status = 'credited'), 0) recovered_p
  from vendors v left join purchase_bills b on b.vendor_id = v.id and b.deleted_at is null and b.status <> 'void'
 group by v.id, v.name;
-- What the shop should have of an item right now: last count + everything that moved since − what sales used since.
create or replace function expected_stock(p_location uuid, p_item uuid, p_date date) returns numeric language sql stable as $$
  with last as (
    select c.business_date, l.qty from stock_counts c join stock_count_lines l on l.count_id = c.id
     where c.location_id = p_location and l.item_id = p_item and c.business_date < p_date and c.kind <> 'spot_check'
     order by c.business_date desc, c.submitted_at desc limit 1)
  select (select qty from last)
       + coalesce((select sum(qty_base) from stock_moves m where m.location_id = p_location and m.item_id = p_item
                     and m.business_date > coalesce((select business_date from last), '1900-01-01') and m.business_date <= p_date), 0)
       - coalesce((select sum(e.qty_base) from expected_use e where e.location_id = p_location and e.item_id = p_item
                     and e.business_date > coalesce((select business_date from last), '1900-01-01') and e.business_date <= p_date), 0)
$$;

-- Before submitting: which entries are far from what was expected (ask for a recount, keep both numbers)
create or replace function count_check(p_location uuid, p_lines jsonb, p_date date default null)
returns table (item_id uuid, entered numeric, expected numeric) language sql stable security definer set search_path = public as $$
  select (x ->> 'item_id')::uuid, (x ->> 'qty')::numeric, round(expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))), 3)
    from jsonb_array_elements(p_lines) x
   where can_see_location(p_location)
     and expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))) is not null
     and abs((x ->> 'qty')::numeric - expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))))
         > greatest(0.5, abs(expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location)))) * coalesce(setting_num('recount_pct'), 25) / 100)
$$;

