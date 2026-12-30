-- Tharunam Ops 0015: cash and the main dashboard. Run after 0014.
--   1. each shop closes its cash at night: counted cash, float kept, cash paid out; deposits with the slip photo
--   2. cash_day: what Petpooja took by cash, card, UPI and apps, next to the cash counted
--   3. money_board: cash in, ideal consumption and slippage per shop for any days; then per item, then every document
--   4. "needs you today" also lists approvals, delivery notes, paper bills, cash and store counts

insert into settings (key, value, note) values
  ('cash_tolerance_p', '10000', 'Counted cash may differ from Petpooja by this much (in paise) before it is flagged'),
  ('cash_bank_days', '3', 'Flag a shop''s cash not taken to the bank for this many days'),
  ('store_count_days', '31', 'Godown and home store: a full count is due every this many days')
on conflict (key) do nothing;

-- ---------- 1. cash ----------
create table if not exists cash_closings (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  business_date date not null,
  opening_p bigint not null default 0,        -- float left by the night before
  cash_p bigint not null check (cash_p >= 0), -- all cash in the drawer, float included
  notes jsonb not null default '{}',          -- how many of each note
  kept_p bigint not null default 0 check (kept_p >= 0),       -- float left for tomorrow
  paid_out_p bigint not null default 0 check (paid_out_p >= 0),
  paid_out_note text,
  card_p bigint, upi_p bigint,                -- totals on the card machine and the UPI app, if the shop enters them
  photos text[] not null default '{}',
  note text,
  counted_by uuid, submitted_at timestamptz not null default now(),
  unique (location_id, business_date)
);
create table if not exists cash_deposits (
  id uuid primary key default gen_random_uuid(),
  location_id uuid not null references locations,
  amount_p bigint not null check (amount_p > 0),
  deposited_on date not null,
  how text not null default 'bank' check (how in ('bank','handed_over')),
  reference text,
  photos text[] not null default '{}',
  note text,
  created_by uuid, created_at timestamptz not null default now(),
  confirmed_by uuid, confirmed_at timestamptz,        -- the office saw it in the bank, or has the cash
  deleted_at timestamptz
);
create index if not exists cash_deposits_place on cash_deposits (location_id, deposited_on);
do $$ declare t text; begin
  foreach t in array array['cash_closings','cash_deposits'] loop
    if not exists (select 1 from pg_trigger where tgname = 'audit' and tgrelid = ('public.' || t)::regclass) then
      execute format('create trigger audit after insert or update or delete on public.%I for each row execute function audit_trg()', t);
    end if;
  end loop;
end $$;

