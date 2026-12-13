-- Step 4: opening contacts (F3, F4, section 5, rules 6.1, 6.2, 6.5; DECISIONS.md
-- "Opening contacts and the daily cap: how it is built").
-- public.open_contact is the only way to read private.contacts. It checks who
-- is calling, refuses people with no email or unknown ids, uses one record per
-- company and person ever, needs an active plan only for new opens, and holds
-- the shared daily cap. Refused opens use no record and save one staff alert
-- per day at the cap. Real parallel requests are tested in Vitest
-- (tests/integration/open-contacts.test.ts); pgTAP runs in one session.
-- The real seed and real opens may be in the database, so every count here is
-- scoped to the fixture companies, and the cap is set relative to today's
-- real count. Everything is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;

select plan(80);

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

-- One open as the current user, as text: status|email|phone|on_dnc|new_open.
create function tests.open(p_person uuid, p_company uuid default null) returns text
language sql as $$
  select concat_ws('|', o.status, coalesce(o.email, '-'), coalesce(o.direct_phone, '-'), o.on_dnc::text, o.new_open::text)
  from public.open_contact(p_person, p_company) o;
$$;

-- Opens for a fixture company, counted as the table owner (no row-level security).
create function tests.opens(p_company uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.contact_opens where company_id = p_company;
$$;

create function tests.open_logs(p_company uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.activity_log where company_id = p_company and action = 'contact.opened';
$$;

-- Today's real opens (US Central day), as the table owner.
create function tests.today_opens() returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.contact_opens
   where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-0000000000a8', 'Alpha Eight', 'alpha8.test'),
  ('00000000-0000-0000-0000-0000000000b8', 'Bravo Eight', 'bravo8.test');

insert into auth.users (id, email) values
  ('a8000000-0000-0000-0000-000000000001', 'owner@alpha8.test'),
  ('a8000000-0000-0000-0000-000000000002', 'admin@alpha8.test'),
  ('a8000000-0000-0000-0000-000000000003', 'recruiter@alpha8.test'),
  ('a8000000-0000-0000-0000-000000000004', 'hm@alpha8.test'),
  ('b8000000-0000-0000-0000-000000000003', 'recruiter@bravo8.test'),
  ('c8000000-0000-0000-0000-000000000001', 'admin@staff8.test'),
  ('c8000000-0000-0000-0000-000000000002', 'operator@staff8.test'),
  ('e8000000-0000-0000-0000-000000000001', 'nobody@charlie8.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a8000000-0000-0000-0000-000000000001', 'owner@alpha8.test', 'Owner', '00000000-0000-0000-0000-0000000000a8', 'owner', null),
  ('a8000000-0000-0000-0000-000000000002', 'admin@alpha8.test', 'Admin', '00000000-0000-0000-0000-0000000000a8', 'admin', null),
  ('a8000000-0000-0000-0000-000000000003', 'recruiter@alpha8.test', 'Recruiter', '00000000-0000-0000-0000-0000000000a8', 'recruiter', null),
  ('a8000000-0000-0000-0000-000000000004', 'hm@alpha8.test', 'Hiring Manager', '00000000-0000-0000-0000-0000000000a8', 'hiring_manager', null),
  ('b8000000-0000-0000-0000-000000000003', 'recruiter@bravo8.test', 'Bravo Recruiter', '00000000-0000-0000-0000-0000000000b8', 'recruiter', null),
  ('c8000000-0000-0000-0000-000000000001', 'admin@staff8.test', 'Staff Admin', null, null, 'staff_admin'),
  ('c8000000-0000-0000-0000-000000000002', 'operator@staff8.test', 'Operator Eight', null, null, 'operator');

insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  ('d8000000-0000-0000-0000-000000000001', 'e|direct|d8.test',   'Dee', 'Direct',   'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000002', 'e|nodirect|d8.test', 'Nod', 'NoDirect', 'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000003', 'e|dnc|d8.test',      'Dan', 'Dnc',      'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', true,  true),
  ('d8000000-0000-0000-0000-000000000004', 'e|noemail|d8.test',  'Ned', 'NoEmail',  'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, false),
  ('d8000000-0000-0000-0000-000000000005', 'e|staff|d8.test',    'Sid', 'Staffed',  'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000006', 'e|second|d8.test',   'Sec', 'Second',   'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000011', 'e|cap1|d8.test',     'Cap', 'One',      'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000012', 'e|cap2|d8.test',     'Cap', 'Two',      'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true),
  ('d8000000-0000-0000-0000-000000000013', 'e|cap3|d8.test',     'Cap', 'Three',    'CFO', 'D8 Co', 'd8.test', 'Eighttown', 'ZZ', false, true);

insert into private.contacts (person_id, email, direct_phone) values
  ('d8000000-0000-0000-0000-000000000001', 'dee.direct@d8.test',   '2145550001'),
  ('d8000000-0000-0000-0000-000000000002', 'nod.nodirect@d8.test', null),
  ('d8000000-0000-0000-0000-000000000003', 'dan.dnc@d8.test',      '2145550003'),
  ('d8000000-0000-0000-0000-000000000004', null,                   '2145550004'),
  ('d8000000-0000-0000-0000-000000000005', 'sid.staffed@d8.test',  '2145550005'),
  ('d8000000-0000-0000-0000-000000000006', 'sec.second@d8.test',   null),
  ('d8000000-0000-0000-0000-000000000011', 'cap.one@d8.test',      null),
  ('d8000000-0000-0000-0000-000000000012', 'cap.two@d8.test',      null),
  ('d8000000-0000-0000-0000-000000000013', 'cap.three@d8.test',    null);

-- Plenty of room under the cap until the cap tests below.
update public.settings set daily_open_cap = 1000000;

-- Plan status --------------------------------------------------------------
select is((select plan_status::text from public.companies where id = '00000000-0000-0000-0000-0000000000a8'), 'none',
  'a new company starts with no active plan');
update public.companies set plan_status = 'active' where id = '00000000-0000-0000-0000-0000000000a8';
select is((select count(*)::int from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a8' and action = 'plan.status_changed'
              and details = '{"old": {"plan_status": "none"}, "new": {"plan_status": "active"}}'::jsonb and customer_visible),
  1, 'a plan change is logged for the customer, old and new');

select tests.login('a8000000-0000-0000-0000-000000000001');
select throws_ok($$update public.companies set plan_status = 'none' where id = '00000000-0000-0000-0000-0000000000a8'$$,
  '42501', null, 'the Owner cannot change the plan status directly');
reset role;

-- Structure ------------------------------------------------------------------
select has_function('public', 'open_contact', array['uuid', 'uuid'], 'open_contact exists');
select is(pg_get_function_result('public.open_contact(uuid,uuid)'::regprocedure),
  'TABLE(status text, person_id uuid, email text, direct_phone text, on_dnc boolean, new_open boolean)',
  'open_contact returns the email and the direct number only: there is no mobile column');
select ok(has_function_privilege('authenticated', 'public.open_contact(uuid,uuid)', 'EXECUTE'), 'signed-in users can call open_contact');
select ok(not has_function_privilege('anon', 'public.open_contact(uuid,uuid)', 'EXECUTE'), 'anon cannot call open_contact');
select ok(not has_function_privilege('service_role', 'public.open_contact(uuid,uuid)', 'EXECUTE'), 'service_role cannot call open_contact');
select has_table('public', 'staff_alerts', 'staff alerts are stored');
select is((select relrowsecurity from pg_class where oid = 'public.staff_alerts'::regclass), true, 'staff_alerts has row-level security on');
select ok(not has_table_privilege('service_role', 'public.staff_alerts', 'SELECT,INSERT,UPDATE,DELETE'), 'service_role has no access to staff alerts');
select has_table('private', 'daily_open_lock', 'the daily lock row lives in private');

-- Who can open (rule 6.2) -----------------------------------------------------
select tests.login_anon();
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001')$$, '42501', null, 'anon cannot open a contact');
select tests.login_service_role();
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001')$$, '42501', null, 'service_role cannot open a contact');
select tests.login('e8000000-0000-0000-0000-000000000001');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001')$$, '42501', null, 'a user with no company cannot open a contact');
select tests.login('a8000000-0000-0000-0000-000000000004');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001')$$, '42501', null, 'a Hiring manager cannot open a contact');

select tests.login('b8000000-0000-0000-0000-000000000003');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a8')$$,
  '42501', null, 'a customer cannot open for another company by passing its id');

-- Bad people: refused for customers and staff alike ---------------------------
select tests.login('a8000000-0000-0000-0000-000000000003');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000004')$$, 'P0002', null, 'a person with no email is refused');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-0000000000ff')$$, 'P0002', null, 'an id that does not exist is refused');
select throws_ok($$select tests.open(null)$$, 'P0002', null, 'no id is refused');

select tests.login('c8000000-0000-0000-0000-000000000002');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001')$$, '22023', null,
  'staff must pick a customer: with no customer the open is refused');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000ff')$$,
  '22023', null, 'staff cannot open for a customer that does not exist');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-0000000000a8')$$,
  'P0002', null, 'staff cannot open a person with no email');
