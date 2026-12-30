-- Tharunam Ops 0013: the accountant's side. Run after 0012.
--   1. the paper bill: ticked when the accountant has it in hand to file
--   2. a payment waits for approval when a bill's paper has not come, its delivery note is flagged or denied, money is
--      paid beyond the bills chosen while others are held, or it is above the owner's limit. An owner or admin can
--      authorise it with a reason (above the limit: only an owner)
--   3. payments are split over their bills, oldest first, so a part payment leaves the rest due

insert into settings (key, value, note) values
  ('paper_days', '3', 'Paper bill: remind the office when the accountant has not received it after this many days'),
  ('payment_approval_over_p', '5000000', 'Vendor payments above this (in paise, per vendor per day) need an owner''s approval'),
  ('po_approval_over_p', '2500000', 'Purchase orders above this (in paise) need an owner''s approval')
on conflict (key) do nothing;

-- ---------- 1. paper bills ----------
alter table purchase_bills add column if not exists paper_at timestamptz;     -- the accountant has the paper bill
alter table purchase_bills add column if not exists paper_by uuid;
alter table purchase_bills add column if not exists paper_note text;          -- file or folder

create or replace function set_paper(p_bills uuid[], p_got boolean, p_note text default null) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  perform need_role('owner','finance','admin');
  if not p_got then
    if coalesce(trim(p_note), '') = '' then raise exception 'Why is the paper bill not here after all?'; end if;
    perform set_config('app.reason', trim(p_note), true);
  end if;
  update purchase_bills set paper_at = case when p_got then now() end, paper_by = case when p_got then auth.uid() end,
         paper_note = case when p_got then nullif(trim(coalesce(p_note, '')), '') end
   where id = any (p_bills) and status not in ('history','void') and deleted_at is null and (paper_at is not null) is distinct from p_got;
  get diagnostics n = row_count;
  return n;
end $$;

-- ---------- 3. what is paid on each bill ----------
create table if not exists payment_bills (
  payment_id uuid not null references payments on delete cascade,
  bill_id uuid not null references purchase_bills,
  amount_p bigint not null check (amount_p > 0),
  primary key (payment_id, bill_id)
);
create index if not exists payment_bills_bill on payment_bills (bill_id);

-- due = the bill, less claims credited on it, less money paid on it. A claim netted off in a payment for other bills
-- counts there instead.
create or replace view bill_due with (security_invoker = true) as
select t.bill_id, t.vendor_id, t.location_id, t.bill_date, t.bill_no, t.due_date, t.total_p::bigint total_p,
       coalesce(p.paid_p, 0)::bigint paid_p, greatest(0, t.total_p - coalesce(c.credit_p, 0) - coalesce(p.paid_p, 0))::bigint due_p,
       t.total_p - coalesce(c.credit_p, 0) - coalesce(p.paid_p, 0) < 100 paid, coalesce(c.credit_p, 0)::bigint credit_p
  from bill_totals t
  left join (select pb.bill_id, sum(pb.amount_p) paid_p from payment_bills pb join payments y on y.id = pb.payment_id
              where y.deleted_at is null group by pb.bill_id) p on p.bill_id = t.bill_id
  left join (select c.bill_id, sum(c.value_p) credit_p from claims c
              where c.against = 'vendor' and c.status = 'credited' and c.bill_id is not null
                and not exists (select 1 from payments y where y.deleted_at is null and c.id = any (y.claim_ids) and not c.bill_id = any (y.bill_ids))
              group by c.bill_id) c on c.bill_id = t.bill_id;

-- splits a payment over its bills, oldest first, with the claims of other bills it nets off
create or replace function split_payment(p_payment uuid) returns void language plpgsql security definer set search_path = public as $$
declare y payments; left_ bigint; r record; a bigint;
begin
  select * into y from payments where id = p_payment;
  delete from payment_bills where payment_id = p_payment;
  left_ := y.amount_p + coalesce((select sum(value_p) from claims where id = any (y.claim_ids) and (bill_id is null or not bill_id = any (y.bill_ids))), 0);
  for r in select d.bill_id, d.due_p from bill_due d where d.bill_id = any (y.bill_ids) and d.due_p > 0 order by d.bill_date nulls last, d.bill_no loop
    exit when left_ <= 0;
    a := least(left_, r.due_p);
    insert into payment_bills values (p_payment, r.bill_id, a);
    left_ := left_ - a;
  end loop;
