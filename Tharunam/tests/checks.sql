-- Tharunam Ops: end-to-end checks on a local database loaded with setup.sql and the seed.
-- Run with tests/run_local.sh. Every check raises on failure; the last line prints ALL CHECKS PASSED.
\set ON_ERROR_STOP 1
\pset tuples_only on
\o /dev/null
set client_min_messages = notice;
create schema t;
grant usage, create on schema t to authenticated;
set search_path = public, t;

create function t.ok(name text, cond boolean) returns void language plpgsql as $$
begin
  if cond is not true then raise exception 'FAIL: %', name; end if;
  raise notice 'pass: %', name;
end $$;

-- act as a signed-in user (null = back to the superuser)
create function t.act(u uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', case when u is null then '' else json_build_object('sub', u)::text end, false);
end $$;

-- ---------------------------------------------------------------- fixtures (test only, never production)
insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'owner@t.local'), ('00000000-0000-0000-0000-0000000000a2', 'mchk@t.local'),
  ('00000000-0000-0000-0000-0000000000a3', 'godown@t.local'), ('00000000-0000-0000-0000-0000000000a4', 'nawaz@t.local');
insert into profiles (id, full_name, login, role, location_ids) values
  ('00000000-0000-0000-0000-0000000000a1', 'Owner', 'owner', 'owner', '{}'),
  ('00000000-0000-0000-0000-0000000000a2', 'MCH Kathipara counter', 'mchk', 'store', array[(select id from locations where name = 'MCH Kathipara')]),
  ('00000000-0000-0000-0000-0000000000a3', 'Godown', 'godown', 'godown', array[(select id from locations where name = 'Kathipara Godown')]),
  ('00000000-0000-0000-0000-0000000000a4', 'Nawaz', 'nawaz', 'discrepancy', '{}');

insert into items (name, category, base_unit, verified) values
  ('TEST Milk', 'dairy', 'l', true), ('TEST Coffee Powder', 'beverage_raw', 'kg', true), ('TEST Sugar', 'beverage_raw', 'kg', true),
  ('TEST Rice', 'staff_food', 'kg', true), ('TEST No Price', 'food', 'pcs', true);
insert into unit_conversions (item_id, unit, factor) select id, '3l pkt', 3 from items where name = 'TEST Milk';
insert into menu_items (brand_id, name, petpooja_item_id)
  select id, 'Filter Coffee', '101' from brands where name = 'Madras Coffee House';
insert into sub_recipes (name, yield_qty, yield_unit) values ('TEST Decoction', 1, 'l');

create table t.ids as select
  (select id from locations where name = 'MCH Kathipara') mchk,
  (select id from locations where name = 'MCH Avenue') mcha,
  (select id from locations where name = 'Kathipara Godown') gd,
  (select id from parties where name = 'MCH Kathipara') p_mchk,
  (select id from parties where name = 'MCH Kathipara staff') p_staff,
  (select id from items where name = 'TEST Milk') milk,
  (select id from items where name = 'TEST Coffee Powder') coffee,
  (select id from items where name = 'TEST Sugar') sugar,
  (select id from items where name = 'TEST Rice') rice,
  (select id from items where name = 'TEST No Price') noprice,
  (select id from menu_items where name = 'Filter Coffee') fc,
  (select id from sub_recipes where name = 'TEST Decoction') dec,
  (select id from vendors where name = 'Vethaa Foods') vethaa,
  ist_business_date(now()) d1, ist_business_date(now()) - 1 d0;
grant select on ids to authenticated;

-- ---------------------------------------------------------------- 1. the seed
select t.ok('seed: 14 locations, 2 zones, 6 brands', (select count(*) from locations) = 14 and (select count(*) from zones) = 2
                  and (select count(*) from brands) = 6);
select t.ok('seed: every shop has a count list', not exists (select 1 from locations l where l.type = 'shop' and l.name <> 'Avenue Others'
                  and not exists (select 1 from count_lists c where c.location_id = l.id)));
select t.ok('seed: staff lunch rice is staff food, not food cost', (select category from items where name = 'Rice') = 'staff_food');
select t.ok('seed: coffee powder price sheet is per 250 g', cost_p((select id from items where name = 'Coffee Powder'), '2026-12-15') = 66000);

