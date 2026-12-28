-- Archezign Bills: the whole database. Paste into the SQL editor of a NEW Supabase project and run once.
-- One bill or voucher is one row. Site and vendor ledgers are both read from those rows, so they cannot disagree.
-- Money is whole paise (_p columns).

create table members (            -- who may use the app; a login that is not listed here sees nothing
  id uuid primary key references auth.users (id) on delete cascade,
  name text not null,
  role text not null default 'staff' check (role in ('owner', 'staff'))
);
create table sites (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index sites_name on sites (lower(trim(name)));
create table vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null check (trim(name) <> ''),
  phone text not null default '',
  gstin text not null default '',
  opening_p bigint not null default 0,        -- owed to them before the first bill in this app
  created_at timestamptz not null default now()
);
create unique index vendors_name on vendors (lower(trim(name)));

create table bills (
  id uuid primary key,                         -- made on the phone, so a retry never saves a bill twice
  site_id uuid not null references sites (id),
  vendor_id uuid not null references vendors (id),
  bill_no text not null default '',
  bill_date date not null,
  total_p bigint not null check (total_p > 0),
  lines jsonb not null default '[]',           -- [{name, qty, unit, rate, amount}] in rupees, as on the paper
  note text not null default '',
  photos text[] not null default '{}',
  marks text[] not null default '{}',          -- fingerprints of the photos, to notice the same one again (web/src/marks.ts)
  reading jsonb,                               -- what the reader saw before anyone corrected it
  created_by uuid not null references members (id), created_at timestamptz not null default now(),
  updated_by uuid references members (id), updated_at timestamptz,
  cancelled_by uuid references members (id), cancelled_at timestamptz, cancel_reason text
);
create index bills_site on bills (site_id); create index bills_vendor on bills (vendor_id);

create table vouchers (
  id uuid primary key,
  fy text not null, no int not null,           -- 2026-27, 14: counted per financial year, never reused
  voucher_date date not null,
  site_id uuid references sites (id),          -- empty only for a vendor payment that covers several sites
  vendor_id uuid references vendors (id),      -- empty for labour, transport and other direct spending
  bill_id uuid unique references bills (id),   -- set when the bill was marked as already paid
  paid_to text not null check (trim(paid_to) <> ''),
  purpose text not null default '',
  mode text not null check (mode in ('cash', 'upi', 'bank')),
  amount_p bigint not null check (amount_p > 0),
  photos text[] not null default '{}',
  created_by uuid not null references members (id), created_at timestamptz not null default now(),
  updated_by uuid references members (id), updated_at timestamptz,
  cancelled_by uuid references members (id), cancelled_at timestamptz, cancel_reason text,
  unique (fy, no),
  check (site_id is not null or vendor_id is not null)
);
create index vouchers_site on vouchers (site_id); create index vouchers_vendor on vouchers (vendor_id);

create table history (             -- the row as it was before each change
  id bigint generated always as identity primary key,
  at timestamptz not null default now(), by_id uuid default auth.uid(),
  tbl text not null, row_id uuid not null, old jsonb not null
);
create function keep_history() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if to_jsonb(old) is distinct from to_jsonb(new) then insert into history (tbl, row_id, old) values (tg_table_name, old.id, to_jsonb(old)); end if;
  return new;
end $$;
create trigger h before update on sites for each row execute function keep_history();
create trigger h before update on vendors for each row execute function keep_history();
create trigger h before update on bills for each row execute function keep_history();
create trigger h before update on vouchers for each row execute function keep_history();

-- ---------- who may do what ----------
create function is_member() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where id = auth.uid()) $$;
create function is_owner() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from members where id = auth.uid() and role = 'owner') $$;

-- ---------- saving ----------
create function find_vendor(p_name text, p_gstin text default '') returns uuid language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  insert into vendors (name, gstin) values (trim(p_name), coalesce(p_gstin, '')) on conflict (lower(trim(name))) do nothing;
  select id into v from vendors where lower(trim(name)) = lower(trim(p_name));
  update vendors set gstin = p_gstin where id = v and gstin = '' and coalesce(p_gstin, '') <> '';
  return v;
