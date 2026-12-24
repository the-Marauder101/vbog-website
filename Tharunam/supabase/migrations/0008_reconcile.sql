-- Tharunam Ops: after a bill is read.
--   1. Price and quantity checks against recent bills (a rise over two weeks, a cheaper vendor, an unusual quantity).
--   2. Every problem on a bill becomes a check to settle: fix our entry, accept, claim from the vendor, or write off.
--      Problems taken up with the vendor have an owner, a due date and notes, until settled.
--   3. A bill is reconciled when the shop has ticked what came and every check and claim on it is settled.
--   4. A vendor ledger: bills, payments, credit notes and settled claims with a running balance.
-- Runs once on a database that has 0001-0007. Nothing here changes a bill's figures.

-- ---------- rules (Set-up › Rules) ----------
insert into settings (key, value, note) values
  ('price_window_days', '14', 'Prices are compared with this vendor''s bills for the same item over this many days'),
  ('price_up_pct', '5', 'Flag a line priced this % above the vendor''s average for the item over the price window'),
  ('price_up_pct_produce', '25', 'The same for vegetables and fruit (category produce), whose prices move every day'),
  ('price_trend_pct', '5', 'Flag a rise that has lasted: this window''s prices this % above the window before'),
  ('price_trend_pct_produce', '20', 'The same for vegetables and fruit'),
  ('cheaper_elsewhere_pct', '10', 'Note a line when another vendor sold the same item this % cheaper in the price window'),
  ('qty_unusual_x', '3', 'Flag a line whose quantity is this many times this shop''s usual for the item'),
  ('followup_days', '3', 'A problem taken up with a vendor is due back this many days later')
on conflict (key) do nothing;

-- per item: overrides price_up_pct and price_trend_pct (say 30 for an item whose price swings)
alter table items add column if not exists price_tolerance_pct numeric check (price_tolerance_pct >= 0);

-- ---------- tables ----------
create table if not exists bill_issues (
  id uuid primary key default gen_random_uuid(),
  bill_id uuid not null references purchase_bills on delete cascade,
  code text not null,                          -- the flag: PRICE_UP, TOTAL_MISMATCH ...
  line_no int not null default 0,              -- 0 = the whole bill
  side text not null default 'ours' check (side in ('ours','vendor')),  -- fix our entry, or take it up with the vendor
  detail jsonb not null default '{}',
  amount_p bigint,                             -- money at stake, when it can be worked out
  status text not null default 'open' check (status in ('open','following','resolved')),
  outcome text check (outcome in ('fixed','accepted','claimed','written_off')),
  claim_id uuid references claims,
  owner_id uuid references profiles,
  due_on date,
  opened_at timestamptz not null default now(),
  resolved_by uuid, resolved_at timestamptz,
  unique (bill_id, code, line_no)
);
create index if not exists bill_issues_unsettled on bill_issues (bill_id) where status <> 'resolved';

create table if not exists bill_notes (
  id bigint generated always as identity primary key,
  bill_id uuid not null references purchase_bills on delete cascade,
  issue_id uuid references bill_issues on delete set null,
  kind text not null default 'note' check (kind in ('note','message','status')),
  note text not null,
  by_user uuid,
  at timestamptz not null default now()
);
create index if not exists bill_notes_bill on bill_notes (bill_id);

alter table purchase_bills add column if not exists reconciled_at timestamptz;
alter table purchase_bills add column if not exists reconciled_by uuid;

-- the bill a claim is about, also for claims on the whole bill (a wrong total has no line)
alter table claims add column if not exists bill_id uuid references purchase_bills;
update claims c set bill_id = l.bill_id from purchase_bill_lines l where l.id = c.bill_line_id and c.bill_id is null;
create or replace function claim_bill_trg() returns trigger language plpgsql as $$
begin
  if new.bill_id is null and new.bill_line_id is not null then
    select bill_id into new.bill_id from purchase_bill_lines where id = new.bill_line_id;
  end if;
  return new;
end $$;
drop trigger if exists claim_bill on claims;
create trigger claim_bill before insert or update of bill_line_id on claims for each row execute function claim_bill_trg();