create or replace function submit_cash(p_location uuid, p_date date, p_cash_p bigint, p_notes jsonb default '{}', p_kept_p bigint default 0,
                                       p_paid_out_p bigint default 0, p_paid_out_note text default null, p_card_p bigint default null, p_upi_p bigint default null,
                                       p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid; d date := coalesce(p_date, ist_business_date(now())); open_ bigint;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  if d > ist_business_date(now()) then raise exception 'That day has not happened yet'; end if;
  if d < ist_business_date(now()) - 2 and not is_office() then raise exception 'Ask the office to change an older day'; end if;
  if coalesce(p_cash_p, -1) < 0 then raise exception 'Enter the cash counted'; end if;
  if coalesce(p_kept_p, 0) > p_cash_p then raise exception 'The float kept is more than the cash counted'; end if;
  if coalesce(p_paid_out_p, 0) > 0 and coalesce(trim(p_paid_out_note), '') = '' then raise exception 'What was the cash paid out for?'; end if;
  select kept_p into open_ from cash_closings where location_id = p_location and business_date < d order by business_date desc limit 1;
  insert into cash_closings (location_id, business_date, opening_p, cash_p, notes, kept_p, paid_out_p, paid_out_note, card_p, upi_p, photos, note, counted_by)
  values (p_location, d, coalesce(open_, 0), p_cash_p, coalesce(p_notes, '{}'), coalesce(p_kept_p, 0), coalesce(p_paid_out_p, 0), nullif(trim(coalesce(p_paid_out_note, '')), ''),
          p_card_p, p_upi_p, coalesce(p_photos, '{}'), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  on conflict (location_id, business_date) do update set cash_p = excluded.cash_p, notes = excluded.notes, kept_p = excluded.kept_p, paid_out_p = excluded.paid_out_p,
     paid_out_note = excluded.paid_out_note, card_p = excluded.card_p, upi_p = excluded.upi_p, photos = excluded.photos, note = excluded.note,
     counted_by = excluded.counted_by, submitted_at = now(), opening_p = excluded.opening_p
  returning id into id_;
  -- a corrected float carries into the next night already entered
  update cash_closings n set opening_p = coalesce(p_kept_p, 0)
   where n.id = (select id from cash_closings where location_id = p_location and business_date > d order by business_date limit 1);
  return id_;
end $$;

create or replace function record_deposit(p_location uuid, p_amount_p bigint, p_on date, p_how text default 'bank', p_ref text default null,
                                          p_photos text[] default '{}', p_note text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare id_ uuid;
begin
  if not is_staff() then raise exception 'Sign in first'; end if;
  perform need_location(p_location);
  if coalesce(p_amount_p, 0) <= 0 then raise exception 'How much?'; end if;
  if p_how = 'bank' and cardinality(coalesce(p_photos, '{}')) = 0 then raise exception 'Take a photo of the deposit slip'; end if;
  insert into cash_deposits (location_id, amount_p, deposited_on, how, reference, photos, note, created_by)
  values (p_location, p_amount_p, coalesce(p_on, ist_business_date(now())), p_how, nullif(trim(coalesce(p_ref, '')), ''), coalesce(p_photos, '{}'), nullif(trim(coalesce(p_note, '')), ''), auth.uid())
  returning id into id_;
  return id_;
end $$;

create or replace function check_deposit(p_deposit uuid, p_ok boolean, p_reason text default null) returns void language plpgsql security definer set search_path = public as $$
begin
  perform need_role('owner','admin','finance');
  if p_ok then
    update cash_deposits set confirmed_by = auth.uid(), confirmed_at = now() where id = p_deposit and deleted_at is null;
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason'; end if;
    perform set_config('app.reason', trim(p_reason), true);
    update cash_deposits set deleted_at = now() where id = p_deposit;
  end if;
end $$;

-- ---------- 2. what came in, by how it was paid ----------
create or replace function pay_bucket(p_type text, p_from text) returns text language sql immutable as $$
  select case
    when lower(coalesce(p_from, '')) ~ 'zomato|swiggy|magicpin|ondc|dunzo|online' then 'online'
    when lower(coalesce(p_type, '')) ~ 'part|split|,|\+' then 'other'
    when lower(coalesce(p_type, '')) ~ 'cash' then 'cash'
    when lower(coalesce(p_type, '')) ~ 'upi|gpay|google|phonepe|paytm|wallet|qr' then 'upi'
    when lower(coalesce(p_type, '')) ~ 'card|debit|credit|pos' then 'card'
    when lower(coalesce(p_type, '')) ~ 'online|zomato|swiggy' then 'online'
    else 'other' end
$$;

create or replace view cash_day with (security_invoker = true) as
with s as (
  select location_id, business_date, sum(total_p) total_p, count(*) orders,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'cash') cash_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'card') card_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'upi') upi_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'online') online_p,
         sum(total_p) filter (where pay_bucket(payment_type, order_from) = 'other') other_p
    from sales_orders where not cancelled group by 1, 2),
t as (select location_id, business_date, net_p + tax_p total_p from sales_day_totals x
       where not exists (select 1 from s where s.location_id = x.location_id and s.business_date = x.business_date)),
k as (select location_id, business_date from s union select location_id, business_date from t union select location_id, business_date from cash_closings)
select k.location_id, k.business_date, coalesce(s.orders, 0)::bigint orders, coalesce(s.total_p, t.total_p, 0)::bigint total_p,
       coalesce(s.cash_p, 0)::bigint cash_p, coalesce(s.card_p, 0)::bigint card_p, coalesce(s.upi_p, 0)::bigint upi_p, coalesce(s.online_p, 0)::bigint online_p,
       coalesce(s.other_p, t.total_p, 0)::bigint other_p,
       c.id closing_id, c.cash_p counted_p, c.opening_p, c.kept_p, c.paid_out_p, c.paid_out_note, c.card_p counted_card_p, c.upi_p counted_upi_p,
       (c.cash_p - c.kept_p)::bigint to_bank_p,
       -- drawer = float + cash sales − paid out; anything else is over (+) or short (−). Unknown until sales are in.
       case when c.id is not null and s.orders > 0 then (c.cash_p + c.paid_out_p - c.opening_p - coalesce(s.cash_p, 0))::bigint end diff_p
  from k left join s on s.location_id = k.location_id and s.business_date = k.business_date
  left join t on t.location_id = k.location_id and t.business_date = k.business_date
  left join cash_closings c on c.location_id = k.location_id and c.business_date = k.business_date;