select throws_ok($$select tests.open('d8000000-0000-0000-0000-0000000000ff', '00000000-0000-0000-0000-0000000000a8')$$,
  'P0002', null, 'staff cannot open an id that does not exist');
reset role;

select is(tests.opens('00000000-0000-0000-0000-0000000000a8') + tests.opens('00000000-0000-0000-0000-0000000000b8'), 0,
  'none of the refused opens used a record');
select is(tests.open_logs('00000000-0000-0000-0000-0000000000a8'), 0, 'none of the refused opens was logged as an open');

-- No active plan --------------------------------------------------------------
select tests.login('b8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000001'), 'no_plan|-|-|false|false',
  'a company with no active plan cannot open a new contact, and gets no details');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000b8'), 0, 'the refused open used no record');

-- A new open -----------------------------------------------------------------
select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000001'), 'opened|dee.direct@d8.test|2145550001|false|true',
  'a recruiter opens a new contact: email and direct number');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 1, 'the first open uses one record');
select is((select opened_by from public.contact_opens where company_id = '00000000-0000-0000-0000-0000000000a8'
            and person_id = 'd8000000-0000-0000-0000-000000000001'),
  'a8000000-0000-0000-0000-000000000003'::uuid, 'the record says who opened it');
select is(tests.open_logs('00000000-0000-0000-0000-0000000000a8'), 1, 'the new open is in the activity log');
select results_eq(
  $$select actor_id, actor_is_staff, customer_visible, details->>'person_id', details->>'name'
      from public.activity_log
     where company_id = '00000000-0000-0000-0000-0000000000a8' and action = 'contact.opened'$$,
  $$values ('a8000000-0000-0000-0000-000000000003'::uuid, false, true, 'd8000000-0000-0000-0000-000000000001', 'Dee Direct')$$,
  'the log says who opened whom, for the customer to see');
