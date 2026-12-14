-- Rule 6.3: we never store passwords ourselves (DECISIONS.md "Login and
-- passwords"). Sign-in goes through Supabase Auth, which keeps its own hashes
-- in the `auth` schema; we do not own those tables.
--
-- "Ours" means every schema that is not PostgreSQL's or Supabase's own. A
-- schema added later is checked too, without editing this file.
--   * No column of ours is named like a password, passcode or password hash.
--   * No text value in any table of ours looks like a password hash
--     (bcrypt, argon2, scrypt, pbkdf2, crypt-style SHA).
begin;
create extension if not exists pgtap with schema extensions;

select plan(3);

create temporary table our_schemas on commit drop as
select nspname::text as name
  from pg_namespace
 where nspname not like 'pg\_%'
   and nspname not in (
     'information_schema', 'auth', 'storage', 'extensions', 'graphql', 'graphql_public',
     'realtime', '_realtime', 'supabase_functions', 'supabase_migrations', 'vault',
     'pgsodium', 'pgsodium_masks', 'net', 'cron', 'pgbouncer', '_analytics', 'pgtle', 'tests'
   );

select ok(
  (select array_agg(name order by name) from our_schemas) @> array['hooks', 'private', 'public', 'rls'],
  'the check covers public, private, rls and hooks (and any schema added later)'
);

select is(
  (select array_agg(format('%I.%I.%I', c.table_schema, c.table_name, c.column_name) order by 1)
     from information_schema.columns c
     join our_schemas s on s.name = c.table_schema
    where c.column_name ~* '(passw|passwd|pwd|passcode|pass_hash|passhash|password_hash|encrypted_pass)'),
  null,
  'no table or view of ours has a password column'
);

-- Every text-like column in every table of ours, scanned for hash shapes.
create function pg_temp.hash_like_values() returns text[]
language plpgsql as $$
declare
  col record;
  hits text[] := '{}';
  found_one boolean;
begin
  for col in
    select c.table_schema, c.table_name, c.column_name
      from information_schema.columns c
      join our_schemas s on s.name = c.table_schema
      join information_schema.tables t
        on t.table_schema = c.table_schema and t.table_name = c.table_name and t.table_type = 'BASE TABLE'
     where c.data_type in ('text', 'character varying', 'character', 'jsonb', 'json')
  loop
    execute format(
      'select exists (select 1 from %I.%I where %I::text ~ %L)',
      col.table_schema, col.table_name, col.column_name,
      '(\$2[abxy]?\$[0-9]{2}\$|\$argon2(id|i|d)\$|\$scrypt\$|\$pbkdf2|\$[56]\$[^$]{1,16}\$)'
    ) into found_one;
    if found_one then
      hits := hits || format('%I.%I.%I', col.table_schema, col.table_name, col.column_name);
    end if;
  end loop;
  return hits;
end $$;

select is(
  pg_temp.hash_like_values(),
  '{}'::text[],
  'no value in any table of ours looks like a password hash'
);

select * from finish();
rollback;
