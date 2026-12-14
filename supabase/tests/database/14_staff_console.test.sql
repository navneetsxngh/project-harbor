-- Step 8: the staff console (F7, F8, rules 6.1, 6.2, 6.4; DECISIONS.md
-- "Staff console: how it is built").
--   * staff_overview: open requests, new customers and records opened today
--     against the cap, for staff only.
--   * set_daily_cap: Staff admin only, logged for staff, works at once, even
--     below today's opens. Reopening stays free.
--   * set_connector_mode: Staff admin only; live is refused with the reason.
--   * Staff work for a customer, and the customer's log says it was staff and who.
-- Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(35);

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
create function tests.overview() returns text
language sql as $$
  select concat_ws('|', o.open_requests, o.unassigned_requests, o.new_customers, o.opened_today, o.daily_cap, o.saved_alerts)
    from public.staff_overview() o;
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
-- The local database already holds data. The overview is checked against the
-- real counts, read here as the table owner, after this file's own rows.
delete from public.staff_alerts;

insert into public.companies (id, name, domain, plan_status, created_at) values
  ('00000000-0000-0000-0000-0000000000a4', 'Alpha Fourteen', 'alpha14.test', 'active', now() - interval '2 days'),
  ('00000000-0000-0000-0000-0000000000b4', 'Bravo Fourteen', 'bravo14.test', 'none', now() - interval '30 days');

insert into auth.users (id, email) values
  ('a1400000-0000-0000-0000-000000000001', 'owner@alpha14.test'),
  ('a1400000-0000-0000-0000-000000000003', 'recruiter@alpha14.test'),
  ('c1400000-0000-0000-0000-000000000001', 'admin@staff14.test'),
  ('c1400000-0000-0000-0000-000000000002', 'op@staff14.test');
insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a1400000-0000-0000-0000-000000000001', 'owner@alpha14.test', 'Alpha Owner', '00000000-0000-0000-0000-0000000000a4', 'owner', null),
  ('a1400000-0000-0000-0000-000000000003', 'recruiter@alpha14.test', 'Alpha Recruiter', '00000000-0000-0000-0000-0000000000a4', 'recruiter', null),
  ('c1400000-0000-0000-0000-000000000001', 'admin@staff14.test', 'Staff Admin Fourteen', null, null, 'staff_admin'),
  ('c1400000-0000-0000-0000-000000000002', 'op@staff14.test', 'Operator Fourteen', null, null, 'operator');

insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  ('d1400000-0000-0000-0000-000000000001', 'c|one|d14.test', 'Una', 'One', 'CFO', 'D14 Co', 'd14.test', 'Fourteen', 'ZZ', false, true),
  ('d1400000-0000-0000-0000-000000000002', 'c|two|d14.test', 'Tom', 'Two', 'CFO', 'D14 Co', 'd14.test', 'Fourteen', 'ZZ', false, true);
insert into private.contacts (person_id, email, direct_phone)
select id, lower(first_name || '.' || last_name || '@d14.test'), null from public.people where company_domain = 'd14.test';

-- Una was opened today by Alpha.
insert into public.contact_opens (company_id, person_id) values ('00000000-0000-0000-0000-0000000000a4', 'd1400000-0000-0000-0000-000000000001');

select tests.login('a1400000-0000-0000-0000-000000000003');
select lives_ok($$select public.create_request('CFO', 'Dallas', 1, '')$$, 'a request is open');
reset role;

create temp table expected as
select (select count(*)::int from public.requests where status <> 'done') as open_requests,
       (select count(*)::int from public.requests where status <> 'done' and assigned_to is null) as unassigned_requests,
       (select count(*)::int from public.companies where created_at >= now() - interval '7 days') as new_customers,
       (select count(*)::int from public.contact_opens
         where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date) as opened_today,
       (select daily_open_cap from public.settings) as daily_cap,
       (select count(*)::int from public.staff_alerts where status = 'saved') as saved_alerts;
grant select on expected to public;

-- The overview: staff only ----------------------------------------------------
select tests.login('c1400000-0000-0000-0000-000000000002');
select is(tests.overview(),
  (select concat_ws('|', open_requests, unassigned_requests, new_customers, opened_today, daily_cap, saved_alerts) from expected),
  'staff see open requests, new customers, records opened today, the cap and saved alerts, every customer together');
select ok((select new_customers from public.staff_overview()) >= 1, 'a company made 2 days ago is a new customer');
select ok((select opened_today from public.staff_overview()) >= 1, 'today''s open counts');
select tests.login('a1400000-0000-0000-0000-000000000001');
select throws_ok($$select * from public.staff_overview()$$, '42501', null, 'a customer cannot read the staff overview');
select tests.login_anon();
select throws_ok($$select * from public.staff_overview()$$, '42501', null, 'anon cannot');
select tests.login_service_role();
select throws_ok($$select * from public.staff_overview()$$, '42501', null, 'service_role cannot');
reset role;

