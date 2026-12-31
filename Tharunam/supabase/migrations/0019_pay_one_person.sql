-- Mark chosen people paid (one, or several ticked), or put them back to "to pay" when it was a mistake.
-- p_on null = not paid after all. Someone on hold can be paid when picked by name; "will not be paid" cannot.
create or replace function mark_salaries(p_ids uuid[], p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int; want int; who text;
begin
  perform need_role('owner','finance');
  select count(distinct x) into want from unnest(p_ids) x;
  if coalesce(want, 0) = 0 then raise exception 'Pick at least one person'; end if;
  if p_on is null then
    update salaries set status = 'due', paid_on = null where id = any(p_ids) and status = 'paid';
  else
    if p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
    select name into who from salaries where id = any(p_ids) and (status = 'not_paid' or (status in ('due','hold') and net_p <= 0)) limit 1;
    if who is not null then raise exception '% has nothing to be paid this month', who; end if;
    update salaries set status = 'paid', paid_on = p_on where id = any(p_ids) and status in ('due','hold');
  end if;
  get diagnostics n = row_count;
  if n < want then raise exception 'Someone else changed this list. Close it and look again'; end if;
  return n;
end $$;
revoke all on function mark_salaries(uuid[], date) from public, anon;
grant execute on function mark_salaries(uuid[], date) to authenticated;