end $$;
select count(split_payment(id)) from (select id from payments where deleted_at is null and not exists (select 1 from payment_bills b where b.payment_id = payments.id)
                                       order by paid_on, created_at) x;

-- ---------- 2. holds and approval ----------
alter table payments add column if not exists request_id uuid;
alter table payments add column if not exists authorised_by uuid;
alter table payments add column if not exists authorised_note text;

create table if not exists payment_requests (
  id uuid primary key default gen_random_uuid(),
  vendor_id uuid not null references vendors,
  amount_p bigint not null check (amount_p > 0),
  paid_on date not null,
  mode text not null,
  reference text,
  note text,
  bill_ids uuid[] not null default '{}',
  claim_ids uuid[] not null default '{}',
  reasons text[] not null default '{}',               -- why it needs approval: NO_PAPER, DELIVERY, ON_ACCOUNT, OVER_LIMIT
  status text not null default 'waiting' check (status in ('waiting','approved','refused','paid','cancelled')),
  created_by uuid, created_at timestamptz not null default now(),
  decided_by uuid, decided_at timestamptz, decide_note text,
  payment_id uuid references payments
);
create index if not exists payment_requests_open on payment_requests (status) where status in ('waiting','approved');
drop trigger if exists audit on payment_requests;
create trigger audit after insert or update or delete on payment_requests for each row execute function audit_trg();

-- why a bill must not be paid yet
create or replace function bill_holds(p_bill uuid) returns text[] language sql stable security definer set search_path = public as $$
  select array_remove(array[
    case when b.paper_at is null then 'NO_PAPER' end,
    case when exists (select 1 from receipts r where r.bill_id = b.id and r.review in ('flagged','denied')) then 'DELIVERY' end], null)
    from purchase_bills b where b.id = p_bill
$$;

create or replace function payment_reasons(p_vendor uuid, p_amount_p bigint, p_on date, p_bills uuid[], p_claims uuid[]) returns text[]
language plpgsql stable security definer set search_path = public as $$
declare f text[]; chosen bigint; lim numeric := setting_num('payment_approval_over_p');
begin
  select coalesce(array_agg(distinct h), '{}') into f from unnest(coalesce(p_bills, '{}')) x cross join lateral unnest(bill_holds(x)) h;
  select coalesce(sum(due_p), 0) into chosen from bill_due where bill_id = any (coalesce(p_bills, '{}'));
  chosen := chosen - coalesce((select sum(value_p) from claims where id = any (coalesce(p_claims, '{}')) and status in ('open','sent')), 0);
  -- money beyond the bills chosen, while other bills of this vendor are held
  if p_amount_p > greatest(chosen, 0) + 100
     and exists (select 1 from bill_due d where d.vendor_id = p_vendor and not d.paid and not (d.bill_id = any (coalesce(p_bills, '{}'))) and cardinality(bill_holds(d.bill_id)) > 0) then
    f := f || 'ON_ACCOUNT'::text;
  end if;
  if lim > 0 and p_amount_p + coalesce((select sum(amount_p) from payments where vendor_id = p_vendor and paid_on = p_on and deleted_at is null), 0) > lim then
    f := f || 'OVER_LIMIT'::text;
  end if;
  return f;
end $$;