-- cash still with each shop: counted and not kept as float, less what was banked or handed over
create or replace view cash_with_shop with (security_invoker = true) as
select l.id location_id, l.name, coalesce(c.p, 0)::bigint collected_p, coalesce(d.p, 0)::bigint deposited_p, (coalesce(c.p, 0) - coalesce(d.p, 0))::bigint waiting_p,
       d.last_on last_deposit, c.first_on first_closing, coalesce(d.unchecked, 0)::int unchecked_n
  from locations l
  left join (select location_id, sum(cash_p - kept_p) p, min(business_date) first_on from cash_closings group by 1) c on c.location_id = l.id
  left join (select location_id, sum(amount_p) p, max(deposited_on) last_on, count(*) filter (where confirmed_at is null) unchecked from cash_deposits where deleted_at is null group by 1) d on d.location_id = l.id
 where c.p is not null or d.p is not null;

-- ---------- 3. the main dashboard ----------
-- expected_use for many days at once: a recipe changes only on the day a new version starts, so each version is
-- worked out once, not once per shop per day. Same numbers as the view.
create or replace function ideal_use(p_from date, p_to date, p_location uuid default null)
returns table (location_id uuid, business_date date, item_id uuid, qty_base numeric)
language sql stable security invoker set search_path = public as $$
  with sold as materialized (
    select o.location_id, o.business_date, s.menu_item_id, sum(s.qty) qty from sales_lines s join sales_orders o on o.id = s.order_id
     where not o.cancelled and s.menu_item_id is not null and o.business_date between p_from and p_to and (p_location is null or o.location_id = p_location) group by 1, 2, 3),
  starts as (select distinct valid_from d from recipes),
  days as materialized (select x.business_date, coalesce((select max(d) from starts where d <= x.business_date), x.business_date) ver from (select distinct business_date from sold) x),
  ex as materialized (select k.menu_item_id, k.ver, r.item_id, r.qty_base from (select distinct s.menu_item_id, d.ver from sold s join days d using (business_date)) k
                       cross join lateral recipe_explode(k.menu_item_id, k.ver) r)
  select s.location_id, s.business_date, e.item_id, sum(s.qty * e.qty_base)
    from sold s join days d using (business_date) join ex e on e.menu_item_id = s.menu_item_id and e.ver = d.ver group by 1, 2, 3
$$;

