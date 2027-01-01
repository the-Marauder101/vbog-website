-- Petpooja's "Order Summary Item Report": every bill line with its time and payment, a month in one file. The browser cuts it into our
-- days (5 am to 5 am), adds it up per dish and per way of paying, and sends day by day; customer details never leave the browser.
--   1. import_petpooja_bills: what was sold and how it was paid, in one step, exact to the rupee
--   2. a dish may let its first recipe count for sales from before it was written (menu_items.recipe_from), and the app says so
--   3. old bills and godown notes (status 'history') count as goods in, and bought_use holds them against what the sales should have used

-- ---------- 1. sales and payments from bills ----------
alter table petpooja_payments add column exact boolean not null default false;  -- cut at 5 am from the bills, not at midnight

-- the saving part of import_petpooja_day, unchanged, so the bills can use it too. Callers check the role.
create or replace function petpooja_day_save(p_date date, p_rows jsonb, p_split jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; so uuid; who text; done jsonb := '[]';
begin
  if p_date is null or p_date > ist_business_date(now()) + 1 then raise exception 'The report has no usable date'; end if;
  if coalesce(jsonb_array_length(p_rows), 0) = 0 then raise exception 'There are no sales in this file'; end if;
  if exists (select 1 from jsonb_array_elements(p_split) x where nullif(x ->> 'location_id', '') is not null
              and not exists (select 1 from locations l where l.id = (x ->> 'location_id')::uuid and l.type = 'shop')) then raise exception 'Pick a shop'; end if;
  -- an outlet is either one shop or split by category, never both
  delete from petpooja_split s using jsonb_array_elements(p_split) x
   where s.outlet = norm(x ->> 'outlet') and (s.category = '') <> (coalesce(norm(x ->> 'category'), '') = '');
  insert into petpooja_split (outlet, category, location_id, updated_by)
  select distinct on (1, 2) norm(x ->> 'outlet'), coalesce(norm(x ->> 'category'), ''), nullif(x ->> 'location_id', '')::uuid, auth.uid() from jsonb_array_elements(p_split) x
  on conflict (outlet, category) do update set location_id = excluded.location_id, updated_by = excluded.updated_by, updated_at = now();

  create temp table _pp on commit drop as
  select norm(x ->> 'outlet') outlet, x ->> 'outlet' outlet_name, x ->> 'category' category, x ->> 'item' item, coalesce(jnum(x -> 'qty'), 0) qty,
         to_paise(coalesce(jnum(x -> 'amount'), 0)) amount_p, to_paise(coalesce(jnum(x -> 'discount'), 0)) disc_p, to_paise(coalesce(jnum(x -> 'tax'), 0)) tax_p,
         to_paise(coalesce(jnum(x -> 'total'), 0)) total_p, s.outlet is not null known, s.location_id
    from jsonb_array_elements(p_rows) x
    left join lateral (select * from petpooja_split s where s.outlet = norm(x ->> 'outlet') and s.category in ('', coalesce(norm(x ->> 'category'), '')) limit 1) s on true;
  select string_agg(distinct outlet_name || ' › ' || coalesce(category, '—'), ', ') into who from _pp where not known;
  if who is not null then raise exception 'Say which shop sells: %', who; end if;
  select string_agg(distinct l.name, ', ') into who from _pp p join locations l on l.id = p.location_id
   where exists (select 1 from sales_orders o where o.location_id = p.location_id and o.business_date = p_date
                   and (o.source <> 'upload' or o.external_id not like p_date::text || '/outlet/%'));
  if who is not null then raise exception 'Sales for that day are already in another way for: %', who; end if;

  delete from sales_orders o using (select distinct outlet from _pp) p where o.source = 'upload' and o.external_id = p_date::text || '/outlet/' || p.outlet;
  for r in select outlet, location_id, sum(total_p - tax_p + disc_p) gross, sum(disc_p) disc, sum(tax_p) tax, sum(total_p) total from _pp where location_id is not null group by 1, 2 loop
    insert into sales_orders (location_id, source, external_id, business_date, order_from, gross_p, discount_p, tax_p, total_p)
    values (r.location_id, 'upload', p_date::text || '/outlet/' || r.outlet, p_date, 'Petpooja day report', r.gross, r.disc, r.tax, r.total) returning id into so;
    insert into sales_lines (order_id, menu_item_id, name, qty, price_p, total_p)
    select so, match_menu_item(r.location_id, null, item), item, sum(qty), case when sum(qty) = 0 then 0 else round(sum(amount_p) / sum(qty)) end, sum(amount_p)
      from _pp p where p.outlet = r.outlet and p.location_id = r.location_id group by item;
    done := done || jsonb_build_object('location_id', r.location_id, 'total_p', r.total);
  end loop;
  drop table _pp;
  return jsonb_build_object('shops', done);
end $$;
revoke all on function petpooja_day_save(date, jsonb, jsonb) from public, anon, authenticated;
create or replace function import_petpooja_day(p_date date, p_rows jsonb, p_split jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance','data_entry');
  return petpooja_day_save(p_date, p_rows, p_split);
end $$;

-- p_rows as for import_petpooja_day. p_pay: [{outlet, bills, total, cash, card, upi, online, other, partial}] in rupees.
-- partial: the file stops before 5 am, so the last night is not complete. It never replaces a fuller day, and its cash is only "about".
create or replace function petpooja_bills_save(p_date date, p_rows jsonb, p_pay jsonb, p_split jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare skip text[]; done jsonb := '{"shops": []}'; rows_ jsonb;
begin
  select coalesce(array_agg(o.outlet), '{}') into skip from (
    select norm(x ->> 'outlet') outlet,
           (select to_paise(coalesce(sum(jnum(r -> 'total')), 0)) from jsonb_array_elements(p_rows) r join petpooja_split s on s.outlet = norm(r ->> 'outlet')
               and s.category in ('', coalesce(norm(r ->> 'category'), '')) and s.location_id is not null where norm(r ->> 'outlet') = norm(x ->> 'outlet')) now_p,
           (select sum(s.total_p) from sales_orders s where s.source = 'upload' and s.external_id = p_date::text || '/outlet/' || norm(x ->> 'outlet')) had_p
      from jsonb_array_elements(p_pay) x where coalesce((x ->> 'partial')::boolean, false)) o
   where o.had_p >= o.now_p;
  select jsonb_agg(r) into rows_ from jsonb_array_elements(p_rows) r where norm(r ->> 'outlet') <> all (skip);
  if rows_ is not null then done := petpooja_day_save(p_date, rows_, p_split); end if;
  insert into petpooja_payments (outlet, business_date, outlet_name, bills, total_p, cash_p, card_p, upi_p, online_p, other_p, exact, updated_by)
  select norm(x ->> 'outlet'), p_date, x ->> 'outlet', coalesce(jnum(x -> 'bills'), 0)::int, to_paise(coalesce(jnum(x -> 'total'), 0)), to_paise(coalesce(jnum(x -> 'cash'), 0)),
         to_paise(coalesce(jnum(x -> 'card'), 0)), to_paise(coalesce(jnum(x -> 'upi'), 0)), to_paise(coalesce(jnum(x -> 'online'), 0)), to_paise(coalesce(jnum(x -> 'other'), 0)),
         not coalesce((x ->> 'partial')::boolean, false), auth.uid()
    from jsonb_array_elements(p_pay) x
   where norm(x ->> 'outlet') <> all (skip) and exists (select 1 from petpooja_split s where s.outlet = norm(x ->> 'outlet') and s.location_id is not null)
  on conflict (outlet, business_date) do update set outlet_name = excluded.outlet_name, bills = excluded.bills, total_p = excluded.total_p, cash_p = excluded.cash_p, card_p = excluded.card_p,
    upi_p = excluded.upi_p, online_p = excluded.online_p, other_p = excluded.other_p, exact = excluded.exact, updated_by = excluded.updated_by, updated_at = now();
  return done || jsonb_build_object('kept', to_jsonb(skip));
end $$;
revoke all on function petpooja_bills_save(date, jsonb, jsonb, jsonb) from public, anon, authenticated;
create or replace function import_petpooja_bills(p_date date, p_rows jsonb, p_pay jsonb, p_split jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance','data_entry');
  return petpooja_bills_save(p_date, p_rows, p_pay, p_split);
end $$;
revoke all on function import_petpooja_bills(date, jsonb, jsonb, jsonb) from public, anon;
grant execute on function import_petpooja_bills(date, jsonb, jsonb, jsonb) to authenticated;

-- the day-wise report no longer writes over what the bills said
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
    upi_p = excluded.upi_p, online_p = excluded.online_p, other_p = excluded.other_p, updated_by = excluded.updated_by, updated_at = now()
    where not petpooja_payments.exact;   -- bills know the time of every sale; the day-wise report does not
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

-- payments from bills are exact, so the drawer's difference is too
create or replace view cash_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(total_p) total_p, count(*) filter (where order_from is distinct from 'Petpooja day report') orders, bool_or(payment_type is not null) typed,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'cash') cash_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'card') card_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'upi') upi_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'online') online_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'other') other_p
    from sales_orders where not cancelled group by 1, 2),