select is((select count(*)::int from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a8' and action = 'contact.opened'
              and (details::text like '%@%' or details::text like '%2145550001%' or details::text ilike '%dee.direct%')),
  0, 'the log entry holds no email and no phone number');

-- Opening again is free, for anyone in the company -------------------------------
select tests.login('a8000000-0000-0000-0000-000000000001');
select is(tests.open('d8000000-0000-0000-0000-000000000001'), 'already_opened|dee.direct@d8.test|2145550001|false|false',
  'the Owner opening the same person again sees the details for free');
select tests.login('a8000000-0000-0000-0000-000000000002');
select is(tests.open('d8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a8'),
  'already_opened|dee.direct@d8.test|2145550001|false|false', 'an Admin passing their own company id is fine, and free');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 1, 'reopening used no record');
select is(tests.open_logs('00000000-0000-0000-0000-0000000000a8'), 1, 'reopening adds no "opened" log entry');

-- No direct number, and do-not-contact -------------------------------------------
select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000002'), 'opened|nod.nodirect@d8.test|-|false|true',
  'a person with no direct number opens with no number (the app shows "No direct number available")');
select is(tests.open('d8000000-0000-0000-0000-000000000003'), 'opened|dan.dnc@d8.test|2145550003|true|true',
  'a do-not-contact person can be opened, and the result says they are do-not-contact');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 3, 'three people opened, three records');