-- Slippage for many days at once: between two counts of an item (the second one inside the days asked for),
-- used = opening + in − out − closing; slip = used − ideal − logged waste. Valued at the item's cost on the last day.
create or replace function slippage_days(p_from date, p_to date, p_location uuid default null)
returns table (location_id uuid, item_id uuid, from_date date, to_date date, used numeric, ideal numeric, wasted numeric, slip numeric)
language sql stable security invoker set search_path = public as $$
  with cp as materialized (
    select * from (select c.location_id, c.item_id, c.business_date, c.qty, lag(c.business_date) over w prev_date, lag(c.qty) over w prev_qty
                     from count_points c where c.business_date between p_from - 62 and p_to and (p_location is null or c.location_id = p_location)
                   window w as (partition by c.location_id, c.item_id order by c.business_date)) x
     where x.prev_date is not null and x.business_date >= p_from),
  lo as (select coalesce(min(prev_date), p_from) d from cp),
  eu as materialized (select e.location_id, e.item_id, e.business_date, e.qty_base from ideal_use((select d + 1 from lo), p_to, p_location) e),
  mv as materialized (
    select m.location_id, m.item_id, m.business_date,
           sum(m.qty_base) filter (where m.kind in ('purchase','transfer_in','production_in','opening') or (m.kind = 'correction' and m.qty_base > 0)) i,
           -sum(m.qty_base) filter (where m.kind in ('transfer_out','staff_issue','production_out') or (m.kind = 'correction' and m.qty_base < 0)) o,
           -sum(m.qty_base) filter (where m.kind = 'wastage') w
      from stock_moves m where m.business_date > (select d from lo) and m.business_date <= p_to and (p_location is null or m.location_id = p_location) group by 1, 2, 3),
  a as (select cp.location_id, cp.item_id, cp.business_date, sum(mv.i) i, sum(mv.o) o, sum(mv.w) w from cp join mv on mv.location_id = cp.location_id and mv.item_id = cp.item_id
          and mv.business_date > cp.prev_date and mv.business_date <= cp.business_date group by 1, 2, 3),
  b as (select cp.location_id, cp.item_id, cp.business_date, sum(eu.qty_base) e from cp join eu on eu.location_id = cp.location_id and eu.item_id = cp.item_id
          and eu.business_date > cp.prev_date and eu.business_date <= cp.business_date group by 1, 2, 3)
  select cp.location_id, cp.item_id, cp.prev_date, cp.business_date,
         cp.prev_qty + coalesce(a.i, 0) - coalesce(a.o, 0) - cp.qty, coalesce(b.e, 0), coalesce(a.w, 0),
         cp.prev_qty + coalesce(a.i, 0) - coalesce(a.o, 0) - cp.qty - coalesce(b.e, 0) - coalesce(a.w, 0)
    from cp left join a on a.location_id = cp.location_id and a.item_id = cp.item_id and a.business_date = cp.business_date
    left join b on b.location_id = cp.location_id and b.item_id = cp.item_id and b.business_date = cp.business_date
$$;

-- per item at one shop: what sales say it should have used, what the counts say it did, and the gap
create or replace function item_use(p_location uuid, p_from date, p_to date)
returns table (item_id uuid, ideal_qty numeric, ideal_p bigint, used_qty numeric, counted_ideal_qty numeric, wasted_qty numeric, wasted_p bigint, slip_qty numeric, slip_p bigint, counts int,
               in_qty numeric, short_qty numeric)
language sql stable security invoker set search_path = public as $$
  with s as materialized (select x.item_id, sum(x.used) used, sum(x.ideal) ideal, sum(x.slip) slip, count(*)::int n from slippage_days(p_from, p_to, p_location) x group by 1),
  e as (select u.item_id, sum(u.qty_base) q from ideal_use(p_from, p_to, p_location) u group by 1),
  m as (select v.item_id, sum(v.qty_base) filter (where v.kind in ('purchase','transfer_in')) i, -sum(v.qty_base) filter (where v.kind = 'wastage') w
          from stock_moves v where v.location_id = p_location and v.business_date between p_from and p_to group by 1),
  c as (select k.item_id, sum(k.qty_short) q from claims k where k.location_id = p_location and k.status in ('open','sent') group by 1),
  ids as (select item_id from s union select item_id from e union select item_id from m where coalesce(w, 0) > 0),
  k as materialized (select ids.item_id, cost_p(ids.item_id, p_to) c from ids)
  select k.item_id, coalesce(e.q, 0), round(coalesce(e.q, 0) * k.c)::bigint, s.used, s.ideal, coalesce(m.w, 0), round(coalesce(m.w, 0) * k.c)::bigint,
         s.slip, round(s.slip * k.c)::bigint, coalesce(s.n, 0), coalesce(m.i, 0), coalesce(c.q, 0)
    from k left join s on s.item_id = k.item_id left join e on e.item_id = k.item_id left join m on m.item_id = k.item_id left join c on c.item_id = k.item_id
   where can_see_location(p_location)
   order by abs(coalesce(s.slip, 0) * k.c) desc, 3 desc
$$;

-- one row per shop
create or replace function money_board(p_from date, p_to date)
returns table (location_id uuid, name text, zone text, brand text, site text,
               cash_in_p bigint, cash_p bigint, card_p bigint, upi_p bigint, online_p bigint, other_p bigint, orders bigint, net_p bigint,
               counted_cash_p bigint, cash_diff_p bigint, nights_closed int, waiting_cash_p bigint,
               food_in_p bigint, ideal_p bigint, counted_ideal_p bigint, used_p bigint, wasted_p bigint, slip_p bigint, slip_items int,
               nights_counted int, has_recipes boolean, count_status text, open_claims_p bigint, last_sale_at timestamptz, petpooja_live boolean)