create or replace function insert_payment(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text, p_bills uuid[], p_claims uuid[],
                                          p_note text, p_request uuid, p_by uuid, p_why text)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much was paid?'; end if;
  if exists (select 1 from unnest(coalesce(p_bills, '{}')) x where not exists (select 1 from bill_due d where d.bill_id = x and d.vendor_id = p_vendor)) then
    raise exception 'A chosen bill is not this vendor''s, or was not received yet';
  end if;
  if exists (select 1 from bill_due where bill_id = any (coalesce(p_bills, '{}')) and paid) then raise exception 'A chosen bill is already paid'; end if;
  insert into payments (vendor_id, amount_p, paid_on, mode, reference, note, bill_ids, claim_ids, created_by, request_id, authorised_by, authorised_note)
  values (p_vendor, p_amount_p, p_on, p_mode, nullif(trim(coalesce(p_ref, '')), ''), p_note, coalesce(p_bills, '{}'), coalesce(p_claims, '{}'), auth.uid(), p_request, p_by, p_why)
  returning id into id_;
  update claims set status = 'credited', credit_note_ref = coalesce(credit_note_ref, 'deducted in payment ' || coalesce(nullif(trim(coalesce(p_ref, '')), ''), id_::text)),
                    resolved_by = auth.uid(), resolved_at = now()
   where id = any (coalesce(p_claims, '{}')) and vendor_id = p_vendor and status in ('open','sent');
  perform split_payment(id_);
  return id_;
end $$;

