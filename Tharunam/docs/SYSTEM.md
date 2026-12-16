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
        └─ bill-extract (edge function) ──► Claude reads the bill photo ──► apply_extract()
```

- **One app for every role.** The home screen shows only that role's tiles. Shop counters get four big tiles (Delivery arrived, From godown, Wastage, Night count); the owner gets the board, bills, money, prices, menu, sales, reports and set-up.
- **Rules live in the database.** Every action is a Postgres function (`create_bill`, `receive_bill`, `create_transfer`, `confirm_transfer`, `submit_count`, `set_claim`, `record_payment`, `set_transfer_price` …). It checks the role and place, refuses what is not allowed, and writes the audit log with who and why. Row security means a shop login can read only its own shop. The app is a thin face on top, so a bought inventory tool could replace it later (PRD §13).
- **Money is whole paise; quantities are in each item's base unit.** Bill lines keep the unit as written ("3l pkt", "crate"). The item's pack sizes convert it to base units.
- **The business day** runs from 05:00 IST to 05:00 IST (setting `day_start_hour`). A count made after midnight belongs to the day it closes.

## The day, as the system sees it

| When | Who | In the app | What it changes |
|---|---|---|---|
| Delivery comes | Shop / godown | *Delivery arrived*: photo of the bill → Claude reads it → tick what came (came / less / not came / damaged / wrong) | Bill lines, receipt, stock in; a claim for anything short |
| Godown sends | Godown | *Send to shop*: pick items, price fills in from the transfer price list (owner can override with a reason) | Transfer out; the shop sees it waiting |
| Goods arrive from godown | Shop | *From godown*: confirm or mark short | Transfer in; a godown claim for shorts |
| Anything spoilt | Shop | *Wastage* (or *staff food*) | Out of stock; staff food never counts as food cost |
| Close | Shop | *Night count*: the shop's short list | Asks for one recount if a number is far off; sets the night's stock |
| Live, all day | Petpooja | nothing to do | Orders land in sales, item by item |
| Next morning | Owner | *Today*: every shop, worst first; what needs a decision | Read-only |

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
| UNKNOWN_BUYER, UNKNOWN_VENDOR, DUPLICATE, ABOVE_PRICE_LIST, OLD_BILL, FUTURE_DATE, NO_DATE, HAND_MARKED_SHORT | As named | |

## Reading bill photos (Claude)

`bill-extract` sends the photos (up to 6 pages, images or PDF) to Claude (`claude-opus-5-5`, high effort) with a fixed output schema. The schema covers vendor, GSTIN, billed-to, bill number and date, cash or credit, the totals, and each line with item, unit, qty, rate, amount, GST, hand marks and an *unsure* mark. The instructions are to copy what is on the paper and never guess: an unreadable field comes back empty and is marked unsure. The reading is saved with `apply_extract`. That fills only empty fields, never overwrites what a person typed, and runs the bill checks. The person at the shop then ticks what came.

- If Claude declines a request, a server-side fallback answers it (`fallbacks: "default"`). Bills are plain business documents, so this should be rare.
- Needs the `ANTHROPIC_API_KEY` secret on the Supabase project.
- Cost: a few rupees per bill (estimate ₹5–10 at high effort; check the first month's usage in the Claude Console).
- If the reader fails or there is no key, the shop enters the lines by hand. Nothing is blocked.

## Petpooja live link

Petpooja has **no public API for pulling sales**. Its integrations are partner-based: Petpooja (or the account owner, through Petpooja support) switches on an order "push" to a third-party URL for a given outlet. The known public material is all partner-side: the [Petpooja API catalogue on apis.io](https://apis.io/providers/petpooja/), the [api-evangelist Petpooja collection](https://github.com/api-evangelist/petpooja), and ERP connectors like [Frappe's Petpooja app](https://cloud.frappe.io/marketplace/apps/petpooja), which all receive pushed orders.

So the system has a **receiver ready for each shop**:

- Each shop has its own secret URL: `https://<project>.supabase.co/functions/v1/petpooja-webhook?t=<shop token>`, shown in *Sales & Petpooja › Petpooja link*, with a *New secret* button if a link leaks.
- It accepts the payload shapes Petpooja integrations are known to send (`properties{Restaurant, Order, OrderItem}`, `orderinfo.OrderInfo{… .details}`, and a flat one). It answers `{"success":"1"}` the way Petpooja expects.
- It is safe to resend: an order is stored once per shop and order ID; a later push for the same order (an edit or a cancellation) updates it.
- Tax is kept apart from sales. Item names are matched to the menu by Petpooja item ID, then by name; unmatched names wait in *Menu & recipes › Unmatched sales* and are mapped once.
- Every payload is kept raw in an inbox first, so anything that arrives before set-up, or fails, can be replayed in one tap.

**What has to happen outside the system (PRD §16 Q21 ★):** the Petpooja accounts belong to the brands (Mansukh, MCH, Milkyway, Juice World, Gun Momo …), not to Tharunam. For each outlet, the brand, or Petpooja support with the brand's written OK, has to add that shop's URL as the order push / third-party webhook and give its restaurant ID. Each brand decides separately. **Until a brand agrees, that shop uses the fallback:** upload the day's item-wise sales report from Petpooja (*Sales & Petpooja › Upload*, CSV). Everything downstream (slippage, food cost, P&L) works the same; it is a day late instead of live.

## Offline

The app shell is cached, so it opens with no signal. Deliveries, transfers, wastage and counts made offline are kept on the phone with their photos. They are sent in order when the signal returns, and the header shows "Waiting to send: n". The master lists (items, vendors, shops) are kept from the last sign-in.

## Roles

| Role | Sees | Does |
|---|---|---|
| store | Own shop(s) only | Receive, confirm godown goods, wastage, night count, raise claims |
| godown | Own godown | Receive vendor bills, send to shops |
| discrepancy (Nawaz) | All | Claims |
| data_entry | All | Fix and enter bills, add unverified items and vendors |
| finance | All, plus money | Pay vendors, statements, expenses |
| admin (V-BOG) | All | Set-up, staff logins |
| owner | All | Everything, including prices and overrides |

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

1. Q21: Petpooja access per brand (above). Without it, daily CSV upload.
2. Q22: recipes. Slippage needs at least the top sellers' recipes (*Menu & recipes*). Start with coffee, tea and juices.
3. Q6: godown markup, flat 5% or per item.
4. Q15: Gun Momo kitchen and Nithya milk rate cards (their bills carry no prices).
5. Q24: named people per role, so logins can be made.
6. Q1, Q2, Q18: entities, Vethaa balances, food-cost targets per brand.
