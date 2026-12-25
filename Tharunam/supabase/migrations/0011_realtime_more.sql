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
