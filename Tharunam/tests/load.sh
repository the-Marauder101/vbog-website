#!/usr/bin/env bash
# Fresh local database with setup.sql (+ optional extra files). Usage: tests/load.sh <db> [file...]
set -euo pipefail
cd "$(dirname "$0")/.."
[ -w supabase ] && ./build_setup.sh >/dev/null || true
DB=$1; shift
psql -q -d postgres -c "drop database if exists $DB with (force)" -c "create database $DB"
psql -q -v ON_ERROR_STOP=1 -d "$DB" -f tests/local_stubs.sql -f supabase/setup.sql "${@/#/-f}" 2>&1 | grep -v -E "NOTICE|^$" || true
