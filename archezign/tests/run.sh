#!/usr/bin/env bash
# Database checks on a throwaway local Postgres database. Needs psql as a superuser.
set -euo pipefail
cd "$(dirname "$0")/.."
psql -qX -v ON_ERROR_STOP=1 -d postgres -c "drop database if exists az_test with (force)" -c "create database az_test"
psql -qX -v ON_ERROR_STOP=1 -d az_test -f tests/local_stubs.sql -f supabase/setup.sql -f tests/checks.sql -f supabase/sites.sql -f tests/sites.sql -o /dev/null
