#!/usr/bin/env bash
# Local check of the whole database: fresh DB, setup.sql, seed, then tests/checks.sql.
# Needs a local Postgres 15+ and psql. Usage: tests/run_local.sh [db]   (default th_check)
set -euo pipefail
cd "$(dirname "$0")/.."
DB=${1:-th_check}
psql -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f tests/local_stubs.sql -f supabase/setup.sql >/dev/null
psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f supabase/seed/masters.sql -f supabase/seed/history.sql >/dev/null
psql -qX -v ON_ERROR_STOP=1 -d "$DB" -f tests/checks.sql 2>&1 | sed -E 's/^psql:[^ ]+ (NOTICE|ERROR): +//' | grep -vE '^(CONTEXT|LINE|HINT|DETAIL)|^ *\^|^$'
