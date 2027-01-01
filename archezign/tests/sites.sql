-- Run by tests/run.sh after checks.sql, in the same database and session. Every check raises if it fails.
reset role;
insert into auth.users values ('00000000-0000-0000-0000-000000000004','eng@test');
insert into members values ('00000000-0000-0000-0000-000000000004','Engineer','engineer');
insert into process (body) values ('{"steps":[],"stages":[]}');
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select save_site('{"site_id":"10000000-0000-0000-0000-000000000001","name":"Site A","active":true,"client":"C","kind":"turnkey","value_p":10000000,"start_on":"2026-12-01","finish_on":null,"received_p":500,"crew":["00000000-0000-0000-0000-000000000004"],
 "steps":[{"id":"40000000-0000-0000-0000-000000000001","no":1,"phase":"A","name":"Order","owner":"o","days":2,"onsite":false,"alongside":false,"skipped":false,"started_on":"2026-12-01","done_on":"2026-12-02","signed_on":"2026-12-02"},
          {"id":"40000000-0000-0000-0000-000000000002","no":2,"phase":"B","name":"Civil","owner":"s","days":9,"onsite":true,"alongside":false,"skipped":false}],
 "stages":[{"id":"50000000-0000-0000-0000-000000000001","no":1,"name":"Order","percent":10,"step_id":"40000000-0000-0000-0000-000000000001","held":false,"agreed":true},{"id":"50000000-0000-0000-0000-000000000002","no":2,"name":"End","percent":90,"step_id":"40000000-0000-0000-0000-000000000002","held":false,"agreed":true}]}');
select pg_temp.eq('site set up', (select (select count(*) from steps) || '/' || (select count(*) from stages) || '/' || (select amount_p from receipts)), '2/2/500');
select pg_temp.fails($q$select edit_step('40000000-0000-0000-0000-000000000002','{"owner":"x","days":9,"alongside":false,"skipped":true}')$q$, 'payment depends');
select pg_temp.fails($q$select sign_step('40000000-0000-0000-0000-000000000002', true)$q$, 'not finished');
select pg_temp.fails($q$select cancel_receipt((select id from receipts), 'x')$q$, 'Only the owner');

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000004';
select pg_temp.eq('engineer sees one site and no money', (select concat_ws('/', (select count(*) from sites), (select count(*) from steps), (select count(*) from bills), (select count(*) from vouchers), (select count(*) from vendors), (select count(*) from contracts), (select count(*) from stages), (select count(*) from receipts), (select count(*) from process), (select count(*) from history))), '1/2/0/0/0/0/0/0/0/0');
select pg_temp.fails($q$select save_bill('{"id":"20000000-0000-0000-0000-000000000009","vendor_name":"X"}')$q$, 'Sign in first');
select pg_temp.fails($q$select save_receipt('{}')$q$, 'Only the office');
select pg_temp.fails($q$select save_stages('10000000-0000-0000-0000-000000000001','[]')$q$, 'Only the office');
select pg_temp.fails($q$insert into sites (name) values ('mine')$q$, 'row-level security');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name) values ('sites', '10000000-0000-0000-0000-000000000002/a.jpg')$q$, 'row-level security');
select pg_temp.fails($q$insert into storage.objects (bucket_id, name) values ('bills', 'a.jpg')$q$, 'row-level security');
insert into storage.objects (bucket_id, name) values ('sites', '10000000-0000-0000-0000-000000000001/a.jpg');
select pg_temp.fails($q$select save_report('{"id":"60000000-0000-0000-0000-000000000009","site_id":"10000000-0000-0000-0000-000000000002","report_date":"2026-12-05","photos":["a"]}')$q$, 'not on your list');
select save_report('{"id":"60000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","report_date":"2026-12-05","photos":["a"],"moves":[{"step_id":"40000000-0000-0000-0000-000000000002","to":"done"},{"step_id":"40000000-0000-0000-0000-000000000001","to":"todo"}]}') from generate_series(1,2);
select pg_temp.eq('a report moves an open step, not a signed one', (select string_agg(coalesce(done_on::text, '-'), ' ' order by no) from steps), '2026-12-02 2026-12-05');
select pg_temp.fails($q$select sign_step('40000000-0000-0000-0000-000000000002', true)$q$, 'Only the office');
select save_task('{"id":"70000000-0000-0000-0000-000000000001","site_id":"10000000-0000-0000-0000-000000000001","kind":"snag","what":"Door","photos":["a"]}');
select save_task('{"id":"70000000-0000-0000-0000-000000000002","site_id":"10000000-0000-0000-0000-000000000001","kind":"labour","what":"Ceiling","qty":100.5,"unit":"sqft","who":"Ceiling team","photos":["a"]}');
select save_task('{"id":"70000000-0000-0000-0000-000000000003","site_id":"10000000-0000-0000-0000-000000000001","kind":"material","what":"Ply","qty":3,"unit":"nos","photos":[]}');
select pg_temp.fails($q$select move_task('70000000-0000-0000-0000-000000000002','{"to":"approved","rate_p":9500}')$q$, 'Only the office');
select pg_temp.fails($q$select move_task('70000000-0000-0000-0000-000000000003','{"to":"approved"}')$q$, 'Only the office');
select pg_temp.fails($q$select move_task('70000000-0000-0000-0000-000000000001','{"to":"done"}')$q$, 'Add a photo');

