-- "Mark paid" covers everyone who earned something that month, also a person who only has overtime or an extra amount.
create or replace function pay_salaries(p_month date, p_location uuid, p_on date) returns int language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance');
  if p_on is null or p_on > ist_business_date(now()) then raise exception 'Give the day it was paid'; end if;
  update salaries set status = 'paid', paid_on = p_on where month = date_trunc('month', p_month)::date and location_id = p_location and status = 'due' and net_p > 0;
  get diagnostics n = row_count;
  return n;
end $$;
