# Tharunam Ops: how the system works

Companion to [`PRD.md`](PRD.md). The PRD says what is needed; this says how the build does it, what it assumes, and what is still open.

## Shape

```
 phones / desktops (installable app, en/hi/ta)            Petpooja (per shop, brand-owned)
        │  sign in: ID + 6-digit PIN                              │  order push (webhook)
        ▼                                                         ▼
 Supabase ── Auth ── Postgres (all rules, row security) ◄── petpooja-webhook (edge function)
        │            Storage: bill photos (private)
        │            Realtime: board updates live
        └─ apply_extract() ◄── the phone reads the bill photo itself (web/src/reader)
```

- **One app for every role.** The home screen shows only that role's jobs, with the main ones in a bar at the bottom. The owner and admins open on the dashboard; *More* lists everything. Shop counters get four big tiles (Delivery arrived, From godown, Wastage, Night count); the owner gets the board, bills, money, prices, menu, sales, reports and set-up.
- **Rules live in the database.** Every action is a Postgres function (`create_bill`, `receive_bill`, `create_transfer`, `confirm_transfer`, `submit_count`, `set_claim`, `record_payment`, `set_transfer_price` …). It checks the role and place, refuses what is not allowed, and writes the audit log with who and why. Row security means a shop login can read only its own shop. The app is a thin face on top, so a bought inventory tool could replace it later (PRD §13).
- **Money is whole paise; quantities are in each item's base unit.** Bill lines keep the unit as written ("3l pkt", "crate"). The item's pack sizes convert it to base units.
- **The business day** runs from 05:00 IST to 05:00 IST (setting `day_start_hour`). A count made after midnight belongs to the day it closes.

## The day, as the system sees it

| When | Who | In the app | What it changes |
|---|---|---|---|
| Something is needed | Shop | *Order from godown* | The order waits on the godown's *Send to a shop* |
| Something must be bought | Godown / shop | *Orders to vendors*: items at the price-list price, sent on WhatsApp; above a limit an owner approves first | A purchase order; the bill is later checked against it |
| Delivery comes, at a shop or the godown | Whoever takes it | *Goods in*: photo of the bill → the phone reads it → tick what came → photo of the goods → sign | Delivery note, stock in, a claim for anything short |
| Godown sends | Godown | *Send to a shop*: pack a waiting order or pick items; prices fill in from the transfer list | Transfer out; the shop sees it waiting |
| Goods arrive from the godown | Shop | *Goods in*: change any quantity, photo, sign | Delivery note, transfer in, a godown claim for shorts |
| Through the day | Nawaz / admin | *Goods in*: approve, flag or send back each note; chase what is missing | A sent-back note is counted and signed again under the same number |
| Anything spoilt | Shop | *Wastage* (or *staff food*) | Out of stock; staff food never counts as food cost |
| Close | Shop | *Night count*: the shop's short list | Asks for one recount if a number is far off; sets the night's stock |
| Close | Shop | *Cash*: notes and coins, float kept, paid out, card and UPI totals; later the bank slip | Compared with Petpooja's cash sales; what is not banked yet |
| Once a month | Godown, home store | *Stock count*: everything the books say is there | Sets the store's stock |
| Live, all day | Petpooja | nothing to do | Orders land in sales, item by item |
| Next morning | Owner | *Dashboard*: money in, food the sales should have used, slippage; needs you today; worst shop first | Read-only |
| Through the day | Office (data entry, Nawaz, finance) | *Reconcile bills*: settle each bill's checks, ask the vendor, reconcile | Checks settled, claims raised, bills confirmed |
| When paper arrives | Accountant | *Paper bills*: tick each one in hand | The bill can be paid |
| Pay day | Accountant / owner | *To pay* → a vendor's ledger: tick bills, take claims off, enter credit notes | Payments, credit notes; claims marked credited |

**Slippage** between two counts = opening + in − out − closing, compared with what sales should have used (sales × recipe, through sub-recipes), less logged wastage. What is left is *unexplained*, shown in quantity and ₹ at cost.

