-- Rule 6.1: one company can never read or change another company's data,
-- checked in the database itself for every customer role, both staff roles,
-- anonymous users, a signed-in user with no company, and the service_role key.
-- Contact details in private.contacts are out of reach for all of them.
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

create function tests.login_service_role() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform set_config('role', 'service_role', true);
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

-- People with an email, counted as the table owner. The real seed may be
-- loaded too, so "everyone searchable" is the real total, not the fixture count.
create function tests.searchable_total() returns int language sql security definer set search_path = '' as $$
  select count(*)::int from public.people where has_email;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (inserted as the table owner) -------------------------------------
-- Company A = ...0a, company B = ...0b
-- a0..01-04 / b0..01-04 = owner, admin, recruiter, hiring manager
-- c0..01 = staff admin, c0..02 = operator, e0..01 = signed in, no company
-- People: d0..01 has email, d0..02 has no email, d0..03 has email and is do-not-contact
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-00000000000a', 'Alpha', 'alpha.test'),
  ('00000000-0000-0000-0000-00000000000b', 'Bravo', 'bravo.test');

insert into auth.users (id, email) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test'),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test'),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test'),
  ('a0000000-0000-0000-0000-000000000004', 'hm@alpha.test'),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test'),
  ('b0000000-0000-0000-0000-000000000002', 'admin@bravo.test'),
  ('b0000000-0000-0000-0000-000000000003', 'recruiter@bravo.test'),
  ('b0000000-0000-0000-0000-000000000004', 'hm@bravo.test'),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test'),
  ('c0000000-0000-0000-0000-000000000002', 'operator@staff.test'),
  ('e0000000-0000-0000-0000-000000000001', 'nobody@charlie.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a0000000-0000-0000-0000-000000000001', 'owner@alpha.test', 'A Owner', '00000000-0000-0000-0000-00000000000a', 'owner', null),
  ('a0000000-0000-0000-0000-000000000002', 'admin@alpha.test', 'A Admin', '00000000-0000-0000-0000-00000000000a', 'admin', null),
  ('a0000000-0000-0000-0000-000000000003', 'recruiter@alpha.test', 'A Recruiter', '00000000-0000-0000-0000-00000000000a', 'recruiter', null),
  ('a0000000-0000-0000-0000-000000000004', 'hm@alpha.test', 'A Hiring Manager', '00000000-0000-0000-0000-00000000000a', 'hiring_manager', null),
  ('b0000000-0000-0000-0000-000000000001', 'owner@bravo.test', 'B Owner', '00000000-0000-0000-0000-00000000000b', 'owner', null),
  ('b0000000-0000-0000-0000-000000000002', 'admin@bravo.test', 'B Admin', '00000000-0000-0000-0000-00000000000b', 'admin', null),
  ('b0000000-0000-0000-0000-000000000003', 'recruiter@bravo.test', 'B Recruiter', '00000000-0000-0000-0000-00000000000b', 'recruiter', null),
  ('b0000000-0000-0000-0000-000000000004', 'hm@bravo.test', 'B Hiring Manager', '00000000-0000-0000-0000-00000000000b', 'hiring_manager', null),
  ('c0000000-0000-0000-0000-000000000001', 'admin@staff.test', 'Staff Admin', null, null, 'staff_admin'),
  ('c0000000-0000-0000-0000-000000000002', 'operator@staff.test', 'Staff Operator', null, null, 'operator');

insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  ('d0000000-0000-0000-0000-000000000001', 'pat|lee|acme.test', 'Pat', 'Lee', 'CFO', 'Acme', 'acme.test', 'Dallas', 'TX', false, true),
  ('d0000000-0000-0000-0000-000000000002', 'sam|roe|acme.test', 'Sam', 'Roe', 'COO', 'Acme', 'acme.test', 'Dallas', 'TX', false, false),
  ('d0000000-0000-0000-0000-000000000003', 'kim|day|acme.test', 'Kim', 'Day', 'CFO', 'Acme', 'acme.test', 'Austin', 'TX', true, true);

insert into private.contacts (person_id, email, direct_phone) values
  ('d0000000-0000-0000-0000-000000000001', 'pat.lee@acme.test', '+1 214 555 0101'),
  ('d0000000-0000-0000-0000-000000000003', 'kim.day@acme.test', null);

insert into public.contact_opens (company_id, person_id, opened_by) values
  ('00000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001'),
  ('00000000-0000-0000-0000-00000000000b', 'd0000000-0000-0000-0000-000000000003', 'b0000000-0000-0000-0000-000000000001');

