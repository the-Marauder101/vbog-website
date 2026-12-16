-- Tharunam Ops: owner dashboard, alerts and the generated P&L (PRD M7). Functions run with the caller's rights.

-- Shops worst first for one business day
create or replace function shop_board(p_date date default null)
returns table (location_id uuid, name text, zone text, brand text, site text,
               net_p bigint, orders bigint, net_7d_p bigint, food_7d_p bigint, food_pct_7d numeric, disposables_pct_7d numeric,
               slippage_p bigint, slippage_items int, count_status text, open_claims_p bigint, last_sale_at timestamptz,
               petpooja_live boolean)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  select l.id, l.name, z.name, b.name, l.site,
         coalesce((select sum(net_p) from location_day x where x.location_id = l.id and x.business_date = (select d from d)), 0)::bigint,
         coalesce((select sum(orders) from location_day x where x.location_id = l.id and x.business_date = (select d from d)), 0)::bigint,
         s7.net, s7.food,
         round(s7.food::numeric / nullif(s7.net, 0) * 100, 1),
         round(s7.disp::numeric / nullif(s7.net, 0) * 100, 1),
         coalesce(sl.v, 0)::bigint, coalesce(sl.n, 0)::int,
         case when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full') and not c.late) then 'done'
              when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full')) then 'late'
              when not exists (select 1 from count_lists cl where cl.location_id = l.id) then 'no list'
              else 'missing' end,
         coalesce((select sum(value_p) from claims c where c.location_id = l.id and c.status in ('open','sent')), 0)::bigint,
         (select max(ordered_at) from sales_orders o where o.location_id = l.id),
         l.petpooja_rest_id is not null or exists (select 1 from sales_orders o where o.location_id = l.id and o.source = 'petpooja_push')
    from locations l
    left join zones z on z.id = l.zone_id left join brands b on b.id = l.brand_id
    left join lateral (select sum(net_p)::bigint net, sum(food_cost_p)::bigint food, sum(disposables_p)::bigint disp from location_day x
                        where x.location_id = l.id and x.business_date between (select d from d) - 6 and (select d from d)) s7 on true
    left join lateral (select sum(unexplained_p) v, count(*) filter (where unexplained_p > 0) n from slippage s
                        where s.location_id = l.id and s.to_date = (select d from d)) sl on true
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by round(s7.food::numeric / nullif(s7.net, 0) * 100, 1) desc nulls last, coalesce(sl.v, 0) desc
$$;

