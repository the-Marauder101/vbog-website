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