insert into public.activity_log (company_id, actor_id, actor_is_staff, actor_name, action, customer_visible) values
  ('00000000-0000-0000-0000-00000000000a', 'a0000000-0000-0000-0000-000000000001', false, 'A Owner', 'test.a_visible', true),
  ('00000000-0000-0000-0000-00000000000a', 'c0000000-0000-0000-0000-000000000001', true, 'Staff Admin', 'test.a_internal', false),
  ('00000000-0000-0000-0000-00000000000b', 'b0000000-0000-0000-0000-000000000001', false, 'B Owner', 'test.b_visible', true),
  (null, 'c0000000-0000-0000-0000-000000000001', true, 'Staff Admin', 'test.global', false);

-- Checks for one customer user. 37 assertions. --------------------------------
create function tests.member_checks(p_user uuid, p_label text, p_own uuid, p_other uuid, p_role public.company_role)
returns setof text language plpgsql as $$
declare
  n int;
  can_search boolean := p_role in ('owner', 'admin', 'recruiter');
  can_manage boolean := p_role in ('owner', 'admin');
begin
  perform tests.login(p_user);

  -- companies (7)
  return next is((select count(*)::int from public.companies where id = p_own), 1, p_label || ': sees own company');
  return next is((select count(*)::int from public.companies where id = p_other), 0, p_label || ': cannot see the other company');
  update public.companies set name = 'Hacked' where id = p_other;
  get diagnostics n = row_count;
  return next is(n, 0, p_label || ': cannot rename the other company');
  update public.companies set name = name where id = p_own;
  get diagnostics n = row_count;
  return next is(n, case when can_manage then 1 else 0 end,
    p_label || case when can_manage then ': can' else ': cannot' end || ' rename own company');
  return next throws_ok(format('update public.companies set domain = %L where id = %L', 'other.test', p_own),
    '42501', null, p_label || ': cannot change own company domain');
  return next throws_ok(format('delete from public.companies where id = %L', p_other),
    '42501', null, p_label || ': cannot delete companies');
  return next throws_ok($q$insert into public.companies (name, domain) values ('Evil', 'evil.test')$q$,
    '42501', null, p_label || ': cannot create companies directly');

  -- profiles (10)
  return next is((select count(*)::int from public.profiles where company_id = p_own), 4, p_label || ': sees own company members');
  return next is((select count(*)::int from public.profiles where company_id = p_other), 0, p_label || ': cannot see the other company members');
  return next is((select count(*)::int from public.profiles where staff_role is not null), 0, p_label || ': cannot see staff profiles');
  update public.profiles set full_name = full_name where user_id = p_user;
  get diagnostics n = row_count;
  return next is(n, 1, p_label || ': can edit own name');
  update public.profiles set full_name = 'Hacked' where company_id = p_other;
  get diagnostics n = row_count;
  return next is(n, 0, p_label || ': cannot edit the other company members');
  return next throws_ok(format('update public.profiles set company_role = %L where user_id = %L', 'owner', p_user),
    '42501', null, p_label || ': cannot change own role');
  return next throws_ok(format('update public.profiles set company_id = %L where user_id = %L', p_other, p_user),
    '42501', null, p_label || ': cannot move to the other company');
  return next throws_ok(format('update public.profiles set staff_role = %L where user_id = %L', 'staff_admin', p_user),
    '42501', null, p_label || ': cannot make themselves staff');
  return next throws_ok(format('insert into public.profiles (user_id, email, company_id, company_role) values (%L, %L, %L, %L)',
      'e0000000-0000-0000-0000-000000000001', 'nobody@charlie.test', p_other, 'owner'),
    '42501', null, p_label || ': cannot insert profiles');
  return next throws_ok(format('delete from public.profiles where user_id = %L', p_user),
    '42501', null, p_label || ': cannot delete profiles');

  -- people (6)
  return next is((select count(*)::int from public.people), case when can_search then tests.searchable_total() else 0 end,
    p_label || case when can_search then ': can search people with an email' else ': cannot search people' end);
  return next is((select count(*)::int from public.people where not has_email), 0, p_label || ': never sees people without an email');
  return next throws_ok('select person_key from public.people', '42501', null,
    p_label || ': cannot read person_key (it would give the email away)');
  return next throws_ok('select company_domain from public.people', '42501', null,
    p_label || ': cannot read company_domain (it would give the email away)');
  return next throws_ok($q$insert into public.people (person_key, first_name, last_name) values ('x|y|z', 'X', 'Y')$q$,
    '42501', null, p_label || ': cannot add people');
  return next throws_ok($q$update public.people set on_dnc = false$q$,
    '42501', null, p_label || ': cannot change people (for example clear do-not-contact)');

  -- private contacts (2)
  return next throws_ok('select email from private.contacts', '42501', null, p_label || ': cannot read private.contacts');
  return next throws_ok('update private.contacts set email = null', '42501', null, p_label || ': cannot change private.contacts');

  -- contact opens (4)
  return next is((select count(*)::int from public.contact_opens where company_id = p_other), 0, p_label || ': cannot see the other company opens');
  return next is((select count(*)::int from public.contact_opens where company_id = p_own), case when can_search then 1 else 0 end,
    p_label || case when can_search then ': sees own company opens' else ': cannot see opens' end);
  return next throws_ok(format('insert into public.contact_opens (company_id, person_id, opened_by) values (%L, %L, %L)',
      p_own, 'd0000000-0000-0000-0000-000000000002', p_user),
    '42501', null, p_label || ': cannot record an open directly (skipping plan and cap)');
  return next throws_ok('delete from public.contact_opens', '42501', null, p_label || ': cannot delete opens');

  -- settings (2)
  return next is((select count(*)::int from public.settings), 1, p_label || ': can read settings');
  update public.settings set daily_open_cap = daily_open_cap;
  get diagnostics n = row_count;
  return next is(n, 0, p_label || ': cannot change settings');

  -- activity log (6)
  return next is((select count(*)::int from public.activity_log where company_id = p_other), 0, p_label || ': cannot see the other company log');
  return next is((select count(*)::int from public.activity_log where company_id = p_own), case when can_manage then 1 else 0 end,
    p_label || case when can_manage then ': sees own company visible log rows' else ': cannot see the log' end);
  return next is((select count(*)::int from public.activity_log where not customer_visible), 0, p_label || ': never sees staff-only log rows');
  return next throws_ok($q$insert into public.activity_log (action, actor_is_staff) values ('forged', false)$q$,
    '42501', null, p_label || ': cannot write log rows directly');
  return next throws_ok($q$update public.activity_log set action = 'edited'$q$, '42501', null, p_label || ': cannot edit the log');
  return next throws_ok('delete from public.activity_log', '42501', null, p_label || ': cannot delete the log');

  reset role;