language sql stable security invoker set search_path = public as $$
  with sl as materialized (select * from slippage_days(p_from, p_to)),
  eu as materialized (select e.location_id, e.item_id, sum(e.qty_base) q from ideal_use(p_from, p_to) e group by 1, 2),
  k as materialized (select x.item_id, cost_p(x.item_id, p_to) c from (select item_id from sl union select item_id from eu) x),
  slp as (select s.location_id, sum(round(s.used * k.c)) used, sum(round(s.ideal * k.c)) ideal, sum(round(s.slip * k.c)) slip,
                 count(distinct s.item_id) filter (where s.slip > 0) n from sl s join k on k.item_id = s.item_id group by 1),
  eup as (select e.location_id, sum(round(e.q * k.c)) p from eu e join k on k.item_id = e.item_id group by 1),
  cd as (select c.location_id, sum(total_p) total_p, sum(cash_p) cash_p, sum(card_p) card_p, sum(upi_p) upi_p, sum(online_p) online_p, sum(other_p) other_p, sum(orders) orders,
                sum(counted_p - opening_p + coalesce(paid_out_p, 0)) counted_p, sum(diff_p) diff_p, count(closing_id)::int nights
           from cash_day c where c.business_date between p_from and p_to group by 1),
  ld as (select d.location_id, sum(net_p) net_p, sum(food_cost_p) food_p, sum(wastage_p) wastage_p from location_day d where d.business_date between p_from and p_to group by 1)
  select l.id, l.name, z.name, b.name, l.site,
         coalesce(cd.total_p, 0)::bigint, coalesce(cd.cash_p, 0)::bigint, coalesce(cd.card_p, 0)::bigint, coalesce(cd.upi_p, 0)::bigint, coalesce(cd.online_p, 0)::bigint, coalesce(cd.other_p, 0)::bigint,
         coalesce(cd.orders, 0)::bigint, coalesce(ld.net_p, 0)::bigint, cd.counted_p::bigint, cd.diff_p::bigint, coalesce(cd.nights, 0),
         coalesce((select waiting_p from cash_with_shop w where w.location_id = l.id), 0),
         coalesce(ld.food_p, 0)::bigint, coalesce(eup.p, 0)::bigint, coalesce(slp.ideal, 0)::bigint, slp.used::bigint, coalesce(ld.wastage_p, 0)::bigint, slp.slip::bigint, coalesce(slp.n, 0)::int,
         (select count(distinct c.business_date)::int from stock_counts c where c.location_id = l.id and c.business_date between p_from and p_to and c.kind in ('nightly','weekly_full')),
         exists (select 1 from menu_items mi join recipes r on r.menu_item_id = mi.id where mi.brand_id = l.brand_id),
         case when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = p_to and c.kind in ('nightly','weekly_full') and not c.late) then 'done'
              when exists (select 1 from stock_counts c where c.location_id = l.id and c.business_date = p_to and c.kind in ('nightly','weekly_full')) then 'late'
              when not exists (select 1 from count_lists cl where cl.location_id = l.id) then 'no list' else 'missing' end,
         coalesce((select sum(value_p) from claims c where c.location_id = l.id and c.status in ('open','sent')), 0)::bigint,
         (select max(ordered_at) from sales_orders o where o.location_id = l.id),
         l.petpooja_rest_id is not null or exists (select 1 from sales_orders o where o.location_id = l.id and o.source = 'petpooja_push')
    from locations l left join zones z on z.id = l.zone_id left join brands b on b.id = l.brand_id
    left join slp on slp.location_id = l.id left join eup on eup.location_id = l.id left join cd on cd.location_id = l.id left join ld on ld.location_id = l.id
   where l.type = 'shop' and l.active and can_see_location(l.id)
   order by slp.slip desc nulls last, coalesce(cd.total_p, 0) desc, l.name
$$;