-- ---------------------------------------------------------------- 2. bill checks on the real history
select count(check_bill(id)) from purchase_bills;
select t.ok('bills: the 7 Cakes n More totals that do not add up are flagged',
  (select count(*) from purchase_bills b join vendors v on v.id = b.vendor_id
    where v.name = 'Cakes n More' and 'TOTAL_MISMATCH' = any (b.flags)) = 7);
select t.ok('bills: both Chandra lists with a wrong total are flagged',
  (select count(*) from purchase_bills where vendor_text like 'Chandra%' and 'TOTAL_MISMATCH' = any (flags) and printed_total_p in (1534000, 1129000)) = 2);
select t.ok('bills: parsley 100 kg x 220 on S.R. Traders 31030 is a likely keying error',
  exists (select 1 from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
           where b.bill_no = '31030' and l.item_text = 'Parcelly' and 'LIKELY_KEYING_ERROR' = any (l.flags))
  and (select 'LIKELY_KEYING_ERROR' = any (flags) from purchase_bills where bill_no = '31030'));
select t.ok('bills: the parsley bill''s other lines are not flagged',
  not exists (select 1 from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
               where b.bill_no = '31030' and l.item_text <> 'Parcelly' and 'LIKELY_KEYING_ERROR' = any (l.flags)));
select t.ok('bills: J.S.M bills made out to "JS Ventures (Do Not Use)" are flagged as a different entity',
  (select bool_and('ENTITY_NOT_APPROVED' = any (flags)) from purchase_bills where billed_to_text = 'JS Ventures (Do Not Use)')
  and (select count(*) from purchase_bills where billed_to_text = 'JS Ventures (Do Not Use)') > 20);
select t.ok('bills: bills to Tharunam LLP or to the shop itself are not flagged for entity',
  not exists (select 1 from purchase_bills where (billed_to_text ilike 'Tharunam%' or billed_to_text = 'MCH - Avenue Food Court')
               and ('ENTITY_NOT_APPROVED' = any (flags) or 'UNKNOWN_BUYER' = any (flags))));
select t.ok('bills: the unknown outlet "Chai Wale Ashok Pillar" is flagged',
  (select bool_and('UNKNOWN_BUYER' = any (flags)) from purchase_bills where billed_to_text = 'Chai Wale Ashok Pillar'));
select t.ok('bills: no keying-error noise on ordinary onion orders',
  not exists (select 1 from purchase_bill_lines where item_text ilike 'onion' and 'LIKELY_KEYING_ERROR' = any (flags)));

-- a second photo of the same bill is a duplicate
select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select t.ok('bills: a second photo of S.R. Traders 31030 is a duplicate',
  'DUPLICATE' = any (check_bill(create_bill((select location_id from purchase_bills where bill_no = '31030'),
     (select vendor_id from purchase_bills where bill_no = '31030'), null, '31030', '2026-10-12', '{}',
     '[{"item_text":"Onion","unit":"kg","qty":2,"rate_p":6000}]', 'photo'))));
reset role;

-- ---------------------------------------------------------------- 3. prices
select t.ok('prices: the same item at two prices on one day shows as a conflict (sugar 52 / 62)',
  exists (select 1 from transfer_price_conflicts c join items i on i.id = c.item_id where i.name = 'Sugar' and c.prices @> array[5200::bigint, 6200::bigint]));

select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select set_transfer_price(sugar, null, 5200, d0 - 30, 'test') from ids;
select set_purchase_price(null, coffee, '', 40000, d0 - 30, 'test') from ids;
select set_purchase_price(null, milk, '', 7000, d0 - 30, 'test') from ids;
select set_transfer_price(rice, null, 6500, d0 - 30, 'test') from ids;
reset role;

-- ---------------------------------------------------------------- 4. recipes: filter coffee = 0.1 l milk + 0.03 l decoction; decoction = 0.1 kg coffee per l
select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select save_recipe(null, dec, jsonb_build_array(jsonb_build_object('item_id', coffee, 'qty_base', 0.1)), d0 - 30) from ids;
select save_recipe(fc, null, jsonb_build_array(jsonb_build_object('item_id', milk, 'qty_base', 0.1),
                                               jsonb_build_object('sub_recipe_id', dec, 'qty_base', 0.03)), d0 - 30) from ids;