end $$;

-- Checks for one staff user. 15 assertions. ------------------------------------
create function tests.staff_checks(p_user uuid, p_label text, p_is_admin boolean)
returns setof text language plpgsql as $$
declare
  n int;
begin
  perform tests.login(p_user);

  return next is((select count(*)::int from public.companies), tests.total('public.companies'), p_label || ': sees every company');
  return next is((select count(*)::int from public.profiles), tests.total('public.profiles'), p_label || ': sees every profile');
  return next is((select count(*)::int from public.people), tests.total('public.people'), p_label || ': sees every person');
  return next throws_ok('select person_key from public.people', '42501', null, p_label || ': cannot read person_key');
  return next throws_ok('select company_domain from public.people', '42501', null, p_label || ': cannot read company_domain');
  return next is((select count(*)::int from public.contact_opens), tests.total('public.contact_opens'), p_label || ': sees every company opens');
  return next is((select count(*)::int from public.activity_log), tests.total('public.activity_log'), p_label || ': sees every log row');
  return next throws_ok('select email from private.contacts', '42501', null, p_label || ': cannot read private.contacts directly');
  return next throws_ok(format('insert into public.contact_opens (company_id, person_id, opened_by) values (%L, %L, %L)',
      '00000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000002', p_user),
    '42501', null, p_label || ': cannot record an open directly');
  update public.settings set daily_open_cap = daily_open_cap;
  get diagnostics n = row_count;
  return next is(n, case when p_is_admin then 1 else 0 end,
    p_label || case when p_is_admin then ': can change settings' else ': cannot change settings' end);
  return next throws_ok(format('insert into public.profiles (user_id, email, staff_role) values (%L, %L, %L)',
      'e0000000-0000-0000-0000-000000000001', 'nobody@charlie.test', 'staff_admin'),
    '42501', null, p_label || ': cannot insert profiles directly');
  return next throws_ok(format('update public.profiles set staff_role = %L where user_id = %L', 'staff_admin', p_user),
    '42501', null, p_label || ': cannot change own staff role');
  return next throws_ok($q$insert into public.activity_log (action, actor_is_staff) values ('forged', true)$q$,
    '42501', null, p_label || ': cannot write log rows directly');
  return next throws_ok($q$update public.activity_log set action = 'edited'$q$, '42501', null, p_label || ': cannot edit the log');
  return next throws_ok('delete from public.activity_log', '42501', null, p_label || ': cannot delete the log');

  reset role;
