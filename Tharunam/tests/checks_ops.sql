-- Goods in, payments, orders, cash and the main dashboard (migrations 0012-0015).
create table t.o as select
  '00000000-0000-0000-0000-0000000000a1'::uuid own, '00000000-0000-0000-0000-0000000000a2'::uuid shop, '00000000-0000-0000-0000-0000000000a3'::uuid gdn,
  '00000000-0000-0000-0000-0000000000a4'::uuid naw, '00000000-0000-0000-0000-0000000000a5'::uuid acc;
insert into auth.users (id, email) values ('00000000-0000-0000-0000-0000000000a5', 'acc@t.local');
insert into profiles (id, full_name, login, role, location_ids) values ('00000000-0000-0000-0000-0000000000a5', 'Accounts', 'acc', 'finance', '{}');
insert into vendors (name, cycle) values ('TEST Vendor', 'weekly');
create table t.w as select (select id from vendors where name = 'TEST Vendor') v;
grant select on t.o, t.w to authenticated;
create function t.fails(name text, sql text, why text) returns void language plpgsql as $$
begin
  begin execute sql; exception when others then
    if sqlerrm ilike why then raise notice 'pass: %', name; return; end if;
    raise exception 'FAIL: % (said: %)', name, sqlerrm;
  end;
  raise exception 'FAIL: % (was allowed)', name;
end $$;
-- a bill photographed at a place, lines [milk qty rate, sugar qty rate] in ₹
create function t.mk(loc uuid, mq numeric, mr numeric, sq numeric, sr numeric, po uuid default null) returns uuid language plpgsql as $$
declare b uuid;
begin
  b := create_delivery(loc, (select v from t.w), null, array['x/bill.jpg'], po);
  perform save_bill(b, jsonb_build_object('bill_no', 'T' || floor(random() * 1e9), 'bill_date', ist_business_date(now())::text, 'printed_total_p', ((mq * mr + sq * sr) * 100)::bigint),
    jsonb_build_array(jsonb_build_object('item_id', (select milk from t.ids), 'item_text', 'Milk', 'unit', 'l', 'qty', mq, 'rate_p', (mr * 100)::bigint, 'amount_p', (mq * mr * 100)::bigint),
                      jsonb_build_object('item_id', (select sugar from t.ids), 'item_text', 'Sugar', 'unit', 'kg', 'qty', sq, 'rate_p', (sr * 100)::bigint, 'amount_p', (sq * sr * 100)::bigint)));
  return b;
end $$;
-- received lines: milk as given, sugar as given
create function t.ln(b uuid, mc text, mq numeric, sc text, sq numeric) returns jsonb language sql as $$
  select jsonb_agg(jsonb_build_object('bill_line_id', id, 'condition', case line_no when 1 then mc else sc end, 'qty_received', case line_no when 1 then mq else sq end)) from purchase_bill_lines where bill_id = b
$$;
create function t.stock(loc uuid, it uuid) returns numeric language sql as $$ select coalesce(sum(qty_base), 0) from stock_moves where location_id = loc and item_id = it $$;

