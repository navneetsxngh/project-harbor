-- Core schema structure: the tables exist, contact details are out of reach,
-- row-level security is on everywhere, and the API roles have only the
-- privileges we granted on purpose.
begin;
create extension if not exists pgtap with schema extensions;

select plan(37);

-- Tables -------------------------------------------------------------------
select has_table('public', 'companies', 'public.companies exists');
select has_table('public', 'profiles', 'public.profiles exists');
select has_table('public', 'people', 'public.people exists');
select has_table('public', 'contact_opens', 'public.contact_opens exists');
select has_table('public', 'settings', 'public.settings exists');
select has_table('public', 'activity_log', 'public.activity_log exists');
select has_table('private', 'contacts', 'private.contacts exists');

-- Contact details are never in public --------------------------------------
select hasnt_column('public', 'people', 'email', 'people has no email column');
select hasnt_column('public', 'people', 'phone', 'people has no phone column');
select hasnt_column('public', 'people', 'direct_phone', 'people has no direct_phone column');
select hasnt_column('public', 'people', 'mobile_phone', 'people has no mobile_phone column');
-- Emails are first.last@domain, so person_key (name|name|domain) and
-- company_domain would give the email away. The app roles may read only the
-- columns search needs. Any column added later stays unreadable until granted.
select is(
  (select array_agg(a.attname::text order by a.attname)
     from pg_attribute a
    where a.attrelid = 'public.people'::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('authenticated', a.attrelid, a.attnum, 'SELECT')),
  array['city', 'company_name', 'first_name', 'has_email', 'id', 'last_name', 'on_dnc', 'state', 'title'],
  'authenticated can read only the people columns search needs'
);
select is(
  (select array_agg(a.attname::text order by a.attname)
     from pg_attribute a
    where a.attrelid = 'public.people'::regclass and a.attnum > 0 and not a.attisdropped
      and has_column_privilege('service_role', a.attrelid, a.attnum, 'SELECT')),
  array['city', 'company_name', 'first_name', 'has_email', 'id', 'last_name', 'on_dnc', 'state', 'title'],
  'service_role can read only the same people columns'
);
select has_column('private', 'contacts', 'email', 'private.contacts holds the email');
select has_column('private', 'contacts', 'direct_phone', 'private.contacts holds the direct phone');

-- Row-level security and exposure ------------------------------------------
select is(
  (select array_agg(n.nspname || '.' || c.relname order by 1)
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private') and c.relkind in ('r', 'p') and not c.relrowsecurity),
  null,
  'row-level security is on for every table in public and private'
);
select is(
  (select count(*)::int from pg_views where schemaname = 'public'),
  0,
  'no views in public (a view would skip row-level security)'
);
select is(
  (select count(*)::int
     from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm')
      and has_table_privilege('anon', c.oid, 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')),
  0,
  'anon has no privileges on any table in public'
);
select ok(not has_schema_privilege('anon', 'private', 'USAGE'), 'anon cannot use the private schema');
select ok(not has_schema_privilege('authenticated', 'private', 'USAGE'), 'authenticated cannot use the private schema');
select ok(not has_schema_privilege('service_role', 'private', 'USAGE'), 'service_role cannot use the private schema');
select ok(
  not has_table_privilege('service_role', 'private.contacts', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  'service_role has no privileges on private.contacts'
);
select ok(
  not has_table_privilege('authenticated', 'private.contacts', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated has no privileges on private.contacts'
);

-- Helper functions ----------------------------------------------------------
select has_function('rls', 'current_company_id', 'rls.current_company_id() exists');
select has_function('rls', 'is_staff', 'rls.is_staff() exists');
select has_function('rls', 'is_staff_admin', 'rls.is_staff_admin() exists');
select has_function('rls', 'has_company_role', 'rls.has_company_role() exists');
select ok(has_function_privilege('authenticated', 'rls.current_company_id()', 'EXECUTE'), 'authenticated can run the helpers');
select ok(not has_function_privilege('anon', 'rls.current_company_id()', 'EXECUTE'), 'anon cannot run the helpers');
select is(
  (select count(*)::int
     from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('rls', 'private', 'public') and p.prosecdef
      and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) cfg where cfg like 'search_path=%')),
  0,
  'every security definer function pins its search_path'
);

-- Settings come from the database ---------------------------------------------
select results_eq(
  'select plan_price_cents, included_records, extra_record_price_cents, daily_open_cap from public.settings',
  $$values (90000, 50, 200, 200)$$,
  'settings hold the section 5 values'
);
select throws_ok(
  'insert into public.settings (plan_price_cents, included_records, extra_record_price_cents, daily_open_cap) values (1, 1, 1, 1)',
  '23505', null, 'settings has exactly one row'
);
select throws_ok('update public.settings set daily_open_cap = 0', '23514', null, 'the daily cap must be positive');

-- One company per domain (6.7) -------------------------------------------------
insert into public.companies (name, domain) values ('Alpha', 'alpha.test');
select throws_ok(
  $$insert into public.companies (name, domain) values ('Alpha again', 'alpha.test')$$,
  '23505', null, 'two companies cannot share a domain'
);
select throws_ok(
  $$insert into public.companies (name, domain) values ('Alpha caps', 'ALPHA.test')$$,
  '23514', null, 'domains are stored in lowercase, so case tricks cannot create a second company'
);

-- A user is a member or staff, never both -------------------------------------
insert into auth.users (id, email) values ('f0000000-0000-0000-0000-000000000001', 'both@alpha.test');
select throws_ok(
  $$insert into public.profiles (user_id, email, company_id, company_role, staff_role)
    select 'f0000000-0000-0000-0000-000000000001', 'both@alpha.test', id, 'owner', 'operator'
      from public.companies where domain = 'alpha.test'$$,
  '23514', null, 'a profile cannot be both a company member and staff'
);
select throws_ok(
  $$insert into public.profiles (user_id, email) values ('f0000000-0000-0000-0000-000000000001', 'both@alpha.test')$$,
  '23514', null, 'a profile must be either a company member or staff'
);

select * from finish();
rollback;
