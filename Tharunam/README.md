# Tharunam Ops

Inventory, receiving and food-cost control for **Tharunam Business Solutions LLP (Tharunam Foods)**, built by V-BOG.
One installable app (a PWA: Chrome on Android and desktop, Chromium, Edge; Safari via Add to Home Screen) on a Supabase backend,
with a live Petpooja order feed per shop.

**Read first:** [`docs/PRD.md`](docs/PRD.md) (the requirements) and [`docs/SYSTEM.md`](docs/SYSTEM.md) (how this build meets them, the Petpooja link, open questions).

## Layout

| Path | What |
|---|---|
| `docs/PRD.md` | Product requirements: client, problem and evidence, domain model, modules M1–M9, calculations, rollout, open questions (§16) |
| `docs/SYSTEM.md` | How the system works: architecture, Petpooja live link, bill reading, offline, roles, what is assumed |
| `docs/VBOG - Tharunam Ops - Software Scope.pdf` | Client-facing scope (16 Dec 2026) |
| `docs/SOURCES.md` | Every file in the Google Drive folder and where it went |
| `data/` | PRD data pack: the bill ledger read from ~900 photos, Sep–Nov 2026. **Read from photos: verify before treating as truth** |
| `source/` | Vendor and godown bill PDFs, Centre Shop P&Ls (context only), Petpooja sales report |
| `supabase/migrations/` | The database: tables (0001), logic and bill checks (0002), reports (0003), owner board (0004), access rules (0005), storage and realtime (0006), bill reader (0007), price checks, follow-up, reconcile and vendor ledger (0008), board wording (0009), price limits per vendor and recheck (0010), more live tables (0011), signed delivery notes and follow-up (0012), paper bills and payment approval (0013), orders and item price history (0014), cash and the main dashboard (0015), faster access rules (0016), salaries and recipe costs (0017, 0018), Petpooja item report (0020), last known cost (0021), Petpooja payments per day (0022), Petpooja bills report and bought against needed (0023) |
| `supabase/setup.sql` | All migrations in one file, made by `./build_setup.sh`. Paste into a new project |
| `supabase/seed/` | `masters.sql` (shops, vendors, 587 items, prices, count lists) and `history.sql` (697 bills, 254 godown transfers, Sep–Nov). Made by `tools/build_seed.py` from `data/` |
| `supabase/functions/` | Edge functions: `petpooja-webhook` (live orders), `bill-extract` (the earlier paid reader, no longer called), `staff-admin` (logins) |
| `web/` | The app (React + TypeScript + Vite). `npm run build` → `web/dist` |
| `deploy/` | A built copy of the app, ready to host (fill in `deploy/config.js`) |
| `tests/` | `run_local.sh`: database checks on a local Postgres. `e2e/run.sh`: the built app driven at phone size against a real database |

## Go live (about an hour)

**1. Supabase project.** Done: **Tharunam Foods** (`ldzpvjrtepvwsidvouir`, Mumbai, Free plan), its own project in V-BOG's Supabase organisation, sharing no database, keys, logins or photos with any other client. Steps 2, 3 and 6 are done for it too (database loaded, functions deployed, app pointed at it). The Pro plan ($25/month) adds daily backups and no pausing; move to it before the business depends on it. Note: free projects pause after a week with no use.

**2. Database.** In the SQL editor, paste and run `supabase/setup.sql` once. Then load the masters and, if wanted, the Sep–Nov history (too big for the editor, so use psql with the connection string from Project Settings › Database):

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/masters.sql
```

```bash
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/seed/history.sql
```

**3. Edge functions.** With the Supabase CLI, logged in and linked to the project (`supabase link --project-ref <ref>`), from this folder:

```bash
supabase functions deploy petpooja-webhook --no-verify-jwt
```

```bash
supabase functions deploy staff-admin --no-verify-jwt
```

(`--no-verify-jwt` because Petpooja sends no Supabase login; `staff-admin` checks the caller's token itself.)

**4. Bill reader.** Nothing to pay for or sign up to: the phone reads the photos ([`docs/SYSTEM.md`](docs/SYSTEM.md#reading-bill-photos-on-the-phone-free)). Vendor marks (GST and phone numbers) are loaded from a private SQL file kept outside this repository.

**5. First owner login.** In Authentication › Users › Add user: email `owner@staff.tharunam.app` (or `<any-id>@staff.tharunam.app`), password = a 6-digit PIN, auto-confirm. Then in the SQL editor:

```sql
insert into profiles (id, full_name, login, role)
select id, 'Owner name', split_part(email, '@', 1), 'owner' from auth.users where email = 'owner@staff.tharunam.app';
```

Everyone else is added in the app: Set-up › Staff logins.

**6. Point the app at the project.** In `deploy/config.js` put the Project URL and the **anon** key (Project Settings › API). Never the service_role key. Host `deploy/` on any static host (GitHub Pages, Netlify, Cloudflare Pages); it must be HTTPS for install and camera.

**7. Install on the phones.** Open the URL in Chrome › menu › *Install app* (or the app's own menu › *Install app on this phone*). Sign in with the ID and PIN.

**8. Petpooja.** Set-up is per shop: Sales & Petpooja › Petpooja link shows each shop's secret webhook URL. See [`docs/SYSTEM.md`](docs/SYSTEM.md#petpooja-live-link) for what to send to Petpooja. Until a brand agrees, upload two reports (Upload tab): the day's Outlet-Item Wise Report (Row) With Time, 5 am to 5 am, and the All Restaurant Report: Day Wise for cash, card and UPI.

**9. Before day one, confirm in Set-up:** transfer prices (seeded from October's godown invoices, each marked "confirm"), count lists (seeded with each shop's top 12 items by spend), shop close times, expenses, and the open questions in `docs/SYSTEM.md`.

## Develop

```bash
cd web && npm install && python3 ../tools/get_reader_models.py && cp .env.example .env    # fill in a dev project's URL and anon key
```

```bash
npm run dev
```

Database checks need a local Postgres 15+ (`createuser -s $USER` once). After editing a migration run `./build_setup.sh`, then:

```bash
tests/run_local.sh
```

End-to-end at phone size (needs `postgrest` on PATH and Playwright with Chromium):

```bash
cd web && npm run build && cd .. && tests/e2e/run.sh
```

To refresh `deploy/` after a change: build, then replace everything in `deploy/` with `web/dist/` except `deploy/config.js`.