-- ---------------------------------------------------------------- delivery notes
select t.act((select shop from t.o)); set role authenticated;
create table t.b1 as select t.mk(mchk, 10, 60, 5, 50) id from t.ids;
select t.fails('note: no signature, no note', format('select receive_delivery(%L, t.ln(%L, ''ok'', 10, ''ok'', 5), array[''lot.jpg''], ''Ravi'', '''')', id, id), '%signature%') from t.b1;
select t.fails('note: goods came, so a photo of the lot is needed', format('select receive_delivery(%L, t.ln(%L, ''ok'', 10, ''ok'', 5), ''{}'', ''Ravi'', ''sig.png'')', id, id), '%photo%') from t.b1;
create table t.r1 as select receive_delivery(id, t.ln(id, 'ok', 10, 'short', 3), array['lot.jpg'], 'Ravi', 'sig.png') x from t.b1;
select t.ok('note: signed at the shop it waits for the office', (select x ->> 'review' from t.r1) = 'waiting' and (select (x ->> 'claims')::int from t.r1) = 1);
select t.ok('note: lists who signed, from whom, and the short line', (select signed_name = 'Ravi' and from_name = 'TEST Vendor' and problems_n = 1 and open_claims_n = 1 and photos_n = 1
  from delivery_notes where id = (select (x ->> 'receipt_id')::uuid from t.r1)));
select t.fails('note: the shop cannot approve its own', format('select review_delivery(%L, ''approved'')', (select x ->> 'receipt_id' from t.r1)), 'Not allowed%');
reset role;
select t.act((select naw from t.o)); set role authenticated;
select t.ok('nawaaz: has admin rights', my_role() = 'admin' and is_office());
select t.ok('nawaaz: is told a delivery note is waiting', exists (select 1 from alerts() where kind = 'delivery_review'));
select t.fails('note: sending it back needs a reason', format('select review_delivery(%L, ''denied'')', (select x ->> 'receipt_id' from t.r1)), 'Say what%');
select review_delivery((select (x ->> 'receipt_id')::uuid from t.r1), 'denied', 'milk was 9, count again');
reset role;
select t.act((select shop from t.o)); set role authenticated;
create table t.r2 as select correct_delivery((select (x ->> 'receipt_id')::uuid from t.r1), t.ln(id, 'short', 9, 'short', 4), '{}', 'Ravi', 'sig2.png') x from t.b1;
select t.ok('note: signed again under the same number, waiting again', (select y.x ->> 'note_no' = z.x ->> 'note_no' and y.x ->> 'review' = 'waiting' from t.r2 y, t.r1 z)
  and (select version from receipts where id = (select (x ->> 'receipt_id')::uuid from t.r2)) = 2);
select t.ok('note: stock and claims are from the second signing only', t.stock(mchk, milk) = 9 and t.stock(mchk, sugar) = 4) from t.ids;
select t.ok('note: one claim per short line, 1 l and 1 kg', (select count(*) = 2 and sum(qty_short) = 2 from claims where location_id = (select mchk from t.ids)));
select t.ok('note: the first signing is kept', (select snapshot -> 'lines' is not null from delivery_events where snapshot is not null limit 1));

-- ---------------------------------------------------------------- following up what did not come
create table t.c as select id, item_id from claims;
select claim_note((select c.id from t.c, t.ids where item_id = sugar), 'Called, coming tomorrow', ist_business_date(now()) + 1);
select t.fails('claim: more than was missing cannot come later', format('select claim_arrived(%L, 5)', (select c.id from t.c c, t.ids where item_id = sugar)), 'Only%');
select claim_arrived((select c.id from t.c c, t.ids where item_id = sugar), 0.4);
select t.ok('claim: part came later, the rest stays open', (select status = 'open' and qty_short = 0.6 and value_p = 3000 from claims where id = (select c.id from t.c c, t.ids where item_id = sugar))
  and t.stock((select mchk from t.ids), (select sugar from t.ids)) = 4.4);
select claim_arrived((select c.id from t.c c, t.ids where item_id = sugar), 0.6);
select t.ok('claim: the rest came, closed without a credit', (select status from claims where id = (select c.id from t.c c, t.ids where item_id = sugar)) = 'received'
  and t.stock((select mchk from t.ids), (select sugar from t.ids)) = 5);
select t.fails('note: cannot be redone once a missing item was settled', format('select correct_delivery(%L, t.ln(%L, ''ok'', 10, ''ok'', 5), ''{}'', ''R'', ''s'')', (select x ->> 'receipt_id' from t.r2), (select id from t.b1)), '%already taken up%');
create table t.ret as select return_goods((select rl.id from receipt_lines rl join purchase_bill_lines l on l.id = rl.bill_line_id where l.bill_id = (select id from t.b1) and l.line_no = 1), 2, 'damaged', array['bad.jpg'], 'sour') id;
select t.ok('return: found bad later: off the stock, claimed from the vendor', t.stock((select mchk from t.ids), (select milk from t.ids)) = 7
  and (select against = 'vendor' and qty_short = 2 and value_p = 12000 from claims where id = (select id from t.ret)));
select claim_returned((select id from t.ret), '{}', 'driver took it');
select t.ok('return: marked as sent back, still open until credited', (select returned_at is not null and status = 'open' from claims where id = (select id from t.ret)));
select t.ok('return: comes off food bought', (select food_cost_p from location_day where location_id = (select mchk from t.ids) and business_date = ist_business_date(now())) = 7 * 6000 + 5 * 5000);
reset role;

-- ---------------------------------------------------------------- paper bills and payments
select t.act((select shop from t.o)); set role authenticated;
select t.ok('money: a shop sees no payments or requests', (select count(*) from payment_requests) = 0 and (select count(*) from payments) = 0);
select t.fails('paper: the shop cannot tick the paper bill', format('select set_paper(array[%L::uuid], true)', (select id from t.b1)), 'Not allowed%');
reset role;
select t.act((select acc from t.o)); set role authenticated;
select t.ok('paper: a new bill is missing its paper', (select paper_at is null and due_p > 0 from bill_recon where bill_id = (select id from t.b1)) and bill_holds((select id from t.b1)) = array['NO_PAPER']);
create table t.p1 as select pay_vendor((select v from t.w), 85000, ist_business_date(now()), 'upi', 'U1', array[(select id from t.b1)], '{}') x;
select t.ok('pay: without the paper bill it waits for approval, nothing is paid', (select x ->> 'status' = 'waiting' and x -> 'reasons' ? 'NO_PAPER' from t.p1) and (select count(*) from payments) = 0);
select t.fails('pay: the accountant cannot override', format('select decide_payment(%L, true, ''x'')', (select x ->> 'request_id' from t.p1)), 'Not allowed%');
select t.ok('pay: an override reason from the accountant is not enough', (pay_vendor((select v from t.w), 85000, ist_business_date(now()), 'upi', 'U1', array[(select id from t.b1)], '{}', null, 'please') ->> 'status') = 'waiting');
select t.ok('pay: money on account does not get around a held bill', (pay_vendor((select v from t.w), 85000, ist_business_date(now()), 'upi', 'U1', '{}', '{}') -> 'reasons') ? 'ON_ACCOUNT');
select t.fails('pay: an unapproved request cannot be paid', format('select pay_request(%L, ist_business_date(now()), ''upi'')', (select x ->> 'request_id' from t.p1)), 'Still waiting%');
reset role;
select t.act((select naw from t.o)); set role authenticated;
select t.fails('approve: a missing paper bill needs a reason', format('select decide_payment(%L, true)', (select x ->> 'request_id' from t.p1)), 'Give a reason');
select decide_payment((select (x ->> 'request_id')::uuid from t.p1), true, 'vendor will send a copy');
reset role;
select t.act((select acc from t.o)); set role authenticated;
select pay_request((select (x ->> 'request_id')::uuid from t.p1), ist_business_date(now()), 'bank', 'UTR9');
select t.ok('pay: approved, paid, and who authorised it is on the payment', (select authorised_by = (select naw from t.o) and authorised_note = 'vendor will send a copy' and amount_p = 85000 from payments)
  and (select paid from bill_recon where bill_id = (select id from t.b1)));
create table t.b2 as select t.mk(gd, 10, 60, 0.001, 0) id from t.ids; 
reset role;
select t.act((select naw from t.o)); set role authenticated;
create table t.r3 as select receive_delivery(id, t.ln(id, 'ok', 10, 'ok', 0.001), array['lot.jpg'], 'Nawaz', 's') x from t.b2;
select t.ok('note: signed by the office it is approved at once', (select x ->> 'review' from t.r3) = 'approved');
reset role;
select t.act((select acc from t.o)); set role authenticated;
select t.ok('paper: ticked once', set_paper(array[(select id from t.b2)], true, 'File 3') = 1 and set_paper(array[(select id from t.b2)], true) = 0);
select t.ok('pay: with the paper in hand it is paid at once, in part', (pay_vendor((select v from t.w), 20000, ist_business_date(now()), 'cash', null, array[(select id from t.b2)], '{}') ->> 'status') = 'paid');
select t.ok('pay: a part payment leaves the rest due', (select due_p = 40000 and paid_p = 20000 and not paid from bill_due where bill_id = (select id from t.b2)) and not (select paid from bill_recon where bill_id = (select id from t.b2)));
reset role;
update settings set value = '50000' where key = 'payment_approval_over_p';
select t.act((select acc from t.o)); set role authenticated;
create table t.p2 as select pay_vendor((select v from t.w), 40000, ist_business_date(now()), 'upi', 'U2', array[(select id from t.b2)], '{}') x;
select t.ok('limit: two payments on one day count together', (select x -> 'reasons' = '["OVER_LIMIT"]' from t.p2));
reset role;
select t.act((select naw from t.o)); set role authenticated;
select t.fails('limit: only an owner approves above it', format('select decide_payment(%L, true, ''x'')', (select x ->> 'request_id' from t.p2)), '%only an owner%');
reset role;
select t.act((select own from t.o)); set role authenticated;
select t.ok('limit: the owner is told', exists (select 1 from alerts() where kind = 'payment_approval'));
select decide_payment((select (x ->> 'request_id')::uuid from t.p2), true);
select pay_request((select (x ->> 'request_id')::uuid from t.p2), ist_business_date(now()), 'upi', 'U2');
select t.ok('pay: the bill is now paid in full', (select paid from bill_due where bill_id = (select id from t.b2)));
select remove_payment((select id from payments where reference = 'U2'), 'typed twice');
select t.ok('pay: a payment removed leaves the bill due again', (select due_p from bill_due where bill_id = (select id from t.b2)) = 40000);
reset role;
update settings set value = '5000000' where key = 'payment_approval_over_p';

-- ---------------------------------------------------------------- orders
select t.act((select shop from t.o)); set role authenticated;
create table t.i1 as select create_indent(p_mchk, gd, jsonb_build_array(jsonb_build_object('item_id', milk, 'qty', 6), jsonb_build_object('item_id', sugar, 'qty', 2))) id from t.ids;
select t.fails('order: a shop cannot order for another shop', format('select create_indent((select id from parties where name = ''MCH Avenue''), %L, ''[]'')', (select gd from t.ids)), 'You are not%');
reset role;
select set_transfer_price(milk, null, 7000, d0, 'test') from t.ids, lateral (select t.act((select own from t.o))) x;
select t.act((select gdn from t.o)); set role authenticated;
create table t.t1 as select send_indent((select id from t.i1), jsonb_build_array(jsonb_build_object('item_id', milk, 'qty', 5))) id from t.ids;
select t.ok('order: the godown sends it as a transfer at the fixed price', (select status = 'sent' and transfer_id = (select id from t.t1) from indents where id = (select id from t.i1))
  and (select price_p = 7000 and qty = 5 from transfer_lines where transfer_id = (select id from t.t1)));
select t.fails('order: is sent once', format('select send_indent(%L, ''[]'')', (select id from t.i1)), '%already sent%');
reset role;
select t.act((select shop from t.o)); set role authenticated;
select t.ok('transfer: arrives with a signed note too', (receive_transfer((select id from t.t1), (select jsonb_agg(jsonb_build_object('transfer_line_id', id, 'qty_received', 4)) from transfer_lines where transfer_id = (select id from t.t1)),
  array['lot.jpg'], 'Ravi', 's') ->> 'review') = 'waiting');
select t.ok('transfer: stock came up by 4 and 1 is claimed', t.stock((select mchk from t.ids), (select milk from t.ids)) = 11 and (select count(*) from claims where against = 'godown' and qty_short = 1) = 1);
select claim_arrived((select id from claims where against = 'godown'), 1);
select t.ok('transfer: the missing litre came, the transfer closes', (select status from transfers where id = (select id from t.t1)) = 'closed');
reset role;
select t.act((select own from t.o)); set role authenticated;
select set_purchase_price((select v from t.w), milk, 'l', 6000, d0, 'agreed') from t.ids;
reset role;
select t.act((select gdn from t.o)); set role authenticated;
select t.fails('po: godown staff cannot type over the price list', format('select create_po(%L, %L, %L)', (select v from t.w), gd, jsonb_build_array(jsonb_build_object('item_id', milk, 'unit', 'l', 'qty', 10, 'price_p', 5000))), 'Only an owner%') from t.ids;
create table t.po as select create_po((select v from t.w), gd, jsonb_build_array(jsonb_build_object('item_id', milk, 'unit', '3l pkt', 'qty', 10), jsonb_build_object('item_id', sugar, 'unit', 'kg', 'qty', 5))) x from t.ids;
select t.ok('po: prices come from the list, for the pack ordered; else the last bill', (select x ->> 'status' = 'approved' and (x ->> 'total_p')::int = 10 * 18000 + 5 * 5000 from t.po));
create table t.po2 as select create_po((select v from t.w), gd, jsonb_build_array(jsonb_build_object('item_id', milk, 'unit', 'l', 'qty', 1000))) x from t.ids;
select t.ok('po: above the limit it waits for the owner', (select x ->> 'status' from t.po2) = 'waiting');
create table t.b3 as select t.mk(gd, 30, 63, 6, 50, (select (x ->> 'po_id')::uuid from t.po)) id from t.ids;
select t.ok('po: a dearer price and more than ordered are flagged on the bill', (select flags @> array['OVER_ORDER'] and flags && array['ORDER_PRICE','PRICE_UP','ABOVE_PRICE_LIST','RATE_DRIFT'] from purchase_bills where id = (select id from t.b3)));
select t.ok('po: the flag is a check to settle with the vendor', exists (select 1 from bill_issues where bill_id = (select id from t.b3) and code = 'OVER_ORDER' and side = 'vendor'));
select receive_delivery((select id from t.b3), t.ln((select id from t.b3), 'short', 12, 'ok', 6), array['l'], 'G', 's');
select t.ok('po: part received', (select status from purchase_orders where id = (select (x ->> 'po_id')::uuid from t.po)) = 'part');
select claim_arrived((select id from claims where bill_line_id in (select id from purchase_bill_lines where bill_id = (select id from t.b3))), 18);
select t.ok('po: received once the rest came', (select status from purchase_orders where id = (select (x ->> 'po_id')::uuid from t.po)) = 'received');
reset role;
select t.act((select naw from t.o)); set role authenticated;
select t.fails('po: only an owner approves above the limit', format('select decide_po(%L, true)', (select x ->> 'po_id' from t.po2)), '%only an owner%');
select t.ok('price ledger: every price is kept, old and new, with the change', (select count(*) filter (where kind = 'bill') >= 3 and count(*) filter (where kind = 'list') = 1 and count(*) filter (where kind = 'transfer') = 1
  and bool_or(kind = 'bill' and rate_p = 6300 and change_pct = 5.0) from item_prices((select milk from t.ids))));
reset role;

-- ---------------------------------------------------------------- cash
select t.ok('pay types: Petpooja words land in the right place', pay_bucket('Cash', null) = 'cash' and pay_bucket('Google Pay', 'POS') = 'upi' and pay_bucket('Card', null) = 'card'
  and pay_bucket('Online', 'Zomato') = 'online' and pay_bucket('Cash', 'Swiggy') = 'online' and pay_bucket('Part Payment', null) = 'other' and pay_bucket(null, null) = 'other');
insert into sales_orders (location_id, source, external_id, business_date, gross_p, tax_p, total_p, payment_type, order_from)
  select mchk, 'manual', 'c' || n, d0, a, 0, a, pt, null from t.ids, (values (1, 100000, 'Cash'), (2, 50000, 'UPI'), (3, 30000, 'Card')) v(n, a, pt);
select t.act((select shop from t.o)); set role authenticated;
select submit_cash(mchk, d0 - 1, 60000, '{}', 50000) from t.ids;
select t.fails('cash: money paid out needs a reason', format('select submit_cash(%L, %L, 100000, ''{}'', 0, 5000)', mchk, d0), 'What was%') from t.ids;
select submit_cash(mchk, d0, 135000, '{"500": 2}', 50000, 5000, 'gas') from t.ids;
select t.ok('cash: counted against Petpooja, float and cash paid out', (select opening_p = 50000 and diff_p = -10000 and to_bank_p = 85000 and total_p = 180000 and cash_p = 100000 and upi_p = 50000
  from cash_day where location_id = (select mchk from t.ids) and business_date = (select d0 from t.ids)));
select t.fails('cash: a bank deposit needs the slip', format('select record_deposit(%L, 95000, null)', (select mchk from t.ids)), '%slip%');
select record_deposit(mchk, 90000, d1, 'bank', 'SL1', array['slip.jpg']) from t.ids;
select t.ok('cash: what is still with the shop', (select waiting_p = 5000 and unchecked_n = 1 from cash_with_shop));
select t.fails('cash: a shop cannot confirm its own deposit', format('select check_deposit(%L, true)', (select id from cash_deposits)), 'Not allowed%');
reset role;

-- ---------------------------------------------------------------- dashboard: the same numbers all the way down
insert into recipes (menu_item_id, valid_from) select fc, d0 - 30 from t.ids;
insert into recipe_lines (recipe_id, item_id, qty_base) select r.id, milk, 0.1 from recipes r, t.ids where r.menu_item_id = fc;
insert into sales_lines (order_id, menu_item_id, name, qty, price_p, total_p) select o.id, fc, 'Filter Coffee', 20, 2000, 40000 from sales_orders o, t.ids where o.external_id = 'c1';
insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind) select mchk, milk, d0, 10, 60000, 'opening' from t.ids;
insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind) select mchk, milk, d0, -1, -6000, 'wastage' from t.ids;
insert into stock_counts (location_id, kind, business_date, submitted_at) select mchk, 'nightly', d, d + time '23:00' from t.ids, (values ((select d0 - 1 from t.ids)), ((select d0 from t.ids))) v(d);
insert into stock_count_lines (count_id, item_id, qty) select c.id, milk, case when c.business_date = d0 then 11 else 5 end from stock_counts c, t.ids where c.location_id = mchk;
select t.act((select own from t.o)); set role authenticated;
-- 5 + 10 in − 11 left = 4 used; sales say 2; 1 wasted; 1 unexplained
select t.ok('slippage: used 4, sales say 2, wasted 1, slipped 1', (select used = 4 and ideal = 2 and wasted = 1 and slip = 1 from slippage_days((select d0 from t.ids), (select d0 from t.ids))));
select t.ok('slippage: agrees with the nightly report', (select s.unexplained_qty = x.slip and s.actual_use = x.used from slippage s, slippage_days(s.to_date, s.to_date) x where s.item_id = x.item_id and s.location_id = x.location_id));
create table t.mb as select m.* from t.ids, money_board(d0, d0) m where m.location_id = mchk;
select t.ok('dashboard: cash in by how it was paid', (select cash_in_p = 180000 and cash_p = 100000 and upi_p = 50000 and card_p = 30000 and cash_diff_p = -10000 and nights_closed = 1 from t.mb));
select t.ok('dashboard: ideal, used and slippage are the items added up', (select m.ideal_p = i.ideal and m.slip_p = i.slip and m.slip_p > 0 and m.used_p = 4 * m.slip_p and m.nights_counted = 1
  from t.mb m, (select sum(ideal_p) ideal, sum(slip_p) slip from t.ids, item_use(mchk, d0, d0)) i));
select t.ok('dashboard: down to the documents: counts, stock in, waste and sales', (select array_agg(distinct kind) @> array['count','ideal','opening','wastage'] from t.ids, item_trail(mchk, milk, d0, d0)));
select t.ok('alerts: cash short is listed, a store never counted is listed', exists (select 1 from alerts() where kind = 'cash_short') = false and exists (select 1 from alerts() where kind = 'store_count'));
reset role;
update settings set value = '5000' where key = 'cash_tolerance_p';
select t.act((select own from t.o)); set role authenticated;
select t.ok('alerts: beyond the tolerance, cash short is listed', exists (select 1 from alerts() where kind = 'cash_short'));
reset role;
select t.act((select shop from t.o)); set role authenticated;
select t.ok('access: a shop sees only its own row and its own cash', (select count(*) from t.ids, money_board(d0, d0)) = 1 and (select count(distinct location_id) from cash_day) = 1);
reset role;
-- ---------------------------------------------------------------- salaries: their own section, feeding the P&L
select t.act((select acc from t.o)); set role authenticated;
create table t.sal as select save_salary(jsonb_build_object('month', '2026-11-01', 'location_id', mchk, 'name', 'Test One', 'monthly_p', 1500000, 'duty_hours', 10, 'days', 28.5,
  'week_offs', 1, 'ot_hours', 4, 'advance_p', 200000)) id from t.ids;
select t.ok('salary: days, week off worked, overtime and advance', (select earned_p = 1425000 and week_off_p = 50000 and ot_p = 20000 and net_p = 1495000 and payable_p = 1295000 and status = 'due' from salaries));
select t.fails('salary: an extra amount needs a reason', format('select save_salary(%L)', jsonb_build_object('month', '2026-11-01', 'location_id', mchk, 'name', 'X', 'monthly_p', 100, 'extra_p', 5)), 'Say what%') from t.ids;
select t.fails('salary: no more days than the month has', format('select save_salary(%L)', jsonb_build_object('month', '2026-11-01', 'location_id', mchk, 'name', 'X', 'monthly_p', 100, 'days', 31)), '%only 30%') from t.ids;
select t.fails('salary: the same person once a month', format('select save_salary(%L)', jsonb_build_object('month', '2026-11-01', 'location_id', mchk, 'name', 'test one ', 'monthly_p', 100)), '%already%') from t.ids;
select save_salary(jsonb_build_object('month', '2026-11-01', 'location_id', mchk, 'name', 'Left', 'monthly_p', 900000, 'days', 10, 'status', 'not_paid')) from t.ids;
insert into expenses (location_id, type, month, amount_p, allocation) select mchk, 'salary', '2026-11-01', 5000, 'direct' from t.ids;
select t.ok('salary: the P&L takes what was earned, not the advance, and not who will not be paid', (select salary_p = 1500000 from pnl('2026-11-01'), t.ids where location_id = mchk));
create table t.cp as select copy_salaries('2026-11-01', '2026-12-01') n;
select t.ok('salary: next month starts with the same people and no days', (select n = 1 from t.cp) and (select days = 0 and month_days = 31 and monthly_p = 1500000 and advance_p = 0 from salaries where month = '2026-12-01'));
select t.ok('salary: copying twice adds nobody twice', copy_salaries('2026-11-01', '2026-12-01') = 0);
create table t.pd as select pay_salaries('2026-11-01', (select mchk from t.ids), ist_business_date(now())) n;
select t.ok('salary: marking a shop paid', (select n = 1 from t.pd) and (select status = 'paid' and paid_on is not null from salaries where id = (select id from t.sal)));
select save_salary(jsonb_build_object('month', '2026-11-01', 'location_id', gm, 'name', 'Extra Only', 'monthly_p', 900000, 'extra_p', 50000, 'note', 'one night')) from (select id gm from locations where name = 'Gun Momo Avenue') g;
select save_salary(jsonb_build_object('month', '2026-11-01', 'location_id', gm, 'name', 'Not Filled', 'monthly_p', 900000)) from (select id gm from locations where name = 'Gun Momo Avenue') g;
create table t.pe as select pay_salaries('2026-11-01', (select id from locations where name = 'Gun Momo Avenue'), ist_business_date(now())) n;
select t.ok('salary: an extra amount alone is paid too, an empty row is not', (select n = 1 from t.pe) and (select status = 'due' from salaries where name = 'Not Filled'));
-- one person at a time
select t.fails('salary: someone who earned nothing is not marked paid', format('select mark_salaries(array[%L]::uuid[], ist_business_date(now()))', (select id from salaries where name = 'Not Filled')), '%nothing to be paid%');
select t.fails('salary: someone who will not be paid is not marked paid', format('select mark_salaries(array[%L]::uuid[], ist_business_date(now()))', (select id from salaries where name = 'Left')), '%nothing to be paid%');
create table t.un as select mark_salaries(array[(select id from t.sal)], null) n;
select t.ok('salary: one person put back to "to pay", the others stay paid', (select n = 1 from t.un) and (select status = 'due' and paid_on is null from salaries where id = (select id from t.sal)) and (select status = 'paid' from salaries where name = 'Extra Only'));
select t.fails('salary: not paid on a day to come', format('select mark_salaries(array[%L]::uuid[], ist_business_date(now()) + 1)', (select id from t.sal)), 'Give the day%');
create table t.on1 as select mark_salaries(array[(select id from t.sal)], ist_business_date(now()) - 2) n;
select t.ok('salary: one person marked paid on the day given', (select n = 1 from t.on1) and (select status = 'paid' and paid_on = ist_business_date(now()) - 2 from salaries where id = (select id from t.sal)));
select t.fails('salary: nobody is marked paid twice', format('select mark_salaries(array[%L]::uuid[], ist_business_date(now()))', (select id from t.sal)), 'Someone else%');
select t.fails('salary: a paid one is not deleted', format('select delete_salary(%L)', (select id from t.sal)), 'Already paid%');
select t.fails('salary: only through the functions', 'update salaries set monthly_p = 1', 'permission denied%');
reset role;
select t.act((select naw from t.o)); set role authenticated;
select t.ok('salary: an admin sees the total in the P&L but no names, not even in the log', (select count(*) from salaries) = 0 and (select count(*) from audit_log where tbl = 'salaries') = 0
  and (select count(*) from audit_log) > 0 and (select salary_p = 1500000 from pnl('2026-11-01'), t.ids where location_id = mchk));
select t.fails('salary: an admin cannot mark anyone paid', format('select mark_salaries(array[%L]::uuid[], ist_business_date(now()))', (select id from t.sal)), 'Not allowed%');
select t.fails('salary: an admin cannot change pay', format('select delete_salary(%L)', (select id from t.sal)), 'Not allowed%');
reset role;
select t.act((select shop from t.o)); set role authenticated;
select t.ok('salary: a shop sees nothing', (select count(*) from salaries) = 0 and (select count(*) from salary_cost('2026-11-01')) = 0);
reset role;

-- ---------------------------------------------------------------- what a recipe costs
insert into recipes (sub_recipe_id, valid_from) select dec, d0 - 30 from t.ids;
insert into recipe_lines (recipe_id, item_id, qty_base) select r.id, coffee, 0.2 from recipes r, t.ids where r.sub_recipe_id = dec;
insert into recipe_lines (recipe_id, item_id, sub_recipe_id, qty_base) select r.id, x.i, x.s, x.n from recipes r, t.ids, lateral (values (noprice, null::uuid, 1), (null, dec, 0.05)) x(i, s, n) where r.menu_item_id = fc;
insert into price_purchase (item_id, price_p, valid_from) select coffee, 50000, d0 from t.ids;
select t.act((select own from t.o)); set role authenticated;
select t.ok('recipe cost: through the sub-recipe, and says what has no price', (select r.lines = 3 and r.unpriced = array['TEST No Price'] and r.cost_p = round(0.1 * cost_p(milk) + 0.01 * 50000)
  from t.ids, menu_items mi, lateral recipe_costs(mi.brand_id) r where mi.id = fc and r.menu_item_id = fc));
reset role;

-- ---------------------------------------------------------------- Petpooja day report: one till, several shops
create table t.pp as select (select id from locations where name = 'Juice World Avenue') jw, (select id from locations where name = 'MCH Avenue') mch, (select id from locations where name = 'Mansukh Avenue') man, date '2026-11-20' d,
  '[{"outlet":"Court","category":"Juice-JW","item":"Apple","qty":2,"amount":200,"discount":0,"tax":10,"total":210},
    {"outlet":"Court","category":"Coffee","item":"Filter","qty":10,"amount":400,"discount":20,"tax":19,"total":399},
    {"outlet":"Court","category":"Coffee [ONLINE]","item":"Filter","qty":1,"amount":40,"discount":0,"tax":2,"total":42},
    {"outlet":"Visitor","category":"Any","item":"Dosa","qty":1,"amount":90,"discount":0,"tax":4.5,"total":94.5}]'::jsonb r;
grant select on t.pp to authenticated;
select t.act((select acc from t.o)); set role authenticated;
select t.fails('day report: a category without a shop stops the upload and is named', 'select import_petpooja_day(d, r, jsonb_build_array(jsonb_build_object(''outlet'',''Visitor'',''category'','''',''location_id'',null), jsonb_build_object(''outlet'',''Court'',''category'',''juice-jw'',''location_id'',jw))) from t.pp',
  'Say which shop sells: Court › Coffee, Court › Coffee [ONLINE]');
select import_petpooja_day(d, r, jsonb_build_array(jsonb_build_object('outlet','Visitor','category','','location_id',null), jsonb_build_object('outlet','Court','category','Juice-JW','location_id',jw),
  jsonb_build_object('outlet','Court','category','Coffee','location_id',man), jsonb_build_object('outlet','Court','category','Coffee [ONLINE]','location_id',mch))) from t.pp;
select t.ok('day report: each category lands on its shop, left out means left out', (select string_agg(l.name || ' ' || o.total_p, ', ' order by l.name) from sales_orders o join locations l on l.id = o.location_id, t.pp where o.business_date = d and o.source = 'upload')
  = 'Juice World Avenue 21000, MCH Avenue 4200, Mansukh Avenue 39900');
select import_petpooja_day(d, r, jsonb_build_array(jsonb_build_object('outlet','Court','category','Coffee','location_id',mch))) from t.pp;
select t.ok('day report: the same day again replaces, a moved category leaves its old shop, the rest is remembered', (select string_agg(l.name || ' ' || o.gross_p || '/' || o.discount_p || '/' || o.tax_p || '/' || o.total_p, ', ' order by l.name)
  from sales_orders o join locations l on l.id = o.location_id, t.pp where o.business_date = d and o.source = 'upload') = 'Juice World Avenue 20000/0/1000/21000, MCH Avenue 44000/2000/2100/44100');
select t.ok('day report: the same item from two categories is one line', (select s.qty = 11 and s.total_p = 44000 from sales_lines s join sales_orders o on o.id = s.order_id, t.pp where o.location_id = mch and o.business_date = d));
reset role;
insert into sales_orders (location_id, source, external_id, business_date, total_p) select jw, 'petpooja_push', 'live-1', d, 100 from t.pp;
select t.act((select acc from t.o)); set role authenticated;
select t.fails('day report: never on top of live bills', 'select import_petpooja_day(d, r) from t.pp', 'Sales for that day are already in another way for: Juice World Avenue');
reset role;
select t.act((select shop from t.o)); set role authenticated;
select t.fails('day report: not for the counters', 'select import_petpooja_day(d, r) from t.pp', 'Not allowed%');
reset role;

-- the day-wise report: how it was paid. Court is a shared till (split above), Visitor is left out, Momos is one shop
create table t.pay as select (select id from locations where name = 'Gun Momo Avenue') gm,
  '[{"outlet":"Court","date":"2026-11-20","bills":9,"gross":640,"discount":20,"tax":31,"total":651,"cash":151,"card":100,"upi":400,"online":0,"other":0},
    {"outlet":"Visitor","date":"2026-11-20","bills":1,"gross":90,"discount":0,"tax":4.5,"total":94.5,"cash":94.5,"card":0,"upi":0,"online":0,"other":0},
    {"outlet":"Momos","date":"2026-11-19","bills":3,"gross":300,"discount":0,"tax":15,"total":315,"cash":100,"card":0,"upi":215,"online":0,"other":0},
    {"outlet":"Momos","date":"2026-11-20","bills":4,"gross":400,"discount":10,"tax":20,"total":410,"cash":200,"card":10,"upi":190,"online":0,"other":10}]'::jsonb r;
