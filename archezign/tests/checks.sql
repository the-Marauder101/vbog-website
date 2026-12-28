-- Run by tests/run.sh on a throwaway database. Every check raises if it fails.
\set ON_ERROR_STOP 1
insert into auth.users values ('00000000-0000-0000-0000-000000000001','owner@test'),('00000000-0000-0000-0000-000000000002','staff@test'),('00000000-0000-0000-0000-000000000003','stranger@test');
insert into members values ('00000000-0000-0000-0000-000000000001','Owner','owner'),('00000000-0000-0000-0000-000000000002','Staff','staff');
insert into sites (id, name) values ('10000000-0000-0000-0000-000000000001','Site A'),('10000000-0000-0000-0000-000000000002','Site B');
create function pg_temp.fails(q text, want text) returns void language plpgsql as $$
begin
  begin execute q; exception when others then
    if sqlerrm not ilike '%' || want || '%' then raise exception 'wrong error for %: %', q, sqlerrm; end if; return; end;
  raise exception 'should have failed: %', q;
end $$;
create function pg_temp.eq(what text, a text, b text) returns void language plpgsql as $$
begin if a is distinct from b then raise exception '%: got %, want %', what, a, b; end if; raise notice 'ok %', what; end $$;
grant all on schema public to authenticated;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000003';
select pg_temp.eq('stranger sees no sites', (select count(*) from sites)::text, '0');
select pg_temp.fails($q$select save_bill('{"id":"20000000-0000-0000-0000-000000000009","vendor_name":"X"}')$q$, 'Sign in first');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$insert into bills (id, site_id, vendor_id, bill_date, total_p, created_by) values (gen_random_uuid(), null, null, now(), 1, null)$q$, 'permission denied');
select pg_temp.fails($q$select find_vendor('sneaky')$q$, 'permission denied');
-- the same bill sent twice is one bill; vendor found whatever the case of its name
select save_bill('{"id":"20000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","gstin":"27AAAAA0000A1Z5","bill_no":"11","bill_date":"2026-12-20","total_p":500000}') from generate_series(1,2);
select save_bill('{"id":"20000000-0000-0000-0000-000000000002","site_id":"10000000-0000-0000-0000-000000000002","vendor_name":" tile house","bill_no":"12","bill_date":"2026-12-21","total_p":300000,"paid_mode":"cash"}');
select pg_temp.eq('two bills, one vendor', (select count(*) || '/' || count(distinct vendor_id) from bills), '2/1');
select pg_temp.eq('paid bill made a voucher', (select fy || '/' || no || ' ' || amount_p || ' ' || purpose from vouchers), '2026-27/1 300000 Bill 12');
select save_bill('{"id":"20000000-0000-0000-0000-000000000002","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","bill_no":"12","bill_date":"2026-12-21","total_p":310000,"paid_mode":"upi"}');
select save_bill('{"id":"20000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","bill_no":"11","bill_date":"2026-12-20","total_p":500000,"marks":["m1","m2"]}');
select save_bill('{"id":"20000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","bill_no":"11","bill_date":"2026-12-20","total_p":500000}');
select pg_temp.eq('photo marks are kept by a save that does not send them', (select marks::text from bills where bill_no = '11'), '{m1,m2}');
select pg_temp.eq('voucher follows its bill', (select no || ' ' || amount_p || ' ' || mode || ' ' || right(site_id::text, 1) from vouchers), '1 310000 upi 1');
select save_bill('{"id":"20000000-0000-0000-0000-000000000002","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","bill_no":"12","bill_date":"2026-12-21","total_p":310000}');
select pg_temp.eq('not paid after all', (select cancel_reason from vouchers), 'Bill changed to not paid');
select save_voucher('{"id":"30000000-0000-0000-0000-000000000001","voucher_date":"2026-12-22","site_id":"10000000-0000-0000-0000-000000000001","paid_to":"Ramesh","purpose":"Debris","mode":"cash","amount_p":80000}');
select save_voucher('{"id":"30000000-0000-0000-0000-000000000002","voucher_date":"2027-04-01","paid_to":"Tile House","is_vendor":true,"mode":"bank","amount_p":200000}');
select pg_temp.eq('numbers run per financial year', (select string_agg(fy || '/' || no, ' ' order by fy, no) from vouchers), '2026-27/1 2026-27/2 2027-28/1');
select pg_temp.fails($q$select save_voucher('{"id":"30000000-0000-0000-0000-000000000003","voucher_date":"2026-12-22","paid_to":"Ramesh","mode":"cash","amount_p":80000}')$q$, 'check constraint');
select pg_temp.fails($q$select cancel_entry('bill','20000000-0000-0000-0000-000000000001','x')$q$, 'Only the owner');
select pg_temp.eq('staff cannot read history', (select count(*) from history)::text, '0');
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select pg_temp.fails($q$select cancel_entry('bill','20000000-0000-0000-0000-000000000001',' ')$q$, 'reason');
select cancel_entry('bill','20000000-0000-0000-0000-000000000001','Entered twice');
select pg_temp.fails($q$select save_bill('{"id":"20000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","vendor_name":"Tile House","bill_date":"2026-12-20","total_p":1}')$q$, 'cancelled');
select pg_temp.eq('owner reads history', (select (count(*) > 4)::text from history), 'true');
reset role; set role anon;
select pg_temp.fails('select * from bills', 'permission denied');
reset role;
\echo ALL DATABASE CHECKS PASSED
