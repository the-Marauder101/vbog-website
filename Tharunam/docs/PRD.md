# PRD — Tharunam Ops

**Inventory, receiving and food-cost control system for Tharunam Business Solutions LLP (Tharunam Foods)**
Prepared by V-BOG (Vyas Business Operations Group) · Owner: Depesh N Vyas (depesh@v-bog.com)
Version 1.0 · 16 December 2026 · Status: design input. Read section 0 first.

---

## 0. How to use this document (for Claude Code)

This document is everything known about the client, the problem, the data, and the system to be built. It merges the kickoff meeting, follow-up messages from Depesh, about 900 bill photos read into a ledger, monthly P&L spreadsheets, godown transfer reports, the client-facing scope, and the demo screens.

Rules for whoever designs and builds from this:
1. **Facts are marked by source.** Anything inferred is labelled *inferred*. Anything unknown is listed in §16 (Open questions). Don't fill a gap with a guess; make it configurable or ask.
2. **Primary data beats P&Ls.** The existing monthly P&Ls are adjusted by hand to make the numbers tally (Depesh, 15 Dec 2026). Never use them as a baseline. The system's numbers come from bills, transfers, counts and Petpooja sales.
3. **Always split by zone and by shop.** Never report a group total alone.
4. **Two price layers, always separate:** purchase price (vendor → godown/shop) and transfer price (godown → shop). Food cost is computed at purchase price; the godown markup is tracked separately.
5. **Staff food is not food cost.** It has its own parties and its own line.
6. **Buy before build.** V-BOG is an operations firm. If an off-the-shelf tool does a part, use it and build only the gap (§13). Design the data model so the inventory core can be either a bought tool or our own.
7. **Simple systems get used.** Users are shop staff on shared phones, many with limited English. Every screen must work in under a minute, on a phone, with big targets.
8. **Data files are in `data/`** next to this document (see §18).

---

## 1. Summary

Tharunam runs 10 franchise and own-brand food counters across two zones in Chennai, plus a central godown. Revenue is about ₹60 lakh a month (as stated by the client, unverified). The owners expect a 20% margin and get about 10%, so roughly ₹6 lakh a month is not reaching them (₹72 lakh a year). The client's target is food cost at 35% of sales plus 2–3% for disposables and wastage, and a 16–25% net margin. Today all-in food cost runs 40–60% depending on the shop.

Nobody can say where the money goes because stock enters at three doors (vendor → godown, godown → shop, vendor → shop) and nothing is checked at any of them in a way that can be looked up later. Short deliveries are written on paper bills and never claimed. Prices are typed by hand on internal transfers. No stock is counted. Sales sit in brand-owned Petpooja accounts that nobody joins to purchases.

**Tharunam Ops** makes every rupee of stock checked at the door it comes through, counted at night, and set against what was sold. It shows slippage per item, per shop, the next morning, and turns every short delivery into a claim that is deducted before the vendor is paid.

---

## 2. The client

### 2.1 Company and names on documents
| Name | What it is | Evidence |
|---|---|---|
| **Tharunam Business Solutions LLP** | The legal entity. GSTIN 33AAYFT2118E1Z5. "Tharunam Foods" is the trading name used in conversation | On Zomato Hyperpure, A1 SKC, Melcan, Juiceworld and Nov J.S.M bills |
| **J.S Ventures** | Name on the godown's transfer tax invoices to shops. GSTIN 33AAPFJ3986K1ZP, BMG House, Periyar Pathai, Chennai. Also "JS Ventures (Do Not Use)" on J.S.M bills before Nov; "JS Ventures (Choolaimedu)" on Sakthivel bills; delivery "JS Ventures (guindy), Kathipara Urban Square Bridge, Guindy" | Godown reports, bills. Relationship to Tharunam: **unconfirmed** |
| **Vel Chakra Coffee Pvt Ltd** (GSTIN 33AAECV9442N1ZT) | Billed by Vethaa and Nithya milk for MCH Kathipara ("Vel Chakra – Kathipara Park") | Milk bills. Likely the MCH franchise company: **unconfirmed** |
| **New Vel Chakra Coffee Pvt Ltd** (GSTIN 33AAECV9442N3ZR) | Billed by Vethaa milk for MCH Avenue ("new Vel chakra – Avenue Food Mall") | Milk bills |
| **"Saravanan (MCH)"**, Plot 1, Olympia Tech Park, SIDCO Industrial Estate, Guindy | Individual name on Emjee (tea) bills; SBA Parrys bill "cash sale saravanan" | Bills |

The system must support **several billing entities and GSTINs** under one organisation, map each bill to the right one, and flag bills made out to a name that is not on the approved list.

### 2.2 People
| Person | Role | Notes |
|---|---|---|
| **Sattar** | Founder / operating partner | Operational, "runs today's show". Has absorbed losses from closed stores; now wants everything systemised before any expansion. Takes about ₹1L/month |
| **Tara** (finance-minded partner, likely; meeting speaker labels were unreliable) | Partner, finance | Very organised, keeps her own ledger. Was partial/background; back full-time for about 3–4 months. Holds vendor payment-term knowledge |
| **Saravanan** | Partner / godown and purchasing | Holds vendor payment-term knowledge (key-person risk). Some godown stock is kept at his house. Name appears on bills. A vendor also called Saravanan supplies mini samosa: confirm they are different people |
| **Shareef / Sharif** | Partner / manager (Kathipara) | Takes about ₹50k/month |
| **Nawaz** | Tharunam staff | Raises and follows up missing/wrong items delivered to shops. Owns transfer discrepancies |
| **Arushta** (spelling unsure) | At Avenue on the visit day | Role unknown |
| **Depesh N Vyas** | V-BOG founder, runs the engagement | depesh@v-bog.com |
| Daily data-entry people | "A few people" | Names pending |

Partner dynamics matter for design: one partner is ops-first and agreeable to group decisions; the other is finance-first and wants records. They have fought over exactly this (visibility and accountability). The system must give the finance side records without slowing the ops side. Depesh's rule from the meeting: **any data an owner needs should be three clicks away, not three phone calls away.**

### 2.3 Zones, shops, godown
Two zones. Every report splits by zone and shop.

**Kathipara (also "Uptown", "Guindy")** — 4 shops, each about 100 sq ft, very high footfall, disposables only (no washing), so disposables use is high. No storage in the shops.
1. Madras Coffee House (MCH)
2. Mansukh Juice
3. Mansukh Chaats (bills addressed just "Mansukh" at Kathipara/Guindy are Mansukh Chaats: *inferred* from dates fitting into each other exactly)
4. Milkyway

**Avenue (Avenue Food Court / Food Mall, Kovilambakkam)** — 6 shops.
1. MCH
2. Mansukh
3. Milkyway
4. Juice World
5. Gun Momo
6. Jalapeño Bros (own brand; spelled "Halapeno Bros" on many bills)

