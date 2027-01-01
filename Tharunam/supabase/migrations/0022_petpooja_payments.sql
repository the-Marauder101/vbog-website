-- Petpooja's "All Restaurant Report: Day Wise": what each outlet took by cash, card, UPI and apps, a row per day.
-- Petpooja's day is midnight to midnight, ours ends at 5 am, and shops sell after midnight: these figures are right over a run of
-- days but not to the rupee on one night. So they fill the payment types and an approximate difference (about_p), never an alert.
create table petpooja_payments (
  outlet text not null,        -- norm() of the name Petpooja uses, as in petpooja_split
  business_date date not null, -- Petpooja's date
  outlet_name text not null,
  bills int not null default 0,
  total_p bigint not null, cash_p bigint not null default 0, card_p bigint not null default 0, upi_p bigint not null default 0,
  online_p bigint not null default 0, other_p bigint not null default 0,   -- other = unpaid, due and other
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (outlet, business_date)
);
alter table petpooja_payments enable row level security;
revoke all on petpooja_payments from public, anon, authenticated;
grant select on petpooja_payments to authenticated;
create policy office_read on petpooja_payments for select to authenticated using (public.my_role() in ('owner','admin','finance','data_entry'));

-- p_rows: [{outlet, date, bills, gross, discount, tax, total, cash, card, upi, online, other}] in rupees; the same day again replaces.
-- p_split: [{outlet, location_id}] for outlets not seen before; null = leave out. A till shared by several shops is split by the item report.
create or replace function import_petpooja_payments(p_rows jsonb, p_split jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare who text; n int; m int;
begin
  perform need_role('owner','admin','finance','data_entry');
  if coalesce(jsonb_array_length(p_rows), 0) = 0 then raise exception 'There are no sales in this file'; end if;
  if exists (select 1 from jsonb_array_elements(p_split) x where nullif(x ->> 'location_id', '') is not null
              and not exists (select 1 from locations l where l.id = (x ->> 'location_id')::uuid and l.type = 'shop')) then raise exception 'Pick a shop'; end if;
  insert into petpooja_split (outlet, category, location_id, updated_by)
  select distinct on (1) norm(x ->> 'outlet'), '', nullif(x ->> 'location_id', '')::uuid, auth.uid() from jsonb_array_elements(p_split) x
   where not exists (select 1 from petpooja_split s where s.outlet = norm(x ->> 'outlet'))
  on conflict do nothing;

  create temp table _pay on commit drop as
  select norm(x ->> 'outlet') outlet, x ->> 'outlet' outlet_name, (x ->> 'date')::date d, coalesce(jnum(x -> 'bills'), 0)::int bills,
         to_paise(coalesce(jnum(x -> 'gross'), 0)) gross_p, to_paise(coalesce(jnum(x -> 'discount'), 0)) disc_p, to_paise(coalesce(jnum(x -> 'tax'), 0)) tax_p,
         to_paise(coalesce(jnum(x -> 'total'), 0)) total_p, to_paise(coalesce(jnum(x -> 'cash'), 0)) cash_p, to_paise(coalesce(jnum(x -> 'card'), 0)) card_p,
         to_paise(coalesce(jnum(x -> 'upi'), 0)) upi_p, to_paise(coalesce(jnum(x -> 'online'), 0)) online_p, to_paise(coalesce(jnum(x -> 'other'), 0)) other_p
    from jsonb_array_elements(p_rows) x;
  if exists (select 1 from _pay where d is null or d > ist_business_date(now()) + 1) then raise exception 'The report has no usable date'; end if;
  select string_agg(distinct outlet_name, ', ') into who from _pay p where not exists (select 1 from petpooja_split s where s.outlet = p.outlet);
  if who is not null then raise exception 'Say which shop this is: %', who; end if;
  -- an outlet left out on purpose is not ours: nothing of it is kept
  delete from _pay p where not exists (select 1 from petpooja_split s where s.outlet = p.outlet and s.location_id is not null);

  insert into petpooja_payments (outlet, business_date, outlet_name, bills, total_p, cash_p, card_p, upi_p, online_p, other_p, updated_by)
  select outlet, d, min(outlet_name), sum(bills), sum(total_p), sum(cash_p), sum(card_p), sum(upi_p), sum(online_p), sum(other_p), auth.uid() from _pay group by 1, 2
  on conflict (outlet, business_date) do update set outlet_name = excluded.outlet_name, bills = excluded.bills, total_p = excluded.total_p, cash_p = excluded.cash_p, card_p = excluded.card_p,
    upi_p = excluded.upi_p, online_p = excluded.online_p, other_p = excluded.other_p, updated_by = excluded.updated_by, updated_at = now();
  get diagnostics n = row_count;
  -- the day's total for an outlet that is one shop; bills or an item report for that day always win over it
  insert into sales_day_totals (location_id, business_date, gross_p, net_p, tax_p, source)
  select s.location_id, p.d, sum(p.gross_p), sum(p.gross_p - p.disc_p), sum(p.tax_p), 'upload' from _pay p join petpooja_split s on s.outlet = p.outlet and s.category = ''
   group by 1, 2
  on conflict (location_id, business_date) do update set gross_p = excluded.gross_p, net_p = excluded.net_p, tax_p = excluded.tax_p;
  get diagnostics m = row_count;
  drop table _pay;
  return jsonb_build_object('days', n, 'shop_days', m);
end $$;
revoke all on function import_petpooja_payments(jsonb, jsonb) from public, anon;
grant execute on function import_petpooja_payments(jsonb, jsonb) to authenticated;

-- The item report does not say how people paid. Its sales counted as "no cash sales", so any counted drawer looked over by all its cash.
-- Now the difference needs bills that say how they were paid. New: about_p (against the day-wise report) and pay_from.
create or replace view cash_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(total_p) total_p, count(*) orders, bool_or(payment_type is not null) typed,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'cash') cash_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'card') card_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'upi') upi_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'online') online_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'other') other_p
    from sales_orders where not cancelled group by 1, 2),
