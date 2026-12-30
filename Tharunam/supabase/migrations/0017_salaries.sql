-- Tharunam Ops: salaries, kept apart from the other expenses, and what a recipe costs.
-- One row per person per month per shop. The P&L takes what the person earned (days, week offs worked, overtime, extra),
-- not what was handed over: an advance is salary paid early, so it lowers the payment, never the cost.
-- Names and pay are read by the owner and the accountant only. Admins see each shop's total, in the P&L.

create table salaries (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  location_id uuid not null references locations,
  emp_code text,
  name text not null check (trim(name) <> ''),
  monthly_p bigint not null check (monthly_p >= 0),                 -- the agreed salary for a full month
  month_days int not null check (month_days between 28 and 31),
  duty_hours numeric not null default 10 check (duty_hours > 0 and duty_hours <= 24),
  days numeric not null default 0 check (days between 0 and 31),    -- days present
  week_offs numeric not null default 0 check (week_offs between 0 and 6),  -- week offs worked, paid on top
  ot_hours numeric not null default 0 check (ot_hours >= 0),
  extra_p bigint not null default 0,                                -- anything agreed on top (or less)
  advance_p bigint not null default 0 check (advance_p >= 0),       -- already taken this month
  earned_p bigint generated always as (round(monthly_p * days / month_days)::bigint) stored,
  week_off_p bigint generated always as (round(monthly_p * week_offs / month_days)::bigint) stored,
  ot_p bigint generated always as (round(monthly_p * ot_hours / (month_days * duty_hours))::bigint) stored,
  net_p bigint generated always as (round(monthly_p * days / month_days)::bigint + round(monthly_p * week_offs / month_days)::bigint
    + round(monthly_p * ot_hours / (month_days * duty_hours))::bigint + extra_p) stored,
  payable_p bigint generated always as (round(monthly_p * days / month_days)::bigint + round(monthly_p * week_offs / month_days)::bigint
    + round(monthly_p * ot_hours / (month_days * duty_hours))::bigint + extra_p - advance_p) stored,
  status text not null default 'due' check (status in ('due','hold','paid','not_paid')),   -- not_paid = will not be paid, so not a cost
  paid_on date,
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  check ((status = 'paid') = (paid_on is not null))
);
create unique index salaries_one on salaries (month, location_id, lower(trim(name)), coalesce(emp_code, ''));

alter table salaries enable row level security;
revoke all on salaries from anon, authenticated;
grant select on salaries to authenticated;
create policy pay_read on salaries for select to authenticated using ((select public.my_role()) in ('owner','finance'));

-- every change is in the audit log, and the log keeps pay as private as the table does
create trigger audit after insert or update or delete on salaries for each row execute function audit_trg();
alter policy money_read on audit_log using ((select public.my_role()) in ('owner','finance') or ((select public.my_role()) = 'admin' and tbl <> 'salaries'));