-- ledger entries that are not bills or payments
create table if not exists vendor_entries (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  on_date date not null,
  kind text not null check (kind in ('opening','credit_note','debit_note','adjustment')),
  amount_p bigint not null check (amount_p <> 0),   -- + we owe more, − we owe less
  ref text,
  note text,
  claim_ids uuid[] not null default '{}',           -- claims this credit note settles
  created_by uuid, created_at timestamptz not null default now(),
  deleted_at timestamptz
);

do $$ declare t text; begin
  foreach t in array array['bill_issues','vendor_entries'] loop
    if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
    end if;
  end loop;
end $$;

-- ---------- 1. price and quantity checks ----------
-- Adds line flags PRICE_UP, CHEAPER_ELSEWHERE, QTY_UNUSUAL; returns them with their details. Prices are per base unit,
-- so 1 kg at ₹60 and 500 g at ₹32 compare. A price on the price list, or one the office accepted, is the new normal.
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

      tol := coalesce(r.price_tolerance_pct, case when r.category = 'produce' then setting_num('price_up_pct_produce') end, setting_num('price_up_pct'), 5);
      trend := coalesce(r.price_tolerance_pct, case when r.category = 'produce' then setting_num('price_trend_pct_produce') end, setting_num('price_trend_pct'), 5);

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

-- check_bill keeps its name for everything that calls it: the checks from 0002, then the price checks, then the
-- list of things to settle is brought up to date.
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'check_bill_core' and pronamespace = 'public'::regnamespace) then
    alter function check_bill(uuid) rename to check_bill_core;
  end if;
end $$;

create or replace function check_bill(p_bill uuid) returns text[] language plpgsql security definer set search_path = public as $$
declare f text[]; pf text[]; pd jsonb;
begin
  perform set_config('app.checking', 'on', true);
  f := check_bill_core(p_bill);
  select x.o_flags, x.o_detail into pf, pd from price_checks(p_bill) x;
  select coalesce(array_agg(distinct y order by y), '{}') into f from unnest(f || pf) y;
  update purchase_bills set flags = f, flag_detail = flag_detail || pd where id = p_bill;
  perform set_config('app.checking', '', true);
  perform sync_issues(p_bill);
  return f;
end $$;

-- ---------- 2. checks to settle ----------
create or replace function issue_side(p_code text, p_detail jsonb) returns text language sql immutable as $$
  select case
    when p_code in ('TOTAL_MISMATCH','PRICE_UP','ABOVE_PRICE_LIST','HAND_MARKED_SHORT','DUPLICATE','ENTITY_NOT_APPROVED','UNKNOWN_BUYER') then 'vendor'
    when p_code = 'RATE_DRIFT' and (p_detail ->> 'now')::numeric > (p_detail ->> 'was')::numeric then 'vendor'
    else 'ours' end
$$;

