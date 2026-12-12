-- Step 2: invites and roles. Every rule is checked inside the database
-- functions, so calling them straight through the API cannot skip it.
--
--   * Owner and Admin invite people on their own company domain only, and
--     never as Owner. Recruiters, Hiring managers and staff cannot.
--   * Owner and Admin change roles. Nobody changes their own role, nobody
--     grants Owner, and an Admin cannot change the Owner's role.
--   * Only a Staff admin invites staff, only on the staff domain, and only a
--     Staff admin changes staff roles.
--   * Invites are separated per company like every other customer table.
--   * Every invite, revoke and role change writes a log row.
begin;
create extension if not exists pgtap with schema extensions;

-- Test helpers (rolled back at the end) --------------------------------------
create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function tests.login_anon() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"anon"}', true);
  perform set_config('role', 'anon', true);
end $$;

-- Use after `reset role`.
create function tests.logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end $$;

-- An invite id looked up as the table owner, so a test can try to use an id
-- the signed-in user is not allowed to see.
create function tests.invite_id(p_email text) returns uuid language sql security definer set search_path = '' as $$
  select i.id from public.invites i where i.email = p_email;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (inserted as the table owner) -------------------------------------
-- Company A (alpha.test): a..01 owner, a..02 admin, a..03 recruiter, a..04 hiring manager
-- Company B (bravo.test): b..01 owner, b..02 recruiter
-- Staff (harbor-staff.test): c..01 staff admin, c..02 operator (t.* so they never clash with the seeded accounts)
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-00000000000a', 'Alpha', 'alpha.test'),
  ('00000000-0000-0000-0000-00000000000b', 'Bravo', 'bravo.test');

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test'),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test'),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test'),
  ('a0000000-0000-0000-0000-000000000004', 'hm@alpha.test'),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test'),
  ('b0000000-0000-0000-0000-000000000002', 'recruiter@bravo.test'),
  ('c0000000-0000-0000-0000-000000000001', 't.admin@harbor-staff.test'),
  ('c0000000-0000-0000-0000-000000000002', 't.operator@harbor-staff.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test', 'A Owner', '00000000-0000-0000-0000-00000000000a', 'owner', null),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test', 'A Admin', '00000000-0000-0000-0000-00000000000a', 'admin', null),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test', 'A Recruiter', '00000000-0000-0000-0000-00000000000a', 'recruiter', null),
  ('a0000000-0000-0000-0000-000000000004', 'hm@alpha.test', 'A Hiring Manager', '00000000-0000-0000-0000-00000000000a', 'hiring_manager', null),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test', 'B Owner', '00000000-0000-0000-0000-00000000000b', 'owner', null),
  ('b0000000-0000-0000-0000-000000000002', 'recruiter@bravo.test', 'B Recruiter', '00000000-0000-0000-0000-00000000000b', 'recruiter', null),
  ('c0000000-0000-0000-0000-000000000001', 't.admin@harbor-staff.test', 'Staff Admin', null, null, 'staff_admin'),
  ('c0000000-0000-0000-0000-000000000002', 't.operator@harbor-staff.test', 'Staff Operator', null, null, 'operator');

select plan(72);

-- ---------------------------------------------------------------------------
-- The invites table: row-level security on, no direct writes
-- ---------------------------------------------------------------------------
select has_table('public', 'invites', 'public.invites exists');
select ok((select relrowsecurity from pg_class where oid = 'public.invites'::regclass), 'row-level security is on for invites');
select ok(not has_table_privilege('authenticated', 'public.invites', 'INSERT,UPDATE,DELETE,TRUNCATE'),
  'authenticated cannot write invites directly');
select ok(not has_table_privilege('anon', 'public.invites', 'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'), 'anon cannot touch invites');
select ok(not has_table_privilege('service_role', 'public.invites', 'INSERT,UPDATE,DELETE,TRUNCATE'),
  'service_role cannot write invites');
select ok(not has_function_privilege('anon', 'public.create_invite(text, public.company_role)', 'EXECUTE'),
  'anon cannot call create_invite');
select ok(not has_function_privilege('anon', 'public.create_staff_invite(text, public.staff_role)', 'EXECUTE'),
  'anon cannot call create_staff_invite');