grant select on t.pay to authenticated;
delete from sales_orders where external_id = 'live-1';
insert into cash_closings (location_id, business_date, opening_p, cash_p, paid_out_p, paid_out_note, counted_by) select gm, d, 5000, 23000, 1000, 'gas', (select own from t.o) from t.pay, t.pp
  union all select mch, d, 0, 10000, 0, null, (select own from t.o) from t.pp union all select jw, d, 0, 5000, 0, null, (select own from t.o) from t.pp;
select t.act((select acc from t.o)); set role authenticated;
select t.ok('cash: an item report alone never makes a counted drawer look over', (select total_p > 0 and orders = 0 and diff_p is null and about_p is null and pay_from is null from cash_day, t.pp where location_id = mch and business_date = d));
select t.fails('day wise: an outlet nobody knows stops it, by name', 'select import_petpooja_payments(r) from t.pay', 'Say which shop this is: Momos');
select t.ok('day wise: what is left out is not kept, a shared till has no single shop', (select import_petpooja_payments(r, jsonb_build_array(jsonb_build_object('outlet','Momos','location_id',gm))) = '{"days": 3, "shop_days": 2}' from t.pay)
  and not exists (select 1 from petpooja_payments where outlet = 'visitor'));
select t.ok('day wise: the same file again changes nothing', (select import_petpooja_payments(r) = '{"days": 3, "shop_days": 2}' from t.pay) and (select count(*) = 3 from petpooja_payments));
select t.ok('day wise: a shop gets its payment types, its day total and an approximate difference, not an exact one', (select cash_p = 20000 and card_p = 1000 and upi_p = 19000 and other_p = 1000 and total_p = 41000
  and diff_p is null and about_p = -1000 and pay_from = 'day_report' from cash_day, t.pay, t.pp where location_id = gm and business_date = d));
