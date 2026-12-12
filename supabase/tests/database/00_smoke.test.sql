-- Smoke test: proves pgTAP runs against the local database.
begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

select ok(
  current_setting('server_version_num')::int >= 170000,
  'database is PostgreSQL 17 or newer'
);
select has_schema('auth', 'Supabase Auth schema exists');
select has_role('authenticated', 'authenticated role exists');

select * from finish();
rollback;