-- Add or change one person's month. p: {id?, month, location_id, name, emp_code, monthly_p, duty_hours, days, week_offs, ot_hours, extra_p, advance_p, status, paid_on, note}
create or replace function save_salary(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare s salaries; rid uuid; m date; md int;
begin
  perform need_role('owner','finance');
  m := date_trunc('month', (p ->> 'month')::date)::date;
  md := extract(day from m + interval '1 month - 1 day');
  s := jsonb_populate_record(null::salaries, p - 'net_p' - 'payable_p' - 'earned_p' - 'week_off_p' - 'ot_p');
  if coalesce(trim(s.name), '') = '' then raise exception 'Give a name'; end if;
  if s.location_id is null then raise exception 'Pick the shop'; end if;
  if coalesce(s.monthly_p, 0) <= 0 then raise exception 'Give the monthly salary'; end if;
  if coalesce(s.days, 0) > md then raise exception 'That month has only % days', md; end if;
  if coalesce(s.extra_p, 0) <> 0 and coalesce(trim(s.note), '') = '' then raise exception 'Say what the extra amount is for'; end if;
  if s.id is null then
    insert into salaries (month, location_id, emp_code, name, monthly_p, month_days, duty_hours, days, week_offs, ot_hours, extra_p, advance_p, status, paid_on, note, created_by)
    values (m, s.location_id, nullif(trim(s.emp_code), ''), trim(s.name), s.monthly_p, md, coalesce(s.duty_hours, 10), coalesce(s.days, 0), coalesce(s.week_offs, 0),
            coalesce(s.ot_hours, 0), coalesce(s.extra_p, 0), coalesce(s.advance_p, 0), coalesce(s.status, 'due'),
            case when s.status = 'paid' then coalesce(s.paid_on, ist_business_date(now())) end, nullif(trim(s.note), ''), auth.uid())
    returning id into rid;
  else
    update salaries set location_id = s.location_id, emp_code = nullif(trim(s.emp_code), ''), name = trim(s.name), monthly_p = s.monthly_p, duty_hours = coalesce(s.duty_hours, 10),
           days = coalesce(s.days, 0), week_offs = coalesce(s.week_offs, 0), ot_hours = coalesce(s.ot_hours, 0), extra_p = coalesce(s.extra_p, 0), advance_p = coalesce(s.advance_p, 0),
           status = coalesce(s.status, 'due'), paid_on = case when s.status = 'paid' then coalesce(s.paid_on, ist_business_date(now())) end, note = nullif(trim(s.note), '')
     where id = s.id returning id into rid;
    if rid is null then raise exception 'Not found'; end if;
  end if;
  return rid;
exception when unique_violation then raise exception '% is already in this month for this shop', trim(s.name);
end $$;

create or replace function delete_salary(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance');
  if exists (select 1 from salaries where id = p_id and status = 'paid') then raise exception 'Already paid. Change it to due first'; end if;
  delete from salaries where id = p_id;
end $$;

-- Start a month from the one before: the same people at the same pay, with no days yet
create or replace function copy_salaries(p_from date, p_to date) returns int language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_from)::date; m1 date := date_trunc('month', p_to)::date; n int;
begin
  perform need_role('owner','finance');
  insert into salaries (month, location_id, emp_code, name, monthly_p, month_days, duty_hours, created_by)
  select m1, location_id, emp_code, name, monthly_p, extract(day from m1 + interval '1 month - 1 day'), duty_hours, auth.uid()
    from salaries where month = m0 and status <> 'not_paid'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Everyone still due in one shop was paid
create or replace function pay_salaries(p_month date, p_location uuid, p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance');
  if p_on is null or p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
  update salaries set status = 'paid', paid_on = p_on where month = date_trunc('month', p_month)::date and location_id = p_location and status = 'due' and days + week_offs > 0;
  get diagnostics n = row_count;
  return n;
end $$;

-- Each shop's salary cost for a month: totals only, for the P&L
create or replace function salary_cost(p_month date) returns table (location_id uuid, amount_p bigint)
language sql stable security definer set search_path = public as $$
  select s.location_id, sum(s.net_p)::bigint from salaries s
   where s.month = date_trunc('month', p_month)::date and s.status <> 'not_paid' and my_role() in ('owner','finance','admin')
   group by 1
$$;

-- The P&L, unchanged except that salaries come from here (plus any shared staff salary still entered under Expenses)
create or replace function pnl(p_month date)
returns table (location_id uuid, name text, zone text, brand text, site text, basis text,
               gross_p bigint, tax_p bigint, net_p bigint,
               food_p bigint, stock_change_p bigint, disposables_p bigint, consumables_p bigint, wastage_p bigint, staff_food_p bigint, godown_markup_p bigint,
               rent_p bigint, eb_p bigint, water_p bigint, cam_p bigint, salary_p bigint, petty_cash_p bigint, other_exp_p bigint, royalty_p bigint,
               profit_p bigint, food_pct numeric, margin_pct numeric)
language sql stable security invoker set search_path = public set jit = off as $$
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
  ex0 as (
    select s.id location_id, e.type,
      sum(case when e.location_id = s.id then e.amount_p
               when e.site = s.site and e.allocation = 'sales_share' then round(e.amount_p * coalesce(ld.net_p, 0)::numeric / nullif(ss.net_p, 0))
               when e.site = s.site then round(e.amount_p::numeric / nullif(ss.n, 0)) end)::bigint amt
      from shops s join expenses e on (e.location_id = s.id or e.site = s.site) and e.month = (select m0 from m)
      left join ld on ld.location_id = s.id left join site_sales ss on ss.site = s.site
     group by 1, 2),
  ex as (
    select u.location_id, u.type, sum(u.amt)::bigint amt
      from (select * from ex0 union all select c.location_id, 'salary', c.amount_p from m cross join lateral salary_cost(m.m0) c) u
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

-- What one sale of each menu item costs to make today, and which ingredients still have no price
create or replace function recipe_costs(p_brand uuid) returns table (menu_item_id uuid, cost_p bigint, lines int, unpriced text[], note text)
language sql stable security invoker set search_path = public as $$
  with d as (select ist_business_date(now()) today),
  cur as (select mi.id, r.note, r.id rid from d, menu_items mi
            join lateral (select r.id, r.note from recipes r where r.menu_item_id = mi.id and r.valid_from <= d.today order by r.valid_from desc, r.version desc limit 1) r on true
           where mi.brand_id = p_brand),
  x as (select cur.id, e.item_id, e.qty_base from d, cur cross join lateral recipe_explode(cur.id, d.today) e),
  c as (select i.id, i.name, public.cost_p(i.id, d.today) unit_p from d, items i where i.id in (select item_id from x))
  select cur.id, round(sum(x.qty_base * c.unit_p))::bigint, count(x.item_id)::int,
         coalesce(array_agg(c.name order by c.name) filter (where c.unit_p = 0), '{}'), cur.note
    from cur left join x on x.id = cur.id left join c on c.id = x.item_id group by cur.id, cur.note
$$;

do $$ declare f text; begin
  foreach f in array array['save_salary(jsonb)','delete_salary(uuid)','copy_salaries(date, date)','pay_salaries(date, uuid, date)','salary_cost(date)','recipe_costs(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
