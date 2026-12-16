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
