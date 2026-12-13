-- F8: changing settings or a company name writes to the activity log, in the
-- database itself, with who did it and the old and new values.
begin;
create extension if not exists pgtap with schema extensions;

create schema tests;
grant usage on schema tests to authenticated;

create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;
-- Total rows in a table as the table owner (no row-level security). Staff and
-- service_role must see every row, and the local database may also hold the
-- seeded test accounts, so "every row" is the real total, not a fixed number.
create function tests.total(p_table regclass) returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  execute format('select count(*) from %s', p_table) into n;
  return n;
end $$;
grant execute on all functions in schema tests to authenticated;

insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-00000000000a', 'Alpha', 'alpha.test'),
  ('00000000-0000-0000-0000-00000000000b', 'Bravo', 'bravo.test');
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test'),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test'),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test'),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test'),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test'),
  ('c0000000-0000-0000-0000-000000000002', 'operator@staff.test');
insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test', 'A Owner', '00000000-0000-0000-0000-00000000000a', 'owner', null),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test', 'A Admin', '00000000-0000-0000-0000-00000000000a', 'admin', null),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test', 'A Recruiter', '00000000-0000-0000-0000-00000000000a', 'recruiter', null),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test', 'B Owner', '00000000-0000-0000-0000-00000000000b', 'owner', null),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test', 'Staff Admin', null, null, 'staff_admin'),
  ('c0000000-0000-0000-0000-000000000002', 'operator@staff.test', 'Staff Operator', null, null, 'operator');

select plan(18);

-- Structure -----------------------------------------------------------------------
select has_trigger('public', 'settings', 'settings_log_change', 'settings changes are logged by a trigger');
select has_trigger('public', 'companies', 'companies_log_rename', 'company renames are logged by a trigger');
select ok(
  not has_function_privilege('authenticated', 'private.write_activity_log(uuid, text, jsonb, boolean)', 'EXECUTE')
  and not has_function_privilege('service_role', 'private.write_activity_log(uuid, text, jsonb, boolean)', 'EXECUTE'),
  'the app roles cannot call the log writer directly'
);

-- Settings ------------------------------------------------------------------------
-- Settings can be changed outside this test (by staff, or by the step 4 tests
-- in earlier runs), and those log rows stay, so the checks below read only the
-- rows written in this test's transaction (created_at = now()).
select tests.login('c0000000-0000-0000-0000-000000000001');
update public.settings set daily_open_cap = 150;
reset role;
select results_eq(
  $q$select company_id, actor_id, actor_is_staff, actor_name, customer_visible, details
       from public.activity_log where action = 'settings.updated' and created_at = now()$q$,
  $q$values (null::uuid, 'c0000000-0000-0000-0000-000000000001'::uuid, true, 'Staff Admin'::text, false,
             '{"old": {"daily_open_cap": 200}, "new": {"daily_open_cap": 150}}'::jsonb)$q$,
  'staff admin changing the cap logs who did it, and the old and new value'
);

select tests.login('c0000000-0000-0000-0000-000000000001');
update public.settings set plan_price_cents = 95000, included_records = 60;
reset role;
select is(
  (select details from public.activity_log where action = 'settings.updated' order by id desc limit 1),
  '{"old": {"plan_price_cents": 90000, "included_records": 50}, "new": {"plan_price_cents": 95000, "included_records": 60}}'::jsonb,
  'changing several settings logs only the changed values, old and new'
);

select tests.login('c0000000-0000-0000-0000-000000000001');
update public.settings set daily_open_cap = daily_open_cap;
reset role;
select is((select count(*)::int from public.activity_log where action = 'settings.updated' and created_at = now()), 2,
  'saving settings without a change writes no log row');

select tests.login('c0000000-0000-0000-0000-000000000002');
update public.settings set daily_open_cap = 1;
reset role;
select is((select count(*)::int from public.activity_log where action = 'settings.updated' and created_at = now()), 2,
  'an operator cannot change settings, so nothing is logged');
select is((select daily_open_cap from public.settings), 150, 'the cap is still the staff admin value');

-- A change made straight in the database, with no signed-in user, is logged too.
-- `reset role` does not clear the login claims, so clear them to really have no user.
select set_config('request.jwt.claims', '', true);
update public.settings set daily_open_cap = 175;
select results_eq(
  $q$select actor_id, actor_is_staff, actor_name, details
       from public.activity_log where action = 'settings.updated' order by id desc limit 1$q$,
  $q$values (null::uuid, false, 'database'::text,
             '{"old": {"daily_open_cap": 150}, "new": {"daily_open_cap": 175}}'::jsonb)$q$,
  'a change with no signed-in user is logged as made by the database'
);

-- Company name --------------------------------------------------------------------
select tests.login('a0000000-0000-0000-0000-000000000001');
update public.companies set name = 'Alpha Inc' where id = '00000000-0000-0000-0000-00000000000a';
reset role;
select results_eq(
  $q$select company_id, actor_id, actor_is_staff, actor_name, customer_visible, details
       from public.activity_log where action = 'company.renamed'$q$,
  $q$values ('00000000-0000-0000-0000-00000000000a'::uuid, 'a0000000-0000-0000-0000-000000000001'::uuid, false,
             'A Owner'::text, true, '{"old": {"name": "Alpha"}, "new": {"name": "Alpha Inc"}}'::jsonb)$q$,
  'owner renaming the company logs who did it, and the old and new name'
);

select tests.login('a0000000-0000-0000-0000-000000000002');
update public.companies set name = 'Alpha Group' where id = '00000000-0000-0000-0000-00000000000a';
reset role;
select results_eq(
  $q$select actor_id, details from public.activity_log where action = 'company.renamed' order by id desc limit 1$q$,
  $q$values ('a0000000-0000-0000-0000-000000000002'::uuid, '{"old": {"name": "Alpha Inc"}, "new": {"name": "Alpha Group"}}'::jsonb)$q$,
  'admin renaming the company is logged with the admin as the actor'
);

select tests.login('a0000000-0000-0000-0000-000000000002');
update public.companies set name = name where id = '00000000-0000-0000-0000-00000000000a';
reset role;
select is((select count(*)::int from public.activity_log where action = 'company.renamed'), 2,
  'saving the same name writes no log row');

select tests.login('a0000000-0000-0000-0000-000000000003');
update public.companies set name = 'Recruiter Co' where id = '00000000-0000-0000-0000-00000000000a';
reset role;
select is((select count(*)::int from public.activity_log where action = 'company.renamed'), 2,
  'a recruiter cannot rename the company, so nothing is logged');

-- Who can read these log rows -----------------------------------------------------
select tests.login('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.activity_log where action = 'company.renamed'), 2,
  'company A owner sees the rename log rows');
select is((select count(*)::int from public.activity_log where action = 'settings.updated'), 0,
  'company A owner cannot see staff settings changes');
reset role;

select tests.login('a0000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.activity_log), 0, 'company A recruiter cannot see the log');
reset role;

select tests.login('b0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.activity_log where action = 'company.renamed'), 0,
  'company B owner cannot see company A rename log rows');
reset role;

select tests.login('c0000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.activity_log), tests.total('public.activity_log'), 'staff see every change log row');
reset role;

select * from finish();
rollback;