t as (select location_id, business_date, net_p + tax_p total_p from sales_day_totals x
       where not exists (select 1 from s where s.location_id = x.location_id and s.business_date = x.business_date)),
p as (select w.location_id, y.business_date, sum(y.cash_p) cash_p, sum(y.card_p) card_p, sum(y.upi_p) upi_p, sum(y.online_p) online_p, sum(y.other_p) other_p, bool_and(y.exact) exact, sum(y.bills) bills
        from petpooja_payments y join petpooja_split w on w.outlet = y.outlet and w.category = '' and w.location_id is not null
       where not exists (select 1 from s where s.location_id = w.location_id and s.business_date = y.business_date and s.typed) group by 1, 2),
k as (select location_id, business_date from s union select location_id, business_date from t union select location_id, business_date from cash_closings)
select k.location_id, k.business_date, coalesce(p.bills, s.orders, 0)::bigint orders, coalesce(s.total_p, t.total_p, 0)::bigint total_p,
       coalesce(p.cash_p, s.cash_p, 0)::bigint cash_p, coalesce(p.card_p, s.card_p, 0)::bigint card_p, coalesce(p.upi_p, s.upi_p, 0)::bigint upi_p, coalesce(p.online_p, s.online_p, 0)::bigint online_p,
       coalesce(p.other_p, s.other_p, t.total_p, 0)::bigint other_p,
       c.id closing_id, c.cash_p counted_p, c.opening_p, c.kept_p, c.paid_out_p, c.paid_out_note, c.card_p counted_card_p, c.upi_p counted_upi_p,
       (c.cash_p - c.kept_p)::bigint to_bank_p,
       -- drawer = float + cash sales − paid out; anything else is over (+) or short (−). Unknown until bills say how they were paid.
       case when c.id is not null and s.typed then (c.cash_p + c.paid_out_p - c.opening_p - coalesce(s.cash_p, 0))::bigint
            when c.id is not null and p.exact then (c.cash_p + c.paid_out_p - c.opening_p - p.cash_p)::bigint end diff_p,
       case when c.id is not null and p.cash_p is not null and not p.exact then (c.cash_p + c.paid_out_p - c.opening_p - p.cash_p)::bigint end about_p,
       case when s.typed or p.exact then 'bills' when p.cash_p is not null then 'day_report' end pay_from
  from k left join s on s.location_id = k.location_id and s.business_date = k.business_date
  left join t on t.location_id = k.location_id and t.business_date = k.business_date
  left join p on p.location_id = k.location_id and p.business_date = k.business_date
  left join cash_closings c on c.location_id = k.location_id and c.business_date = k.business_date;