-- Reopening needs no plan; new opens do -----------------------------------------
update public.companies set plan_status = 'none' where id = '00000000-0000-0000-0000-0000000000a8';
select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000001'), 'already_opened|dee.direct@d8.test|2145550001|false|false',
  'reopening works without an active plan');
select is(tests.open('d8000000-0000-0000-0000-000000000006'), 'no_plan|-|-|false|false',
  'a new open without an active plan is refused');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 3, 'the refused open used no record');
update public.companies set plan_status = 'active' where id = '00000000-0000-0000-0000-0000000000a8';

-- Staff open for a customer ---------------------------------------------------------
select tests.login('c8000000-0000-0000-0000-000000000002');
select is(tests.open('d8000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000a8'),
  'opened|sid.staffed@d8.test|2145550005|false|true', 'an Operator opens a contact for a customer');
select is(tests.open('d8000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-0000000000a8'),
  'already_opened|dee.direct@d8.test|2145550001|false|false', 'staff reopening a person the customer opened is free');
select is(tests.open('d8000000-0000-0000-0000-000000000005', '00000000-0000-0000-0000-0000000000b8'),
  'no_plan|-|-|false|false', 'staff cannot open new contacts for a customer with no active plan');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 4, 'the staff open used the customer''s record');
select is(tests.opens('00000000-0000-0000-0000-0000000000b8'), 0, 'the refused staff open used no record');
select results_eq(
  $$select actor_id, actor_is_staff, actor_name, customer_visible
      from public.activity_log
     where company_id = '00000000-0000-0000-0000-0000000000a8' and action = 'contact.opened'
       and details->>'person_id' = 'd8000000-0000-0000-0000-000000000005'$$,
  $$values ('c8000000-0000-0000-0000-000000000002'::uuid, true, 'Operator Eight', true)$$,
  'the staff open is logged on the customer, marked as staff, with the staff member''s name');
select tests.login('a8000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.activity_log where action = 'contact.opened' and actor_is_staff
            and company_id = '00000000-0000-0000-0000-0000000000a8'),
  1, 'the customer''s Owner can see that staff opened a contact for them');
select tests.login('b8000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.contact_opens where company_id = '00000000-0000-0000-0000-0000000000a8'),
  0, 'another company cannot see these opens');
reset role;

-- The daily cap ---------------------------------------------------------------------
-- Today's alert may already exist from real use; start this day with none.
delete from public.staff_alerts where alert_day = (now() at time zone 'America/Chicago')::date;
-- The cap is reached right now: today's real count, fixtures included.
update public.settings set daily_open_cap = tests.today_opens();

select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000011'), 'cap_reached|-|-|false|false',
  'at the cap, a new open is refused and gives no details');
select is(tests.open('d8000000-0000-0000-0000-000000000012'), 'cap_reached|-|-|false|false',
  'a second open at the cap is refused too');
select is(tests.open('d8000000-0000-0000-0000-000000000001'), 'already_opened|dee.direct@d8.test|2145550001|false|false',
  'reopening still works at the cap');
select tests.login('c8000000-0000-0000-0000-000000000001');
select is(tests.open('d8000000-0000-0000-0000-000000000013', '00000000-0000-0000-0000-0000000000a8'),
  'cap_reached|-|-|false|false', 'staff are held by the cap too');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 4, 'refused opens at the cap used no record');
select is(tests.today_opens(), (select daily_open_cap from public.settings), 'today''s count did not go past the cap');
select results_eq(
  $$select kind, status from public.staff_alerts where alert_day = (now() at time zone 'America/Chicago')::date$$,
  $$values ('daily_cap_reached', 'saved')$$,
  'one staff alert is saved for the day, marked saved (not sent)');
-- Earlier runs (and the integration tests) may have reached today's cap too,
-- and log rows stay, so count only this transaction's rows.
select is((select count(*)::int from public.activity_log where action = 'daily_cap.reached' and not customer_visible
            and (details->>'day')::date = (now() at time zone 'America/Chicago')::date and created_at = now()),
  1, 'the first refusal at the cap writes one staff-only log entry');