end $$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(8 * 37 + 2 * 15 + 9 + 6 + 6);

-- Every customer role, company A against company B, and back -------------------
select * from tests.member_checks('a0000000-0000-0000-0000-000000000001', 'A owner', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', 'owner');
select * from tests.member_checks('a0000000-0000-0000-0000-000000000002', 'A admin', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', 'admin');
select * from tests.member_checks('a0000000-0000-0000-0000-000000000003', 'A recruiter', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', 'recruiter');
select * from tests.member_checks('a0000000-0000-0000-0000-000000000004', 'A hiring manager', '00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b', 'hiring_manager');
select * from tests.member_checks('b0000000-0000-0000-0000-000000000001', 'B owner', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a', 'owner');
select * from tests.member_checks('b0000000-0000-0000-0000-000000000002', 'B admin', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a', 'admin');
select * from tests.member_checks('b0000000-0000-0000-0000-000000000003', 'B recruiter', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a', 'recruiter');
select * from tests.member_checks('b0000000-0000-0000-0000-000000000004', 'B hiring manager', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000a', 'hiring_manager');

-- Staff --------------------------------------------------------------------------
select * from tests.staff_checks('c0000000-0000-0000-0000-000000000001', 'Staff admin', true);
select * from tests.staff_checks('c0000000-0000-0000-0000-000000000002', 'Operator', false);

-- Anonymous (not signed in): nothing at all. 9 assertions ----------------------
select tests.login_anon();
select throws_ok('select * from public.companies', '42501', null, 'anon: cannot read companies');
select throws_ok('select * from public.profiles', '42501', null, 'anon: cannot read profiles');
select throws_ok('select * from public.people', '42501', null, 'anon: cannot read people');
select throws_ok('select * from public.contact_opens', '42501', null, 'anon: cannot read contact opens');
select throws_ok('select * from public.settings', '42501', null, 'anon: cannot read settings');
select throws_ok('select * from public.activity_log', '42501', null, 'anon: cannot read the log');
select throws_ok('select * from private.contacts', '42501', null, 'anon: cannot read private.contacts');
select throws_ok($q$insert into public.companies (name, domain) values ('Evil', 'evil.test')$q$, '42501', null, 'anon: cannot create companies');
select throws_ok('select rls.current_company_id()', '42501', null, 'anon: cannot run the helper functions');
reset role;

-- Signed in but not in any company (for example mid sign-up). 6 assertions -----
select tests.login('e0000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.companies), 0, 'no company: sees no companies');
select is((select count(*)::int from public.profiles), 0, 'no company: sees no profiles');
select is((select count(*)::int from public.people), 0, 'no company: cannot search people');
select is((select count(*)::int from public.contact_opens), 0, 'no company: sees no opens');
select is((select count(*)::int from public.activity_log), 0, 'no company: sees no log rows');
select throws_ok('select email from private.contacts', '42501', null, 'no company: cannot read private.contacts');
reset role;

-- service_role key: skips row-level security, but still has no way into private
-- and cannot forge opens or log rows. 6 assertions --------------------------------
select tests.login_service_role();
select is((select count(*)::int from public.companies), tests.total('public.companies'), 'service_role: can read companies (it skips row-level security)');
select throws_ok('select person_key, company_domain from public.people', '42501', null, 'service_role: cannot read person_key or company_domain');
select throws_ok('select email from private.contacts', '42501', null, 'service_role: cannot read private.contacts');
select throws_ok('update private.contacts set email = null', '42501', null, 'service_role: cannot change private.contacts');
select throws_ok(
  $q$insert into public.contact_opens (company_id, person_id, opened_by)
     values ('00000000-0000-0000-0000-00000000000a', 'd0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000001')$q$,
  '42501', null, 'service_role: cannot record an open directly');
select throws_ok($q$update public.settings set daily_open_cap = 100000$q$, '42501', null, 'service_role: cannot change settings');
reset role;

select * from finish();
rollback;