-- every document behind one item at one shop: counts, bills, transfers, waste, staff issues and what sales used, day by day
create or replace function item_trail(p_location uuid, p_item uuid, p_from date, p_to date)
returns table (on_date date, at_ timestamptz, kind text, qty numeric, ref_kind text, ref_id uuid, ref text, note text)
language sql stable security invoker set search_path = public as $$
  select * from (
    select c.business_date, c.submitted_at, 'count'::text, l.qty, 'count'::text, c.id, c.kind,
           case when l.first_qty is not null and l.first_qty <> l.qty then 'first counted ' || l.first_qty::float end
      from stock_counts c join stock_count_lines l on l.count_id = c.id where c.location_id = p_location and l.item_id = p_item
    union all
    select m.business_date, m.created_at, m.kind, m.qty_base,
           case when r.bill_id is not null then 'bill' when m.transfer_line_id is not null then 'transfer' end,
           coalesce(r.bill_id, tl.transfer_id), coalesce(b.bill_no, t.transfer_no), m.note
      from stock_moves m left join receipt_lines rl on rl.id = m.receipt_line_id left join receipts r on r.id = rl.receipt_id
      left join purchase_bills b on b.id = r.bill_id left join transfer_lines tl on tl.id = m.transfer_line_id left join transfers t on t.id = tl.transfer_id
     where m.location_id = p_location and m.item_id = p_item
    union all
    select e.business_date, null, 'ideal', -e.qty_base, null, null, null, null from ideal_use(p_from - 1, p_to, p_location) e where e.item_id = p_item
  ) x (d, a, k, q, rk, ri, rf, n)
   where d between p_from - 1 and p_to and can_see_location(p_location) order by d desc, a desc nulls last
$$;

-- ---------- 4. needs you today ----------
do $$ begin
  if not exists (select 1 from pg_proc where proname = 'alerts_bills' and pronamespace = 'public'::regnamespace) then
    alter function alerts(date) rename to alerts_bills;
  end if;
end $$;
create or replace function alerts(p_date date default null)
returns table (severity int, kind text, location_id uuid, message text, ref text)
language sql stable security invoker set search_path = public as $$
  with d as (select coalesce(p_date, ist_business_date(now()) - 1) d)
  select * from (
    select * from alerts_bills(p_date)
    union all
    select 1, 'payment_approval', null::uuid, 'Approve ₹' || round(r.amount_p / 100.0) || ' to ' || v.name, r.id::text
      from payment_requests r join vendors v on v.id = r.vendor_id where r.status = 'waiting'
    union all
    select 1, 'po_approval', p.location_id, 'Approve order ' || p.po_no || ' to ' || v.name || ', ₹' || round(p.total_p / 100.0), p.id::text
      from purchase_orders p join vendors v on v.id = p.vendor_id where p.status = 'waiting'
    union all
    select 1, 'delivery_denied', r.location_id, 'Delivery note ' || r.note_no || ' at ' || l.name || ' was sent back and is not signed again', r.id::text
      from receipts r join locations l on l.id = r.location_id where r.review = 'denied' and r.reviewed_at < now() - interval '1 day'
    union all
    select 2, 'delivery_review', null, count(*) || ' delivery note(s) to approve', null from receipts r where r.review = 'waiting' having count(*) > 0
    union all
    select 2, 'paper_missing', null, count(*) || ' paper bill(s) not with the accountant yet, oldest ' || to_char(min(coalesce(b.bill_date, b.created_at::date)), 'DD Mon'), null
      from purchase_bills b where b.paper_at is null and b.deleted_at is null and b.status in ('received','confirmed')
       and b.created_at < now() - make_interval(days => coalesce(setting_num('paper_days'), 3)::int) having count(*) > 0
    union all
    select 2, 'claim_due', c.location_id, coalesce(v.name, 'Godown') || ' promised ' || coalesce(i.name, 'an answer') || ' by ' || to_char(c.due_on, 'DD Mon'), c.id::text
      from claims c left join vendors v on v.id = c.vendor_id left join items i on i.id = c.item_id
     where c.status in ('open','sent') and c.due_on < ist_business_date(now())
    union all
    select 1, 'cash_missing', l.id, l.name || ': sales but no cash count for ' || to_char((select d from d), 'DD Mon'), null
      from locations l where l.type = 'shop' and l.active
       and exists (select 1 from sales_orders o where o.location_id = l.id and o.business_date = (select d from d) and not o.cancelled)
       and not exists (select 1 from cash_closings c where c.location_id = l.id and c.business_date = (select d from d))
    union all
    select 1, 'cash_short', c.location_id, l.name || ': cash ' || case when c.diff_p < 0 then 'short' else 'over' end || ' by ₹' || round(abs(c.diff_p) / 100.0) || ' on ' || to_char(c.business_date, 'DD Mon'), null
      from cash_day c join locations l on l.id = c.location_id where c.business_date = (select d from d) and abs(c.diff_p) > coalesce(setting_num('cash_tolerance_p'), 10000)
    union all
    select 2, 'cash_unbanked', w.location_id, w.name || ': ₹' || round(w.waiting_p / 100.0) || ' cash not taken to the bank since ' || to_char(coalesce(w.last_deposit, w.first_closing), 'DD Mon'), null
      from cash_with_shop w where w.waiting_p > coalesce(setting_num('cash_tolerance_p'), 10000)
       and coalesce(w.last_deposit, w.first_closing) <= ist_business_date(now()) - coalesce(setting_num('cash_bank_days'), 3)::int
    union all
    select 3, 'store_count', l.id, l.name || ': full count due' || coalesce(', last on ' || to_char(x.d, 'DD Mon'), ', never counted'), null
      from locations l left join lateral (select max(c.business_date) d from stock_counts c where c.location_id = l.id and c.kind in ('monthly_godown','opening')) x on true
     where l.active and l.type in ('godown','home_store') and coalesce(x.d, '1900-01-01') < ist_business_date(now()) - coalesce(setting_num('store_count_days'), 31)::int
    union all
    select 2, 'indent_waiting', i.to_location_id, p.name || ' is waiting for order ' || i.order_no || ' since ' || to_char(i.created_at at time zone 'Asia/Kolkata', 'DD Mon'), i.id::text
      from indents i join parties p on p.id = i.party_id where i.status = 'open' and (i.needed_on < ist_business_date(now()) or i.created_at < now() - interval '2 days')
  ) z (severity, kind, location_id, message, ref) order by 1, 2