create or replace view till_day with (security_invoker = true) as
select y.outlet, y.outlet_name, y.business_date, y.bills, y.total_p, y.cash_p, y.card_p, y.upi_p, y.online_p, y.other_p, w.shops, c.n counted_shops, c.p counted_p, (c.p - y.cash_p)::bigint about_p,
       coalesce((select sum(o.total_p) from sales_orders o where o.location_id = any (w.shops) and o.business_date = y.business_date and not o.cancelled), 0)::bigint sold_p, y.exact
  from petpooja_payments y
  join (select outlet, array_agg(distinct location_id) shops from petpooja_split where category <> '' and location_id is not null group by 1) w on w.outlet = y.outlet
  left join lateral (select count(*)::int n, sum(x.cash_p + x.paid_out_p - x.opening_p)::bigint p from cash_closings x
                      where x.location_id = any (w.shops) and x.business_date = y.business_date) c on true;

-- ---------- 2. a dish's first recipe may also stand for days before it ----------
-- recipe_from: from this day on, sales older than the dish's first recipe use that first recipe. Empty = no recipe, no expected use.
alter table menu_items add column recipe_from date;
create or replace function recipe_explode(p_menu_item uuid, p_date date) returns table (item_id uuid, qty_base numeric)
language sql stable as $$
  with recursive eff as (   -- no recipe yet on that day: the dish's first one, if the dish says it also counts from before (recipe_from)
    select case when exists (select 1 from recipes r where r.menu_item_id = p_menu_item and r.valid_from <= p_date) then p_date
                else (select min(r.valid_from) from recipes r join menu_items mi on mi.id = r.menu_item_id where mi.id = p_menu_item and mi.recipe_from <= p_date) end d
  ), top as (
    select r.id from recipes r where r.menu_item_id = p_menu_item and r.valid_from <= (select d from eff) order by r.valid_from desc, r.version desc limit 1
  ), x(item_id, sub_recipe_id, qty, depth) as (
    select rl.item_id, rl.sub_recipe_id, rl.qty_base, 0 from recipe_lines rl where rl.recipe_id = (select id from top)
    union all
    select rl.item_id, rl.sub_recipe_id, x.qty * rl.qty_base / nullif(s.yield_qty, 0), x.depth + 1
      from x join sub_recipes s on s.id = x.sub_recipe_id
      join lateral (select r.id from recipes r where r.sub_recipe_id = s.id and r.valid_from <= (select d from eff)
                    order by r.valid_from desc, r.version desc limit 1) sr on true
      join recipe_lines rl on rl.recipe_id = sr.id
     where x.depth < 5
  )
  select item_id, sum(qty) from x where item_id is not null group by item_id
