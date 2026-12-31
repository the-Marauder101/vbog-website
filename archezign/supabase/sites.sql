-- Sites as the system of record: plan, progress, client payments, site reports, material, contractor work, snags, drawings.
-- Run ONCE on a database that already has setup.sql. It only adds: no existing row is changed and the bills app keeps working.
-- Then load the firm's own steps and payment stages into "process" (private, never in this repository).
begin;

-- A site engineer is a login that sees only the sites given to it, and never money.
alter table members drop constraint members_role_check;
alter table members add constraint members_role_check check (role in ('owner', 'staff', 'engineer'));
-- "member" in every older rule means the office. Engineers therefore get no bills, vouchers, vendors or bill photos.
create or replace function is_member() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where id = auth.uid() and role in ('owner', 'staff')) $$;

create table crew (site_id uuid not null references sites (id), member_id uuid not null references members (id) on delete cascade, primary key (site_id, member_id));
create function can_site(p text) returns boolean language sql stable security definer set search_path = public as $$
  select is_member() or exists (select 1 from crew c join members m on m.id = c.member_id where c.site_id::text = p and m.id = auth.uid()) $$;
create function is_listed() returns boolean language sql stable security definer set search_path = public as $$ select exists (select 1 from members where id = auth.uid()) $$;

create table process (id int primary key default 1 check (id = 1), body jsonb not null);   -- the usual steps and payment stages, copied to each new site
create table jobs (
  site_id uuid primary key references sites (id), client text not null default '', phone text not null default '', address text not null default '',
  kind text not null check (kind in ('turnkey', 'design')), start_on date not null, finish_on date
);
create table contracts (site_id uuid primary key references sites (id), value_p bigint not null check (value_p > 0));
create table steps (
  id uuid primary key, site_id uuid not null references sites (id), no int not null, phase text not null, name text not null, owner text not null default '',
  days int not null check (days > 0), onsite boolean not null default false, alongside boolean not null default false, skipped boolean not null default false,
  started_on date, done_on date, signed_on date, signed_by uuid references members (id),
  check (done_on is null or started_on <= done_on), check (signed_on is null or done_on is not null)
);
create index steps_site on steps (site_id);
create table stages (
  id uuid primary key, site_id uuid not null references sites (id), no int not null, name text not null check (trim(name) <> ''),
  percent numeric check (percent > 0), amount_p bigint check (amount_p > 0), step_id uuid not null references steps (id),
  held boolean not null default false, release_on date, agreed boolean not null default true, check ((percent is null) <> (amount_p is null))
);
create index stages_site on stages (site_id);
create table receipts (
  id uuid primary key, site_id uuid not null references sites (id), received_on date not null, amount_p bigint not null check (amount_p > 0),
  mode text not null check (mode in ('cash', 'upi', 'bank')), ref text not null default '', photos text[] not null default '{}',
  created_by uuid not null references members (id), created_at timestamptz not null default now(), cancelled_by uuid references members (id), cancelled_at timestamptz, cancel_reason text
);
create table reports (
  id uuid primary key, site_id uuid not null references sites (id), report_date date not null, note text not null default '', stuck text not null default '', crew int,
  photos text[] not null check (cardinality(photos) > 0), moves jsonb not null default '[]', created_by uuid not null references members (id), created_at timestamptz not null default now()
);
create index reports_site on reports (site_id);
create table docs (
  id uuid primary key, site_id uuid not null references sites (id), kind text not null check (kind in ('photo', 'drawing')), title text not null default '', path text not null,
  created_by uuid not null references members (id), created_at timestamptz not null default now()
);
create table tasks (
  id uuid primary key, site_id uuid not null references sites (id), kind text not null check (kind in ('material', 'labour', 'snag')), what text not null check (trim(what) <> ''),
  qty numeric check (qty > 0), unit text not null default '', who text not null default '', need_by date, photos text[] not null default '{}',
  state text not null default 'open' check (state in ('open', 'approved', 'refused', 'done', 'closed')), done_on date, note text not null default '', bill_id uuid references bills (id),
  created_by uuid not null references members (id), created_at timestamptz not null default now(), moved_by uuid references members (id)
);
create index tasks_site on tasks (site_id); create index tasks_bill on tasks (bill_id);
create trigger h before update on steps for each row execute function keep_history();
create trigger h before update on receipts for each row execute function keep_history();
create trigger h before update on tasks for each row execute function keep_history();

