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