-- "Needs you today"
create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  -- night counts missing
  select 1, 'count_missing', l.id, l.name || ': no night count for ' || to_char((select d from d), 'DD Mon'), null
    from locations l where l.type = 'shop' and l.active and exists (select 1 from count_lists cl where cl.location_id = l.id)
     and not exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full'))
  union all
  -- transfers not confirmed by the shop after a day
  select 1, 'transfer_unconfirmed', p.location_id, 'Transfer ' || coalesce(t.transfer_no, '') || ' to ' || p.name || ' not confirmed since ' || to_char(t.transfer_date, 'DD Mon'), t.id::text
    from transfers t join parties p on p.id = t.party_id where t.status = 'dispatched' and t.transfer_date < (select d from d)
  union all
  -- claims open too long
  select 2, 'claim_stale', c.location_id, 'Claim ' || coalesce(v.name, 'godown') || ' · ' || coalesce(i.name, '') || ' open ' || (current_date - c.raised_at::date) || ' days', c.id::text
    from claims c left join vendors v on v.id = c.vendor_id left join items i on i.id = c.item_id
   where c.status = 'open' and c.raised_at < now() - make_interval(hours => coalesce(setting_num('claim_sla_hours'), 48)::int)
  union all
  -- bills waiting for review with serious flags
  select 2, 'bill_flagged', b.location_id, coalesce(v.name, b.vendor_text, 'Bill') || ' ' || coalesce(b.bill_no, '') || ': ' || array_to_string(b.flags, ', '), b.id::text
    from purchase_bills b left join vendors v on v.id = b.vendor_id
   where b.status in ('draft','received') and b.deleted_at is null
     and b.flags && array['TOTAL_MISMATCH','LIKELY_KEYING_ERROR','DUPLICATE','ENTITY_NOT_APPROVED','DATE_OUT_OF_SEQUENCE','LINE_MATH']
  union all
  -- the same item at two transfer prices on one day (should be impossible)
  select 2, 'transfer_price_conflict', null, i.name || ' sent at ' || array_to_string(array(select '₹' || (x / 100.0)::text from unnest(c.prices) x), ' and ') || ' on ' || to_char(c.transfer_date, 'DD Mon'), null
    from transfer_price_conflicts c join items i on i.id = c.item_id where c.transfer_date >= (select d from d) - 7
  union all
  -- vendor statement does not match our books
  select 2, 'statement_mismatch', null, s.vendor || coalesce(' (' || s.account || ')', '') || ': says ₹' || (s.stated_p / 100) || ', our books ₹' || (s.ours_p / 100), s.id::text
    from statement_check s where abs(s.stated_p - s.ours_p) > 100000 and s.as_of >= (select d from d) - 30
  union all
  -- a shop traded but no bill or delivery was captured
  select 3, 'no_bills', l.id, l.name || ': sales but no deliveries captured on ' || to_char((select d from d), 'DD Mon'), null
    from locations l where l.type = 'shop' and l.active
     and exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = (select d from d))
     and not exists (select 1 from receipts r where r.location_id = l.id and r.business_date = (select d from d))
  union all
  -- sales lines Petpooja sent that no menu item matches (no recipe = no expected use)
  select 3, 'unmapped_sales', o.location_id, count(distinct s.name) || ' Petpooja items not linked to the menu at ' || l.name, null
    from sales_lines s join sales_orders o on o.id = s.order_id join locations l on l.id = o.location_id
   where s.menu_item_id is null and o.business_date >= (select d from d) - 7
   group by o.location_id, l.name
  union all
  -- slippage over tolerance
  select 2, 'slippage', s.location_id, l.name || ': ' || i.name || ' ' || round(s.unexplained_qty, 2) || ' ' || i.base_unit || ' unexplained (₹' || round(s.unexplained_p / 100.0) || ')', null
    from slippage s join locations l on l.id = s.location_id join items i on i.id = s.item_id
   where s.to_date = (select d from d) and s.unexplained_p > 0 and coalesce(abs(s.slip_pct), 100) > coalesce(setting_num('slippage_tolerance_pct'), 3)
  order by 1, 2
$$;

-- Generated P&L for one month: from captured data only, no typed plugs (PRD M7.5)
create or replace function pnl(p_month date)
returns table (location_id uuid, name text, zone text, brand text, site text, basis text,
               gross_p bigint, tax_p bigint, net_p bigint,
               food_p bigint, stock_change_p bigint, disposables_p bigint, consumables_p bigint, wastage_p bigint, staff_food_p bigint, godown_markup_p bigint,
               rent_p bigint, eb_p bigint, water_p bigint, cam_p bigint, salary_p bigint, petty_cash_p bigint, other_exp_p bigint, royalty_p bigint,
               profit_p bigint, food_pct numeric, margin_pct numeric)
