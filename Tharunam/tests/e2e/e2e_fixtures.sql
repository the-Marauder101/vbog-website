-- End-to-end test fixtures (local only, never production): the roles PostgREST needs, and five logins.
do $$ begin
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator login noinherit password 'e2e'; end if;
end $$;
grant anon, authenticated, service_role to authenticator;
grant usage on schema public, auth, storage to service_role;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;
grant execute on function auth.uid() to service_role;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-00000000e001', 'owner@staff.tharunam.app'),
  ('00000000-0000-0000-0000-00000000e002', 'mchk@staff.tharunam.app'),
  ('00000000-0000-0000-0000-00000000e003', 'godown@staff.tharunam.app'),
  ('00000000-0000-0000-0000-00000000e004', 'nawaz@staff.tharunam.app'),
  ('00000000-0000-0000-0000-00000000e005', 'accounts@staff.tharunam.app');
insert into profiles (id, full_name, login, role, location_ids, lang) values
  ('00000000-0000-0000-0000-00000000e001', 'Test Owner', 'owner', 'owner', '{}', 'en'),
  ('00000000-0000-0000-0000-00000000e002', 'Kathipara Counter', 'mchk', 'store', array[(select id from locations where name = 'MCH Kathipara')], 'en'),
  ('00000000-0000-0000-0000-00000000e003', 'Godown Desk', 'godown', 'godown', array[(select id from locations where name = 'Kathipara Godown')], 'en'),
  ('00000000-0000-0000-0000-00000000e004', 'Nawaz Test', 'nawaz', 'discrepancy', '{}', 'en'),
  ('00000000-0000-0000-0000-00000000e005', 'Accounts Desk', 'accounts', 'finance', '{}', 'en');

-- One full day at MCH Avenue, so the dashboard has numbers to show: yesterday 200 coffees were sold (cash ₹3,000, UPI ₹1,000),
-- each needs 0.1 l of milk. The counts say 25 l went, sales say 20 l: 5 l slipped. The drawer was ₹200 short.
insert into menu_items (brand_id, name) select brand_id, 'E2E Coffee' from locations where name = 'MCH Avenue';
insert into recipes (menu_item_id, valid_from) select id, ist_business_date(now()) - 30 from menu_items where name = 'E2E Coffee';
insert into recipe_lines (recipe_id, item_id, qty_base)
  select r.id, i.id, 0.1 from recipes r join menu_items m on m.id = r.menu_item_id and m.name = 'E2E Coffee', items i where i.name = 'FCM 3000 ML';
insert into sales_orders (location_id, source, external_id, business_date, ordered_at, gross_p, total_p, payment_type, order_from)
  select l.id, 'petpooja_push', x.e, ist_business_date(now()) - 1, now() - interval '1 day', x.p, x.p, x.pay, 'POS'
    from locations l, (values ('E2E-Y1', 300000, 'Cash'), ('E2E-Y2', 100000, 'UPI')) x(e, p, pay) where l.name = 'MCH Avenue';
insert into sales_lines (order_id, menu_item_id, name, qty, price_p, total_p)
  select o.id, m.id, m.name, o.total_p / 2000, 2000, o.total_p from sales_orders o, menu_items m where o.external_id like 'E2E-Y%' and m.name = 'E2E Coffee';
insert into stock_counts (location_id, kind, business_date) select id, 'nightly', ist_business_date(now()) - g from locations, generate_series(1, 2) g where name = 'MCH Avenue';
insert into stock_count_lines (count_id, item_id, qty)
  select c.id, i.id, case when c.business_date = ist_business_date(now()) - 1 then 15 else 40 end from stock_counts c join locations l on l.id = c.location_id and l.name = 'MCH Avenue', items i where i.name = 'FCM 3000 ML';
insert into cash_closings (location_id, business_date, cash_p, kept_p) select id, ist_business_date(now()) - 1, 280000, 50000 from locations where name = 'MCH Avenue';

-- A recipe with an open question, and an ingredient bought in bottles but weighed in grams
insert into unit_conversions (item_id, unit, factor) select id, 'g', 1.0 / 750 from items where name = 'MALAS Strawberry Crush 750ml x12' on conflict do nothing;
insert into menu_items (brand_id, name, selling_price_p) select id, 'E2E Shake', 14900 from brands where name = 'Juice World';
insert into recipes (menu_item_id, valid_from, note) select id, ist_business_date(now()) - 30, 'Check: is it 25 g of crush?' from menu_items where name = 'E2E Shake';
insert into recipe_lines (recipe_id, item_id, qty_base)
  select r.id, i.id, x.n from recipes r join menu_items m on m.id = r.menu_item_id and m.name = 'E2E Shake',
    (values ('MALAS Strawberry Crush 750ml x12', 25.0 / 750), ('Sugar', 0.02)) x(name, n) join items i on i.name = x.name;
