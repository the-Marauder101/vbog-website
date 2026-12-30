-- Tharunam Ops 0012: goods in. Run after 0011.
--   1. Nawaaz's login (role "discrepancy") has every admin right for now
--   2. every delivery, from a vendor or the godown, makes a numbered delivery note: photos of the lot, who took it
--      and their signature. Signed at a shop or godown it waits for the office to approve, flag or send back;
--      signed by the office it is approved at once
--   3. a note that was sent back is checked and signed again: stock and claims of the first signing are undone
--   4. what did not come is followed up: notes with a date, "it came later", "sent back to the vendor",
--      and goods found bad after the delivery was signed
--   5. godown and home store can receive transfers too

-- ---------- 1. Nawaaz = full admin ----------
-- One line to undo: return role as it is. Claims still go to the "discrepancy" login first (discrepancy_owner).
create or replace function my_role() returns text language sql stable security definer set search_path = public as $$
  select case role when 'discrepancy' then 'admin' else role end from profiles where id = auth.uid() and active
$$;

-- ---------- 2. delivery notes ----------
create sequence if not exists delivery_note_no;
alter table receipts add column if not exists note_no bigint;
alter table receipts add column if not exists version int not null default 1;
alter table receipts add column if not exists signed_name text;
alter table receipts add column if not exists signature text;              -- storage path of the drawn signature
alter table receipts add column if not exists review text not null default 'approved' check (review in ('waiting','approved','flagged','denied'));
alter table receipts add column if not exists review_note text;
alter table receipts add column if not exists reviewed_by uuid;
alter table receipts add column if not exists reviewed_at timestamptz;
-- deliveries from before delivery notes stay approved; new ones wait
alter table receipts alter column review set default 'waiting';
update receipts r set note_no = x.n from (select id, nextval('delivery_note_no') n from (select id from receipts where note_no is null order by received_at) y) x
 where x.id = r.id;
alter table receipts alter column note_no set default nextval('delivery_note_no');
alter table receipts alter column note_no set not null;
create unique index if not exists receipts_note_no on receipts (note_no);
create index if not exists receipts_place on receipts (location_id, received_at desc);
create index if not exists receipts_review on receipts (review) where review <> 'approved';

-- what happened to a delivery note, kept when the note is signed again
create table if not exists delivery_events (
  id bigint generated always as identity primary key,
  note_no bigint not null,
  location_id uuid not null references locations,
  kind text not null check (kind in ('signed','approved','flagged','denied','note')),
  note text,
  snapshot jsonb,                    -- the note as it was before it was signed again
  by_user uuid, at timestamptz not null default now()
);
create index if not exists delivery_events_note on delivery_events (note_no, at);

create or replace function is_office() returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(my_role() in ('owner','admin'), false)
$$;

-- puts photos, name and signature on a receipt just made
create or replace function sign_receipt(p_receipt uuid, p_photos text[], p_signed_name text, p_signature text, p_note text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r receipts; office boolean := is_office();
begin
  if coalesce(trim(p_signed_name), '') = '' or coalesce(trim(p_signature), '') = '' then
    raise exception 'The delivery note needs a name and a signature';
  end if;
  if cardinality(coalesce(p_photos, '{}')) = 0
     and exists (select 1 from receipt_lines where receipt_id = p_receipt and qty_received > 0) then
    raise exception 'Take a photo of the goods that came';
  end if;
  update receipts set photos = coalesce(p_photos, '{}'), signed_name = trim(p_signed_name), signature = p_signature, note = p_note,
         review = case when office then 'approved' else 'waiting' end,
         reviewed_by = case when office then auth.uid() end, reviewed_at = case when office then now() end, review_note = null
   where id = p_receipt returning * into r;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, 'signed', 'Signed by ' || r.signed_name, auth.uid());
  return jsonb_build_object('receipt_id', r.id, 'note_no', r.note_no, 'review', r.review);
end $$;