**Cost of an item** = weighted average of its bills in the last 60 days; failing that, the purchase price list (vendor's own price first); failing that, the transfer price less the godown markup.

## Bill checks

Every bill is checked when it is saved, and again on every edit. The flags (with counts on the 697 Sep–Nov history bills):

| Flag | Meaning | History |
|---|---|---|
| ENTITY_NOT_APPROVED | Billed to a name Tharunam has not approved (e.g. J.S Ventures, marked Do Not Use) | 146 |
| RATE_DRIFT | Price moved > 15% from this vendor's last bill for the item | 90 |
| LINE_MATH | qty × rate ≠ amount | 63 |
| NO_LOCATION / NO_PRICE / UNKNOWN_ITEM | Something to map in set-up | 46 / 44 / 22 |
| TOTAL_MISMATCH | Lines don't add to the printed total (tax, delivery and round-off allowed) | 12 |
| LIKELY_KEYING_ERROR | Quantity far beyond this shop's usual (e.g. S.R. Traders 31030: parsley 100 kg) | 9 |
| DATE_OUT_OF_SEQUENCE | Bill number goes backwards in date (Cakes n More's two bill books) | 4 |
| READER_UNSURE | The on-phone reader could not read or confirm something; clears when the office confirms | new |
| PRICE_UP | Price above this vendor's 14-day average for the item by more than 5% (vegetables and fruit 25%), or a slow rise: the last 14 days and this bill both above the 14 days before by more than 5% (produce 20%). Starts afresh after a price is accepted or the price list changes | new |
| QTY_UNUSUAL | More than 3× what this shop usually takes of the item (needs 5 earlier bills) | new |
| CHEAPER_ELSEWHERE | Another vendor sold the item ≥ 10% cheaper in the last 14 days. A note on the bill, not a check to settle | new |
| UNKNOWN_BUYER, UNKNOWN_VENDOR, DUPLICATE, ABOVE_PRICE_LIST, OLD_BILL, FUTURE_DATE, NO_DATE, HAND_MARKED_SHORT | As named | |

**These are fixed rules, not AI.** Each flag is a SQL comparison against the bill history, so the same bill always gets the
same flags and every flag can be explained with its numbers ("₹83.33/l, last bill ₹70/l, +19%"). The only AI-like part is
the bill *reader*; what it reads is checked by these rules like any typed bill.

All limits are in *Set-up › Rules › Price checks* (`price_window_days`, `price_up_pct`, `price_up_pct_produce`, `price_trend_pct`,
`price_trend_pct_produce`, `rate_drift_pct`, `cheaper_elsewhere_pct`, `qty_unusual_x`, `followup_days`). Saving runs
`recheck_bills()` over every open bill (not reconciled, not void, not history), so the new limits apply at once.

Limits per vendor and per item (migration 0010): a vendor can have its own rise limit (`vendors.price_up_pct`) and slow-rise
limit (`vendors.price_trend_pct`), set in *Price checks › Vendors with their own limit* or on the vendor; an item can have its
own (`items.price_tolerance_pct`, used for both). `price_limit(kind, vendor, item)` picks the first that is set:
**item, then vendor, then the vegetables-and-fruit limit (produce items), then the overall limit.** When that limit is wider
than `rate_drift_pct`, it also governs the change-from-the-last-bill check (RATE_DRIFT), so a vendor allowed 30% is not flagged
at 20% by the other check.
There are no purchase orders to vendors, so quantity is checked against the shop's usual, not an order.

**What to check.** Every flag has plain-language steps (`FLAG_HELP` in `web/src/lib.ts`; en/hi/ta for the checks shop staff see):
*What to check* under each check on a bill and on the delivery screen, and a tap-tooltip on the check chips in the bill list and
on bill lines. A unit test fails if the database can raise a flag that has no words or help.

## Settling and reconciling bills (migration 0008)

Each flag on a current bill becomes a **check to settle** (`bill_issues`), on the side that has to act:
*check our entry* (misreads, unknown items, line maths) or *take up with vendor* (price rises, above the price list, total mismatch,
hand-marked short, duplicates, wrong buyer). Each carries the ₹ at stake.

- **Fixing the bill** settles a check by itself (it is marked *fixed*); if the problem comes back after another edit, the check opens again.
- **Ask vendor** writes the WhatsApp message for you (vendor's phone from *Set-up › Vendors*), sets who follows it up and by when
  (3 days by default). Late answers show red in *Reconcile*, on the bill and on the owner's board.
- **Settle**: *claim* the difference from the vendor (a claim for Nawaz, linked to the bill), *accept* it (optionally making the new
  price the agreed price, owner/admin only), or *write off* with a reason. Every step is a note on the bill, with who and when.
- **Reconcile** a bill once the shop has ticked what came, every check is settled and its claims are credited or written off.
  Reconciling confirms the bill and locks it; owner/finance/admin can open it again with a reason. It does **not** need the bill to be paid:
  reconciled means *checked and right to pay*, so the ledger shows what is safe to pay.

*Reconcile bills* lists every current bill by stage: to settle, waiting on vendor, ready, not ticked yet, done.

## Goods in: signed delivery notes (0012)

A delivery note is one receipt: the bill (or godown transfer), each line as it came, photos of the lot, the name and drawn
signature of whoever took it. There are no photos per item, only of the bill and the lot. An admin's own note is approved as it is signed;
anyone else's waits for Nawaz or an admin to **approve**, **flag** or **send back**. Sent back means counted and signed again: same
number, next version, the old version kept in `delivery_events`. Any admin can open any note with its photos (*All notes*).

What did not come, or was damaged or wrong, is a claim. The shop and Nawaz follow it up on the same sheet: what they promised and
by when, message the vendor with the bill photo, *it came later* (back into stock), *sent back to them*, credit note, write-off.

## Paper bills and payments (0013)

Every bill has its photo in the app; the accountant also files the paper. Until a bill is ticked under *Paper bills*, or while its
delivery note is flagged or sent back, it is **held**: the accountant can only ask for approval, and an owner or admin approves with a reason, which
stays on the payment. Payments above the limit (₹50,000 per vendor per day to start) need an owner, always. All of this is decided in
`payment_reasons()` and `pay_vendor()`, not on the screen. *Payment ledger* is every payment by month; *Downloads* gives bills, payments, claims and dues as CSV.

## Orders and prices (0014)

Shop to godown: `indents`. To vendors: `purchase_orders`, priced from the price list, else the last bill; an unknown price or a total
above the limit (₹25,000 to start) waits for approval. A bill linked to an order is checked against it (not our price, more than ordered, not ordered).
Prices are never overwritten: *Price lists* → an item shows every bill price, list price and transfer price, with the change from the one before.

## Money in and the dashboard (0015, 0016)

- **Money in** = Petpooja sales by payment type (cash, card, UPI, online). The drawer should hold last night's float + cash sales − paid out; the count says what it did hold.
- **Food the sales should have used** = sales × recipe at cost. Empty until Petpooja sales come in.
- **Slippage** = used by the counts − should have been used − logged wastage. It needs two counts of the same item; until then the app shows “—”, never ₹0.
- Dashboard → shop → item → every count, delivery, wastage and sale behind the number, each with its document.

0016 reads each access rule once per query instead of once per row; who sees what is unchanged.

## Salaries (0017 to 0019)

One row per person, month and shop (*Salaries*: a tile for the accountant, under Set-up and reports for the owner).
- **Earned** = monthly ÷ days in the month × days present, plus week offs worked, overtime hours (monthly ÷ days ÷ hours a day) and any extra, which needs a note.
- **Marking paid** is per person (*Mark paid* on their row), or for a shop at once with a tick per person so anyone can be left out. It takes a date, only records
  the payment, and can be put back from the person's page (*Not paid after all*). Someone on hold is paid only one at a time.
- **The P&L takes what was earned**, not what was handed over: an advance lowers the payment, never the cost. On hold is a cost; *not paid* is not.
- Shared staff (office, godown) stay under *Expenses*, type "shared staff salary", and are split as before. The P&L adds the two.
- **Names and pay are read by the owner and the accountant only**, in the table and in the change history. Admins (Nawaz too) see each shop's total in the P&L.

## Recipes

- Amounts are typed and shown in grams and ml. An item bought in packs needs its pack size (`unit_conversions`, unit `g` or `ml`); then 25 g of a 750 ml bottle works out by itself.
- The list shows what one sale costs, its share of the price, and which ingredients have no price yet, so a low cost is never mistaken for a true one.
- A recipe note that starts with "Check:" shows a *check* chip: something in the source was unclear. Saving the recipe clears it.
- Water and ice are left out of the ingredients but counted in what a batch makes.
- Loaded on 30 Dec 2026 from the shops' own sheets: Gun Momo, Juice World and Jalapeño Bros. None yet for Madras Coffee House, Mansukh and Milkyway.
  The recipes themselves are in the database only, not in this repository, which is public.

## Vendor ledger

Each vendor's account (*Vendor dues* → tap a vendor): bills (once the shop has ticked them, at the printed total), payments,
credit notes, extra charges, adjustments, an opening balance, and claims credited without a credit note, with a running balance.
A credit note settles the claims ticked on it, so a claim is never taken off twice. *Ready to pay* = reconciled, unpaid bills;
*still being checked* = the rest. Dues and the statement check use the same ledger. Bills before the app (Sep–Nov history) are not
on it: enter each vendor's opening balance from their statement.

## Reading bill photos (on the phone, free)

The app reads the photo itself with PaddleOCR (PP-OCRv6 small, Apache-2.0), running in the browser. There is no paid service and no per-bill cost, and the photo goes only to the app's own private storage. `web/src/reader`:

| File | What |
|---|---|
| `ocr.ts` | Photo → pieces of text with their positions |
| `parse.js` | Text → vendor, bill number, date, lines, charges, total; then checks the bill against its own arithmetic. Plain rules, no AI |
| `extract.js` | The reading in the shape `apply_extract()` saves. Fills a unit the bill does not print from the vendor's usual one at that price |
| `index.ts` | `readBill(billId, photos?)`: the whole job. Called after the delivery photo, by *Read the photo* and by *Read photo again* |

- **What it knows about each vendor** comes from the database after sign-in (`reader_catalog()`, migration 0007): items sold in the last 180 days with spellings, prices and units. Mapping an unknown item once in *Bills* teaches the next reading. Text that identifies a vendor (GST or phone numbers), the shape of its bill numbers and similar go in `vendors.reader`. Set them in the database, never in this public repository.
- **Anything it is unsure of** is marked on the line for the shop (*check with the bill*, with *Fix*). The bill carries READER_UNSURE until the office confirms it.
- **Date:** the date printed on the bill is used. If it cannot be read, today's date is filled in and the bill is flagged.
- **Files:** `cd web && npm install && python3 ../tools/get_reader_models.py`, before the first build. They go to `web/public/assets/reader/v1` (not in git; the built copy is in `deploy/`). A phone downloads about 40 MB once. When the files change, use a new folder name (`v2`), because phones keep them for good.
- **Accuracy** on 74 real bills from Sep–Nov: 44 passed every check, and none of those had a wrong quantity or amount; 30 were marked unsure. Printed vendors read well. Handwritten Cakes n More bills usually need the bill number, date or an item name typed.
- **Not read:** PDF bills, Tamil item names, pen notes such as "not came". Enter those by hand.
- `supabase/functions/bill-extract` (Claude, paid) is the earlier reader. The app no longer calls it.

## Petpooja live link

Petpooja has **no public API for pulling sales**. Its integrations are partner-based: Petpooja (or the account owner, through Petpooja support) switches on an order "push" to a third-party URL for a given outlet. The known public material is all partner-side: the [Petpooja API catalogue on apis.io](https://apis.io/providers/petpooja/), the [api-evangelist Petpooja collection](https://github.com/api-evangelist/petpooja), and ERP connectors like [Frappe's Petpooja app](https://cloud.frappe.io/marketplace/apps/petpooja), which all receive pushed orders.

So the system has a **receiver ready for each shop**:

- Each shop has its own secret URL: `https://<project>.supabase.co/functions/v1/petpooja-webhook?t=<shop token>`, shown in *Sales & Petpooja › Petpooja link*, with a *New secret* button if a link leaks.
- It accepts the payload shapes Petpooja integrations are known to send (`properties{Restaurant, Order, OrderItem}`, `orderinfo.OrderInfo{… .details}`, and a flat one). It answers `{"success":"1"}` the way Petpooja expects.
- It is safe to resend: an order is stored once per shop and order ID; a later push for the same order (an edit or a cancellation) updates it.
- Tax is kept apart from sales. Item names are matched to the menu by Petpooja item ID, then by name; unmatched names wait in *Menu & recipes › Unmatched sales* and are mapped once.
- Every payload is kept raw in an inbox first, so anything that arrives before set-up, or fails, can be replayed in one tap.
- **It is real time once a shop's push is on.** Petpooja sends each bill when it is printed; the receiver stores it in about a
  second, and the database pushes it to open screens (Supabase Realtime on `sales_orders`, `petpooja_inbox` and the board's
  tables), so Sales, the inbox and the owner board update without a refresh. The CSV upload below is only a stopgap, a day late.

**What has to happen outside the system (PRD §16 Q21 ★):** the Petpooja accounts belong to the brands (Mansukh, MCH, Milkyway, Juice World, Gun Momo …), not to Tharunam. For each outlet, the brand, or Petpooja support with the brand's written OK, has to add that shop's URL as the order push / third-party webhook and give its restaurant ID. Each brand decides separately. **Until a brand agrees, that shop uses the fallback:** upload the day's report (below). Slippage, food cost and P&L work the same; it is a day late instead of live.

### Report upload (0020, 0022, 0023)

All reports go through the same button; the app tells them apart by their columns.

**The one to use: Order Summary Item Report** (`readBills`, `import_petpooja_bills`). Every dish on every bill, with time, payment type and status; any number of days, a month per file.

- The browser cuts it into our days (5 am to 5 am), adds it up per outlet, category and dish, and sends **day by day**. Each day is saved whole; sending a file again replaces. Customer names, phones and addresses never leave the browser.
- Cancelled bills are left out. Complimentary ones count as food used, with no money. A bill's tax, discount and rounding are shared out over its dishes by price.
- Hours before 5 am on the file's first day belong to a day the file does not have, and are dropped. The last day is **partial** when the file stops before 5 am: it never replaces a fuller day, and its cash is only "about". A file that starts on that day completes it. So daily use is: export yesterday to today.
- How it was paid goes to `petpooja_payments` with `exact = true`: the drawer's difference is then to the rupee, and the day-wise report no longer overwrites that day. "Part Payment" does not say how much was cash, so it lands under "other".
- `petpooja_day_save` and `petpooja_bills_save` do the saving and are open to nobody; the two `import_…` functions check the role and call them.

**Bought against needed** (`bought_use`, `bought_cover`, the shop page): per item, goods in against what the sales should have used. It needs no counts, so it is not slippage: leftovers, spoilage and trimming are inside the gap, and the page says so. It also says on how many days goods came in and what part of the sales has a recipe.

- `history_in`: lines of old bills and godown notes (status `history`), which never made stock moves. They now count in `location_day` (food cost), the item's story and `bought_use`. One that is later received in the app drops out of the view, so nothing counts twice.

**Recipes for days before they were written** (`menu_items.recipe_from`): from that day on, sales older than the dish's first recipe use that first recipe. Empty means no expected use for those days. `early_recipes` gives the days concerned; the dashboard, the shop page and the item's story show a note. Which dishes have it now, and how to undo it: `CONTEXT.md`.

#### The two older reports

Still read, for when only these are at hand.

**1. What was sold, every day**

*Sales & Petpooja › Upload* reads Petpooja's **Outlet-Item Wise Report (Row)** as exported (`.xlsx`, or CSV): one day, every outlet of the login in one file (`web/src/petpooja.ts`, no library). Best is the same report **With Time, 5 am to 5 am**: that is the app's day. A window of up to 24 hours counts as the day it starts on (a start between midnight and 5 am belongs to the day before). Midnight to midnight also works, with a note on screen: sales after midnight then land on the next day.

- Totals and subtotals are skipped, and the lines must add up to the file's own total. A file over several days is refused: its rows carry no date.
- **One outlet can be one till for several shops** (the Milkyway outlet at Avenue also bills juices, chaats and coffee). So an outlet is either one shop, or split category by category. The choice is kept in `petpooja_split`; the next file only asks about new categories. "Leave out" is a choice too; nothing is dropped silently.
- The same outlet and day again replaces. A shop that already has live bills that day is refused, so nothing counts twice.
- The report has **no bill numbers, times or payment types**: it feeds sales, food cost, slippage and P&L. On its own it gives no cash difference: cash shows as "not known", never as ₹0.

**2. Cash, card and UPI, as many days as you like** (`import_petpooja_payments`, table `petpooja_payments`)

- **All Restaurant Report: Day Wise**: a row per outlet and day with cash, card, UPI (with wallet), online and unpaid. The same day again replaces; an outlet that is left out is not stored.
- An outlet that is one shop gets its payment types and its day total (`sales_day_totals`). Bills, or an item report for that day, win over that total; bills that say how they were paid win over the payment types.
- A **shared till** has one cash figure for all its shops, so `till_day` holds it against all their counts together. This works with one drawer or several.
- Petpooja's day runs midnight to midnight and the shops sell after midnight, so the difference is **approximate** (`about_p`, shown as "about"). It raises no alert and stays out of the dashboard's short/over figure; only bills with a payment type (`diff_p`) do that.

**Not used:** sales report and sub-order report (the same totals again), invoice report (bill ranges and cancelled bills), hourly item sales (busy hours).

- **Not done yet: the same split for the live push.** `ingest_petpooja` puts a whole outlet under the shop whose link it used. Build it when the first real payload shows whether a category is sent; until then don't switch on the push for a shared till.

Cost of an ingredient (`cost_p`, 0021): bills of the last 60 days, then the price lists, then the last bill ever.

## Look and feel

See `DESIGN.md`. Phones first: a bottom bar with each role's main places (a side panel on laptops), white records on a grey page,
signboard blue for what can be pressed, and green, amber and red only for good, waiting and problem. One typeface (Anek) for
English, Tamil and Hindi, served with the app.

## Offline

The app shell is cached, so it opens with no signal. Deliveries, transfers, wastage and counts made offline are kept on the phone with their photos. They are sent in order when the signal returns (then *Read the photo* on the delivery fills its lines), and the header shows "Waiting to send: n". The master lists (items, vendors, shops) are kept from the last sign-in.

## Roles

| Role | Sees | Does |
|---|---|---|
| store | Own shop(s) only | Goods in, order from the godown and vendors, wastage, night count, cash |
| godown | Own godown | Goods in, send to shops, orders to vendors, stock count |
| discrepancy (Nawaz) | All | Everything an admin does, for now (`my_role()` answers admin); new claims are in their name |
| data_entry | All | Fix and enter bills, add unverified items and vendors |
| finance (accountant) | Bills, money and salaries | Home shows only salaries, bills, paper bills, to pay, payment ledger, approvals, statements, downloads |
| admin | All | Set-up, staff logins, approve notes, orders and held payments |
| owner | All | Everything, including payments and orders above the limit |

Prices and recipes change only through functions that ask for a reason. Staff logins change only through `staff-admin`, and nobody can change their own role.

## Assumed in the seed data (confirm before go-live)

- **Transfer prices** are October's most common godown invoice price per item, dated 1 Dec and marked "confirm" (PRD Q6, Q9).
- **The MCH price sheet** is loaded as an any-vendor purchase price list dated 11 Dec, with its pack sizes (PRD Q7).
- **Count lists** are each shop's top 12 items by spend. Shorten or change them in Set-up.
- **Billing entities:** only Tharunam is approved. J.S Ventures (Do Not Use), Vel Chakra and the others are flagged until answered (PRD Q1).
- **Staff food:** decided by the receiving party (the staff kitchen party), not by item category. Roobini oil, salt and spices on the staff-lunch list stay provisions and spices. The Avenue staff kitchen is set up as its own place; confirm.
- **Vendor mapping** (Nithya = Arogya etc., PRD Q12) is not merged. Each name stays its own vendor until confirmed.
- **GST:** food cost includes GST (setting `gst_recoverable = false`) until the accountant says otherwise.
- **Shop close times** default to 23:00 with 30 minutes to count.

## Open questions that block go-live (★ in PRD §16)

1. Q21: Petpooja access per brand (above). Without it, the two report uploads.
2. Q22: recipes for Madras Coffee House, Mansukh and Milkyway. Slippage needs at least the top sellers (*Menu & recipes*). Start with coffee and tea.
3. Q6: godown markup, flat 5% or per item.
4. Q15: Gun Momo kitchen and Nithya milk rate cards (their bills carry no prices).
5. Q24: named people per role, so logins can be made.
6. Q1, Q2, Q18: entities, Vethaa balances, food-cost targets per brand.