-- ---------------------------------------------------------------------------
-- Company invites
-- ---------------------------------------------------------------------------
select tests.login('a0000000-0000-0000-0000-000000000001');  -- A owner
select lives_ok($$select public.create_invite('  New.Recruiter@Alpha.test ', 'recruiter')$$, 'Owner invites a Recruiter on the company domain');
select results_eq(
  $$select email, company_id, company_role::text, staff_role::text, status::text, invited_by from public.invites
     where email = 'new.recruiter@alpha.test'$$,
  $$values ('new.recruiter@alpha.test', '00000000-0000-0000-0000-00000000000a'::uuid, 'recruiter', null::text, 'pending',
            'a0000000-0000-0000-0000-000000000001'::uuid)$$,
  'the invite is stored lower-case, for the Owner''s company, pending, with who invited'
);
select throws_ok($$select public.create_invite('someone@bravo.test', 'recruiter')$$, 'P0001', null,
  'Owner cannot invite someone on another company''s domain');
select throws_ok($$select public.create_invite('someone@gmail.com', 'recruiter')$$, 'P0001', null,
  'Owner cannot invite a free-mail address');
select throws_ok($$select public.create_invite('someone@harbor-staff.test', 'admin')$$, 'P0001', null,
  'Owner cannot invite someone on the staff domain');
select throws_ok($$select public.create_invite('next.owner@alpha.test', 'owner')$$, 'P0001', null,
  'nobody can be invited as Owner');
select throws_ok($$select public.create_invite('new.recruiter@alpha.test', 'admin')$$, 'P0001', null,
  'a second pending invite for the same email is refused');
select throws_ok($$select public.create_invite('recruiter@alpha.test', 'admin')$$, 'P0001', null,
  'an existing member cannot be invited again');
select throws_ok($$select public.create_invite('recruiter@bravo.test', 'admin')$$, 'P0001', null,
  'a member of another company cannot be invited');
select throws_ok($$select public.create_invite('not-an-email', 'admin')$$, 'P0001', null, 'a non-email is refused');
reset role; select tests.logout();

select tests.login('a0000000-0000-0000-0000-000000000002');  -- A admin
select lives_ok($$select public.create_invite('new.hm@alpha.test', 'hiring_manager')$$, 'Admin invites a Hiring manager');
select throws_ok($$select public.create_invite('next.owner@alpha.test', 'owner')$$, 'P0001', null, 'Admin cannot invite an Owner');
reset role; select tests.logout();

select tests.login('a0000000-0000-0000-0000-000000000003');  -- A recruiter
select throws_ok($$select public.create_invite('x@alpha.test', 'recruiter')$$, '42501', null, 'Recruiter cannot invite');
select is((select count(*)::int from public.invites), 0, 'Recruiter cannot see invites');
reset role; select tests.logout();

select tests.login('a0000000-0000-0000-0000-000000000004');  -- A hiring manager
select throws_ok($$select public.create_invite('x@alpha.test', 'recruiter')$$, '42501', null, 'Hiring manager cannot invite');
reset role; select tests.logout();

select tests.login('c0000000-0000-0000-0000-000000000001');  -- staff admin
select throws_ok($$select public.create_invite('x@alpha.test', 'recruiter')$$, '42501', null,
  'staff cannot add people to a customer company through create_invite');
reset role; select tests.logout();

-- Direct writes are refused even for the Owner
select tests.login('a0000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.invites (email, company_id, company_role) values ('x@alpha.test', '00000000-0000-0000-0000-00000000000a', 'admin')$$,
  '42501', null, 'Owner cannot insert an invite directly');
select throws_ok($$update public.invites set company_role = 'admin'$$, '42501', null, 'Owner cannot edit an invite directly');
select throws_ok($$insert into public.invites (email, staff_role) values ('me@harbor-staff.test', 'staff_admin')$$,
  '42501', null, 'a customer cannot create a staff invite directly');
reset role; select tests.logout();

-- ---------------------------------------------------------------------------
-- Separation: company B cannot see or touch company A's invites
-- ---------------------------------------------------------------------------
select tests.login('b0000000-0000-0000-0000-000000000001');  -- B owner
select is((select count(*)::int from public.invites), 0, 'company B Owner sees none of company A''s invites');
select throws_ok($$select public.revoke_invite((select id from public.invites where email = 'new.hm@alpha.test'))$$,
  'P0001', null, 'company B Owner cannot revoke an invite it cannot see');
select throws_ok(
  format('select public.revoke_invite(%L)', tests.invite_id('new.hm@alpha.test')),
  '42501', null, 'company B Owner cannot revoke company A''s invite even with its id');
reset role; select tests.logout();
select is((select status::text from public.invites where email = 'new.hm@alpha.test'), 'pending', 'company A''s invite is untouched');

select tests.login('a0000000-0000-0000-0000-000000000002');  -- A admin
select is((select count(*)::int from public.invites), 2, 'company A Admin sees both company A invites');
select lives_ok(format('select public.revoke_invite(%L)', (select id from public.invites where email = 'new.hm@alpha.test')),
  'company A Admin revokes an invite');