reset role;
select t.ok('recipes: sub-recipes explode to raw material',
  (select round(qty_base, 4) from recipe_explode((select fc from ids), (select d1 from ids)) where item_id = (select coffee from ids)) = 0.003
  and (select qty_base from recipe_explode((select fc from ids), (select d1 from ids)) where item_id = (select milk from ids)) = 0.1);

-- ---------------------------------------------------------------- 5. opening count (yesterday night)
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select submit_count(mchk, 'nightly', jsonb_build_array(jsonb_build_object('item_id', milk, 'qty', 5),
                                                       jsonb_build_object('item_id', coffee, 'qty', 1)), d0) from ids;
reset role;

-- ---------------------------------------------------------------- 6. godown transfer, short on arrival
select t.act('00000000-0000-0000-0000-0000000000a3');
set role authenticated;
do $$ begin
  perform create_transfer((select gd from ids), (select p_mchk from ids), jsonb_build_array(jsonb_build_object('item_id', (select noprice from ids), 'qty', 1)));
  raise exception 'FAIL: a transfer without a price list entry went through';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: transfers: an item with no transfer price is refused (%)', sqlerrm;
end $$;
do $$ begin
  perform create_transfer((select gd from ids), (select p_mchk from ids),
    jsonb_build_array(jsonb_build_object('item_id', (select sugar from ids), 'qty', 10, 'price_p', 4000, 'reason', 'cheaper')));
  raise exception 'FAIL: the godown changed a transfer price';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: transfers: only an owner can change a transfer price (%)', sqlerrm;
end $$;
create table t.t_tr as select create_transfer(gd, p_mchk, jsonb_build_array(jsonb_build_object('item_id', sugar, 'qty', 10))) id from ids;
create table t.t_staff as select create_transfer(gd, p_staff, jsonb_build_array(jsonb_build_object('item_id', rice, 'qty', 5))) id from ids;
reset role;
select t.ok('transfers: price comes from the list and the godown stock goes down',
  (select price_p from transfer_lines where transfer_id = (select id from t_tr)) = 5200
  and exists (select 1 from stock_moves where kind = 'transfer_out' and qty_base = -10 and location_id = (select gd from ids)));

select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select confirm_transfer((select id from t_tr), jsonb_build_array(jsonb_build_object('transfer_line_id',
       (select id from transfer_lines where transfer_id = (select id from t_tr)), 'qty_received', 8, 'note', '2 kg missing')));
select confirm_transfer((select id from t_staff), '[]');
reset role;
select t.ok('transfers: 2 kg short raises a claim against the godown for Nawaz',
  exists (select 1 from claims where against = 'godown' and qty_short = 2 and value_p = 10400 and reason = 'short'
           and owner_id = '00000000-0000-0000-0000-0000000000a4')
  and (select status from transfers where id = (select id from t_tr)) = 'disputed');
select t.ok('transfers: the shop gets what it received, not what was sent',
  exists (select 1 from stock_moves where kind = 'transfer_in' and qty_base = 8 and location_id = (select mchk from ids)));
select t.ok('staff food: a staff-party transfer is issued at once, so it is never food cost',
  (select sum(qty_base) from stock_moves where item_id = (select rice from ids) and location_id = (select mchk from ids)) = 0
  and exists (select 1 from stock_moves where item_id = (select rice from ids) and kind = 'staff_issue'));

-- ---------------------------------------------------------------- 7. a milk delivery, one can short
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
create table t.t_bill as select create_bill(mchk, vethaa, null, 'V-900', d1, '{}',
  jsonb_build_array(jsonb_build_object('item_id', milk, 'item_text', 'Full cream milk 3L', 'unit', '3l pkt', 'qty', 10, 'rate_p', 21000)), 'photo') id from ids;
select receive_bill((select id from t_bill), jsonb_build_array(jsonb_build_object(
  'bill_line_id', (select id from purchase_bill_lines where bill_id = (select id from t_bill)), 'qty_received', 9)));
select log_wastage(mchk, milk, 2, 'spilled') from ids;
reset role;
select t.ok('receiving: 3 L cans are stocked in litres (9 x 3 = 27 l)',
  exists (select 1 from stock_moves where kind = 'purchase' and qty_base = 27 and item_id = (select milk from ids)));
