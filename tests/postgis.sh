#!/bin/sh
# Pipe to psql -v ON_ERROR_STOP=1 on a disposable PostGIS server only.
set -eu
cat <<'SQL'
select 'ride_check_' || pg_backend_pid() as test_db \gset
create database :test_db;
\connect :test_db
create schema auth;
create schema extensions;
do $$
begin
 if not exists(select from pg_roles where rolname='authenticated') then create role authenticated; end if;
 if not exists(select from pg_roles where rolname='anon') then create role anon; end if;
 if not exists(select from pg_roles where rolname='service_role') then create role service_role; end if;
end $$;
create table auth.users(id uuid primary key default gen_random_uuid(),raw_user_meta_data jsonb);
create function auth.uid() returns uuid language sql as $$select nullif(current_setting('app.uid',true),'')::uuid$$;
grant usage on schema auth,extensions to authenticated;
set search_path=public,extensions;
SQL
cat supabase/01_schema.sql
echo
cat supabase/02_extras_and_localities.sql
echo
sed '/pg_cron/d;/select cron.schedule/d' supabase/03_rides.sql
cat supabase/04_gps_limits.sql
cat tests/rides.sql
