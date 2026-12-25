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

commit;
