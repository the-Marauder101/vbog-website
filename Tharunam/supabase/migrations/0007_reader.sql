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
