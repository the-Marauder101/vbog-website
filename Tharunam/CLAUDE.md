# Tharunam Ops: notes for working on this code

- Start with `CONTEXT.md`: where things stand, decisions, assumptions, what is pending. Update it at the end of every piece of work.
- Source of truth for requirements: `docs/PRD.md`. How the build meets it: `docs/SYSTEM.md`. Keep both true when behaviour changes.
- PRD rules that shape code: mark where each fact came from; primary data (bills, counts, Petpooja) over P&L sheets;
  always split by zone and shop; purchase price and transfer price are separate layers; staff food is never food cost;
  shop screens stay simple, big targets, en/hi/ta.
- Money is bigint paise in `_p` columns. Quantities are in the item's base unit; bill lines keep unit + factor (`unit_conversions`).
- Business date = IST minus `day_start_hour` (5). Use `ist_business_date()` / `businessDate()`, never `current_date`.
- All writes to documents go through Postgres functions in `supabase/migrations/0002_logic.sql` (role and place checked there,
  audit log with reason; settling, reconciling and the vendor ledger are in `0008_reconcile.sql`). Masters are edited directly by owner/admin under RLS (`0005_access.sql`). Profiles only via `staff-admin`.
- Migrations already run on the live database (0001–0023) are append-only: change behaviour in a new migration. `check_bill` and
  `alerts` are wrapped by renaming the old one; the newest `create or replace` of each is the live one (0014 and 0015). New functions: revoke from public/anon, grant to authenticated explicitly.
- After editing any migration: `./build_setup.sh` (regenerates `supabase/setup.sql`), then `tests/run_local.sh` must print
  ALL CHECKS PASSED. Add a check in `tests/checks.sql` or `tests/checks_ops.sql`
  (goods in, payments, orders, cash; each file runs on its own copy, helpers in `tests/fixtures.sql`) for new rules.
- Seed data is generated: edit `tools/build_seed.py`, run `python3 -I tools/build_seed.py`. Don't hand-edit `supabase/seed/*.sql`.
- Web: `cd web && npm run build` (strict tsc + vite). UI pieces in `src/ui.tsx`, data helpers in `src/lib.ts`, offline queue in
  `src/outbox.ts`. Every user-facing string goes through `t(en, hi?, ta?)`. Lists use `Table` with a part per column (`p`), number comparisons add `compare`;
  the bottom bar, side panel and the list of sections come from `src/nav.tsx`. Styling follows `DESIGN.md` (tokens at the top of `src/styles.css`;
  blue = press, green/amber/red = status only; fonts in `src/fonts`; icons via `<Icon name>` from `src/icons.ts`, no emoji in controls).
- E2E: `tests/e2e/run.sh` after a build (PostgREST + stand-in server + Playwright at 360 px; five journeys
  side by side: drive, buying, shopday, office, sweep, helpers in `kit.cjs`). It must end with E2E PASSED. Not at the same moment as `run_local.sh`.
- Whether a payment is held is decided by `payment_reasons()`; the words are in `HOLD` (`web/src/pay.tsx`). Role `discrepancy` acts as admin.
- Refresh `deploy/` from `web/dist` (keep `deploy/config.js`). This repo is public: never commit keys, staff names or pay, or the brands' recipes; config.js holds only the anon key.
- Client separation: Tharunam has its own Supabase project "Tharunam Foods" (ldzpvjrtepvwsidvouir) with its own keys and
  Anthropic key. Nothing here may reference another client's project, data or code.
- Other sessions publish other projects to `main` at the same time. Publish only `Tharunam/`: fetch `main`, put this folder's changes
  on top of the newest `main` as a commit that touches nothing outside `Tharunam/`, check that with `git diff --name-only`, push without
  force. Don't merge `main` into the working branch to get there. If `main` has `Tharunam/` changes we don't have, stop and look first.
