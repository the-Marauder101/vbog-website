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