select t.ok('day wise: a shared till is held against all its counts together', (select counted_shops = 2 and counted_p = 15000 and about_p = -100 and cash_p = 15100 and sold_p = 65100 from till_day));
select t.ok('day wise: no alert and no dashboard difference from a midnight-to-midnight report', not exists (select 1 from alerts((select d from t.pp)) where kind = 'cash_short')
  and not exists (select 1 from t.pp, money_board(d, d) where cash_diff_p is not null));
select t.fails('day wise: only through the function', 'delete from petpooja_payments', 'permission denied%');
reset role;
insert into sales_orders (location_id, source, external_id, business_date, total_p, payment_type) select gm, 'petpooja_push', 'live-2', d, 21000, 'Cash' from t.pp, t.pay;
select t.ok('day wise: bills that say how they were paid win over it', (select cash_p = 21000 and upi_p = 0 and total_p = 21000 and diff_p = -2000 and about_p is null and pay_from = 'bills' from cash_day, t.pay, t.pp where location_id = gm and business_date = d));
select t.act((select shop from t.o)); set role authenticated;
select t.fails('day wise: not for the counters', 'select import_petpooja_payments(r) from t.pay', 'Not allowed%');
select t.ok('day wise: the counters do not see it', (select count(*) from petpooja_payments) = 0 and (select count(*) from till_day) = 0);
reset role;