t as (select location_id, business_date, net_p + tax_p total_p from sales_day_totals x
       where not exists (select 1 from s where s.location_id = x.location_id and s.business_date = x.business_date)),
p as (select w.location_id, y.business_date, sum(y.cash_p) cash_p, sum(y.card_p) card_p, sum(y.upi_p) upi_p, sum(y.online_p) online_p, sum(y.other_p) other_p
        from petpooja_payments y join petpooja_split w on w.outlet = y.outlet and w.category = '' and w.location_id is not null
       where not exists (select 1 from s where s.location_id = w.location_id and s.business_date = y.business_date and s.typed) group by 1, 2),
k as (select location_id, business_date from s union select location_id, business_date from t union select location_id, business_date from cash_closings)
select k.location_id, k.business_date, coalesce(s.orders, 0)::bigint orders, coalesce(s.total_p, t.total_p, 0)::bigint total_p,
       coalesce(p.cash_p, s.cash_p, 0)::bigint cash_p, coalesce(p.card_p, s.card_p, 0)::bigint card_p, coalesce(p.upi_p, s.upi_p, 0)::bigint upi_p, coalesce(p.online_p, s.online_p, 0)::bigint online_p,
       coalesce(p.other_p, s.other_p, t.total_p, 0)::bigint other_p,
       c.id closing_id, c.cash_p counted_p, c.opening_p, c.kept_p, c.paid_out_p, c.paid_out_note, c.card_p counted_card_p, c.upi_p counted_upi_p,
       (c.cash_p - c.kept_p)::bigint to_bank_p,
       -- drawer = float + cash sales − paid out; anything else is over (+) or short (−). Unknown until bills say how they were paid.
       case when c.id is not null and s.typed then (c.cash_p + c.paid_out_p - c.opening_p - coalesce(s.cash_p, 0))::bigint end diff_p,
       case when c.id is not null and p.cash_p is not null then (c.cash_p + c.paid_out_p - c.opening_p - p.cash_p)::bigint end about_p,
       case when s.typed then 'bills' when p.cash_p is not null then 'day_report' end pay_from
  from k left join s on s.location_id = k.location_id and s.business_date = k.business_date
  left join t on t.location_id = k.location_id and t.business_date = k.business_date
  left join p on p.location_id = k.location_id and p.business_date = k.business_date
  left join cash_closings c on c.location_id = k.location_id and c.business_date = k.business_date;

-- a till shared by several shops: Petpooja has one cash figure for all of them, so it is held against all their counts together
create or replace view till_day with (security_invoker = true) as
select y.outlet, y.outlet_name, y.business_date, y.bills, y.total_p, y.cash_p, y.card_p, y.upi_p, y.online_p, y.other_p, w.shops, c.n counted_shops, c.p counted_p, (c.p - y.cash_p)::bigint about_p,
       coalesce((select sum(o.total_p) from sales_orders o where o.location_id = any (w.shops) and o.business_date = y.business_date and not o.cancelled), 0)::bigint sold_p  -- from the item report
  from petpooja_payments y
  join (select outlet, array_agg(distinct location_id) shops from petpooja_split where category <> '' and location_id is not null group by 1) w on w.outlet = y.outlet
  left join lateral (select count(*)::int n, sum(x.cash_p + x.paid_out_p - x.opening_p)::bigint p from cash_closings x
                      where x.location_id = any (w.shops) and x.business_date = y.business_date) c on true;
revoke all on till_day from anon, public;
grant select on till_day to authenticated;