$$;

create or replace function ideal_use(p_from date, p_to date, p_location uuid default null)
returns table (location_id uuid, business_date date, item_id uuid, qty_base numeric)
language sql stable security invoker set search_path = public as $$
  with sold as materialized (
    select o.location_id, o.business_date, s.menu_item_id, sum(s.qty) qty from sales_lines s join sales_orders o on o.id = s.order_id
     where not o.cancelled and s.menu_item_id is not null and o.business_date between p_from and p_to and (p_location is null or o.location_id = p_location) group by 1, 2, 3),
  starts as (select valid_from d from recipes union select recipe_from from menu_items where recipe_from is not null),
  days as materialized (select x.business_date, coalesce((select max(d) from starts where d <= x.business_date), x.business_date) ver from (select distinct business_date from sold) x),
  ex as materialized (select k.menu_item_id, k.ver, r.item_id, r.qty_base from (select distinct s.menu_item_id, d.ver from sold s join days d using (business_date)) k
                       cross join lateral recipe_explode(k.menu_item_id, k.ver) r)
  select s.location_id, s.business_date, e.item_id, sum(s.qty * e.qty_base)
    from sold s join days d using (business_date) join ex e on e.menu_item_id = s.menu_item_id and e.ver = d.ver group by 1, 2, 3
$$;

-- the days whose expected use comes from a later recipe, for the note in the app. Optional: one shop, one ingredient.
create or replace function early_recipes(p_from date, p_to date, p_location uuid default null, p_item uuid default null)
returns table (business_date date, recipe_date date, dishes int)
language sql stable security invoker set search_path = public as $$
  with d as materialized (
    select mi.id, mi.recipe_from, min(r.valid_from) first_ from menu_items mi join recipes r on r.menu_item_id = mi.id where mi.recipe_from is not null group by 1, 2)
  select o.business_date, d.first_, count(distinct d.id)::int from d join sales_lines s on s.menu_item_id = d.id join sales_orders o on o.id = s.order_id
   where not o.cancelled and o.business_date between greatest(p_from, d.recipe_from) and least(p_to, d.first_ - 1) and (p_location is null or o.location_id = p_location) and can_see_location(o.location_id)
     and (p_item is null or exists (select 1 from recipe_explode(d.id, d.first_) e where e.item_id = p_item)) group by 1, 2 order by 1, 2
$$;
revoke all on function early_recipes(date, date, uuid, uuid) from public, anon;
grant execute on function early_recipes(date, date, uuid, uuid) to authenticated;

-- ---------- 3. bought against what the sales should have used ----------
-- Goods in from old bills and godown notes, which never made stock moves. One that is received later in the app does, and drops out here.
create or replace view history_in with (security_invoker = true) as
select b.location_id, b.bill_date business_date, 'purchase'::text kind, l.item_id, l.qty * l.factor qty_base, coalesce(l.amount_p, 0) cost_p, 'bill'::text ref_kind, b.id ref_id, b.bill_no ref
  from purchase_bills b join purchase_bill_lines l on l.bill_id = b.id
 where b.status = 'history' and b.deleted_at is null and b.location_id is not null and b.bill_date is not null and l.item_id is not null and l.qty > 0
   and not exists (select 1 from receipts r where r.bill_id = b.id)
union all
select p.location_id, t.transfer_date, 'transfer_in', l.item_id, l.qty, round(l.qty * l.price_p)::bigint, 'transfer', t.id, t.transfer_no
  from transfers t join parties p on p.id = t.party_id join transfer_lines l on l.transfer_id = t.id
 where t.status = 'history' and t.deleted_at is null and p.location_id is not null and not exists (select 1 from receipts r where r.transfer_id = t.id);
revoke all on history_in from anon, public;
grant select on history_in to authenticated;

-- without them a month with sales and old bills showed no food cost at all
create or replace view location_day with (security_invoker = true) as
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
  from (select location_id, business_date, kind, item_id, qty_base, cost_p, transfer_line_id from stock_moves
        union all select location_id, business_date, kind, item_id, qty_base, cost_p, null from history_in) m join items i on i.id = m.item_id left join transfer_lines tl on tl.id = m.transfer_line_id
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