MCH, Mansukh, Milkyway and Juice World at Avenue sit in one **"Centre Shop"** and share one P&L, plus an **"Others"** counter (goli soda, misc). Rent, EB and CAM are split equally across the 4 brands. Gun Momo and Jalapeño Bros have their own P&Ls.

Brands in both zones: MCH, Mansukh, Milkyway. These are the like-for-like comparison between zones.

**Other locations**
- **Central godown** at Kathipara, ₹15,000/month rent, walkable from the Kathipara shops. Buys from vendors and brands and invoices shops (as J.S Ventures).
- **Home storage** at Saravanan's house: bulk disposables and packaging (Gun Momo boxes/trays, butter sheet, tissue). Large, because the house has space.
- **Planned Avenue central kitchen + staff dormitory + warehouse**, walkable from Avenue, 5-year lease being negotiated, **not signed**; expected to run in about 3 months (around March 2027). Plan: move Avenue staff accommodation there, cook staff lunch and dinner centrally, and possibly close the Kathipara godown. Depesh's advice: hold the godown decision; only close it if food is also being sent from the new site.
- **Bills seen for outlets not on this list:** "Juice World Thalambur" (S.R. Traders 30475, 25 Sep, ₹2,984) and "Chai Wale Ashok Pillar" (Cakes n More 1050, 2 Oct, ₹500). Unknown whether these are Tharunam's.

The system must model locations generically: shop (with counters), godown, home store, central kitchen, staff kitchen. A new shop or kitchen is configuration, not code.

### 2.4 Brands and the franchise relationship
| Brand | Type | Notes |
|---|---|---|
| Madras Coffee House (MCH) | Franchise | Coffee, tea, bakery, snacks. Brand sells supplies at a markup (tea powder ₹550/kg from brand vs ₹290/kg bought in bulk; MCH tissue ₹40 from brand vs ₹23.50 printed by Tharunam). Royalty booked at 6% |
| Mansukh | Franchise | Chaats, juice. Brand central kitchen ("Flavourstec Kitchen") supplies samosa, kachori, cutlet, gravies, chutneys. Royalty 5% |
| Milkyway | Franchise | Shakes, desserts. Melcan supplies. Royalty 6% |
| Juice World | Franchise (Avenue) | Fruit juices. Royalty 3% |
| Gun Momo | Franchise (Avenue) | Momos. Brand kitchen ("Old Touch Foods") challans show quantities only, no prices. Royalty 3% |
| Jalapeño Bros | **Own brand** (Avenue) | The long-term focus. Plan: exit franchises over time and scale Jalapeño Bros as a franchisor. No royalty |

Billing at the counters runs on the brands' **Petpooja** POS. Tharunam designs and prints its own branded disposables (cups, tissue, boxes) to cut cost versus buying from the brand.

Brand-side staff refuse to handle other brands' stock even when they share a counter or room. Staffing is mostly North Indian labour; some notes and bills are in Tamil. The UI needs English, Hindi and Tamil.

**Design implication:** the system must work across brands it doesn't control, and be reusable later as Jalapeño Bros' own franchise operating system.

---

## 3. The problem, with evidence