select throws_ok($$insert into public.staff_alerts (kind, alert_day) values ('daily_cap_reached', (now() at time zone 'America/Chicago')::date)$$,
  '23505', null, 'there can be only one cap alert per day');

select tests.login('a8000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.staff_alerts), 0, 'customers cannot see any staff alerts');
select tests.login('c8000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.staff_alerts where alert_day = (now() at time zone 'America/Chicago')::date),
  1, 'staff can read the alert');
select throws_ok($$update public.staff_alerts set status = 'saved'$$, '42501', null, 'staff cannot change alerts from the app');
reset role;

-- One more allowed: exactly one more open goes through, then the cap holds again.
update public.settings set daily_open_cap = daily_open_cap + 1;
select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000011'), 'opened|cap.one@d8.test|-|false|true',
  'with room for one more, the next new open goes through');
select is(tests.open('d8000000-0000-0000-0000-000000000012'), 'cap_reached|-|-|false|false',
  'and the one after it is refused');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000a8'), 5, 'exactly one more record was used');

-- The cap day follows US Central time ------------------------------------------------
select is(private.central_day('2026-12-14 05:30:00+00'), '2026-12-13'::date, '05:30 UTC on Dec 14 is still Dec 13 in Central time');
select is(private.central_day('2026-12-14 06:30:00+00'), '2026-12-14'::date, '06:30 UTC on Dec 14 is Dec 14 in Central time');
select is(private.central_day('2026-07-04 04:30:00+00'), '2026-07-03'::date, 'summer time is handled (UTC-5)');

-- Far-future fixture opens, either side of Central midnight.
insert into public.contact_opens (company_id, person_id, opened_at) values
  ('00000000-0000-0000-0000-0000000000b8', 'd8000000-0000-0000-0000-000000000011', '2031-03-10 23:30 America/Chicago'),
  ('00000000-0000-0000-0000-0000000000b8', 'd8000000-0000-0000-0000-000000000012', '2031-03-11 00:30 America/Chicago');
select is(private.opens_on_day('2031-03-10'), 1, 'an open at 23:30 Central counts on that Central day');
select is(private.opens_on_day('2031-03-11'), 1, 'an open at 00:30 Central counts on the next day, though both are the same UTC day');

-- Nothing private is reachable from the app ---------------------------------------------
select tests.login('a8000000-0000-0000-0000-000000000001');
select throws_ok($$select private.opens_on_day('2031-03-10')$$, '42501', null, 'customers cannot call private functions');
select throws_ok($$select * from private.daily_open_lock$$, '42501', null, 'customers cannot read the daily lock table');
select throws_ok($$insert into public.contact_opens (company_id, person_id) values ('00000000-0000-0000-0000-0000000000a8', 'd8000000-0000-0000-0000-000000000006')$$,
  '42501', null, 'customers cannot write records directly, only through open_contact');
select throws_ok($$delete from public.contact_opens where company_id = '00000000-0000-0000-0000-0000000000a8'$$,
  '42501', null, 'customers cannot delete records');
select tests.login('c8000000-0000-0000-0000-000000000001');
select throws_ok($$delete from public.contact_opens where company_id = '00000000-0000-0000-0000-0000000000a8'$$,
  '42501', null, 'staff cannot delete records from the app either');
select tests.login('a8000000-0000-0000-0000-000000000003');
select throws_ok($$select * from private.contacts$$, '42501', null, 'contact details are still out of reach');
reset role;

-- The settings decide the cap: a lower cap blocks at once.
update public.settings set daily_open_cap = 1;
select tests.login('a8000000-0000-0000-0000-000000000003');
select is(tests.open('d8000000-0000-0000-0000-000000000006'), 'cap_reached|-|-|false|false',
  'the cap is read from settings at every open');
reset role;
select is((select count(*)::int from public.staff_alerts where alert_day = (now() at time zone 'America/Chicago')::date),
  1, 'still only one alert for the day');

select * from finish();
rollback;
