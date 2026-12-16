-- End-to-end test fixtures (local only, never production): the roles PostgREST needs, and three logins.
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
  ('00000000-0000-0000-0000-00000000e003', 'godown@staff.tharunam.app');
insert into profiles (id, full_name, login, role, location_ids, lang) values
  ('00000000-0000-0000-0000-00000000e001', 'Test Owner', 'owner', 'owner', '{}', 'en'),
  ('00000000-0000-0000-0000-00000000e002', 'Kathipara Counter', 'mchk', 'store', array[(select id from locations where name = 'MCH Kathipara')], 'en'),
  ('00000000-0000-0000-0000-00000000e003', 'Godown Desk', 'godown', 'godown', array[(select id from locations where name = 'Kathipara Godown')], 'en');
