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