select throws_ok(format('select public.revoke_invite(%L)', (select id from public.invites where email = 'new.hm@alpha.test')),
  'P0001', null, 'a revoked invite cannot be revoked again');
reset role; select tests.logout();
select is((select status::text from public.invites where email = 'new.hm@alpha.test'), 'revoked', 'the invite is revoked');

-- ---------------------------------------------------------------------------
-- Role changes
-- ---------------------------------------------------------------------------
select tests.login('a0000000-0000-0000-0000-000000000001');  -- A owner
select lives_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000003', 'hiring_manager')$$,
  'Owner changes a Recruiter to Hiring manager');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000001', 'admin')$$, 'P0001', null,
  'Owner cannot change their own role');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000002', 'owner')$$, 'P0001', null,
  'Owner cannot make someone else Owner');
select throws_ok($$select public.change_member_role('b0000000-0000-0000-0000-000000000002', 'admin')$$, 'P0001', null,
  'Owner cannot change the role of another company''s member');
select throws_ok($$select public.change_member_role('c0000000-0000-0000-0000-000000000002', 'admin')$$, 'P0001', null,
  'Owner cannot change a staff member''s role');
reset role; select tests.logout();
select is((select company_role::text from public.profiles where user_id = 'b0000000-0000-0000-0000-000000000002'), 'recruiter',
  'the other company''s member is unchanged');

select tests.login('a0000000-0000-0000-0000-000000000002');  -- A admin
select lives_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000004', 'recruiter')$$,
  'Admin changes a Hiring manager to Recruiter');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000001', 'recruiter')$$, 'P0001', null,
  'Admin cannot change the Owner''s role');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000001', 'admin')$$, 'P0001', null,
  'Admin cannot change the Owner''s role, even to Admin');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000002', 'recruiter')$$, 'P0001', null,
  'Admin cannot change their own role');
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000003', 'owner')$$, 'P0001', null,
  'Admin cannot make anyone Owner');
reset role; select tests.logout();
select is((select company_role::text from public.profiles where user_id = 'a0000000-0000-0000-0000-000000000001'), 'owner',
  'the Owner is still Owner');

select tests.login('a0000000-0000-0000-0000-000000000004');  -- now a recruiter
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000003', 'admin')$$, '42501', null,
  'Recruiter cannot change roles');
select throws_ok($$update public.profiles set company_role = 'owner' where user_id = 'a0000000-0000-0000-0000-000000000004'$$,
  '42501', null, 'nobody can change their own role directly in profiles');
reset role; select tests.logout();

select tests.login('a0000000-0000-0000-0000-000000000003');  -- now a hiring manager
select throws_ok($$select public.change_member_role('a0000000-0000-0000-0000-000000000004', 'admin')$$, '42501', null,
  'Hiring manager cannot change roles');
reset role; select tests.logout();

select results_eq(
  $$select company_role::text from public.profiles where user_id in ('a0000000-0000-0000-0000-000000000003', 'a0000000-0000-0000-0000-000000000004') order by user_id$$,
  $$values ('hiring_manager'), ('recruiter')$$,
  'only the allowed role changes happened'
);

-- ---------------------------------------------------------------------------
-- Staff invites and staff roles
-- ---------------------------------------------------------------------------
select tests.login('c0000000-0000-0000-0000-000000000001');  -- staff admin
select lives_ok($$select public.create_staff_invite('New.Operator@harbor-staff.test', 'operator')$$,
  'Staff admin invites an Operator on the staff domain');
select results_eq(
  $$select company_id, company_role::text, staff_role::text, invited_by from public.invites where email = 'new.operator@harbor-staff.test'$$,
  $$values (null::uuid, null::text, 'operator', 'c0000000-0000-0000-0000-000000000001'::uuid)$$,
  'the staff invite has no company and the chosen staff role'
);
select throws_ok($$select public.create_staff_invite('someone@alpha.test', 'operator')$$, 'P0001', null,
  'staff invites only work for the staff domain (customer domain refused)');
select throws_ok($$select public.create_staff_invite('someone@gmail.com', 'staff_admin')$$, 'P0001', null,
  'staff invites only work for the staff domain (free domain refused)');
select throws_ok($$select public.create_staff_invite('t.operator@harbor-staff.test', 'staff_admin')$$, 'P0001', null,
  'existing staff cannot be invited again');
select lives_ok($$select public.change_staff_role('c0000000-0000-0000-0000-000000000002', 'staff_admin')$$,
  'Staff admin promotes the Operator');
