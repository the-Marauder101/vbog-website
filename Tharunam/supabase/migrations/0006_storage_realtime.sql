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