create or replace function item_trail(p_location uuid, p_item uuid, p_from date, p_to date)
returns table (on_date date, at_ timestamptz, kind text, qty numeric, ref_kind text, ref_id uuid, ref text, note text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select c.business_date, c.submitted_at, 'count'::text, l.qty, 'count'::text, c.id, c.kind,
           case when l.first_qty is not null and l.first_qty <> l.qty then 'first counted ' || l.first_qty::float end
      from stock_counts c join stock_count_lines l on l.count_id = c.id where c.location_id = p_location and l.item_id = p_item
    union all
    select m.business_date, m.created_at, m.kind, m.qty_base,
           case when r.bill_id is not null then 'bill' when m.transfer_line_id is not null then 'transfer' end,
           coalesce(r.bill_id, tl.transfer_id), coalesce(b.bill_no, t.transfer_no), m.note
      from stock_moves m left join receipt_lines rl on rl.id = m.receipt_line_id left join receipts r on r.id = rl.receipt_id
      left join purchase_bills b on b.id = r.bill_id left join transfer_lines tl on tl.id = m.transfer_line_id left join transfers t on t.id = tl.transfer_id
     where m.location_id = p_location and m.item_id = p_item
    union all
    select h.business_date, null, h.kind, h.qty_base, h.ref_kind, h.ref_id, h.ref, null from history_in h where h.location_id = p_location and h.item_id = p_item
    union all
    select e.business_date, null, 'ideal', -e.qty_base, null, null, null, null from ideal_use(p_from - 1, p_to, p_location) e where e.item_id = p_item
  ) x (d, a, k, q, rk, ri, rf, n)
   where d between p_from - 1 and p_to and can_see_location(p_location) order by d desc, a desc nulls last
$$;

-- Per item: what came in and what the sales should have used. Not slippage: what is left, spoilt or trimmed is inside the gap, so it needs no count.
create or replace function bought_use(p_location uuid, p_from date, p_to date)
returns table (item_id uuid, bought_qty numeric, bought_p bigint, need_qty numeric, need_p bigint, times int)
language sql stable security invoker set search_path = public as $$
  with g as (select x.item_id, sum(x.qty_base) q, sum(x.cost_p) p, count(distinct x.business_date)::int n from (
               select h.item_id, h.qty_base, h.cost_p, h.business_date from history_in h where h.location_id = p_location and h.business_date between p_from and p_to
               union all select m.item_id, m.qty_base, m.cost_p, m.business_date from stock_moves m where m.location_id = p_location and m.kind in ('purchase','transfer_in') and m.business_date between p_from and p_to) x group by 1),
  e as (select u.item_id, sum(u.qty_base) q from ideal_use(p_from, p_to, p_location) u group by 1)
  select item_id, coalesce(g.q, 0), coalesce(g.p, 0)::bigint, coalesce(e.q, 0),
         round(coalesce(e.q, 0) * case when g.q > 0 and g.p > 0 then g.p / g.q else cost_p(item_id, p_to) end)::bigint, coalesce(g.n, 0)
    from g full join e using (item_id) where can_see_location(p_location)
$$;
-- How much that comparison can be trusted: days with sales, days with goods in, and the part of the sales whose dishes have a recipe.
create or replace function bought_cover(p_location uuid, p_from date, p_to date)
returns table (sale_days int, buy_days int, sold_p bigint, recipe_p bigint)
language sql stable security invoker set search_path = public as $$
  select (select count(distinct o.business_date)::int from sales_orders o where o.location_id = p_location and not o.cancelled and o.business_date between p_from and p_to),
         (select count(distinct d)::int from (select h.business_date d from history_in h where h.location_id = p_location and h.business_date between p_from and p_to
            union select m.business_date from stock_moves m where m.location_id = p_location and m.kind in ('purchase','transfer_in') and m.business_date between p_from and p_to) x),
         coalesce(sum(s.total_p), 0)::bigint, coalesce(sum(s.total_p) filter (where exists (select 1 from recipes r where r.menu_item_id = s.menu_item_id)), 0)::bigint
    from sales_orders o join sales_lines s on s.order_id = o.id
   where o.location_id = p_location and not o.cancelled and o.business_date between p_from and p_to and can_see_location(p_location)
$$;
revoke all on function bought_use(uuid, date, date), bought_cover(uuid, date, date) from public, anon;
grant execute on function bought_use(uuid, date, date), bought_cover(uuid, date, date) to authenticated;
