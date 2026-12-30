-- Test helpers and fixtures, loaded by tests/run_local.sh before each checks file.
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