select t.ok('receiving: one can short raises a vendor claim worth Rs 210',
  exists (select 1 from claims where against = 'vendor' and vendor_id = (select vethaa from ids) and qty_short = 3 and value_p = 21000));
select t.ok('costing: milk costs Rs 70 a litre from the bill', cost_p((select milk from ids), (select d1 from ids)) = 7000);

-- ---------------------------------------------------------------- 8. Petpooja orders, three payload shapes
create table t.pp as select petpooja_token tok from locations where name = 'MCH Kathipara';
create table t.r_pp as
select ingest_petpooja(tok, jsonb_build_object('properties', jsonb_build_object(
         'Restaurant', jsonb_build_object('restID', 'x1'),
         'Order', jsonb_build_object('orderID', 'A1', 'created_on', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS'),
                                     'total', '1050.00', 'tax_total', '50', 'discount_total', '0', 'payment_type', 'Cash', 'order_type', 'Dine In'),
         'OrderItem', jsonb_build_array(jsonb_build_object('itemid', '101', 'name', 'Filter Coffee', 'price', '20', 'quantity', '50'))))) r from pp;
-- Petpooja retries: the same order again must not double the sales
select ingest_petpooja(tok, (select raw from sales_orders where external_id = 'A1')) from pp;
select ingest_petpooja(tok, jsonb_build_object('orderinfo', jsonb_build_object('OrderInfo', jsonb_build_object(
         'Restaurant', jsonb_build_object('details', jsonb_build_object('restID', 'x1')),
         'Order', jsonb_build_object('details', jsonb_build_object('orderID', 'B1', 'total', 420, 'tax_total', 20,
                                     'created_on', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS'))),
         'OrderItem', jsonb_build_object('details', jsonb_build_array(jsonb_build_object('id', '101', 'name', 'FILTER COFFEE', 'price', 20, 'quantity', 20))))))) from pp;
select ingest_petpooja(tok, jsonb_build_object('Order', jsonb_build_object('orderID', 'C1', 'total', 60),
         'OrderItem', jsonb_build_array(jsonb_build_object('name', 'Masala Chai Special', 'price', 30, 'quantity', 2)))) from pp;
select t.ok('petpooja: answers the way Petpooja expects', (select r ->> 'success' from r_pp) = '1');
select t.ok('petpooja: a resent order is stored once', (select count(*) from sales_orders where external_id = 'A1') = 1
  and (select sum(qty) from sales_lines l join sales_orders o on o.id = l.order_id where o.external_id = 'A1') = 50);
select t.ok('petpooja: all three payload shapes are read', (select count(*) from sales_orders where source = 'petpooja_push') = 3);
select t.ok('petpooja: items match by Petpooja id or name; unknown names wait for mapping',
  (select count(*) from sales_lines where menu_item_id = (select fc from ids)) = 2
  and exists (select 1 from sales_lines where name = 'Masala Chai Special' and menu_item_id is null));
create table t.r_bad as select ingest_petpooja('not-a-token', '{"Order":{"orderID":"Z9"}}') r;
select t.ok('petpooja: a wrong token is refused and kept for replay',
  (select r ->> 'success' from t.r_bad) = '0'
  and exists (select 1 from petpooja_inbox where order_id = 'Z9' and status = 'error'));
select t.ok('petpooja: tax is kept apart from sales', (select gross_p from sales_orders where external_id = 'A1') = 100000
  and (select tax_p from sales_orders where external_id = 'A1') = 5000);

-- ---------------------------------------------------------------- 9. tonight's count and slippage
-- milk: open 5 + 27 in - 7 sold (70 coffees x 0.1) - 2 spilt - 3 unexplained = 20
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select submit_count(mchk, 'nightly', jsonb_build_array(jsonb_build_object('item_id', milk, 'qty', 20),
                                                       jsonb_build_object('item_id', coffee, 'qty', 0.79)), d1) from ids;
reset role;
select t.ok('slippage: milk expected use 7 l, wastage 2 l, unexplained 3 l worth Rs 210',
  exists (select 1 from slippage s, ids where s.location_id = ids.mchk and s.item_id = ids.milk and s.to_date = ids.d1
           and s.expected_use = 7 and s.wastage_qty = 2 and s.unexplained_qty = 3 and s.unexplained_p = 21000));
select t.ok('slippage: coffee powder used exactly as the recipe says',
  exists (select 1 from slippage s, ids where s.location_id = ids.mchk and s.item_id = ids.coffee and s.to_date = ids.d1
           and round(s.expected_use, 3) = 0.21 and round(s.unexplained_qty, 3) = 0));
select t.ok('business day: anything after tonight''s count belongs to tomorrow',
  business_date_for((select mchk from ids)) = (select d1 + 1 from ids));
select t.ok('board: the shop board and alerts run', (select count(*) from shop_board((select d1 from ids))) > 0
  and (select count(*) from alerts((select d1 from ids))) >= 0);

select t.ok('reports: P&L, missing data and vendor views run',
  (select count(*) from pnl(date_trunc('month', current_date)::date)) > 0 and (select count(*) from missing_data(current_date - 60, current_date)) > 0
  and (select count(*) from vendor_scorecard) > 0 and (select count(*) from vendor_dues) >= 0 and (select count(*) from price_drift) >= 0);

-- ---------------------------------------------------------------- 10. who sees what
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
select t.ok('access: a shop user sees only their own shop''s bills',
  (select count(*) from purchase_bills) > 0 and not exists (select 1 from purchase_bills where location_id is distinct from (select mchk from ids)));
select t.ok('access: a shop user sees no payments or other shops'' sales',
  not exists (select 1 from payments) and not exists (select 1 from sales_orders where location_id <> (select mchk from ids)));
do $$ begin
  perform submit_count((select mcha from ids), 'nightly', '[]');
  raise exception 'FAIL: a Kathipara user counted for Avenue';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: access: a shop user cannot act for another shop (%)', sqlerrm;
end $$;
do $$ begin
  perform set_transfer_price((select sugar from ids), null, 1, current_date, 'x');
  raise exception 'FAIL: a shop user changed a price';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: access: a shop user cannot change prices (%)', sqlerrm;
end $$;
do $$ begin
  perform ingest_petpooja('x', '{}');
  raise exception 'FAIL: a signed-in user could post sales directly';
exception when insufficient_privilege then
  raise notice 'pass: access: sales come only through the webhook';
end $$;
select t.act('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  update profiles set role = 'owner', location_ids = '{}' where id = auth.uid();
  raise exception 'FAIL: a signed-in user changed a login''s role directly';
exception when insufficient_privilege then
  raise notice 'pass: access: roles change only through the staff-admin function';
end $$;
select t.act('00000000-0000-0000-0000-0000000000a2');
select t.ok('reader: a shop user gets vendors with their usual items',
  exists (select 1 from jsonb_array_elements(reader_catalog() -> 'vendors') v where jsonb_array_length(v -> 'items') > 0));
reset role;
do $$ declare b uuid; begin
  perform t.act('00000000-0000-0000-0000-0000000000a1');
  b := create_bill((select mchk from ids), null, 'Reader test', null, null, '{x.jpg}');
  perform apply_extract(b, '{"bill_no":"R1","lines":[{"item":"TEST Sugar","qty":1,"rate":50,"amount":50}],"issues":[{"field":"qty","level":"fix","message":"x","line":0}]}');
  perform t.ok('reader: an unsure reading is flagged', 'READER_UNSURE' = any ((select flags from purchase_bills where id = b)::text[]));
  perform confirm_bill(b);
  perform t.ok('reader: the flag goes when the office confirms', not 'READER_UNSURE' = any ((select flags from purchase_bills where id = b)::text[]));
end $$;
-- ---------------------------------------------------------------- 10. prices, follow-up, reconcile, ledger (0008)
select t.act(null);
insert into vendors (name) values ('TEST Veg Co'), ('TEST Other Co'), ('TEST Trend Co');
insert into items (name, category, base_unit, verified) values ('TEST Tomato', 'produce', 'kg', true);
create table t.v as select (select id from vendors where name = 'TEST Veg Co') veg, (select id from vendors where name = 'TEST Other Co') other,
  (select id from vendors where name = 'TEST Trend Co') trend, (select id from items where name = 'TEST Tomato') tomato;
grant select on t.v to authenticated;
-- a bill of one line: vendor, days ago, item, qty, rate in rupees
create function t.bill(p_vendor uuid, p_ago int, p_item uuid, p_qty numeric, p_rate numeric) returns uuid language sql as $$
  select create_bill((select mchk from t.ids), p_vendor, null, 'T' || floor(random() * 1e9)::text, (select d1 from t.ids) - p_ago, '{}',
    jsonb_build_array(jsonb_build_object('item_id', p_item, 'item_text', 'x', 'unit', '', 'qty', p_qty, 'rate_p', round(p_rate * 100),
                                         'amount_p', round(p_qty * p_rate * 100))), 'photo')
$$;
create function t.flags(b uuid) returns text[] language sql as $$ select flags from purchase_bills where id = b $$;
create function t.issue(b uuid, c text) returns bill_issues language sql as $$ select * from bill_issues where bill_id = b and code = c $$;
create function t.tick(b uuid) returns jsonb language sql as $$
  select receive_bill(b, (select jsonb_agg(jsonb_build_object('bill_line_id', id, 'qty_received', qty)) from purchase_bill_lines where bill_id = b))
$$;

select t.act('00000000-0000-0000-0000-0000000000a1');
select t.bill(veg, 10, sugar, 2, 50), t.bill(veg, 8, sugar, 2, 50), t.bill(veg, 6, sugar, 2, 50),
       t.bill(veg, 10, tomato, 2, 40), t.bill(veg, 8, tomato, 2, 40), t.bill(veg, 6, tomato, 2, 40),
       t.bill(other, 3, sugar, 2, 45), t.bill(other, 4, sugar, 2, 50)
  from t.ids, t.v;
create table t.b1 as select t.bill(veg, 0, sugar, 2, 54) id from t.ids, t.v;
grant select on t.b1 to authenticated;
select t.ok('prices: sugar 8% above the two-week average is flagged', 'PRICE_UP' = any (t.flags((select id from t.b1))));
select t.ok('prices: the check is taken up with the vendor, ₹8 at stake (₹4 × 2 kg)',
  (t.issue((select id from t.b1), 'PRICE_UP')).side = 'vendor' and (t.issue((select id from t.b1), 'PRICE_UP')).amount_p = 800
  and (t.issue((select id from t.b1), 'PRICE_UP')).status = 'open');
select t.ok('prices: another vendor sold it cheaper lately (a note, not a check)', 'CHEAPER_ELSEWHERE' = any (t.flags((select id from t.b1)))
  and (t.issue((select id from t.b1), 'CHEAPER_ELSEWHERE')).id is null);
select t.ok('prices: tomatoes 10% up are normal (vegetables allow 25%)', not 'PRICE_UP' = any (t.flags(t.bill(veg, 0, tomato, 2, 44)))) from t.v;
select t.bill(trend, 25, coffee, 1, 500), t.bill(trend, 22, coffee, 1, 500), t.bill(trend, 18, coffee, 1, 500),
       t.bill(trend, 10, coffee, 1, 526), t.bill(trend, 5, coffee, 1, 526) from t.ids, t.v;
select t.ok('prices: a slow rise over two weeks is flagged (500 → 526 → 530)',
  (t.issue(t.bill(trend, 0, coffee, 1, 530), 'PRICE_UP')).detail ->> 'kind' = 'trend') from t.ids, t.v;
select t.ok('quantity: 5 times the shop''s usual is flagged', 'QTY_UNUSUAL' = any (t.flags(t.bill(veg, 0, sugar, 10, 50)))) from t.ids, t.v;

-- fixed by correcting the entry; back again when undone; accepted onto the price list
select save_bill((select id from t.b1), '{}', jsonb_build_array(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item_text', 'x', 'unit', '',
  'qty', 2, 'rate_p', 5000, 'amount_p', 10000))) from purchase_bill_lines l where l.bill_id = (select id from t.b1);
select t.ok('follow-up: correcting the line settles the check as fixed', (t.issue((select id from t.b1), 'PRICE_UP')).outcome = 'fixed');
select save_bill((select id from t.b1), '{}', jsonb_build_array(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item_text', 'x', 'unit', '',
  'qty', 2, 'rate_p', 5400, 'amount_p', 10800))) from purchase_bill_lines l where l.bill_id = (select id from t.b1);
select t.ok('follow-up: putting the price back opens the check again', (t.issue((select id from t.b1), 'PRICE_UP')).status = 'open');
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
do $$ begin
  perform resolve_issue((t.issue((select id from t.b1), 'PRICE_UP')).id, 'accepted');
  raise exception 'FAIL: a shop user settled a check';
exception when others then
  if sqlerrm not like 'Not allowed%' then raise; end if;
  raise notice 'pass: access: a shop user cannot settle checks (%)', sqlerrm;
end $$;
reset role;
select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select follow_issue((t.issue((select id from t.b1), 'PRICE_UP')).id, null, null, 'called them');
select t.ok('follow-up: taken up with the vendor, due in 3 days', (t.issue((select id from t.b1), 'PRICE_UP')).status = 'following'
  and (t.issue((select id from t.b1), 'PRICE_UP')).due_on = (select d1 + 3 from t.ids));
select resolve_issue((t.issue((select id from t.b1), 'PRICE_UP')).id, 'accepted', 'new season price', null, true);
reset role;
select t.ok('follow-up: accepting puts ₹54 on the price list',
  exists (select 1 from price_purchase where vendor_id = (select veg from t.v) and item_id = (select sugar from t.ids) and price_p = 5400));
select t.ok('prices: the next bill at the accepted price is not flagged', not 'PRICE_UP' = any (t.flags(t.bill(veg, 0, sugar, 2, 54)))) from t.ids, t.v;
select t.ok('notes: every step is written on the bill',
  (select count(*) from bill_notes where bill_id = (select id from t.b1) and kind = 'status') = 2);

-- above the agreed price: claimed by Nawaz, credited by credit note, then the bill reconciles and the ledger balances
create table t.b2 as select t.bill(veg, 0, sugar, 2, 60) id from t.ids, t.v;
grant select on t.b2 to authenticated;
select t.ok('prices: ₹60 against ₹54 agreed is one check, not two', 'ABOVE_PRICE_LIST' = any (t.flags((select id from t.b2)))
  and not 'PRICE_UP' = any (t.flags((select id from t.b2))) and (t.issue((select id from t.b2), 'ABOVE_PRICE_LIST')).amount_p = 1200);
do $$ begin
  perform t.act('00000000-0000-0000-0000-0000000000a1');
  perform reconcile_bill((select id from t.b2));
  raise exception 'FAIL: reconciled before the shop ticked';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: reconcile: not before the shop has ticked what came (%)', sqlerrm;
end $$;
select t.act('00000000-0000-0000-0000-0000000000a2');
select t.tick((select id from t.b2));
select t.act('00000000-0000-0000-0000-0000000000a4');
set role authenticated;
create temp table c2 as select resolve_issue((t.issue((select id from t.b2), 'ABOVE_PRICE_LIST')).id, 'claimed') id;
reset role;
create table t.c2 as select * from c2;
grant select on t.c2 to authenticated;
select t.ok('claim: Nawaz claims ₹12 from the vendor, on this bill',
  exists (select 1 from claims where id = (select id from t.c2) and value_p = 1200 and bill_id = (select id from t.b2) and reason = 'price_mismatch'));
select t.act('00000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform reconcile_bill((select id from t.b2));
  raise exception 'FAIL: reconciled with a claim open';
exception when others then
  if sqlerrm like 'FAIL%' then raise; end if;
  raise notice 'pass: reconcile: not while a claim is open (%)', sqlerrm;
end $$;
select t.ok('reconcile: the bill waits on the vendor', (select stage from bill_recon where bill_id = (select id from t.b2)) = 'following');
set role authenticated;
select add_vendor_entry((select veg from t.v), 'credit_note', 1200, (select d1 from t.ids), 'CN-7', null, array[(select id from t.c2)]);
select reconcile_bill((select id from t.b2));
reset role;
select t.ok('reconcile: credit note in, the bill is reconciled and confirmed',
  (select stage from bill_recon where bill_id = (select id from t.b2)) = 'reconciled' and (select status from purchase_bills where id = (select id from t.b2)) = 'confirmed');
select t.ok('ledger: bill ₹120 less credit note ₹12 = ₹108 owed (the claim is not counted twice)',
  (select sum(amount_p) from vendor_ledger_rows where vendor_id = (select veg from t.v) and (ref_id = (select id from t.b2) or ref = 'CN-7')) = 10800
  and not exists (select 1 from vendor_ledger_rows where kind = 'claim' and ref_id = (select id from t.c2)));
select t.ok('ledger: the running balance ends where the dues say', (select balance_p from vendor_ledger((select veg from t.v)) order by seq desc limit 1)
  = (select balance_p from vendor_dues where vendor_id = (select veg from t.v)));
set role authenticated;
select record_payment((select veg from t.v), 10800, (select d1 from t.ids), 'upi', 'UTR1', array[(select id from t.b2)], '{}');
reset role;
select t.ok('ledger: paid, and the bill shows paid', (select paid from bill_recon where bill_id = (select id from t.b2))
  and (select sum(amount_p) from vendor_ledger_rows where vendor_id = (select veg from t.v) and (ref_id = (select id from t.b2) or ref in ('CN-7', 'UPI UTR1'))) = 0);
select save_bill((select id from t.b2), '{}', jsonb_build_array(jsonb_build_object('id', l.id, 'item_id', l.item_id, 'item_text', 'x', 'unit', '',
  'qty', 3, 'rate_p', 5400, 'amount_p', 10000))) from purchase_bill_lines l where l.bill_id = (select id from t.b2);
select t.ok('reconcile: a new problem after an edit opens the bill again', (select reconciled_at from purchase_bills where id = (select id from t.b2)) is null);
select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select t.ok('board: follow-ups and price rises show in the alerts', (select count(*) from alerts()) >= 0 and (select count(*) from price_rises()) > 0);
reset role;
set role anon;
do $$ begin
  perform 1 from bill_issues limit 1;
  raise exception 'FAIL: anon read bill_issues';
exception when insufficient_privilege then raise notice 'pass: access: the anonymous key reads no checks or ledger';
end $$;
reset role;

select t.act(null);
-- a vendor's own price limit (0010)
insert into vendors (name, price_up_pct) values ('TEST Loose Co', 30);
create table t.loose as select (select id from vendors where name = 'TEST Loose Co') id;
grant select on t.loose to authenticated;
select t.act('00000000-0000-0000-0000-0000000000a1');
select t.bill((select id from t.loose), 10, sugar, 2, 50), t.bill((select id from t.loose), 8, sugar, 2, 50) from t.ids;
create table t.b3 as select t.bill((select id from t.loose), 0, sugar, 2, 60) id from t.ids;
grant select on t.b3 to authenticated;
select t.ok('limits: 20% up is fine for a vendor allowed 30% (no price check, no bill-to-bill check)',
  not t.flags((select id from t.b3)) && array['PRICE_UP', 'RATE_DRIFT']);
update vendors set price_up_pct = null where name = 'TEST Loose Co';
select t.act('00000000-0000-0000-0000-0000000000a2');
set role authenticated;
do $$ begin
  perform recheck_bills();
  raise exception 'FAIL: a shop user re-checked bills';
exception when others then
  if sqlerrm not like 'Not allowed%' then raise; end if;
  raise notice 'pass: access: only owner or admin re-check bills';
end $$;
reset role;
select t.act('00000000-0000-0000-0000-0000000000a1');
set role authenticated;
select recheck_bills();
reset role;
select t.ok('limits: back on the overall limit, re-checking open bills flags it', 'RATE_DRIFT' = any (t.flags((select id from t.b3))));
select t.ok('limits: item limit, then vendor, then vegetables, then overall',
  price_limit('jump', (select veg from t.v), (select tomato from t.v)) = 25 and price_limit('trend', (select veg from t.v), (select sugar from t.ids)) = 5);
select t.act(null);
delete from unit_conversions where item_id = (select milk from t.ids) and unit = '3l pkt';
select t.ok('units: a pack size missing from the list is taken from earlier bills (3l pkt = 3 l)', unit_factor((select milk from t.ids), '3L Pkt') = 3);
select t.ok('board: a bill is named even without vendor or number', bill_name(null, null, null, date '2026-12-21') = 'A bill of 21 Dec'
  and bill_name('Vethaa Foods', null, '90101', date '2026-12-24') = 'Vethaa Foods 90101 of 24 Dec');
select t.ok('audit: price changes are logged with who and why',
  exists (select 1 from audit_log where tbl = 'price_transfer' and by_user = '00000000-0000-0000-0000-0000000000a1' and reason = 'test'));

\o
\echo ALL CHECKS PASSED