-- bills report: sales and payments of one of our days in one step, exact; a part day never replaces a fuller one
create table t.bl as select d - 40 d, gm, jw, mch from t.pp, t.pay;
grant select on t.bl to authenticated;
create function t.rows(f numeric) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('outlet','Court','category','Juice-JW','item','Bill Juice','qty',2*f,'amount',200*f,'discount',0,'tax',10*f,'total',210*f),
  jsonb_build_object('outlet','Court','category','Coffee','item','Bill Coffee','qty',1,'amount',100,'discount',0,'tax',5,'total',105),
  jsonb_build_object('outlet','Visitor','category','X','item','Not ours','qty',1,'amount',10,'discount',0,'tax',0,'total',10)) $$;
create function t.paid(c numeric, tot numeric, part boolean) returns jsonb language sql as $$ select jsonb_build_array(
  jsonb_build_object('outlet','Court','bills',3,'total',tot,'cash',c,'upi',tot-c,'partial',part), jsonb_build_object('outlet','Visitor','bills',1,'total',10,'cash',10,'partial',part)) $$;
grant execute on all functions in schema t to authenticated;
select t.act((select own from t.o)); set role authenticated;
create temp table _r as select import_petpooja_bills(d, t.rows(1), t.paid(100, 315, false)) x from t.bl;
select t.ok('bills: saved per shop, the left-out outlet never', (select jsonb_array_length(x -> 'shops') = 2 from _r) and (select count(*) = 1 and bool_and(exact and cash_p = 10000 and upi_p = 21500 and bills = 3) from petpooja_payments p, t.bl where p.business_date = d));
drop table _r;
create temp table _r as select import_petpooja_bills(d, t.rows(0.5), t.paid(50, 210, true)) x from t.bl;
select t.ok('bills: a part day is kept out when the day is already fuller, payments too', (select x -> 'kept' @> '["court"]' from _r) and (select total_p = 31500 and exact from petpooja_payments p, t.bl where p.business_date = d) and (select sum(total_p) = 31500 from sales_orders o, t.bl where o.business_date = d));
drop table _r;
create temp table _r as select import_petpooja_bills(d, t.rows(2), t.paid(100, 525, false)) x from t.bl;
select t.ok('bills: the same day again replaces, it does not add', true and (select sum(total_p) = 52500 from sales_orders o, t.bl where o.business_date = d));
drop table _r;
create temp table _r as select import_petpooja_bills(d + 1, t.rows(1), t.paid(100, 315, true)) x from t.bl;
select t.ok('bills: a part day is saved when there is nothing yet, but not as exact', true and (select not exact from petpooja_payments p, t.bl where p.business_date = d + 1));
drop table _r;
create temp table _r as select import_petpooja_bills(d + 1, t.rows(2), t.paid(100, 525, false)) x from t.bl;
select t.ok('bills: the full day then completes it', true and (select exact and total_p = 52500 from petpooja_payments p, t.bl where p.business_date = d + 1));
drop table _r;
create temp table _r as select import_petpooja_payments(jsonb_build_array(jsonb_build_object('outlet','Court','date',d,'bills',1,'total',1,'cash',1))) x from t.bl;
select t.ok('bills: the day-wise report never writes over them', true and (select cash_p = 10000 from petpooja_payments p, t.bl where p.business_date = d));
drop table _r;
select t.fails('bills: a new category stops that day', 'select import_petpooja_bills(d, t.rows(1) || ''[{"outlet":"Court","category":"Brand new","item":"x","qty":1,"total":1}]'', t.paid(1, 1, false)) from t.bl', 'Say which shop sells: Court%');
select t.fails('bills: the saving step is not open to anyone', 'select petpooja_bills_save(d, t.rows(1), t.paid(1, 1, false), ''[]'') from t.bl', 'permission denied%');
reset role;
-- a till that is one shop: the drawer's difference is exact
insert into cash_closings (location_id, business_date, opening_p, cash_p) select gm, d, 0, 9000 from t.bl;
select t.act((select own from t.o)); set role authenticated;
create temp table _r as select import_petpooja_bills(d, '[{"outlet":"Momos","category":"M","item":"Bill Momo","qty":1,"amount":100,"total":100}]', '[{"outlet":"Momos","bills":1,"total":100,"cash":100}]') x from t.bl;
select t.ok('bills: the drawer is held against the exact cash', true and (select diff_p = -1000 and about_p is null and pay_from = 'bills' and cash_p = 10000 from cash_day, t.bl where location_id = gm and business_date = d));
drop table _r;
reset role;
-- bought against needed, from a history bill, with a recipe written down only later
create table t.bu as select gen_random_uuid() mi, gen_random_uuid() rc, gen_random_uuid() it, gen_random_uuid() bi, d, jw from t.bl;
grant select on t.bu to authenticated;
insert into items (id, name, category, base_unit) select it, 'Bought-use orange', (select category from items limit 1), 'kg' from t.bu;
insert into menu_items (id, brand_id, name) select mi, (select brand_id from locations where id = jw), 'Bought-use juice' from t.bu;
insert into recipes (id, menu_item_id, valid_from, version) select rc, mi, d + 30, 1 from t.bu;
insert into recipe_lines (recipe_id, item_id, qty_base) select rc, it, 0.5 from t.bu;
insert into purchase_bills (id, vendor_id, location_id, bill_date, status, source) select bi, (select id from vendors limit 1), jw, d, 'history', 'history' from t.bu;
insert into purchase_bill_lines (bill_id, line_no, item_id, unit, factor, qty, amount_p) select bi, 1, it, 'box', 10, 1, 100000 from t.bu;
insert into sales_orders (id, location_id, source, external_id, business_date, total_p) select bi, jw, 'manual', 'bu', d, 30000 from t.bu;
insert into sales_lines (order_id, menu_item_id, name, qty, total_p) select bi, mi, 'Bought-use juice', 6, 30000 from t.bu;
select t.act((select own from t.o)); set role authenticated;
select t.ok('recipes: no recipe yet and no permission to look back, no expected use', (select need_qty = 0 from t.bu, bought_use(jw, d, d) u where u.item_id = it)
  and (select count(*) = 0 from t.bu, early_recipes(d, d, jw)));