-- Brings bill_issues in line with the bill's flags: a new flag opens a check, a flag that has gone settles its
-- check as fixed. A check the office accepted, claimed or wrote off stays settled while its flag remains.
create or replace function sync_issues(p_bill uuid) returns void language plpgsql security definer set search_path = public as $$
declare b purchase_bills; cur jsonb;
begin
  select * into b from purchase_bills where id = p_bill;
  if not found or b.status = 'history' then return; end if;
  if b.status = 'void' or b.deleted_at is not null then
    update bill_issues set status = 'resolved', outcome = 'fixed', resolved_at = now(), resolved_by = auth.uid()
     where bill_id = p_bill and status <> 'resolved';
    return;
  end if;

  with line_flags as (
    select l.line_no, x code, b.flag_detail -> (x || ':' || l.line_no) d, l.qty, l.factor, l.rate_p, l.amount_p
      from purchase_bill_lines l cross join unnest(l.flags) x where l.bill_id = p_bill
  ), now_ as (
    select line_no, code, coalesce(d, '{}') d,
           case when code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') and d ? 'now' and d ? 'was'
                  then greatest(0, round(((d ->> 'now')::numeric - (d ->> 'was')::numeric) * qty * factor))::bigint
                when code = 'LINE_MATH' then abs(amount_p - round(qty * rate_p))::bigint
                when code in ('QTY_UNUSUAL','LIKELY_KEYING_ERROR') then amount_p end amt
      from line_flags where code <> 'CHEAPER_ELSEWHERE'
    union all
    select 0, x, coalesce(b.flag_detail -> x, '{}'),
           case x when 'TOTAL_MISMATCH' then abs((b.flag_detail -> x ->> 'diff')::bigint) when 'DUPLICATE' then b.printed_total_p end
      from unnest(b.flags) x where x not in (select code from line_flags) and x <> 'CHEAPER_ELSEWHERE'
  )
  select coalesce(jsonb_agg(jsonb_build_object('line_no', line_no, 'code', code, 'd', d, 'amt', amt)), '[]') into cur from now_;

  insert into bill_issues (bill_id, code, line_no, side, detail, amount_p, owner_id)
  select p_bill, c.code, c.line_no, issue_side(c.code, c.d), c.d, c.amt,
         case when issue_side(c.code, c.d) = 'vendor' then discrepancy_owner() end
    from jsonb_to_recordset(cur) c (line_no int, code text, d jsonb, amt bigint)
  on conflict (bill_id, code, line_no) do update set
    detail = excluded.detail, amount_p = excluded.amount_p, side = excluded.side,
    status = case when bill_issues.outcome = 'fixed' then 'open' else bill_issues.status end,
    opened_at = case when bill_issues.outcome = 'fixed' then now() else bill_issues.opened_at end,
    resolved_at = case when bill_issues.outcome = 'fixed' then null else bill_issues.resolved_at end,
    resolved_by = case when bill_issues.outcome = 'fixed' then null else bill_issues.resolved_by end,
    outcome = case when bill_issues.outcome = 'fixed' then null else bill_issues.outcome end;

  update bill_issues i set status = 'resolved', outcome = 'fixed', resolved_at = now(), resolved_by = auth.uid()
   where i.bill_id = p_bill and i.status <> 'resolved'
     and not exists (select 1 from jsonb_to_recordset(cur) c (line_no int, code text) where c.code = i.code and c.line_no = i.line_no);

  -- something new to settle on a reconciled bill opens it again
  if b.reconciled_at is not null and exists (select 1 from bill_issues where bill_id = p_bill and status <> 'resolved') then
    update purchase_bills set reconciled_at = null, reconciled_by = null where id = p_bill;
    insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Opened again: a new check after an edit', auth.uid());
  end if;
end $$;

-- confirming, voiding or a reader flag going away changes the bill outside check_bill
create or replace function bill_sync_trg() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if coalesce(current_setting('app.checking', true), '') <> 'on'
     and (old.flags is distinct from new.flags or old.status is distinct from new.status or old.deleted_at is distinct from new.deleted_at) then
    perform sync_issues(new.id);
  end if;
  return null;
end $$;
drop trigger if exists bill_sync on purchase_bills;
create trigger bill_sync after update on purchase_bills for each row execute function bill_sync_trg();

create or replace function add_bill_note(p_bill uuid, p_note text, p_issue uuid default null, p_kind text default 'note')
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  if p_kind not in ('note','message') then raise exception 'Unknown note kind'; end if;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user) values (p_bill, p_issue, p_kind, trim(p_note), auth.uid());
end $$;