language sql stable security invoker set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month - 1 day')::date m1),
  shops as (select l.* from locations l where l.type = 'shop' and can_see_location(l.id)),
  ld as (select x.location_id, sum(gross_p) gross_p, sum(tax_p) tax_p, sum(net_p) net_p, sum(food_cost_p) food_p, sum(disposables_p) disp_p,
                sum(consumables_p) cons_p, sum(wastage_p) wastage_p, sum(staff_food_p) staff_p, sum(godown_markup_p) markup_p
           from location_day x, m where x.business_date between m.m0 and m.m1 group by 1),
  site_sales as (select s.site, sum(ld.net_p) net_p, count(*) n from shops s left join ld on ld.location_id = s.id where s.site is not null group by 1),
  -- full counts at both ends of the month turn "bought" into "used"
  stockv as (
    select s.id location_id,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown','opening') and c.business_date between m.m0 - 7 and m.m0)) open_v,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown') and c.business_date between m.m1 - 7 and m.m1)) close_v
    from shops s),
  ex as (
    select s.id location_id, e.type,
      sum(case when e.location_id = s.id then e.amount_p
               when e.site = s.site and e.allocation = 'sales_share' then round(e.amount_p * coalesce(ld.net_p, 0)::numeric / nullif(ss.net_p, 0))
               when e.site = s.site then round(e.amount_p::numeric / nullif(ss.n, 0)) end)::bigint amt
      from shops s join expenses e on (e.location_id = s.id or e.site = s.site) and e.month = (select m0 from m)
      left join ld on ld.location_id = s.id left join site_sales ss on ss.site = s.site
     group by 1, 2)
  select s.id, s.name, z.name, b.name, s.site,
         case when sv.open_v is not null and sv.close_v is not null then 'counted' else 'receipts' end,
         coalesce(ld.gross_p, 0)::bigint, coalesce(ld.tax_p, 0)::bigint, coalesce(ld.net_p, 0)::bigint,
         coalesce(ld.food_p, 0)::bigint,
         coalesce(round(sv.open_v - sv.close_v), 0)::bigint,
         coalesce(ld.disp_p, 0)::bigint, coalesce(ld.cons_p, 0)::bigint, coalesce(ld.wastage_p, 0)::bigint, coalesce(ld.staff_p, 0)::bigint, coalesce(ld.markup_p, 0)::bigint,
         coalesce((select amt from ex where ex.location_id = s.id and type = 'rent'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'eb'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'water'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'cam'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'salary'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'petty_cash'), 0),
         coalesce((select sum(amt) from ex where ex.location_id = s.id and type in ('gas','maintenance','other')), 0)::bigint,
         round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)::bigint,
         -- profit = net sales − everything consumed − expenses − royalty (godown markup is internal: shown, not deducted twice)
         (coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(round(sv.open_v - sv.close_v), 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0)
          - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end))::bigint,
         round((coalesce(ld.food_p, 0) + coalesce(sv.open_v - sv.close_v, 0)) / nullif(ld.net_p, 0) * 100, 1),
         round((coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(sv.open_v - sv.close_v, 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0) - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)
          / nullif(ld.net_p, 0) * 100, 1)
    from shops s left join zones z on z.id = s.zone_id left join brands b on b.id = s.brand_id
    left join ld on ld.location_id = s.id left join stockv sv on sv.location_id = s.id
   order by z.name, s.site nulls last, s.name
$$;

-- Days with sales but nothing received, per shop, over a range (missing data report)
create or replace function missing_data(p_from date, p_to date)
returns table (location_id uuid, name text, day date, has_sales boolean, has_receipts boolean, has_count boolean)
language sql stable security invoker set search_path = public as $$
  select l.id, l.name, g::date,
         exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = g::date)
           or exists (select 1 from sales_day_totals t where t.location_id = l.id and t.business_date = g::date),
         exists (select 1 from receipts r where r.location_id = l.id and r.business_date = g::date)
           or exists (select 1 from purchase_bills b where b.location_id = l.id and b.bill_date = g::date and b.deleted_at is null),
         exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = g::date)
    from locations l cross join generate_series(p_from, p_to, interval '1 day') g
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by l.name, g
$$;

-- The report views look expensive to the planner (estimates in the millions) though they run in milliseconds,
-- so Postgres would spend seconds JIT-compiling each call. Off for the report functions and for app logins.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('expected_stock','count_check','shop_board','alerts','pnl','missing_data') loop
    execute format('alter function %s set jit = off', f);
  end loop;
end $$;
do $$ begin
  alter role authenticated set jit = off;
exception when insufficient_privilege then
  raise notice 'Could not turn JIT off for the authenticated role; the report functions have it off already.';
end $$;
