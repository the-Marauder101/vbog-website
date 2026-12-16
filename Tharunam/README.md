# Tharunam Ops

Inventory, receiving and food-cost control system for **Tharunam Business Solutions LLP (Tharunam Foods)**, built by V-BOG.

**Start here:** [`docs/PRD.md`](docs/PRD.md). Read §0 first (rules for the build), then §19 (what to design first).

## Layout

| Path | What |
|---|---|
| `docs/PRD.md` | The full product requirements: client, problem with evidence, domain model (§7), modules M1–M9 (§8), calculations (§9), integrations, rollout, open questions (§16) |
| `docs/VBOG - Tharunam Ops - Software Scope.pdf` | Client-facing 4-page scope (16 Dec 2026) |
| `docs/SOURCES.md` | Every file in the Google Drive folder, where it went, and what was left on Drive |
| `data/` | The PRD data pack (§18): bill ledger read from ~900 photos, Sep–Nov 2026. Seed data and test fixtures. **Read from photos: verify before treating as truth** |
| `source/bills-pdf/` | Vendor/godown bill PDFs: J.S.M (Sep, Oct, Nov), Gun Momo kitchen challans (Oct, Nov) |
| `source/pnl/` | Centre Shop P&L spreadsheets, Sep and Oct. Context only: hand-adjusted, never a baseline (PRD §3.3) |
| `source/pos-sales/` | Petpooja POS SaleReport, Oct 2026 (Sep is on Drive only, 25 MB) |
| `app/` | Code goes here once the stack is chosen (not created yet) |

## Build order (from PRD §19)

1. Data model and configuration (§7): 2 zones, 10 counters, godown, home store, staff parties, vendors and items seeded from `data/`.
2. M2 receiving + M3 godown transfers + claims, mobile-first.
3. M1 bill intake with the check rules, tested against `data/ledger_lines.csv` (must catch every flag already in the ledger).
4. M5 night counts, then M6 slippage (needs recipes + Petpooja sales), then M7 dashboard / M8 vendor dues.

Keep the inventory core behind an interface so a bought tool (Petpooja inventory or Restroworks) can replace it (§13).
