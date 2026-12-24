-- Tharunam Ops 0009: owner-board lines name a bill properly even before its vendor or number is known
-- ("Vethaa Foods 90101 of 24 Dec", "A bill of 21 Dec"). Run after 0008.

create or replace function bill_name(p_vendor text, p_vendor_text text, p_no text, p_date date) returns text
language sql immutable set search_path = public as $$
  select concat_ws(' ', coalesce(nullif(trim(p_vendor), ''), nullif(trim(p_vendor_text), ''), 'A bill'),
                   nullif(trim(coalesce(p_no, '')), ''), 'of ' || to_char(p_date, 'DD Mon'))
$$;

create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select * from alerts_base(p_date) a where a.kind <> 'bill_flagged'
    union all
    select 1, 'followup_overdue', r.location_id,
           bill_name(v.name, r.vendor_text, r.bill_no, r.bill_date) || ': the vendor was to answer by ' || to_char(r.next_due, 'DD Mon'),
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id where r.overdue_n > 0
    union all
    select 2, 'bill_problem', r.location_id,
           bill_name(v.name, r.vendor_text, r.bill_no, r.bill_date) || ': ' || r.open_n || ' check(s) to settle'
             || case when r.at_stake_p > 0 then ', ₹' || round(r.at_stake_p / 100.0) || ' at stake' else '' end,
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id
     where r.open_n > 0 and r.created_at < now() - interval '1 day'
    union all
    select 3, 'price_up', null, count(*) || ' item price(s) went up over the last two weeks', null
      from price_rises(p_date) x where x.over having count(*) > 0
  ) z order by 1, 2
$$;

revoke all on function bill_name(text, text, text, date) from public, anon;
grant execute on function bill_name(text, text, text, date) to authenticated;
alter function alerts(date) set jit = off;
