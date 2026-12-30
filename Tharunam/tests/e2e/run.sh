#!/usr/bin/env bash
# End-to-end check of the built app at phone size against a real database.
# Fresh database (setup + seed + fixtures) -> PostgREST -> tests/e2e/server.mjs (stands in for Supabase auth,
# storage and the edge functions) -> Playwright drives web/dist at 360 px.
# Needs: local Postgres 15+ (psql as a superuser, e.g. `createuser -s $USER`), postgrest on PATH, Node, Playwright + Chromium.
# Usage: tests/e2e/run.sh            (build web/ first: cd web && npm run build)
set -euo pipefail
cd "$(dirname "$0")/../.."
ROOT=$(pwd)
DB=th_e2e
OUT=${OUT:-$ROOT/tests/e2e/out}
mkdir -p "$OUT"
PSQL="psql -qX -v ON_ERROR_STOP=1"
PGOPTIONS="-c client_min_messages=warning" $PSQL -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
PGOPTIONS="-c client_min_messages=warning" $PSQL -d $DB -f tests/local_stubs.sql -f supabase/setup.sql -f supabase/seed/masters.sql -f supabase/seed/history.sql \
  -f tests/e2e/e2e_fixtures.sql >/dev/null

export JWT_SECRET="e2e-local-secret-not-for-production-0123456789"
cat > "$OUT/postgrest.conf" <<CONF
db-uri = "postgres://authenticator:e2e@127.0.0.1:5432/$DB"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$JWT_SECRET"
server-port = 3001
CONF
postgrest "$OUT/postgrest.conf" > "$OUT/postgrest.log" 2>&1 & PGR=$!
node "$ROOT/tests/e2e/server.mjs" > "$OUT/server.log" 2>&1 & SRV=$!
trap 'kill $PGR $SRV 2>/dev/null || true' EXIT
for i in $(seq 1 50); do curl -sf http://127.0.0.1:54321/health >/dev/null && curl -sf http://127.0.0.1:3001/ >/dev/null && break; sleep 0.2; done
export PP_TOKEN=$(psql -qtAX -d $DB -c "select petpooja_token from locations where name = 'MCH Kathipara'")
# five journeys side by side: each uses its own documents, so none can disturb another
export OUT
pids=()
for j in drive buying shopday office sweep; do node "$ROOT/tests/e2e/$j.cjs" > "$OUT/$j.log" 2>&1 & pids+=($!); done
fail=0; for x in "${pids[@]}"; do wait "$x" || fail=1; done
cat "$OUT"/{drive,buying,shopday,office,sweep}.log
[ $fail = 0 ] && echo "E2E PASSED" || { echo "E2E FAILED"; exit 1; }
