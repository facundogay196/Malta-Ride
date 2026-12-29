#!/bin/sh
# Pipe to psql -v ON_ERROR_STOP=1 on a disposable PostGIS server only.
set -eu
cat <<'SQL'
select 'ride_check_' || pg_backend_pid() as test_db \gset
create database :test_db;
\connect :test_db
SQL
cat tests/bootstrap.sql
cat supabase/01_schema.sql
echo
cat supabase/02_extras_and_localities.sql
echo
sed '/pg_cron/d;/select cron.schedule/d' supabase/03_rides.sql
cat supabase/04_gps_limits.sql
cat supabase/migrations/*.sql
cat supabase/06_chat_push.sql
cat tests/rides.sql
cat tests/chat.sql
cat tests/passengers.sql