### 3.1 The money
- Revenue about ₹60L/month; expected margin 20%; actual about 10%; gap about ₹6L/month, ₹72L/year (client-stated, unverified; confirming it is the audit's first task).
- Food cost target 35% + 2–3% disposables/wastage. Net margin target 16–25%.

**Food cost as stated by Depesh (14 Dec):**
| Brand | As shared | Note |
|---|---|---|
| MCH | 40%+ including disposables, sometimes higher | Target 40% total including disposables |
| Mansukh | 40% | |
| Milkyway | 35% | |
| Juice World | 35% | |
| Jalapeño Bros | 30% | |
| Gun Momo | 30–40% expected; actually about 45%, sometimes 50% | Biggest gap |
Unclear whether these are actuals or targets, and whether disposables are inside them (§16).

**"All-in" food cost computed from the P&Ls** (food-cost line + godown transfers or disposables, ÷ gross sales; includes staff food and wastage, so not clean):
| Zone | Shop | Sep sales | Sep all-in | Oct sales | Oct all-in |
|---|---|---|---|---|---|
| Avenue | MCH | ₹5.15L | 51.3% | ₹6.02L | 49.5% |
| Avenue | Mansukh | ₹4.15L | 46.9% | ₹4.48L | 39.5% |
| Avenue | Milkyway | ₹4.98L | 31.4% | ₹5.38L | 39.4% |
| Avenue | Juice World | ₹3.83L | 38.4% | ₹3.73L | 57.3% |
| Avenue | Gun Momo | ₹4.89L | 53.9% | ₹5.08L | 51.8% |
| Avenue | Jalapeño Bros | ₹2.40L | 45.2% | ₹2.57L | 50.3% |
| Kathipara | MCH | ₹14.67L | 42.2% | n/a | n/a |
| Kathipara | Mansukh Chaats | ₹9.41L | 40.7% | n/a | n/a |
| Kathipara | Milkyway | ₹11.80L (+₹0.69L others) | 39.0% | n/a | n/a |
| Kathipara | Mansukh Juice | ₹4.19L | 60.0% | n/a | n/a |

### 3.2 Where the leaks are (observed)
1. **Short deliveries marked on paper, never claimed.** About 20 cases across outside vendors and the godown's own transfers, Sep–Nov. Examples:
   - S.R. Traders: cauliflower "not came" (30949), capsicum (30772), muskmelon (31020), tomato "not received" on 31800/31801/31802.
   - Flavourstec 10539: 60 samosa billed, "53 received".
   - Melcan MF6612: softy mix 30 L struck, "20" written, full ₹5,280 billed.
   - Godown (J.S Ventures):
     - ranch dressing 5→2 (2532); staff rice 15 kg→11 kg (2533); sweet corn "not came" (2632); tortilla wraps 10→8 (2681)
     - jam 7→5 and ragi biscuit 5→4 (2579); plates 200→150 (2585)
     - staff masoor dal 2 kg→250 g and soya chunks 2→1 (2539); "newspaper missing" (2540)
     - brown sugar and ketchup 2→1 (2523); "Blue Mojito not received" (2520); "filter/strainer – no invoice, no receiving" (2574)
2. **Overbilling and keying errors.**
   - S.R. Traders 31030 (12 Oct, Jalapeño Bros): parsley 100 kg × ₹220 = ₹22,000, hand-circled; should be 0.1 kg (₹22). About ₹21,978 over.
   - Flavourstec 10910: 11 kg sweet chutney where other lines are about 1.1 kg (about ₹940 over).
   - S.R. Traders 31999: 12 kg cabbage (normally about 1 kg).
   - Black grapes at ₹540–550/kg.
3. **Internal transfer prices typed by hand.** The godown bills the same item at different prices on the same day:
   - sugar ₹52 vs ₹62/kg; Levista coffee 200 g ₹220 vs ₹280; nitrile gloves ₹250 vs ₹320
   - coriander powder 50 g ₹10 vs ₹15; lemon tea ₹161 vs ₹181; paper straws ₹75 vs ₹80; bill roll ₹35 vs ₹39
4. **Handwritten vendor estimates that don't add up.** Cakes n More estimates 1273, 1280, 1294, 1424, 1475, 1490, 1569, 149? and 151? have totals that differ from their lines or were struck out and rewritten. Often the gap is exactly a sweet-bun line added after the total.
5. **Price drift on the same item.**
   - Cakes n More: brownie ₹35/₹44; bread ₹80/₹85/₹88.
   - S.R. Traders: lemon ₹80–130/kg; figs ₹45–140/box; mint ₹7–12.
   - J.S.M: Blue Curacao ₹251–283.
6. **Vendor balances nobody reconciles.**
   - Vethaa milk: Kathipara account ₹4.0L (2 Oct) → ₹7.29L (10 Oct) → ₹3.36L (12 Oct) → ₹6.33L (6 Nov) → ₹4.72L (8 Nov) → ₹64k (22 Nov). Avenue account ₹4.20L (2 Sep) → ₹5.80L (6 Oct), growing ₹11–17k/day while Avenue MCH's own bill is ₹1.5–3k/day.
   - No receipts appear on any bill.
7. **Missing bills.** No Kathipara bills from any vendor on 7, 16, 17, 19 Nov (and almost none on 27 Oct). Avenue Centre Shop has bills only for 25 Sep – 7 Oct. Gun Momo is almost absent from Drive.
8. **Staff food, EB and water counted as food cost.** This pushes food cost to 50–55%. Staff eat at the Kathipara shop; staff food is invoiced by the godown to separate "staff" parties (MCH Staff Kathipara, Gun Momo Staff, Avenue Staff Food, Jalapeño staff).
9. **No stock counts at all.** Depesh is introducing daily counts.
10. **Brand markups.** 20–40% on supplies bought through brands. Milk through the brand is ₹4–5/L more (at about 100 L/day across 2 shops, about ₹400/day).
11. **Cash tied up in bulk stock.** Bulk buying (better MOQ rates, e.g. tissue 30% cheaper at 1,000 packets) holds about 45 days of stock; vendors are on bill-to-bill, 10-, 15-day and monthly cycles.
12. **Vendor terms live in two people's heads.** When Saravanan is out "for two days", nobody knows who to pay or when. Vendors chase by phone.
13. **WhatsApp as the system.** Many overlapping groups; discrepancies, orders and stock all mixed. Depesh recommended Slack for leadership (WhatsApp stays for floor staff).
14. **GST.** Much buying is cash and unbilled. Depesh recommended moving to GST bills now, ahead of expected slab changes.

### 3.3 The P&L spreadsheets are not a source of truth
Data-quality issues found (from `claude/document-index.md`):
1. Godown cost treated differently each month (Sep: separate line incl. 5%; Oct: folded into food cost excl. 5%).
2. A flat 5% added on godown transfers outside the invoices (invoices show 0% GST on most lines). Probably the godown → shop markup: confirm.
3. Hard-coded lump sums inside formulas. Examples: Centre Oct MCH `=L34+…+88394+1000`; Gun Momo Oct `=G34+13851+35751`; Jalapeño Bros Sep/Oct with 6–7 hand-typed figures. No audit trail.
4. SUM ranges that miss days (Centre Oct drops 31 Oct; Gun Momo Sep stops at 28 Sep; JB Sep at 29 Sep; JB Oct at 29 Oct).
5. Some shops' margin computed on gross sales, others on net of 5% GST.
6. JB Oct net sales = gross − 5% + ₹5,980, unexplained.
7. Column slip: Centre Oct Juice World disposables (₹9,082) sit in "Others".
8. October Juice World total formula `=SUM(O:Y)` for 11–20 Oct includes Mansukh and Milkyway columns: Juice World purchases overstated by about ₹51,800. Juice World's own vendor column V is never counted.
9. No rent, EB or CAM in Gun Momo, JB or any Kathipara P&L.
10. Royalty booked inconsistently (net vs gross).
11. Godown vs P&L mismatches (Centre Oct Milkyway ₹3,600 low; Kathipara Juice Sep about ₹19k high).
12. Godown party names not clean ("Kathipara" / "Kathiparapan"; duplicate JB staff parties).
13. Stale tab names (Oct file tab named "September 2026", etc.).
14. Shared petty cash split /6 across counters, but only some counters receive the shares.

**Depesh's rule (15 Dec):** the P&Ls are adjusted to make the numbers tally; the hand-typed lump sums are plugs. Use them only as rough context. The system must produce the P&L from captured data, not have it typed in.

---

## 4. Goals, non-goals, success measures

### 4.1 Goals
1. Every delivery checked at the door (godown or shop) against its bill, with a photo, by the receiver.
2. Every godown transfer confirmed by the receiving shop; discrepancies logged and owned.
3. One price list: one purchase price and one transfer price per item and unit. No hand-typed transfer prices.
4. A nightly closing count of 10–15 high-value items per shop; full count weekly; godown count monthly. Wastage logged before the count.
5. Recipes for every menu item; Petpooja sales × recipe = expected use; actual use from stock movements; slippage per item, shop and day.
6. An owner dashboard showing food cost and slippage by shop and zone, worst first, every morning.
7. A claims ledger: every short or wrong delivery becomes a claim and is netted off before the vendor is paid.
8. Vendor dues by payment cycle, and statement reconciliation (e.g. Vethaa).
9. Staff food, wastage, disposables and godown markup each on their own line.
10. The P&L produced from captured data.

### 4.2 Non-goals (this phase)
- Replacing billing/POS (Petpooja stays).
- Accounting and GST filing (we export for the accountant).
- Attendance and HR (separate workstream, §15). Monthly salaries per person and shop are in (30 Dec 2026), kept apart, so the P&L has them.
- Food mall operations (housekeeping, valet, security, leasing, rent flows), scoped separately.
- Central kitchen production planning: design for it, build later.
- Ordering portals of the franchise brands.

### 4.3 Success measures
| Measure | Target |
|---|---|
| Food cost | 35% of sales + 2–3% disposables/wastage, per shop |
| Deliveries checked at the door | 100% at godown and shops |
| Night counts submitted | ≥95% of shop-nights |
| Short deliveries claimed | Raised within 48 h; deducted before payment |
| Slippage visible | Per shop, by next morning |
| Bills captured | No day without bills for a shop that traded |
| The test | **Did the slippage stop?** Whether the ₹6L/month came back, not whether a dashboard was delivered |

---

## 5. Users and roles

| Role | People | Does | Device |
|---|---|---|---|
| Owner | Sattar and partners | Morning dashboard, approve payments, see claims, compare zones | Phone, laptop |
| Finance / accounts | Tara (likely) | Vendor dues by cycle net of claims, statement reconciliation, payments log, exports | Laptop |
| Godown team | Saravanan + godown staff | Receive vendor deliveries, send transfers, record home-store stock, monthly count | Phone |
| Store in-charge | One per shop (10) | Receive direct deliveries, confirm transfers, log wastage, night count, raise indents | Shared shop phone |
| Discrepancy owner | Nawaz | Owns every short/wrong delivery until closed; chases godown and vendors | Phone |
| Data entry | "A few people" (TBC) | Bill photo intake, back-office corrections | Laptop/phone |
| V-BOG admin | Depesh / team | Configure items, recipes, prices, locations; audit | Laptop |

Permissions: shop users see only their shop. Godown users see godown and transfers. Owners and finance see everything. Every edit is logged with who, when, old value and new value. Prices and recipes can only be changed by owner/admin, with a reason.

Language: English, Hindi, Tamil. Item names carry local aliases (e.g. Verkadali = groundnut; Tamil names on credit slips).

---

## 6. How things work today

### 6.1 Stock flows
1. **Brand → godown:** brand dry goods with shelf life (powders, biscuits, branded disposables).
2. **Brand → shop:** brand perishables (Mansukh/Flavourstec samosa, cutlet, kachori, bhaji, gravies; Gun Momo kitchen items).
3. **Own vendors → shop:** perishables (milk, puffs/bakery, vegetables, fruit, mini samosa) and local purchases (water, goli soda).
4. **Other vendors → godown or home store:** disposables, packaging, provisions, frozen (J.S.M), FMCG.
5. **Godown → shop:** transfer tax invoice from J.S Ventures, sequential numbers (Sep: 2250–2530; Oct: 2510–2775), at transfer price. About 2,470 lines a month. The godown report adds 5% on top. Every transfer shows "Received ₹0".
6. **Godown → staff parties:** staff food items invoiced to "staff" parties.
7. **Home store → shop:** items collected "from Saravanan sir house" (noted by hand on transfer invoices).

Perishables bought centrally (e.g. 100 kg) are split between shops weekly by the godown.

### 6.2 Tools in use
- **Petpooja:** billing at counters on brand accounts. Used for billing only. Ownership and export access per shop unknown. A "POS SaleReport" xlsx (Sep and Oct) exists in the purchases folder.
- **Vyapar:** warehouse movement / godown invoicing (a Vyapar installer was in the Drive folder). Not used fully; doesn't talk to Petpooja.
- **Excel P&Ls:** one per shop per month; daily sales; daily purchases by vendor; monthly summary (sales, GST, food cost, salary, rent, EB, CAM, staff room, godown, royalty, balance, %).
- **Godown stock reports (Excel):** item-level transfer lines with party, item, qty, unit price.
- **Paper bills:** printed vendor invoices, handwritten estimates, Tamil credit slips; checked with ticks, circles and notes.
- **WhatsApp groups:** orders, discrepancies, stock; exportable.

### 6.3 Vendors
**Payment cycles (tentative, Depesh 14 Dec):** milk weekly; J.S.M monthly; S.R. Traders every 10 days; mini samosa weekly; Yousuf Store provisions bill to bill; Mansukh kitchen weekly; Rajkumar/Cakes n More every 15 days.

**Vendor list v2 (image, 15 Dec):**
| # | Vendor | Mode | Cycle | What / for whom (from bills where known) |
|---|---|---|---|---|
| 1 | Olivia Enterprises | Account | Monthly | Fruits; Kathipara MCH, Mansukh Juice |
| 2 | Nithya Milk Traders | Account | Weekly | Milk, MCH Kathipara; billed to Vel Chakra; **bills show quantity only, no price**. Possibly = "Arogya" |
| 3 | Vetha Milk (Vethaa Foods, Porur) | Account | Weekly | Full-cream milk 3 L cans at ₹210 (₹70/L); MCH both zones; billed to Vel Chakra / New Vel Chakra |
| 4 | A.S. Hospitality | Account | 15 days | MCH Kathipara |
| 5 | Cakes n More (Rajkumar) | Account | 15 days | Puffs, rolls, cakes, pav bun, bread, brownies, donuts, mousse; MCH, Mansukh, Milkyway; handwritten estimates, two bill books |
| 6 | SBA Parrys Bakers | Account | Monthly | Bakery |
| 7 | Mini Samosa (Saravanan) | Account | Weekly | Mini samosa at ₹2.50; weekly cash memo |
| 8 | S.R. Traders (Koyambedu) | Account | 10 days | Vegetables and fruit; printed invoices naming the buyer shop; mostly CREDIT, some CASH; GSTIN 33DASPS4196A1ZE |
| 9 | J.S.M Trading and Co | Account | Monthly | Frozen, syrups, sauces, cheese, fries; mostly Milkyway Kathipara; the biggest supplier (about ₹1.37L/month) |
| 10 | Melcan Food Venture | Account | Immediate | Milkyway, both zones; GST tax invoices |
| 11 | Flavourstec Kitchen | Account | Weekly | Mansukh brand kitchen, both zones; thermal receipts with GST and delivery charges |
| 12 | Alandhur Bhai | Account | Bill to bill | Possibly = Yousuf Store (provisions) |
| 13 | Vipul | Cash | Monthly | ? |
| 14 | Emjee (Winleaf tea) | Account | 10 days | MCH tea; billed to "Saravanan (MCH)" |
| 15 | K.G Agency | Account | 15 days | FMCG, to godown |
| 16 | Lintas Agencies | Account | Bill to bill | Maggi/FMCG |
| 17 | Gun Momo Kitchen (Old Touch Foods) | Account | 15 days | Gun Momo brand items; challans with quantities only |
| 18 | Namma Bhoomi | Cash | 15 days | ? |
| 19 | S.K.B | Account | Monthly | ? |

Also seen on bills: Zomato Hyperpure (Jalapeño Bros), SVS Traders / Chill Pop goli soda (888 bottles at ₹20 on 9 Oct), A1 SKC (butter 200 × 500 g, ₹61,950 incl. GST, 22 Oct), Sakthivel Traders (atta, palm oil, to godown), Kumaran Enterprises (lemon tea), Juiceworld Fresh'n'Juicy Warehouse (ice-cream tubs), a "Chandra?" Tamil credit account (groceries/packaging, about ₹1.46L Aug–Nov, running balance), curd vendor (Avenue P&L).

### 6.4 MCH godown → store price list (purchase prices at godown, sheet of 11 Dec)
64 items plus 9 staff-lunch items; full table in `data/mch_price_list.md`. Units are missing for most items (open question). Confirmed: tea powder ₹290/kg. The staff-lunch items (rice, masoor dal, turmeric, coriander, chilli, curry masala, salt, soya chunks, Roobini oil) must be tagged staff food, not food cost.

### 6.5 Meeting notes worth keeping (kickoff, 11 Dec 2026)
- Inventory inward must be checked first (e.g. ordered 10 kg, got 8 kg: the loss is at raw material level before any shop).
- Depesh's reference: at a scrap client, two weighing scales are tracked and any discrepancy shows on a real-time dashboard.
- Bulk procurement: MOQ discounts (tea powder ₹290 vs ₹550 from brand); about 45 days of stock held; questions of working capital versus vendor credit.
- Kathipara shops are about 100 sq ft, 10–12L expected sales each, all disposables.
- Kathipara staff cook inside the shop (EB, water and food all load the shop P&L); the plan is a centralised kitchen for staff food.
- People problems:
  - Brand-side staff refuse cross-brand work; North Indian labour dependence.
  - No salary structure or growth path; no PF/ESI; bonus timing argued (Diwali vs Pongal); want percentage-based bonus.
  - Reference model: California Burrito (shirt-colour levels, training institute, 200 g rice every time).
  - Need a pipeline of trained staff so managers can enforce standards.
- "Three clicks, not three phone calls"; "three layers from management to customer"; decision speed costs money (7 people × 1 hour × revenue rate).
- Partners' earnings aren't growing despite effort. Several stores were closed at a loss; no expansion until stable.
- Communication: about 10 WhatsApp groups for this alone; move leadership to Slack (₹200/person/month approx.); keep WhatsApp for floor teams.
- GST: go white now; expected slab changes (5% removed, 12/18 consolidation); penalty risk on cash purchases.

---

## 7. Domain model

Design for a bought inventory core *or* our own. All entities carry `org_id`, timestamps and `created_by`/`updated_by`. All money in paise (integer). All quantities in the item's base unit with conversions.

| Entity | Key fields | Notes |
|---|---|---|
| **BillingEntity** | name, GSTIN, address, approved (bool) | Tharunam Business Solutions LLP, J.S Ventures, Vel Chakra, New Vel Chakra… Bills to a non-approved name are flagged |
| **Zone** | name | Kathipara, Avenue |
| **Location** | type (shop, godown, home_store, central_kitchen, staff_kitchen), zone, name, address, aliases[] | Aliases map bill text ("JUICE KATHIPARA", "Mansukh Guindy", "Halapeno Bros Avenue Food Court Kovilampakkam") |
| **Brand** | name, franchise (bool), royalty_pct, royalty_basis (net/gross) | |
| **Counter** | location, brand, petpooja_outlet_id, cost_allocation_share | Centre Shop has 4 brand counters + Others |
| **Party** | type (counter, staff, others), location | For transfers: "MCH Staff Kathipara" is a staff party |
| **Vendor** | name, aliases[], gstin, mode (account/cash), cycle (bill_to_bill, weekly, 10d, 15d, monthly, immediate), bill_style (printed, thermal, handwritten_estimate, credit_slip, qty_only_challan), default_billing_entity, serves[] (locations/brands), delivers_to (godown/shop) | |
| **Item** | name, aliases[] (incl. Tamil/Hindi), category (beverage_raw, food, bakery, disposables, packaging, spices, provisions, housekeeping, hygiene, equipment, serveware, staff_food), base_unit, high_value (bool), shelf_life | |
| **UnitConversion** | item, unit, factor_to_base | Packs, crates (Vethaa: crates of 5 × 3 L), kg/g, L/ml, pcs |
| **PriceList** | type (purchase, transfer), item, vendor? (purchase), location/party? (transfer), price, unit, valid_from, valid_to, set_by, reason | One active transfer price per item per date |
| **MenuItem** | brand, petpooja_item_id, name, selling_price | |
| **Recipe (BOM)** | menu_item, components[{item or sub_recipe, qty, unit}], yield, version, valid_from | Multi-stage (e.g. decoction, gravies) |
| **PurchaseBill** | vendor, billing_entity, bill_no, bill_date, mode (credit/cash), location_received, lines[], printed_total, tax, round_off, delivery_charge, photos[], source (photo, upload, api), status | Multi-page; one photo may hold several bills |
| **PurchaseBillLine** | item, qty_billed, unit, rate, amount, gst_pct | |
| **Receipt (GRN)** | bill or transfer, received_by, received_at, lines[{qty_received, condition, note}], photos[] | qty_received ≠ qty_billed creates a Claim |
| **Claim** | against (vendor or godown), source line, qty_short, value, reason (short, wrong_item, damaged, overbilled, price_mismatch), owner (Nawaz), status (open, sent, credited, written_off), resolved_by, credit_note_ref | Netted off against vendor dues |
| **Transfer** | from_location (godown/home_store), to_party, transfer_no, date, lines[{item, qty, transfer_price}], status (draft, dispatched, received, disputed, closed) | Prices from PriceList; no free-typed price |
| **Indent** | from_party, to_location, lines, status | Shop requests to godown (optional in phase 1) |
| **StockCount** | location, type (nightly, weekly_full, monthly_godown), counted_at, counted_by, lines[{item, qty}], late (bool) | Tonight's close = tomorrow's opening |
| **Wastage** | location, item, qty, reason (expired, spilled, damaged, returned), logged_by, logged_at | Logged before count |
| **StaffMeal / StaffIssue** | location/party, items, qty | Separate from food cost |
| **SalesDay** | counter, date, menu_item, qty, gross, net, gst, discounts | From Petpooja |
| **Payment** | vendor, amount, date, mode, reference, bills_covered[] | |
| **VendorStatement** | vendor, period, opening, closing, lines | For reconciliation (Vethaa) |
| **Expense** | location/counter, type (rent, EB, water, CAM, salary, royalty, petty_cash), amount, period, allocation_rule | For the generated P&L |
| **AuditLog** | entity, id, field, old, new, by, at, reason | Everything |

---

## 8. Functional requirements by module

### M1. Bill intake (photo → structured bill)
- Capture: phone camera at receiving; bulk upload (Drive folder, WhatsApp export); later vendor e-invoice/email.
- Extract vendor, bill no, date, buyer/ship-to, lines, totals, tax, balances, using OCR + LLM, then human confirmation. Handle these bill styles:
  - printed GST invoices (S.R. Traders, Melcan, J.S.M PDFs, A1 SKC e-invoice)
  - thermal receipts (Flavourstec; faded lines)
  - handwritten estimates (Cakes n More; rates absent, totals rewritten, lines offset from item names)
  - Tamil handwritten credit slips with running balance carried forward (sum new lines only; never sum printed totals)
  - quantity-only challans (Nithya milk, Old Touch Foods), which need a rate card
  - multi-page bills where page 2 has no number (match by subtotal)
  - one photo with slips hidden under the main one
  - printed bills where value columns are offset one row from item names (match by order, check total)
  - bills with a delivery charge line
  - bills with "Op. Bal / Cl. Bal / Last receipt" fields (store balances)
- Checks on every bill:
  - lines sum = printed total (± round-off); else TOTAL MISMATCH
  - qty × rate = amount
  - rate vs last rate for vendor+item (drift %, configurable threshold) and vs price list
  - unit sanity (qty outliers, e.g. 100 kg parsley): flag LIKELY KEYING ERROR
  - duplicate (same vendor + bill no + date)
  - billed-to entity approved?
  - date sanity (e.g. printed 01-Jun-2025 inside a Nov sequence)
  - buyer → location mapping via aliases
- Hand marks (ticks, circles, crosses, "not came", corrected qty) are captured as receipt discrepancies.
- Unclear bills go to a review queue (mirrors Drive "_Unclear bills - to clarify").

### M2. Receiving at the door (godown and shops)
- The receiver opens the bill (from photo or vendor pre-entry), ticks each line, or enters a received qty / marks "not received" / "wrong item" / "damaged", with optional photo.
- Any difference creates a Claim automatically (value = qty_short × bill rate + tax share).
- Received stock posts to the location's inventory at purchase price.
- Works for direct-to-shop perishables (milk, bakery, veg, brand kitchen) and godown receipts.
- Target: under 60 seconds for a 6-line bill.

### M3. Godown transfers
- The godown creates a transfer to a party (counter or staff party); lines and prices come from the active transfer price list (no free typing; override needs owner approval + reason).
- Dispatch → shop confirms per line (tick, or enter qty received); differences create a Transfer Discrepancy owned by Nawaz; the shop is charged only for received qty.
- Support transfers from the home store (Saravanan's house) as a location.
- Transfer numbers continue the current J.S Ventures sequence or map to it.
- The 5% markup (or per-item markup) is configurable and reported separately as godown margin.
- Replaces discrepancy messages on WhatsApp; optional WhatsApp notifications out.

### M4. Price list
- Purchase price per vendor+item+unit (from latest confirmed bills, editable with reason).
- Transfer price per item (optionally per zone/party) with validity dates.
- Alerts: vendor price change > threshold; same item two transfer prices same day (should be impossible); vendor price above other vendors for same item.

### M5. Night count and wastage
- A count list per shop: 10–15 high-value, fast-moving items (configurable); full list weekly (Sunday night); godown full count monthly (last day).
- Rules:
  - wastage first
  - count after close
  - submit within 30 minutes of close
  - nothing moves after the count (late deliveries post to next day)
  - tonight's close = tomorrow's opening (no morning count)
- Partial units: quarters (¼, ½, ¾) or weight if a scale exists.
- Flag at entry if a count is far from expected (from sales); ask for recount, keep both values.
- Missing count by deadline: alert store in-charge, then Nawaz/manager next morning. Owner dashboard shows "count missing".
- Manager spot-checks 2–3 shops a week by recount.

### M6. Recipes and slippage
- Recipe per menu item per brand (grams/ml per sale), versioned. Sub-recipes (decoction, gravy).
- Daily Petpooja sales per counter (API or export).
- **Expected use** = Σ(units sold × recipe qty).
- **Actual use** = opening count + receipts (bills + transfers in) − transfers out − closing count.
- **Slippage** = actual − expected, per item, valued at purchase cost.
- Classify where possible: logged wastage, short deliveries (from M2/M3), staff issues, over-portioning (residual on recipe items), unexplained.
- Tolerance per item/brand (default 3% of sales overall); flag above.
- Staff food: issued to staff parties, excluded from food cost.

### M7. Owner dashboard and reports
Screens are mocked in the demo canvas (§17):
1. **Dashboard:**
   - KPIs: yesterday's sales, food cost %, slippage ₹, open claims ₹
   - shops worst first (zone, sales, food cost %, slippage, count submitted?)
   - "needs you today" alerts
   - Kathipara vs Avenue on shared brands
2. **Shop slippage:** expected vs actual, items by gap, where it sits, data completeness for the week.
3. **Claims and vendor dues:** open claims by status; vendors due this week by cycle, less claims; statement mismatches.
4. **Food cost by shop/brand/zone over time**; split into food, disposables, wastage, staff food, godown markup.
5. **Generated P&L per shop/month:**
   - sales (gross, net of GST), food cost, disposables, wastage, salary, rent, EB, water, CAM, royalty (correct basis), godown markup
   - shared costs allocated by rule (e.g. Centre Shop equal split; petty cash allocated fully)
   - no typed plugs
6. **Price drift report**; **vendor scorecard** (short-delivery rate, price changes, total mismatches).
7. **Missing data report:** days with no bills per vendor/shop, missing counts, unsynced sales.
Everything exportable (CSV/XLSX); daily summary to owners on WhatsApp/Slack. Each number traceable to its bills/counts in ≤3 clicks.

### M8. Vendor dues, payments and reconciliation
- Dues per vendor per cycle (bill-to-bill, weekly, 10d, 15d, monthly, immediate), net of open claims.
- Payment log (who, when, mode, reference) against bills.
- Statement reconciliation: compare vendor-stated balances (e.g. Vethaa Op/Cl balances printed on bills) with our ledger; flag mismatch; handle accounts that cover multiple outlets/entities.
- Cash vs credit tracking; push toward GST bills (report % of spend without GST bill).

**Agreed 30 Dec 2026 (built, see SYSTEM.md):**
- Delivery notes are signed by whoever takes the goods, or Nawaz; a shop's note goes to Nawaz to approve, flag or send back. Photos of the bill and of the lot, none per item.
- A bill whose paper copy the accountant has not received cannot be paid unless an owner or admin authorises it with a reason. Payments are a separate section; the accountant sees only bills and payments.
- Nawaz has full admin rights for now. Vendors deliver to shops or to the godown, both signed the same way.
- Dashboard: money in (all payment types and the night cash count), food the sales should have used, slippage, each opening down to the document.
- Shop orders to the godown and purchase orders to vendors (was M9) are in.

### M9 (later). Central kitchen, HR hooks
- Central kitchen: production batches (inputs → outputs), transfers of prepared items, staff meal production.
- People data (staff per shop/role) only as needed for cost allocation; HR is a separate workstream.

---

## 9. Key calculations and rules
- **Valuation:** purchase cost (FIFO or weighted average; decide, default weighted average); transfer price only for shop billing and godown margin.
- **Food cost %** = (opening stock + purchases + transfers in at purchase cost − closing stock − staff issues − transfers out) ÷ net sales. Report gross-sales basis too, labelled.
- **Disposables/wastage** reported separately (target 2–3%).
- **Godown margin** = Σ(transfer price − purchase cost) × qty.
- **Royalty:** per brand, rate and basis configurable (MCH 6%, Mansukh 5%, Milkyway 6%, Juice World 3%, Gun Momo 3%, JB 0%: confirm).
- **GST:** store tax per line; food cost excludes recoverable input tax where applicable (confirm treatment with accountant).
- **Allocation rules:** configurable per shared cost (equal split, sales share, area).
- **Slippage tolerance:** configurable per item and brand.
- **Dates:** business day ends at close; late deliveries roll to the next day.

---

## 10. Integrations
| System | Direction | What | Status |
|---|---|---|---|
| Petpooja | In | Daily item-level sales per counter | Brand-owned accounts; API/export access unknown per shop (§16). Fallback: daily report upload or emailed report parsing |
| Petpooja inventory module | Evaluate | Could be the inventory core if Tharunam has admin access | Test in weeks 1–6 |
| Restroworks (Posist) | Evaluate | Alternative inventory core (indents, GRN, recipes, variance) | Test in weeks 1–6 |
| Vyapar | In/out | Current godown invoicing | Keep, feed or replace (weeks 1–6) |
| Google Drive | In | Bill photo folders; existing ledger | Live (links §17) |
| WhatsApp | In/out | Bill photos in; alerts and daily summary out | WhatsApp group exports available |
| Slack | Out | Leadership alerts | Recommended |
| Accountant / Tally | Out | Bills, payments, claims export | Format TBC |

---

## 11. Non-functional requirements
- **Mobile-first**, works on cheap Android phones; shared shop phone with per-user PIN.
- **Offline-tolerant:** queue entries without network; sync later.
- **Languages:** English, Hindi, Tamil; icons and numbers over text; big touch targets (≥44 px).
- **Speed:** each floor task < 1 minute; night count < 10 minutes.
- **Audit trail** on everything; no silent edits; soft delete only.
- **Roles and data isolation** per location.
- **Photos stored** with bills, receipts and claims (evidence for vendors).
- **Configurable** locations, brands, counters, vendors, items, units, recipes, prices, cycles, thresholds.
- **Cost-aware:** low hosting cost; no heavy per-seat licences for floor staff.
- **Data export** always available. Indian number formatting (₹1,23,456), DD MMM dates, IST.
- **Privacy:** staff and vendor data only as needed.

---

## 12. Rollout
Fits The Operations Audit's 90–120 day programme.
- **Weeks 1–6, process:**
  - item master with units and aliases
  - one price list
  - recipes for every menu item
  - night-count routine on paper
  - named people per role
  - vendor master with terms
  - buy-vs-build test
  - Petpooja access
- **Weeks 7–11, build and deploy, module by module:**
  1. Bill intake + receiving + godown transfers + claims.
  2. Counts + wastage + price list.
  3. Slippage + dashboard + vendor dues + generated P&L.

  Pilot: Kathipara godown + its 4 shops, then Avenue.
- **Weeks 11–17, training and tail:** each person trained on their own phone; stay until counts arrive nightly without chasing. Christmas/New Year fall inside, which is why 90 days runs to 120.
- **Data seeding:** import the existing ledger (717 bills, 4,440 lines, Sep–Nov) as history for vendor prices, aliases and baselines; import godown Sep/Oct item-level transfers.

---

## 13. Buy vs build
- Default: **buy the inventory core** if it passes, **build the middle layer**:
  - cross-brand sales join
  - receiving and claims as described
  - transfer confirmation
  - slippage classification
  - owner dashboard
  - generated P&L
  - vendor reconciliation
- Evaluation criteria for a bought core:
  - multi-location incl. godown and home store
  - transfer price lists
  - GRN with short-receipt claims
  - recipes/BOM multi-stage
  - variance reports
  - API/export
  - works with brand-owned Petpooja
  - mobile UX for floor staff
  - Tamil/Hindi
  - cost
- Do not over-build. Simple systems get used; over-built ones do not.

---

## 14. Commercial context (from The Operations Audit, Oct 2026)
- Audit: ₹85,000 + GST, on site, led by Depesh; rolled into the programme fee.
- Programme: ₹3,00,000 to ₹4,25,000 + GST for 90–120 days including everything built; cap ₹4,25,000. Paid in instalments every 20–30 days; the last instalment (₹25,000–₹34,000) is paid only when the client is satisfied.
- Optional annual maintenance after. Third-party software subscriptions (if any) billed by that vendor to the client (draft, to confirm).
- V-BOG: Vyas Business Operations Group, Coimbatore, GSTIN 33CIHPD8962P1ZN.

Build effort must fit this budget.

---

## 15. People / HR workstream (context, separate scope)
- No salary structure, levels or growth path. No PF/ESI. Bonus timing and amount ad hoc; the partners want a percentage basis.
- Brand-side staff refuse cross-brand tasks; staff threaten to complain to brands when pushed; turnover fear stops managers enforcing standards.
- Wanted: a trained staff pipeline, levels (trainee → billing → cash → area), a training programme (California Burrito's "institute" and shirt levels as the reference), and retention.
- Staff housing and food to move to the Avenue central kitchen/dorm when it opens.
- The system should later hold staff per shop/role for cost allocation and growth tracking. Not in this build.

---

## 16. Open questions (blockers marked ★)
**Company and entities**
1. ★ Relationship of J.S Ventures, Vel Chakra Coffee and New Vel Chakra Coffee to Tharunam.
2. ★ Vethaa balances on both accounts: Tharunam's payment records Sep–Nov; which other outlets bill to these accounts.
3. Avenue owes godown ₹6.59L (Sep + Oct): internal; settled?
4. Emjee and SBA bills in Saravanan's personal name: move to company name?
5. Juice World Thalambur and Chai Wale Ashok Pillar: Tharunam outlets?

**Godown and pricing**
6. ★ Godown markup: flat 5% or per item?
7. Units for the MCH price list; sugar sachet pack size.
8. Godown-to-store lists for the other brands.
9. Why two transfer prices for one item on one day?
10. Home-store stock: what is there, how recorded?

**Vendors**
11. Which shops each vendor serves; godown or shop delivery; GST bill yes/no.
12. Vendor mapping: Nithya = Arogya? Flavourstec = Mansukh Kitchen? Alandhur Bhai = Yousuf Store? And what do Vipul, Namma Bhoomi and S.K.B supply?
13. Saravanan (samosa) ≠ Saravanan (partner)?
14. Vegetables: cash and carry vs credit — which is the rule?
15. ★ Gun Momo kitchen and Nithya milk rate cards (bills show no prices).
16. Regular or one-off: Zomato Hyperpure, SVS/Chill Pop, A1 SKC, Sakthivel, Kumaran, Juiceworld Warehouse.
17. "Chandra?" credit account: whose, which shop, what items?

**Food cost and P&L**
18. ★ Per-brand food cost figures: actuals or targets; disposables inside or not; is 35% blended or per brand?
19. Kathipara Oct P&Ls; Nov P&Ls for all shops.
20. Royalty basis per brand (net vs gross).

**Systems**
21. ★ Whose Petpooja account each shop is on; can Tharunam export sales or use the API?
22. ★ Recipes: do any exist (brand or internal)?
23. Keep Vyapar?

**People**
24. ★ Named people per role (godown, each shop in-charge, data entry, accounts).
25. Staff count and salaries per shop/role (HR workstream).

**Missing data**
26. Kathipara bills for 7, 16, 17, 19 Nov and 27 Oct.
27. Avenue Centre Shop bills 8 Oct – 30 Nov.
28. Gun Momo bills (only in PDFs sent in chat: `gunmomsoctpurchase.pdf`, `gunmomosnovpurchase.pdf`).
29. Jalapeño Bros November.
30. WhatsApp discrepancy group exports.

**Unclear bills awaiting clarification** (copied to Drive "_Unclear bills - to clarify"):
- S.R. Traders 31030: parsley 100 kg.
- 19 "Chandra?" Tamil slips.
- Cakes n More 151? and 149?.
- Flavourstec 10879: faded.
- Cakes n More 1283: qty 25 vs 22.
- Nithya 40065: date blurred.
- J.S Ventures 2508: low-res.
- Stray J.S Ventures page 2 (₹4,223 vs 2540).

---

## 17. Links
**Meetings and documents**
- Kickoff meeting recording (Fathom, 11 Dec 2026): https://fathom.video/share/Dc8phWhTXCxgM5Ksa4osL5bdimGEEApC (call: https://fathom.video/calls/933270339)
- The Operations Audit (V-BOG proposal PDF, Oct 2026): provided by Depesh; facts in §14
- Software Scope (client-facing, 4-page PDF, 16 Dec 2026): "VBOG - Tharunam Ops - Software Scope.pdf"
- Demo screens (Design canvas, sample data): https://claude.ai/artifact/1dxs3DzQTxQw5uQM5LHMhx
  - 01 Owner dashboard · 02 Shop slippage · 03 Receive a delivery (phone) · 04 Godown transfer check (phone) · 05 Night count (phone) · 06 Claims & vendor dues

**Google Drive (Depesh's shared folder)**
- Root shared folder: https://drive.google.com/drive/folders/1rxVVmhvqIkFFLBZdl9V_YQwCLoM07ydK
- Tharunam folder (use this): https://drive.google.com/drive/folders/1iKPbdDzWAkv5j8VVxQMFeX2LqRmsrPys
  - purchases (656 files: bill photos, J.S.M PDFs, POS SaleReport Sep/Oct, Vyapar installer): https://drive.google.com/drive/folders/1UDl7k5F6BBS3THN0scuRsxDiAsJ1SFCq
  - provisions (Tamil credit slips; half are duplicate uploads): https://drive.google.com/drive/folders/1SuqmT8kt6DM2FIT2pK4KANTzC3Euodmg
  - purchase halapeni bros - oct (Jalapeño Bros Oct bills): https://drive.google.com/drive/folders/1Dzg4jFT8yUaop522wMVxgCcPy0PweCUz
  - Expenses - center shop (Centre Shop Sep and Oct P&L xlsx): https://drive.google.com/drive/folders/1rFwi_Rm9Ab7_KWHhggviGFHimJ7Typs5
    - centre shop September 2026 P&L: https://drive.google.com/file/d/1Jd3PaGkv2mV6CeruTBobze9zaiUXesHc
    - centre shop October 2026 P&L: https://drive.google.com/file/d/1hx2u32sJ-Aq0GKo3qvlrfVIj4iHtuxka
  - _Unclear bills - to clarify: https://drive.google.com/drive/folders/1T36iLvtYad20A3F7Rcs5mcuzDVb_zzGz
  - Bill ledger v2 (Google Sheet: Read me, Spend summary, Invoices, Lines, Date gaps, Unclear bills, Findings): https://docs.google.com/spreadsheets/d/11S0IN1Ar0Ag_6Lww_MQxHMLUXJAtu_aDpGSj878J2hA
  - Bill ledger v1 (superseded, can be deleted): https://docs.google.com/spreadsheets/d/1CnYqipPld8hrig5rfA7k2debIEtyLsd_lf2zmYnreK8

**P&L folders (owner kanagathara1983@gmail.com)**
- Avenue PNL: https://drive.google.com/drive/folders/1qbehcb7SIwVSOwbyqE0IGwts3z9JZibL
  - Centre Shop (May–Oct): https://drive.google.com/drive/folders/1MCDxGYlmRU1tax1CDZn2_7YzzlTCp0O3
  - Gun Momo (Jun–Oct): https://drive.google.com/drive/folders/1UptxjiU6zkKyEr_HR-AlV0a08tFpcR1e
  - Halapeno Bros (Jul–Oct): https://drive.google.com/drive/folders/1q07GOhfMtW8_QWgD2n47J7P-x2Yay3ZH
- Kathipara PNL: https://drive.google.com/drive/folders/1GGx7n-ANmD1L6lp1A92PtBGbiKDUmEtU
  - MCH Uptown (Apr–Sep; a "july 2026" file modified 29 Oct): https://drive.google.com/drive/folders/17Gj-4neWNFmyhL6X30_G-2vP6vTRYnfc
  - M & M Uptown (Mansukh Chaats + Milkyway, Apr–Sep): https://drive.google.com/drive/folders/1N6To99Sy83zlgSJRErxnS3DQKVK4Cl_x
  - Manshuk Juice (Apr–Sep): https://drive.google.com/drive/folders/1oPIfvkW69BsxAhv7RFNslEltoaNVISkN

**Files sent in chat only (not on Drive; ask Depesh for copies)**
- godown stock report 01-09-26 to 30-09-26 (25 MB; about 2,470 real lines; Sheet4 has about 1M empty formatted rows)
- godown stock report 01-10-26 to 31-10-26 (about 2,480 lines)
- gunmomsoctpurchase.pdf (34 pages) and gunmomosnovpurchase.pdf (28 pages)
- MCH price sheet image (project file "WhatsApp Image 2026-12-11 at 19.40.14.jpeg")
- Vendor list v2 image (15 Dec)

**claude.ai Project "Avenue - Sattar"** (living notes): `claude/project-info.md`, `claude/engagement-brief.md`, `claude/open-questions.md`, `claude/document-index.md`, `claude/food-cost-targets.md`, `claude/software-scope.md`, `vendors/vendor-register.md`, `vendors/bill-ledger-summary.md`, `brands/<brand>/{overview,vendors,price-list}.md`.

---

## 18. Data files in this pack (`data/`)
| File | What |
|---|---|
| `ledger_lines.csv` | 4,440 bill lines (Sep–Nov 2026, deduplicated). Columns: part, drive_file_id, drive_folder, vendor, vendor_confidence, billed_to_entity, buyer_on_bill, zone, shop_brand, invoice_no, invoice_date, bill_mode, line_no, item, unit, qty, rate, amount, gst_pct, invoice_total, flags. **Read from photos: verify before using as truth.** Use as seed for vendors, aliases, items, price history and test fixtures |
| `invoices.csv` | 717 bills, one row each, with line sum, printed total and flags |
| `date_gaps.csv` | Per vendor and shop: days in range with no bill |
| `unclear_bills.csv` | Bills that need clarification |
| `Tharunam_bill_ledger.xlsx` | Same as the Google Sheet |
| `mch_price_list.md` | MCH godown → store purchase price list (64 + 9 staff items) |

Use these as **test fixtures**: the bill-check rules in M1 must catch every flag already present in the ledger (short deliveries, total mismatches, parsley 100 kg, duplicate photos, different entities, price drift).

---

## 19. What to design first (suggested)
1. Data model and configuration (§7) with the two zones, 10 counters, godown, home store, staff parties, vendors and items seeded from `data/`.
2. M2 receiving + M3 transfers + claims on mobile (the highest-value leaks, no dependency on Petpooja or recipes).
3. M1 bill intake with the check rules, tested on `data/ledger_lines.csv`.
4. M5 counts, then M6 slippage once recipes and Petpooja sales are available, then M7/M8.

Keep the inventory core behind an interface so a bought tool (Petpooja inventory or Restroworks) can replace it.
