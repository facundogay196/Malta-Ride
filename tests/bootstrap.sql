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