select lives_ok($$select public.change_staff_role('c0000000-0000-0000-0000-000000000002', 'operator')$$,
  'and changes them back');
select throws_ok($$select public.change_staff_role('c0000000-0000-0000-0000-000000000001', 'operator')$$, 'P0001', null,
  'Staff admin cannot change their own role');
select throws_ok($$select public.change_staff_role('a0000000-0000-0000-0000-000000000003', 'staff_admin')$$, 'P0001', null,
  'a customer cannot be made staff');
select is((select count(*)::int from public.invites
            where email in ('new.recruiter@alpha.test', 'new.hm@alpha.test', 'new.operator@harbor-staff.test')), 3,
  'staff see every invite, customer and staff');
reset role; select tests.logout();
select ok((select staff_role is null from public.profiles where user_id = 'a0000000-0000-0000-0000-000000000003'),
  'the customer is still not staff');

select tests.login('c0000000-0000-0000-0000-000000000002');  -- operator
select throws_ok($$select public.create_staff_invite('x@harbor-staff.test', 'operator')$$, '42501', null, 'Operator cannot invite staff');
select throws_ok($$select public.change_staff_role('c0000000-0000-0000-0000-000000000001', 'operator')$$, '42501', null,
  'Operator cannot change staff roles');
select throws_ok(format('select public.revoke_invite(%L)', (select id from public.invites where email = 'new.operator@harbor-staff.test')),
  '42501', null, 'Operator cannot revoke a staff invite');
reset role; select tests.logout();

select tests.login('a0000000-0000-0000-0000-000000000001');  -- A owner
select throws_ok($$select public.create_staff_invite('me@harbor-staff.test', 'staff_admin')$$, '42501', null,
  'a customer Owner cannot invite staff');
select throws_ok($$select public.change_staff_role('c0000000-0000-0000-0000-000000000002', 'staff_admin')$$, '42501', null,
  'a customer Owner cannot change staff roles');
select is((select count(*)::int from public.invites where company_id is null), 0, 'customers never see staff invites');
reset role; select tests.logout();

select tests.login('c0000000-0000-0000-0000-000000000001');
select lives_ok(format('select public.revoke_invite(%L)', (select id from public.invites where email = 'new.operator@harbor-staff.test')),
  'Staff admin revokes a staff invite');
reset role; select tests.logout();

-- ---------------------------------------------------------------------------
-- Everything above was logged, with who did it
-- ---------------------------------------------------------------------------
select results_eq(
  $$select action, actor_id, details ->> 'email', details ->> 'role', customer_visible from public.activity_log
     where company_id = '00000000-0000-0000-0000-00000000000a' and action like 'invite.%' order by id$$,
  $$values ('invite.created', 'a0000000-0000-0000-0000-000000000001'::uuid, 'new.recruiter@alpha.test', 'recruiter', true),
           ('invite.created', 'a0000000-0000-0000-0000-000000000002'::uuid, 'new.hm@alpha.test', 'hiring_manager', true),
           ('invite.revoked', 'a0000000-0000-0000-0000-000000000002'::uuid, 'new.hm@alpha.test', 'hiring_manager', true)$$,
  'company invites and revokes are logged for the company, visible to it'
);
select results_eq(
  $$select actor_id, details ->> 'user_id', details -> 'old' ->> 'role', details -> 'new' ->> 'role' from public.activity_log
     where company_id = '00000000-0000-0000-0000-00000000000a' and action = 'member.role_changed' order by id$$,
  $$values ('a0000000-0000-0000-0000-000000000001'::uuid, 'a0000000-0000-0000-0000-000000000003', 'recruiter', 'hiring_manager'),
           ('a0000000-0000-0000-0000-000000000002'::uuid, 'a0000000-0000-0000-0000-000000000004', 'hiring_manager', 'recruiter')$$,
  'role changes are logged with old and new role'
);
select results_eq(
  $$select action, company_id, customer_visible from public.activity_log
     where action like 'staff.%' and actor_id = 'c0000000-0000-0000-0000-000000000001' order by id$$,
  $$values ('staff.invite_created', null::uuid, false),
           ('staff.role_changed', null::uuid, false),
           ('staff.role_changed', null::uuid, false),
           ('staff.invite_revoked', null::uuid, false)$$,
  'staff invites and role changes are logged, staff only'
);
select is((select count(*)::int from public.activity_log where company_id = '00000000-0000-0000-0000-00000000000b'), 0,
  'refused attempts by company B wrote nothing to its log');

select * from finish();
rollback;