-- take a problem up with the vendor: who follows it and by when
create or replace function follow_issue(p_issue uuid, p_owner uuid default null, p_due date default null, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i bill_issues;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  if i.status = 'resolved' then raise exception 'Already settled'; end if;
  update bill_issues set status = 'following', owner_id = coalesce(p_owner, owner_id, auth.uid()),
         due_on = coalesce(p_due, ist_business_date(now()) + coalesce(setting_num('followup_days'), 3)::int)
   where id = p_issue;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status', 'Taken up with the vendor' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- settle a check: accepted (it is right; for a price, optionally the new price list price), claimed from the
-- vendor (raises a claim that runs until credited), or written off (with a reason). Returns the claim, if any.
create or replace function resolve_issue(p_issue uuid, p_outcome text, p_note text default null, p_amount_p bigint default null,
                                         p_update_price boolean default false)
returns uuid language plpgsql security definer set search_path = public as $$
declare i bill_issues; b purchase_bills; l purchase_bill_lines; cid uuid; amt bigint;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  if i.status = 'resolved' then raise exception 'Already settled'; end if;
  if p_outcome not in ('accepted','claimed','written_off') then raise exception 'Choose accept, claim or write off'; end if;
  if p_outcome = 'written_off' and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason to write it off'; end if;
  select * into b from purchase_bills where id = i.bill_id;
  select * into l from purchase_bill_lines where bill_id = i.bill_id and line_no = i.line_no and i.line_no > 0;

  if p_outcome = 'claimed' then
    amt := coalesce(p_amount_p, i.amount_p);
    if coalesce(amt, 0) <= 0 then raise exception 'How much to claim?'; end if;
    if b.vendor_id is null then raise exception 'Set the vendor first'; end if;
    insert into claims (against, vendor_id, location_id, bill_id, bill_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by)
    values ('vendor', b.vendor_id, b.location_id, b.id, l.id, l.item_id, 0, amt,
            case when i.code in ('PRICE_UP','RATE_DRIFT','ABOVE_PRICE_LIST') then 'price_mismatch' else 'overbilled' end,
            nullif(trim(coalesce(p_note, '')), ''), coalesce(i.owner_id, discrepancy_owner()), auth.uid())
    returning id into cid;
  end if;

  if p_outcome = 'accepted' and p_update_price then
    perform need_role('owner','admin');
    if l.id is null or l.item_id is null or b.vendor_id is null or coalesce(l.rate_p, 0) <= 0 then
      raise exception 'This line has no item or price to put on the price list';
    end if;
    perform set_config('app.reason', 'accepted on bill ' || coalesce(b.bill_no, b.id::text), true);
    delete from price_purchase where vendor_id = b.vendor_id and item_id = l.item_id and unit = lower(trim(l.unit))
       and valid_from = coalesce(b.bill_date, ist_business_date(now()));
    insert into price_purchase (vendor_id, item_id, unit, price_p, valid_from, set_by, reason)
    values (b.vendor_id, l.item_id, lower(trim(l.unit)), l.rate_p, coalesce(b.bill_date, ist_business_date(now())), auth.uid(),
            'accepted on bill ' || coalesce(b.bill_no, b.id::text));
  end if;

  update bill_issues set status = 'resolved', outcome = p_outcome, claim_id = cid, resolved_by = auth.uid(), resolved_at = now()
   where id = p_issue;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status',
          case p_outcome when 'accepted' then 'Accepted' || case when p_update_price then ', price list updated' else '' end
                         when 'claimed' then 'Claimed ₹' || (amt / 100.0)::numeric(12,2) || ' from the vendor'
                         else 'Written off' end || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
  return cid;
end $$;

create or replace function reopen_issue(p_issue uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare i bill_issues;
begin
  perform need_role('owner','admin','finance','data_entry','discrepancy');
  select * into i from bill_issues where id = p_issue;
  if not found then raise exception 'No such check'; end if;
  update bill_issues set status = 'open', outcome = null, resolved_at = null, resolved_by = null where id = p_issue;
  update purchase_bills set reconciled_at = null, reconciled_by = null where id = i.bill_id;
  insert into bill_notes (bill_id, issue_id, kind, note, by_user)
  values (i.bill_id, p_issue, 'status', 'Opened again' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- ---------- 3. reconciliation ----------
create or replace view bill_recon with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.vendor_text, b.location_id, b.bill_no, b.bill_date, b.status, b.created_at, b.reconciled_at,
       coalesce(bt.total_p, b.printed_total_p)::bigint total_p,
       coalesce(i.open_n, 0)::int open_n, coalesce(i.following_n, 0)::int following_n, coalesce(i.overdue_n, 0)::int overdue_n,
       coalesce(i.vendor_n, 0)::int vendor_n, coalesce(i.at_stake_p, 0)::bigint at_stake_p, i.next_due,
       coalesce(c.claims_n, 0)::int claims_n, coalesce(c.claims_p, 0)::bigint claims_p,
       exists (select 1 from receipts r where r.bill_id = b.id) received,
       exists (select 1 from payments p where p.deleted_at is null and b.id = any (p.bill_ids)) paid,
       case when b.reconciled_at is not null then 'reconciled'
            when coalesce(i.open_n, 0) > 0 then 'open'
            when not exists (select 1 from receipts r where r.bill_id = b.id) then 'to_receive'
            when coalesce(i.following_n, 0) + coalesce(c.claims_n, 0) > 0 then 'following'
            else 'ready' end stage
  from purchase_bills b
  left join bill_totals bt on bt.bill_id = b.id
  left join (select bill_id, count(*) filter (where status = 'open') open_n, count(*) filter (where status = 'following') following_n,
                    count(*) filter (where status = 'following' and due_on < ist_business_date(now())) overdue_n,
                    count(*) filter (where status <> 'resolved' and side = 'vendor') vendor_n,
                    sum(amount_p) filter (where status <> 'resolved') at_stake_p, min(due_on) filter (where status = 'following') next_due
               from bill_issues group by bill_id) i on i.bill_id = b.id
  left join (select bill_id, count(*) claims_n, sum(value_p) claims_p from claims
              where status in ('open','sent') and bill_id is not null group by bill_id) c on c.bill_id = b.id
 where b.deleted_at is null and b.status not in ('void','history');

-- The shop has ticked what came, and every check and claim on the bill is settled: the bill is right, and ready
-- to pay. Confirms the bill too.
create or replace function reconcile_bill(p_bill uuid, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare b purchase_bills; n_i int; n_c int;
begin
  perform need_role('owner','admin','finance','data_entry');
  select * into b from purchase_bills where id = p_bill;
  if not found then raise exception 'No such bill'; end if;
  if b.status in ('history','void') then raise exception 'Only current bills are reconciled'; end if;
  if b.reconciled_at is not null then return; end if;
  if not exists (select 1 from receipts where bill_id = p_bill) then raise exception 'The shop has not ticked what came yet'; end if;
  if b.status <> 'confirmed' then perform confirm_bill(p_bill, p_note); end if;
  select count(*) into n_i from bill_issues where bill_id = p_bill and status <> 'resolved';
  select count(*) into n_c from claims where bill_id = p_bill and status in ('open','sent');
  if n_i + n_c > 0 then raise exception 'Settle these first: % check(s), % claim(s)', n_i, n_c; end if;
  update purchase_bills set reconciled_at = now(), reconciled_by = auth.uid() where id = p_bill;
  insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Reconciled' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

create or replace function unreconcile_bill(p_bill uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  update purchase_bills set reconciled_at = null, reconciled_by = null where id = p_bill;
  insert into bill_notes (bill_id, kind, note, by_user) values (p_bill, 'status', 'Opened again: ' || trim(p_reason), auth.uid());
end $$;

-- ---------- 4. vendor ledger ----------
-- + is what we owe. A bill counts once the shop has received it; a claim counts once it is credited (unless a
-- credit note entry already covers it); a payment's deducted claims count as those claims.
create or replace view vendor_ledger_rows with (security_invoker = true) as
select vendor_id, bill_date on_date, 1 ord, 'bill'::text kind, bill_id ref_id, bill_no ref, total_p::bigint amount_p, null::text note
  from bill_totals
union all
select vendor_id, paid_on, 3, 'payment', id, nullif(concat_ws(' ', upper(mode), reference), ''), -amount_p, note
  from payments where deleted_at is null
union all
select vendor_id, on_date, case kind when 'opening' then 0 else 2 end, kind, id, ref, amount_p, note
  from vendor_entries where deleted_at is null
union all
select c.vendor_id, (c.resolved_at at time zone 'Asia/Kolkata')::date, 2, 'claim', c.id, c.credit_note_ref, -c.value_p, c.reason
  from claims c join vendors v on v.id = c.vendor_id
 where c.against = 'vendor' and c.status = 'credited' and not v.is_internal
   and not exists (select 1 from vendor_entries e where e.deleted_at is null and c.id = any (e.claim_ids));

create or replace function vendor_ledger(p_vendor uuid)
returns table (on_date date, kind text, ref_id uuid, ref text, amount_p bigint, balance_p bigint, note text, stage text, paid boolean, seq bigint)
language sql stable security invoker set search_path = public as $$
  select r.on_date, r.kind, r.ref_id, r.ref, r.amount_p,
         (sum(r.amount_p) over (order by r.on_date nulls first, r.ord, r.ref_id rows unbounded preceding))::bigint,
         r.note, br.stage, br.paid, row_number() over (order by r.on_date nulls first, r.ord, r.ref_id)
    from vendor_ledger_rows r left join bill_recon br on r.kind = 'bill' and br.bill_id = r.ref_id
   where r.vendor_id = p_vendor
   order by r.on_date nulls first, r.ord, r.ref_id
$$;

create or replace function add_vendor_entry(p_vendor uuid, p_kind text, p_amount_p bigint, p_on date, p_ref text default null,
                                            p_note text default null, p_claims uuid[] default '{}')
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; amt bigint;
begin
  perform need_role('owner','finance','admin');
  if coalesce(p_amount_p, 0) = 0 then raise exception 'Give an amount'; end if;
  if p_kind = 'adjustment' and coalesce(trim(p_note), '') = '' then raise exception 'Give a reason for the adjustment'; end if;
  amt := case p_kind when 'credit_note' then -abs(p_amount_p) when 'debit_note' then abs(p_amount_p) else p_amount_p end;
  perform set_config('app.reason', coalesce(p_note, p_kind), true);
  insert into vendor_entries (vendor_id, on_date, kind, amount_p, ref, note, claim_ids, created_by)
  values (p_vendor, p_on, p_kind, amt, nullif(trim(coalesce(p_ref, '')), ''), nullif(trim(coalesce(p_note, '')), ''), coalesce(p_claims, '{}'), auth.uid())
  returning id into id_;
  update claims set status = 'credited', credit_note_ref = coalesce(nullif(trim(coalesce(p_ref, '')), ''), credit_note_ref, 'credit note'),
                    resolved_by = auth.uid(), resolved_at = now()
   where id = any (coalesce(p_claims, '{}')) and vendor_id = p_vendor and status in ('open','sent');
  return id_;
end $$;

create or replace function remove_vendor_entry(p_entry uuid, p_reason text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', p_reason, true);
  update vendor_entries set deleted_at = now() where id = p_entry;
end $$;

-- dues and statements from the ledger, so credit notes and settled claims count
create or replace view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(lg.plus_p, 0) billed_p,
       coalesce(lg.minus_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) balance_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due
  from vendors v
  left join (select vendor_id, sum(amount_p) filter (where amount_p > 0) plus_p, -sum(amount_p) filter (where amount_p < 0) minus_p
               from vendor_ledger_rows group by 1) lg on lg.vendor_id = v.id
  left join (select vendor_id, sum(total_p) filter (where due_date < current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) overdue_p,
                    sum(total_p) filter (where due_date between current_date and current_date + 7 and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) due_7d_p,
                    min(bill_date) filter (where not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) oldest_unpaid,
                    min(due_date) filter (where due_date >= current_date and not exists (select 1 from payments p where bill_id = any (p.bill_ids) and p.deleted_at is null)) next_due
               from bill_totals group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

create or replace view statement_check with (security_invoker = true) as
select s.id, s.vendor_id, v.name vendor, s.account, s.as_of, s.closing_p stated_p,
       coalesce((select sum(r.amount_p) from vendor_ledger_rows r where r.vendor_id = s.vendor_id and r.on_date <= s.as_of), 0) ours_p,
       s.source
  from vendor_statements s join vendors v on v.id = s.vendor_id;

-- ---------- prices going up ----------
-- per vendor and item: this window's average against the window before, per base unit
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
         g.now_ > g.was * (1 + coalesce(g.tol, case when g.category = 'produce' then setting_num('price_trend_pct_produce') end,
                                         setting_num('price_trend_pct'), 5) / 100)
    from g where g.now_ > g.was and g.was > 0
   order by 10 desc, 6 desc
$$;

-- ---------- a pack size nobody entered: use what earlier bills of the same item and unit used ----------
create or replace function unit_factor(p_item uuid, p_unit text) returns numeric language sql stable set search_path = public as $$
  select coalesce(
    (select factor from unit_conversions where item_id = p_item and unit = lower(trim(coalesce(p_unit, '')))),
    (select l.factor from purchase_bill_lines l
      where l.item_id = p_item and lower(trim(l.unit)) = lower(trim(coalesce(p_unit, ''))) and trim(coalesce(p_unit, '')) <> '' and l.factor <> 1
      group by l.factor order by count(*) desc limit 1),
    1)
$$;

-- ---------- owner board: follow-ups and price rises join the alerts ----------
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'alerts_base' and pronamespace = 'public'::regnamespace) then
    alter function alerts(date) rename to alerts_base;
  end if;
end $$;

create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select * from alerts_base(p_date) a where a.kind <> 'bill_flagged'
    union all
    select 1, 'followup_overdue', r.location_id,
           coalesce(v.name, r.vendor_text, 'Bill') || ' ' || coalesce(r.bill_no, '') || ': the vendor was to answer by ' || to_char(r.next_due, 'DD Mon'),
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id where r.overdue_n > 0
    union all
    select 2, 'bill_problem', r.location_id,
           coalesce(v.name, r.vendor_text, 'Bill') || ' ' || coalesce(r.bill_no, '') || ': ' || r.open_n || ' check(s) to settle'
             || case when r.at_stake_p > 0 then ', ₹' || round(r.at_stake_p / 100.0) || ' at stake' else '' end,
           r.bill_id::text
      from bill_recon r left join vendors v on v.id = r.vendor_id
     where r.open_n > 0 and r.created_at < now() - interval '1 day'
    union all
    select 3, 'price_up', null, count(*) || ' item price(s) went up over the last two weeks', null
      from price_rises(p_date) x where x.over having count(*) > 0
  ) z order by 1, 2
$$;

-- ---------- access ----------
alter table bill_issues enable row level security;
alter table bill_notes enable row level security;
alter table vendor_entries enable row level security;
drop policy if exists loc_read on bill_issues;
create policy loc_read on bill_issues for select to authenticated using (exists (select 1 from purchase_bills b where b.id = bill_id
  and (public.can_see_location(b.location_id) or (b.location_id is null and public.sees_all()))));
drop policy if exists loc_read on bill_notes;
create policy loc_read on bill_notes for select to authenticated using (exists (select 1 from purchase_bills b where b.id = bill_id
  and (public.can_see_location(b.location_id) or (b.location_id is null and public.sees_all()))));
drop policy if exists money_read on vendor_entries;
create policy money_read on vendor_entries for select to authenticated using (public.my_role() in ('owner','finance','admin'));

revoke all on bill_issues, bill_notes, vendor_entries, bill_recon, vendor_ledger_rows from anon, public;
grant select on bill_issues, bill_notes, vendor_entries, bill_recon, vendor_ledger_rows to authenticated;
revoke all on function price_checks(uuid), check_bill_core(uuid), sync_issues(uuid), issue_side(text, jsonb), bill_sync_trg(),
  claim_bill_trg(), alerts_base(date) from public, anon, authenticated;
revoke all on function check_bill(uuid), add_bill_note(uuid, text, uuid, text), follow_issue(uuid, uuid, date, text),
  resolve_issue(uuid, text, text, bigint, boolean), reopen_issue(uuid, text), reconcile_bill(uuid, text), unreconcile_bill(uuid, text),
  vendor_ledger(uuid), add_vendor_entry(uuid, text, bigint, date, text, text, uuid[]), remove_vendor_entry(uuid, text),
  price_rises(date), alerts(date) from public, anon;
grant execute on function check_bill(uuid), add_bill_note(uuid, text, uuid, text), follow_issue(uuid, uuid, date, text),
  resolve_issue(uuid, text, text, bigint, boolean), reopen_issue(uuid, text), reconcile_bill(uuid, text), unreconcile_bill(uuid, text),
  vendor_ledger(uuid), add_vendor_entry(uuid, text, bigint, date, text, text, uuid[]), remove_vendor_entry(uuid, text),
  price_rises(date), alerts(date), alerts_base(date) to authenticated;

-- the reports run without JIT, like the others (0004)
alter function price_rises(date) set jit = off;
alter function alerts(date) set jit = off;
alter function vendor_ledger(uuid) set jit = off;

-- bring every current bill up to date (history bills are not checked again)
select count(check_bill(id)) from purchase_bills where status not in ('history','void') and deleted_at is null;
