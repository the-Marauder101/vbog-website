#!/usr/bin/env bash
# Local check of the whole database: setup.sql + seed are loaded once into a template, then every tests/checks*.sql
# runs side by side, each on its own copy. Needs a local Postgres 15+ and psql. Usage: tests/run_local.sh [db]   (default th_check)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${1:-th_check}
T=${DB}_tpl
L=$(mktemp -d); trap 'rm -rf "$L"' EXIT
psql -q -d postgres -c "set client_min_messages = warning" -c "drop database if exists $T with (force)" -c "create database $T"
PGOPTIONS="-c client_min_messages=warning" psql -qX -v ON_ERROR_STOP=1 -d "$T" -f tests/local_stubs.sql -f supabase/setup.sql -f supabase/seed/masters.sql -f supabase/seed/history.sql >/dev/null
# check every bill of the real history, in four parts side by side (each bill writes only its own rows)
for i in 0 1 2 3; do
  psql -qXAt -v ON_ERROR_STOP=1 -d "$T" -c "select count(check_bill(id)) from (select id from purchase_bills order by bill_date, id) x where abs(hashtext(id::text)) % 4 = $i" >/dev/null & shard[$i]=$!
done
for i in 0 1 2 3; do wait "${shard[$i]}"; done
declare -A pid
for f in tests/checks*.sql; do
  n=$(basename "$f" .sql); d=$DB; [ "$n" = checks ] || d=${DB}_${n#checks_}
  psql -q -d postgres -c "set client_min_messages = warning" -c "drop database if exists $d with (force)" -c "create database $d template $T"
  psql -qX -v ON_ERROR_STOP=1 -d "$d" -f tests/fixtures.sql -f "$f" >"$L/$n" 2>&1 & pid[$n]=$!
done
bad=0
for n in "${!pid[@]}"; do
  wait "${pid[$n]}" || bad=1
  sed -E 's/^psql:[^ ]+ (NOTICE|ERROR): +//' "$L/$n" | grep -vE '^(CONTEXT|LINE|HINT|DETAIL)|^ *\^|^$' || true
done
psql -q -d postgres -c "drop database if exists $T with (force)"
[ $bad = 0 ] && echo "ALL CHECKS PASSED" || { echo "CHECKS FAILED"; exit 1; }