-- The daily cap: Staff admin only ---------------------------------------------------
select tests.login('c1400000-0000-0000-0000-000000000002');
select throws_ok($$select public.set_daily_cap(150)$$, '42501', 'Only a Staff admin can change the daily cap.', 'an Operator cannot change the cap');
select tests.login('a1400000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_daily_cap(150)$$, '42501', null, 'a customer cannot change the cap');
select tests.login_anon();
select throws_ok($$select public.set_daily_cap(150)$$, '42501', null, 'anon cannot change the cap');
select tests.login_service_role();
select throws_ok($$select public.set_daily_cap(150)$$, '42501', null, 'service_role cannot change the cap');
select tests.login('c1400000-0000-0000-0000-000000000002');
update public.settings set daily_open_cap = 5;
reset role;
select is((select daily_open_cap from public.settings), (select daily_cap from expected), 'an Operator cannot change it directly either');

select tests.login('c1400000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_daily_cap(0)$$, '22023', 'The daily cap must be a whole number of at least 1.', 'the cap must be at least 1');
select throws_ok($$select public.set_daily_cap(null)$$, '22023', null, 'the cap must be given');
select throws_ok($$select public.set_daily_cap(-3)$$, '22023', null, 'the cap cannot be negative');

create temp table before_cap as select daily_open_cap as cap from public.settings;
grant select on before_cap to public;
select is(public.set_daily_cap((select cap from before_cap) + 7), (select cap from before_cap) + 7, 'a Staff admin changes the cap');
reset role;
select is((select daily_open_cap from public.settings), (select cap from before_cap) + 7, 'the new cap is saved');
select results_eq(
  $$select actor_name, customer_visible, (details->'old'->>'daily_open_cap')::int, (details->'new'->>'daily_open_cap')::int
      from public.activity_log where action = 'settings.updated' and created_at = now()$$,
  format($$values ('Staff Admin Fourteen'::text, false, %s, %s)$$, (select cap from before_cap), (select cap from before_cap) + 7),
  'the change is logged for staff, with who, the old and the new cap');
select tests.login('c1400000-0000-0000-0000-000000000001');
select is(public.set_daily_cap((select cap from before_cap) + 7), (select cap from before_cap) + 7, 'saving the same cap again');
reset role;
select is((select count(*)::int from public.activity_log where action = 'settings.updated' and created_at = now()), 1,
  'writes no second log entry');
select tests.login('a1400000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.activity_log where action = 'settings.updated'), 0, 'customers never see settings changes');
reset role;

-- A cap below today's opens works at once ---------------------------------------------
select tests.login('c1400000-0000-0000-0000-000000000001');
select lives_ok(format('select public.set_daily_cap(%s)', greatest((select opened_today from expected) - 1, 1)),
  'a Staff admin sets the cap below today''s opens');
reset role;
select ok((select daily_open_cap from public.settings) < (select opened_today from expected) or (select opened_today from expected) = 1,
  'the cap is now below (or at) what is already opened today');
select tests.login('a1400000-0000-0000-0000-000000000003');
select is((select status from public.open_contact('d1400000-0000-0000-0000-000000000002')), 'cap_reached',
  'the next new open is refused straight away');
select is((select status from public.open_contact('d1400000-0000-0000-0000-000000000001')), 'already_opened',
  'reopening a person already opened is still free');
reset role;
select is((select count(*)::int from public.contact_opens where person_id = 'd1400000-0000-0000-0000-000000000002'), 0, 'no record was used');
select tests.login('c1400000-0000-0000-0000-000000000002');
select is((select opened_today from public.staff_overview()), (select opened_today from expected),
  'the overview still counts every open of the day, above the new cap');
reset role;

-- Connector modes: Staff admin only, live refused with the reason ------------------------------
select tests.login('c1400000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_connector_mode('staff_alerts', 'live')$$, 'P0001',
  'Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.',
  'choosing live for the staff alert connector is refused with the reason');
select throws_ok($$select public.set_connector_mode('job_board', 'live')$$, 'P0001', null, 'and for the job board connector');
select lives_ok($$select public.set_connector_mode('payments', 'test')$$, 'test can be chosen');
reset role;
select is((select string_agg(name || '=' || mode, ',' order by name) from public.connector_settings),
  'email=test,job_board=test,payments=test,staff_alerts=test', 'every connector is still in test mode');
select tests.login('c1400000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.connector_settings), 4, 'staff read the connector modes');
select tests.login('a1400000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.connector_settings), 0, 'customers do not');
reset role;

-- Staff work for a customer; the customer sees it was staff and who ------------------------
select tests.login('c1400000-0000-0000-0000-000000000002');
select lives_ok($$select public.create_request('COO', 'Austin', 1, '', '00000000-0000-0000-0000-0000000000a4')$$,
  'an Operator sends a request inside the customer''s account');
select tests.login('a1400000-0000-0000-0000-000000000001');
select results_eq(
  $$select actor_name, actor_is_staff from public.activity_log where action = 'request.created' and details->>'role_title' = 'COO'$$,
  $$values ('Operator Fourteen'::text, true)$$,
  'the Owner''s log says it was Harbor staff, and who');
reset role;

select * from finish();
rollback;
