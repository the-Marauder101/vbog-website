#!/usr/bin/env bash
# The built app at phone size against the real database rules: Postgres + PostgREST + tests/server.mjs in place of Supabase auth and storage.
# Needs psql as a superuser, postgrest on PATH, Playwright with Chrome. Build web/ first.
set -euo pipefail
cd "$(dirname "$0")/.."
export JWT_SECRET="e2e-local-secret-not-for-production-0123456789" OUT=${OUT:-/tmp/az-e2e}
mkdir -p "$OUT"
PSQL="psql -qX -v ON_ERROR_STOP=1"
$PSQL -d postgres -c "drop database if exists az_e2e with (force)" -c "create database az_e2e"
$PSQL -d az_e2e -f tests/local_stubs.sql -f supabase/setup.sql -f supabase/sites.sql >/dev/null
$PSQL -d az_e2e <<'SQL'
do $$ begin if not exists (select from pg_roles where rolname = 'authenticator') then create role authenticator login password 'e2e' noinherit; end if; end $$;
grant anon, authenticated to authenticator;
insert into auth.users values ('00000000-0000-0000-0000-000000000001','owner@test'),('00000000-0000-0000-0000-000000000002','staff@test'),('00000000-0000-0000-0000-000000000003','stranger@test'),('00000000-0000-0000-0000-000000000004','eng@test');
insert into members values ('00000000-0000-0000-0000-000000000001','Test Owner','owner'),('00000000-0000-0000-0000-000000000002','Test Staff','staff'),('00000000-0000-0000-0000-000000000004','Test Engineer','engineer');
insert into process (body) values ('{"steps":[{"phase":"Design","name":"Drawings","owner":"Office","days":10,"onsite":false},{"phase":"Site","name":"Civil","owner":"Site","days":20,"onsite":true},{"phase":"Site","name":"Paint","owner":"Site","days":5,"onsite":true}],"stages":[{"name":"Design","percent":20,"step":1},{"name":"Site work","percent":75,"step":2},{"name":"Retention","percent":5,"step":3,"held":true}]}');
insert into sites (name) values ('Site One'), ('Site Two');
SQL
printf 'db-uri = "postgres://authenticator:e2e@127.0.0.1:5432/az_e2e"\ndb-schemas = "public"\ndb-anon-role = "anon"\njwt-secret = "%s"\nserver-port = 3001\n' "$JWT_SECRET" > "$OUT/postgrest.conf"
postgrest "$OUT/postgrest.conf" > "$OUT/postgrest.log" 2>&1 & A=$!
node tests/server.mjs > "$OUT/server.log" 2>&1 & B=$!
trap 'kill $A $B 2>/dev/null || true' EXIT
for _ in $(seq 50); do curl -sf http://127.0.0.1:54321/health >/dev/null && curl -sf http://127.0.0.1:3001/ >/dev/null && break; sleep 0.2; done
if [ -z "${SITES_ONLY:-}${MANY_ONLY:-}" ]; then node tests/e2e.cjs "${1:?photo of a bill to read}"; fi
if [ -z "${MANY_ONLY:-}" ]; then node tests/e2e-sites.cjs "$1"; fi
node tests/e2e-many.cjs