create function office() returns void language plpgsql stable set search_path = public as $$ begin if not is_member() then raise exception 'Only the office can do this'; end if; end $$;
create function india_today() returns date language sql stable as $$ select (now() at time zone 'Asia/Kolkata')::date $$;
create function texts(p jsonb) returns text[] language sql immutable as $$ select array(select jsonb_array_elements_text(coalesce(p, '[]'))) $$;

-- steps and stages come along only when the site gets its plan; after that they are changed one by one
create function save_site(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare s uuid := (p ->> 'site_id')::uuid;
begin
  perform office();
  insert into sites (id, name, active) values (s, trim(p ->> 'name'), (p ->> 'active')::boolean) on conflict (id) do update set name = excluded.name, active = excluded.active;
  insert into history (tbl, row_id, old) select 'jobs', s, to_jsonb(j) || to_jsonb(c) from jobs j join contracts c using (site_id) where site_id = s;
  insert into jobs values (s, coalesce(p ->> 'client', ''), coalesce(p ->> 'phone', ''), coalesce(p ->> 'address', ''), p ->> 'kind', (p ->> 'start_on')::date, (p ->> 'finish_on')::date)
    on conflict (site_id) do update set client = excluded.client, phone = excluded.phone, address = excluded.address, kind = excluded.kind, start_on = excluded.start_on, finish_on = excluded.finish_on;
  insert into contracts values (s, (p ->> 'value_p')::bigint) on conflict (site_id) do update set value_p = excluded.value_p;
  delete from crew where site_id = s;
  insert into crew select s, m.id from members m where m.role = 'engineer' and m.id::text = any (texts(p -> 'crew'));
  if p ? 'steps' and not exists (select 1 from steps where site_id = s) then
    insert into steps select x.id, s, x.no, x.phase, x.name, x.owner, x.days, x.onsite, x.alongside, x.skipped, x.started_on, x.done_on, x.signed_on, case when x.signed_on is null then null else auth.uid() end from jsonb_populate_recordset(null::steps, p -> 'steps') x;
    insert into stages select x.id, s, x.no, x.name, x.percent, x.amount_p, x.step_id, x.held, x.release_on, x.agreed from jsonb_populate_recordset(null::stages, p -> 'stages') x;
    if (p ->> 'received_p')::bigint > 0 then
      insert into receipts (id, site_id, received_on, amount_p, mode, ref, created_by) values (gen_random_uuid(), s, india_today(), (p ->> 'received_p')::bigint, 'bank', 'Total before this app', auth.uid()); end if;
  end if;
end $$;

create function edit_step(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare d date := (p ->> 'done_on')::date;
begin
  perform office();
  if (p ->> 'skipped')::boolean and exists (select 1 from stages where step_id = p_id) then raise exception 'A client payment depends on this step'; end if;
  update steps set owner = p ->> 'owner', days = (p ->> 'days')::int, alongside = (p ->> 'alongside')::boolean, skipped = (p ->> 'skipped')::boolean, started_on = (p ->> 'started_on')::date, done_on = d,
    signed_on = case when d is null then null else signed_on end, signed_by = case when d is null then null else signed_by end where id = p_id;
end $$;

-- Signing off is what makes a client payment due. The last paid step waits until every snag is closed.
create function sign_step(p_id uuid, p_ok boolean) returns void language plpgsql security definer set search_path = public as $$
declare s steps;
begin
  perform office();
  select * into s from steps where id = p_id for update;
  if s.done_on is null then raise exception 'This step is not finished yet'; end if;
  if not p_ok then update steps set done_on = null, signed_on = null, signed_by = null where id = p_id; return; end if;
  if s.no = (select max(x.no) from stages g join steps x on x.id = g.step_id where g.site_id = s.site_id)
    and exists (select 1 from tasks where site_id = s.site_id and kind = 'snag' and state <> 'closed') then raise exception 'Close the open snags first'; end if;
  update steps set signed_on = india_today(), signed_by = auth.uid() where id = p_id;
end $$;

create function save_stages(p_site uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform office();
  if exists (select 1 from jsonb_populate_recordset(null::stages, p) x where not exists (select 1 from steps where id = x.step_id and site_id = p_site and not skipped)) then raise exception 'Pick a step of this site for each payment'; end if;
  insert into history (tbl, row_id, old) select 'stages', p_site, coalesce(jsonb_agg(g), '[]') from stages g where site_id = p_site;
  delete from stages where site_id = p_site;
  insert into stages select x.id, p_site, x.no, x.name, x.percent, x.amount_p, x.step_id, x.held, x.release_on, x.agreed from jsonb_populate_recordset(null::stages, p) x;
end $$;

create function save_receipt(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  perform office();
  insert into receipts (id, site_id, received_on, amount_p, mode, ref, photos, created_by) values ((p ->> 'id')::uuid, (p ->> 'site_id')::uuid, (p ->> 'received_on')::date, (p ->> 'amount_p')::bigint, p ->> 'mode', coalesce(p ->> 'ref', ''), texts(p -> 'photos'), auth.uid())
    on conflict (id) do nothing;
end $$;
create function cancel_receipt(p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner can cancel an entry'; end if;
  update receipts set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = p_reason where id = p_id and cancelled_at is null;
end $$;

-- A report sent twice from a phone with poor signal counts once. A step already signed off is not moved by a report.
create function save_report(p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare s uuid := (p ->> 'site_id')::uuid; d date := (p ->> 'report_date')::date; n int;
begin
  if not can_site(s::text) then raise exception 'This site is not on your list'; end if;
  if d > india_today() then raise exception 'The report date is in the future'; end if;
  insert into reports (id, site_id, report_date, note, stuck, crew, photos, moves, created_by) values ((p ->> 'id')::uuid, s, d, coalesce(p ->> 'note', ''), coalesce(p ->> 'stuck', ''), (p ->> 'crew')::int, texts(p -> 'photos'), coalesce(p -> 'moves', '[]'), auth.uid())
    on conflict (id) do nothing;
  get diagnostics n = row_count; if n = 0 then return; end if;
  update steps x set started_on = case m.go when 'todo' then null else least(coalesce(x.started_on, d), d) end, done_on = case m.go when 'done' then d end
    from (select (e ->> 'step_id')::uuid id, e ->> 'to' go from jsonb_array_elements(coalesce(p -> 'moves', '[]')) e) m where x.id = m.id and x.site_id = s and x.signed_on is null;
end $$;

create function add_docs(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from jsonb_array_elements(p) e where not can_site(e ->> 'site_id') or (e ->> 'kind' = 'drawing' and not is_member())) then raise exception 'You cannot add this here'; end if;
  insert into docs (id, site_id, kind, title, path, created_by) select (e ->> 'id')::uuid, (e ->> 'site_id')::uuid, e ->> 'kind', coalesce(e ->> 'title', ''), e ->> 'path', auth.uid() from jsonb_array_elements(p) e;
end $$;

create function save_task(p jsonb) returns void language plpgsql security definer set search_path = public as $$
begin
  if not can_site(p ->> 'site_id') then raise exception 'This site is not on your list'; end if;
  insert into tasks (id, site_id, kind, what, qty, unit, who, need_by, photos, created_by) values ((p ->> 'id')::uuid, (p ->> 'site_id')::uuid, p ->> 'kind', p ->> 'what', (p ->> 'qty')::numeric, coalesce(p ->> 'unit', ''), coalesce(p ->> 'who', ''), (p ->> 'need_by')::date, texts(p -> 'photos'), auth.uid())
    on conflict (id) do nothing;
end $$;

-- Approved contractor work becomes an ordinary bill of that contractor, so it is owed in the same ledgers as everything else.
create function move_task(p_id uuid, p jsonb) returns void language plpgsql security definer set search_path = public as $$
declare t tasks; go text := p ->> 'to'; rate bigint := coalesce((p ->> 'rate_p')::bigint, 0); b uuid; pics text[] := texts(p -> 'photos'); step text;
begin
  select * into t from tasks where id = p_id for update;
  if t.id is null or not can_site(t.site_id::text) then raise exception 'This site is not on your list'; end if;
  step := t.kind || ' ' || t.state || ' ' || go;
  if step not in ('material open approved', 'material open refused', 'material approved done', 'labour open approved', 'labour open refused', 'snag open done', 'snag done closed', 'snag done open') then raise exception 'This was already changed. Open it again'; end if;
  if step not in ('material approved done', 'snag open done') then perform office(); elsif cardinality(pics) = 0 then raise exception 'Add a photo'; end if;
  b := t.bill_id;
  if step = 'labour open approved' then
    if rate <= 0 then raise exception 'Add the rate'; end if;
    b := gen_random_uuid();
    perform save_bill(jsonb_build_object('id', b, 'site_id', t.site_id, 'vendor_name', t.who, 'bill_date', india_today(), 'total_p', round(t.qty * rate), 'note', 'Work approved from the site', 'photos', to_jsonb(t.photos),
      'lines', jsonb_build_array(jsonb_build_object('name', t.what, 'qty', t.qty, 'unit', t.unit, 'rate', rate / 100.0, 'amount', round(t.qty * rate) / 100))));
  end if;
  update tasks set state = go, bill_id = b, photos = photos || pics, note = coalesce(nullif(p ->> 'note', ''), note), moved_by = auth.uid(), done_on = case when go = 'done' then india_today() when go = 'open' then null else done_on end where id = p_id;
end $$;
create function match_bill(p_id uuid, p_bill uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform office();
  if p_bill is not null and not exists (select 1 from bills b join tasks t on t.site_id = b.site_id where b.id = p_bill and t.id = p_id and b.cancelled_at is null) then raise exception 'That bill is for another site'; end if;
  update tasks set bill_id = p_bill where id = p_id and kind = 'material' and state = 'done';
end $$;
-- A cancelled bill lets go of its delivery, and sends contractor work back for approval.
create function free_tasks() returns trigger language plpgsql security definer set search_path = public as $$
begin
  update tasks set bill_id = null, state = case when kind = 'labour' then 'open' else state end where bill_id = new.id;
  return null;
end $$;
create trigger free after update on bills for each row when (new.cancelled_at is not null and old.cancelled_at is null) execute function free_tasks();

-- ---------- access rules ----------
do $$ declare t text; begin
  foreach t in array array['crew', 'process', 'jobs', 'contracts', 'steps', 'stages', 'receipts', 'reports', 'docs', 'tasks'] loop
    execute format('alter table %I enable row level security; revoke all on %I from anon, authenticated; grant select on %I to authenticated', t, t, t);
    execute format('create policy see on %I for select to authenticated using (%s)', t, case when t in ('process', 'contracts', 'stages', 'receipts') then 'is_member()' else 'can_site(site_id::text)' end);
  end loop;
end $$;
create policy engineer_sees on sites for select to authenticated using (can_site(id::text));
create policy names on members for select to authenticated using (is_listed());
revoke all on function can_site(text), is_listed(), office(), india_today(), texts(jsonb), save_site(jsonb), edit_step(uuid, jsonb), sign_step(uuid, boolean), save_stages(uuid, jsonb), save_receipt(jsonb), cancel_receipt(uuid, text),
  save_report(jsonb), add_docs(jsonb), save_task(jsonb), move_task(uuid, jsonb), match_bill(uuid, uuid), free_tasks() from public, anon, authenticated;
grant execute on function can_site(text), is_listed(), save_site(jsonb), edit_step(uuid, jsonb), sign_step(uuid, boolean), save_stages(uuid, jsonb), save_receipt(jsonb), cancel_receipt(uuid, text),
  save_report(jsonb), add_docs(jsonb), save_task(jsonb), move_task(uuid, jsonb), match_bill(uuid, uuid) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('sites', 'sites', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);
create policy sites_add on storage.objects for insert to authenticated with check (bucket_id = 'sites' and public.can_site(split_part(name, '/', 1)));
create policy sites_see on storage.objects for select to authenticated using (bucket_id = 'sites' and public.can_site(split_part(name, '/', 1)));
commit;
