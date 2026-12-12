-- F8: the activity log can never be edited or deleted. Not by customers, not by
-- staff, not with the service_role key, and not even by the table owner.
begin;
create extension if not exists pgtap with schema extensions;

create schema tests;
grant usage on schema tests to authenticated, service_role;

create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function tests.login_service_role() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
end $$;

grant execute on all functions in schema tests to authenticated, service_role;

insert into public.companies (id, name, domain) values ('00000000-0000-0000-0000-00000000000a', 'Alpha', 'alpha.test');
insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test'),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test');
insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test', 'A Owner', '00000000-0000-0000-0000-00000000000a', 'owner', null),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test', 'Staff Admin', null, null, 'staff_admin');
insert into public.activity_log (company_id, actor_id, actor_is_staff, actor_name, action, customer_visible) values
  ('00000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', false, 'A Owner', 'test.original', true);

select plan(19);

-- Structure
select has_trigger('public', 'activity_log', 'activity_log_no_update_delete', 'log has a trigger that refuses update and delete');
select has_trigger('public', 'activity_log', 'activity_log_no_truncate', 'log has a trigger that refuses truncate');
select ok(not has_table_privilege('service_role', 'public.activity_log', 'UPDATE'), 'service_role has no UPDATE on the log');
select ok(not has_table_privilege('service_role', 'public.activity_log', 'DELETE'), 'service_role has no DELETE on the log');
select ok(not has_table_privilege('service_role', 'public.activity_log', 'TRUNCATE'), 'service_role has no TRUNCATE on the log');

-- Customer (company Owner)
select tests.login('a0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.activity_log), 1, 'owner can read own company log');
select throws_ok($q$update public.activity_log set action = 'edited'$q$, '42501', null, 'owner cannot edit the log');
select throws_ok('delete from public.activity_log', '42501', null, 'owner cannot delete the log');
select throws_ok('truncate public.activity_log', '42501', null, 'owner cannot truncate the log');
reset role;

-- Staff admin
select tests.login('c0000000-0000-0000-0000-000000000001');
select throws_ok($q$update public.activity_log set action = 'edited'$q$, '42501', null, 'staff admin cannot edit the log');
select throws_ok('delete from public.activity_log', '42501', null, 'staff admin cannot delete the log');
reset role;

-- service_role key
select tests.login_service_role();
select throws_ok($q$update public.activity_log set action = 'edited'$q$, '42501', null, 'service_role cannot edit the log');
select throws_ok('delete from public.activity_log', '42501', null, 'service_role cannot delete the log');
select throws_ok('truncate public.activity_log', '42501', null, 'service_role cannot truncate the log');
reset role;

-- Table owner (postgres): has every table permission, so only the trigger stops it
select throws_ok($q$update public.activity_log set action = 'edited'$q$, 'P0001', 'activity_log is append-only', 'table owner cannot edit the log');
select throws_ok('delete from public.activity_log', 'P0001', 'activity_log is append-only', 'table owner cannot delete the log');
select throws_ok('truncate public.activity_log', 'P0001', 'activity_log is append-only', 'table owner cannot truncate the log');

-- Appending still works, and the original row is untouched
select lives_ok(
  $q$insert into public.activity_log (company_id, actor_id, actor_is_staff, actor_name, action)
     values ('00000000-0000-0000-0000-00000000000a', null, false, 'system', 'test.appended')$q$,
  'new log rows can still be added'
);
select results_eq(
  $q$select action from public.activity_log where company_id = '00000000-0000-0000-0000-00000000000a' order by id$q$,
  $$values ('test.original'::text), ('test.appended'::text)$$,
  'original log row is unchanged'
);

select * from finish();
rollback;
