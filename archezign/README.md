# Archezign

Phone app: photograph a bill, pick the site, check, save. It shows at once in that site's ledger and in the vendor's ledger
across all sites. Also makes cash vouchers.
This repository is public: no site or vendor names, amounts, bills, logins or secret keys go in it. They live only in the app's own database.

It is also the record of each site: client, plan against progress, client payments by stage, daily site reports, material, contractor work, snags and drawings.

## How it fits together
- `supabase/sites.sql`: everything about sites, added on top of `setup.sql`. `web/src/plan.ts` holds the rules: planned dates, days late, when a client payment falls due, what is not matched.
- The firm's own steps and payment stages are one row in the table `process`, never in this repository. A preview can pass them in as `window.AZ_PROCESS`.
- Roles: `owner`, `staff` (the office) and `engineer`, who sees only the sites ticked for them and gets no bills, payments or budgets from the database.
- `supabase/setup.sql`: the whole database. One bill or voucher is one row; `web/src/ledger.ts` holds the ledger rules and reads both ledgers from those rows.
- `web/src/reader/`: reads photos on the phone itself (PP-OCRv6 via PaddleOCR.js; free, no photo is sent to a reading service; about 65 MB downloaded once per phone).
  `parse.js` reads tables, `shop.js` finds the shop's name, GST number and total with no vendor list.
- Same bill twice: `ledger.ts` (`duplicatesOf`) compares vendor, number, date, amount and items with every saved bill, and `web/src/marks.ts` compares a small
  fingerprint of the photo (plain arithmetic, no AI). It warns and shows the saved photo; the person decides.
- `web/src/outbox.ts`: saves made without signal wait on the phone and go by themselves.
- With an empty `config.js` the app runs on made-up entries (`sample.ts`), which is the preview.

## Go live
1. New Supabase project (Mumbai). SQL editor: run `supabase/setup.sql`, then add people: Authentication > Users > Add user (Auto Confirm; for a username login use `<username>@archezign.v-bog.com`), and
   `insert into members (id, name, role) select id, 'Name', 'owner' from auth.users where email = '...';` (role `owner`, `staff` or `engineer`). Then run `supabase/sites.sql` once and insert the process row.
2. Authentication > Sign In / Up: turn off "Allow new users to sign up".
3. Put the project URL and the publishable (anon) key in `config.js`. Never the secret or service_role key.
4. `cd web && npm install && npm run build`, copy `web/dist/` over `deploy/` but keep `deploy/config.js`, and leave the previous build's files in `deploy/assets/`: an app left open on a phone still asks for them. It is served at
   v-bog.com/archezign. On the phone: open in Chrome, Install app.

Free Supabase projects pause after a week unused and have no daily backups; move to Pro once the team depends on it.

## Checks
- `cd web && npm test`: reader, ledger rules, amounts in words.
- `tests/run.sh`: database rules on a throwaway local Postgres.
- `tests/e2e-many.cjs` (part of `e2e.sh`; run it with `TOKEN_SECONDS=3` to see expired sign-ins): several people, devices and tabs at once, and failing connections.
- `tests/e2e.sh <photo of tests' sample bill>`: the built app at phone size against those rules (use `web/public/sample-bill.jpg`).
- If `web/public/assets/reader` is missing: `npm install`, then `python3 tools/get_reader_models.py`.