set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
select pg_temp.fails($q$select sign_step('40000000-0000-0000-0000-000000000002', true)$q$, 'open snags');
select move_task('70000000-0000-0000-0000-000000000001','{"to":"done","photos":["b"]}'); select move_task('70000000-0000-0000-0000-000000000001','{"to":"closed"}');
select sign_step('40000000-0000-0000-0000-000000000002', true);
select pg_temp.eq('signed off once snags are closed', (select (signed_on is not null)::text from steps where no = 2), 'true');
select move_task('70000000-0000-0000-0000-000000000002','{"to":"approved","rate_p":9500}');
select pg_temp.eq('approved work is a bill', (select b.total_p || ' ' || v.name || ' ' || (b.lines -> 0 ->> 'amount')::numeric(12,2) from tasks t join bills b on b.id = t.bill_id join vendors v on v.id = b.vendor_id), '954750 Ceiling team 9547.50');
select pg_temp.fails($q$select move_task('70000000-0000-0000-0000-000000000002','{"to":"approved","rate_p":9500}')$q$, 'already changed');
select move_task('70000000-0000-0000-0000-000000000003','{"to":"approved"}'); select move_task('70000000-0000-0000-0000-000000000003','{"to":"done","photos":["c"]}');
select match_bill('70000000-0000-0000-0000-000000000003', (select id from bills where bill_no = '12'));
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
select cancel_entry('bill', (select id from bills where bill_no = '12'), 'x'); select cancel_entry('bill', (select bill_id from tasks where kind = 'labour'), 'x');
select pg_temp.eq('cancelled bills let go', (select string_agg(state || coalesce(bill_id::text, ''), ' ' order by kind) from tasks where kind <> 'snag'), 'open done');
select save_stages('10000000-0000-0000-0000-000000000001','[{"id":"50000000-0000-0000-0000-000000000001","no":1,"name":"All","percent":100,"step_id":"40000000-0000-0000-0000-000000000001","held":false,"agreed":true}]');
select pg_temp.eq('stages replaced, old ones kept in history', (select (select count(*) from stages) || '/' || (select jsonb_array_length(old) from history where tbl = 'stages')), '1/2');
reset role; set role anon; select pg_temp.fails('select * from steps', 'permission denied'); select pg_temp.fails($q$select save_report('{}')$q$, 'permission denied'); reset role;
\echo ALL SITE CHECKS PASSED