-- a vendor's delivery: what came, photos of the lot, signature. Same lines as receive_bill.
create or replace function receive_delivery(p_bill uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := receive_bill(p_bill, p_lines, '{}', p_note);
  return x || sign_receipt((x ->> 'receipt_id')::uuid, p_photos, p_signed_name, p_signature, p_note);
end $$;

-- goods from the godown. Same lines as confirm_transfer.
create or replace function receive_transfer(p_transfer uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare x jsonb;
begin
  x := confirm_transfer(p_transfer, p_lines, '{}', p_note);
  return x || sign_receipt((x ->> 'receipt_id')::uuid, p_photos, p_signed_name, p_signature, p_note);
end $$;

-- Nawaaz, an admin or an owner: approve it, flag it (something to look into) or deny it (back to the shop to check and sign again)
create or replace function review_delivery(p_receipt uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare r receipts;
begin
  perform need_role('owner','admin');
  if p_decision not in ('approved','flagged','denied') then raise exception 'Approve, flag or deny'; end if;
  if p_decision <> 'approved' and coalesce(trim(p_note), '') = '' then raise exception 'Say what is wrong, so the shop knows'; end if;
  update receipts set review = p_decision, review_note = nullif(trim(coalesce(p_note, '')), ''), reviewed_by = auth.uid(), reviewed_at = now()
   where id = p_receipt returning * into r;
  if not found then raise exception 'No such delivery note'; end if;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, p_decision, r.review_note, auth.uid());
end $$;

create or replace function add_delivery_comment(p_receipt uuid, p_note text) returns void language plpgsql security definer set search_path = public as $$
declare r receipts;
begin
  select * into r from receipts where id = p_receipt;
  if not found then raise exception 'No such delivery note'; end if;
  perform need_location(r.location_id);
  if not is_staff() then raise exception 'Sign in first'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  insert into delivery_events (note_no, location_id, kind, note, by_user) values (r.note_no, r.location_id, 'note', trim(p_note), auth.uid());
end $$;

-- ---------- 4a. claims carry their follow-up ----------
alter table claims drop constraint if exists claims_status_check;
alter table claims add constraint claims_status_check check (status in ('open','sent','credited','written_off','received'));
comment on column claims.status is 'received = the missing goods came later, nothing to credit';
alter table claims add column if not exists due_on date;                  -- when someone promised to bring or credit it
alter table claims add column if not exists returned_at timestamptz;      -- damaged or wrong goods handed back
alter table claims add column if not exists returned_by uuid;
alter table claims add column if not exists photos text[] not null default '{}';

create table if not exists claim_notes (
  id bigint generated always as identity primary key,
  claim_id uuid not null references claims on delete cascade,
  kind text not null default 'note' check (kind in ('note','arrived','returned','status')),
  note text not null,
  by_user uuid, at timestamptz not null default now()
);
create index if not exists claim_notes_claim on claim_notes (claim_id, at);

-- ---------- 3. checked and signed again ----------
create or replace function correct_delivery(p_receipt uuid, p_lines jsonb, p_photos text[], p_signed_name text, p_signature text, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare r receipts; cl uuid[]; snap jsonb; x jsonb; nid uuid; out_ jsonb;
begin
  select * into r from receipts where id = p_receipt for update;
  if not found then raise exception 'No such delivery note'; end if;
  perform need_location(r.location_id);
  if r.review = 'approved' and not is_office() then raise exception 'This delivery note is already approved'; end if;

  select coalesce(array_agg(c.id), '{}') into cl from claims c
   where c.reason in ('short','not_received','wrong_item','damaged')
     and (c.bill_line_id in (select bill_line_id from receipt_lines where receipt_id = r.id)
          or c.transfer_line_id in (select transfer_line_id from receipt_lines where receipt_id = r.id));
  if exists (select 1 from claims where id = any (cl) and (status <> 'open' or returned_at is not null))
     or exists (select 1 from claim_notes where claim_id = any (cl) and kind = 'arrived') then
    raise exception 'A missing item on this note is already taken up or settled. Re-open or finish that claim first';
  end if;
  select to_jsonb(r) || jsonb_build_object('lines', coalesce((select jsonb_agg(to_jsonb(l)) from receipt_lines l where l.receipt_id = r.id), '[]'),
                                           'claims', coalesce((select jsonb_agg(to_jsonb(c)) from claims c where c.id = any (cl)), '[]')) into snap;

  perform set_config('app.reason', 'delivery note ' || r.note_no || ' signed again', true);
  delete from claims where id = any (cl);
  delete from stock_moves where receipt_line_id in (select id from receipt_lines where receipt_id = r.id);
  if r.transfer_id is not null then
    delete from stock_moves where kind = 'staff_issue' and transfer_line_id in (select id from transfer_lines where transfer_id = r.transfer_id);
    update transfer_lines set qty_received = null where transfer_id = r.transfer_id;
  end if;
  delete from receipts where id = r.id;
  if r.transfer_id is not null then
    update transfers set status = 'dispatched', received_by = null, received_at = null where id = r.transfer_id;
    x := confirm_transfer(r.transfer_id, p_lines, '{}', p_note);
  else
    update purchase_bills set reconciled_at = null, reconciled_by = null where id = r.bill_id and reconciled_at is not null;
    x := receive_bill(r.bill_id, p_lines, '{}', p_note);
  end if;
  nid := (x ->> 'receipt_id')::uuid;
  -- same note number, next version, and the goods stay booked on the day they came
  update receipts set note_no = r.note_no, version = r.version + 1, business_date = r.business_date, received_at = r.received_at where id = nid;
  update stock_moves set business_date = r.business_date
   where receipt_line_id in (select id from receipt_lines where receipt_id = nid)
      or (r.transfer_id is not null and kind = 'staff_issue' and transfer_line_id in (select id from transfer_lines where transfer_id = r.transfer_id));
  out_ := sign_receipt(nid, case when cardinality(coalesce(p_photos, '{}')) = 0 then r.photos else p_photos end, p_signed_name, p_signature, p_note);
  update delivery_events set snapshot = snap, note = 'Checked again and signed by ' || trim(p_signed_name)
   where id = (select max(id) from delivery_events where note_no = r.note_no and kind = 'signed');
  return x || out_;
end $$;

-- ---------- 4. following up what did not come ----------
create or replace function claim_for_place(p_claim uuid) returns claims language plpgsql stable security definer set search_path = public as $$
declare c claims;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select * into c from claims where id = p_claim;
  if not found then raise exception 'No such claim'; end if;
  perform need_location(c.location_id);
  return c;
end $$;

-- a transfer with nothing left open is closed
create or replace function close_transfer_of(p_claim uuid) returns void language sql security definer set search_path = public as $$
  update transfers t set status = 'closed'
   where t.status = 'disputed'
     and t.id = (select tl.transfer_id from claims c join transfer_lines tl on tl.id = c.transfer_line_id where c.id = p_claim)
     and not exists (select 1 from claims c join transfer_lines tl on tl.id = c.transfer_line_id where tl.transfer_id = t.id and c.status in ('open','sent'))
$$;

create or replace function claim_note(p_claim uuid, p_note text, p_due date default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims;
begin
  c := claim_for_place(p_claim);
  if coalesce(trim(p_note), '') = '' then raise exception 'Write a note'; end if;
  if p_due is not null then update claims set due_on = p_due where id = c.id; end if;
  insert into claim_notes (claim_id, note, by_user)
  values (c.id, trim(p_note) || case when p_due is not null then ' · by ' || to_char(p_due, 'DD Mon') else '' end, auth.uid());
end $$;

-- the missing goods (or a replacement) came: all of it, or part (qty in the item's base unit)
create or replace function claim_arrived(p_claim uuid, p_qty numeric, p_photos text[] default '{}', p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims; l purchase_bill_lines; tl transfer_lines; rl receipt_lines; bd date; unit_ numeric; left_ numeric; u text;
begin
  c := claim_for_place(p_claim);
  select * into c from claims where id = p_claim for update;
  if c.status not in ('open','sent') then raise exception 'This claim is already closed'; end if;
  if c.reason not in ('short','not_received','wrong_item','damaged') then raise exception 'Nothing is missing on this claim'; end if;
  if coalesce(p_qty, 0) <= 0 then raise exception 'How much came?'; end if;
  if p_qty > c.qty_short then raise exception 'Only % was missing', c.qty_short::float; end if;
  bd := business_date_for(c.location_id);
  select base_unit into u from items where id = c.item_id;
  if c.against = 'godown' then
    select * into tl from transfer_lines where id = c.transfer_line_id;
    select * into rl from receipt_lines where transfer_line_id = tl.id limit 1;
    insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, transfer_line_id, note, created_by)
    values (c.location_id, tl.item_id, bd, p_qty, round(p_qty * tl.cost_p), 'transfer_in', rl.id, tl.id, 'came later', auth.uid());
    if exists (select 1 from transfers t join parties p on p.id = t.party_id where t.id = tl.transfer_id and p.type = 'staff') then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, transfer_line_id, created_by, note)
      values (c.location_id, tl.item_id, bd, -p_qty, -round(p_qty * tl.cost_p), 'staff_issue', tl.id, auth.uid(), 'came later');
    end if;
    update transfer_lines set qty_received = coalesce(qty_received, 0) + p_qty where id = tl.id;
    update receipt_lines set qty_received = qty_received + p_qty where id = rl.id;
  else
    select * into l from purchase_bill_lines where id = c.bill_line_id;
    if not found then raise exception 'This claim is not about a line of a bill'; end if;
    select * into rl from receipt_lines where bill_line_id = l.id limit 1;
    if l.item_id is not null then
      insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, note, created_by)
      values (c.location_id, l.item_id, bd, p_qty, round(p_qty * coalesce(line_unit_cost_p(l), cost_p(l.item_id, bd))), 'purchase', rl.id, 'came later', auth.uid());
    end if;
    update receipt_lines set qty_received = qty_received + p_qty / nullif(l.factor, 0) where id = rl.id;
  end if;
  left_ := c.qty_short - p_qty;
  unit_ := c.value_p / nullif(c.qty_short, 0);
  update claims set qty_short = case when left_ > 0 then left_ else qty_short end,
         value_p = case when left_ > 0 then round(left_ * unit_) else value_p end,
         status = case when left_ > 0 then status else 'received' end,
         photos = photos || coalesce(p_photos, '{}'),
         resolved_by = case when left_ > 0 then null else auth.uid() end, resolved_at = case when left_ > 0 then null else now() end
   where id = c.id;
  insert into claim_notes (claim_id, kind, note, by_user)
  values (c.id, 'arrived', p_qty::float || ' ' || coalesce(u, '') || ' came later' || case when left_ > 0 then ', ' || left_::float || ' still missing' else '' end
          || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
  perform close_transfer_of(c.id);
end $$;

-- damaged or wrong goods handed back to the vendor or godown; the claim runs on until credited or replaced
create or replace function claim_returned(p_claim uuid, p_photos text[] default '{}', p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare c claims;
begin
  c := claim_for_place(p_claim);
  if c.status not in ('open','sent') then raise exception 'This claim is already closed'; end if;
  if c.reason not in ('damaged','wrong_item') then raise exception 'Only damaged or wrong goods are returned'; end if;
  if c.returned_at is not null then raise exception 'Already returned'; end if;
  update claims set returned_at = now(), returned_by = auth.uid(), photos = photos || coalesce(p_photos, '{}') where id = c.id;
  insert into claim_notes (claim_id, kind, note, by_user) values (c.id, 'returned', 'Goods sent back' || coalesce(': ' || nullif(trim(p_note), ''), ''), auth.uid());
end $$;

-- found bad after the note was signed: takes it out of stock and raises the claim (qty in the item's base unit)
create or replace function return_goods(p_receipt_line uuid, p_qty numeric, p_reason text, p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare rl receipt_lines; r receipts; l purchase_bill_lines; tl transfer_lines; b purchase_bills; id_ uuid; bd date; it uuid; unit_ numeric; got numeric; charge numeric;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  select * into rl from receipt_lines where id = p_receipt_line;
  if not found then raise exception 'No such line'; end if;
  select * into r from receipts where id = rl.receipt_id;
  perform need_location(r.location_id);
  if p_reason not in ('damaged','wrong_item') then raise exception 'Damaged or wrong item?'; end if;
  bd := business_date_for(r.location_id);
  if r.bill_id is not null then
    select * into l from purchase_bill_lines where id = rl.bill_line_id;
    select * into b from purchase_bills where id = r.bill_id;
    it := l.item_id;
    unit_ := coalesce(line_unit_cost_p(l), cost_p(it, bd)); charge := unit_;
  else
    select * into tl from transfer_lines where id = rl.transfer_line_id;
    it := tl.item_id;
    unit_ := tl.cost_p; charge := tl.price_p;
  end if;
  if it is null then raise exception 'Link this line to an item first'; end if;
  select coalesce(sum(qty_base), 0) into got from stock_moves where receipt_line_id = rl.id;
  if coalesce(p_qty, 0) <= 0 or p_qty > got then raise exception 'Between 0 and % can be returned', got::float; end if;
  insert into stock_moves (location_id, item_id, business_date, qty_base, cost_p, kind, receipt_line_id, transfer_line_id, note, created_by)
  values (r.location_id, it, bd, -p_qty, -round(p_qty * unit_), case when r.bill_id is null then 'transfer_in' else 'purchase' end, rl.id, rl.transfer_line_id, 'returned: ' || p_reason, auth.uid());
  insert into claims (against, vendor_id, location_id, bill_line_id, transfer_line_id, item_id, qty_short, value_p, reason, note, owner_id, raised_by, photos)
  values (case when r.bill_id is null then 'godown' else 'vendor' end, b.vendor_id, r.location_id, rl.bill_line_id, rl.transfer_line_id, it, p_qty, round(p_qty * charge),
          p_reason, nullif(trim(coalesce(p_note, '')), ''), discrepancy_owner(), auth.uid(), coalesce(p_photos, '{}')) returning id into id_;
  insert into claim_notes (claim_id, note, by_user) values (id_, 'Found after the delivery was signed (note ' || r.note_no || ')', auth.uid());
  if r.transfer_id is not null then update transfers set status = 'disputed' where id = r.transfer_id and status in ('received','closed'); end if;
  return id_;
end $$;

-- goods returned are negative receipts: they come off what came in, not onto what was used
do $$ declare src text := pg_get_viewdef('slippage'::regclass, true); new_ text; begin
  new_ := regexp_replace(src, 'AND m\.qty_base > 0::numeric\)', 'AND (m.kind <> ''correction''::text OR m.qty_base > 0::numeric))');
  if new_ = src then
    if src like '%m.kind <> ''correction''::text OR%' then return; end if;
    raise exception 'slippage view not as expected; returns would count as use';
  end if;
  execute 'create or replace view slippage with (security_invoker = true) as ' || new_;
end $$;

-- ---------- lists ----------
create or replace view delivery_notes with (security_invoker = true) as
select r.id, r.note_no, r.version, r.bill_id, r.transfer_id, r.location_id, r.business_date, r.received_at, r.received_by,
       r.signed_name, r.signature is not null signed, r.review, r.review_note, r.reviewed_by, r.reviewed_at, cardinality(r.photos) photos_n,
       case when r.bill_id is null then 'godown' else 'vendor' end source, b.vendor_id,
       case when r.bill_id is null then (select l.name from locations l where l.id = t.from_location_id)
            else coalesce((select v.name from vendors v where v.id = b.vendor_id), b.vendor_text) end from_name,
       coalesce(b.bill_no, t.transfer_no) ref_no, b.bill_date, b.printed_total_p total_p,
       x.lines_n, x.problems_n, coalesce(c.open_n, 0)::int open_claims_n, coalesce(c.open_p, 0)::bigint open_claims_p
  from receipts r
  left join purchase_bills b on b.id = r.bill_id
  left join transfers t on t.id = r.transfer_id
  left join lateral (select count(*)::int lines_n, count(*) filter (where condition <> 'ok')::int problems_n from receipt_lines l where l.receipt_id = r.id) x on true
  left join lateral (select count(*) open_n, sum(value_p) open_p from claims c where c.status in ('open','sent')
                       and (c.bill_line_id in (select bill_line_id from receipt_lines l where l.receipt_id = r.id)
                            or c.transfer_line_id in (select transfer_line_id from receipt_lines l where l.receipt_id = r.id))) c on true;

-- ---------- 5. storerooms can receive transfers ----------
insert into parties (name, type, location_id)
select l.name, 'others', l.id from locations l
 where l.type in ('godown','home_store','central_kitchen') and not exists (select 1 from parties p where p.location_id = l.id)
on conflict (name) do nothing;

-- ---------- access ----------
alter table delivery_events enable row level security;
alter table claim_notes enable row level security;
drop policy if exists loc_read on delivery_events;
create policy loc_read on delivery_events for select to authenticated using (public.can_see_location(location_id));
drop policy if exists loc_read on claim_notes;
create policy loc_read on claim_notes for select to authenticated using (exists (select 1 from claims c where c.id = claim_id
  and (public.can_see_location(c.location_id) or c.owner_id = auth.uid())));
revoke all on delivery_events, claim_notes, delivery_notes from anon, public;
grant select on delivery_events, claim_notes, delivery_notes to authenticated;
revoke all on sequence delivery_note_no from anon, public;

revoke all on function sign_receipt(uuid, text[], text, text, text), claim_for_place(uuid), close_transfer_of(uuid) from public, anon, authenticated;
revoke all on function is_office(), receive_delivery(uuid, jsonb, text[], text, text, text), receive_transfer(uuid, jsonb, text[], text, text, text),
  review_delivery(uuid, text, text), add_delivery_comment(uuid, text), correct_delivery(uuid, jsonb, text[], text, text, text),
  claim_note(uuid, text, date), claim_arrived(uuid, numeric, text[], text), claim_returned(uuid, text[], text),
  return_goods(uuid, numeric, text, text[], text) from public, anon;
grant execute on function is_office(), receive_delivery(uuid, jsonb, text[], text, text, text), receive_transfer(uuid, jsonb, text[], text, text, text),
  review_delivery(uuid, text, text), add_delivery_comment(uuid, text), correct_delivery(uuid, jsonb, text[], text, text, text),
  claim_note(uuid, text, date), claim_arrived(uuid, numeric, text[], text), claim_returned(uuid, text[], text),
  return_goods(uuid, numeric, text, text[], text) to authenticated;