-- Records the payment, or asks for approval when something holds it. p_override: the reason an owner or admin gives to pay anyway.
create or replace function pay_vendor(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text,
                                      p_bills uuid[], p_claims uuid[], p_note text default null, p_override text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare f text[]; held text[]; id_ uuid; role_ text := my_role(); why text := nullif(trim(coalesce(p_override, '')), '');
begin
  perform need_role('owner','finance','admin');
  f := payment_reasons(p_vendor, p_amount_p, p_on, p_bills, p_claims);
  held := case when role_ = 'owner' then array_remove(f, 'OVER_LIMIT') else f end;
  if held = '{}' or (why is not null and (role_ = 'owner' or (role_ = 'admin' and not 'OVER_LIMIT' = any (f)))) then
    id_ := insert_payment(p_vendor, p_amount_p, p_on, p_mode, p_ref, p_bills, p_claims, p_note, null,
                          case when f <> '{}' then auth.uid() end, case when f <> '{}' then why end);
    return jsonb_build_object('status', 'paid', 'payment_id', id_, 'reasons', to_jsonb(f));
  end if;
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much is to be paid?'; end if;
  insert into payment_requests (vendor_id, amount_p, paid_on, mode, reference, note, bill_ids, claim_ids, reasons, created_by)
  values (p_vendor, p_amount_p, p_on, p_mode, nullif(trim(coalesce(p_ref, '')), ''), p_note, coalesce(p_bills, '{}'), coalesce(p_claims, '{}'), f, auth.uid())
  returning id into id_;
  return jsonb_build_object('status', 'waiting', 'request_id', id_, 'reasons', to_jsonb(f));
end $$;

-- the older call: records only what needs no approval
create or replace function record_payment(p_vendor uuid, p_amount_p bigint, p_on date, p_mode text, p_ref text,
                                          p_bills uuid[], p_claims uuid[], p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := pay_vendor(p_vendor, p_amount_p, p_on, p_mode, p_ref, p_bills, p_claims, p_note, null);
  if x ->> 'status' <> 'paid' then raise exception 'This payment needs approval (%). Update the app and try again', x ->> 'reasons'; end if;
  return (x ->> 'payment_id')::uuid;
end $$;

create or replace function decide_payment(p_request uuid, p_approve boolean, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r payment_requests;
begin
  perform need_role('owner','admin');
  select * into r from payment_requests where id = p_request for update;
  if not found then raise exception 'No such request'; end if;
  if r.status <> 'waiting' then raise exception 'Already decided'; end if;
  if p_approve and 'OVER_LIMIT' = any (r.reasons) and my_role() <> 'owner' then raise exception 'Above the limit: only an owner can approve this'; end if;
  if coalesce(trim(p_note), '') = '' and (not p_approve or r.reasons <> array['OVER_LIMIT']) then raise exception 'Give a reason'; end if;
  update payment_requests set status = case when p_approve then 'approved' else 'refused' end, decided_by = auth.uid(), decided_at = now(),
         decide_note = nullif(trim(coalesce(p_note, '')), '') where id = r.id;
end $$;

-- the money has gone out: an approved request, or one whose holds have cleared since, becomes a payment
create or replace function pay_request(p_request uuid, p_on date, p_mode text, p_ref text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare r payment_requests; id_ uuid; now_ text[];
begin
  perform need_role('owner','finance','admin');
  select * into r from payment_requests where id = p_request for update;
  if not found then raise exception 'No such request'; end if;
  if r.status not in ('waiting','approved') then raise exception 'This request is %', r.status; end if;
  now_ := payment_reasons(r.vendor_id, r.amount_p, p_on, r.bill_ids, r.claim_ids);
  if r.status = 'waiting' and now_ <> '{}' then raise exception 'Still waiting for approval'; end if;
  if r.status = 'approved' and not now_ <@ r.reasons then raise exception 'Something new holds this payment (%). Ask again', array_to_string(now_, ', '); end if;
  id_ := insert_payment(r.vendor_id, r.amount_p, p_on, p_mode, p_ref, r.bill_ids, r.claim_ids, r.note, r.id, r.decided_by, r.decide_note);
  update payment_requests set status = 'paid', payment_id = id_, reference = nullif(trim(coalesce(p_ref, '')), ''), mode = p_mode, paid_on = p_on where id = r.id;
  return id_;
end $$;

create or replace function cancel_payment_request(p_request uuid) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','finance','admin');
  update payment_requests set status = 'cancelled' where id = p_request and status in ('waiting','approved');
  if not found then raise exception 'This request is already closed'; end if;
end $$;

-- entered by mistake: the bills are due again and the claims it settled are open again
create or replace function remove_payment(p_payment uuid, p_reason text) returns void language plpgsql security definer set search_path = public as $$
declare y payments;
begin
  perform need_role('owner','admin');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
  perform set_config('app.reason', trim(p_reason), true);
  update payments set deleted_at = now() where id = p_payment and deleted_at is null returning * into y;
  if not found then raise exception 'No such payment'; end if;
  update claims set status = 'sent', resolved_by = null, resolved_at = null,
         credit_note_ref = case when credit_note_ref like 'deducted in payment%' then null else credit_note_ref end
   where id = any (y.claim_ids) and status = 'credited';
  update payment_requests set status = 'cancelled' where payment_id = y.id;
end $$;

-- ---------- lists that show paid, now by amount ----------
create or replace view bill_recon with (security_invoker = true) as
select b.id bill_id, b.vendor_id, b.vendor_text, b.location_id, b.bill_no, b.bill_date, b.status, b.created_at, b.reconciled_at,
       coalesce(bt.total_p, b.printed_total_p)::bigint total_p,
       coalesce(i.open_n, 0)::int open_n, coalesce(i.following_n, 0)::int following_n, coalesce(i.overdue_n, 0)::int overdue_n,
       coalesce(i.vendor_n, 0)::int vendor_n, coalesce(i.at_stake_p, 0)::bigint at_stake_p, i.next_due,
       coalesce(c.claims_n, 0)::int claims_n, coalesce(c.claims_p, 0)::bigint claims_p,
       rc.id is not null received,
       coalesce(bt.paid, false) paid,
       case when b.reconciled_at is not null then 'reconciled'
            when coalesce(i.open_n, 0) > 0 then 'open'
            when rc.id is null then 'to_receive'
            when coalesce(i.following_n, 0) + coalesce(c.claims_n, 0) > 0 then 'following'
            else 'ready' end stage,
       b.paper_at, b.paper_note, bt.due_date, coalesce(bt.paid_p, 0)::bigint paid_p, coalesce(bt.due_p, 0)::bigint due_p,
       rc.id receipt_id, rc.note_no, rc.review
  from purchase_bills b
  left join bill_due bt on bt.bill_id = b.id
  left join lateral (select r.id, r.note_no, r.review from receipts r where r.bill_id = b.id order by r.received_at desc limit 1) rc on true
  left join (select bill_id, count(*) filter (where status = 'open') open_n, count(*) filter (where status = 'following') following_n,
                    count(*) filter (where status = 'following' and due_on < ist_business_date(now())) overdue_n,
                    count(*) filter (where status <> 'resolved' and side = 'vendor') vendor_n,
                    sum(amount_p) filter (where status <> 'resolved') at_stake_p, min(due_on) filter (where status = 'following') next_due
               from bill_issues group by bill_id) i on i.bill_id = b.id
  left join (select bill_id, count(*) claims_n, sum(value_p) claims_p from claims
              where status in ('open','sent') and bill_id is not null group by bill_id) c on c.bill_id = b.id
 where b.deleted_at is null and b.status not in ('void','history');

create or replace view vendor_dues with (security_invoker = true) as
select v.id vendor_id, v.name, v.cycle, v.mode,
       coalesce(lg.plus_p, 0) billed_p,
       coalesce(lg.minus_p, 0) paid_p,
       coalesce(cl.open_claims_p, 0) open_claims_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) balance_p,
       coalesce(lg.plus_p, 0) - coalesce(lg.minus_p, 0) - coalesce(cl.open_claims_p, 0) net_due_p,
       bt.overdue_p, bt.due_7d_p, bt.oldest_unpaid, bt.next_due,
       coalesce(bt.held_p, 0) held_p, coalesce(bt.no_paper_n, 0)::int no_paper_n
  from vendors v
  left join (select vendor_id, sum(amount_p) filter (where amount_p > 0) plus_p, -sum(amount_p) filter (where amount_p < 0) minus_p
               from vendor_ledger_rows group by 1) lg on lg.vendor_id = v.id
  left join (select d.vendor_id, sum(d.due_p) filter (where d.due_date < ist_business_date(now())) overdue_p,
                    sum(d.due_p) filter (where d.due_date between ist_business_date(now()) and ist_business_date(now()) + 7) due_7d_p,
                    min(d.bill_date) oldest_unpaid, min(d.due_date) filter (where d.due_date >= ist_business_date(now())) next_due,
                    sum(d.due_p) filter (where cardinality(bill_holds(d.bill_id)) > 0) held_p,
                    count(*) filter (where 'NO_PAPER' = any (bill_holds(d.bill_id))) no_paper_n
               from bill_due d where not d.paid group by 1) bt on bt.vendor_id = v.id
  left join (select vendor_id, sum(value_p) open_claims_p from claims where against = 'vendor' and status in ('open','sent') group by 1) cl on cl.vendor_id = v.id
 where not v.is_internal;

-- ---------- access ----------
alter table payment_bills enable row level security;
alter table payment_requests enable row level security;
drop policy if exists money_read on payment_bills;
create policy money_read on payment_bills for select to authenticated using (public.my_role() in ('owner','finance','admin'));
drop policy if exists money_read on payment_requests;
create policy money_read on payment_requests for select to authenticated using (public.my_role() in ('owner','finance','admin'));
revoke all on payment_bills, payment_requests, bill_due from anon, public;
grant select on payment_bills, payment_requests, bill_due to authenticated;

revoke all on function split_payment(uuid), insert_payment(uuid, bigint, date, text, text, uuid[], uuid[], text, uuid, uuid, text) from public, anon, authenticated;
revoke all on function set_paper(uuid[], boolean, text), bill_holds(uuid), payment_reasons(uuid, bigint, date, uuid[], uuid[]),
  pay_vendor(uuid, bigint, date, text, text, uuid[], uuid[], text, text), decide_payment(uuid, boolean, text), pay_request(uuid, date, text, text),
  cancel_payment_request(uuid), remove_payment(uuid, text) from public, anon;
grant execute on function set_paper(uuid[], boolean, text), bill_holds(uuid), payment_reasons(uuid, bigint, date, uuid[], uuid[]),
  pay_vendor(uuid, bigint, date, text, text, uuid[], uuid[], text, text), decide_payment(uuid, boolean, text), pay_request(uuid, date, text, text),
  cancel_payment_request(uuid), remove_payment(uuid, text) to authenticated;
