-- Tharunam Ops: complete database setup.
-- Paste this whole file into the Supabase SQL editor of a NEW, EMPTY project and run it once.
-- Generated from supabase/migrations by build_setup.sh. Do not edit by hand.

begin;

-- ######## migrations/0001_tables.sql ########
-- Tharunam Ops: tables (PRD §7).
-- Money is integer paise (bigint, columns end in _p). Quantities are numeric in the item's base unit (qty_base)
-- or as written on the paper (qty + unit + factor). Every row records who made it and when; documents are never
-- deleted, only voided (deleted_at). Every write goes through a function in 0002_logic.sql.

create extension if not exists pgcrypto;

-- ---------- settings and people ----------
create table settings (
  key text primary key,
  value jsonb not null,
  note text
);

create table zones (
  id uuid primary key default gen_random_uuid(),
  name text not null unique
);

create table brands (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  short_name text,
  franchise boolean not null default true,
  royalty_pct numeric(5,2) not null default 0,
  royalty_basis text not null default 'net' check (royalty_basis in ('net','gross')),
  notes text
);

-- A location is anywhere stock sits: each brand counter is its own location (brand staff keep their own stock),
-- grouped into a site (e.g. "Avenue Centre Shop") for shared costs.
create table locations (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  type text not null check (type in ('shop','godown','home_store','central_kitchen','staff_kitchen')),
  zone_id uuid references zones,
  brand_id uuid references brands,
  site text,                         -- shared-cost group; null = stands alone
  address text,
  aliases text[] not null default '{}',   -- text seen on bills ("JUICE KATHIPARA", "Mansukh Guindy")
  close_time time not null default '23:00',
  count_grace_min int not null default 30,
  petpooja_rest_id text,             -- Petpooja restaurant id, when the brand gives access
  petpooja_token text unique default encode(gen_random_bytes(18), 'hex'),  -- secret in the webhook URL
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table billing_entities (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  gstin text,
  address text,
  approved boolean not null default false,
  aliases text[] not null default '{}',
  notes text
);

create table profiles (
  id uuid primary key,               -- = auth.users.id
  full_name text not null,
  login text unique,
  role text not null check (role in ('owner','finance','admin','godown','store','discrepancy','data_entry')),
  location_ids uuid[] not null default '{}',   -- for store and godown users: what they may see and act on
  lang text not null default 'en' check (lang in ('en','hi','ta')),
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Transfer parties: the names the godown invoices ("MCH Staff Kathipara" is a staff party of the MCH Kathipara shop).
create table parties (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  type text not null check (type in ('counter','staff','others')),
  location_id uuid references locations,
  aliases text[] not null default '{}',
  active boolean not null default true
);

-- ---------- vendors and items ----------
create table vendors (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  aliases text[] not null default '{}',
  gstin text,
  mode text not null default 'account' check (mode in ('account','cash')),
  cycle text not null default 'monthly' check (cycle in ('bill_to_bill','immediate','weekly','10d','15d','monthly')),
  credit_days int,                   -- overrides the cycle's default when set
  bill_style text not null default 'printed'
    check (bill_style in ('printed','thermal','handwritten_estimate','credit_slip','qty_only_challan','internal')),
  default_billing_entity_id uuid references billing_entities,
  delivers_to text not null default 'shop' check (delivers_to in ('shop','godown','both')),
  serves text,                       -- free text until confirmed (PRD §16 Q11)
  phone text,
  is_internal boolean not null default false,   -- the godown's own invoices (J.S Ventures)
  active boolean not null default true,
  notes text
);

create table items (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  name_hi text,
  name_ta text,
  aliases text[] not null default '{}',
  category text not null default 'food' check (category in (
    'beverage_raw','food','bakery','dairy','produce','disposables','packaging','spices','provisions',
    'housekeeping','hygiene','equipment','serveware','staff_food','other')),
  base_unit text not null default 'pcs',        -- kg, l, pcs, pkt, btl ...
  high_value boolean not null default false,
  shelf_life_days int,
  max_qty_per_bill numeric,          -- above this a bill line is flagged as a likely keying error
  verified boolean not null default false,      -- false = created from photo-read history, not yet checked
  active boolean not null default true,
  created_at timestamptz not null default now()
);

create table unit_conversions (
  item_id uuid not null references items on delete cascade,
  unit text not null,                -- as written on bills, lower case ("crate", "3l pkt", "box")
  factor numeric not null check (factor > 0),   -- base units per one of these
  primary key (item_id, unit)
);

-- purchase prices (vendor → godown/shop) and transfer prices (godown → shop). One active price per key per date.
create table price_purchase (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid references vendors,           -- null = any vendor (e.g. the godown's own price sheet)
  item_id uuid not null references items,
  unit text not null default '',
  price_p bigint not null check (price_p >= 0),
  valid_from date not null,
  set_by uuid, set_at timestamptz not null default now(),
  reason text
);
create unique index price_purchase_one on price_purchase (coalesce(vendor_id, '00000000-0000-0000-0000-000000000000'::uuid), item_id, unit, valid_from);

create table price_transfer (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references items,
  party_id uuid references parties,  -- null = every party
  price_p bigint not null check (price_p >= 0),
  valid_from date not null,
  set_by uuid, set_at timestamptz not null default now(),
  reason text
);
create unique index price_transfer_one on price_transfer (item_id, coalesce(party_id, '00000000-0000-0000-0000-000000000000'::uuid), valid_from);

-- ---------- menu, recipes ----------
create table menu_items (
  id uuid primary key default gen_random_uuid(),
  brand_id uuid not null references brands,
  name text not null,
  petpooja_item_id text,
  aliases text[] not null default '{}',   -- names seen in Petpooja sales for this item
  selling_price_p bigint,
  active boolean not null default true,
  unique (brand_id, name)
);
create unique index menu_items_pp on menu_items (brand_id, petpooja_item_id) where petpooja_item_id is not null;

create table sub_recipes (               -- decoction, gravies, batters
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  yield_qty numeric not null default 1,  -- base units of output per batch
  yield_unit text not null default 'l'
);

create table recipes (
  id uuid primary key default gen_random_uuid(),
  menu_item_id uuid references menu_items,
  sub_recipe_id uuid references sub_recipes,
  version int not null default 1,
  valid_from date not null default current_date,
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  check ((menu_item_id is null) <> (sub_recipe_id is null))
);

create table recipe_lines (
  id uuid primary key default gen_random_uuid(),
  recipe_id uuid not null references recipes on delete cascade,
  item_id uuid references items,
  sub_recipe_id uuid references sub_recipes,
  qty_base numeric not null check (qty_base > 0),   -- per one sale (menu item) or per one batch (sub-recipe)
  check ((item_id is null) <> (sub_recipe_id is null))
);

-- ---------- purchase bills (M1) and receiving (M2) ----------
create table purchase_bills (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid references vendors,
  vendor_text text,                  -- as read from the bill when the vendor is not yet known
  billing_entity_id uuid references billing_entities,
  billed_to_text text,
  location_id uuid references locations,
  bill_no text,
  bill_date date,
  mode text check (mode in ('credit','cash')),
  printed_total_p bigint,
  tax_total_p bigint not null default 0,
  delivery_p bigint not null default 0,
  round_off_p bigint not null default 0,
  printed_balance_p bigint,          -- "Cl. Bal" / running balance printed on the bill, for reconciliation
  photos text[] not null default '{}',   -- storage paths
  source text not null default 'photo' check (source in ('photo','upload','manual','history','api')),
  status text not null default 'draft' check (status in ('draft','received','confirmed','void','history')),
  flags text[] not null default '{}',
  flag_detail jsonb not null default '{}',
  extract_raw jsonb,                 -- what the reader returned, kept for audit
  review_note text,
  drive_file_id text,
  created_by uuid, created_at timestamptz not null default now(),
  confirmed_by uuid, confirmed_at timestamptz,
  deleted_at timestamptz
);
create index on purchase_bills (vendor_id, bill_date);
create index on purchase_bills (location_id, bill_date);

create table purchase_bill_lines (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references purchase_bills on delete cascade,
  line_no int not null,
  item_id uuid references items,
  item_text text,
  unit text not null default '',
  factor numeric not null default 1, -- base units per one billed unit
  qty numeric,
  rate_p bigint,
  amount_p bigint,
  gst_pct numeric(5,2) not null default 0,
  hand_mark text,                    -- "ticked", "circled", "not came", "53 received" ... as written on the paper
  flags text[] not null default '{}'
);
create index on purchase_bill_lines (item_id);

create table receipts (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid references purchase_bills,
  transfer_id uuid,                  -- fk added below
  location_id uuid not null references locations,
  business_date date not null,
  received_by uuid, received_at timestamptz not null default now(),
  photos text[] not null default '{}',
  note text,
  check ((bill_id is null) <> (transfer_id is null))
);

create table receipt_lines (
  id uuid primary key default gen_random_uuid(),
  receipt_id uuid not null references receipts on delete cascade,
  bill_line_id uuid references purchase_bill_lines,
  transfer_line_id uuid,
  qty_received numeric not null check (qty_received >= 0),
  condition text not null default 'ok' check (condition in ('ok','short','not_received','wrong_item','damaged')),
  note text,
  photo text
);

-- ---------- godown transfers (M3) ----------
create table transfers (
  id uuid primary key default gen_random_uuid(),
  from_location_id uuid not null references locations,
  party_id uuid not null references parties,
  transfer_no text,                  -- continues the J.S Ventures sequence
  transfer_date date not null,
  status text not null default 'dispatched' check (status in ('draft','dispatched','received','disputed','closed','void','history')),
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  received_by uuid, received_at timestamptz,
  deleted_at timestamptz
);
create unique index transfers_no on transfers (transfer_no) where transfer_no is not null and deleted_at is null;

create table transfer_lines (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references transfers on delete cascade,
  item_id uuid not null references items,
  qty numeric not null check (qty > 0),         -- base units
  price_p bigint not null,           -- transfer price per base unit, from price_transfer
  cost_p bigint not null default 0,  -- purchase cost per base unit at dispatch (for food cost and godown margin)
  price_override boolean not null default false,
  override_reason text,
  qty_received numeric
);
alter table receipts add constraint receipts_transfer_fk foreign key (transfer_id) references transfers;
alter table receipt_lines add constraint receipt_lines_tline_fk foreign key (transfer_line_id) references transfer_lines;

create table indents (                -- shop asks the godown (later, PRD M9)
  id uuid primary key default gen_random_uuid(),
  party_id uuid not null references parties,
  to_location_id uuid not null references locations,
  lines jsonb not null default '[]',
  status text not null default 'open' check (status in ('open','sent','closed','cancelled')),
  created_by uuid, created_at timestamptz not null default now()
);

-- ---------- claims ----------
create table claims (
  id uuid primary key default gen_random_uuid(),
  against text not null check (against in ('vendor','godown')),
  vendor_id uuid references vendors,
  location_id uuid references locations,        -- where it was found
  bill_line_id uuid references purchase_bill_lines,
  transfer_line_id uuid references transfer_lines,
  item_id uuid references items,
  qty_short numeric not null default 0,
  value_p bigint not null default 0,
  reason text not null check (reason in ('short','not_received','wrong_item','damaged','overbilled','price_mismatch')),
  note text,
  owner_id uuid references profiles,
  status text not null default 'open' check (status in ('open','sent','credited','written_off')),
  credit_note_ref text,
  raised_by uuid, raised_at timestamptz not null default now(),
  resolved_by uuid, resolved_at timestamptz
);
create index on claims (status, vendor_id);

-- ---------- stock (the inventory core; keep behind these tables and functions so a bought tool can replace it) ----------
create table stock_moves (
  id bigint generated always as identity primary key,
  location_id uuid not null references locations,
  item_id uuid not null references items,
  business_date date not null,
  qty_base numeric not null,         -- + in, - out
  cost_p bigint not null default 0,  -- value at purchase cost, signed like qty
  kind text not null check (kind in ('purchase','transfer_in','transfer_out','wastage','staff_issue','opening','production_in','production_out','correction')),
  receipt_line_id uuid references receipt_lines,
  transfer_line_id uuid references transfer_lines,
  note text,
  created_by uuid, created_at timestamptz not null default now()
);
create index on stock_moves (location_id, item_id, business_date);

create table count_lists (
  location_id uuid not null references locations,
  item_id uuid not null references items,
  sort int not null default 0,
  primary key (location_id, item_id)
);

create table stock_counts (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  kind text not null check (kind in ('nightly','weekly_full','monthly_godown','spot_check','opening')),
  business_date date not null,
  counted_by uuid, submitted_at timestamptz not null default now(),
  late boolean not null default false,
  note text
);
create unique index stock_counts_one on stock_counts (location_id, business_date, kind) where kind <> 'spot_check';

create table stock_count_lines (
  count_id uuid not null references stock_counts on delete cascade,
  item_id uuid not null references items,
  qty numeric not null check (qty >= 0),
  first_qty numeric,                 -- the first entry when a recount was asked for
  primary key (count_id, item_id)
);

create table wastage (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  item_id uuid not null references items,
  qty_base numeric not null check (qty_base > 0),
  reason text not null check (reason in ('expired','spilled','damaged','returned','other')),
  note text,
  business_date date not null,
  logged_by uuid, logged_at timestamptz not null default now()
);

-- ---------- sales (Petpooja) ----------
create table petpooja_inbox (            -- every payload as received, matched or not, for replay
  id bigint generated always as identity primary key,
  received_at timestamptz not null default now(),
  location_id uuid references locations,
  rest_id text,
  order_id text,
  payload jsonb not null,
  status text not null default 'new' check (status in ('new','ingested','ignored','error')),
  error text
);

create table sales_orders (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  source text not null check (source in ('petpooja_push','petpooja_pull','upload','manual')),
  external_id text not null,          -- Petpooja orderID, or upload row key
  business_date date not null,
  ordered_at timestamptz,
  order_type text,
  order_from text,                    -- POS, Zomato, Swiggy...
  payment_type text,
  gross_p bigint not null default 0,  -- before discount, before tax
  discount_p bigint not null default 0,
  tax_p bigint not null default 0,
  total_p bigint not null default 0,  -- as charged
  cancelled boolean not null default false,
  raw jsonb,
  created_at timestamptz not null default now(),
  unique (location_id, source, external_id)
);
create index on sales_orders (location_id, business_date);

create table sales_lines (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references sales_orders on delete cascade,
  menu_item_id uuid references menu_items,
  petpooja_item_id text,
  name text not null,
  variation text,
  qty numeric not null,
  price_p bigint not null default 0,
  total_p bigint not null default 0
);
create index on sales_lines (menu_item_id);

-- day totals when only a summary is available (no item lines)
create table sales_day_totals (
  location_id uuid not null references locations,
  business_date date not null,
  gross_p bigint not null, net_p bigint not null, tax_p bigint not null default 0,
  source text not null default 'upload',
  primary key (location_id, business_date)
);

-- ---------- money out ----------
create table payments (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  amount_p bigint not null check (amount_p > 0),
  paid_on date not null,
  mode text not null check (mode in ('cash','upi','bank','cheque','other')),
  reference text,
  note text,
  bill_ids uuid[] not null default '{}',
  claim_ids uuid[] not null default '{}',      -- claims netted off in this payment
  created_by uuid, created_at timestamptz not null default now(),
  deleted_at timestamptz
);

create table vendor_statements (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  account text,                       -- e.g. "Kathipara (Vel Chakra)" when one vendor keeps several accounts
  as_of date not null,
  closing_p bigint not null,
  opening_p bigint,
  source text,                        -- "printed on bill 1234", "statement PDF"
  bill_id uuid references purchase_bills,
  created_by uuid, created_at timestamptz not null default now()
);

create table expenses (
  id uuid primary key default gen_random_uuid(),
  location_id uuid references locations,
  site text,                          -- shared cost for a whole site, split by allocation
  type text not null check (type in ('rent','eb','water','cam','salary','petty_cash','gas','maintenance','other')),
  month date not null,                -- first day of the month
  amount_p bigint not null,
  allocation text not null default 'direct' check (allocation in ('direct','equal_split','sales_share')),
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  check ((location_id is null) <> (site is null))
);

-- ---------- audit ----------
create table audit_log (
  id bigint generated always as identity primary key,
  tbl text not null,
  row_id text,
  action text not null,
  old jsonb,
  new jsonb,
  reason text,
  by_user uuid,
  at timestamptz not null default now()
);
create index on audit_log (tbl, row_id);

-- ######## migrations/0002_logic.sql ########
-- Tharunam Ops: business logic. All money and stock maths lives here; screens capture and display.

-- ---------- defaults ----------
insert into settings (key, value, note) values
  ('rate_drift_pct', '15', 'Flag a bill line when its rate moves more than this % from the vendor''s last rate for the item'),
  ('price_list_over_pct', '10', 'Flag a bill line priced this % above the purchase price list'),
  ('qty_outlier_x', '5', 'Flag a bill line whose quantity is this many times the usual quantity (likely keying error)'),
  ('total_tolerance_p', '150', 'Allowed difference between line sum and printed total, in paise'),
  ('bill_age_days', '20', 'Flag bills dated this many days before they were entered'),
  ('gst_recoverable', 'false', 'true = food cost excludes GST on purchases (confirm with accountant, PRD §9)'),
  ('godown_markup_pct', '5', 'Suggested transfer price = purchase cost + this % (PRD §16 Q6: flat 5% or per item?)'),
  ('slippage_tolerance_pct', '3', 'Flag slippage above this % of expected use'),
  ('recount_pct', '25', 'Ask for a recount when a count is this % away from expected stock'),
  ('claim_sla_hours', '48', 'Claims should be raised and sent within this many hours'),
  ('day_start_hour', '5', 'Business day starts at this hour IST; sales before it belong to the previous day'),
  ('transfer_requires_price', 'true', 'Godown cannot send an item without an active transfer price')
on conflict (key) do nothing;

create or replace function setting(k text) returns jsonb language sql stable as $$ select value from settings where key = k $$;
create or replace function setting_num(k text) returns numeric language sql stable as $$ select (value #>> '{}')::numeric from settings where key = k $$;

-- ---------- who is calling ----------
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select role from profiles where id = auth.uid() and active
$$;
create or replace function is_staff() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and active)
$$;
create or replace function sees_all() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce((select role in ('owner','finance','admin','discrepancy','data_entry') from profiles where id = auth.uid() and active), false)
$$;
create or replace function my_locations() returns uuid[] language sql stable security definer set search_path = public as $$
  select case when sees_all() then (select coalesce(array_agg(id), '{}') from locations)
              else coalesce((select location_ids from profiles where id = auth.uid() and active), '{}') end
$$;
create or replace function can_see_location(l uuid) returns boolean language sql stable security definer set search_path = public as $$
  select sees_all() or l = any (coalesce((select location_ids from profiles where id = auth.uid() and active), '{}'))
$$;
create or replace function need_role(variadic roles text[]) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if coalesce(my_role(), '') <> all (roles) then
    raise exception 'Not allowed for your role (%). Needs: %', coalesce(my_role(), 'not signed in'), array_to_string(roles, ', ');
  end if;
end $$;
create or replace function need_location(l uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not can_see_location(l) then raise exception 'You are not set up for this location'; end if;
end $$;

-- ---------- audit: every change to every table except the high-volume sales and stock rows ----------
create or replace function audit_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare o jsonb; n jsonb; d_old jsonb := '{}'; d_new jsonb := '{}'; k text;
begin
  if tg_op = 'INSERT' then
    insert into audit_log (tbl, row_id, action, new, by_user, reason)
    values (tg_table_name, to_jsonb(new) ->> 'id', 'insert', to_jsonb(new), auth.uid(), current_setting('app.reason', true));
    return new;
  elsif tg_op = 'UPDATE' then
    o := to_jsonb(old); n := to_jsonb(new);
    for k in select jsonb_object_keys(n) loop
      if o -> k is distinct from n -> k then d_old := d_old || jsonb_build_object(k, o -> k); d_new := d_new || jsonb_build_object(k, n -> k); end if;
    end loop;
    if d_new <> '{}' then
      insert into audit_log (tbl, row_id, action, old, new, by_user, reason)
      values (tg_table_name, n ->> 'id', 'update', d_old, d_new, auth.uid(), current_setting('app.reason', true));
    end if;
    return new;
  else
    insert into audit_log (tbl, row_id, action, old, by_user, reason)
    values (tg_table_name, to_jsonb(old) ->> 'id', 'delete', to_jsonb(old), auth.uid(), current_setting('app.reason', true));
    return old;
  end if;
end $$;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public'
    and tablename not in ('audit_log','stock_moves','sales_orders','sales_lines','petpooja_inbox','receipt_lines','stock_count_lines') loop
    execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
  end loop;
end $$;

-- ---------- small helpers ----------
create or replace function norm(t text) returns text language sql immutable as $$
  select nullif(trim(regexp_replace(lower(coalesce(t, '')), '[^a-z0-9ऀ-ॿ஀-௿]+', ' ', 'g')), '')
$$;

create or replace function to_paise(v numeric) returns bigint language sql immutable as $$ select round(v * 100)::bigint $$;

-- business day: IST date, shifted so sales after midnight belong to the evening before
create or replace function ist_business_date(ts timestamptz) returns date language sql stable as $$
  select ((ts at time zone 'Asia/Kolkata') - make_interval(hours => coalesce(setting_num('day_start_hour'), 5)::int))::date
$$;

-- stock that arrives after tonight's count belongs to tomorrow (PRD M5: nothing moves after the count)
create or replace function business_date_for(l uuid, ts timestamptz default now()) returns date language sql stable as $$
  select case when exists (select 1 from stock_counts c where c.location_id = l and c.business_date = ist_business_date(ts)
                           and c.kind in ('nightly','weekly_full','monthly_godown') and c.submitted_at < ts)
              then ist_business_date(ts) + 1 else ist_business_date(ts) end
$$;

create or replace function resolve_item(t text) returns uuid language sql stable as $$
  select id from items where active and (norm(name) = norm(t) or norm(t) = any (select norm(a) from unnest(aliases) a))
  order by verified desc limit 1
$$;
create or replace function resolve_location(t text) returns uuid language sql stable as $$
  select id from locations where norm(name) = norm(t) or norm(t) = any (select norm(a) from unnest(aliases) a) limit 1
$$;
create or replace function resolve_vendor(t text) returns uuid language sql stable as $$
  select id from vendors where norm(name) = norm(t) or norm(t) = any (select norm(a) from unnest(aliases) a) limit 1
$$;
create or replace function resolve_party(t text) returns uuid language sql stable as $$
  select id from parties where norm(name) = norm(t) or norm(t) = any (select norm(a) from unnest(aliases) a) limit 1
$$;

create or replace function unit_factor(p_item uuid, p_unit text) returns numeric language sql stable as $$
  select coalesce((select factor from unit_conversions where item_id = p_item and unit = lower(trim(coalesce(p_unit, '')))), 1)
$$;

-- purchase cost of one base unit of an item on a date: weighted average of the last 60 days of bills,
-- then the purchase price list, then the transfer price less the godown markup.
create or replace function cost_p(p_item uuid, p_date date default current_date) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(
    (select round(sum(l.amount_p)::numeric / nullif(sum(l.qty * l.factor), 0))::bigint
       from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
      where l.item_id = p_item and b.status in ('received','confirmed','history') and b.deleted_at is null
        and b.bill_date between p_date - 60 and p_date and l.qty > 0 and l.amount_p > 0),
    (select round(price_p / unit_factor(p_item, unit))::bigint from price_purchase
      where item_id = p_item and valid_from <= p_date order by (vendor_id is null), valid_from desc limit 1),
    (select round(price_p / (1 + coalesce(setting_num('godown_markup_pct'), 0) / 100))::bigint
       from price_transfer where item_id = p_item and party_id is null and valid_from <= p_date order by valid_from desc limit 1),
    0)
$$;

create or replace function transfer_price_p(p_item uuid, p_party uuid, p_date date default current_date) returns bigint language sql stable as $$
  select price_p from price_transfer
   where item_id = p_item and (party_id = p_party or party_id is null) and valid_from <= p_date
   order by (party_id is not null) desc, valid_from desc limit 1
$$;

create or replace function cycle_days(v vendors) returns int language sql immutable as $$
  select coalesce(v.credit_days, case v.cycle when 'bill_to_bill' then 0 when 'immediate' then 0 when 'weekly' then 7
                                     when '10d' then 10 when '15d' then 15 else 30 end)
$$;

create or replace function discrepancy_owner() returns uuid language sql stable as $$
  select id from profiles where role = 'discrepancy' and active order by created_at limit 1
$$;

-- ---------- M1: bill checks ----------
-- Returns the flags and stores them with details on the bill. Safe to run again at any time.
create or replace function check_bill(p_bill uuid) returns text[] language plpgsql security definer set search_path = public as $$
declare
  b purchase_bills; v vendors; f text[] := '{}'; d jsonb := '{}';
  line_sum bigint; diff bigint; r record; prev bigint; med numeric; medamt numeric; e billing_entities;
  lo record; hi record; n bigint;
begin
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  select * into v from vendors where id = b.vendor_id;

  update purchase_bill_lines set flags = '{}' where bill_id = p_bill;

  -- lines sum = printed total (± round-off)
  select coalesce(sum(amount_p), 0) into line_sum from purchase_bill_lines where bill_id = p_bill;
  if b.printed_total_p is not null then
    diff := b.printed_total_p - (line_sum + b.tax_total_p + b.delivery_p + b.round_off_p);
    if abs(diff) > coalesce(setting_num('total_tolerance_p'), 150) then
      f := f || 'TOTAL_MISMATCH'::text; d := d || jsonb_build_object('TOTAL_MISMATCH', jsonb_build_object('lines', line_sum, 'printed', b.printed_total_p, 'diff', diff));
    end if;
  end if;

  for r in select l.*, i.name item_name, i.max_qty_per_bill from purchase_bill_lines l left join items i on i.id = l.item_id where l.bill_id = p_bill loop
    -- qty × rate = amount
    if r.qty is not null and r.rate_p is not null and r.amount_p is not null
       and abs(round(r.qty * r.rate_p) - r.amount_p) > greatest(100, abs(r.amount_p) * 0.01) then
      update purchase_bill_lines set flags = flags || 'LINE_MATH'::text where id = r.id;
      f := f || 'LINE_MATH'::text;
    end if;
    if r.qty is not null and r.rate_p is null and r.amount_p is null then
      update purchase_bill_lines set flags = flags || 'NO_PRICE'::text where id = r.id;
      f := f || 'NO_PRICE'::text;
    end if;
    if r.item_id is null then
      update purchase_bill_lines set flags = flags || 'UNKNOWN_ITEM'::text where id = r.id;
      f := f || 'UNKNOWN_ITEM'::text;
      continue;
    end if;
    -- rate drift against this vendor's last rate for the item (per base unit)
    if r.rate_p is not null and r.qty is not null and b.vendor_id is not null then
      select round(l2.rate_p / l2.factor) into prev from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
       where l2.item_id = r.item_id and b2.vendor_id = b.vendor_id and b2.id <> b.id and b2.deleted_at is null
         and b2.status <> 'void' and l2.rate_p > 0 and b2.bill_date <= coalesce(b.bill_date, current_date)
       order by b2.bill_date desc, b2.created_at desc limit 1;
      if prev > 0 and abs(r.rate_p / r.factor - prev) / prev * 100 > coalesce(setting_num('rate_drift_pct'), 15) then
        update purchase_bill_lines set flags = flags || 'RATE_DRIFT'::text where id = r.id;
        f := f || 'RATE_DRIFT'::text;
        d := d || jsonb_build_object('RATE_DRIFT:' || r.line_no, jsonb_build_object('item', r.item_name, 'was', prev, 'now', round(r.rate_p / r.factor)));
      end if;
      select round(price_p / unit_factor(r.item_id, unit)) into prev from price_purchase where vendor_id = b.vendor_id and item_id = r.item_id
        and valid_from <= coalesce(b.bill_date, current_date) order by valid_from desc limit 1;
      if prev > 0 and (r.rate_p / r.factor - prev) / prev * 100 > coalesce(setting_num('price_list_over_pct'), 10) then
        update purchase_bill_lines set flags = flags || 'ABOVE_PRICE_LIST'::text where id = r.id;
        f := f || 'ABOVE_PRICE_LIST'::text;
      end if;
    end if;
    -- unit sanity: far above the usual quantity or value for this item
    if r.qty is not null then
      select percentile_cont(0.5) within group (order by l2.qty * l2.factor), percentile_cont(0.5) within group (order by l2.amount_p), count(*)
        into med, medamt, n
        from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
       where l2.item_id = r.item_id and l2.bill_id <> p_bill and b2.deleted_at is null and b2.status <> 'void' and l2.qty > 0
         and b2.location_id is not distinct from b.location_id;
      if (n >= 5 and med > 0 and r.qty * r.factor > med * coalesce(setting_num('qty_outlier_x'), 5) and coalesce(r.amount_p, 0) > 150000)
         or (n >= 5 and medamt > 0 and r.amount_p > medamt * coalesce(setting_num('qty_outlier_x'), 5) * 4 and r.amount_p > 150000)
         or (r.max_qty_per_bill is not null and r.qty * r.factor > r.max_qty_per_bill)
         or (r.amount_p > 200000 and r.amount_p > 20 * coalesce((select percentile_cont(0.5) within group (order by l3.amount_p)
               from purchase_bill_lines l3 join purchase_bills b3 on b3.id = l3.bill_id
              where b3.vendor_id = b.vendor_id and b3.id <> b.id and b3.deleted_at is null and l3.amount_p > 0
             having count(*) >= 20), 1e15)) then
        update purchase_bill_lines set flags = flags || 'LIKELY_KEYING_ERROR'::text where id = r.id;
        f := f || 'LIKELY_KEYING_ERROR'::text;
        d := d || jsonb_build_object('LIKELY_KEYING_ERROR:' || r.line_no, jsonb_build_object('item', r.item_name, 'qty', r.qty * r.factor, 'usual', med));
      end if;
    end if;
    -- hand marks on the paper that mean the delivery was short
    if r.hand_mark ~* '(not (came|received)|missing|short|received \d|\d+ ?received|→|->)' then
      update purchase_bill_lines set flags = flags || 'HAND_MARKED_SHORT'::text where id = r.id;
      f := f || 'HAND_MARKED_SHORT'::text;
    end if;
  end loop;

  -- duplicate: same vendor + bill no + date
  if b.bill_no is not null and exists (
       select 1 from purchase_bills x where x.id <> b.id and x.deleted_at is null and x.status <> 'void'
          and coalesce(x.vendor_id::text, norm(x.vendor_text)) = coalesce(b.vendor_id::text, norm(b.vendor_text))
          and norm(x.bill_no) = norm(b.bill_no) and x.bill_date is not distinct from b.bill_date) then
    f := f || 'DUPLICATE'::text;
  end if;

  -- billed-to: an approved entity, or one of our shops; anything else is flagged
  if b.billing_entity_id is not null then
    select * into e from billing_entities where id = b.billing_entity_id;
    if not e.approved then f := f || 'ENTITY_NOT_APPROVED'::text; d := d || jsonb_build_object('ENTITY_NOT_APPROVED', e.name); end if;
  elsif b.billed_to_text is not null and norm(b.billed_to_text) is not null then
    select * into e from billing_entities where norm(b.billed_to_text) = norm(name)
       or norm(b.billed_to_text) = any (select norm(a) from unnest(aliases) a) limit 1;
    if found then
      if not e.approved then f := f || 'ENTITY_NOT_APPROVED'::text; d := d || jsonb_build_object('ENTITY_NOT_APPROVED', e.name); end if;
    elsif resolve_location(b.billed_to_text) is null and not exists (
            select 1 from locations l join brands br on br.id = l.brand_id
             where l.id = b.location_id and norm(b.billed_to_text) in (norm(br.name), norm(l.name), norm(br.short_name))) then
      f := f || 'UNKNOWN_BUYER'::text; d := d || jsonb_build_object('UNKNOWN_BUYER', b.billed_to_text);
    end if;
  end if;

  if b.location_id is null then f := f || 'NO_LOCATION'::text; end if;
  if b.vendor_id is null then f := f || 'UNKNOWN_VENDOR'::text; end if;

  -- date sanity: future, very old when entered, or out of order in the vendor's bill-number sequence
  if b.bill_date is null then f := f || 'NO_DATE'::text;
  else
    if b.bill_date > current_date + 1 then f := f || 'FUTURE_DATE'::text; end if;
    if b.status <> 'history' and b.bill_date < (b.created_at at time zone 'Asia/Kolkata')::date - coalesce(setting_num('bill_age_days'), 20)::int then
      f := f || 'OLD_BILL'::text;
    end if;
    if b.vendor_id is not null and b.bill_no ~ '^\D*\d+\D*$' then
      n := (regexp_replace(b.bill_no, '\D', '', 'g'))::bigint;
      select x.bill_date, (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint no into lo from purchase_bills x
       where x.vendor_id = b.vendor_id and x.id <> b.id and x.bill_no ~ '^\D*\d+\D*$' and x.deleted_at is null and x.bill_date is not null
         and (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint < n
       order by (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint desc limit 1;
      select x.bill_date, (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint no into hi from purchase_bills x
       where x.vendor_id = b.vendor_id and x.id <> b.id and x.bill_no ~ '^\D*\d+\D*$' and x.deleted_at is null and x.bill_date is not null
         and (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint > n
       order by (regexp_replace(x.bill_no, '\D', '', 'g'))::bigint asc limit 1;
      if (lo.bill_date is not null and n - lo.no < 200 and b.bill_date < lo.bill_date - 5)
         or (hi.bill_date is not null and hi.no - n < 200 and b.bill_date > hi.bill_date + 5) then
        f := f || 'DATE_OUT_OF_SEQUENCE'::text;
        d := d || jsonb_build_object('DATE_OUT_OF_SEQUENCE', jsonb_build_object('before', lo.bill_date, 'after', hi.bill_date));
      end if;
    end if;
  end if;

  select array_agg(distinct x order by x) into f from unnest(f) x;
  f := coalesce(f, '{}');
  update purchase_bills set flags = f, flag_detail = d where id = p_bill;
  return f;
end $$;

-- ---------- M1: capture ----------
-- A delivery arrives: photo(s) and whatever the receiver knows. Lines may come later from the reader or data entry.
create or replace function create_bill(p_location uuid, p_vendor uuid, p_vendor_text text, p_bill_no text, p_bill_date date,
                                       p_photos text[], p_lines jsonb default '[]', p_source text default 'photo')
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  insert into purchase_bills (location_id, vendor_id, vendor_text, bill_no, bill_date, photos, source, created_by, billing_entity_id)
  values (p_location, p_vendor, p_vendor_text, nullif(trim(p_bill_no), ''), p_bill_date, coalesce(p_photos, '{}'), p_source, auth.uid(),
          (select default_billing_entity_id from vendors where id = p_vendor))
  returning id into id_;
  if jsonb_array_length(coalesce(p_lines, '[]')) > 0 then perform save_bill_lines(id_, p_lines); end if;
  perform check_bill(id_);
  return id_;
end $$;

-- Replaces the bill's lines (lines already received keep their id and quantities received).
create or replace function save_bill_lines(p_bill uuid, p_lines jsonb) returns void language plpgsql security definer set search_path = public as $$
declare x jsonb; i int := 0; item uuid; keep uuid[] := '{}'; lid uuid; b purchase_bills;
begin
  select * into b from purchase_bills where id = p_bill;
  if b.status in ('confirmed','void') and coalesce(my_role(), '') not in ('owner','admin','finance','data_entry') then
    raise exception 'This bill is already confirmed';
  end if;
  for x in select * from jsonb_array_elements(p_lines) loop
    i := i + 1;
    item := coalesce(nullif(x ->> 'item_id', '')::uuid, resolve_item(x ->> 'item_text'));
    lid := nullif(x ->> 'id', '')::uuid;
    if lid is not null and exists (select 1 from purchase_bill_lines where id = lid and bill_id = p_bill) then
      update purchase_bill_lines set line_no = i, item_id = item, item_text = coalesce(x ->> 'item_text', item_text),
        unit = coalesce(x ->> 'unit', ''), factor = coalesce(nullif(x ->> 'factor', '')::numeric, unit_factor(item, x ->> 'unit')),
        qty = nullif(x ->> 'qty', '')::numeric, rate_p = nullif(x ->> 'rate_p', '')::bigint, amount_p = nullif(x ->> 'amount_p', '')::bigint,
        gst_pct = coalesce(nullif(x ->> 'gst_pct', '')::numeric, 0), hand_mark = x ->> 'hand_mark'
      where id = lid;
    else
      insert into purchase_bill_lines (bill_id, line_no, item_id, item_text, unit, factor, qty, rate_p, amount_p, gst_pct, hand_mark)
      values (p_bill, i, item, x ->> 'item_text', coalesce(x ->> 'unit', ''),
              coalesce(nullif(x ->> 'factor', '')::numeric, unit_factor(item, x ->> 'unit')),
              nullif(x ->> 'qty', '')::numeric, nullif(x ->> 'rate_p', '')::bigint, nullif(x ->> 'amount_p', '')::bigint,
              coalesce(nullif(x ->> 'gst_pct', '')::numeric, 0), x ->> 'hand_mark')
      returning id into lid;
    end if;
    keep := keep || lid;
  end loop;
  -- fill a missing amount from qty × rate, and a missing rate from the rate card (quantity-only challans)
  update purchase_bill_lines l set rate_p = coalesce(l.rate_p, (select p.price_p * l.factor from price_purchase p
            where (p.vendor_id = b.vendor_id or p.vendor_id is null) and p.item_id = l.item_id and p.valid_from <= coalesce(b.bill_date, current_date)
            order by (p.vendor_id is not null) desc, p.valid_from desc limit 1)::bigint)
   where l.bill_id = p_bill and l.rate_p is null and l.amount_p is null;
  update purchase_bill_lines set amount_p = round(qty * rate_p) where bill_id = p_bill and amount_p is null and qty is not null and rate_p is not null;
  delete from purchase_bill_lines l where l.bill_id = p_bill and l.id <> all (keep)
     and not exists (select 1 from receipt_lines r where r.bill_line_id = l.id);
end $$;

create or replace function save_bill(p_bill uuid, p_head jsonb, p_lines jsonb) returns text[] language plpgsql security definer set search_path = public as $$
declare b purchase_bills;
begin
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  perform need_location(b.location_id);
  update purchase_bills set
    vendor_id = coalesce(nullif(p_head ->> 'vendor_id', '')::uuid, case when p_head ? 'vendor_id' then null else vendor_id end),
    vendor_text = coalesce(p_head ->> 'vendor_text', vendor_text),
    billing_entity_id = case when p_head ? 'billing_entity_id' then nullif(p_head ->> 'billing_entity_id', '')::uuid else billing_entity_id end,
    billed_to_text = coalesce(p_head ->> 'billed_to_text', billed_to_text),
    location_id = coalesce(nullif(p_head ->> 'location_id', '')::uuid, location_id),
    bill_no = case when p_head ? 'bill_no' then nullif(trim(p_head ->> 'bill_no'), '') else bill_no end,
    bill_date = case when p_head ? 'bill_date' then nullif(p_head ->> 'bill_date', '')::date else bill_date end,
    mode = case when p_head ? 'mode' then nullif(p_head ->> 'mode', '') else mode end,
    printed_total_p = case when p_head ? 'printed_total_p' then nullif(p_head ->> 'printed_total_p', '')::bigint else printed_total_p end,
    tax_total_p = coalesce(nullif(p_head ->> 'tax_total_p', '')::bigint, tax_total_p),
    delivery_p = coalesce(nullif(p_head ->> 'delivery_p', '')::bigint, delivery_p),
    round_off_p = coalesce(nullif(p_head ->> 'round_off_p', '')::bigint, round_off_p),
    printed_balance_p = case when p_head ? 'printed_balance_p' then nullif(p_head ->> 'printed_balance_p', '')::bigint else printed_balance_p end,
    photos = coalesce((select array_agg(x) from jsonb_array_elements_text(p_head -> 'photos') x), photos),
    review_note = coalesce(p_head ->> 'review_note', review_note)
  where id = p_bill;
  if p_lines is not null then perform save_bill_lines(p_bill, p_lines); end if;
  perform recost_bill(p_bill);
  return check_bill(p_bill);
end $$;

-- What the bill reader (edge function) found. Fills only what is still empty; lines replace lines that were never received.
create or replace function apply_extract(p_bill uuid, p_x jsonb) returns text[] language plpgsql security definer set search_path = public as $$
declare b purchase_bills; v uuid; lines jsonb;
begin
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  if auth.uid() is not null then perform need_location(b.location_id); end if;
  v := coalesce(b.vendor_id, resolve_vendor(p_x ->> 'vendor'));
  update purchase_bills set extract_raw = p_x, vendor_id = v,
    vendor_text = coalesce(vendor_text, p_x ->> 'vendor'),
    billed_to_text = coalesce(billed_to_text, p_x ->> 'billed_to'),
    billing_entity_id = coalesce(billing_entity_id, (select id from billing_entities e where norm(p_x ->> 'billed_to') = norm(e.name)
                                   or norm(p_x ->> 'billed_to') = any (select norm(a) from unnest(e.aliases) a) limit 1),
                                 (select default_billing_entity_id from vendors where id = v)),
    bill_no = coalesce(bill_no, nullif(p_x ->> 'bill_no', '')),
    bill_date = coalesce(bill_date, nullif(p_x ->> 'bill_date', '')::date),
    mode = coalesce(mode, case lower(p_x ->> 'mode') when 'cash' then 'cash' when 'credit' then 'credit' end),
    printed_total_p = coalesce(printed_total_p, to_paise(nullif(p_x ->> 'printed_total', '')::numeric)),
    tax_total_p = case when tax_total_p = 0 then coalesce(to_paise(nullif(p_x ->> 'tax_total', '')::numeric), 0) else tax_total_p end,
    delivery_p = case when delivery_p = 0 then coalesce(to_paise(nullif(p_x ->> 'delivery_charge', '')::numeric), 0) else delivery_p end,
    round_off_p = case when round_off_p = 0 then coalesce(to_paise(nullif(p_x ->> 'round_off', '')::numeric), 0) else round_off_p end,
    printed_balance_p = coalesce(printed_balance_p, to_paise(nullif(p_x ->> 'closing_balance', '')::numeric))
  where id = p_bill;
  if not exists (select 1 from receipt_lines r join purchase_bill_lines l on l.id = r.bill_line_id where l.bill_id = p_bill) then
    select coalesce(jsonb_agg(jsonb_build_object(
      'item_text', x ->> 'item', 'unit', coalesce(x ->> 'unit', ''), 'qty', x -> 'qty',
      'rate_p', to_paise(nullif(x ->> 'rate', '')::numeric), 'amount_p', to_paise(nullif(x ->> 'amount', '')::numeric),
      'gst_pct', coalesce(x -> 'gst_pct', '0'::jsonb), 'hand_mark', x ->> 'hand_mark')), '[]')
      into lines from jsonb_array_elements(coalesce(p_x -> 'lines', '[]')) x;
    perform save_bill_lines(p_bill, lines);
  end if;
  return check_bill(p_bill);
end $$;

-- unit cost of a bill line per base unit, including GST unless GST is recoverable
create or replace function line_unit_cost_p(l purchase_bill_lines) returns bigint language sql stable as $$
  select round(coalesce(l.rate_p::numeric, l.amount_p::numeric / nullif(l.qty, 0))
               / nullif(l.factor, 0)
               * case when coalesce((setting('gst_recoverable') #>> '{}')::boolean, false) then 1 else 1 + l.gst_pct / 100 end)::bigint
$$;

-- after rates change, the stock already received is revalued
create or replace function recost_bill(p_bill uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  update stock_moves m set cost_p = round(m.qty_base * coalesce(line_unit_cost_p(l), cost_p(l.item_id, m.business_date)))::bigint,
                           item_id = coalesce(l.item_id, m.item_id)
    from receipt_lines r, purchase_bill_lines l
   where m.receipt_line_id = r.id and r.bill_line_id = l.id and l.bill_id = p_bill and m.kind = 'purchase';
  update claims c set value_p = round(c.qty_short * coalesce(line_unit_cost_p(l), 0))::bigint
    from purchase_bill_lines l where c.bill_line_id = l.id and l.bill_id = p_bill and c.status = 'open' and c.reason in ('short','not_received','damaged','wrong_item');
end $$;

create or replace function confirm_bill(p_bill uuid, p_note text default null) returns text[] language plpgsql security definer set search_path = public as $$
declare f text[];
begin
  perform need_role('owner','admin','finance','data_entry');
  perform recost_bill(p_bill);
  f := check_bill(p_bill);
  update purchase_bills set status = case when status = 'history' then status else 'confirmed' end,
    confirmed_by = auth.uid(), confirmed_at = now(), review_note = coalesce(p_note, review_note) where id = p_bill;
  return f;
end $$;

create or replace function void_bill(p_bill uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance','data_entry');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  if exists (select 1 from receipts where bill_id = p_bill) then raise exception 'Stock was received against this bill; fix the lines instead'; end if;
  perform set_config('app.reason', p_reason, true);
  update purchase_bills set status = 'void', deleted_at = now(), review_note = p_reason where id = p_bill;
end $$;

-- ---------- M2: receiving at the door ----------
-- p_lines: [{bill_line_id, qty_received, condition, note, photo}]  (qty in the bill's unit; condition ok|short|not_received|wrong_item|damaged)
create or replace function receive_bill(p_bill uuid, p_lines jsonb, p_photos text[] default '{}', p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b purchase_bills; rid uuid; x jsonb; l purchase_bill_lines; rl uuid; q numeric; cond text; bd date;
        claims_n int := 0; claims_v bigint := 0; unit_cost bigint; short numeric; v_cost bigint;
begin
  select * into b from purchase_bills where id = p_bill for update;
  if not found then raise exception 'No such bill'; end if;
  perform need_location(b.location_id);
  if b.location_id is null then raise exception 'Choose where this delivery was received'; end if;
  if exists (select 1 from receipts where bill_id = p_bill) then raise exception 'This delivery was already received'; end if;
  if b.status = 'void' then raise exception 'This bill was voided'; end if;
  bd := business_date_for(b.location_id);
  insert into receipts (bill_id, location_id, business_date, received_by, photos, note)
  values (p_bill, b.location_id, bd, auth.uid(), coalesce(p_photos, '{}'), p_note) returning id into rid;

  for x in select * from jsonb_array_elements(p_lines) loop
    select * into l from purchase_bill_lines where id = (x ->> 'bill_line_id')::uuid and bill_id = p_bill;
    if not found then raise exception 'Line does not belong to this bill'; end if;
    cond := coalesce(x ->> 'condition', 'ok');
    q := coalesce(nullif(x ->> 'qty_received', '')::numeric, case when cond in ('not_received','wrong_item') then 0 else l.qty end, 0);
    if cond = 'ok' and l.qty is not null and q < l.qty then cond := 'short'; end if;
    insert into receipt_lines (receipt_id, bill_line_id, qty_received, condition, note, photo)
    values (rid, l.id, q, cond, x ->> 'note', x ->> 'photo') returning id into rl;
    unit_cost := coalesce(line_unit_cost_p(l), cost_p(l.item_id, bd));
    if q > 0 and l.item_id is not null and cond <> 'wrong_item' then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, created_by)
      values (b.location_id, l.item_id, bd, q * l.factor, round(q * l.factor * unit_cost), 'purchase', rl, auth.uid());
    end if;
    short := coalesce(l.qty, 0) - (case when cond = 'wrong_item' then 0 else q end);
    if short > 0 and cond <> 'ok' then
      v_cost := round(short * l.factor * unit_cost);
      insert into claims (against, vendor_id, location_id, bill_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by)
      values ('vendor', b.vendor_id, b.location_id, l.id, l.item_id, short * l.factor, v_cost,
              case when cond = 'ok' then 'short' else cond end, x ->> 'note', discrepancy_owner(), auth.uid());
      claims_n := claims_n + 1; claims_v := claims_v + v_cost;
    end if;
  end loop;
  update purchase_bills set status = case when status in ('confirmed','history') then status else 'received' end,
                            photos = photos || coalesce(p_photos, '{}') where id = p_bill;
  perform check_bill(p_bill);
  return jsonb_build_object('receipt_id', rid, 'business_date', bd, 'claims', claims_n, 'claims_value_p', claims_v);
end $$;

-- ---------- M3: godown transfers ----------
create or replace function next_transfer_no() returns text language sql stable as $$
  select coalesce(max((regexp_replace(transfer_no, '\D', '', 'g'))::bigint) + 1, 1)::text
    from transfers where transfer_no ~ '^\d+$'
$$;

-- p_lines: [{item_id, qty, price_p?, reason?}]   qty in base units. Prices come from the transfer price list.
create or replace function create_transfer(p_from uuid, p_party uuid, p_lines jsonb, p_note text default null, p_date date default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare tid uuid; x jsonb; listp bigint; pr bigint; ovr boolean; it items; d date; c bigint; missing text[] := '{}';
begin
  perform need_role('godown','owner','admin');
  perform need_location(p_from);
  if not exists (select 1 from locations where id = p_from and type in ('godown','home_store','central_kitchen')) then
    raise exception 'Transfers go out from the godown, home store or kitchen';
  end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  d := coalesce(p_date, business_date_for(p_from));
  insert into transfers (from_location_id, party_id, transfer_no, transfer_date, status, note, created_by)
  values (p_from, p_party, next_transfer_no(), d, 'dispatched', p_note, auth.uid()) returning id into tid;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into it from items where id = (x ->> 'item_id')::uuid;
    if not found then raise exception 'Unknown item'; end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then raise exception 'Quantity for % must be more than 0', it.name; end if;
    listp := transfer_price_p(it.id, p_party, d);
    pr := listp; ovr := false;
    if nullif(x ->> 'price_p', '') is not null and (x ->> 'price_p')::bigint is distinct from listp then
      if coalesce(my_role(), '') not in ('owner','admin') then
        raise exception 'Only an owner can change the transfer price of % (list price %)', it.name, coalesce(listp::text, 'not set');
      end if;
      if coalesce(trim(x ->> 'reason'), '') = '' then raise exception 'Give a reason for the price of %', it.name; end if;
      pr := (x ->> 'price_p')::bigint; ovr := true;
    end if;
    if pr is null then
      if coalesce((setting('transfer_requires_price') #>> '{}')::boolean, true) then missing := missing || it.name; continue; end if;
      pr := round(cost_p(it.id, d) * (1 + coalesce(setting_num('godown_markup_pct'), 0) / 100));
    end if;
    c := cost_p(it.id, d);
    insert into transfer_lines (transfer_id, item_id, qty, price_p, cost_p, price_override, override_reason)
    values (tid, it.id, (x ->> 'qty')::numeric, pr, c, ovr, x ->> 'reason');
    insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, transfer_line_id, created_by)
    select p_from, it.id, d, -(x ->> 'qty')::numeric, -round((x ->> 'qty')::numeric * c), 'transfer_out', tl.id, auth.uid()
      from transfer_lines tl where tl.transfer_id = tid and tl.item_id = it.id order by tl.id desc limit 1;
  end loop;
  if array_length(missing, 1) > 0 then
    raise exception 'No transfer price set for: %. Ask an owner to set it in Price list.', array_to_string(missing, ', ');
  end if;
  return tid;
end $$;

create or replace function void_transfer(p_transfer uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare t transfers;
begin
  select * into t from transfers where id = p_transfer;
  perform need_role('godown','owner','admin');
  perform need_location(t.from_location_id);
  if t.status <> 'dispatched' then raise exception 'Only a transfer not yet received can be cancelled'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  delete from stock_moves where transfer_line_id in (select id from transfer_lines where transfer_id = p_transfer);
  update transfers set status = 'void', deleted_at = now(), note = coalesce(note || ' · ', '') || 'cancelled: ' || p_reason where id = p_transfer;
end $$;

-- The receiving shop confirms each line. p_lines: [{transfer_line_id, qty_received, condition, note}]
create or replace function confirm_transfer(p_transfer uuid, p_lines jsonb, p_photos text[] default '{}', p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare t transfers; p parties; rid uuid; x jsonb; tl transfer_lines; q numeric; cond text; bd date; rl uuid;
        n int := 0; disputed boolean := false; staff boolean; dest uuid; short numeric;
begin
  select * into t from transfers where id = p_transfer for update;
  if not found then raise exception 'No such transfer'; end if;
  select * into p from parties where id = t.party_id;
  dest := p.location_id;
  if dest is null then raise exception 'This party is not linked to a shop yet (Admin > Parties)'; end if;
  perform need_location(dest);
  if t.status <> 'dispatched' then raise exception 'This transfer was already confirmed'; end if;
  staff := p.type = 'staff';
  bd := business_date_for(dest);
  insert into receipts (transfer_id, location_id, business_date, received_by, photos, note)
  values (p_transfer, dest, bd, auth.uid(), coalesce(p_photos, '{}'), p_note) returning id into rid;
  for tl in select * from transfer_lines where transfer_id = p_transfer loop
    select y into x from jsonb_array_elements(p_lines) y where (y ->> 'transfer_line_id')::uuid = tl.id;
    cond := coalesce(x ->> 'condition', 'ok');
    q := coalesce(nullif(x ->> 'qty_received', '')::numeric, case when cond in ('not_received','wrong_item') then 0 else tl.qty end);
    if cond = 'ok' and q < tl.qty then cond := 'short'; end if;
    update transfer_lines set qty_received = q where id = tl.id;
    insert into receipt_lines (receipt_id, transfer_line_id, qty_received, condition, note)
    values (rid, tl.id, q, cond, x ->> 'note') returning id into rl;
    if q > 0 and cond <> 'wrong_item' then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, transfer_line_id, created_by)
      values (dest, tl.item_id, bd, q, round(q * tl.cost_p), 'transfer_in', rl, tl.id, auth.uid());
      if staff then   -- staff food: received and issued at once, so it never counts as food cost
        insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, transfer_line_id, created_by, note)
        values (dest, tl.item_id, bd, -q, -round(q * tl.cost_p), 'staff_issue', tl.id, auth.uid(), 'staff party ' || p.name);
      end if;
    end if;
    short := tl.qty - (case when cond = 'wrong_item' then 0 else q end);
    if cond <> 'ok' and short > 0 then
      insert into claims (against, location_id, transfer_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by)
      values ('godown', dest, tl.id, tl.item_id, short, round(short * tl.price_p), cond, x ->> 'note', discrepancy_owner(), auth.uid());
      n := n + 1; disputed := true;
    end if;
  end loop;
  update transfers set status = case when disputed then 'disputed' else 'received' end, received_by = auth.uid(), received_at = now()
   where id = p_transfer;
  return jsonb_build_object('receipt_id', rid, 'discrepancies', n);
end $$;

-- ---------- claims ----------
create or replace function set_claim(p_claim uuid, p_status text, p_ref text default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('discrepancy','owner','admin','finance');
  update claims set status = p_status, credit_note_ref = coalesce(p_ref, credit_note_ref),
    note = case when p_note is null then note else coalesce(note || ' · ', '') || p_note end,
    resolved_by = case when p_status in ('credited','written_off') then auth.uid() end,
    resolved_at = case when p_status in ('credited','written_off') then now() end
  where id = p_claim;
  -- a godown claim that is settled closes the transfer once nothing on it is open
  update transfers t set status = 'closed' where t.status = 'disputed' and not exists (
    select 1 from claims c join transfer_lines tl on tl.id = c.transfer_line_id where tl.transfer_id = t.id and c.status in ('open','sent'))
    and t.id in (select tl.transfer_id from claims c join transfer_lines tl on tl.id = c.transfer_line_id where c.id = p_claim);
end $$;

-- overbilling or a price above the agreed rate, found at review
create or replace function raise_claim(p_bill_line uuid, p_reason text, p_value_p bigint, p_qty numeric default 0, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare l purchase_bill_lines; b purchase_bills; id_ uuid;
begin
  perform need_role('discrepancy','owner','admin','finance','data_entry');
  select * into l from purchase_bill_lines where id = p_bill_line;
  select * into b from purchase_bills where id = l.bill_id;
  insert into claims (against, vendor_id, location_id, bill_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by)
  values ('vendor', b.vendor_id, b.location_id, l.id, l.item_id, coalesce(p_qty, 0), p_value_p, p_reason, p_note, discrepancy_owner(), auth.uid())
  returning id into id_;
  return id_;
end $$;

-- ---------- M5: wastage, staff issues, counts ----------
create or replace function log_wastage(p_location uuid, p_item uuid, p_qty numeric, p_reason text, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; bd date;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  bd := business_date_for(p_location);
  insert into wastage (location_id, item_id, qty_base, reason, note, business_date, logged_by)
  values (p_location, p_item, p_qty, p_reason, p_note, bd, auth.uid()) returning id into id_;
  insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, note, created_by)
  values (p_location, p_item, bd, -p_qty, -round(p_qty * cost_p(p_item, bd)), 'wastage', p_reason, auth.uid());
  return id_;
end $$;

create or replace function issue_staff(p_location uuid, p_item uuid, p_qty numeric, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare bd date;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  bd := business_date_for(p_location);
  insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, note, created_by)
  values (p_location, p_item, bd, -p_qty, -round(p_qty * cost_p(p_item, bd)), 'staff_issue', p_note, auth.uid());
end $$;

-- p_lines: [{item_id, qty, first_qty?}]  Tonight's close is tomorrow's opening; a second submit for the same night replaces lines.
create or replace function submit_count(p_location uuid, p_kind text, p_lines jsonb, p_date date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare cid uuid; d date; l locations; deadline timestamptz;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  select * into l from locations where id = p_location;
  d := coalesce(p_date, ist_business_date(now()));
  deadline := ((d + l.close_time)::timestamp at time zone 'Asia/Kolkata') + make_interval(mins => l.count_grace_min)
              + case when l.close_time < '06:00' then interval '1 day' else interval '0' end;
  insert into stock_counts (location_id, kind, business_date, counted_by, submitted_at, late, note)
  values (p_location, p_kind, d, auth.uid(), now(), p_kind in ('nightly','weekly_full') and now() > deadline, p_note)
  on conflict (location_id, business_date, kind) where kind <> 'spot_check'
  do update set counted_by = excluded.counted_by, submitted_at = excluded.submitted_at, late = excluded.late, note = excluded.note
  returning id into cid;
  delete from stock_count_lines where count_id = cid;
  insert into stock_count_lines (count_id, item_id, qty, first_qty)
  select cid, (x ->> 'item_id')::uuid, (x ->> 'qty')::numeric, nullif(x ->> 'first_qty', '')::numeric
    from jsonb_array_elements(p_lines) x where nullif(x ->> 'qty', '') is not null;
  return cid;
end $$;

-- ---------- M4: prices ----------
create or replace function set_purchase_price(p_vendor uuid, p_item uuid, p_unit text, p_price_p bigint, p_from date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  delete from price_purchase where vendor_id is not distinct from p_vendor and item_id = p_item and unit = coalesce(lower(trim(p_unit)), '') and valid_from = p_from;
  insert into price_purchase (vendor_id, item_id, unit, price_p, valid_from, set_by, reason)
  values (p_vendor, p_item, coalesce(lower(trim(p_unit)), ''), p_price_p, p_from, auth.uid(), p_reason);
end $$;

create or replace function set_transfer_price(p_item uuid, p_party uuid, p_price_p bigint, p_from date, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  delete from price_transfer where item_id = p_item and party_id is not distinct from p_party and valid_from = p_from;
  insert into price_transfer (item_id, party_id, price_p, valid_from, set_by, reason)
  values (p_item, p_party, p_price_p, p_from, auth.uid(), p_reason);
end $$;

-- ---------- M6: recipes ----------
-- p_lines: [{item_id | sub_recipe_id, qty_base}]  Saves a new version from p_from; history is kept.
create or replace function save_recipe(p_menu_item uuid, p_sub_recipe uuid, p_lines jsonb, p_from date, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare rid uuid; ver int;
begin
  perform need_role('owner','admin');
  select coalesce(max(version), 0) + 1 into ver from recipes where menu_item_id is not distinct from p_menu_item and sub_recipe_id is not distinct from p_sub_recipe;
  insert into recipes (menu_item_id, sub_recipe_id, version, valid_from, note, created_by)
  values (p_menu_item, p_sub_recipe, ver, p_from, p_note, auth.uid()) returning id into rid;
  insert into recipe_lines (recipe_id, item_id, sub_recipe_id, qty_base)
  select rid, nullif(x ->> 'item_id', '')::uuid, nullif(x ->> 'sub_recipe_id', '')::uuid, (x ->> 'qty_base')::numeric
    from jsonb_array_elements(p_lines) x where coalesce((x ->> 'qty_base')::numeric, 0) > 0;
  return rid;
end $$;

-- raw-material use of one sale of a menu item on a date, sub-recipes exploded
create or replace function recipe_explode(p_menu_item uuid, p_date date) returns table (item_id uuid, qty_base numeric)
language sql stable as $$
  with recursive top as (
    select r.id from recipes r where r.menu_item_id = p_menu_item and r.valid_from <= p_date order by r.valid_from desc, r.version desc limit 1
  ), x(item_id, sub_recipe_id, qty, depth) as (
    select rl.item_id, rl.sub_recipe_id, rl.qty_base, 0 from recipe_lines rl where rl.recipe_id = (select id from top)
    union all
    select rl.item_id, rl.sub_recipe_id, x.qty * rl.qty_base / nullif(s.yield_qty, 0), x.depth + 1
      from x join sub_recipes s on s.id = x.sub_recipe_id
      join lateral (select r.id from recipes r where r.sub_recipe_id = s.id and r.valid_from <= p_date
                    order by r.valid_from desc, r.version desc limit 1) sr on true
      join recipe_lines rl on rl.recipe_id = sr.id
     where x.depth < 5
  )
  select item_id, sum(qty) from x where item_id is not null group by item_id
$$;

-- ---------- sales: Petpooja and uploads ----------
create or replace function match_menu_item(p_location uuid, p_pp_id text, p_name text) returns uuid language sql stable as $$
  select m.id from menu_items m join locations l on l.brand_id = m.brand_id
   where l.id = p_location and m.active
     and ((p_pp_id is not null and m.petpooja_item_id = p_pp_id)
          or norm(m.name) = norm(p_name) or norm(p_name) = any (select norm(a) from unnest(m.aliases) a))
   order by (p_pp_id is not null and m.petpooja_item_id = p_pp_id) desc limit 1
$$;

create or replace function jnum(v jsonb) returns numeric language sql immutable as $$
  select case when v is null or jsonb_typeof(v) = 'null' then null
              else nullif(regexp_replace(v #>> '{}', '[^0-9.\-]', '', 'g'), '')::numeric end
$$;

-- One order as Petpooja sends it. Accepts the shapes seen in Petpooja integrations:
-- {properties:{Restaurant,Order,OrderItem,...}}, {orderinfo:{OrderInfo:{Restaurant:{details},Order:{details},OrderItem:[...]}}},
-- or {Restaurant, Order, OrderItem} at the top. The raw payload is always kept in petpooja_inbox.
create or replace function ingest_petpooja(p_token text, p_payload jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare root jsonb; rest jsonb; ord jsonb; its jsonb; loc uuid; rest_id text; oid text; inbox bigint; so uuid; x jsonb;
        ts timestamptz; gross bigint := 0; disc bigint; tax bigint; tot bigint; cancelled boolean; q numeric; pr numeric; lt numeric;
begin
  root := coalesce(p_payload -> 'properties', p_payload #> '{orderinfo,OrderInfo}', p_payload -> 'OrderInfo', p_payload);
  rest := coalesce(root #> '{Restaurant,details}', root -> 'Restaurant', '{}');
  ord := coalesce(root #> '{Order,details}', root -> 'Order', '{}');
  its := coalesce(root #> '{OrderItem,details}', root -> 'OrderItem', root -> 'OrderItems', '[]');
  if jsonb_typeof(its) = 'object' then its := jsonb_build_array(its); end if;
  rest_id := coalesce(rest ->> 'restID', rest ->> 'rest_id', rest ->> 'restaurant_id', p_payload ->> 'restID');
  oid := coalesce(ord ->> 'orderID', ord ->> 'order_id', ord ->> 'customer_invoice_id', ord ->> 'id', p_payload ->> 'orderID');
  select id into loc from locations where petpooja_token = p_token and active;
  if loc is null and rest_id is not null then select id into loc from locations where petpooja_rest_id = rest_id and active; end if;
  insert into petpooja_inbox (location_id, rest_id, order_id, payload) values (loc, rest_id, oid, p_payload) returning id into inbox;
  if loc is null then
    update petpooja_inbox set status = 'error', error = 'no location for this token / restID' where id = inbox;
    return jsonb_build_object('success', '0', 'message', 'unknown restaurant');
  end if;
  if oid is null then
    update petpooja_inbox set status = 'ignored', error = 'no order id' where id = inbox;
    return jsonb_build_object('success', '1', 'message', 'no order in payload');
  end if;
  ts := coalesce(nullif(ord ->> 'created_on', '')::timestamp at time zone 'Asia/Kolkata', now());
  cancelled := coalesce(lower(ord ->> 'status') ~ 'cancel|void|reject', false) or coalesce(lower(p_payload ->> 'event') ~ 'cancel', false);
  disc := to_paise(coalesce(jnum(ord -> 'discount_total'), 0));
  tax := to_paise(coalesce(jnum(ord -> 'tax_total'), 0));
  tot := to_paise(coalesce(jnum(ord -> 'total'), 0));
  insert into sales_orders (location_id, source, external_id, business_date, ordered_at, order_type, order_from, payment_type,
                            discount_p, tax_p, total_p, cancelled, raw)
  values (loc, 'petpooja_push', oid, ist_business_date(ts), ts, ord ->> 'order_type', coalesce(ord ->> 'order_from', ord ->> 'sub_order_type'),
          ord ->> 'payment_type', disc, tax, tot, cancelled, p_payload)
  on conflict (location_id, source, external_id) do update set discount_p = excluded.discount_p, tax_p = excluded.tax_p,
     total_p = excluded.total_p, cancelled = excluded.cancelled, raw = excluded.raw, order_type = excluded.order_type,
     payment_type = excluded.payment_type
  returning id into so;
  delete from sales_lines where order_id = so;
  for x in select * from jsonb_array_elements(its) loop
    q := coalesce(jnum(x -> 'quantity'), jnum(x -> 'qty'), 1);
    pr := coalesce(jnum(x -> 'price'), jnum(x -> 'final_price'), 0);
    lt := coalesce(jnum(x -> 'total'), q * pr);
    insert into sales_lines (order_id, menu_item_id, petpooja_item_id, name, variation, qty, price_p, total_p)
    values (so, match_menu_item(loc, coalesce(x ->> 'itemid', x ->> 'id', x ->> 'item_id'), coalesce(x ->> 'name', x ->> 'itemname', '?')),
            coalesce(x ->> 'itemid', x ->> 'id', x ->> 'item_id'), coalesce(x ->> 'name', x ->> 'itemname', '?'),
            x ->> 'variation_name', q, to_paise(pr), to_paise(lt));
    gross := gross + to_paise(lt);
  end loop;
  if gross = 0 then gross := to_paise(coalesce(jnum(ord -> 'core_total'), 0)); end if;
  if gross = 0 then gross := tot - tax + disc; end if;
  update sales_orders set gross_p = gross where id = so;
  update petpooja_inbox set status = 'ingested' where id = inbox;
  return jsonb_build_object('success', '1', 'message', 'Order saved', 'orderID', oid);
end $$;

-- Re-run stored payloads (after a location token or restID is fixed)
create or replace function replay_petpooja(p_since timestamptz default now() - interval '7 days') returns int
language plpgsql security definer set search_path = public as $$
declare r record; n int := 0; tok text;
begin
  perform need_role('owner','admin');
  for r in select * from petpooja_inbox where status in ('error','new') and received_at >= p_since order by id loop
    select petpooja_token into tok from locations where petpooja_rest_id = r.rest_id;
    if tok is not null then perform ingest_petpooja(tok, r.payload); update petpooja_inbox set status = 'ignored', error = 'replayed' where id = r.id; n := n + 1; end if;
  end loop;
  return n;
end $$;

-- Upload fallback (Petpooja item-wise report exported per day or per bill).
-- p_rows: [{date, bill_no?, item, item_id?, qty, amount, tax?, discount?}]
create or replace function import_sales(p_location uuid, p_rows jsonb) returns jsonb language plpgsql security definer set search_path = public as $$
declare r record; so uuid; n int := 0; lines int := 0;
begin
  perform need_role('owner','admin','finance','data_entry');
  for r in select coalesce(x ->> 'bill_no', 'day') bill, (x ->> 'date')::date d,
                  sum(to_paise(coalesce(jnum(x -> 'amount'), 0))) gross, sum(to_paise(coalesce(jnum(x -> 'tax'), 0))) tax,
                  sum(to_paise(coalesce(jnum(x -> 'discount'), 0))) disc, jsonb_agg(x) xs
             from jsonb_array_elements(p_rows) x group by 1, 2 loop
    insert into sales_orders (location_id, source, external_id, business_date, gross_p, discount_p, tax_p, total_p)
    values (p_location, 'upload', r.d::text || '/' || r.bill, r.d, r.gross, r.disc, r.tax, r.gross - r.disc + r.tax)
    on conflict (location_id, source, external_id) do update set gross_p = excluded.gross_p, discount_p = excluded.discount_p,
       tax_p = excluded.tax_p, total_p = excluded.total_p
    returning id into so;
    delete from sales_lines where order_id = so;
    insert into sales_lines (order_id, menu_item_id, petpooja_item_id, name, qty, price_p, total_p)
    select so, match_menu_item(p_location, x ->> 'item_id', x ->> 'item'), x ->> 'item_id', x ->> 'item',
           coalesce(jnum(x -> 'qty'), 0), case when coalesce(jnum(x -> 'qty'), 0) = 0 then 0 else to_paise(jnum(x -> 'amount') / jnum(x -> 'qty')) end,
           to_paise(coalesce(jnum(x -> 'amount'), 0))
      from jsonb_array_elements(r.xs) x where nullif(x ->> 'item', '') is not null;
    get diagnostics lines = row_count;
    n := n + 1;
  end loop;
  return jsonb_build_object('orders', n);
end $$;

-- p_rows: [{date, gross, net, tax}]
create or replace function import_sales_totals(p_location uuid, p_rows jsonb) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','admin','finance','data_entry');
  insert into sales_day_totals (location_id, business_date, gross_p, net_p, tax_p, source)
  select p_location, (x ->> 'date')::date, to_paise(jnum(x -> 'gross')), to_paise(coalesce(jnum(x -> 'net'), jnum(x -> 'gross'))),
         to_paise(coalesce(jnum(x -> 'tax'), 0)), 'upload'
    from jsonb_array_elements(p_rows) x
  on conflict (location_id, business_date) do update set gross_p = excluded.gross_p, net_p = excluded.net_p, tax_p = excluded.tax_p;
  get diagnostics n = row_count;
  return n;
end $$;

-- Teach the system a Petpooja name: it maps past and future sales lines to the menu item.
create or replace function map_sales_name(p_menu_item uuid, p_name text, p_pp_id text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int; br uuid;
begin
  perform need_role('owner','admin','data_entry');
  select brand_id into br from menu_items where id = p_menu_item;
  update menu_items set aliases = case when norm(p_name) = any (select norm(a) from unnest(aliases) a) or norm(name) = norm(p_name) then aliases else aliases || p_name end,
                        petpooja_item_id = coalesce(petpooja_item_id, p_pp_id)
   where id = p_menu_item;
  update sales_lines s set menu_item_id = p_menu_item from sales_orders o, locations l
   where s.order_id = o.id and o.location_id = l.id and l.brand_id = br and s.menu_item_id is null
     and (norm(s.name) = norm(p_name) or (p_pp_id is not null and s.petpooja_item_id = p_pp_id));
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- M8: payments and statements ----------
create or replace function record_payment(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text,
                                          p_bills uuid[], p_claims uuid[], p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  perform need_role('owner','finance','admin');
  insert into payments (vendor_id, amount_p, paid_on, mode, reference, note, bill_ids, claim_ids, created_by)
  values (p_vendor, p_amount_p, p_on, p_mode, p_ref, p_note, coalesce(p_bills, '{}'), coalesce(p_claims, '{}'), auth.uid()) returning id into id_;
  update claims set status = 'credited', credit_note_ref = coalesce(credit_note_ref, 'deducted in payment ' || coalesce(p_ref, id_::text)),
                    resolved_by = auth.uid(), resolved_at = now()
   where id = any (coalesce(p_claims, '{}')) and vendor_id = p_vendor and status in ('open','sent');
  return id_;
end $$;

create or replace function add_statement(p_vendor uuid, p_account text, p_as_of date, p_closing_p bigint, p_source text)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  perform need_role('owner','finance','admin','data_entry');
  insert into vendor_statements (vendor_id, account, as_of, closing_p, source, created_by)
  values (p_vendor, p_account, p_as_of, p_closing_p, p_source, auth.uid()) returning id into id_;
  return id_;
end $$;

-- ######## migrations/0003_reports.sql ########
-- Tharunam Ops: what the owner sees (PRD M6, M7, M8). Views run with the caller's rights (security_invoker),
-- so a shop user only ever sees their own shop.

-- ---------- expected use from sales × recipes ----------
create view expected_use with (security_invoker = true) as
with sold as (
  select o.location_id, o.business_date, s.menu_item_id, sum(s.qty) qty
    from sales_lines s join sales_orders o on o.id = s.order_id
   where not o.cancelled and s.menu_item_id is not null
   group by 1, 2, 3)
select sold.location_id, sold.business_date, r.item_id, sum(sold.qty * r.qty_base) qty_base
  from sold cross join lateral recipe_explode(sold.menu_item_id, sold.business_date) r
 group by 1, 2, 3;

-- ---------- stock ----------
create view count_points with (security_invoker = true) as
select distinct on (c.location_id, l.item_id, c.business_date)
       c.location_id, l.item_id, c.business_date, l.qty, c.kind
  from stock_counts c join stock_count_lines l on l.count_id = c.id
 where c.kind <> 'spot_check'
 order by c.location_id, l.item_id, c.business_date, c.submitted_at desc;

create view stock_on_hand with (security_invoker = true) as
with last as (
  select distinct on (location_id, item_id) location_id, item_id, business_date, qty
    from count_points order by location_id, item_id, business_date desc)
select k.location_id, k.item_id, last.business_date last_count_date, last.qty last_count_qty,
       coalesce(last.qty, 0) + coalesce((select sum(m.qty_base) from stock_moves m where m.location_id = k.location_id and m.item_id = k.item_id
                                          and m.business_date > coalesce(last.business_date, '1900-01-01')), 0) qty_base
  from (select distinct location_id, item_id from stock_moves union select location_id, item_id from count_points) k
  left join last on last.location_id = k.location_id and last.item_id = k.item_id;

-- ---------- slippage: between two counts of an item, actual use vs what sales say should have been used ----------
create view slippage with (security_invoker = true) as
with p as (
  select cp.*, lag(cp.business_date) over w prev_date, lag(cp.qty) over w prev_qty
    from count_points cp window w as (partition by cp.location_id, cp.item_id order by cp.business_date))
select p.location_id, p.item_id, p.prev_date from_date, p.business_date to_date, p.prev_qty open_qty, p.qty close_qty,
       coalesce(mv.in_qty, 0) in_qty, coalesce(mv.out_qty, 0) out_qty, coalesce(mv.wastage_qty, 0) wastage_qty,
       p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty actual_use,
       coalesce(ex.qty, 0) expected_use,
       p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0) - coalesce(mv.wastage_qty, 0) unexplained_qty,
       cost_p(p.item_id, p.business_date) unit_cost_p,
       round((p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0) - coalesce(mv.wastage_qty, 0))
             * cost_p(p.item_id, p.business_date))::bigint unexplained_p,
       round(coalesce(mv.wastage_qty, 0) * cost_p(p.item_id, p.business_date))::bigint wastage_p,
       case when coalesce(ex.qty, 0) > 0
            then round((p.prev_qty + coalesce(mv.in_qty, 0) - coalesce(mv.out_qty, 0) - p.qty - coalesce(ex.qty, 0)) / ex.qty * 100, 1) end slip_pct,
       ex.qty is null and exists (select 1 from recipe_lines rl where rl.item_id = p.item_id) no_sales_data
  from p
  left join lateral (
    select sum(m.qty_base) filter (where m.kind in ('purchase','transfer_in','production_in','opening','correction') and m.qty_base > 0) in_qty,
           -sum(m.qty_base) filter (where m.kind in ('transfer_out','staff_issue','production_out') or (m.kind = 'correction' and m.qty_base < 0)) out_qty,
           -sum(m.qty_base) filter (where m.kind = 'wastage') wastage_qty
      from stock_moves m where m.location_id = p.location_id and m.item_id = p.item_id
       and m.business_date > p.prev_date and m.business_date <= p.business_date) mv on true
  left join lateral (
    select sum(e.qty_base) qty from expected_use e where e.location_id = p.location_id and e.item_id = p.item_id
       and e.business_date > p.prev_date and e.business_date <= p.business_date) ex on true
 where p.prev_date is not null;

-- ---------- money per shop per day ----------
create or replace function food_cats() returns text[] language sql immutable as $$
  select array['beverage_raw','food','bakery','dairy','produce','spices','provisions']
$$;

create view location_day with (security_invoker = true) as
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
  from stock_moves m join items i on i.id = m.item_id left join transfer_lines tl on tl.id = m.transfer_line_id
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

-- ---------- vendor dues by cycle, net of open claims ----------
create view bill_totals with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.location_id, b.bill_date, b.bill_no, b.status,
       coalesce(b.printed_total_p, (select sum(amount_p) from purchase_bill_lines l where l.bill_id = b.id) + b.tax_total_p + b.delivery_p + b.round_off_p, 0) total_p,
       b.bill_date + cycle_days(v) due_date
  from purchase_bills b join vendors v on v.id = b.vendor_id
 where b.deleted_at is null and b.status in ('received','confirmed') and not v.is_internal;

create view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(bt.billed_p, 0) billed_p,
       coalesce(pay.paid_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(bt.billed_p, 0) - coalesce(pay.paid_p, 0) balance_p,
       coalesce(bt.billed_p, 0) - coalesce(pay.paid_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due
  from vendors v
  left join (select vendor_id, sum(total_p) billed_p,
                    sum(total_p) filter (where due_date < current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) overdue_p,
                    sum(total_p) filter (where due_date between current_date and current_date + 7 and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) due_7d_p,
                    min(bill_date) filter (where not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) oldest_unpaid,
                    min(due_date) filter (where due_date >= current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) next_due
               from bill_totals group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(amount_p) paid_p from payments where deleted_at is null group by 1) pay on pay.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

-- statement mismatches: what the vendor says we owe vs what our bills and payments say
create view statement_check with (security_invoker = true) as
select s.id, s.vendor_id, v.name vendor, s.account, s.as_of, s.closing_p stated_p,
       coalesce((select sum(total_p) from bill_totals b where b.vendor_id = s.vendor_id and b.bill_date <= s.as_of), 0)
       - coalesce((select sum(amount_p) from payments p where p.vendor_id = s.vendor_id and p.paid_on <= s.as_of and p.deleted_at is null), 0) ours_p,
       s.source
  from vendor_statements s join vendors v on v.id = s.vendor_id;

-- ---------- prices ----------
create view price_history with (security_invoker = true) as
select b.vendor_id, l.item_id, b.bill_date, b.location_id, round(l.rate_p / nullif(l.factor, 0))::bigint rate_base_p, l.unit, b.id bill_id, b.bill_no
  from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
 where b.deleted_at is null and b.status <> 'void' and l.item_id is not null and l.rate_p > 0 and b.bill_date is not null;

create view price_drift with (security_invoker = true) as
with h as (select *, row_number() over (partition by vendor_id, item_id order by bill_date desc) rn from price_history)
select h.vendor_id, h.item_id, max(h.rate_base_p) filter (where rn = 1) last_p, max(h.bill_date) filter (where rn = 1) last_date,
       max(h.rate_base_p) filter (where rn = 2) prev_p, min(h.rate_base_p) min_p, max(h.rate_base_p) max_p, count(*) bills,
       round((max(h.rate_base_p) - min(h.rate_base_p))::numeric / nullif(min(h.rate_base_p), 0) * 100, 1) spread_pct
  from h group by 1, 2;

create view transfer_price_conflicts with (security_invoker = true) as
select t.transfer_date, tl.item_id, array_agg(distinct tl.price_p order by tl.price_p) prices, count(distinct t.id) transfers
  from transfer_lines tl join transfers t on t.id = tl.transfer_id
 where t.deleted_at is null and tl.qty > 0
 group by 1, 2 having count(distinct tl.price_p) > 1;

-- ---------- vendor scorecard ----------
create view vendor_scorecard with (security_invoker = true) as
select v.id vendor_id, v.name,
       count(distinct b.id) bills,
       count(distinct b.id) filter (where 'TOTAL_MISMATCH' = any (b.flags)) total_mismatches,
       count(distinct b.id) filter (where 'LIKELY_KEYING_ERROR' = any (b.flags) or 'LINE_MATH' = any (b.flags)) keying_errors,
       count(distinct b.id) filter (where 'RATE_DRIFT' = any (b.flags)) price_changes,
       count(distinct b.id) filter (where 'HAND_MARKED_SHORT' = any (b.flags) or exists (select 1 from claims c join purchase_bill_lines l on l.id = c.bill_line_id where l.bill_id = b.id)) short_bills,
       coalesce((select sum(value_p) from claims c where c.vendor_id = v.id), 0) claims_p,
       coalesce((select sum(value_p) from claims c where c.vendor_id = v.id and c.status = 'credited'), 0) recovered_p
  from vendors v left join purchase_bills b on b.vendor_id = v.id and b.deleted_at is null and b.status <> 'void'
 group by v.id, v.name;
-- What the shop should have of an item right now: last count + everything that moved since − what sales used since.
create or replace function expected_stock(p_location uuid, p_item uuid, p_date date) returns numeric language sql stable as $$
  with last as (
    select c.business_date, l.qty from stock_counts c join stock_count_lines l on l.count_id = c.id
     where c.location_id = p_location and l.item_id = p_item and c.business_date < p_date and c.kind <> 'spot_check'
     order by c.business_date desc, c.submitted_at desc limit 1)
  select (select qty from last)
       + coalesce((select sum(qty_base) from stock_moves m where m.location_id = p_location and m.item_id = p_item
                     and m.business_date > coalesce((select business_date from last), '1900-01-01') and m.business_date <= p_date), 0)
       - coalesce((select sum(e.qty_base) from expected_use e where e.location_id = p_location and e.item_id = p_item
                     and e.business_date > coalesce((select business_date from last), '1900-01-01') and e.business_date <= p_date), 0)
$$;

-- Before submitting: which entries are far from what was expected (ask for a recount, keep both numbers)
create or replace function count_check(p_location uuid, p_lines jsonb, p_date date default null)
returns table (item_id uuid, entered numeric, expected numeric) language sql stable security definer set search_path = public as $$
  select (x ->> 'item_id')::uuid, (x ->> 'qty')::numeric, round(expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))), 3)
    from jsonb_array_elements(p_lines) x
   where can_see_location(p_location)
     and expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))) is not null
     and abs((x ->> 'qty')::numeric - expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location))))
         > greatest(0.5, abs(expected_stock(p_location, (x ->> 'item_id')::uuid, coalesce(p_date, business_date_for(p_location)))) * coalesce(setting_num('recount_pct'), 25) / 100)
$$;


-- ######## migrations/0004_board.sql ########
-- Tharunam Ops: owner dashboard, alerts and the generated P&L (PRD M7). Functions run with the caller's rights.

-- Shops worst first for one business day
create or replace function shop_board(p_date date default null)
returns table (location_id uuid, name text, zone text, brand text, site text,
               net_p bigint, orders bigint, net_7d_p bigint, food_7d_p bigint, food_pct_7d numeric, disposables_pct_7d numeric,
               slippage_p bigint, slippage_items int, count_status text, open_claims_p bigint, last_sale_at timestamptz,
               petpooja_live boolean)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  select l.id, l.name, z.name, b.name, l.site,
         coalesce((select sum(net_p) from location_day x where x.location_id = l.id and x.business_date = (select d from d)), 0)::bigint,
         coalesce((select sum(orders) from location_day x where x.location_id = l.id and x.business_date = (select d from d)), 0)::bigint,
         s7.net, s7.food,
         round(s7.food::numeric / nullif(s7.net, 0) * 100, 1),
         round(s7.disp::numeric / nullif(s7.net, 0) * 100, 1),
         coalesce(sl.v, 0)::bigint, coalesce(sl.n, 0)::int,
         case when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full') and not c.late) then 'done'
              when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full')) then 'late'
              when not exists (select 1 from count_lists cl where cl.location_id = l.id) then 'no list'
              else 'missing' end,
         coalesce((select sum(value_p) from claims c where c.location_id = l.id and c.status in ('open','sent')), 0)::bigint,
         (select max(ordered_at) from sales_orders o where o.location_id = l.id),
         l.petpooja_rest_id is not null or exists (select 1 from sales_orders o where o.location_id = l.id and o.source = 'petpooja_push')
    from locations l
    left join zones z on z.id = l.zone_id left join brands b on b.id = l.brand_id
    left join lateral (select sum(net_p)::bigint net, sum(food_cost_p)::bigint food, sum(disposables_p)::bigint disp from location_day x
                        where x.location_id = l.id and x.business_date between (select d from d) - 6 and (select d from d)) s7 on true
    left join lateral (select sum(unexplained_p) v, count(*) filter (where unexplained_p > 0) n from slippage s
                        where s.location_id = l.id and s.to_date = (select d from d)) sl on true
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by round(s7.food::numeric / nullif(s7.net, 0) * 100, 1) desc nulls last, coalesce(sl.v, 0) desc
$$;

-- "Needs you today"
create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  -- night counts missing
  select 1, 'count_missing', l.id, l.name || ': no night count for ' || to_char((select d from d), 'DD Mon'), null
    from locations l where l.type = 'shop' and l.active and exists (select 1 from count_lists cl where cl.location_id = l.id)
     and not exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = (select d from d) and c.kind in ('nightly','weekly_full'))
  union all
  -- transfers not confirmed by the shop after a day
  select 1, 'transfer_unconfirmed', p.location_id, 'Transfer ' || coalesce(t.transfer_no, '') || ' to ' || p.name || ' not confirmed since ' || to_char(t.transfer_date, 'DD Mon'), t.id::text
    from transfers t join parties p on p.id = t.party_id where t.status = 'dispatched' and t.transfer_date < (select d from d)
  union all
  -- claims open too long
  select 2, 'claim_stale', c.location_id, 'Claim ' || coalesce(v.name, 'godown') || ' · ' || coalesce(i.name, '') || ' open ' || (current_date - c.raised_at::date) || ' days', c.id::text
    from claims c left join vendors v on v.id = c.vendor_id left join items i on i.id = c.item_id
   where c.status = 'open' and c.raised_at < now() - make_interval(hours => coalesce(setting_num('claim_sla_hours'), 48)::int)
  union all
  -- bills waiting for review with serious flags
  select 2, 'bill_flagged', b.location_id, coalesce(v.name, b.vendor_text, 'Bill') || ' ' || coalesce(b.bill_no, '') || ': ' || array_to_string(b.flags, ', '), b.id::text
    from purchase_bills b left join vendors v on v.id = b.vendor_id
   where b.status in ('draft','received') and b.deleted_at is null
     and b.flags && array['TOTAL_MISMATCH','LIKELY_KEYING_ERROR','DUPLICATE','ENTITY_NOT_APPROVED','DATE_OUT_OF_SEQUENCE','LINE_MATH']
  union all
  -- the same item at two transfer prices on one day (should be impossible)
  select 2, 'transfer_price_conflict', null, i.name || ' sent at ' || array_to_string(array(select '₹' || (x / 100.0)::text from unnest(c.prices) x), ' and ') || ' on ' || to_char(c.transfer_date, 'DD Mon'), null
    from transfer_price_conflicts c join items i on i.id = c.item_id where c.transfer_date >= (select d from d) - 7
  union all
  -- vendor statement does not match our books
  select 2, 'statement_mismatch', null, s.vendor || coalesce(' (' || s.account || ')', '') || ': says ₹' || (s.stated_p / 100) || ', our books ₹' || (s.ours_p / 100), s.id::text
    from statement_check s where abs(s.stated_p - s.ours_p) > 100000 and s.as_of >= (select d from d) - 30
  union all
  -- a shop traded but no bill or delivery was captured
  select 3, 'no_bills', l.id, l.name || ': sales but no deliveries captured on ' || to_char((select d from d), 'DD Mon'), null
    from locations l where l.type = 'shop' and l.active
     and exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = (select d from d))
     and not exists (select 1 from receipts r where r.location_id = l.id and r.business_date = (select d from d))
  union all
  -- sales lines Petpooja sent that no menu item matches (no recipe = no expected use)
  select 3, 'unmapped_sales', o.location_id, count(distinct s.name) || ' Petpooja items not linked to the menu at ' || l.name, null
    from sales_lines s join sales_orders o on o.id = s.order_id join locations l on l.id = o.location_id
   where s.menu_item_id is null and o.business_date >= (select d from d) - 7
   group by o.location_id, l.name
  union all
  -- slippage over tolerance
  select 2, 'slippage', s.location_id, l.name || ': ' || i.name || ' ' || round(s.unexplained_qty, 2) || ' ' || i.base_unit || ' unexplained (₹' || round(s.unexplained_p / 100.0) || ')', null
    from slippage s join locations l on l.id = s.location_id join items i on i.id = s.item_id
   where s.to_date = (select d from d) and s.unexplained_p > 0 and coalesce(abs(s.slip_pct), 100) > coalesce(setting_num('slippage_tolerance_pct'), 3)
  order by 1, 2
$$;

-- Generated P&L for one month: from captured data only, no typed plugs (PRD M7.5)
create or replace function pnl(p_month date)
returns table (location_id uuid, name text, zone text, brand text, site text, basis text,
               gross_p bigint, tax_p bigint, net_p bigint,
               food_p bigint, stock_change_p bigint, disposables_p bigint, consumables_p bigint, wastage_p bigint, staff_food_p bigint, godown_markup_p bigint,
               rent_p bigint, eb_p bigint, water_p bigint, cam_p bigint, salary_p bigint, petty_cash_p bigint, other_exp_p bigint, royalty_p bigint,
               profit_p bigint, food_pct numeric, margin_pct numeric)
language sql stable security invoker set search_path = public as $$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month - 1 day')::date m1),
  shops as (select l.* from locations l where l.type = 'shop' and can_see_location(l.id)),
  ld as (select x.location_id, sum(gross_p) gross_p, sum(tax_p) tax_p, sum(net_p) net_p, sum(food_cost_p) food_p, sum(disposables_p) disp_p,
                sum(consumables_p) cons_p, sum(wastage_p) wastage_p, sum(staff_food_p) staff_p, sum(godown_markup_p) markup_p
           from location_day x, m where x.business_date between m.m0 and m.m1 group by 1),
  site_sales as (select s.site, sum(ld.net_p) net_p, count(*) n from shops s left join ld on ld.location_id = s.id where s.site is not null group by 1),
  -- full counts at both ends of the month turn "bought" into "used"
  stockv as (
    select s.id location_id,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown','opening') and c.business_date between m.m0 - 7 and m.m0)) open_v,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown') and c.business_date between m.m1 - 7 and m.m1)) close_v
    from shops s),
  ex as (
    select s.id location_id, e.type,
      sum(case when e.location_id = s.id then e.amount_p
               when e.site = s.site and e.allocation = 'sales_share' then round(e.amount_p * coalesce(ld.net_p, 0)::numeric / nullif(ss.net_p, 0))
               when e.site = s.site then round(e.amount_p::numeric / nullif(ss.n, 0)) end)::bigint amt
      from shops s join expenses e on (e.location_id = s.id or e.site = s.site) and e.month = (select m0 from m)
      left join ld on ld.location_id = s.id left join site_sales ss on ss.site = s.site
     group by 1, 2)
  select s.id, s.name, z.name, b.name, s.site,
         case when sv.open_v is not null and sv.close_v is not null then 'counted' else 'receipts' end,
         coalesce(ld.gross_p, 0)::bigint, coalesce(ld.tax_p, 0)::bigint, coalesce(ld.net_p, 0)::bigint,
         coalesce(ld.food_p, 0)::bigint,
         coalesce(round(sv.open_v - sv.close_v), 0)::bigint,
         coalesce(ld.disp_p, 0)::bigint, coalesce(ld.cons_p, 0)::bigint, coalesce(ld.wastage_p, 0)::bigint, coalesce(ld.staff_p, 0)::bigint, coalesce(ld.markup_p, 0)::bigint,
         coalesce((select amt from ex where ex.location_id = s.id and type = 'rent'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'eb'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'water'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'cam'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'salary'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'petty_cash'), 0),
         coalesce((select sum(amt) from ex where ex.location_id = s.id and type in ('gas','maintenance','other')), 0)::bigint,
         round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)::bigint,
         -- profit = net sales − everything consumed − expenses − royalty (godown markup is internal: shown, not deducted twice)
         (coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(round(sv.open_v - sv.close_v), 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0)
          - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end))::bigint,
         round((coalesce(ld.food_p, 0) + coalesce(sv.open_v - sv.close_v, 0)) / nullif(ld.net_p, 0) * 100, 1),
         round((coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(sv.open_v - sv.close_v, 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0) - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)
          / nullif(ld.net_p, 0) * 100, 1)
    from shops s left join zones z on z.id = s.zone_id left join brands b on b.id = s.brand_id
    left join ld on ld.location_id = s.id left join stockv sv on sv.location_id = s.id
   order by z.name, s.site nulls last, s.name
$$;

-- Days with sales but nothing received, per shop, over a range (missing data report)
create or replace function missing_data(p_from date, p_to date)
returns table (location_id uuid, name text, day date, has_sales boolean, has_receipts boolean, has_count boolean)
language sql stable security invoker set search_path = public as $$
  select l.id, l.name, g::date,
         exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = g::date)
           or exists (select 1 from sales_day_totals t where t.location_id = l.id and t.business_date = g::date),
         exists (select 1 from receipts r where r.location_id = l.id and r.business_date = g::date)
           or exists (select 1 from purchase_bills b where b.location_id = l.id and b.bill_date = g::date and b.deleted_at is null),
         exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = g::date)
    from locations l cross join generate_series(p_from, p_to, interval '1 day') g
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by l.name, g
$$;

-- The report views look expensive to the planner (estimates in the millions) though they run in milliseconds,
-- so Postgres would spend seconds JIT-compiling each call. Off for the report functions and for app logins.
do $$ declare f regprocedure; begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace
            and p.proname in ('expected_stock','count_check','shop_board','alerts','pnl','missing_data') loop
    execute format('alter function %s set jit = off', f);
  end loop;
end $$;
do $$ begin
  alter role authenticated set jit = off;
exception when insufficient_privilege then
  raise notice 'Could not turn JIT off for the authenticated role; the report functions have it off already.';
end $$;

-- ######## migrations/0005_access.sql ########
-- Tharunam Ops: access. The anonymous key reads nothing. Staff read what their role and locations allow.
-- Documents (bills, transfers, counts, claims, stock) change only through the functions in 0002; masters are edited
-- directly by owners and V-BOG admins (and every change is in audit_log).

revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from public, anon;
grant usage on schema public to authenticated;
grant select on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- the Petpooja receiver is called only by the edge function with the service key
revoke execute on function ingest_petpooja(text, jsonb) from authenticated;

do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- reads: masters for all staff
do $$ declare t text; begin
  foreach t in array array['settings','zones','brands','locations','billing_entities','parties','vendors','items','unit_conversions',
                           'price_purchase','price_transfer','menu_items','sub_recipes','recipes','recipe_lines','count_lists'] loop
    execute format('create policy staff_read on public.%I for select to authenticated using (public.is_staff())', t);
  end loop;
end $$;
create policy own_or_all on profiles for select to authenticated using (id = auth.uid() or public.sees_all());

-- reads: by location
create policy loc_read on purchase_bills for select to authenticated using (public.can_see_location(location_id) or (location_id is null and public.sees_all()));
create policy loc_read on purchase_bill_lines for select to authenticated using (exists (select 1 from purchase_bills b where b.id = bill_id and (public.can_see_location(b.location_id) or (b.location_id is null and public.sees_all()))));
create policy loc_read on receipts for select to authenticated using (public.can_see_location(location_id));
create policy loc_read on receipt_lines for select to authenticated using (exists (select 1 from receipts r where r.id = receipt_id and public.can_see_location(r.location_id)));
create policy loc_read on transfers for select to authenticated using (
  public.can_see_location(from_location_id) or public.can_see_location((select location_id from parties p where p.id = party_id)));
create policy loc_read on transfer_lines for select to authenticated using (exists (select 1 from transfers t where t.id = transfer_id and
  (public.can_see_location(t.from_location_id) or public.can_see_location((select location_id from parties p where p.id = t.party_id)))));
create policy loc_read on indents for select to authenticated using (public.can_see_location(to_location_id) or public.can_see_location((select location_id from parties p where p.id = party_id)));
create policy loc_read on claims for select to authenticated using (public.can_see_location(location_id) or owner_id = auth.uid());
create policy loc_read on stock_moves for select to authenticated using (public.can_see_location(location_id));
create policy loc_read on stock_counts for select to authenticated using (public.can_see_location(location_id));
create policy loc_read on stock_count_lines for select to authenticated using (exists (select 1 from stock_counts c where c.id = count_id and public.can_see_location(c.location_id)));
create policy loc_read on wastage for select to authenticated using (public.can_see_location(location_id));
create policy loc_read on sales_orders for select to authenticated using (public.can_see_location(location_id));
create policy loc_read on sales_lines for select to authenticated using (exists (select 1 from sales_orders o where o.id = order_id and public.can_see_location(o.location_id)));
create policy loc_read on sales_day_totals for select to authenticated using (public.can_see_location(location_id));
-- money and system: owners, finance, admins
do $$ declare t text; begin
  foreach t in array array['payments','vendor_statements','expenses','petpooja_inbox','audit_log'] loop
    execute format('create policy money_read on public.%I for select to authenticated using (public.my_role() in (''owner'',''finance'',''admin''))', t);
  end loop;
end $$;

-- writes: masters by owner/admin (prices and recipes only through set_*_price / save_recipe, which ask for a reason)
grant insert, update on zones, brands, locations, billing_entities, parties, vendors, items, unit_conversions, menu_items,
  sub_recipes, count_lists, settings, expenses to authenticated;
-- profiles are changed only by the staff-admin function (service key), which stops anyone changing their own role
grant delete on unit_conversions, count_lists, expenses to authenticated;
do $$ declare t text; begin
  foreach t in array array['zones','brands','locations','billing_entities','parties','vendors','items','unit_conversions','menu_items',
                           'sub_recipes','count_lists','settings'] loop
    execute format('create policy admin_write on public.%I for insert to authenticated with check (public.my_role() in (''owner'',''admin''))', t);
    execute format('create policy admin_update on public.%I for update to authenticated using (public.my_role() in (''owner'',''admin'')) with check (public.my_role() in (''owner'',''admin''))', t);
  end loop;
end $$;
create policy admin_delete on unit_conversions for delete to authenticated using (public.my_role() in ('owner','admin'));
create policy admin_delete on count_lists for delete to authenticated using (public.my_role() in ('owner','admin'));
-- data entry may add vendors and items met on new bills (they stay unverified until an admin checks them)
create policy entry_add on vendors for insert to authenticated with check (public.my_role() = 'data_entry');
create policy entry_add on items for insert to authenticated with check (public.my_role() = 'data_entry' and not verified);
-- expenses: owners and finance
create policy money_write on expenses for insert to authenticated with check (public.my_role() in ('owner','finance','admin'));
create policy money_update on expenses for update to authenticated using (public.my_role() in ('owner','finance','admin'));
create policy money_delete on expenses for delete to authenticated using (public.my_role() in ('owner','finance','admin'));

-- ######## migrations/0006_storage_realtime.sql ########
-- Bill, receipt and claim photos: private bucket, any signed-in staff member may add; reading needs a signed URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('bills', 'bills', false, 15728640, array['image/jpeg','image/png','image/webp','image/heic','application/pdf'])
on conflict (id) do nothing;

create policy bills_upload on storage.objects for insert to authenticated with check (bucket_id = 'bills' and public.is_staff());
create policy bills_read on storage.objects for select to authenticated using (bucket_id = 'bills' and public.is_staff());

-- Live dashboard: new sales, counts and claims are pushed to open screens.
do $$ begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table sales_orders, stock_counts, claims, transfers, purchase_bills;
  end if;
end $$;

-- ######## migrations/0007_reader.sql ########
-- The on-phone bill reader (web/src/reader): what it needs to know, and a flag for what it was unsure of.
-- Safe to run on the live database: it adds one column, one read-only function and one trigger.

-- How this vendor's bills look, only where the defaults are not enough:
-- {"marks": [text that is always on the paper], "billNo": regex, "handwritten": bool, "quantityOnly": bool, "taxInLines": bool, "noBillNo": bool}
-- Marks can be GST, phone or account numbers, so set them in the database, never in this public repository.
alter table vendors add column if not exists reader jsonb not null default '{}';

-- Vendors with the items they sold in the last 180 days, their spellings, usual prices and quantities.
create or replace function reader_catalog() returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  return (
    with sold as (
      select b.vendor_id, b.bill_date, l.qty, round(coalesce(l.rate_p, l.amount_p / nullif(l.qty, 0))::numeric / 100, 2) rate,
             coalesce(i.name, l.item_text) item, l.item_text, l.unit
        from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id left join items i on i.id = l.item_id
       where b.vendor_id is not null and b.deleted_at is null and b.status in ('received','confirmed','history')
         and b.bill_date > current_date - 180 and nullif(trim(l.item_text), '') is not null
    ), prices as (
      select vendor_id, item, jsonb_agg(rate order by n desc, rate) rates from (
        select vendor_id, item, rate, count(*) n, row_number() over (partition by vendor_id, item order by count(*) desc, rate) k
          from sold where rate > 0 group by vendor_id, item, rate) x where k <= 12 group by vendor_id, item
    ), units as (   -- the unit that goes with each price: milk at 210 is a 3-litre pack, at 70 a litre
      select vendor_id, item, jsonb_agg(jsonb_build_object('unit', unit, 'rate', rate) order by n desc) units from (
        select vendor_id, item, unit, percentile_disc(0.5) within group (order by rate) rate, count(*) n
          from sold where unit <> '' group by vendor_id, item, unit) x group by vendor_id, item
    ), listed as (
      select s.vendor_id, s.item, count(*) n, jsonb_strip_nulls(jsonb_build_object(
               'name', s.item, 'also', jsonb_agg(distinct s.item_text) filter (where s.item_text <> s.item),
               'last', (array_agg(s.rate order by s.bill_date desc) filter (where s.rate > 0))[1], 'rates', (select p.rates from prices p where p.vendor_id = s.vendor_id and p.item = s.item),
               'units', (select u.units from units u where u.vendor_id = s.vendor_id and u.item = s.item),
               'maxQty', percentile_disc(0.95) within group (order by s.qty))) j
        from sold s group by s.vendor_id, s.item
    )
    select jsonb_build_object('vendors', coalesce(jsonb_agg(jsonb_build_object(
             'id', v.id, 'name', v.name,
             'marks', (select coalesce(jsonb_agg(m), '[]') from unnest(array[v.name, v.gstin]) m where length(norm(m)) >= 6),
             'handwritten', v.bill_style in ('handwritten_estimate','credit_slip'), 'quantityOnly', v.bill_style = 'qty_only_challan',
             'items', coalesce((select jsonb_agg(l.j order by l.n desc) from listed l where l.vendor_id = v.id), '[]')) || v.reader order by v.name), '[]'),
           'buyers', (select jsonb_agg(distinct n) from (select unnest(name || aliases) n from billing_entities union select unnest(name || aliases) from locations
                                                         union select name from brands) x where length(norm(n)) >= 3))
      from vendors v where v.active);
end $$;
revoke all on function reader_catalog() from public, anon;
grant execute on function reader_catalog() to authenticated;

-- A bill the reader was unsure of stays flagged until the office confirms it.
create or replace function flag_unsure_reading() returns trigger language plpgsql as $$
begin
  new.flags := array_remove(new.flags, 'READER_UNSURE');
  if new.status in ('draft','received') and jsonb_path_exists(coalesce(new.extract_raw, '{}'), '$.issues[*] ? (@.level == "fix")') then
    new.flags := new.flags || 'READER_UNSURE'::text;
  end if;
  return new;
end $$;
drop trigger if exists flag_unsure_reading on purchase_bills;
create trigger flag_unsure_reading before update on purchase_bills for each row execute function flag_unsure_reading();

-- Pack sizes the bill history already uses but the pack list lacks, so new bills count the same way (a 3l pkt of milk is 3 l).
insert into unit_conversions (item_id, unit, factor)
select item_id, lower(trim(unit)), min(factor) from purchase_bill_lines
 where item_id is not null and trim(unit) <> '' and factor <> 1 group by 1, 2 having count(distinct factor) = 1
on conflict do nothing;

-- ######## migrations/0008_reconcile.sql ########
-- Tharunam Ops: after a bill is read.
--   1. Price and quantity checks against recent bills (a rise over two weeks, a cheaper vendor, an unusual quantity).
--   2. Every problem on a bill becomes a check to settle: fix our entry, accept, claim from the vendor, or write off.
--      Problems taken up with the vendor have an owner, a due date and notes, until settled.
--   3. A bill is reconciled when the shop has ticked what came and every check and claim on it is settled.
--   4. A vendor ledger: bills, payments, credit notes and settled claims with a running balance.
-- Runs once on a database that has 0001-0007. Nothing here changes a bill's figures.

-- ---------- rules (Set-up › Rules) ----------
insert into settings (key, value, note) values
  ('price_window_days', '14', 'Prices are compared with this vendor''s bills for the same item over this many days'),
  ('price_up_pct', '5', 'Flag a line priced this % above the vendor''s average for the item over the price window'),
  ('price_up_pct_produce', '25', 'The same for vegetables and fruit (category produce), whose prices move every day'),
  ('price_trend_pct', '5', 'Flag a rise that has lasted: this window''s prices this % above the window before'),
  ('price_trend_pct_produce', '20', 'The same for vegetables and fruit'),
  ('cheaper_elsewhere_pct', '10', 'Note a line when another vendor sold the same item this % cheaper in the price window'),
  ('qty_unusual_x', '3', 'Flag a line whose quantity is this many times this shop''s usual for the item'),
  ('followup_days', '3', 'A problem taken up with a vendor is due back this many days later')
on conflict (key) do nothing;

-- per item: overrides price_up_pct and price_trend_pct (say 30 for an item whose price swings)
alter table items add column if not exists price_tolerance_pct numeric check (price_tolerance_pct >= 0);

-- ---------- tables ----------
create table if not exists bill_issues (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references purchase_bills on delete cascade,
  code text not null,                          -- the flag: PRICE_UP, TOTAL_MISMATCH ...
  line_no int not null default 0,              -- 0 = the whole bill
  side text not null default 'ours' check (side in ('ours','vendor')),  -- fix our entry, or take it up with the vendor
  detail jsonb not null default '{}',
  amount_p bigint,                             -- money at stake, when it can be worked out
  status text not null default 'open' check (status in ('open','following','resolved')),
  outcome text check (outcome in ('fixed','accepted','claimed','written_off')),
  claim_id uuid references claims,
  owner_id uuid references profiles,
  due_on date,
  opened_at timestamptz not null default now(),
  resolved_by uuid, resolved_at timestamptz,
  unique (bill_id, code, line_no)
);
create index if not exists bill_issues_unsettled on bill_issues (bill_id) where status <> 'resolved';

create table if not exists bill_notes (
  id bigint generated always as identity primary key,
  bill_id uuid not null references purchase_bills on delete cascade,
  issue_id uuid references bill_issues on delete set null,
  kind text not null default 'note' check (kind in ('note','message','status')),
  note text not null,
  by_user uuid,
  at timestamptz not null default now()
);
create index if not exists bill_notes_bill on bill_notes (bill_id);

alter table purchase_bills add column if not exists reconciled_at timestamptz;
alter table purchase_bills add column if not exists reconciled_by uuid;

-- the bill a claim is about, also for claims on the whole bill (a wrong total has no line)
alter table claims add column if not exists bill_id uuid references purchase_bills;
update claims c set bill_id = l.bill_id from purchase_bill_lines l where l.id = c.bill_line_id and c.bill_id is null;
create or replace function claim_bill_trg() returns trigger language plpgsql as $$
begin
  if new.bill_id is null and new.bill_line_id is not null then
    select bill_id into new.bill_id from purchase_bill_lines where id = new.bill_line_id;
  end if;
  return new;
end $$;
drop trigger if exists claim_bill on claims;
create trigger claim_bill before insert or update of bill_line_id on claims for each row execute function claim_bill_trg();

-- ledger entries that are not bills or payments
create table if not exists vendor_entries (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  on_date date not null,
  kind text not null check (kind in ('opening','credit_note','debit_note','adjustment')),
  amount_p bigint not null check (amount_p <> 0),   -- + we owe more, − we owe less
  ref text,
  note text,
  claim_ids uuid[] not null default '{}',           -- claims this credit note settles
  created_by uuid, created_at timestamptz not null default now(),
  deleted_at timestamptz
);

do $$ declare t text; begin
  foreach t in array array['bill_issues','vendor_entries'] loop
    if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
    end if;
  end loop;
end $$;

-- ---------- 1. price and quantity checks ----------
-- Adds line flags PRICE_UP, CHEAPER_ELSEWHERE, QTY_UNUSUAL; returns them with their details. Prices are per base unit,
-- so 1 kg at ₹60 and 500 g at ₹32 compare. A price on the price list, or one the office accepted, is the new normal.
create or replace function price_checks(p_bill uuid, out o_flags text[], out o_detail jsonb)
language plpgsql security definer set search_path = public as $$
declare
  b purchase_bills; r record; win int; now_ numeric; avg_ numeric; prior numeric; recent numeric; reset_ date;
  tol numeric; trend numeric; listed numeric; o_name text; o_rate numeric; med numeric; n int; f text[];
begin
  o_flags := '{}'; o_detail := '{}';
  select * into b from purchase_bills where id = p_bill;
  if not found or b.status = 'history' then return; end if;
  win := coalesce(setting_num('price_window_days'), 14)::int;

  for r in select l.*, i.name item_name, i.category, i.base_unit, i.price_tolerance_pct
             from purchase_bill_lines l join items i on i.id = l.item_id
            where l.bill_id = p_bill and l.qty > 0 and l.factor > 0 loop
    f := '{}';

    -- quantity far above what this shop usually takes
    if not 'LIKELY_KEYING_ERROR' = any (r.flags) then
      select percentile_cont(0.5) within group (order by l2.qty * l2.factor), count(*) into med, n
        from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
       where l2.item_id = r.item_id and l2.bill_id <> p_bill and b2.deleted_at is null and b2.status <> 'void' and l2.qty > 0
         and b2.location_id is not distinct from b.location_id;
      if n >= 5 and med > 0 and r.qty * r.factor > med * coalesce(setting_num('qty_unusual_x'), 3) then
        f := f || 'QTY_UNUSUAL'::text;
        o_detail := o_detail || jsonb_build_object('QTY_UNUSUAL:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'qty', r.qty * r.factor, 'usual', round(med::numeric, 2), 'unit', r.base_unit));
      end if;
    end if;

    if b.vendor_id is not null and b.bill_date is not null and coalesce(r.rate_p, r.amount_p) > 0 then
      now_ := coalesce(r.rate_p, r.amount_p / r.qty) / r.factor;

      select round(price_p / unit_factor(r.item_id, unit)) into listed from price_purchase
       where vendor_id = b.vendor_id and item_id = r.item_id and valid_from <= b.bill_date order by valid_from desc limit 1;
      if 'ABOVE_PRICE_LIST' = any (r.flags) and listed > 0 then
        o_detail := o_detail || jsonb_build_object('ABOVE_PRICE_LIST:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'was', listed, 'now', round(now_), 'unit', r.base_unit));
      end if;

      -- from when to compare: the last price the office accepted, or the last price-list change
      select max(x) into reset_ from (
        select b2.bill_date x from bill_issues i join purchase_bills b2 on b2.id = i.bill_id
          join purchase_bill_lines l2 on l2.bill_id = i.bill_id and l2.line_no = i.line_no
         where i.outcome = 'accepted' and i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST')
           and b2.vendor_id = b.vendor_id and l2.item_id = r.item_id and b2.id <> b.id and b2.bill_date <= b.bill_date
        union all
        select valid_from from price_purchase where vendor_id = b.vendor_id and item_id = r.item_id and valid_from <= b.bill_date) z;

      with h as (
        select coalesce(l2.rate_p, l2.amount_p / l2.qty) / l2.factor rate, b2.bill_date d
          from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
         where l2.item_id = r.item_id and b2.vendor_id = b.vendor_id and b2.id <> b.id and b2.deleted_at is null and b2.status <> 'void'
           and l2.qty > 0 and l2.factor > 0 and coalesce(l2.rate_p, l2.amount_p) > 0
           and b2.bill_date between greatest(b.bill_date - 2 * win, coalesce(reset_, '-infinity'::date)) and b.bill_date)
      select avg(rate) filter (where d >= b.bill_date - win),
             avg(rate) filter (where d < b.bill_date - win),
             avg(rate) filter (where d > b.bill_date - win)
        into avg_, prior, recent from h;

      tol := coalesce(r.price_tolerance_pct, case when r.category = 'produce' then setting_num('price_up_pct_produce') end, setting_num('price_up_pct'), 5);
      trend := coalesce(r.price_tolerance_pct, case when r.category = 'produce' then setting_num('price_trend_pct_produce') end, setting_num('price_trend_pct'), 5);

      -- one price flag per line: a jump from the last bill (RATE_DRIFT) or the price list already says it
      if not r.flags && array['RATE_DRIFT','ABOVE_PRICE_LIST'] and (listed is null or now_ > listed * 1.005) then
        if avg_ > 0 and now_ > avg_ * (1 + tol / 100) then
          f := f || 'PRICE_UP'::text;
          o_detail := o_detail || jsonb_build_object('PRICE_UP:' || r.line_no, jsonb_build_object('item', r.item_name, 'kind', 'jump',
            'was', round(avg_), 'now', round(now_), 'days', win, 'unit', r.base_unit));
        elsif prior > 0 and now_ > prior * (1 + trend / 100) and coalesce(recent, now_) > prior * (1 + trend / 100) then
          f := f || 'PRICE_UP'::text;
          o_detail := o_detail || jsonb_build_object('PRICE_UP:' || r.line_no, jsonb_build_object('item', r.item_name, 'kind', 'trend',
            'was', round(prior), 'now', round(now_), 'days', win, 'unit', r.base_unit));
        end if;
      end if;

      -- another vendor sold it cheaper lately (a note for buying, not a problem with this bill)
      select v2.name, avg(coalesce(l2.rate_p, l2.amount_p / l2.qty) / l2.factor) into o_name, o_rate
        from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id join vendors v2 on v2.id = b2.vendor_id
       where l2.item_id = r.item_id and b2.vendor_id <> b.vendor_id and not v2.is_internal and b2.deleted_at is null and b2.status <> 'void'
         and l2.qty > 0 and l2.factor > 0 and coalesce(l2.rate_p, l2.amount_p) > 0 and b2.bill_date between b.bill_date - win and b.bill_date
       group by v2.name order by 2 limit 1;
      if o_rate > 0 and now_ > o_rate * (1 + coalesce(setting_num('cheaper_elsewhere_pct'), 10) / 100) then
        f := f || 'CHEAPER_ELSEWHERE'::text;
        o_detail := o_detail || jsonb_build_object('CHEAPER_ELSEWHERE:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'vendor', o_name, 'was', round(o_rate), 'now', round(now_), 'unit', r.base_unit));
      end if;
      o_name := null; o_rate := null;
    end if;

    if f <> '{}' then
      update purchase_bill_lines set flags = flags || f where id = r.id;
      o_flags := o_flags || f;
    end if;
  end loop;
  select coalesce(array_agg(distinct x order by x), '{}') into o_flags from unnest(o_flags) x;
end $$;

-- check_bill keeps its name for everything that calls it: the checks from 0002, then the price checks, then the
-- list of things to settle is brought up to date.
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'check_bill_core' and pronamespace = 'public'::regnamespace) then
    alter function check_bill(uuid) rename to check_bill_core;
  end if;
end $$;

create or replace function check_bill(p_bill uuid) returns text[] language plpgsql security definer set search_path = public as $$
declare f text[]; pf text[]; pd jsonb;
begin
  perform set_config('app.checking', 'on', true);
  f := check_bill_core(p_bill);
  select x.o_flags, x.o_detail into pf, pd from price_checks(p_bill) x;
  select coalesce(array_agg(distinct y order by y), '{}') into f from unnest(f || pf) y;
  update purchase_bills set flags = f, flag_detail = flag_detail || pd where id = p_bill;
  perform set_config('app.checking', '', true);
  perform sync_issues(p_bill);
  return f;
end $$;

-- ---------- 2. checks to settle ----------
create or replace function issue_side(p_code text, p_detail jsonb) returns text language sql immutable as $$
  select case
    when p_code in ('TOTAL_MISMATCH','PRICE_UP','ABOVE_PRICE_LIST','HAND_MARKED_SHORT','DUPLICATE','ENTITY_NOT_APPROVED','UNKNOWN_BUYER') then 'vendor'
    when p_code = 'RATE_DRIFT' and (p_detail ->> 'now')::numeric > (p_detail ->> 'was')::numeric then 'vendor'
    else 'ours' end
$$;

-- Brings bill_issues in line with the bill's flags: a new flag opens a check, a flag that has gone settles its
-- check as fixed. A check the office accepted, claimed or wrote off stays settled while its flag remains.
create or replace function sync_issues(p_bill uuid) returns void language plpgsql security definer set search_path = public as $$
declare b purchase_bills; cur jsonb;
begin
  select * into b from purchase_bills where id = p_bill;
  if not found or b.status = 'history' then return; end if;
  if b.status = 'void' or b.deleted_at is not null then
    update bill_issues set status = 'resolved', outcome = 'fixed', resolved_at = now(), resolved_by = auth.uid()
     where bill_id = p_bill and status <> 'resolved';
    return;
  end if;

  with line_flags as (
    select l.line_no, x code, b.flag_detail -> (x || ':' || l.line_no) d, l.qty, l.factor, l.rate_p, l.amount_p
      from purchase_bill_lines l cross join unnest(l.flags) x where l.bill_id = p_bill
  ), now_ as (
    select line_no, code, coalesce(d, '{}') d,
           case when code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') and d ? 'now' and d ? 'was'
                  then greatest(0, round(((d ->> 'now')::numeric - (d ->> 'was')::numeric) * qty * factor))::bigint
                when code = 'LINE_MATH' then abs(amount_p - round(qty * rate_p))::bigint
                when code in ('QTY_UNUSUAL','LIKELY_KEYING_ERROR') then amount_p end amt
      from line_flags where code <> 'CHEAPER_ELSEWHERE'
    union all
    select 0, x, coalesce(b.flag_detail -> x, '{}'),
           case x when 'TOTAL_MISMATCH' then abs((b.flag_detail -> x ->> 'diff')::bigint) when 'DUPLICATE' then b.printed_total_p end
      from unnest(b.flags) x where x not in (select code from line_flags) and x <> 'CHEAPER_ELSEWHERE'
  )
  select coalesce(jsonb_agg(jsonb_build_object('line_no', line_no, 'code', code, 'd', d, 'amt', amt)), '[]') into cur from now_;

  insert into bill_issues (bill_id, code, line_no, side, detail, amount_p, owner_id)
  select p_bill, c.code, c.line_no, issue_side(c.code, c.d), c.d, c.amt,
         case when issue_side(c.code, c.d) = 'vendor' then discrepancy_owner() end
    from jsonb_to_recordset(cur) c (line_no int, code text, d jsonb, amt bigint)
  on conflict (bill_id, code, line_no) do update set
    detail = excluded.detail, amount_p = excluded.amount_p, side = excluded.side,
    status = case when bill_issues.outcome = 'fixed' then 'open' else bill_issues.status end,
    opened_at = case when bill_issues.outcome = 'fixed' then now() else bill_issues.opened_at end,
    resolved_at = case when bill_issues.outcome = 'fixed' then null else bill_issues.resolved_at end,
    resolved_by = case when bill_issues.outcome = 'fixed' then null else bill_issues.resolved_by end,
    outcome = case when bill_issues.outcome = 'fixed' then null else bill_issues.outcome end;

  update bill_issues i set status = 'resolved', outcome = 'fixed', resolved_at = now(), resolved_by = auth.uid()
   where i.bill_id = p_bill and i.status <> 'resolved'
     and not exists (select 1 from jsonb_to_recordset(cur) c (line_no int, code text) where c.code = i.code and c.line_no = i.line_no);

  -- something new to settle on a reconciled bill opens it again
  if b.reconciled_at is not null and exists (select 1 from bill_issues where bill_id = p_bill and status <> 'resolved') then
    update purchase_bills set reconciled_at = null, reconciled_by = null where id = p_bill;
    insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Opened again: a new check after an edit', auth.uid());
  end if;
end $$;

-- confirming, voiding or a reader flag going away changes the bill outside check_bill
create or replace function bill_sync_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.checking', true), '') <> 'on'
     and (old.flags is distinct from new.flags or old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at) then
    perform sync_issues(new.id);
  end if;
  return null;
end $$;
drop trigger if exists bill_sync on purchase_bills;
create trigger bill_sync after update on purchase_bills for each row execute function bill_sync_trg();

create or replace function add_bill_note(p_bill uuid, p_note text, p_issue uuid default null, p_kind text default 'note')
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  if p_kind not in ('note','message') then raise exception 'Unknown note kind'; end if;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user) values (p_bill, p_issue, p_kind, trim(p_note), auth.uid());
end $$;

-- take a problem up with the vendor: who follows it and by when
create or replace function follow_issue(p_issue uuid, p_owner uuid default null, p_due date default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i bill_issues;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  if i.status = 'resolved' then raise exception 'Already settled'; end if;
  update bill_issues set status = 'following', owner_id = coalesce(p_owner, owner_id, auth.uid()),
         due_on = coalesce(p_due, ist_business_date(now()) + coalesce(setting_num('followup_days'), 3)::int)
   where id = p_issue;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status', 'Taken up with the vendor' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- settle a check: accepted (it is right; for a price, optionally the new price list price), claimed from the
-- vendor (raises a claim that runs until credited), or written off (with a reason). Returns the claim, if any.
create or replace function resolve_issue(p_issue uuid, p_outcome text, p_note text default null, p_amount_p bigint default null,
                                         p_update_price boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare i bill_issues; b purchase_bills; l purchase_bill_lines; cid uuid; amt bigint;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  if i.status = 'resolved' then raise exception 'Already settled'; end if;
  if p_outcome not in ('accepted','claimed','written_off') then raise exception 'Choose accept, claim or write off'; end if;
  if p_outcome = 'written_off' and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason to write it off'; end if;
  select * into b from purchase_bills where id = i.bill_id;
  select * into l from purchase_bill_lines where bill_id = i.bill_id and line_no = i.line_no and i.line_no > 0;

  if p_outcome = 'claimed' then
    amt := coalesce(p_amount_p, i.amount_p);
    if coalesce(amt, 0) <= 0 then raise exception 'How much to claim?'; end if;
    if b.vendor_id is null then raise exception 'Set the vendor first'; end if;
    insert into claims (against, vendor_id, location_id, bill_id, bill_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by)
    values ('vendor', b.vendor_id, b.location_id, b.id, l.id, l.item_id, 0, amt,
            case when i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') then 'price_mismatch' else 'overbilled' end,
            nullif(trim(coalesce(p_note, '')), ''), coalesce(i.owner_id, discrepancy_owner()), auth.uid())
    returning id into cid;
  end if;

  if p_outcome = 'accepted' and p_update_price then
    perform need_role('owner','admin');
    if l.id is null or l.item_id is null or b.vendor_id is null or coalesce(l.rate_p, 0) <= 0 then
      raise exception 'This line has no item or price to put on the price list';
    end if;
    perform set_config('app.reason', 'accepted on bill ' || coalesce(b.bill_no, b.id::text), true);
    delete from price_purchase where vendor_id = b.vendor_id and item_id = l.item_id and unit = lower(trim(l.unit))
       and valid_from = coalesce(b.bill_date, ist_business_date(now()));
    insert into price_purchase (vendor_id, item_id, unit, price_p, valid_from, set_by, reason)
    values (b.vendor_id, l.item_id, lower(trim(l.unit)), l.rate_p, coalesce(b.bill_date, ist_business_date(now())), auth.uid(),
            'accepted on bill ' || coalesce(b.bill_no, b.id::text));
  end if;

  update bill_issues set status = 'resolved', outcome = p_outcome, claim_id = cid, resolved_by = auth.uid(), resolved_at = now()
   where id = p_issue;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status',
          case p_outcome when 'accepted' then 'Accepted' || case when p_update_price then ', price list updated' else '' end
                         when 'claimed' then 'Claimed ₹' || (amt / 100.0)::numeric(12,2) || ' from the vendor'
                         else 'Written off' end || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
  return cid;
end $$;

create or replace function reopen_issue(p_issue uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i bill_issues;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  update bill_issues set status = 'open', outcome = null, resolved_at = null, resolved_by = null where id = p_issue;
  update purchase_bills set reconciled_at = null, reconciled_by = null where id = i.bill_id;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status', 'Opened again' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- ---------- 3. reconciliation ----------
create or replace view bill_recon with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.vendor_text, b.location_id, b.bill_no, b.bill_date, b.status, b.created_at, b.reconciled_at,
       coalesce(bt.total_p, b.printed_total_p)::bigint total_p,
       coalesce(i.open_n, 0)::int open_n, coalesce(i.following_n, 0)::int following_n, coalesce(i.overdue_n, 0)::int overdue_n,
       coalesce(i.vendor_n, 0)::int vendor_n, coalesce(i.at_stake_p, 0)::bigint at_stake_p, i.next_due,
       coalesce(c.claims_n, 0)::int claims_n, coalesce(c.claims_p, 0)::bigint claims_p,
       exists (select 1 from receipts r where r.bill_id = b.id) received,
       exists (select 1 from payments p where p.deleted_at is null and b.id = any (p.bill_ids)) paid,
       case when b.reconciled_at is not null then 'reconciled'
            when coalesce(i.open_n, 0) > 0 then 'open'
            when not exists (select 1 from receipts r where r.bill_id = b.id) then 'to_receive'
            when coalesce(i.following_n, 0) + coalesce(c.claims_n, 0) > 0 then 'following'
            else 'ready' end stage
  from purchase_bills b
  left join bill_totals bt on bt.bill_id = b.id
  left join (select bill_id, count(*) filter (where status = 'open') open_n, count(*) filter (where status = 'following') following_n,
                    count(*) filter (where status = 'following' and due_on < ist_business_date(now())) overdue_n,
                    count(*) filter (where status <> 'resolved' and side = 'vendor') vendor_n,
                    sum(amount_p) filter (where status <> 'resolved') at_stake_p, min(due_on) filter (where status = 'following') next_due
               from bill_issues group by bill_id) i on i.bill_id = b.id
  left join (select bill_id, count(*) claims_n, sum(value_p) claims_p from claims
              where status in ('open','sent') and bill_id is not null group by bill_id) c on c.bill_id = b.id
 where b.deleted_at is null and b.status not in ('void','history');

-- The shop has ticked what came, and every check and claim on the bill is settled: the bill is right, and ready
-- to pay. Confirms the bill too.
create or replace function reconcile_bill(p_bill uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare b purchase_bills; n_i int; n_c int;
begin
  perform need_role('owner','admin','finance','data_entry');
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  if b.status in ('history','void') then raise exception 'Only current bills are reconciled'; end if;
  if b.reconciled_at is not null then return; end if;
  if not exists (select 1 from receipts where bill_id = p_bill) then raise exception 'The shop has not ticked what came yet'; end if;
  if b.status <> 'confirmed' then perform confirm_bill(p_bill, p_note); end if;
  select count(*) into n_i from bill_issues where bill_id = p_bill and status <> 'resolved';
  select count(*) into n_c from claims where bill_id = p_bill and status in ('open','sent');
  if n_i + n_c > 0 then raise exception 'Settle these first: % check(s), % claim(s)', n_i, n_c; end if;
  update purchase_bills set reconciled_at = now(), reconciled_by = auth.uid() where id = p_bill;
  insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Reconciled' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

create or replace function unreconcile_bill(p_bill uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  update purchase_bills set reconciled_at = null, reconciled_by = null where id = p_bill;
  insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Opened again: ' || trim(p_reason), auth.uid());
end $$;

-- ---------- 4. vendor ledger ----------
-- + is what we owe. A bill counts once the shop has received it; a claim counts once it is credited (unless a
-- credit note entry already covers it); a payment's deducted claims count as those claims.
create or replace view vendor_ledger_rows with (security_invoker = true) as
select vendor_id, bill_date on_date, 1 ord, 'bill'::text kind, bill_id ref_id, bill_no ref, total_p::bigint amount_p, null::text note
  from bill_totals
union all
select vendor_id, paid_on, 3, 'payment', id, nullif(concat_ws(' ', upper(mode), reference), ''), -amount_p, note
  from payments where deleted_at is null
union all
select vendor_id, on_date, case kind when 'opening' then 0 else 2 end, kind, id, ref, amount_p, note
  from vendor_entries where deleted_at is null
union all
select c.vendor_id, (c.resolved_at at time zone 'Asia/Kolkata')::date, 2, 'claim', c.id, c.credit_note_ref, -c.value_p, c.reason
  from claims c join vendors v on v.id = c.vendor_id
 where c.against = 'vendor' and c.status = 'credited' and not v.is_internal
   and not exists (select 1 from vendor_entries e where e.deleted_at is null and c.id = any (e.claim_ids));

create or replace function vendor_ledger(p_vendor uuid)
returns table (on_date date, kind text, ref_id uuid, ref text, amount_p bigint, balance_p bigint, note text, stage text, paid boolean, seq bigint)
language sql stable security invoker set search_path = public as $$
  select r.on_date, r.kind, r.ref_id, r.ref, r.amount_p,
         (sum(r.amount_p) over (order by r.on_date nulls first, r.ord, r.ref_id rows unbounded preceding))::bigint,
         r.note, br.stage, br.paid, row_number() over (order by r.on_date nulls first, r.ord, r.ref_id)
    from vendor_ledger_rows r left join bill_recon br on r.kind = 'bill' and br.bill_id = r.ref_id
   where r.vendor_id = p_vendor
   order by r.on_date nulls first, r.ord, r.ref_id
$$;

create or replace function add_vendor_entry(p_vendor uuid, p_kind text, p_amount_p bigint, p_on date, p_ref text default null,
                                            p_note text default null, p_claims uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; amt bigint;
begin
  perform need_role('owner','finance','admin');
  if coalesce(p_amount_p, 0) = 0 then raise exception 'Give an amount'; end if;
  if p_kind = 'adjustment' and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason for the adjustment'; end if;
  amt := case p_kind when 'credit_note' then -abs(p_amount_p) when 'debit_note' then abs(p_amount_p) else p_amount_p end;
  perform set_config('app.reason', coalesce(p_note, p_kind), true);
  insert into vendor_entries (vendor_id, on_date, kind, amount_p, ref, note, claim_ids, created_by)
  values (p_vendor, p_on, p_kind, amt, nullif(trim(coalesce(p_ref, '')), ''), nullif(trim(coalesce(p_note, '')), ''), coalesce(p_claims, '{}'), auth.uid())
  returning id into id_;
  update claims set status = 'credited', credit_note_ref = coalesce(nullif(trim(coalesce(p_ref, '')), ''), credit_note_ref, 'credit note'),
                    resolved_by = auth.uid(), resolved_at = now()
   where id = any (coalesce(p_claims, '{}')) and vendor_id = p_vendor and status in ('open','sent');
  return id_;
end $$;

create or replace function remove_vendor_entry(p_entry uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  update vendor_entries set deleted_at = now() where id = p_entry;
end $$;

-- dues and statements from the ledger, so credit notes and settled claims count
create or replace view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(lg.plus_p, 0) billed_p,
       coalesce(lg.minus_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) balance_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due
  from vendors v
  left join (select vendor_id, sum(amount_p) filter (where amount_p > 0) plus_p, -sum(amount_p) filter (where amount_p < 0) minus_p
               from vendor_ledger_rows group by 1) lg on lg.vendor_id = v.id
  left join (select vendor_id, sum(total_p) filter (where due_date < current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) overdue_p,
                    sum(total_p) filter (where due_date between current_date and current_date + 7 and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) due_7d_p,
                    min(bill_date) filter (where not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) oldest_unpaid,
                    min(due_date) filter (where due_date >= current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) next_due
               from bill_totals group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

create or replace view statement_check with (security_invoker = true) as
select s.id, s.vendor_id, v.name vendor, s.account, s.as_of, s.closing_p stated_p,
       coalesce((select sum(r.amount_p) from vendor_ledger_rows r where r.vendor_id = s.vendor_id and r.on_date <= s.as_of), 0) ours_p,
       s.source
  from vendor_statements s join vendors v on v.id = s.vendor_id;

-- ---------- prices going up ----------
-- per vendor and item: this window's average against the window before, per base unit
create or replace function price_rises(p_to date default null)
returns table (vendor_id uuid, item_id uuid, category text, now_p bigint, was_p bigint, change_pct numeric, last_p bigint, last_date date,
               bills int, over boolean)
language sql stable security invoker set search_path = public as $$
  with p as (select coalesce(p_to, ist_business_date(now())) d, coalesce(setting_num('price_window_days'), 14)::int w),
  h as (
    select b.vendor_id, l.item_id, i.category, i.price_tolerance_pct tol, b.bill_date d, b.created_at,
           coalesce(l.rate_p, l.amount_p / l.qty) / l.factor rate
      from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id join items i on i.id = l.item_id
      join vendors v on v.id = b.vendor_id, p
     where b.deleted_at is null and b.status <> 'void' and not v.is_internal and l.qty > 0 and l.factor > 0
       and coalesce(l.rate_p, l.amount_p) > 0 and b.bill_date between p.d - 2 * p.w + 1 and p.d),
  g as (
    select h.vendor_id, h.item_id, min(h.category) category, min(h.tol) tol,
           avg(rate) filter (where h.d > p.d - p.w) now_, avg(rate) filter (where h.d <= p.d - p.w) was,
           (array_agg(rate order by h.d desc, h.created_at desc))[1] last_, max(h.d) last_date,
           count(*) filter (where h.d > p.d - p.w) n
      from h, p group by h.vendor_id, h.item_id)
  select g.vendor_id, g.item_id, g.category, round(g.now_)::bigint, round(g.was)::bigint, round((g.now_ / g.was - 1) * 100, 1),
         round(g.last_)::bigint, g.last_date, g.n::int,
         g.now_ > g.was * (1 + coalesce(g.tol, case when g.category = 'produce' then setting_num('price_trend_pct_produce') end,
                                         setting_num('price_trend_pct'), 5) / 100)
    from g where g.now_ > g.was and g.was > 0
   order by 10 desc, 6 desc
$$;

-- ---------- a pack size nobody entered: use what earlier bills of the same item and unit used ----------
create or replace function unit_factor(p_item uuid, p_unit text) returns numeric language sql stable set search_path = public as $$
  select coalesce(
    (select factor from unit_conversions where item_id = p_item and unit = lower(trim(coalesce(p_unit, '')))),
    (select l.factor from purchase_bill_lines l
      where l.item_id = p_item and lower(trim(l.unit)) = lower(trim(coalesce(p_unit, ''))) and trim(coalesce(p_unit, '')) <> '' and l.factor <> 1
      group by l.factor order by count(*) desc limit 1),
    1)
$$;

-- ---------- owner board: follow-ups and price rises join the alerts ----------
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'alerts_base' and pronamespace = 'public'::regnamespace) then
    alter function alerts(date) rename to alerts_base;
  end if;
end $$;

create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select * from alerts_base(p_date) a where a.kind <> 'bill_flagged'
    union all
    select 1, 'followup_overdue', r.location_id,
           coalesce(v.name, r.vendor_text, 'Bill') || ' ' || coalesce(r.bill_no, '') || ': the vendor was to answer by ' || to_char(r.next_due, 'DD Mon'),
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id where r.overdue_n > 0
    union all
    select 2, 'bill_problem', r.location_id,
           coalesce(v.name, r.vendor_text, 'Bill') || ' ' || coalesce(r.bill_no, '') || ': ' || r.open_n || ' check(s) to settle'
             || case when r.at_stake_p > 0 then ', ₹' || round(r.at_stake_p / 100.0) || ' at stake' else '' end,
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id
     where r.open_n > 0 and r.created_at < now() - interval '1 day'
    union all
    select 3, 'price_up', null, count(*) || ' item price(s) went up over the last two weeks', null
      from price_rises(p_date) x where x.over having count(*) > 0
  ) z order by 1, 2
$$;

-- ---------- access ----------
alter table bill_issues enable row level security;
alter table bill_notes enable row level security;
alter table vendor_entries enable row level security;
drop policy if exists loc_read on bill_issues;
create policy loc_read on bill_issues for select to authenticated using (exists (select 1 from purchase_bills b where b.id = bill_id
  and (public.can_see_location(b.location_id) or (b.location_id is null and public.sees_all()))));
drop policy if exists loc_read on bill_notes;
create policy loc_read on bill_notes for select to authenticated using (exists (select 1 from purchase_bills b where b.id = bill_id
  and (public.can_see_location(b.location_id) or (b.location_id is null and public.sees_all()))));
drop policy if exists money_read on vendor_entries;
create policy money_read on vendor_entries for select to authenticated using (public.my_role() in ('owner','finance','admin'));

revoke all on bill_issues, bill_notes, vendor_entries, bill_recon, vendor_ledger_rows from anon, public;
grant select on bill_issues, bill_notes, vendor_entries, bill_recon, vendor_ledger_rows to authenticated;
revoke all on function price_checks(uuid), check_bill_core(uuid), sync_issues(uuid), issue_side(text, jsonb), bill_sync_trg(),
  claim_bill_trg(), alerts_base(date) from public, anon, authenticated;
revoke all on function check_bill(uuid), add_bill_note(uuid, text, uuid, text), follow_issue(uuid, uuid, date, text),
  resolve_issue(uuid, text, text, bigint, boolean), reopen_issue(uuid, text), reconcile_bill(uuid, text), unreconcile_bill(uuid, text),
  vendor_ledger(uuid), add_vendor_entry(uuid, text, bigint, date, text, text, uuid[]), remove_vendor_entry(uuid, text),
  price_rises(date), alerts(date) from public, anon;
grant execute on function check_bill(uuid), add_bill_note(uuid, text, uuid, text), follow_issue(uuid, uuid, date, text),
  resolve_issue(uuid, text, text, bigint, boolean), reopen_issue(uuid, text), reconcile_bill(uuid, text), unreconcile_bill(uuid, text),
  vendor_ledger(uuid), add_vendor_entry(uuid, text, bigint, date, text, text, uuid[]), remove_vendor_entry(uuid, text),
  price_rises(date), alerts(date), alerts_base(date) to authenticated;

-- the reports run without JIT, like the others (0004)
alter function price_rises(date) set jit = off;
alter function alerts(date) set jit = off;
alter function vendor_ledger(uuid) set jit = off;

-- bring every current bill up to date (history bills are not checked again)
select count(check_bill(id)) from purchase_bills where status not in ('history','void') and deleted_at is null;

-- ######## migrations/0009_alert_text.sql ########
-- Tharunam Ops 0009: owner-board lines name a bill properly even before its vendor or number is known
-- ("Vethaa Foods 90101 of 24 Dec", "A bill of 21 Dec"). Run after 0008.

create or replace function bill_name(p_vendor text, p_vendor_text text, p_no text, p_date date) returns text
language sql immutable set search_path = public as $$
  select concat_ws(' ', coalesce(nullif(trim(p_vendor), ''), nullif(trim(p_vendor_text), ''), 'A bill'),
                   nullif(trim(coalesce(p_no, '')), ''), 'of ' || to_char(p_date, 'DD Mon'))
$$;

create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select * from alerts_base(p_date) a where a.kind <> 'bill_flagged'
    union all
    select 1, 'followup_overdue', r.location_id,
           bill_name(v.name, r.vendor_text, r.bill_no, r.bill_date) || ': the vendor was to answer by ' || to_char(r.next_due, 'DD Mon'),
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id where r.overdue_n > 0
    union all
    select 2, 'bill_problem', r.location_id,
           bill_name(v.name, r.vendor_text, r.bill_no, r.bill_date) || ': ' || r.open_n || ' check(s) to settle'
             || case when r.at_stake_p > 0 then ', ₹' || round(r.at_stake_p / 100.0) || ' at stake' else '' end,
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id
     where r.open_n > 0 and r.created_at < now() - interval '1 day'
    union all
    select 3, 'price_up', null, count(*) || ' item price(s) went up over the last two weeks', null
      from price_rises(p_date) x where x.over having count(*) > 0
  ) z order by 1, 2
$$;

revoke all on function bill_name(text, text, text, date) from public, anon;
grant execute on function bill_name(text, text, text, date) to authenticated;
alter function alerts(date) set jit = off;

-- ######## migrations/0010_vendor_limits.sql ########
-- Tharunam Ops 0010: price limits per vendor (and per item), set in Set-up › Rules or on the vendor;
-- the same limit governs the bill-to-bill check; open bills can be checked again after a change. Run after 0009.

alter table vendors add column if not exists price_up_pct numeric check (price_up_pct > 0 and price_up_pct <= 500);
alter table vendors add column if not exists price_trend_pct numeric check (price_trend_pct > 0 and price_trend_pct <= 500);
comment on column vendors.price_up_pct is 'This vendor''s own limit for a price above its recent average (%); empty = the overall limit';
comment on column vendors.price_trend_pct is 'This vendor''s own limit for a slow rise over two fortnights (%); empty = the overall limit';
comment on column items.price_tolerance_pct is 'This item''s own price limit (%), for both checks; overrides the vendor and overall limits';

update settings set note = 'Flag a line whose rate moved more than this % from this vendor''s last bill for the item. A wider vendor, item or vegetables limit takes over'
 where key = 'rate_drift_pct';

-- the limit that applies: the item's own, else the vendor's, else vegetables and fruit, else the overall one
create or replace function price_limit(p_kind text, p_vendor uuid, p_item uuid) returns numeric
language sql stable security definer set search_path = public as $$
  select coalesce(
    (select price_tolerance_pct from items where id = p_item),
    (select case when p_kind = 'trend' then price_trend_pct else price_up_pct end from vendors where id = p_vendor),
    case when (select category from items where id = p_item) = 'produce'
         then setting_num(case when p_kind = 'trend' then 'price_trend_pct_produce' else 'price_up_pct_produce' end) end,
    setting_num(case when p_kind = 'trend' then 'price_trend_pct' else 'price_up_pct' end),
    5)
$$;

create or replace function price_checks(p_bill uuid, out o_flags text[], out o_detail jsonb)
language plpgsql security definer set search_path = public as $$
declare
  b purchase_bills; r record; win int; now_ numeric; avg_ numeric; prior numeric; recent numeric; reset_ date;
  tol numeric; trend numeric; listed numeric; o_name text; o_rate numeric; med numeric; n int; f text[];
begin
  o_flags := '{}'; o_detail := '{}';
  select * into b from purchase_bills where id = p_bill;
  if not found or b.status = 'history' then return; end if;
  win := coalesce(setting_num('price_window_days'), 14)::int;

  for r in select l.*, i.name item_name, i.category, i.base_unit, i.price_tolerance_pct
             from purchase_bill_lines l join items i on i.id = l.item_id
            where l.bill_id = p_bill and l.qty > 0 and l.factor > 0 loop
    f := '{}';

    -- quantity far above what this shop usually takes
    if not 'LIKELY_KEYING_ERROR' = any (r.flags) then
      select percentile_cont(0.5) within group (order by l2.qty * l2.factor), count(*) into med, n
        from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
       where l2.item_id = r.item_id and l2.bill_id <> p_bill and b2.deleted_at is null and b2.status <> 'void' and l2.qty > 0
         and b2.location_id is not distinct from b.location_id;
      if n >= 5 and med > 0 and r.qty * r.factor > med * coalesce(setting_num('qty_unusual_x'), 3) then
        f := f || 'QTY_UNUSUAL'::text;
        o_detail := o_detail || jsonb_build_object('QTY_UNUSUAL:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'qty', r.qty * r.factor, 'usual', round(med::numeric, 2), 'unit', r.base_unit));
      end if;
    end if;

    if b.vendor_id is not null and b.bill_date is not null and coalesce(r.rate_p, r.amount_p) > 0 then
      now_ := coalesce(r.rate_p, r.amount_p / r.qty) / r.factor;

      select round(price_p / unit_factor(r.item_id, unit)) into listed from price_purchase
       where vendor_id = b.vendor_id and item_id = r.item_id and valid_from <= b.bill_date order by valid_from desc limit 1;
      if 'ABOVE_PRICE_LIST' = any (r.flags) and listed > 0 then
        o_detail := o_detail || jsonb_build_object('ABOVE_PRICE_LIST:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'was', listed, 'now', round(now_), 'unit', r.base_unit));
      end if;

      -- from when to compare: the last price the office accepted, or the last price-list change
      select max(x) into reset_ from (
        select b2.bill_date x from bill_issues i join purchase_bills b2 on b2.id = i.bill_id
          join purchase_bill_lines l2 on l2.bill_id = i.bill_id and l2.line_no = i.line_no
         where i.outcome = 'accepted' and i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST')
           and b2.vendor_id = b.vendor_id and l2.item_id = r.item_id and b2.id <> b.id and b2.bill_date <= b.bill_date
        union all
        select valid_from from price_purchase where vendor_id = b.vendor_id and item_id = r.item_id and valid_from <= b.bill_date) z;

      with h as (
        select coalesce(l2.rate_p, l2.amount_p / l2.qty) / l2.factor rate, b2.bill_date d
          from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id
         where l2.item_id = r.item_id and b2.vendor_id = b.vendor_id and b2.id <> b.id and b2.deleted_at is null and b2.status <> 'void'
           and l2.qty > 0 and l2.factor > 0 and coalesce(l2.rate_p, l2.amount_p) > 0
           and b2.bill_date between greatest(b.bill_date - 2 * win, coalesce(reset_, '-infinity'::date)) and b.bill_date)
      select avg(rate) filter (where d >= b.bill_date - win),
             avg(rate) filter (where d < b.bill_date - win),
             avg(rate) filter (where d > b.bill_date - win)
        into avg_, prior, recent from h;

      tol := price_limit('jump', b.vendor_id, r.item_id);
      trend := price_limit('trend', b.vendor_id, r.item_id);

      -- one price flag per line: a jump from the last bill (RATE_DRIFT) or the price list already says it
      if not r.flags && array['RATE_DRIFT','ABOVE_PRICE_LIST'] and (listed is null or now_ > listed * 1.005) then
        if avg_ > 0 and now_ > avg_ * (1 + tol / 100) then
          f := f || 'PRICE_UP'::text;
          o_detail := o_detail || jsonb_build_object('PRICE_UP:' || r.line_no, jsonb_build_object('item', r.item_name, 'kind', 'jump',
            'was', round(avg_), 'now', round(now_), 'days', win, 'unit', r.base_unit));
        elsif prior > 0 and now_ > prior * (1 + trend / 100) and coalesce(recent, now_) > prior * (1 + trend / 100) then
          f := f || 'PRICE_UP'::text;
          o_detail := o_detail || jsonb_build_object('PRICE_UP:' || r.line_no, jsonb_build_object('item', r.item_name, 'kind', 'trend',
            'was', round(prior), 'now', round(now_), 'days', win, 'unit', r.base_unit));
        end if;
      end if;

      -- another vendor sold it cheaper lately (a note for buying, not a problem with this bill)
      select v2.name, avg(coalesce(l2.rate_p, l2.amount_p / l2.qty) / l2.factor) into o_name, o_rate
        from purchase_bill_lines l2 join purchase_bills b2 on b2.id = l2.bill_id join vendors v2 on v2.id = b2.vendor_id
       where l2.item_id = r.item_id and b2.vendor_id <> b.vendor_id and not v2.is_internal and b2.deleted_at is null and b2.status <> 'void'
         and l2.qty > 0 and l2.factor > 0 and coalesce(l2.rate_p, l2.amount_p) > 0 and b2.bill_date between b.bill_date - win and b.bill_date
       group by v2.name order by 2 limit 1;
      if o_rate > 0 and now_ > o_rate * (1 + coalesce(setting_num('cheaper_elsewhere_pct'), 10) / 100) then
        f := f || 'CHEAPER_ELSEWHERE'::text;
        o_detail := o_detail || jsonb_build_object('CHEAPER_ELSEWHERE:' || r.line_no,
          jsonb_build_object('item', r.item_name, 'vendor', o_name, 'was', round(o_rate), 'now', round(now_), 'unit', r.base_unit));
      end if;
      o_name := null; o_rate := null;
    end if;

    if f <> '{}' then
      update purchase_bill_lines set flags = flags || f where id = r.id;
      o_flags := o_flags || f;
    end if;
  end loop;
  select coalesce(array_agg(distinct x order by x), '{}') into o_flags from unnest(o_flags) x;
end $$;

create or replace function price_rises(p_to date default null)
returns table (vendor_id uuid, item_id uuid, category text, now_p bigint, was_p bigint, change_pct numeric, last_p bigint, last_date date,
               bills int, over boolean)
language sql stable security invoker set search_path = public as $$
  with p as (select coalesce(p_to, ist_business_date(now())) d, coalesce(setting_num('price_window_days'), 14)::int w),
  h as (
    select b.vendor_id, l.item_id, i.category, i.price_tolerance_pct tol, b.bill_date d, b.created_at,
           coalesce(l.rate_p, l.amount_p / l.qty) / l.factor rate
      from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id join items i on i.id = l.item_id
      join vendors v on v.id = b.vendor_id, p
     where b.deleted_at is null and b.status <> 'void' and not v.is_internal and l.qty > 0 and l.factor > 0
       and coalesce(l.rate_p, l.amount_p) > 0 and b.bill_date between p.d - 2 * p.w + 1 and p.d),
  g as (
    select h.vendor_id, h.item_id, min(h.category) category, min(h.tol) tol,
           avg(rate) filter (where h.d > p.d - p.w) now_, avg(rate) filter (where h.d <= p.d - p.w) was,
           (array_agg(rate order by h.d desc, h.created_at desc))[1] last_, max(h.d) last_date,
           count(*) filter (where h.d > p.d - p.w) n
      from h, p group by h.vendor_id, h.item_id)
  select g.vendor_id, g.item_id, g.category, round(g.now_)::bigint, round(g.was)::bigint, round((g.now_ / g.was - 1) * 100, 1),
         round(g.last_)::bigint, g.last_date, g.n::int,
         g.now_ > g.was * (1 + price_limit('trend', g.vendor_id, g.item_id) / 100)
    from g where g.now_ > g.was and g.was > 0
   order by 10 desc, 6 desc
$$;

-- a wider limit (vendor, item or vegetables) also covers the bill-to-bill check, so the office is not asked twice
create or replace function check_bill(p_bill uuid) returns text[] language plpgsql security definer set search_path = public as $$
declare f text[]; pf text[]; pd jsonb; r record; lim numeric;
begin
  perform set_config('app.checking', 'on', true);
  f := check_bill_core(p_bill);
  for r in select l.id, l.line_no, l.item_id, b.vendor_id, b.flag_detail -> ('RATE_DRIFT:' || l.line_no) d
             from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
            where l.bill_id = p_bill and 'RATE_DRIFT' = any (l.flags) loop
    lim := price_limit('jump', r.vendor_id, r.item_id);
    if lim > coalesce(setting_num('rate_drift_pct'), 15) and (r.d ->> 'was')::numeric > 0
       and abs((r.d ->> 'now')::numeric / (r.d ->> 'was')::numeric - 1) * 100 <= lim then
      update purchase_bill_lines set flags = array_remove(flags, 'RATE_DRIFT') where id = r.id;
      update purchase_bills set flag_detail = flag_detail - ('RATE_DRIFT:' || r.line_no) where id = p_bill;
    end if;
  end loop;
  if not exists (select 1 from purchase_bill_lines where bill_id = p_bill and 'RATE_DRIFT' = any (flags)) then
    f := array_remove(f, 'RATE_DRIFT');
  end if;
  select x.o_flags, x.o_detail into pf, pd from price_checks(p_bill) x;
  select coalesce(array_agg(distinct y order by y), '{}') into f from unnest(f || pf) y;
  update purchase_bills set flags = f, flag_detail = flag_detail || pd where id = p_bill;
  perform set_config('app.checking', '', true);
  perform sync_issues(p_bill);
  return f;
end $$;

-- after changing a limit: check every open bill again (reconciled and history bills stay as they are)
create or replace function recheck_bills() returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner', 'admin');
  select count(check_bill(id)) into n from purchase_bills
   where status not in ('history', 'void') and deleted_at is null and reconciled_at is null;
  return n;
end $$;

revoke all on function price_limit(text, uuid, uuid), recheck_bills() from public, anon;
revoke all on function price_checks(uuid) from public, anon, authenticated;
grant execute on function price_limit(text, uuid, uuid), recheck_bills() to authenticated;
revoke all on function check_bill(uuid), price_rises(date) from public, anon;
grant execute on function check_bill(uuid), price_rises(date) to authenticated;
alter function price_rises(date) set jit = off;

select count(check_bill(id)) from purchase_bills where status not in ('history','void') and deleted_at is null and reconciled_at is null;

-- ######## migrations/0011_realtime_more.sql ########
-- 0011: two more tables pushed live to open screens, so they refresh by themselves.
--   bill_issues    -> Reconcile and a bill's checks update when someone settles or asks the vendor
--   petpooja_inbox -> Sales › Inbox shows a Petpooja push the moment it arrives (owner/admin only, by RLS)
-- Realtime applies each table's row security, so this does not widen who sees what.
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['bill_issues', 'petpooja_inbox'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ######## migrations/0012_deliveries.sql ########
-- Tharunam Ops 0012: goods in. Run after 0011.
--   1. Nawaaz's login (role "discrepancy") has every admin right for now
--   2. every delivery, from a vendor or the godown, makes a numbered delivery note: photos of the lot, who took it
--      and their signature. Signed at a shop or godown it waits for the office to approve, flag or send back;
--      signed by the office it is approved at once
--   3. a note that was sent back is checked and signed again: stock and claims of the first signing are undone
--   4. what did not come is followed up: notes with a date, "it came later", "sent back to the vendor",
--      and goods found bad after the delivery was signed
--   5. godown and home store can receive transfers too

-- ---------- 1. Nawaaz = full admin ----------
-- One line to undo: return role as it is. Claims still go to the "discrepancy" login first (discrepancy_owner).
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select case role when 'discrepancy' then 'admin' else role end from profiles where id = auth.uid() and active
$$;

-- ---------- 2. delivery notes ----------
create sequence if not exists delivery_note_no;
alter table receipts add column if not exists note_no bigint;
alter table receipts add column if not exists version int not null default 1;
alter table receipts add column if not exists signed_name text;
alter table receipts add column if not exists signature text;              -- storage path of the drawn signature
alter table receipts add column if not exists review text not null default 'approved' check (review in ('waiting','approved','flagged','denied'));
alter table receipts add column if not exists review_note text;
alter table receipts add column if not exists reviewed_by uuid;
alter table receipts add column if not exists reviewed_at timestamptz;
-- deliveries from before delivery notes stay approved; new ones wait
alter table receipts alter column review set default 'waiting';
update receipts r set note_no = x.n from (select id, nextval('delivery_note_no') n from (select id from receipts where note_no is null order by received_at) y) x
 where x.id = r.id;
alter table receipts alter column note_no set default nextval('delivery_note_no');
alter table receipts alter column note_no set not null;
create unique index if not exists receipts_note_no on receipts (note_no);
create index if not exists receipts_place on receipts (location_id, received_at desc);
create index if not exists receipts_review on receipts (review) where review <> 'approved';

-- what happened to a delivery note, kept when the note is signed again
create table if not exists delivery_events (
  id bigint generated always as identity primary key,
  note_no bigint not null,
  location_id uuid not null references locations,
  kind text not null check (kind in ('signed','approved','flagged','denied','note')),
  note text,
  snapshot jsonb,                    -- the note as it was before it was signed again
  by_user uuid, at timestamptz not null default now()
);
create index if not exists delivery_events_note on delivery_events (note_no, at);

create or replace function is_office() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('owner','admin'), false)
$$;

-- puts photos, name and signature on a receipt just made
create or replace function sign_receipt(p_receipt uuid, p_photos text[], p_signed_name text, p_signature text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r receipts; office boolean := is_office();
begin
  if coalesce(trim(p_signed_name), '') = '' or coalesce(trim(p_signature), '') = '' then
    raise exception 'The delivery note needs a name and a signature';
  end if;
  if cardinality(coalesce(p_photos, '{}')) = 0
     and exists (select 1 from receipt_lines where receipt_id = p_receipt and qty_received > 0) then
    raise exception 'Take a photo of the goods that came';
  end if;
  update receipts set photos = coalesce(p_photos, '{}'), signed_name = trim(p_signed_name), signature = p_signature, note = p_note,
         review = case when office then 'approved' else 'waiting' end,
         reviewed_by = case when office then auth.uid() end, reviewed_at = case when office then now() end, review_note = null
   where id = p_receipt returning * into r;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, 'signed', 'Signed by ' || r.signed_name, auth.uid());
  return jsonb_build_object('receipt_id', r.id, 'note_no', r.note_no, 'review', r.review);
end $$;

-- a vendor's delivery: what came, photos of the lot, signature. Same lines as receive_bill.
create or replace function receive_delivery(p_bill uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := receive_bill(p_bill, p_lines, '{}', p_note);
  return x || sign_receipt((x ->> 'receipt_id')::uuid, p_photos, p_signed_name, p_signature, p_note);
end $$;

-- goods from the godown. Same lines as confirm_transfer.
create or replace function receive_transfer(p_transfer uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := confirm_transfer(p_transfer, p_lines, '{}', p_note);
  return x || sign_receipt((x ->> 'receipt_id')::uuid, p_photos, p_signed_name, p_signature, p_note);
end $$;

-- Nawaaz, an admin or an owner: approve it, flag it (something to look into) or deny it (back to the shop to check and sign again)
create or replace function review_delivery(p_receipt uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r receipts;
begin
  perform need_role('owner','admin');
  if p_decision not in ('approved','flagged','denied') then raise exception 'Approve, flag or deny'; end if;
  if p_decision <> 'approved' and coalesce(trim(p_note), '') = '' then raise exception 'Say what is wrong, so the shop knows'; end if;
  update receipts set review = p_decision, review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_receipt returning * into r;
  if not found then raise exception 'No such delivery note'; end if;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, p_decision, r.review_note, auth.uid());
end $$;

create or replace function add_delivery_comment(p_receipt uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare r receipts;
begin
  select * into r from receipts where id = p_receipt;
  if not found then raise exception 'No such delivery note'; end if;
  perform need_location(r.location_id);
  if not is_staff() then raise exception 'Sign in first'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, 'note', trim(p_note), auth.uid());
end $$;

-- ---------- 4a. claims carry their follow-up ----------
alter table claims drop constraint if exists claims_status_check;
alter table claims add constraint claims_status_check check (status in ('open','sent','credited','written_off','received'));
comment on column claims.status is 'received = the missing goods came later, nothing to credit';
alter table claims add column if not exists due_on date;                  -- when someone promised to bring or credit it
alter table claims add column if not exists returned_at timestamptz;      -- damaged or wrong goods handed back
alter table claims add column if not exists returned_by uuid;
alter table claims add column if not exists photos text[] not null default '{}';

create table if not exists claim_notes (
  id bigint generated always as identity primary key,
  claim_id uuid not null references claims on delete cascade,
  kind text not null default 'note' check (kind in ('note','arrived','returned','status')),
  note text not null,
  by_user uuid, at timestamptz not null default now()
);
create index if not exists claim_notes_claim on claim_notes (claim_id, at);

-- ---------- 3. checked and signed again ----------
create or replace function correct_delivery(p_receipt uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r receipts; cl uuid[]; snap jsonb; x jsonb; nid uuid; out_ jsonb;
begin
  select * into r from receipts where id = p_receipt for update;
  if not found then raise exception 'No such delivery note'; end if;
  perform need_location(r.location_id);
  if r.review = 'approved' and not is_office() then raise exception 'This delivery note is already approved'; end if;

  select coalesce(array_agg(c.id), '{}') into cl from claims c
   where c.reason in ('short','not_received','wrong_item','damaged')
     and (c.bill_line_id in (select bill_line_id from receipt_lines where receipt_id = r.id)
          or c.transfer_line_id in (select transfer_line_id from receipt_lines where receipt_id = r.id));
  if exists (select 1 from claims where id = any (cl) and (status <> 'open' or returned_at is not null))
     or exists (select 1 from claim_notes where claim_id = any (cl) and kind = 'arrived') then
    raise exception 'A missing item on this note is already taken up or settled. Re-open or finish that claim first';
  end if;
  select to_jsonb(r) || jsonb_build_object('lines', coalesce((select jsonb_agg(to_jsonb(l)) from receipt_lines l where l.receipt_id = r.id), '[]'),
                                           'claims', coalesce((select jsonb_agg(to_jsonb(c)) from claims c where c.id = any (cl)), '[]')) into snap;

  perform set_config('app.reason', 'delivery note ' || r.note_no || ' signed again', true);
  delete from claims where id = any (cl);
  delete from stock_moves where receipt_line_id in (select id from receipt_lines where receipt_id = r.id);
  if r.transfer_id is not null then
    delete from stock_moves where kind = 'staff_issue' and transfer_line_id in (select id from transfer_lines where transfer_id = r.transfer_id);
    update transfer_lines set qty_received = null where transfer_id = r.transfer_id;
  end if;
  delete from receipts where id = r.id;
  if r.transfer_id is not null then
    update transfers set status = 'dispatched', received_by = null, received_at = null where id = r.transfer_id;
    x := confirm_transfer(r.transfer_id, p_lines, '{}', p_note);
  else
    update purchase_bills set reconciled_at = null, reconciled_by = null where id = r.bill_id and reconciled_at is not null;
    x := receive_bill(r.bill_id, p_lines, '{}', p_note);
  end if;
  nid := (x ->> 'receipt_id')::uuid;
  -- same note number, next version, and the goods stay booked on the day they came
  update receipts set note_no = r.note_no, version = r.version + 1, business_date = r.business_date, received_at = r.received_at where id = nid;
  update stock_moves set business_date = r.business_date
   where receipt_line_id in (select id from receipt_lines where receipt_id = nid)
      or (r.transfer_id is not null and kind = 'staff_issue' and transfer_line_id in (select id from transfer_lines where transfer_id = r.transfer_id));
  out_ := sign_receipt(nid, case when cardinality(coalesce(p_photos, '{}')) = 0 then r.photos else p_photos end, p_signed_name, p_signature, p_note);
  update delivery_events set snapshot = snap, note = 'Checked again and signed by ' || trim(p_signed_name)
   where id = (select max(id) from delivery_events where note_no = r.note_no and kind = 'signed');
  return x || out_;
end $$;

-- ---------- 4. following up what did not come ----------
create or replace function claim_for_place(p_claim uuid) returns claims language plpgsql stable security definer set search_path = public as $$
declare c claims;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select * into c from claims where id = p_claim;
  if not found then raise exception 'No such claim'; end if;
  perform need_location(c.location_id);
  return c;
end $$;

-- a transfer with nothing left open is closed
create or replace function close_transfer_of(p_claim uuid) returns void language sql security definer set search_path = public as $$
  update transfers t set status = 'closed'
   where t.status = 'disputed'
     and t.id = (select tl.transfer_id from claims c join transfer_lines tl on tl.id = c.transfer_line_id where c.id = p_claim)
     and not exists (select 1 from claims c join transfer_lines tl on tl.id = c.transfer_line_id where tl.transfer_id = t.id and c.status in ('open','sent'))
$$;

create or replace function claim_note(p_claim uuid, p_note text, p_due date default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims;
begin
  c := claim_for_place(p_claim);
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  if p_due is not null then update claims set due_on = p_due where id = c.id; end if;
  insert into claim_notes (claim_id, note, by_user)
  values (c.id, trim(p_note) || case when p_due is not null then ' · by ' || to_char(p_due, 'DD Mon') else '' end, auth.uid());
end $$;

-- the missing goods (or a replacement) came: all of it, or part (qty in the item's base unit)
create or replace function claim_arrived(p_claim uuid, p_qty numeric, p_photos text[] default '{}', p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims; l purchase_bill_lines; tl transfer_lines; rl receipt_lines; bd date; unit_ numeric; left_ numeric; u text;
begin
  c := claim_for_place(p_claim);
  select * into c from claims where id = p_claim for update;
  if c.status not in ('open','sent') then raise exception 'This claim is already closed'; end if;
  if c.reason not in ('short','not_received','wrong_item','damaged') then raise exception 'Nothing is missing on this claim'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'How much came?'; end if;
  if p_qty > c.qty_short then raise exception 'Only % was missing', c.qty_short::float; end if;
  bd := business_date_for(c.location_id);
  select base_unit into u from items where id = c.item_id;
  if c.against = 'godown' then
    select * into tl from transfer_lines where id = c.transfer_line_id;
    select * into rl from receipt_lines where transfer_line_id = tl.id limit 1;
    insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, transfer_line_id, note, created_by)
    values (c.location_id, tl.item_id, bd, p_qty, round(p_qty * tl.cost_p), 'transfer_in', rl.id, tl.id, 'came later', auth.uid());
    if exists (select 1 from transfers t join parties p on p.id = t.party_id where t.id = tl.transfer_id and p.type = 'staff') then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, transfer_line_id, created_by, note)
      values (c.location_id, tl.item_id, bd, -p_qty, -round(p_qty * tl.cost_p), 'staff_issue', tl.id, auth.uid(), 'came later');
    end if;
    update transfer_lines set qty_received = coalesce(qty_received, 0) + p_qty where id = tl.id;
    update receipt_lines set qty_received = qty_received + p_qty where id = rl.id;
  else
    select * into l from purchase_bill_lines where id = c.bill_line_id;
    if not found then raise exception 'This claim is not about a line of a bill'; end if;
    select * into rl from receipt_lines where bill_line_id = l.id limit 1;
    if l.item_id is not null then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, note, created_by)
      values (c.location_id, l.item_id, bd, p_qty, round(p_qty * coalesce(line_unit_cost_p(l), cost_p(l.item_id, bd))), 'purchase', rl.id, 'came later', auth.uid());
    end if;
    update receipt_lines set qty_received = qty_received + p_qty / nullif(l.factor, 0) where id = rl.id;
  end if;
  left_ := c.qty_short - p_qty;
  unit_ := c.value_p / nullif(c.qty_short, 0);
  update claims set qty_short = case when left_ > 0 then left_ else qty_short end,
         value_p = case when left_ > 0 then round(left_ * unit_) else value_p end,
         status = case when left_ > 0 then status else 'received' end,
         photos = photos || coalesce(p_photos, '{}'),
         resolved_by = case when left_ > 0 then null else auth.uid() end, resolved_at = case when left_ > 0 then null else now() end
   where id = c.id;
  insert into claim_notes (claim_id, kind, note, by_user)
  values (c.id, 'arrived', p_qty::float || ' ' || coalesce(u, '') || ' came later' || case when left_ > 0 then ', ' || left_::float || ' still missing' else '' end
          || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
  perform close_transfer_of(c.id);
end $$;

-- damaged or wrong goods handed back to the vendor or godown; the claim runs on until credited or replaced
create or replace function claim_returned(p_claim uuid, p_photos text[] default '{}', p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims;
begin
  c := claim_for_place(p_claim);
  if c.status not in ('open','sent') then raise exception 'This claim is already closed'; end if;
  if c.reason not in ('damaged','wrong_item') then raise exception 'Only damaged or wrong goods are returned'; end if;
  if c.returned_at is not null then raise exception 'Already returned'; end if;
  update claims set returned_at = now(), returned_by = auth.uid(), photos = photos || coalesce(p_photos, '{}') where id = c.id;
  insert into claim_notes (claim_id, kind, note, by_user) values (c.id, 'returned', 'Goods sent back' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- found bad after the note was signed: takes it out of stock and raises the claim (qty in the item's base unit)
create or replace function return_goods(p_receipt_line uuid, p_qty numeric, p_reason text, p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare rl receipt_lines; r receipts; l purchase_bill_lines; tl transfer_lines; b purchase_bills; id_ uuid; bd date; it uuid; unit_ numeric; got numeric; charge numeric;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select * into rl from receipt_lines where id = p_receipt_line;
  if not found then raise exception 'No such line'; end if;
  select * into r from receipts where id = rl.receipt_id;
  perform need_location(r.location_id);
  if p_reason not in ('damaged','wrong_item') then raise exception 'Damaged or wrong item?'; end if;
  bd := business_date_for(r.location_id);
  if r.bill_id is not null then
    select * into l from purchase_bill_lines where id = rl.bill_line_id;
    select * into b from purchase_bills where id = r.bill_id;
    it := l.item_id;
    unit_ := coalesce(line_unit_cost_p(l), cost_p(it, bd)); charge := unit_;
  else
    select * into tl from transfer_lines where id = rl.transfer_line_id;
    it := tl.item_id;
    unit_ := tl.cost_p; charge := tl.price_p;
  end if;
  if it is null then raise exception 'Link this line to an item first'; end if;
  select coalesce(sum(qty_base), 0) into got from stock_moves where receipt_line_id = rl.id;
  if coalesce(p_qty, 0) <= 0 or p_qty > got then raise exception 'Between 0 and % can be returned', got::float; end if;
  insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, transfer_line_id, note, created_by)
  values (r.location_id, it, bd, -p_qty, -round(p_qty * unit_), case when r.bill_id is null then 'transfer_in' else 'purchase' end, rl.id, rl.transfer_line_id, 'returned: ' || p_reason, auth.uid());
  insert into claims (against, vendor_id, location_id, bill_line_id, transfer_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by, photos)
  values (case when r.bill_id is null then 'godown' else 'vendor' end, b.vendor_id, r.location_id, rl.bill_line_id, rl.transfer_line_id, it, p_qty, round(p_qty * charge),
          p_reason, nullif(trim(coalesce(p_note, '')), ''), discrepancy_owner(), auth.uid(), coalesce(p_photos, '{}')) returning id into id_;
  insert into claim_notes (claim_id, note, by_user) values (id_, 'Found after the delivery was signed (note ' || r.note_no || ')', auth.uid());
  if r.transfer_id is not null then update transfers set status = 'disputed' where id = r.transfer_id and status in ('received','closed'); end if;
  return id_;
end $$;

-- goods returned are negative receipts: they come off what came in, not onto what was used
do $$ declare src text := pg_get_viewdef('slippage'::regclass, true); new_ text; begin
  new_ := regexp_replace(src, 'AND m\.qty_base > 0::numeric\)', 'AND (m.kind <> ''correction''::text OR m.qty_base > 0::numeric))');
  if new_ = src then
    if src like '%m.kind <> ''correction''::text OR%' then return; end if;
    raise exception 'slippage view not as expected; returns would count as use';
  end if;
  execute 'create or replace view slippage with (security_invoker = true) as ' || new_;
end $$;

-- ---------- lists ----------
create or replace view delivery_notes with (security_invoker = true) as
select r.id, r.note_no, r.version, r.bill_id, r.transfer_id, r.location_id, r.business_date, r.received_at, r.received_by,
       r.signed_name, r.signature is not null signed, r.review, r.review_note, r.reviewed_by, r.reviewed_at, cardinality(r.photos) photos_n,
       case when r.bill_id is null then 'godown' else 'vendor' end source, b.vendor_id,
       case when r.bill_id is null then (select l.name from locations l where l.id = t.from_location_id)
            else coalesce((select v.name from vendors v where v.id = b.vendor_id), b.vendor_text) end from_name,
       coalesce(b.bill_no, t.transfer_no) ref_no, b.bill_date, b.printed_total_p total_p,
       x.lines_n, x.problems_n, coalesce(c.open_n, 0)::int open_claims_n, coalesce(c.open_p, 0)::bigint open_claims_p
  from receipts r
  left join purchase_bills b on b.id = r.bill_id
  left join transfers t on t.id = r.transfer_id
  left join lateral (select count(*)::int lines_n, count(*) filter (where condition <> 'ok')::int problems_n from receipt_lines l where l.receipt_id = r.id) x on true
  left join lateral (select count(*) open_n, sum(value_p) open_p from claims c where c.status in ('open','sent')
                       and (c.bill_line_id in (select bill_line_id from receipt_lines l where l.receipt_id = r.id)
                            or c.transfer_line_id in (select transfer_line_id from receipt_lines l where l.receipt_id = r.id))) c on true;

-- ---------- 5. storerooms can receive transfers ----------
insert into parties (name, type, location_id)
select l.name, 'others', l.id from locations l
 where l.type in ('godown','home_store','central_kitchen') and not exists (select 1 from parties p where p.location_id = l.id)
on conflict (name) do nothing;

-- ---------- access ----------
alter table delivery_events enable row level security;
alter table claim_notes enable row level security;
drop policy if exists loc_read on delivery_events;
create policy loc_read on delivery_events for select to authenticated using (public.can_see_location(location_id));
drop policy if exists loc_read on claim_notes;
create policy loc_read on claim_notes for select to authenticated using (exists (select 1 from claims c where c.id = claim_id
  and (public.can_see_location(c.location_id) or c.owner_id = auth.uid())));
revoke all on delivery_events, claim_notes, delivery_notes from anon, public;
grant select on delivery_events, claim_notes, delivery_notes to authenticated;
revoke all on sequence delivery_note_no from anon, public;

revoke all on function sign_receipt(uuid, text[], text, text, text), claim_for_place(uuid), close_transfer_of(uuid) from public, anon, authenticated;
revoke all on function is_office(), receive_delivery(uuid, jsonb, text[], text, text, text), receive_transfer(uuid, jsonb, text[], text, text, text),
  review_delivery(uuid, text, text), add_delivery_comment(uuid, text), correct_delivery(uuid, jsonb, text[], text, text, text),
  claim_note(uuid, text, date), claim_arrived(uuid, numeric, text[], text), claim_returned(uuid, text[], text),
  return_goods(uuid, numeric, text, text[], text) from public, anon;
grant execute on function is_office(), receive_delivery(uuid, jsonb, text[], text, text, text), receive_transfer(uuid, jsonb, text[], text, text, text),
  review_delivery(uuid, text, text), add_delivery_comment(uuid, text), correct_delivery(uuid, jsonb, text[], text, text, text),
  claim_note(uuid, text, date), claim_arrived(uuid, numeric, text[], text), claim_returned(uuid, text[], text),
  return_goods(uuid, numeric, text, text[], text) to authenticated;

-- ######## migrations/0013_payments.sql ########
-- Tharunam Ops 0013: the accountant's side. Run after 0012.
--   1. the paper bill: ticked when the accountant has it in hand to file
--   2. a payment waits for approval when a bill's paper has not come, its delivery note is flagged or denied, money is
--      paid beyond the bills chosen while others are held, or it is above the owner's limit. An owner or admin can
--      authorise it with a reason (above the limit: only an owner)
--   3. payments are split over their bills, oldest first, so a part payment leaves the rest due

insert into settings (key, value, note) values
  ('paper_days', '3', 'Paper bill: remind the office when the accountant has not received it after this many days'),
  ('payment_approval_over_p', '5000000', 'Vendor payments above this (in paise, per vendor per day) need an owner''s approval'),
  ('po_approval_over_p', '2500000', 'Purchase orders above this (in paise) need an owner''s approval')
on conflict (key) do nothing;

-- ---------- 1. paper bills ----------
alter table purchase_bills add column if not exists paper_at timestamptz;     -- the accountant has the paper bill
alter table purchase_bills add column if not exists paper_by uuid;
alter table purchase_bills add column if not exists paper_note text;          -- file or folder

create or replace function set_paper(p_bills uuid[], p_got boolean, p_note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance','admin');
  if not p_got then
    if coalesce(trim(p_note), '') = '' then raise exception 'Why is the paper bill not here after all?'; end if;
    perform set_config('app.reason', trim(p_note), true);
  end if;
  update purchase_bills set paper_at = case when p_got then now() end, paper_by = case when p_got then auth.uid() end,
         paper_note = case when p_got then nullif(trim(coalesce(p_note, '')), '') end
   where id = any (p_bills) and status not in ('history','void') and deleted_at is null and (paper_at is not null) is distinct from p_got;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 3. what is paid on each bill ----------
create table if not exists payment_bills (
  payment_id uuid not null references payments on delete cascade,
  bill_id uuid not null references purchase_bills,
  amount_p bigint not null check (amount_p > 0),
  primary key (payment_id, bill_id)
);
create index if not exists payment_bills_bill on payment_bills (bill_id);

-- due = the bill, less claims credited on it, less money paid on it. A claim netted off in a payment for other bills
-- counts there instead.
create or replace view bill_due with (security_invoker = true) as
select t.bill_id, t.vendor_id, t.location_id, t.bill_date, t.bill_no, t.due_date, t.total_p::bigint total_p,
       coalesce(p.paid_p, 0)::bigint paid_p, greatest(0, t.total_p - coalesce(c.credit_p, 0) - coalesce(p.paid_p, 0))::bigint due_p,
       t.total_p - coalesce(c.credit_p, 0) - coalesce(p.paid_p, 0) < 100 paid, coalesce(c.credit_p, 0)::bigint credit_p
  from bill_totals t
  left join (select pb.bill_id, sum(pb.amount_p) paid_p from payment_bills pb join payments y on y.id = pb.payment_id
              where y.deleted_at is null group by pb.bill_id) p on p.bill_id = t.bill_id
  left join (select c.bill_id, sum(c.value_p) credit_p from claims c
              where c.against = 'vendor' and c.status = 'credited' and c.bill_id is not null
                and not exists (select 1 from payments y where y.deleted_at is null and c.id = any (y.claim_ids) and not c.bill_id = any (y.bill_ids))
              group by c.bill_id) c on c.bill_id = t.bill_id;

-- splits a payment over its bills, oldest first, with the claims of other bills it nets off
create or replace function split_payment(p_payment uuid) returns void language plpgsql security definer set search_path = public as $$
declare y payments; left_ bigint; r record; a bigint;
begin
  select * into y from payments where id = p_payment;
  delete from payment_bills where payment_id = p_payment;
  left_ := y.amount_p + coalesce((select sum(value_p) from claims where id = any (y.claim_ids) and (bill_id is null or not bill_id = any (y.bill_ids))), 0);
  for r in select d.bill_id, d.due_p from bill_due d where d.bill_id = any (y.bill_ids) and d.due_p > 0 order by d.bill_date nulls last, d.bill_no loop
    exit when left_ <= 0;
    a := least(left_, r.due_p);
    insert into payment_bills values (p_payment, r.bill_id, a);
    left_ := left_ - a;
  end loop;
end $$;
select count(split_payment(id)) from (select id from payments where deleted_at is null and not exists (select 1 from payment_bills b where b.payment_id = payments.id)
                                       order by paid_on, created_at) x;

-- ---------- 2. holds and approval ----------
alter table payments add column if not exists request_id uuid;
alter table payments add column if not exists authorised_by uuid;
alter table payments add column if not exists authorised_note text;

create table if not exists payment_requests (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  amount_p bigint not null check (amount_p > 0),
  paid_on date not null,
  mode text not null,
  reference text,
  note text,
  bill_ids uuid[] not null default '{}',
  claim_ids uuid[] not null default '{}',
  reasons text[] not null default '{}',               -- why it needs approval: NO_PAPER, DELIVERY, ON_ACCOUNT, OVER_LIMIT
  status text not null default 'waiting' check (status in ('waiting','approved','refused','paid','cancelled')),
  created_by uuid, created_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decide_note text,
  payment_id uuid references payments
);
create index if not exists payment_requests_open on payment_requests (status) where status in ('waiting','approved');
drop trigger if exists audit on payment_requests;
create trigger audit after insert or update or delete on payment_requests for each row execute function audit_trg();

-- why a bill must not be paid yet
create or replace function bill_holds(p_bill uuid) returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when b.paper_at is null then 'NO_PAPER' end,
    case when exists (select 1 from receipts r where r.bill_id = b.id and r.review in ('flagged','denied')) then 'DELIVERY' end], null)
    from purchase_bills b where b.id = p_bill
$$;

create or replace function payment_reasons(p_vendor uuid, p_amount_p bigint, p_on date, p_bills uuid[], p_claims uuid[]) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare f text[]; chosen bigint; lim numeric := setting_num('payment_approval_over_p');
begin
  select coalesce(array_agg(distinct h), '{}') into f from unnest(coalesce(p_bills, '{}')) x cross join lateral unnest(bill_holds(x)) h;
  select coalesce(sum(due_p), 0) into chosen from bill_due where bill_id = any (coalesce(p_bills, '{}'));
  chosen := chosen - coalesce((select sum(value_p) from claims where id = any (coalesce(p_claims, '{}')) and status in ('open','sent')), 0);
  -- money beyond the bills chosen, while other bills of this vendor are held
  if p_amount_p > greatest(chosen, 0) + 100
     and exists (select 1 from bill_due d where d.vendor_id = p_vendor and not d.paid and not (d.bill_id = any (coalesce(p_bills, '{}'))) and cardinality(bill_holds(d.bill_id)) > 0) then
    f := f || 'ON_ACCOUNT'::text;
  end if;
  if lim > 0 and p_amount_p + coalesce((select sum(amount_p) from payments where vendor_id = p_vendor and paid_on = p_on and deleted_at is null), 0) > lim then
    f := f || 'OVER_LIMIT'::text;
  end if;
  return f;
end $$;

create or replace function insert_payment(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text, p_bills uuid[], p_claims uuid[],
                                          p_note text, p_request uuid, p_by uuid, p_why text)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much was paid?'; end if;
  if exists (select 1 from unnest(coalesce(p_bills, '{}')) x where not exists (select 1 from bill_due d where d.bill_id = x and d.vendor_id = p_vendor)) then
    raise exception 'A chosen bill is not this vendor''s, or was not received yet';
  end if;
  if exists (select 1 from bill_due where bill_id = any (coalesce(p_bills, '{}')) and paid) then raise exception 'A chosen bill is already paid'; end if;
  insert into payments (vendor_id, amount_p, paid_on, mode, reference, note, bill_ids, claim_ids, created_by, request_id, authorised_by, authorised_note)
  values (p_vendor, p_amount_p, p_on, p_mode, nullif(trim(coalesce(p_ref, '')), ''), p_note, coalesce(p_bills, '{}'), coalesce(p_claims, '{}'), auth.uid(), p_request, p_by, p_why)
  returning id into id_;
  update claims set status = 'credited', credit_note_ref = coalesce(credit_note_ref, 'deducted in payment ' || coalesce(nullif(trim(coalesce(p_ref, '')), ''), id_::text)),
                    resolved_by = auth.uid(), resolved_at = now()
   where id = any (coalesce(p_claims, '{}')) and vendor_id = p_vendor and status in ('open','sent');
  perform split_payment(id_);
  return id_;
end $$;

-- Records the payment, or asks for approval when something holds it. p_override: the reason an owner or admin gives to pay anyway.
create or replace function pay_vendor(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text,
                                      p_bills uuid[], p_claims uuid[], p_note text default null, p_override text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f text[]; held text[]; id_ uuid; role_ text := my_role(); why text := nullif(trim(coalesce(p_override, '')), '');
begin
  perform need_role('owner','finance','admin');
  f := payment_reasons(p_vendor, p_amount_p, p_on, p_bills, p_claims);
  held := case when role_ = 'owner' then array_remove(f, 'OVER_LIMIT') else f end;
  if held = '{}' or (why is not null and (role_ = 'owner' or (role_ = 'admin' and not 'OVER_LIMIT' = any (f)))) then
    id_ := insert_payment(p_vendor, p_amount_p, p_on, p_mode, p_ref, p_bills, p_claims, p_note, null,
                          case when f <> '{}' then auth.uid() end, case when f <> '{}' then why end);
    return jsonb_build_object('status', 'paid', 'payment_id', id_, 'reasons', to_jsonb(f));
  end if;
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much is to be paid?'; end if;
  insert into payment_requests (vendor_id, amount_p, paid_on, mode, reference, note, bill_ids, claim_ids, reasons, created_by)
  values (p_vendor, p_amount_p, p_on, p_mode, nullif(trim(coalesce(p_ref, '')), ''), p_note, coalesce(p_bills, '{}'), coalesce(p_claims, '{}'), f, auth.uid())
  returning id into id_;
  return jsonb_build_object('status', 'waiting', 'request_id', id_, 'reasons', to_jsonb(f));
end $$;

-- the older call: records only what needs no approval
create or replace function record_payment(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text,
                                          p_bills uuid[], p_claims uuid[], p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := pay_vendor(p_vendor, p_amount_p, p_on, p_mode, p_ref, p_bills, p_claims, p_note, null);
  if x ->> 'status' <> 'paid' then raise exception 'This payment needs approval (%). Update the app and try again', x ->> 'reasons'; end if;
  return (x ->> 'payment_id')::uuid;
end $$;

create or replace function decide_payment(p_request uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r payment_requests;
begin
  perform need_role('owner','admin');
  select * into r from payment_requests where id = p_request for update;
  if not found then raise exception 'No such request'; end if;
  if r.status <> 'waiting' then raise exception 'Already decided'; end if;
  if p_approve and 'OVER_LIMIT' = any (r.reasons) and my_role() <> 'owner' then raise exception 'Above the limit: only an owner can approve this'; end if;
  if coalesce(trim(p_note), '') = '' and (not p_approve or r.reasons <> array['OVER_LIMIT']) then raise exception 'Give a reason'; end if;
  update payment_requests set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
         decide_note = nullif(trim(coalesce(p_note, '')), '') where id = r.id;
end $$;

-- the money has gone out: an approved request, or one whose holds have cleared since, becomes a payment
create or replace function pay_request(p_request uuid, p_on date, p_mode text, p_ref text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r payment_requests; id_ uuid; now_ text[];
begin
  perform need_role('owner','finance','admin');
  select * into r from payment_requests where id = p_request for update;
  if not found then raise exception 'No such request'; end if;
  if r.status not in ('waiting','approved') then raise exception 'This request is %', r.status; end if;
  now_ := payment_reasons(r.vendor_id, r.amount_p, p_on, r.bill_ids, r.claim_ids);
  if r.status = 'waiting' and now_ <> '{}' then raise exception 'Still waiting for approval'; end if;
  if r.status = 'approved' and not now_ <@ r.reasons then raise exception 'Something new holds this payment (%). Ask again', array_to_string(now_, ', '); end if;
  id_ := insert_payment(r.vendor_id, r.amount_p, p_on, p_mode, p_ref, r.bill_ids, r.claim_ids, r.note, r.id, r.decided_by, r.decide_note);
  update payment_requests set status = 'paid', payment_id = id_, reference = nullif(trim(coalesce(p_ref, '')), ''), mode = p_mode, paid_on = p_on where id = r.id;
  return id_;
end $$;

create or replace function cancel_payment_request(p_request uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance','admin');
  update payment_requests set status = 'cancelled' where id = p_request and status in ('waiting','approved');
  if not found then raise exception 'This request is already closed'; end if;
end $$;

-- entered by mistake: the bills are due again and the claims it settled are open again
create or replace function remove_payment(p_payment uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare y payments;
begin
  perform need_role('owner','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', trim(p_reason), true);
  update payments set deleted_at = now() where id = p_payment and deleted_at is null returning * into y;
  if not found then raise exception 'No such payment'; end if;
  update claims set status = 'sent', resolved_by = null, resolved_at = null,
         credit_note_ref = case when credit_note_ref like 'deducted in payment%' then null else credit_note_ref end
   where id = any (y.claim_ids) and status = 'credited';
  update payment_requests set status = 'cancelled' where payment_id = y.id;
end $$;

-- ---------- lists that show paid, now by amount ----------
create or replace view bill_recon with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.vendor_text, b.location_id, b.bill_no, b.bill_date, b.status, b.created_at, b.reconciled_at,
       coalesce(bt.total_p, b.printed_total_p)::bigint total_p,
       coalesce(i.open_n, 0)::int open_n, coalesce(i.following_n, 0)::int following_n, coalesce(i.overdue_n, 0)::int overdue_n,
       coalesce(i.vendor_n, 0)::int vendor_n, coalesce(i.at_stake_p, 0)::bigint at_stake_p, i.next_due,
       coalesce(c.claims_n, 0)::int claims_n, coalesce(c.claims_p, 0)::bigint claims_p,
       rc.id is not null received,
       coalesce(bt.paid, false) paid,
       case when b.reconciled_at is not null then 'reconciled'
            when coalesce(i.open_n, 0) > 0 then 'open'
            when rc.id is null then 'to_receive'
            when coalesce(i.following_n, 0) + coalesce(c.claims_n, 0) > 0 then 'following'
            else 'ready' end stage,
       b.paper_at, b.paper_note, bt.due_date, coalesce(bt.paid_p, 0)::bigint paid_p, coalesce(bt.due_p, 0)::bigint due_p,
       rc.id receipt_id, rc.note_no, rc.review
  from purchase_bills b
  left join bill_due bt on bt.bill_id = b.id
  left join lateral (select r.id, r.note_no, r.review from receipts r where r.bill_id = b.id order by r.received_at desc limit 1) rc on true
  left join (select bill_id, count(*) filter (where status = 'open') open_n, count(*) filter (where status = 'following') following_n,
                    count(*) filter (where status = 'following' and due_on < ist_business_date(now())) overdue_n,
                    count(*) filter (where status <> 'resolved' and side = 'vendor') vendor_n,
                    sum(amount_p) filter (where status <> 'resolved') at_stake_p, min(due_on) filter (where status = 'following') next_due
               from bill_issues group by bill_id) i on i.bill_id = b.id
  left join (select bill_id, count(*) claims_n, sum(value_p) claims_p from claims
              where status in ('open','sent') and bill_id is not null group by bill_id) c on c.bill_id = b.id
 where b.deleted_at is null and b.status not in ('void','history');

create or replace view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(lg.plus_p, 0) billed_p,
       coalesce(lg.minus_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) balance_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due,
       coalesce(bt.held_p, 0) held_p, coalesce(bt.no_paper_n, 0)::int no_paper_n
  from vendors v
  left join (select vendor_id, sum(amount_p) filter (where amount_p > 0) plus_p, -sum(amount_p) filter (where amount_p < 0) minus_p
               from vendor_ledger_rows group by 1) lg on lg.vendor_id = v.id
  left join (select d.vendor_id, sum(d.due_p) filter (where d.due_date < ist_business_date(now())) overdue_p,
                    sum(d.due_p) filter (where d.due_date between ist_business_date(now()) and ist_business_date(now()) + 7) due_7d_p,
                    min(d.bill_date) oldest_unpaid, min(d.due_date) filter (where d.due_date >= ist_business_date(now())) next_due,
                    sum(d.due_p) filter (where cardinality(bill_holds(d.bill_id)) > 0) held_p,
                    count(*) filter (where 'NO_PAPER' = any (bill_holds(d.bill_id))) no_paper_n
               from bill_due d where not d.paid group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

-- ---------- access ----------
alter table payment_bills enable row level security;
alter table payment_requests enable row level security;
drop policy if exists money_read on payment_bills;
create policy money_read on payment_bills for select to authenticated using (public.my_role() in ('owner','finance','admin'));
drop policy if exists money_read on payment_requests;
create policy money_read on payment_requests for select to authenticated using (public.my_role() in ('owner','finance','admin'));
revoke all on payment_bills, payment_requests, bill_due from anon, public;
grant select on payment_bills, payment_requests, bill_due to authenticated;

revoke all on function split_payment(uuid), insert_payment(uuid, bigint, date, text, text, uuid[], uuid[], text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function set_paper(uuid[], boolean, text), bill_holds(uuid), payment_reasons(uuid, bigint, date, uuid[], uuid[]),
  pay_vendor(uuid, bigint, date, text, text, uuid[], uuid[], text, text), decide_payment(uuid, boolean, text), pay_request(uuid, date, text, text),
  cancel_payment_request(uuid), remove_payment(uuid, text) from public, anon;
grant execute on function set_paper(uuid[], boolean, text), bill_holds(uuid), payment_reasons(uuid, bigint, date, uuid[], uuid[]),
  pay_vendor(uuid, bigint, date, text, text, uuid[], uuid[], text, text), decide_payment(uuid, boolean, text), pay_request(uuid, date, text, text),
  cancel_payment_request(uuid), remove_payment(uuid, text) to authenticated;

-- ######## migrations/0014_orders.sql ########
-- Tharunam Ops 0014: orders. Run after 0013.
--   1. a shop orders from the godown on the phone; the godown sends it as a transfer
--   2. purchase orders to vendors at price-list prices; above the owner's limit they wait for the owner
--   3. a delivery is received against its order: price, quantity and items not ordered are flagged on the bill
--   4. an item's price ledger: every price it was ever billed, listed or transferred at

-- ---------- 1. shop to godown ----------
create sequence if not exists indent_no;
alter table indents add column if not exists order_no bigint not null default nextval('indent_no');
alter table indents add column if not exists needed_on date;
alter table indents add column if not exists note text;
alter table indents add column if not exists transfer_id uuid references transfers;
alter table indents add column if not exists closed_by uuid;
alter table indents add column if not exists close_note text;
create index if not exists indents_open on indents (to_location_id) where status = 'open';

-- p_lines: [{item_id, qty}] in base units
create or replace function create_indent(p_party uuid, p_from uuid, p_lines jsonb, p_needed_on date default null, p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; dest uuid;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select location_id into dest from parties where id = p_party and active;
  if dest is null then raise exception 'Choose the shop this is for'; end if;
  perform need_location(dest);
  if dest = p_from then raise exception 'Order from another place'; end if;
  if not exists (select 1 from locations where id = p_from and active and type in ('godown','home_store','central_kitchen')) then raise exception 'Choose the godown'; end if;
  if not exists (select 1 from jsonb_array_elements(coalesce(p_lines, '[]')) x where coalesce((x ->> 'qty')::numeric, 0) > 0) then raise exception 'Add at least one item'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) x where not exists (select 1 from items i where i.id = (x ->> 'item_id')::uuid)) then raise exception 'Unknown item'; end if;
  insert into indents (party_id, to_location_id, lines, needed_on, note, created_by)
  select p_party, p_from, jsonb_agg(jsonb_build_object('item_id', x ->> 'item_id', 'qty', (x ->> 'qty')::numeric)), p_needed_on, nullif(trim(coalesce(p_note, '')), ''), auth.uid()
    from jsonb_array_elements(p_lines) x where coalesce((x ->> 'qty')::numeric, 0) > 0
  returning id into id_;
  return id_;
end $$;

create or replace function cancel_indent(p_indent uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare i indents;
begin
  select * into i from indents where id = p_indent for update;
  if not found then raise exception 'No such order'; end if;
  if not (can_see_location(i.to_location_id) or can_see_location((select location_id from parties where id = i.party_id))) then raise exception 'You are not set up for this location'; end if;
  if i.status <> 'open' then raise exception 'This order is already %', i.status; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  update indents set status = 'cancelled', closed_by = auth.uid(), close_note = trim(p_reason) where id = i.id;
end $$;

-- the godown sends it: what it can send, at the fixed transfer prices
create or replace function send_indent(p_indent uuid, p_lines jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare i indents; tid uuid;
begin
  select * into i from indents where id = p_indent for update;
  if not found then raise exception 'No such order'; end if;
  if i.status <> 'open' then raise exception 'This order is already %', i.status; end if;
  tid := create_transfer(i.to_location_id, i.party_id, p_lines, 'Order ' || i.order_no, null);
  update indents set status = 'sent', transfer_id = tid, closed_by = auth.uid() where id = i.id;
  return tid;
end $$;

-- ---------- 2. purchase orders ----------
create sequence if not exists po_no;
create table if not exists purchase_orders (
  id uuid primary key default gen_random_uuid(),
  po_no bigint not null unique default nextval('po_no'),
  vendor_id uuid not null references vendors,
  location_id uuid not null references locations,       -- where it is to be delivered: a shop, the godown or the home store
  status text not null default 'waiting' check (status in ('waiting','approved','refused','part','received','closed','cancelled')),
  needed_on date,
  note text,
  total_p bigint not null default 0,
  created_by uuid, created_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decide_note text,
  sent_at timestamptz, closed_by uuid, close_note text
);
create index if not exists purchase_orders_place on purchase_orders (location_id, created_at desc);
create table if not exists purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references purchase_orders on delete cascade,
  item_id uuid not null references items,
  unit text not null default '',
  factor numeric not null default 1 check (factor > 0),
  qty numeric not null check (qty > 0),
  price_p bigint,                                       -- per unit; null = no price known
  price_from text not null default 'none' check (price_from in ('list','last_bill','typed','none')),
  unique (po_id, item_id)
);
do $$ declare t text; begin
  foreach t in array array['purchase_orders','purchase_order_lines'] loop
    if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
    end if;
  end loop;
end $$;
alter table purchase_bills add column if not exists po_id uuid references purchase_orders;
create index if not exists purchase_bills_po on purchase_bills (po_id) where po_id is not null;

-- the price to order at: this vendor's price list, else the any-vendor sheet, else its last bill. Per p_unit.
create or replace function order_price(p_vendor uuid, p_item uuid, p_unit text, p_date date default null, out price_p bigint, out price_from text)
language plpgsql stable security definer set search_path = public as $$
declare d date := coalesce(p_date, ist_business_date(now())); base numeric; f numeric := unit_factor(p_item, p_unit);
begin
  select p.price_p / unit_factor(p_item, p.unit) into base from price_purchase p
   where p.item_id = p_item and (p.vendor_id = p_vendor or p.vendor_id is null) and p.valid_from <= d
   order by (p.vendor_id is not null) desc, p.valid_from desc limit 1;
  price_from := 'list';
  if base is null then
    select coalesce(l.rate_p, l.amount_p / l.qty) / l.factor into base from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
     where l.item_id = p_item and b.vendor_id = p_vendor and b.deleted_at is null and b.status <> 'void' and l.qty > 0 and l.factor > 0
       and coalesce(l.rate_p, l.amount_p) > 0 and b.bill_date <= d
     order by b.bill_date desc, b.created_at desc limit 1;
    price_from := 'last_bill';
  end if;
  if base is null then price_from := 'none'; else price_p := round(base * f); end if;
end $$;

-- what is usually bought from a vendor, with the unit it is billed in and today's price
create or replace function vendor_items(p_vendor uuid)
returns table (item_id uuid, unit text, factor numeric, price_p bigint, price_from text, last_date date, bills int)
language sql stable security definer set search_path = public as $$
  with h as (
    select l.item_id, lower(trim(l.unit)) unit, l.factor, b.bill_date, b.created_at from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
     where b.vendor_id = p_vendor and b.deleted_at is null and b.status <> 'void' and l.item_id is not null and l.factor > 0),
  k as (select item_id from h union select item_id from price_purchase where vendor_id = p_vendor),
  u as (
    select k.item_id, coalesce(lu.unit, lp.unit, '') unit, (select max(bill_date) from h where h.item_id = k.item_id) last_date,
           (select count(*)::int from h where h.item_id = k.item_id) bills
      from k left join lateral (select h.unit from h where h.item_id = k.item_id order by h.bill_date desc, h.created_at desc limit 1) lu on true
      left join lateral (select p.unit from price_purchase p where p.item_id = k.item_id and p.vendor_id = p_vendor order by p.valid_from desc limit 1) lp on true)
  select u.item_id, u.unit, unit_factor(u.item_id, u.unit), p.price_p, p.price_from, u.last_date, u.bills
    from u join items i on i.id = u.item_id and i.active cross join lateral order_price(p_vendor, u.item_id, u.unit) p
   where is_staff()
   order by u.bills desc, i.name
$$;

-- p_lines: [{item_id, unit, qty, price_p?}]. Prices come from the list; only an owner or admin can change one.
create or replace function create_po(p_vendor uuid, p_location uuid, p_lines jsonb, p_needed_on date default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare id_ uuid; x jsonb; it items; pr record; price bigint; src text; tot bigint := 0; unpriced boolean := false; st text; lim numeric := setting_num('po_approval_over_p'); r purchase_orders;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  if not exists (select 1 from vendors where id = p_vendor and active) then raise exception 'Choose a vendor'; end if;
  if jsonb_array_length(coalesce(p_lines, '[]')) = 0 then raise exception 'Add at least one item'; end if;
  insert into purchase_orders (vendor_id, location_id, needed_on, note, created_by)
  values (p_vendor, p_location, p_needed_on, nullif(trim(coalesce(p_note, '')), ''), auth.uid()) returning id into id_;
  for x in select * from jsonb_array_elements(p_lines) loop
    select * into it from items where id = (x ->> 'item_id')::uuid;
    if not found then raise exception 'Unknown item'; end if;
    if coalesce((x ->> 'qty')::numeric, 0) <= 0 then raise exception 'Quantity for % must be more than 0', it.name; end if;
    select * into pr from order_price(p_vendor, it.id, x ->> 'unit');
    price := pr.price_p; src := pr.price_from;
    if nullif(x ->> 'price_p', '') is not null and (x ->> 'price_p')::bigint is distinct from price then
      if price is not null and not is_office() then raise exception 'Only an owner or admin can change the price of %', it.name; end if;
      price := (x ->> 'price_p')::bigint; src := 'typed';
    end if;
    -- a price nobody agreed yet is looked at before the order goes out
    if price is null or (src = 'typed' and not is_office()) then unpriced := true; end if;
    insert into purchase_order_lines (po_id, item_id, unit, factor, qty, price_p, price_from)
    values (id_, it.id, lower(trim(coalesce(x ->> 'unit', ''))), unit_factor(it.id, x ->> 'unit'), (x ->> 'qty')::numeric, price, src);
    tot := tot + coalesce(round((x ->> 'qty')::numeric * price), 0);
  end loop;
  st := case when my_role() = 'owner' then 'approved'
             when lim > 0 and tot > lim then 'waiting'
             when unpriced and not is_office() then 'waiting' else 'approved' end;
  update purchase_orders set total_p = tot, status = st, decided_by = case when st = 'approved' and is_office() then auth.uid() end,
         decided_at = case when st = 'approved' and is_office() then now() end where id = id_ returning * into r;
  return jsonb_build_object('po_id', id_, 'po_no', r.po_no, 'status', st, 'total_p', tot);
end $$;

create or replace function decide_po(p_po uuid, p_approve boolean, p_note text default null) returns void language plpgsql security definer set search_path = public as $$
declare r purchase_orders; lim numeric := setting_num('po_approval_over_p');
begin
  perform need_role('owner','admin');
  select * into r from purchase_orders where id = p_po for update;
  if not found then raise exception 'No such order'; end if;
  if r.status <> 'waiting' then raise exception 'Already decided'; end if;
  if p_approve and lim > 0 and r.total_p > lim and my_role() <> 'owner' then raise exception 'Above the limit: only an owner can approve this'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason'; end if;
  update purchase_orders set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
         decide_note = nullif(trim(coalesce(p_note, '')), '') where id = r.id;
end $$;

create or replace function po_sent(p_po uuid) returns void language plpgsql security definer set search_path = public as $$
declare r purchase_orders;
begin
  select * into r from purchase_orders where id = p_po;
  if not found then raise exception 'No such order'; end if;
  perform need_location(r.location_id);
  if r.status not in ('approved','part') then raise exception 'This order is not approved yet'; end if;
  update purchase_orders set sent_at = coalesce(sent_at, now()) where id = r.id;
end $$;

-- stop it: cancelled when nothing came, closed when the rest is not coming
create or replace function close_po(p_po uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare r purchase_orders;
begin
  select * into r from purchase_orders where id = p_po for update;
  if not found then raise exception 'No such order'; end if;
  perform need_location(r.location_id);
  if r.status not in ('waiting','approved','part') then raise exception 'This order is already %', r.status; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  update purchase_orders set status = case when r.status = 'part' then 'closed' else 'cancelled' end, closed_by = auth.uid(), close_note = trim(p_reason) where id = r.id;
end $$;

-- ordered, billed and received so far, per item
create or replace view po_progress with (security_invoker = true) as
select p.id po_id, pl.id line_id, pl.item_id, pl.unit, pl.factor, pl.qty, pl.price_p, pl.price_from,
       pl.qty * pl.factor ordered_base, coalesce(x.billed, 0) billed_base, coalesce(x.got, 0) received_base
  from purchase_orders p join purchase_order_lines pl on pl.po_id = p.id
  left join lateral (select sum(l.qty * l.factor) billed, sum(rl.qty_received * l.factor) got
                       from purchase_bills b join purchase_bill_lines l on l.bill_id = b.id left join receipt_lines rl on rl.bill_line_id = l.id
                      where b.po_id = p.id and b.deleted_at is null and b.status <> 'void' and l.item_id = pl.item_id) x on true;

create or replace function refresh_po(p_po uuid) returns void language plpgsql security definer set search_path = public as $$
declare all_ boolean; any_ boolean;
begin
  select bool_and(received_base >= ordered_base * 0.98), bool_or(received_base > 0) into all_, any_ from po_progress where po_id = p_po;
  update purchase_orders set status = case when all_ then 'received' when any_ then 'part' else 'approved' end
   where id = p_po and status in ('approved','part','received')
     and status <> case when all_ then 'received' when any_ then 'part' else 'approved' end;
end $$;

create or replace function receipt_po_trg() returns trigger language plpgsql security definer set search_path = public as $$
declare p uuid;
begin
  select b.po_id into p from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
   where l.id = case when tg_op = 'DELETE' then old.bill_line_id else new.bill_line_id end;
  if p is not null then perform refresh_po(p); end if;
  return null;
end $$;
drop trigger if exists receipt_po on receipt_lines;
create trigger receipt_po after insert or update or delete on receipt_lines for each row execute function receipt_po_trg();

-- ---------- 3. a delivery against its order ----------
-- create_bill, told which order it answers
create or replace function create_delivery(p_location uuid, p_vendor uuid, p_vendor_text text, p_photos text[], p_po uuid default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; o purchase_orders;
begin
  if p_po is not null then
    select * into o from purchase_orders where id = p_po;
    if not found then raise exception 'No such order'; end if;
    if p_vendor is not null and p_vendor <> o.vendor_id then raise exception 'That order is with another vendor'; end if;
  end if;
  id_ := create_bill(p_location, coalesce(p_vendor, o.vendor_id), p_vendor_text, null, null, p_photos, '[]', 'photo');
  if p_po is not null then update purchase_bills set po_id = p_po where id = id_; end if;
  return id_;
end $$;

create or replace function link_bill_po(p_bill uuid, p_po uuid) returns void language plpgsql security definer set search_path = public as $$
declare b purchase_bills; old_ uuid;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  perform need_location(b.location_id);
  if p_po is not null and not exists (select 1 from purchase_orders where id = p_po and (b.vendor_id is null or vendor_id = b.vendor_id)) then
    raise exception 'That order is with another vendor';
  end if;
  old_ := b.po_id;
  update purchase_bills set po_id = p_po, vendor_id = coalesce(vendor_id, (select vendor_id from purchase_orders where id = p_po)) where id = p_bill;
  if old_ is not null then perform refresh_po(old_); end if;
  if p_po is not null then perform refresh_po(p_po); end if;
  perform check_bill(p_bill);
end $$;

-- adds line flags ORDER_PRICE (dearer or cheaper than ordered), OVER_ORDER and NOT_ORDERED
create or replace function order_checks(p_bill uuid, out o_flags text[], out o_detail jsonb)
language plpgsql security definer set search_path = public as $$
declare b purchase_bills; r record; o record; f text[]; now_ numeric; was numeric; billed numeric;
begin
  o_flags := '{}'; o_detail := '{}';
  select * into b from purchase_bills where id = p_bill;
  if not found or b.po_id is null or b.status = 'history' then return; end if;
  for r in select l.*, i.name item_name, i.base_unit from purchase_bill_lines l join items i on i.id = l.item_id
            where l.bill_id = p_bill and l.qty > 0 and l.factor > 0 loop
    f := '{}';
    select sum(pl.qty * pl.factor) qty, max(pl.price_p / pl.factor) price into o from purchase_order_lines pl where pl.po_id = b.po_id and pl.item_id = r.item_id;
    if o.qty is null then
      f := f || 'NOT_ORDERED'::text;
      o_detail := o_detail || jsonb_build_object('NOT_ORDERED:' || r.line_no, jsonb_build_object('item', r.item_name));
    else
      now_ := coalesce(r.rate_p, r.amount_p / r.qty) / r.factor; was := o.price;
      -- a line that already says the price moved is not asked about twice
      if was > 0 and now_ > 0 and abs(now_ / was - 1) > 0.005 and not r.flags && array['RATE_DRIFT','ABOVE_PRICE_LIST','PRICE_UP'] then
        f := f || 'ORDER_PRICE'::text;
        o_detail := o_detail || jsonb_build_object('ORDER_PRICE:' || r.line_no, jsonb_build_object('item', r.item_name, 'was', round(was), 'now', round(now_), 'unit', r.base_unit));
      end if;
      select sum(l.qty * l.factor) into billed from purchase_bill_lines l join purchase_bills x on x.id = l.bill_id
       where x.po_id = b.po_id and x.deleted_at is null and x.status <> 'void' and l.item_id = r.item_id;
      if billed > o.qty * 1.02 then
        f := f || 'OVER_ORDER'::text;
        o_detail := o_detail || jsonb_build_object('OVER_ORDER:' || r.line_no, jsonb_build_object('item', r.item_name, 'ordered', o.qty, 'billed', billed, 'unit', r.base_unit));
      end if;
    end if;
    if f <> '{}' then
      update purchase_bill_lines set flags = flags || f where id = r.id;
      o_flags := o_flags || f;
    end if;
  end loop;
  select coalesce(array_agg(distinct x order by x), '{}') into o_flags from unnest(o_flags) x;
end $$;

create or replace function issue_side(p_code text, p_detail jsonb) returns text language sql immutable as $$
  select case
    when p_code in ('TOTAL_MISMATCH','PRICE_UP','ABOVE_PRICE_LIST','HAND_MARKED_SHORT','DUPLICATE','ENTITY_NOT_APPROVED','UNKNOWN_BUYER','OVER_ORDER','NOT_ORDERED') then 'vendor'
    when p_code in ('RATE_DRIFT','ORDER_PRICE') and (p_detail ->> 'now')::numeric > (p_detail ->> 'was')::numeric then 'vendor'
    else 'ours' end
$$;

-- ORDER_PRICE is a price check like the others: what is at stake, and the claim's reason
do $$ declare src text; new_ text; begin
  src := pg_get_functiondef('sync_issues(uuid)'::regprocedure);
  new_ := replace(src, $q$when code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') and$q$, $q$when code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST','ORDER_PRICE') and$q$);
  if new_ = src and src not like '%ORDER_PRICE%' then raise exception 'sync_issues not as expected'; end if;
  execute new_;
  src := pg_get_functiondef('resolve_issue(uuid,text,text,bigint,boolean)'::regprocedure);
  new_ := replace(src, $q$when i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') then$q$, $q$when i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST','ORDER_PRICE') then$q$);
  if new_ = src and src not like '%ORDER_PRICE%' then raise exception 'resolve_issue not as expected'; end if;
  execute new_;
end $$;

-- check_bill = the checks so far (0010), then the order checks, then the list to settle
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'check_bill_prices' and pronamespace = 'public'::regnamespace) then
    alter function check_bill(uuid) rename to check_bill_prices;
  end if;
end $$;
create or replace function check_bill(p_bill uuid) returns text[] language plpgsql security definer set search_path = public as $$
declare f text[]; pf text[]; pd jsonb;
begin
  f := check_bill_prices(p_bill);
  if not exists (select 1 from purchase_bills where id = p_bill and po_id is not null) then return f; end if;
  perform set_config('app.checking', 'on', true);
  select x.o_flags, x.o_detail into pf, pd from order_checks(p_bill) x;
  select coalesce(array_agg(distinct y order by y), '{}') into f from unnest(f || pf) y;
  update purchase_bills set flags = f, flag_detail = flag_detail || pd where id = p_bill;
  perform set_config('app.checking', '', true);
  perform sync_issues(p_bill);
  return f;
end $$;

-- ---------- 4. item price ledger ----------
-- every price, newest first, per base unit, with the change from the one before it from the same source
create or replace function item_prices(p_item uuid)
returns table (on_date date, kind text, vendor_id uuid, party_id uuid, rate_p bigint, unit text, unit_price_p bigint, prev_p bigint, change_pct numeric, ref_id uuid, ref text, note text)
language sql stable security invoker set search_path = public as $$
  with a as (
    select b.bill_date on_date, b.created_at at_, 'bill'::text kind, b.vendor_id, null::uuid party_id, coalesce(l.rate_p, l.amount_p / l.qty) / l.factor rate, l.unit,
           round(coalesce(l.rate_p, l.amount_p / l.qty))::bigint unit_price, b.id ref_id, b.bill_no ref, null::text note
      from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
     where l.item_id = p_item and b.deleted_at is null and b.status <> 'void' and l.qty > 0 and l.factor > 0 and coalesce(l.rate_p, l.amount_p) > 0 and b.bill_date is not null
    union all
    select p.valid_from, p.set_at, 'list', p.vendor_id, null, p.price_p / unit_factor(p.item_id, p.unit), p.unit, p.price_p, null, null, p.reason
      from price_purchase p where p.item_id = p_item
    union all
    select p.valid_from, p.set_at, 'transfer', null, p.party_id, p.price_p, '', p.price_p, null, null, p.reason
      from price_transfer p where p.item_id = p_item),
  b as (select a.*, lag(rate) over (partition by kind, vendor_id, party_id order by on_date, at_) prev from a)
  select on_date, kind, vendor_id, party_id, round(rate)::bigint, unit, unit_price, round(prev)::bigint,
         case when prev > 0 then round((rate / prev - 1) * 100, 1) end, ref_id, ref, note
    from b order by on_date desc, at_ desc
$$;

-- ---------- access ----------
alter table purchase_orders enable row level security;
alter table purchase_order_lines enable row level security;
drop policy if exists loc_read on purchase_orders;
create policy loc_read on purchase_orders for select to authenticated using (public.can_see_location(location_id));
drop policy if exists loc_read on purchase_order_lines;
create policy loc_read on purchase_order_lines for select to authenticated using (exists (select 1 from purchase_orders p where p.id = po_id and public.can_see_location(p.location_id)));
revoke all on purchase_orders, purchase_order_lines, po_progress from anon, public;
grant select on purchase_orders, purchase_order_lines, po_progress to authenticated;
revoke all on sequence indent_no, po_no from anon, public;

revoke all on function refresh_po(uuid), receipt_po_trg(), order_checks(uuid), check_bill_prices(uuid) from public, anon, authenticated;
revoke all on function create_indent(uuid, uuid, jsonb, date, text), cancel_indent(uuid, text), send_indent(uuid, jsonb),
  order_price(uuid, uuid, text, date), vendor_items(uuid), create_po(uuid, uuid, jsonb, date, text), decide_po(uuid, boolean, text), po_sent(uuid), close_po(uuid, text),
  create_delivery(uuid, uuid, text, text[], uuid), link_bill_po(uuid, uuid), check_bill(uuid), item_prices(uuid) from public, anon;
grant execute on function create_indent(uuid, uuid, jsonb, date, text), cancel_indent(uuid, text), send_indent(uuid, jsonb),
  order_price(uuid, uuid, text, date), vendor_items(uuid), create_po(uuid, uuid, jsonb, date, text), decide_po(uuid, boolean, text), po_sent(uuid), close_po(uuid, text),
  create_delivery(uuid, uuid, text, text[], uuid), link_bill_po(uuid, uuid), check_bill(uuid), item_prices(uuid) to authenticated;

-- ######## migrations/0015_cash_dashboard.sql ########
-- Tharunam Ops 0015: cash and the main dashboard. Run after 0014.
--   1. each shop closes its cash at night: counted cash, float kept, cash paid out; deposits with the slip photo
--   2. cash_day: what Petpooja took by cash, card, UPI and apps, next to the cash counted
--   3. money_board: cash in, ideal consumption and slippage per shop for any days; then per item, then every document
--   4. "needs you today" also lists approvals, delivery notes, paper bills, cash and store counts

insert into settings (key, value, note) values
  ('cash_tolerance_p', '10000', 'Counted cash may differ from Petpooja by this much (in paise) before it is flagged'),
  ('cash_bank_days', '3', 'Flag a shop''s cash not taken to the bank for this many days'),
  ('store_count_days', '31', 'Godown and home store: a full count is due every this many days')
on conflict (key) do nothing;

-- ---------- 1. cash ----------
create table if not exists cash_closings (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  business_date date not null,
  opening_p bigint not null default 0,        -- float left by the night before
  cash_p bigint not null check (cash_p >= 0), -- all cash in the drawer, float included
  notes jsonb not null default '{}',          -- how many of each note
  kept_p bigint not null default 0 check (kept_p >= 0),       -- float left for tomorrow
  paid_out_p bigint not null default 0 check (paid_out_p >= 0),
  paid_out_note text,
  card_p bigint, upi_p bigint,                -- totals on the card machine and the UPI app, if the shop enters them
  photos text[] not null default '{}',
  note text,
  counted_by uuid, submitted_at timestamptz not null default now(),
  unique (location_id, business_date)
);
create table if not exists cash_deposits (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  amount_p bigint not null check (amount_p > 0),
  deposited_on date not null,
  how text not null default 'bank' check (how in ('bank','handed_over')),
  reference text,
  photos text[] not null default '{}',
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  confirmed_by uuid, confirmed_at timestamptz,        -- the office saw it in the bank, or has the cash
  deleted_at timestamptz
);
create index if not exists cash_deposits_place on cash_deposits (location_id, deposited_on);
do $$ declare t text; begin
  foreach t in array array['cash_closings','cash_deposits'] loop
    if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
    end if;
  end loop;
end $$;

create or replace function submit_cash(p_location uuid, p_date date, p_cash_p bigint, p_notes jsonb default '{}', p_kept_p bigint default 0,
                                       p_paid_out_p bigint default 0, p_paid_out_note text default null, p_card_p bigint default null, p_upi_p bigint default null,
                                       p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; d date := coalesce(p_date, ist_business_date(now())); open_ bigint;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  if d > ist_business_date(now()) then raise exception 'That day has not happened yet'; end if;
  if d < ist_business_date(now()) - 2 and not is_office() then raise exception 'Ask the office to change an older day'; end if;
  if coalesce(p_cash_p, -1) < 0 then raise exception 'Enter the cash counted'; end if;
  if coalesce(p_kept_p, 0) > p_cash_p then raise exception 'The float kept is more than the cash counted'; end if;
  if coalesce(p_paid_out_p, 0) > 0 and coalesce(trim(p_paid_out_note), '') = '' then raise exception 'What was the cash paid out for?'; end if;
  select kept_p into open_ from cash_closings where location_id = p_location and business_date < d order by business_date desc limit 1;
  insert into cash_closings (location_id, business_date, opening_p, cash_p, notes, kept_p, paid_out_p, paid_out_note, card_p, upi_p, photos, note, counted_by)
  values (p_location, d, coalesce(open_, 0), p_cash_p, coalesce(p_notes, '{}'), coalesce(p_kept_p, 0), coalesce(p_paid_out_p, 0), nullif(trim(coalesce(p_paid_out_note, '')), ''),
          p_card_p, p_upi_p, coalesce(p_photos, '{}'), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  on conflict (location_id, business_date) do update set cash_p = excluded.cash_p, notes = excluded.notes, kept_p = excluded.kept_p, paid_out_p = excluded.paid_out_p,
     paid_out_note = excluded.paid_out_note, card_p = excluded.card_p, upi_p = excluded.upi_p, photos = excluded.photos, note = excluded.note,
     counted_by = excluded.counted_by, submitted_at = now(), opening_p = excluded.opening_p
  returning id into id_;
  -- a corrected float carries into the next night already entered
  update cash_closings n set opening_p = coalesce(p_kept_p, 0)
   where n.id = (select id from cash_closings where location_id = p_location and business_date > d order by business_date limit 1);
  return id_;
end $$;

create or replace function record_deposit(p_location uuid, p_amount_p bigint, p_on date, p_how text default 'bank', p_ref text default null,
                                          p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much?'; end if;
  if p_how = 'bank' and cardinality(coalesce(p_photos, '{}')) = 0 then raise exception 'Take a photo of the deposit slip'; end if;
  insert into cash_deposits (location_id, amount_p, deposited_on, how, reference, photos, note, created_by)
  values (p_location, p_amount_p, coalesce(p_on, ist_business_date(now())), p_how, nullif(trim(coalesce(p_ref, '')), ''), coalesce(p_photos, '{}'), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  returning id into id_;
  return id_;
end $$;

create or replace function check_deposit(p_deposit uuid, p_ok boolean, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance');
  if p_ok then
    update cash_deposits set confirmed_by = auth.uid(), confirmed_at = now() where id = p_deposit and deleted_at is null;
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
    perform set_config('app.reason', trim(p_reason), true);
    update cash_deposits set deleted_at = now() where id = p_deposit;
  end if;
end $$;

-- ---------- 2. what came in, by how it was paid ----------
create or replace function pay_bucket(p_type text, p_from text) returns text language sql immutable as $$
  select case
    when lower(coalesce(p_from, '')) ~ 'zomato|swiggy|magicpin|ondc|dunzo|online' then 'online'
    when lower(coalesce(p_type, '')) ~ 'part|split|,|\+' then 'other'
    when lower(coalesce(p_type, '')) ~ 'cash' then 'cash'
    when lower(coalesce(p_type, '')) ~ 'upi|gpay|google|phonepe|paytm|wallet|qr' then 'upi'
    when lower(coalesce(p_type, '')) ~ 'card|debit|credit|pos' then 'card'
    when lower(coalesce(p_type, '')) ~ 'online|zomato|swiggy' then 'online'
    else 'other' end
$$;

create or replace view cash_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(total_p) total_p, count(*) orders,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'cash') cash_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'card') card_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'upi') upi_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'online') online_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'other') other_p
    from sales_orders where not cancelled group by 1, 2),
t as (select location_id, business_date, net_p + tax_p total_p from sales_day_totals x
       where not exists (select 1 from s where s.location_id = x.location_id and s.business_date = x.business_date)),
k as (select location_id, business_date from s union select location_id, business_date from t union select location_id, business_date from cash_closings)
select k.location_id, k.business_date, coalesce(s.orders, 0)::bigint orders, coalesce(s.total_p, t.total_p, 0)::bigint total_p,
       coalesce(s.cash_p, 0)::bigint cash_p, coalesce(s.card_p, 0)::bigint card_p, coalesce(s.upi_p, 0)::bigint upi_p, coalesce(s.online_p, 0)::bigint online_p,
       coalesce(s.other_p, t.total_p, 0)::bigint other_p,
       c.id closing_id, c.cash_p counted_p, c.opening_p, c.kept_p, c.paid_out_p, c.paid_out_note, c.card_p counted_card_p, c.upi_p counted_upi_p,
       (c.cash_p - c.kept_p)::bigint to_bank_p,
       -- drawer = float + cash sales − paid out; anything else is over (+) or short (−). Unknown until sales are in.
       case when c.id is not null and s.orders > 0 then (c.cash_p + c.paid_out_p - c.opening_p - coalesce(s.cash_p, 0))::bigint end diff_p
  from k left join s on s.location_id = k.location_id and s.business_date = k.business_date
  left join t on t.location_id = k.location_id and t.business_date = k.business_date
  left join cash_closings c on c.location_id = k.location_id and c.business_date = k.business_date;

-- cash still with each shop: counted and not kept as float, less what was banked or handed over
create or replace view cash_with_shop with (security_invoker = true) as
select l.id location_id, l.name, coalesce(c.p, 0)::bigint collected_p, coalesce(d.p, 0)::bigint deposited_p, (coalesce(c.p, 0) - coalesce(d.p, 0))::bigint waiting_p,
       d.last_on last_deposit, c.first_on first_closing, coalesce(d.unchecked, 0)::int unchecked_n
  from locations l
  left join (select location_id, sum(cash_p - kept_p) p, min(business_date) first_on from cash_closings group by 1) c on c.location_id = l.id
  left join (select location_id, sum(amount_p) p, max(deposited_on) last_on, count(*) filter (where confirmed_at is null) unchecked from cash_deposits where deleted_at is null group by 1) d on d.location_id = l.id
 where c.p is not null or d.p is not null;

-- ---------- 3. the main dashboard ----------
-- expected_use for many days at once: a recipe changes only on the day a new version starts, so each version is
-- worked out once, not once per shop per day. Same numbers as the view.
create or replace function ideal_use(p_from date, p_to date, p_location uuid default null)
returns table (location_id uuid, business_date date, item_id uuid, qty_base numeric)
language sql stable security invoker set search_path = public as $$
  with sold as materialized (
    select o.location_id, o.business_date, s.menu_item_id, sum(s.qty) qty from sales_lines s join sales_orders o on o.id = s.order_id
     where not o.cancelled and s.menu_item_id is not null and o.business_date between p_from and p_to and (p_location is null or o.location_id = p_location) group by 1, 2, 3),
  starts as (select distinct valid_from d from recipes),
  days as materialized (select x.business_date, coalesce((select max(d) from starts where d <= x.business_date), x.business_date) ver from (select distinct business_date from sold) x),
  ex as materialized (select k.menu_item_id, k.ver, r.item_id, r.qty_base from (select distinct s.menu_item_id, d.ver from sold s join days d using (business_date)) k
                       cross join lateral recipe_explode(k.menu_item_id, k.ver) r)
  select s.location_id, s.business_date, e.item_id, sum(s.qty * e.qty_base)
    from sold s join days d using (business_date) join ex e on e.menu_item_id = s.menu_item_id and e.ver = d.ver group by 1, 2, 3
$$;

-- Slippage for many days at once: between two counts of an item (the second one inside the days asked for),
-- used = opening + in − out − closing; slip = used − ideal − logged waste. Valued at the item's cost on the last day.
create or replace function slippage_days(p_from date, p_to date, p_location uuid default null)
returns table (location_id uuid, item_id uuid, from_date date, to_date date, used numeric, ideal numeric, wasted numeric, slip numeric)
language sql stable security invoker set search_path = public as $$
  with cp as materialized (
    select * from (select c.location_id, c.item_id, c.business_date, c.qty, lag(c.business_date) over w prev_date, lag(c.qty) over w prev_qty
                     from count_points c where c.business_date between p_from - 62 and p_to and (p_location is null or c.location_id = p_location)
                   window w as (partition by c.location_id, c.item_id order by c.business_date)) x
     where x.prev_date is not null and x.business_date >= p_from),
  lo as (select coalesce(min(prev_date), p_from) d from cp),
  eu as materialized (select e.location_id, e.item_id, e.business_date, e.qty_base from ideal_use((select d + 1 from lo), p_to, p_location) e),
  mv as materialized (
    select m.location_id, m.item_id, m.business_date,
           sum(m.qty_base) filter (where m.kind in ('purchase','transfer_in','production_in','opening') or (m.kind = 'correction' and m.qty_base > 0)) i,
           -sum(m.qty_base) filter (where m.kind in ('transfer_out','staff_issue','production_out') or (m.kind = 'correction' and m.qty_base < 0)) o,
           -sum(m.qty_base) filter (where m.kind = 'wastage') w
      from stock_moves m where m.business_date > (select d from lo) and m.business_date <= p_to and (p_location is null or m.location_id = p_location) group by 1, 2, 3),
  a as (select cp.location_id, cp.item_id, cp.business_date, sum(mv.i) i, sum(mv.o) o, sum(mv.w) w from cp join mv on mv.location_id = cp.location_id and mv.item_id = cp.item_id
          and mv.business_date > cp.prev_date and mv.business_date <= cp.business_date group by 1, 2, 3),
  b as (select cp.location_id, cp.item_id, cp.business_date, sum(eu.qty_base) e from cp join eu on eu.location_id = cp.location_id and eu.item_id = cp.item_id
          and eu.business_date > cp.prev_date and eu.business_date <= cp.business_date group by 1, 2, 3)
  select cp.location_id, cp.item_id, cp.prev_date, cp.business_date,
         cp.prev_qty + coalesce(a.i, 0) - coalesce(a.o, 0) - cp.qty, coalesce(b.e, 0), coalesce(a.w, 0),
         cp.prev_qty + coalesce(a.i, 0) - coalesce(a.o, 0) - cp.qty - coalesce(b.e, 0) - coalesce(a.w, 0)
    from cp left join a on a.location_id = cp.location_id and a.item_id = cp.item_id and a.business_date = cp.business_date
    left join b on b.location_id = cp.location_id and b.item_id = cp.item_id and b.business_date = cp.business_date
$$;

-- per item at one shop: what sales say it should have used, what the counts say it did, and the gap
create or replace function item_use(p_location uuid, p_from date, p_to date)
returns table (item_id uuid, ideal_qty numeric, ideal_p bigint, used_qty numeric, counted_ideal_qty numeric, wasted_qty numeric, wasted_p bigint, slip_qty numeric, slip_p bigint, counts int,
               in_qty numeric, short_qty numeric)
language sql stable security invoker set search_path = public as $$
  with s as materialized (select x.item_id, sum(x.used) used, sum(x.ideal) ideal, sum(x.slip) slip, count(*)::int n from slippage_days(p_from, p_to, p_location) x group by 1),
  e as (select u.item_id, sum(u.qty_base) q from ideal_use(p_from, p_to, p_location) u group by 1),
  m as (select v.item_id, sum(v.qty_base) filter (where v.kind in ('purchase','transfer_in')) i, -sum(v.qty_base) filter (where v.kind = 'wastage') w
          from stock_moves v where v.location_id = p_location and v.business_date between p_from and p_to group by 1),
  c as (select k.item_id, sum(k.qty_short) q from claims k where k.location_id = p_location and k.status in ('open','sent') group by 1),
  ids as (select item_id from s union select item_id from e union select item_id from m where coalesce(w, 0) > 0),
  k as materialized (select ids.item_id, cost_p(ids.item_id, p_to) c from ids)
  select k.item_id, coalesce(e.q, 0), round(coalesce(e.q, 0) * k.c)::bigint, s.used, s.ideal, coalesce(m.w, 0), round(coalesce(m.w, 0) * k.c)::bigint,
         s.slip, round(s.slip * k.c)::bigint, coalesce(s.n, 0), coalesce(m.i, 0), coalesce(c.q, 0)
    from k left join s on s.item_id = k.item_id left join e on e.item_id = k.item_id left join m on m.item_id = k.item_id left join c on c.item_id = k.item_id
   where can_see_location(p_location)
   order by abs(coalesce(s.slip, 0) * k.c) desc, 3 desc
$$;

-- one row per shop
create or replace function money_board(p_from date, p_to date)
returns table (location_id uuid, name text, zone text, brand text, site text,
               cash_in_p bigint, cash_p bigint, card_p bigint, upi_p bigint, online_p bigint, other_p bigint, orders bigint, net_p bigint,
               counted_cash_p bigint, cash_diff_p bigint, nights_closed int, waiting_cash_p bigint,
               food_in_p bigint, ideal_p bigint, counted_ideal_p bigint, used_p bigint, wasted_p bigint, slip_p bigint, slip_items int,
               nights_counted int, has_recipes boolean, count_status text, open_claims_p bigint, last_sale_at timestamptz, petpooja_live boolean)
language sql stable security invoker set search_path = public as $$
  with sl as materialized (select * from slippage_days(p_from, p_to)),
  eu as materialized (select e.location_id, e.item_id, sum(e.qty_base) q from ideal_use(p_from, p_to) e group by 1, 2),
  k as materialized (select x.item_id, cost_p(x.item_id, p_to) c from (select item_id from sl union select item_id from eu) x),
  slp as (select s.location_id, sum(round(s.used * k.c)) used, sum(round(s.ideal * k.c)) ideal, sum(round(s.slip * k.c)) slip,
                 count(distinct s.item_id) filter (where s.slip > 0) n from sl s join k on k.item_id = s.item_id group by 1),
  eup as (select e.location_id, sum(round(e.q * k.c)) p from eu e join k on k.item_id = e.item_id group by 1),
  cd as (select c.location_id, sum(total_p) total_p, sum(cash_p) cash_p, sum(card_p) card_p, sum(upi_p) upi_p, sum(online_p) online_p, sum(other_p) other_p, sum(orders) orders,
                sum(counted_p - opening_p + coalesce(paid_out_p, 0)) counted_p, sum(diff_p) diff_p, count(closing_id)::int nights
           from cash_day c where c.business_date between p_from and p_to group by 1),
  ld as (select d.location_id, sum(net_p) net_p, sum(food_cost_p) food_p, sum(wastage_p) wastage_p from location_day d where d.business_date between p_from and p_to group by 1)
  select l.id, l.name, z.name, b.name, l.site,
         coalesce(cd.total_p, 0)::bigint, coalesce(cd.cash_p, 0)::bigint, coalesce(cd.card_p, 0)::bigint, coalesce(cd.upi_p, 0)::bigint, coalesce(cd.online_p, 0)::bigint, coalesce(cd.other_p, 0)::bigint,
         coalesce(cd.orders, 0)::bigint, coalesce(ld.net_p, 0)::bigint, cd.counted_p::bigint, cd.diff_p::bigint, coalesce(cd.nights, 0),
         coalesce((select waiting_p from cash_with_shop w where w.location_id = l.id), 0),
         coalesce(ld.food_p, 0)::bigint, coalesce(eup.p, 0)::bigint, coalesce(slp.ideal, 0)::bigint, slp.used::bigint, coalesce(ld.wastage_p, 0)::bigint, slp.slip::bigint, coalesce(slp.n, 0)::int,
         (select count(distinct c.business_date)::int from stock_counts c where c.location_id = l.id and c.business_date between p_from and p_to and c.kind in ('nightly','weekly_full')),
         exists (select 1 from menu_items mi join recipes r on r.menu_item_id = mi.id where mi.brand_id = l.brand_id),
         case when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = p_to and c.kind in ('nightly','weekly_full') and not c.late) then 'done'
              when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = p_to and c.kind in ('nightly','weekly_full')) then 'late'
              when not exists (select 1 from count_lists cl where cl.location_id = l.id) then 'no list' else 'missing' end,
         coalesce((select sum(value_p) from claims c where c.location_id = l.id and c.status in ('open','sent')), 0)::bigint,
         (select max(ordered_at) from sales_orders o where o.location_id = l.id),
         l.petpooja_rest_id is not null or exists (select 1 from sales_orders o where o.location_id = l.id and o.source = 'petpooja_push')
    from locations l left join zones z on z.id = l.zone_id left join brands b on b.id = l.brand_id
    left join slp on slp.location_id = l.id left join eup on eup.location_id = l.id left join cd on cd.location_id = l.id left join ld on ld.location_id = l.id
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by slp.slip desc nulls last, coalesce(cd.total_p, 0) desc, l.name
$$;

-- every document behind one item at one shop: counts, bills, transfers, waste, staff issues and what sales used, day by day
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
    select e.business_date, null, 'ideal', -e.qty_base, null, null, null, null from ideal_use(p_from - 1, p_to, p_location) e where e.item_id = p_item
  ) x (d, a, k, q, rk, ri, rf, n)
   where d between p_from - 1 and p_to and can_see_location(p_location) order by d desc, a desc nulls last
$$;

-- ---------- 4. needs you today ----------
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'alerts_bills' and pronamespace = 'public'::regnamespace) then
    alter function alerts(date) rename to alerts_bills;
  end if;
end $$;
create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  select * from (
    select * from alerts_bills(p_date)
    union all
    select 1, 'payment_approval', null::uuid, 'Approve ₹' || round(r.amount_p / 100.0) || ' to ' || v.name, r.id::text
      from payment_requests r join vendors v on v.id = r.vendor_id where r.status = 'waiting'
    union all
    select 1, 'po_approval', p.location_id, 'Approve order ' || p.po_no || ' to ' || v.name || ', ₹' || round(p.total_p / 100.0), p.id::text
      from purchase_orders p join vendors v on v.id = p.vendor_id where p.status = 'waiting'
    union all
    select 1, 'delivery_denied', r.location_id, 'Delivery note ' || r.note_no || ' at ' || l.name || ' was sent back and is not signed again', r.id::text
      from receipts r join locations l on l.id = r.location_id where r.review = 'denied' and r.reviewed_at < now() - interval '1 day'
    union all
    select 2, 'delivery_review', null, count(*) || ' delivery note(s) to approve', null from receipts r where r.review = 'waiting' having count(*) > 0
    union all
    select 2, 'paper_missing', null, count(*) || ' paper bill(s) not with the accountant yet, oldest ' || to_char(min(coalesce(b.bill_date, b.created_at::date)), 'DD Mon'), null
      from purchase_bills b where b.paper_at is null and b.deleted_at is null and b.status in ('received','confirmed')
       and b.created_at < now() - make_interval(days => coalesce(setting_num('paper_days'), 3)::int) having count(*) > 0
    union all
    select 2, 'claim_due', c.location_id, coalesce(v.name, 'Godown') || ' promised ' || coalesce(i.name, 'an answer') || ' by ' || to_char(c.due_on, 'DD Mon'), c.id::text
      from claims c left join vendors v on v.id = c.vendor_id left join items i on i.id = c.item_id
     where c.status in ('open','sent') and c.due_on < ist_business_date(now())
    union all
    select 1, 'cash_missing', l.id, l.name || ': sales but no cash count for ' || to_char((select d from d), 'DD Mon'), null
      from locations l where l.type = 'shop' and l.active
       and exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = (select d from d) and not o.cancelled)
       and not exists (select 1 from cash_closings c where c.location_id = l.id and c.business_date = (select d from d))
    union all
    select 1, 'cash_short', c.location_id, l.name || ': cash ' || case when c.diff_p < 0 then 'short' else 'over' end || ' by ₹' || round(abs(c.diff_p) / 100.0) || ' on ' || to_char(c.business_date, 'DD Mon'), null
      from cash_day c join locations l on l.id = c.location_id where c.business_date = (select d from d) and abs(c.diff_p) > coalesce(setting_num('cash_tolerance_p'), 10000)
    union all
    select 2, 'cash_unbanked', w.location_id, w.name || ': ₹' || round(w.waiting_p / 100.0) || ' cash not taken to the bank since ' || to_char(coalesce(w.last_deposit, w.first_closing), 'DD Mon'), null
      from cash_with_shop w where w.waiting_p > coalesce(setting_num('cash_tolerance_p'), 10000)
       and coalesce(w.last_deposit, w.first_closing) <= ist_business_date(now()) - coalesce(setting_num('cash_bank_days'), 3)::int
    union all
    select 3, 'store_count', l.id, l.name || ': full count due' || coalesce(', last on ' || to_char(x.d, 'DD Mon'), ', never counted'), null
      from locations l left join lateral (select max(c.business_date) d from stock_counts c where c.location_id = l.id and c.kind in ('monthly_godown','opening')) x on true
     where l.active and l.type in ('godown','home_store') and coalesce(x.d, '1900-01-01') < ist_business_date(now()) - coalesce(setting_num('store_count_days'), 31)::int
    union all
    select 2, 'indent_waiting', i.to_location_id, p.name || ' is waiting for order ' || i.order_no || ' since ' || to_char(i.created_at at time zone 'Asia/Kolkata', 'DD Mon'), i.id::text
      from indents i join parties p on p.id = i.party_id where i.status = 'open' and (i.needed_on < ist_business_date(now()) or i.created_at < now() - interval '2 days')
  ) z (severity, kind, location_id, message, ref) order by 1, 2
$$;

-- ---------- access ----------
alter table cash_closings enable row level security;
alter table cash_deposits enable row level security;
drop policy if exists loc_read on cash_closings;
create policy loc_read on cash_closings for select to authenticated using (public.can_see_location(location_id));
drop policy if exists loc_read on cash_deposits;
create policy loc_read on cash_deposits for select to authenticated using (public.can_see_location(location_id));
revoke all on cash_closings, cash_deposits, cash_day, cash_with_shop from anon, public;
grant select on cash_closings, cash_deposits, cash_day, cash_with_shop to authenticated;

revoke all on function submit_cash(uuid, date, bigint, jsonb, bigint, bigint, text, bigint, bigint, text[], text), record_deposit(uuid, bigint, date, text, text, text[], text),
  check_deposit(uuid, boolean, text), pay_bucket(text, text), ideal_use(date, date, uuid), slippage_days(date, date, uuid), item_use(uuid, date, date), money_board(date, date),
  item_trail(uuid, uuid, date, date), alerts(date), alerts_bills(date) from public, anon;
grant execute on function submit_cash(uuid, date, bigint, jsonb, bigint, bigint, text, bigint, bigint, text[], text), record_deposit(uuid, bigint, date, text, text, text[], text),
  check_deposit(uuid, boolean, text), pay_bucket(text, text), ideal_use(date, date, uuid), slippage_days(date, date, uuid), item_use(uuid, date, date), money_board(date, date),
  item_trail(uuid, uuid, date, date), alerts(date), alerts_bills(date) to authenticated;
do $$ declare f text; begin
  foreach f in array array['ideal_use(date,date,uuid)','slippage_days(date,date,uuid)','item_use(uuid,date,date)','money_board(date,date)','item_trail(uuid,uuid,date,date)','alerts(date)','alerts_bills(date)','vendor_items(uuid)','item_prices(uuid)'] loop
    execute 'alter function ' || f || ' set jit = off';
  end loop;
end $$;

-- open screens refresh by themselves
do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['receipts','payment_requests','payments','purchase_orders','indents','cash_closings','cash_deposits'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;

-- ######## migrations/0016_fast_access.sql ########
-- Tharunam Ops 0016: the same access rules, read once per query instead of once per row. Run after 0015.
-- can_see_location(x) is "sees_all() or x is one of my places". Wrapped in (select …), Postgres works out who is asking
-- once and then only compares ids. Nobody sees more or less than before.

create or replace function my_places() returns uuid[] language sql stable security definer set search_path = public as $$
  select coalesce((select location_ids from profiles where id = auth.uid() and active), '{}')
$$;
revoke all on function my_places() from public, anon;
grant execute on function my_places() to authenticated;

do $$
declare
  r record; t text;
  see text := '((select public.sees_all()) or %s = any ((select public.my_places())::uuid[]))';
begin
  -- rows that carry their own place
  foreach t in array array['sales_orders','sales_day_totals','stock_moves','stock_counts','receipts','wastage','delivery_events','purchase_orders','cash_closings','cash_deposits'] loop
    execute format('alter policy loc_read on public.%I using (' || format(see, 'location_id') || ')', t);
  end loop;
  execute 'alter policy loc_read on public.purchase_bills using (' || format(see, 'location_id') || ')';
  execute 'alter policy loc_read on public.claims using (' || format(see, 'location_id') || ' or owner_id = (select auth.uid()))';
  execute 'alter policy loc_read on public.transfers using (' || format(see, 'from_location_id') || ' or ' || format(see, '(select p.location_id from public.parties p where p.id = party_id)') || ')';
  execute 'alter policy loc_read on public.indents using (' || format(see, 'to_location_id') || ' or ' || format(see, '(select p.location_id from public.parties p where p.id = party_id)') || ')';
  -- rules on role alone
  for r in select tablename, policyname, qual from pg_policies where schemaname = 'public' and cmd = 'SELECT' and policyname in ('staff_read','money_read') loop
    execute format('alter policy %I on public.%I using (%s)', r.policyname, r.tablename,
      case r.policyname when 'staff_read' then '(select public.is_staff())' else '(select public.my_role()) in (''owner'',''finance'',''admin'')' end);
  end loop;
end $$;

-- lines follow their document: whoever can read the document can read its lines
alter policy loc_read on sales_lines using (exists (select 1 from public.sales_orders o where o.id = order_id));
alter policy loc_read on stock_count_lines using (exists (select 1 from public.stock_counts c where c.id = count_id));
alter policy loc_read on receipt_lines using (exists (select 1 from public.receipts r where r.id = receipt_id));
alter policy loc_read on transfer_lines using (exists (select 1 from public.transfers t where t.id = transfer_id));
alter policy loc_read on purchase_bill_lines using (exists (select 1 from public.purchase_bills b where b.id = bill_id));
alter policy loc_read on purchase_order_lines using (exists (select 1 from public.purchase_orders p where p.id = po_id));
alter policy loc_read on bill_issues using (exists (select 1 from public.purchase_bills b where b.id = bill_id));
alter policy loc_read on bill_notes using (exists (select 1 from public.purchase_bills b where b.id = bill_id));
alter policy loc_read on claim_notes using (exists (select 1 from public.claims c where c.id = claim_id));

create index if not exists stock_count_lines_count on stock_count_lines (count_id);
create index if not exists sales_lines_order on sales_lines (order_id);

-- ######## migrations/0017_salaries.sql ########
-- Tharunam Ops: salaries, kept apart from the other expenses, and what a recipe costs.
-- One row per person per month per shop. The P&L takes what the person earned (days, week offs worked, overtime, extra),
-- not what was handed over: an advance is salary paid early, so it lowers the payment, never the cost.
-- Names and pay are read by the owner and the accountant only. Admins see each shop's total, in the P&L.

create table salaries (
  id uuid primary key default gen_random_uuid(),
  month date not null check (extract(day from month) = 1),
  location_id uuid not null references locations,
  emp_code text,
  name text not null check (trim(name) <> ''),
  monthly_p bigint not null check (monthly_p >= 0),                 -- the agreed salary for a full month
  month_days int not null check (month_days between 28 and 31),
  duty_hours numeric not null default 10 check (duty_hours > 0 and duty_hours <= 24),
  days numeric not null default 0 check (days between 0 and 31),    -- days present
  week_offs numeric not null default 0 check (week_offs between 0 and 6),  -- week offs worked, paid on top
  ot_hours numeric not null default 0 check (ot_hours >= 0),
  extra_p bigint not null default 0,                                -- anything agreed on top (or less)
  advance_p bigint not null default 0 check (advance_p >= 0),       -- already taken this month
  earned_p bigint generated always as (round(monthly_p * days / month_days)::bigint) stored,
  week_off_p bigint generated always as (round(monthly_p * week_offs / month_days)::bigint) stored,
  ot_p bigint generated always as (round(monthly_p * ot_hours / (month_days * duty_hours))::bigint) stored,
  net_p bigint generated always as (round(monthly_p * days / month_days)::bigint + round(monthly_p * week_offs / month_days)::bigint
    + round(monthly_p * ot_hours / (month_days * duty_hours))::bigint + extra_p) stored,
  payable_p bigint generated always as (round(monthly_p * days / month_days)::bigint + round(monthly_p * week_offs / month_days)::bigint
    + round(monthly_p * ot_hours / (month_days * duty_hours))::bigint + extra_p - advance_p) stored,
  status text not null default 'due' check (status in ('due','hold','paid','not_paid')),   -- not_paid = will not be paid, so not a cost
  paid_on date,
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  check ((status = 'paid') = (paid_on is not null))
);
create unique index salaries_one on salaries (month, location_id, lower(trim(name)), coalesce(emp_code, ''));

alter table salaries enable row level security;
revoke all on salaries from anon, authenticated;
grant select on salaries to authenticated;
create policy pay_read on salaries for select to authenticated using ((select public.my_role()) in ('owner','finance'));

-- every change is in the audit log, and the log keeps pay as private as the table does
create trigger audit after insert or update or delete on salaries for each row execute function audit_trg();
alter policy money_read on audit_log using ((select public.my_role()) in ('owner','finance') or ((select public.my_role()) = 'admin' and tbl <> 'salaries'));

-- Add or change one person's month. p: {id?, month, location_id, name, emp_code, monthly_p, duty_hours, days, week_offs, ot_hours, extra_p, advance_p, status, paid_on, note}
create or replace function save_salary(p jsonb) returns uuid language plpgsql security definer set search_path = public as $$
declare s salaries; rid uuid; m date; md int;
begin
  perform need_role('owner','finance');
  m := date_trunc('month', (p ->> 'month')::date)::date;
  md := extract(day from m + interval '1 month - 1 day');
  s := jsonb_populate_record(null::salaries, p - 'net_p' - 'payable_p' - 'earned_p' - 'week_off_p' - 'ot_p');
  if coalesce(trim(s.name), '') = '' then raise exception 'Give a name'; end if;
  if s.location_id is null then raise exception 'Pick the shop'; end if;
  if coalesce(s.monthly_p, 0) <= 0 then raise exception 'Give the monthly salary'; end if;
  if coalesce(s.days, 0) > md then raise exception 'That month has only % days', md; end if;
  if coalesce(s.extra_p, 0) <> 0 and coalesce(trim(s.note), '') = '' then raise exception 'Say what the extra amount is for'; end if;
  if s.id is null then
    insert into salaries (month, location_id, emp_code, name, monthly_p, month_days, duty_hours, days, week_offs, ot_hours, extra_p, advance_p, status, paid_on, note, created_by)
    values (m, s.location_id, nullif(trim(s.emp_code), ''), trim(s.name), s.monthly_p, md, coalesce(s.duty_hours, 10), coalesce(s.days, 0), coalesce(s.week_offs, 0),
            coalesce(s.ot_hours, 0), coalesce(s.extra_p, 0), coalesce(s.advance_p, 0), coalesce(s.status, 'due'),
            case when s.status = 'paid' then coalesce(s.paid_on, ist_business_date(now())) end, nullif(trim(s.note), ''), auth.uid())
    returning id into rid;
  else
    update salaries set location_id = s.location_id, emp_code = nullif(trim(s.emp_code), ''), name = trim(s.name), monthly_p = s.monthly_p, duty_hours = coalesce(s.duty_hours, 10),
           days = coalesce(s.days, 0), week_offs = coalesce(s.week_offs, 0), ot_hours = coalesce(s.ot_hours, 0), extra_p = coalesce(s.extra_p, 0), advance_p = coalesce(s.advance_p, 0),
           status = coalesce(s.status, 'due'), paid_on = case when s.status = 'paid' then coalesce(s.paid_on, ist_business_date(now())) end, note = nullif(trim(s.note), '')
     where id = s.id returning id into rid;
    if rid is null then raise exception 'Not found'; end if;
  end if;
  return rid;
exception when unique_violation then raise exception '% is already in this month for this shop', trim(s.name);
end $$;

create or replace function delete_salary(p_id uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance');
  if exists (select 1 from salaries where id = p_id and status = 'paid') then raise exception 'Already paid. Change it to due first'; end if;
  delete from salaries where id = p_id;
end $$;

-- Start a month from the one before: the same people at the same pay, with no days yet
create or replace function copy_salaries(p_from date, p_to date) returns int language plpgsql security definer set search_path = public as $$
declare m0 date := date_trunc('month', p_from)::date; m1 date := date_trunc('month', p_to)::date; n int;
begin
  perform need_role('owner','finance');
  insert into salaries (month, location_id, emp_code, name, monthly_p, month_days, duty_hours, created_by)
  select m1, location_id, emp_code, name, monthly_p, extract(day from m1 + interval '1 month - 1 day'), duty_hours, auth.uid()
    from salaries where month = m0 and status <> 'not_paid'
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Everyone still due in one shop was paid
create or replace function pay_salaries(p_month date, p_location uuid, p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance');
  if p_on is null or p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
  update salaries set status = 'paid', paid_on = p_on where month = date_trunc('month', p_month)::date and location_id = p_location and status = 'due' and days + week_offs > 0;
  get diagnostics n = row_count;
  return n;
end $$;

-- Each shop's salary cost for a month: totals only, for the P&L
create or replace function salary_cost(p_month date) returns table (location_id uuid, amount_p bigint)
language sql stable security definer set search_path = public as $$
  select s.location_id, sum(s.net_p)::bigint from salaries s
   where s.month = date_trunc('month', p_month)::date and s.status <> 'not_paid' and my_role() in ('owner','finance','admin')
   group by 1
$$;

-- The P&L, unchanged except that salaries come from here (plus any shared staff salary still entered under Expenses)
create or replace function pnl(p_month date)
returns table (location_id uuid, name text, zone text, brand text, site text, basis text,
               gross_p bigint, tax_p bigint, net_p bigint,
               food_p bigint, stock_change_p bigint, disposables_p bigint, consumables_p bigint, wastage_p bigint, staff_food_p bigint, godown_markup_p bigint,
               rent_p bigint, eb_p bigint, water_p bigint, cam_p bigint, salary_p bigint, petty_cash_p bigint, other_exp_p bigint, royalty_p bigint,
               profit_p bigint, food_pct numeric, margin_pct numeric)
language sql stable security invoker set search_path = public set jit = off as $$
  with m as (select date_trunc('month', p_month)::date m0, (date_trunc('month', p_month) + interval '1 month - 1 day')::date m1),
  shops as (select l.* from locations l where l.type = 'shop' and can_see_location(l.id)),
  ld as (select x.location_id, sum(gross_p) gross_p, sum(tax_p) tax_p, sum(net_p) net_p, sum(food_cost_p) food_p, sum(disposables_p) disp_p,
                sum(consumables_p) cons_p, sum(wastage_p) wastage_p, sum(staff_food_p) staff_p, sum(godown_markup_p) markup_p
           from location_day x, m where x.business_date between m.m0 and m.m1 group by 1),
  site_sales as (select s.site, sum(ld.net_p) net_p, count(*) n from shops s left join ld on ld.location_id = s.id where s.site is not null group by 1),
  -- full counts at both ends of the month turn "bought" into "used"
  stockv as (
    select s.id location_id,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown','opening') and c.business_date between m.m0 - 7 and m.m0)) open_v,
      (select sum(cp.qty * cost_p(cp.item_id, cp.business_date)) from count_points cp, m
        where cp.location_id = s.id and cp.business_date = (select max(c.business_date) from stock_counts c where c.location_id = s.id
              and c.kind in ('weekly_full','monthly_godown') and c.business_date between m.m1 - 7 and m.m1)) close_v
    from shops s),
  ex0 as (
    select s.id location_id, e.type,
      sum(case when e.location_id = s.id then e.amount_p
               when e.site = s.site and e.allocation = 'sales_share' then round(e.amount_p * coalesce(ld.net_p, 0)::numeric / nullif(ss.net_p, 0))
               when e.site = s.site then round(e.amount_p::numeric / nullif(ss.n, 0)) end)::bigint amt
      from shops s join expenses e on (e.location_id = s.id or e.site = s.site) and e.month = (select m0 from m)
      left join ld on ld.location_id = s.id left join site_sales ss on ss.site = s.site
     group by 1, 2),
  ex as (
    select u.location_id, u.type, sum(u.amt)::bigint amt
      from (select * from ex0 union all select c.location_id, 'salary', c.amount_p from m cross join lateral salary_cost(m.m0) c) u
     group by 1, 2)
  select s.id, s.name, z.name, b.name, s.site,
         case when sv.open_v is not null and sv.close_v is not null then 'counted' else 'receipts' end,
         coalesce(ld.gross_p, 0)::bigint, coalesce(ld.tax_p, 0)::bigint, coalesce(ld.net_p, 0)::bigint,
         coalesce(ld.food_p, 0)::bigint,
         coalesce(round(sv.open_v - sv.close_v), 0)::bigint,
         coalesce(ld.disp_p, 0)::bigint, coalesce(ld.cons_p, 0)::bigint, coalesce(ld.wastage_p, 0)::bigint, coalesce(ld.staff_p, 0)::bigint, coalesce(ld.markup_p, 0)::bigint,
         coalesce((select amt from ex where ex.location_id = s.id and type = 'rent'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'eb'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'water'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'cam'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'salary'), 0),
         coalesce((select amt from ex where ex.location_id = s.id and type = 'petty_cash'), 0),
         coalesce((select sum(amt) from ex where ex.location_id = s.id and type in ('gas','maintenance','other')), 0)::bigint,
         round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)::bigint,
         -- profit = net sales − everything consumed − expenses − royalty (godown markup is internal: shown, not deducted twice)
         (coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(round(sv.open_v - sv.close_v), 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0)
          - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - round(coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end))::bigint,
         round((coalesce(ld.food_p, 0) + coalesce(sv.open_v - sv.close_v, 0)) / nullif(ld.net_p, 0) * 100, 1),
         round((coalesce(ld.net_p, 0) - coalesce(ld.food_p, 0) - coalesce(sv.open_v - sv.close_v, 0) - coalesce(ld.disp_p, 0) - coalesce(ld.cons_p, 0)
          - coalesce(ld.staff_p, 0) - coalesce((select sum(amt) from ex where ex.location_id = s.id), 0)
          - coalesce(b.royalty_pct, 0) / 100 * case when b.royalty_basis = 'gross' then coalesce(ld.gross_p, 0) else coalesce(ld.net_p, 0) end)
          / nullif(ld.net_p, 0) * 100, 1)
    from shops s left join zones z on z.id = s.zone_id left join brands b on b.id = s.brand_id
    left join ld on ld.location_id = s.id left join stockv sv on sv.location_id = s.id
   order by z.name, s.site nulls last, s.name
$$;

-- What one sale of each menu item costs to make today, and which ingredients still have no price
create or replace function recipe_costs(p_brand uuid) returns table (menu_item_id uuid, cost_p bigint, lines int, unpriced text[], note text)
language sql stable security invoker set search_path = public as $$
  with d as (select ist_business_date(now()) today),
  cur as (select mi.id, r.note, r.id rid from d, menu_items mi
            join lateral (select r.id, r.note from recipes r where r.menu_item_id = mi.id and r.valid_from <= d.today order by r.valid_from desc, r.version desc limit 1) r on true
           where mi.brand_id = p_brand),
  x as (select cur.id, e.item_id, e.qty_base from d, cur cross join lateral recipe_explode(cur.id, d.today) e),
  c as (select i.id, i.name, public.cost_p(i.id, d.today) unit_p from d, items i where i.id in (select item_id from x))
  select cur.id, round(sum(x.qty_base * c.unit_p))::bigint, count(x.item_id)::int,
         coalesce(array_agg(c.name order by c.name) filter (where c.unit_p = 0), '{}'), cur.note
    from cur left join x on x.id = cur.id left join c on c.id = x.item_id group by cur.id, cur.note
$$;

do $$ declare f text; begin
  foreach f in array array['save_salary(jsonb)','delete_salary(uuid)','copy_salaries(date, date)','pay_salaries(date, uuid, date)','salary_cost(date)','recipe_costs(uuid)'] loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

-- ######## migrations/0018_pay_extra_only.sql ########
-- "Mark paid" covers everyone who earned something that month, also a person who only has overtime or an extra amount.
create or replace function pay_salaries(p_month date, p_location uuid, p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance');
  if p_on is null or p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
  update salaries set status = 'paid', paid_on = p_on where month = date_trunc('month', p_month)::date and location_id = p_location and status = 'due' and net_p > 0;
  get diagnostics n = row_count;
  return n;
end $$;

-- ######## migrations/0019_pay_one_person.sql ########
-- Mark chosen people paid (one, or several ticked), or put them back to "to pay" when it was a mistake.
-- p_on null = not paid after all. Someone on hold can be paid when picked by name; "will not be paid" cannot.
create or replace function mark_salaries(p_ids uuid[], p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int; want int; who text;
begin
  perform need_role('owner','finance');
  select count(distinct x) into want from unnest(p_ids) x;
  if coalesce(want, 0) = 0 then raise exception 'Pick at least one person'; end if;
  if p_on is null then
    update salaries set status = 'due', paid_on = null where id = any(p_ids) and status = 'paid';
  else
    if p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
    select name into who from salaries where id = any(p_ids) and (status = 'not_paid' or (status in ('due','hold') and net_p <= 0)) limit 1;
    if who is not null then raise exception '% has nothing to be paid this month', who; end if;
    update salaries set status = 'paid', paid_on = p_on where id = any(p_ids) and status in ('due','hold');
  end if;
  get diagnostics n = row_count;
  if n < want then raise exception 'Someone else changed this list. Close it and look again'; end if;
  return n;
end $$;
revoke all on function mark_salaries(uuid[], date) from public, anon;
grant execute on function mark_salaries(uuid[], date) to authenticated;

-- ######## migrations/0020_petpooja_day_report.sql ########
-- Petpooja's "Outlet-Item Wise Report (Row)": one file, one day, every outlet of a login.
-- One outlet can be one till selling for several of our shops (Avenue food court), so each category can go to its own shop.
-- category '' = the whole outlet. location_id null = leave it out on purpose. What was chosen is remembered for the next file.
create table petpooja_split (
  outlet text not null,        -- norm() of the name Petpooja uses
  category text not null,      -- norm() of the category, '' for the whole outlet
  location_id uuid references locations,
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (outlet, category)
);
alter table petpooja_split enable row level security;
revoke all on petpooja_split from public, anon, authenticated;
grant select on petpooja_split to authenticated;
create policy office_read on petpooja_split for select to authenticated using (public.my_role() in ('owner','admin','finance','data_entry'));

-- p_rows: [{outlet, category, item, qty, amount, discount, tax, total}] in rupees. p_split: [{outlet, category, location_id}], saved first.
-- The same outlet and day again replaces, it never adds.
create or replace function import_petpooja_day(p_date date, p_rows jsonb, p_split jsonb default '[]') returns jsonb
language plpgsql security definer set search_path = public as $$
declare r record; so uuid; who text; done jsonb := '[]';
begin
  perform need_role('owner','admin','finance','data_entry');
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
revoke all on function import_petpooja_day(date, jsonb, jsonb) from public, anon;
grant execute on function import_petpooja_day(date, jsonb, jsonb) to authenticated;

-- ######## migrations/0021_last_known_cost.sql ########
-- cost_p looked at bills of the last 60 days, then the price lists, then gave up with 0: an ingredient last bought 61 days ago
-- became free, and food cost and slippage went quiet. Now the last bill it was bought on is the final fallback. Nothing that had a cost changes.
create or replace function cost_p(p_item uuid, p_date date default current_date) returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(
    (select round(sum(l.amount_p)::numeric / nullif(sum(l.qty * l.factor), 0))::bigint
       from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
      where l.item_id = p_item and b.status in ('received','confirmed','history') and b.deleted_at is null
        and b.bill_date between p_date - 60 and p_date and l.qty > 0 and l.amount_p > 0),
    (select round(price_p / unit_factor(p_item, unit))::bigint from price_purchase
      where item_id = p_item and valid_from <= p_date order by (vendor_id is null), valid_from desc limit 1),
    (select round(price_p / (1 + coalesce(setting_num('godown_markup_pct'), 0) / 100))::bigint
       from price_transfer where item_id = p_item and party_id is null and valid_from <= p_date order by valid_from desc limit 1),
    (select round(l.amount_p::numeric / nullif(l.qty * l.factor, 0))::bigint
       from purchase_bill_lines l join purchase_bills b on b.id = l.bill_id
      where l.item_id = p_item and b.status in ('received','confirmed','history') and b.deleted_at is null
        and b.bill_date < p_date and l.qty > 0 and l.amount_p > 0 and l.factor > 0 order by b.bill_date desc, b.created_at desc limit 1),
    0)
$$;

-- ######## migrations/0022_petpooja_payments.sql ########
-- Petpooja's "All Restaurant Report: Day Wise": what each outlet took by cash, card, UPI and apps, a row per day.
-- Petpooja's day is midnight to midnight, ours ends at 5 am, and shops sell after midnight: these figures are right over a run of
-- days but not to the rupee on one night. So they fill the payment types and an approximate difference (about_p), never an alert.
create table petpooja_payments (
  outlet text not null,        -- norm() of the name Petpooja uses, as in petpooja_split
  business_date date not null, -- Petpooja's date
  outlet_name text not null,
  bills int not null default 0,
  total_p bigint not null, cash_p bigint not null default 0, card_p bigint not null default 0, upi_p bigint not null default 0,
  online_p bigint not null default 0, other_p bigint not null default 0,   -- other = unpaid, due and other
  updated_by uuid, updated_at timestamptz not null default now(),
  primary key (outlet, business_date)
);
alter table petpooja_payments enable row level security;
revoke all on petpooja_payments from public, anon, authenticated;
grant select on petpooja_payments to authenticated;
create policy office_read on petpooja_payments for select to authenticated using (public.my_role() in ('owner','admin','finance','data_entry'));

-- p_rows: [{outlet, date, bills, gross, discount, tax, total, cash, card, upi, online, other}] in rupees; the same day again replaces.
-- p_split: [{outlet, location_id}] for outlets not seen before; null = leave out. A till shared by several shops is split by the item report.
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
    upi_p = excluded.upi_p, online_p = excluded.online_p, other_p = excluded.other_p, updated_by = excluded.updated_by, updated_at = now();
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
revoke all on function import_petpooja_payments(jsonb, jsonb) from public, anon;
grant execute on function import_petpooja_payments(jsonb, jsonb) to authenticated;

-- The item report does not say how people paid. Its sales counted as "no cash sales", so any counted drawer looked over by all its cash.
-- Now the difference needs bills that say how they were paid. New: about_p (against the day-wise report) and pay_from.
create or replace view cash_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(total_p) total_p, count(*) orders, bool_or(payment_type is not null) typed,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'cash') cash_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'card') card_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'upi') upi_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'online') online_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'other') other_p
    from sales_orders where not cancelled group by 1, 2),
t as (select location_id, business_date, net_p + tax_p total_p from sales_day_totals x
       where not exists (select 1 from s where s.location_id = x.location_id and s.business_date = x.business_date)),
p as (select w.location_id, y.business_date, sum(y.cash_p) cash_p, sum(y.card_p) card_p, sum(y.upi_p) upi_p, sum(y.online_p) online_p, sum(y.other_p) other_p
        from petpooja_payments y join petpooja_split w on w.outlet = y.outlet and w.category = '' and w.location_id is not null
       where not exists (select 1 from s where s.location_id = w.location_id and s.business_date = y.business_date and s.typed) group by 1, 2),
k as (select location_id, business_date from s union select location_id, business_date from t union select location_id, business_date from cash_closings)
select k.location_id, k.business_date, coalesce(s.orders, 0)::bigint orders, coalesce(s.total_p, t.total_p, 0)::bigint total_p,
       coalesce(p.cash_p, s.cash_p, 0)::bigint cash_p, coalesce(p.card_p, s.card_p, 0)::bigint card_p, coalesce(p.upi_p, s.upi_p, 0)::bigint upi_p, coalesce(p.online_p, s.online_p, 0)::bigint online_p,
       coalesce(p.other_p, s.other_p, t.total_p, 0)::bigint other_p,
       c.id closing_id, c.cash_p counted_p, c.opening_p, c.kept_p, c.paid_out_p, c.paid_out_note, c.card_p counted_card_p, c.upi_p counted_upi_p,
       (c.cash_p - c.kept_p)::bigint to_bank_p,
       -- drawer = float + cash sales − paid out; anything else is over (+) or short (−). Unknown until bills say how they were paid.
       case when c.id is not null and s.typed then (c.cash_p + c.paid_out_p - c.opening_p - coalesce(s.cash_p, 0))::bigint end diff_p,
       case when c.id is not null and p.cash_p is not null then (c.cash_p + c.paid_out_p - c.opening_p - p.cash_p)::bigint end about_p,
       case when s.typed then 'bills' when p.cash_p is not null then 'day_report' end pay_from
  from k left join s on s.location_id = k.location_id and s.business_date = k.business_date
  left join t on t.location_id = k.location_id and t.business_date = k.business_date
  left join p on p.location_id = k.location_id and p.business_date = k.business_date
  left join cash_closings c on c.location_id = k.location_id and c.business_date = k.business_date;

-- a till shared by several shops: Petpooja has one cash figure for all of them, so it is held against all their counts together
create or replace view till_day with (security_invoker = true) as
select y.outlet, y.outlet_name, y.business_date, y.bills, y.total_p, y.cash_p, y.card_p, y.upi_p, y.online_p, y.other_p, w.shops, c.n counted_shops, c.p counted_p, (c.p - y.cash_p)::bigint about_p,
       coalesce((select sum(o.total_p) from sales_orders o where o.location_id = any (w.shops) and o.business_date = y.business_date and not o.cancelled), 0)::bigint sold_p  -- from the item report
  from petpooja_payments y
  join (select outlet, array_agg(distinct location_id) shops from petpooja_split where category <> '' and location_id is not null group by 1) w on w.outlet = y.outlet
  left join lateral (select count(*)::int n, sum(x.cash_p + x.paid_out_p - x.opening_p)::bigint p from cash_closings x
                      where x.location_id = any (w.shops) and x.business_date = y.business_date) c on true;
revoke all on till_day from anon, public;
grant select on till_day to authenticated;

-- ######## migrations/0023_petpooja_bills.sql ########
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

commit;
