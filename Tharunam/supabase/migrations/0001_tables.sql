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