reset role;
update menu_items set recipe_from = (select d from t.bu) where id = (select mi from t.bu);
select t.ok('recipes: looking back stops at the day that was set', (select count(*) = 0 from t.bu, recipe_explode(mi, d - 1)) and (select count(*) = 1 from t.bu, recipe_explode(mi, d)));
select t.act((select own from t.o)); set role authenticated;
select t.ok('recipes: the app is told which days use a later recipe, per ingredient too', (select recipe_date = d + 30 and dishes = 1 from t.bu, early_recipes(d, d, jw, it)) and (select count(*) = 0 from t.bu, early_recipes(d, d, jw, gen_random_uuid())));
select t.ok('bought: an old bill against a recipe written later, in quantity and money', (select bought_qty = 10 and bought_p = 100000 and need_qty = 3 and need_p = 30000 and times = 1 from t.bu, bought_use(jw, d, d) u where u.item_id = it));
select t.ok('bought: how much can be trusted is said', (select sale_days = 1 and buy_days = 1 and recipe_p = 30000 and sold_p > 30000 from t.bu, bought_cover(jw, d, d)));
select t.ok('bought: the old bill is in the item''s story and in the day''s goods in', (select count(*) = 1 from t.bu, item_trail(jw, it, d, d) x where x.kind = 'purchase' and x.ref_id = bi)
  and (select sum(l.food_cost_p + l.disposables_p + l.consumables_p + l.staff_food_p) >= 100000 from location_day l, t.bu where l.location_id = jw and l.business_date = d));