$$;

-- ---------- access ----------
alter table cash_closings enable row level security;
alter table cash_deposits enable row level security;
drop policy if exists loc_read on cash_closings;
create policy loc_read on cash_closings for select to authenticated using (public.can_see_location(location_id));
drop policy if exists loc_read on cash_deposits;
create policy loc_read on cash_deposits for select to authenticated using (public.can_see_location(location_id));
revoke all on cash_closings, cash_deposits, cash_day, cash_with_shop from anon, public;
grant select on cash_closings, cash_deposits, cash_day, cash_with_shop to authenticated;

revoke all on function submit_cash(uuid, date, bigint, jsonb, bigint, bigint, text, bigint, bigint, text[], text), record_deposit(uuid, bigint, date, text, text, text[], text),
  check_deposit(uuid, boolean, text), pay_bucket(text, text), ideal_use(date, date, uuid), slippage_days(date, date, uuid), item_use(uuid, date, date), money_board(date, date),
  item_trail(uuid, uuid, date, date), alerts(date), alerts_bills(date) from public, anon;
grant execute on function submit_cash(uuid, date, bigint, jsonb, bigint, bigint, text, bigint, bigint, text[], text), record_deposit(uuid, bigint, date, text, text, text[], text),
  check_deposit(uuid, boolean, text), pay_bucket(text, text), ideal_use(date, date, uuid), slippage_days(date, date, uuid), item_use(uuid, date, date), money_board(date, date),
  item_trail(uuid, uuid, date, date), alerts(date), alerts_bills(date) to authenticated;
do $$ declare f text; begin
  foreach f in array array['ideal_use(date,date,uuid)','slippage_days(date,date,uuid)','item_use(uuid,date,date)','money_board(date,date)','item_trail(uuid,uuid,date,date)','alerts(date)','alerts_bills(date)','vendor_items(uuid)','item_prices(uuid)'] loop
    execute 'alter function ' || f || ' set jit = off';
  end loop;
end $$;

-- open screens refresh by themselves
do $$ declare t text; begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['receipts','payment_requests','payments','purchase_orders','indents','cash_closings','cash_deposits'] loop
      if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
        execute format('alter publication supabase_realtime add table public.%I', t);
      end if;
    end loop;
  end if;
end $$;