end $$;

create function next_no(p_fy text) returns int language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('voucher ' || p_fy));
  return (select coalesce(max(no), 0) + 1 from vouchers where fy = p_fy);
end $$;
create function fy_of(d date) returns text language sql immutable as $$
  select y || '-' || lpad(((y + 1) % 100)::text, 2, '0') from (select extract(year from d - interval '3 months')::int y) t $$;

create function save_voucher(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := (p ->> 'id')::uuid; d date := (p ->> 'voucher_date')::date; v_vendor uuid; o vouchers;
begin
  if not is_member() then raise exception 'Sign in first'; end if;
  if coalesce((p ->> 'is_vendor')::boolean, false) then v_vendor := find_vendor(p ->> 'paid_to'); end if;
  select * into o from vouchers where id = v_id for update;
  if o.cancelled_at is not null then raise exception 'This voucher was cancelled'; end if;
  if o.bill_id is not null then raise exception 'Change this payment on its bill'; end if;
  if o.id is null then
    insert into vouchers (id, fy, no, voucher_date, site_id, vendor_id, paid_to, purpose, mode, amount_p, photos, created_by)
    values (v_id, fy_of(d), next_no(fy_of(d)), d, (p ->> 'site_id')::uuid, v_vendor, trim(p ->> 'paid_to'), coalesce(p ->> 'purpose', ''), p ->> 'mode',
      (p ->> 'amount_p')::bigint, array(select jsonb_array_elements_text(coalesce(p -> 'photos', '[]'))), auth.uid());
  else
    if fy_of(d) <> o.fy then raise exception 'Keep the date inside financial year %, or cancel this voucher and make a new one', o.fy; end if;
    update vouchers set voucher_date = d, site_id = (p ->> 'site_id')::uuid, vendor_id = v_vendor, paid_to = trim(p ->> 'paid_to'),
      purpose = coalesce(p ->> 'purpose', ''), mode = p ->> 'mode', amount_p = (p ->> 'amount_p')::bigint,
      photos = array(select jsonb_array_elements_text(coalesce(p -> 'photos', '[]'))), updated_by = auth.uid(), updated_at = now() where id = v_id;
  end if;
  return v_id;
end $$;

-- paid_mode set: the bill was paid on the spot, so its voucher is made (or kept in step) here, in the same transaction.
create function save_bill(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare
  b_id uuid := (p ->> 'id')::uuid; d date := (p ->> 'bill_date')::date; v_vendor uuid; o bills; v vouchers; m text := nullif(p ->> 'paid_mode', '');
begin
  if not is_member() then raise exception 'Sign in first'; end if;
  v_vendor := find_vendor(p ->> 'vendor_name', p ->> 'gstin');
  select * into o from bills where id = b_id for update;
  if o.cancelled_at is not null then raise exception 'This bill was cancelled'; end if;
  insert into bills (id, site_id, vendor_id, bill_no, bill_date, total_p, lines, note, photos, marks, reading, created_by)
  values (b_id, (p ->> 'site_id')::uuid, v_vendor, coalesce(trim(p ->> 'bill_no'), ''), d, (p ->> 'total_p')::bigint, coalesce(p -> 'lines', '[]'),
    coalesce(p ->> 'note', ''), array(select jsonb_array_elements_text(coalesce(p -> 'photos', '[]'))),
    array(select jsonb_array_elements_text(coalesce(p -> 'marks', '[]'))), p -> 'reading', auth.uid())
  on conflict (id) do update set site_id = excluded.site_id, vendor_id = excluded.vendor_id, bill_no = excluded.bill_no, bill_date = excluded.bill_date,
    total_p = excluded.total_p, lines = excluded.lines, note = excluded.note, photos = excluded.photos,
    marks = case when p ? 'marks' then excluded.marks else bills.marks end, updated_by = auth.uid(), updated_at = now();

  select * into v from vouchers where bill_id = b_id;
  if m is not null and v.id is null then
    insert into vouchers (id, fy, no, voucher_date, site_id, vendor_id, bill_id, paid_to, purpose, mode, amount_p, created_by)
    select gen_random_uuid(), fy_of(d), next_no(fy_of(d)), d, b.site_id, b.vendor_id, b.id, n.name,
      case when b.bill_no = '' then 'Bill paid' else 'Bill ' || b.bill_no end, m, b.total_p, auth.uid()
    from bills b join vendors n on n.id = b.vendor_id where b.id = b_id;
  elsif m is not null then        -- the voucher keeps its own date, which decided its number
    update vouchers x set site_id = b.site_id, vendor_id = b.vendor_id, paid_to = n.name, mode = m, amount_p = b.total_p,
      purpose = case when b.bill_no = '' then 'Bill paid' else 'Bill ' || b.bill_no end, updated_by = auth.uid(), updated_at = now(),
      cancelled_at = null, cancelled_by = null, cancel_reason = null
    from bills b join vendors n on n.id = b.vendor_id where b.id = b_id and x.id = v.id;
  elsif v.id is not null and v.cancelled_at is null then
    update vouchers set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'Bill changed to not paid' where id = v.id;
  end if;
  return b_id;
end $$;

-- Nothing is deleted: a cancelled entry stays visible with its reason and leaves both ledgers.
create function cancel_entry(p_kind text, p_id uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Only the owner can cancel an entry'; end if;
  if trim(coalesce(p_reason, '')) = '' then raise exception 'Give a reason'; end if;
  if p_kind = 'bill' then
    update bills set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = trim(p_reason) where id = p_id and cancelled_at is null;
    update vouchers set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = 'Bill cancelled: ' || trim(p_reason) where bill_id = p_id and cancelled_at is null;
  else
    if exists (select 1 from vouchers where id = p_id and bill_id is not null) then raise exception 'Change this payment on its bill'; end if;
    update vouchers set cancelled_at = now(), cancelled_by = auth.uid(), cancel_reason = trim(p_reason) where id = p_id and cancelled_at is null;
  end if;
end $$;

-- ---------- access rules ----------
alter table members enable row level security; alter table sites enable row level security; alter table vendors enable row level security;
alter table bills enable row level security; alter table vouchers enable row level security; alter table history enable row level security;
create policy see on members for select to authenticated using (is_member());
create policy see on sites for select to authenticated using (is_member());
create policy add on sites for insert to authenticated with check (is_member());
create policy fix on sites for update to authenticated using (is_member()) with check (is_member());
create policy see on vendors for select to authenticated using (is_member());
create policy fix on vendors for update to authenticated using (is_member()) with check (is_member());
create policy see on bills for select to authenticated using (is_member());
create policy see on vouchers for select to authenticated using (is_member());
create policy see on history for select to authenticated using (is_owner());
revoke all on members, sites, vendors, bills, vouchers, history from anon, authenticated;
grant select on members, sites, vendors, bills, vouchers, history to authenticated;
grant insert (id, name, active), update (name, active) on sites to authenticated;
grant update (name, phone, gstin, opening_p) on vendors to authenticated;
revoke all on function is_member(), is_owner(), find_vendor(text, text), next_no(text), fy_of(date), keep_history(),
  save_voucher(jsonb), save_bill(jsonb), cancel_entry(text, uuid, text) from public, anon, authenticated;
grant execute on function is_member(), is_owner(), save_voucher(jsonb), save_bill(jsonb), cancel_entry(text, uuid, text) to authenticated;

-- ---------- bill photos: a private bucket, members only ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bills', 'bills', false, 15728640, array['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/pdf']);
create policy bills_add on storage.objects for insert to authenticated with check (bucket_id = 'bills' and public.is_member());
create policy bills_see on storage.objects for select to authenticated using (bucket_id = 'bills' and public.is_member());