reset role;
insert into receipts (bill_id, location_id, business_date) select bi, jw, d from t.bu;
select t.ok('bought: once received in the app the old bill is not counted twice', (select count(*) = 0 from history_in h, t.bu where h.ref_id = bi));
select t.act((select shop from t.o)); set role authenticated;
select t.fails('bills: not for the counters', 'select import_petpooja_bills(d, t.rows(1), t.paid(1, 1, false)) from t.bl', 'Not allowed%');
select t.ok('bought: a shop sees nothing of another shop', (select count(*) = 0 from t.bu, bought_use((select id from locations where type = 'shop' and not public.can_see_location(id) limit 1), d, d)));
reset role;

-- an ingredient not bought for months keeps its last price instead of becoming free; a bill after the day asked for never counts
select t.ok('cost: the last bill still counts after 60 days', (select count(*) > 0 and bool_and(cost_p(x.item_id, x.last + 200) > 0) and bool_and(cost_p(x.item_id, x.first_ - 1) = 0)
  from (select l.item_id, max(b.bill_date) last, min(b.bill_date) first_ from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
         where b.status = 'history' and b.deleted_at is null and l.qty > 0 and l.amount_p > l.qty * l.factor and l.item_id is not null
           and not exists (select 1 from price_purchase p where p.item_id = l.item_id) and not exists (select 1 from price_transfer p where p.item_id = l.item_id)
           and not exists (select 1 from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id where l2.item_id = l.item_id and b2.status <> 'history') group by 1) x));

grant usage on schema t to anon; grant select on t.ids to anon;
set role anon;
select t.fails('access: signed out, nothing', 'select * from cash_closings', 'permission denied%');
reset role;
