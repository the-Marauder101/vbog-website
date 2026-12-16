# Tharunam Ops: notes for working on this code

- Source of truth for requirements: `docs/PRD.md`. How the build meets it: `docs/SYSTEM.md`. Keep both true when behaviour changes.
- PRD rules that shape code: mark where each fact came from; primary data (bills, counts, Petpooja) over P&L sheets;
  always split by zone and shop; purchase price and transfer price are separate layers; staff food is never food cost;
  shop screens stay simple, big targets, en/hi/ta.
- Money is bigint paise in `_p` columns. Quantities are in the item's base unit; bill lines keep unit + factor (`unit_conversions`).
- Business date = IST minus `day_start_hour` (5). Use `ist_business_date()` / `businessDate()`, never `current_date`.
- All writes to documents go through Postgres functions in `supabase/migrations/0002_logic.sql` (role and place checked there,
  audit log with reason). Masters are edited directly by owner/admin under RLS (`0005_access.sql`). Profiles only via `staff-admin`.
- After editing any migration: `./build_setup.sh` (regenerates `supabase/setup.sql`), then `tests/run_local.sh` must print
  ALL CHECKS PASSED. Add a check in `tests/checks.sql` for new rules.
- Seed data is generated: edit `tools/build_seed.py`, run `python3 -I tools/build_seed.py`. Don't hand-edit `supabase/seed/*.sql`.
- Web: `cd web && npm run build` (strict tsc + vite). UI pieces in `src/ui.tsx`, data helpers in `src/lib.ts`, offline queue in
  `src/outbox.ts`. Every user-facing string goes through `t(en, hi?, ta?)`.
- E2E: `tests/e2e/run.sh` after a build (PostgREST + stand-in server + Playwright at 360 px). It must end with E2E PASSED.
- Refresh `deploy/` from `web/dist` (keep `deploy/config.js`). This repo is public: never commit keys; config.js holds only the anon key.
- Client separation: Tharunam lives in its own Supabase organisation "Tharunam" (never another client's org or project), with its own
  keys and Anthropic key. Nothing here may reference another client's project, data or code.
