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
