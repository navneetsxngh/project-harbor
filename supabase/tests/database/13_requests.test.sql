-- Step 7: done-for-you requests and the staff alert connector (F2, F8,
-- rules 6.1, 6.2, 6.4; DECISIONS.md "Requests and staff alerts: how it is built").
--   * Owner, Admin and Recruiter send requests; Hiring managers only view.
--     Staff can send one for a customer they name.
--   * Staff take a request (only one gets it) and move it through New, In
--     progress, Waiting on customer and Done. The customer sees every change
--     and which staff member made it.
--   * Both sides write messages. Internal notes are staff only: customers
--     cannot read them, count them or find them in the log.
--   * Each new request saves one staff alert. Alerts are claimed with a
--     one-time token and finished once, in test mode only.
-- Two staff taking the same request at once is tested through the real API
-- in Vitest (tests/integration/requests.test.ts). Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(106);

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

-- As the table owner: no row-level security.
create function tests.req(p_id uuid) returns text
language sql security definer set search_path = '' as $$
  select concat_ws('|', r.status, coalesce(r.assigned_name, '-')) from public.requests r where r.id = p_id;
$$;
create function tests.updates(p_id uuid, p_kind text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.request_updates where request_id = p_id and kind = p_kind;
$$;
create function tests.logs(p_action text, p_visible boolean) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.activity_log
   where action = p_action and customer_visible = p_visible and company_id = '00000000-0000-0000-0000-0000000000a3' and created_at = now();
$$;
create function tests.alert(p_request uuid) returns text
language sql security definer set search_path = '' as $$
  select string_agg(concat_ws('|', kind, status, mode, company_id), ',') from public.staff_alerts where request_id = p_request;
$$;
create function tests.alert_status(p_id bigint) returns text
language sql security definer set search_path = '' as $$
  select concat_ws('|', status, mode, coalesce(error, '-')) from public.staff_alerts where id = p_id;
$$;
create function tests.updated_at(p_id uuid) returns timestamptz
language sql security definer set search_path = '' as $$
  select updated_at from public.requests where id = p_id;
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
-- Alerts already in the local database are put aside (rolled back).
delete from public.staff_alerts;

insert into public.companies (id, name, domain, plan_status) values
  ('00000000-0000-0000-0000-0000000000a3', 'Alpha Thirteen', 'alpha13.test', 'none'),
  ('00000000-0000-0000-0000-0000000000b3', 'Bravo Thirteen', 'bravo13.test', 'none');

insert into auth.users (id, email) values
  ('a1300000-0000-0000-0000-000000000001', 'owner@alpha13.test'),
  ('a1300000-0000-0000-0000-000000000002', 'admin@alpha13.test'),
  ('a1300000-0000-0000-0000-000000000003', 'recruiter@alpha13.test'),
  ('a1300000-0000-0000-0000-000000000004', 'hm@alpha13.test'),
  ('b1300000-0000-0000-0000-000000000003', 'recruiter@bravo13.test'),
  ('c1300000-0000-0000-0000-000000000001', 'admin@staff13.test'),
  ('c1300000-0000-0000-0000-000000000002', 'op1@staff13.test'),
  ('c1300000-0000-0000-0000-000000000003', 'op2@staff13.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a1300000-0000-0000-0000-000000000001', 'owner@alpha13.test', 'Alpha Owner', '00000000-0000-0000-0000-0000000000a3', 'owner', null),
  ('a1300000-0000-0000-0000-000000000002', 'admin@alpha13.test', 'Alpha Admin', '00000000-0000-0000-0000-0000000000a3', 'admin', null),
  ('a1300000-0000-0000-0000-000000000003', 'recruiter@alpha13.test', 'Alpha Recruiter', '00000000-0000-0000-0000-0000000000a3', 'recruiter', null),
  ('a1300000-0000-0000-0000-000000000004', 'hm@alpha13.test', 'Alpha HM', '00000000-0000-0000-0000-0000000000a3', 'hiring_manager', null),
  ('b1300000-0000-0000-0000-000000000003', 'recruiter@bravo13.test', 'Bravo Recruiter', '00000000-0000-0000-0000-0000000000b3', 'recruiter', null),
  ('c1300000-0000-0000-0000-000000000001', 'admin@staff13.test', 'Staff Admin Thirteen', null, null, 'staff_admin'),
  ('c1300000-0000-0000-0000-000000000002', 'op1@staff13.test', 'Operator One', null, null, 'operator'),
  ('c1300000-0000-0000-0000-000000000003', 'op2@staff13.test', 'Operator Two', null, null, 'operator');

-- Structure ------------------------------------------------------------------
select has_table('public', 'requests', 'requests are stored');
select has_table('public', 'request_updates', 'what happened on a request is stored');
select has_table('public', 'request_internal_notes', 'internal notes have their own table');
select is((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.requests'::regclass, 'public.request_updates'::regclass, 'public.request_internal_notes'::regclass)),
  true, 'row-level security is on for all three tables');
select ok(not has_table_privilege('authenticated', 'public.requests', 'INSERT,UPDATE,DELETE'), 'requests are not written directly');
select ok(not has_table_privilege('authenticated', 'public.request_updates', 'INSERT,UPDATE,DELETE'), 'updates are not written directly');
select ok(not has_table_privilege('authenticated', 'public.request_internal_notes', 'INSERT,UPDATE,DELETE'), 'notes are not written directly');
select ok(not has_table_privilege('anon', 'public.requests', 'SELECT'), 'anon cannot read requests');
select ok(not has_table_privilege('service_role', 'public.request_internal_notes', 'SELECT,INSERT,UPDATE,DELETE'),
  'service_role has no access to internal notes');
select ok(not has_table_privilege('authenticated', 'public.staff_alerts', 'INSERT,UPDATE,DELETE'), 'alerts are not written directly');

-- Sending a request --------------------------------------------------------------
select tests.login('a1300000-0000-0000-0000-000000000003');
create temp table r1 as select public.create_request('CFO', 'Dallas, TX', 2, 'Needs SaaS experience') as id;
grant select on r1 to public;
select isnt((select id from r1), null, 'a Recruiter sends a request');
select throws_ok($$select public.create_request('', 'Dallas', 1, '')$$, '22023', 'Write the role to hire.', 'the role is required');
select throws_ok($$select public.create_request('CFO', ' ', 1, '')$$, '22023', 'Write the location.', 'the location is required');
select throws_ok($$select public.create_request('CFO', 'Dallas', 0, '')$$, '22023', 'How many people: a whole number from 1 to 100.', 'at least one person');
select throws_ok($$select public.create_request('CFO', 'Dallas', 101, '')$$, '22023', 'How many people: a whole number from 1 to 100.', 'at most 100 people');
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, repeat('x', 5001))$$, '22023', 'Notes can be at most 5,000 characters.', 'notes have a limit');
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, '', '00000000-0000-0000-0000-0000000000b3')$$, '42501', null,
  'a Recruiter cannot send a request for another company');
select tests.login('a1300000-0000-0000-0000-000000000001');
select lives_ok($$select public.create_request('COO', 'Austin, TX', 1, '')$$, 'the Owner sends a request');
select tests.login('a1300000-0000-0000-0000-000000000002');
select lives_ok($$select public.create_request('Controller', 'Houston, TX', 1, '')$$, 'an Admin sends a request');
select tests.login('a1300000-0000-0000-0000-000000000004');
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, '')$$, '42501', null, 'a Hiring manager cannot send a request');
select tests.login_anon();
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, '')$$, '42501', null, 'anon cannot send a request');
select tests.login_service_role();
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, '')$$, '42501', null, 'service_role cannot send a request');
select tests.login('c1300000-0000-0000-0000-000000000002');
select throws_ok($$select public.create_request('CFO', 'Dallas', 1, '')$$, '22023', null, 'staff must name the customer');
create temp table r2 as select public.create_request('VP Finance', 'Plano, TX', 3, '', '00000000-0000-0000-0000-0000000000a3') as id;
grant select on r2 to public;
reset role;
select is((select company_id from public.requests where id = (select id from r2)), '00000000-0000-0000-0000-0000000000a3'::uuid,
  'staff send a request for the customer they name');
select is(tests.req((select id from r1)), 'new|-', 'a new request is New and not taken');
select is(tests.updates((select id from r1), 'created'), 1, 'its first update says it was sent');
select is(tests.logs('request.created', true), 4, 'each new request is logged for the customer');
select is((select count(*)::int from public.activity_log where action = 'request.created' and created_at = now() and actor_is_staff
            and actor_name = 'Operator One'), 1, 'the one staff sent is logged as staff, with the name');

-- One staff alert per request -----------------------------------------------------
select is(tests.alert((select id from r1)), 'request_created|saved|test|00000000-0000-0000-0000-0000000000a3',
  'a new request saves exactly one staff alert, in test mode, not yet sent');
select is((select count(*)::int from public.staff_alerts where kind = 'request_created'), 4, 'one alert for each of the four requests');
select throws_ok(format($$insert into public.staff_alerts (kind, request_id, company_id) values ('request_created', %L, '00000000-0000-0000-0000-0000000000a3')$$,
  (select id from r1)), '23505', null, 'there can never be a second alert for the same request');
select throws_ok($$insert into public.staff_alerts (kind, alert_day, mode) values ('daily_cap_reached', '2001-01-01', 'live')$$, '23514', null,
  'an alert can only be saved in test mode');

-- Who sees requests -----------------------------------------------------------------
select tests.login('a1300000-0000-0000-0000-000000000004');
select is((select count(*)::int from public.requests), 4, 'a Hiring manager sees the company''s requests');
select is((select count(*)::int from public.request_updates where request_id = (select id from r1)), 1, 'and what happened on them');
select tests.login('b1300000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.requests), 0, 'another company sees none of them');
select is((select count(*)::int from public.request_updates), 0, 'nor their updates');
select tests.login('c1300000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.requests where company_id = '00000000-0000-0000-0000-0000000000a3'), 4, 'staff see every request');
select tests.login_anon();
select throws_ok($$select count(*) from public.requests$$, '42501', null, 'anon cannot read requests at all');
reset role;

-- Taking a request: only staff, only one --------------------------------------------
select tests.login('a1300000-0000-0000-0000-000000000001');
select throws_ok(format('select public.assign_request_to_me(%L)', (select id from r1)), '42501', null, 'a customer cannot take a request');
select tests.login('c1300000-0000-0000-0000-000000000002');
select is(public.assign_request_to_me((select id from r1)), 'assigned', 'Operator One takes the request');
select is(public.assign_request_to_me((select id from r1)), 'already_yours', 'taking it again changes nothing');
select tests.login('c1300000-0000-0000-0000-000000000003');
select throws_ok(format('select public.assign_request_to_me(%L)', (select id from r1)), 'P0001',
  'Operator One already took this request.', 'Operator Two cannot take it: only one gets it');
select throws_ok(format('select public.assign_request_to_me(%L)', gen_random_uuid()), 'P0002', null, 'a request that does not exist');
reset role;
select is(tests.req((select id from r1)), 'new|Operator One', 'the request is Operator One''s, still New');
select is(tests.updates((select id from r1), 'assigned'), 1, 'taking it is one update, not two');
select is(tests.logs('request.assigned', true), 1, 'and one log entry the customer can see');

-- Moving the status -------------------------------------------------------------
select tests.login('c1300000-0000-0000-0000-000000000003');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r1), 'in_progress'), 'P0001',
  'Operator One is working on this request.', 'another Operator cannot move a request someone else took');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r2), 'in_progress'), 'P0001',
  'Take this request first.', 'nobody moves a request nobody took');
select tests.login('a1300000-0000-0000-0000-000000000001');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r1), 'done'), '42501', null, 'a customer cannot move a request');
select tests.login('c1300000-0000-0000-0000-000000000002');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r1), 'new'), '22023', null, 'a request cannot go back to New');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r1), 'closed'), '22023', null, 'an unknown status is refused');
select is(public.set_request_status((select id from r1), 'in_progress'), 'in_progress', 'Operator One moves it to In progress');
select is(public.set_request_status((select id from r1), 'in_progress'), 'in_progress', 'the same status again changes nothing');
select is(public.set_request_status((select id from r1), 'waiting_on_customer'), 'waiting_on_customer', 'then to Waiting on customer');
reset role;
select is(tests.updates((select id from r1), 'status_changed'), 2, 'two real changes, two updates');
select is(tests.logs('request.status_changed', true), 2, 'and two log entries the customer can see');

-- The customer sees each change and who made it
select tests.login('a1300000-0000-0000-0000-000000000004');
select results_eq(
  format($$select from_status::text, to_status::text, actor_name, actor_is_staff from public.request_updates
            where request_id = %L and kind = 'status_changed' order by created_at, to_status$$, (select id from r1)),
  $$values ('new', 'in_progress', 'Operator One', true), ('in_progress', 'waiting_on_customer', 'Operator One', true)$$,
  'a Hiring manager sees every status change and which staff member made it');
select is((select status::text || '|' || assigned_name from public.requests where id = (select id from r1)), 'waiting_on_customer|Operator One',
  'and who is working on it');
reset role;

-- A Staff admin can move a request someone else took
select tests.login('c1300000-0000-0000-0000-000000000003');
select is(public.assign_request_to_me((select id from r2)), 'assigned', 'Operator Two takes the second request');
select tests.login('c1300000-0000-0000-0000-000000000001');
select is(public.set_request_status((select id from r2), 'in_progress'), 'in_progress', 'a Staff admin can move it too');
reset role;
select is((select actor_name from public.request_updates where request_id = (select id from r2) and kind = 'status_changed'),
  'Staff Admin Thirteen', 'and the update names the Staff admin');

-- Messages on both sides ---------------------------------------------------------
select tests.login('c1300000-0000-0000-0000-000000000002');
select lives_ok(format('select public.post_request_message(%L, %L)', (select id from r1), 'Can you share the salary range?'),
  'staff write a message');
select tests.login('a1300000-0000-0000-0000-000000000003');
select lives_ok(format('select public.post_request_message(%L, %L)', (select id from r1), '$250k to $300k.'), 'the Recruiter answers');
select throws_ok(format('select public.post_request_message(%L, %L)', (select id from r1), '   '), '22023', 'Write a message.', 'an empty message is refused');
select throws_ok(format('select public.post_request_message(%L, %L)', (select id from r1), repeat('x', 5001)), '22023', null, 'a message has a limit');
select tests.login('a1300000-0000-0000-0000-000000000004');
select throws_ok(format('select public.post_request_message(%L, %L)', (select id from r1), 'Hi'), '42501', null,
  'a Hiring manager only views: no messages');
select tests.login('b1300000-0000-0000-0000-000000000003');
select throws_ok(format('select public.post_request_message(%L, %L)', (select id from r1), 'Hi'), 'P0002', null,
  'another company cannot write on it, and is not told it exists');
select tests.login('a1300000-0000-0000-0000-000000000001');
select results_eq(
  format($$select actor_name, actor_is_staff, body from public.request_updates where request_id = %L and kind = 'message' order by created_at, actor_is_staff desc$$,
    (select id from r1)),
  $$values ('Operator One', true, 'Can you share the salary range?'), ('Alpha Recruiter', false, '$250k to $300k.')$$,
  'the Owner sees both messages and who wrote them');
reset role;
select is(tests.logs('request.message', true), 2, 'each message is logged for the customer');

-- Internal notes: staff only --------------------------------------------------------
create temp table before_note as select tests.updated_at((select id from r1)) as at;
select tests.login('a1300000-0000-0000-0000-000000000003');
select throws_ok(format('select public.add_request_note(%L, %L)', (select id from r1), 'x'), '42501', null, 'a customer cannot write an internal note');
select tests.login('c1300000-0000-0000-0000-000000000002');
select lives_ok(format('select public.add_request_note(%L, %L)', (select id from r1), 'SECRET-NOTE: budget looks low'), 'staff write an internal note');
select throws_ok(format('select public.add_request_note(%L, %L)', (select id from r1), ''), '22023', 'Write a note.', 'an empty note is refused');
select is((select count(*)::int from public.request_internal_notes where request_id = (select id from r1)), 1, 'staff read the note');
select tests.login('c1300000-0000-0000-0000-000000000003');
select is((select body from public.request_internal_notes where request_id = (select id from r1)), 'SECRET-NOTE: budget looks low',
  'every staff member reads it');
reset role;
select is(tests.updated_at((select id from r1)), (select at from before_note), 'a note does not change the request''s last update time');
select is(tests.updates((select id from r1), 'note'), 0, 'a note is not an update the customer can see');
select is(tests.logs('request.internal_note', false), 1, 'the note is logged for staff only');
select is((select count(*)::int from public.activity_log where action = 'request.internal_note' and created_at = now()
            and details::text like '%SECRET-NOTE%'), 0, 'the log entry does not hold the note itself');

-- Customers cannot find the note anywhere
select tests.login('a1300000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.request_internal_notes), 0, 'the Owner counts zero notes');
select is((select count(*)::int from public.activity_log where action like 'request.internal%'), 0, 'the Owner finds no note in the log');
select is((select count(*)::int from public.activity_log where details::text like '%SECRET-NOTE%'), 0, 'nor its words');
select is((select count(*)::int from public.request_updates where body like '%SECRET-NOTE%'), 0, 'nor among the updates');
select tests.login('a1300000-0000-0000-0000-000000000004');
select is((select count(*)::int from public.request_internal_notes), 0, 'a Hiring manager counts zero notes');
select tests.login('a1300000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.request_internal_notes where request_id = (select id from r1)), 0, 'a Recruiter counts zero notes');
select tests.login_service_role();
select throws_ok($$select count(*) from public.request_internal_notes$$, '42501', null, 'service_role cannot read notes');
reset role;

-- Done is the end -------------------------------------------------------------------
select tests.login('c1300000-0000-0000-0000-000000000002');
select is(public.set_request_status((select id from r1), 'done'), 'done', 'Operator One marks it Done');
select throws_ok(format('select public.set_request_status(%L, %L)', (select id from r1), 'in_progress'), 'P0001',
  'This request is done. It cannot change any more.', 'a Done request cannot move again');
select tests.login('a1300000-0000-0000-0000-000000000003');
select lives_ok(format('select public.post_request_message(%L, %L)', (select id from r1), 'Thanks!'), 'messages still work on a Done request');
reset role;
select is(tests.req((select id from r1)), 'done|Operator One', 'the request is Done');

-- The staff alert connector: claim once, finish once ------------------------------------
select tests.login('b1300000-0000-0000-0000-000000000003');
create temp table rb as select public.create_request('CFO', 'Denver, CO', 1, '') as id;
grant select on rb to public;
reset role;
insert into public.staff_alerts (kind, alert_day, details) values ('daily_cap_reached', '2001-01-01', '{"cap": 200}');

select tests.login('a1300000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.staff_alerts), 0, 'customers cannot read staff alerts');
create temp table claim_a as select * from public.claim_staff_alerts(50);
grant select on claim_a to public;
reset role;
select is((select count(*)::int from claim_a), 4, 'a customer''s server sends only the alerts its own company caused');
select is((select count(*)::int from claim_a a join public.staff_alerts s on s.id = a.alert_id where s.company_id <> '00000000-0000-0000-0000-0000000000a3'),
  0, 'none of another company''s, and not the daily cap alert');
select is((select string_agg(distinct mode, ',') from claim_a), 'test', 'each claim says test mode');
select ok((select bool_and(kind = 'request_created') from claim_a), 'and its kind, nothing more');

select tests.login('a1300000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.claim_staff_alerts(50)), 0, 'claiming again takes nothing: each alert is claimed once');
select lives_ok(format('select public.finish_staff_alert(%s, %L, true, null)', (select min(alert_id) from claim_a),
  (select claim_token from claim_a where alert_id = (select min(alert_id) from claim_a))), 'the connector reports one alert');
select throws_ok(format('select public.finish_staff_alert(%s, %L, true, null)', (select min(alert_id) from claim_a),
  (select claim_token from claim_a where alert_id = (select min(alert_id) from claim_a))), 'P0001', null, 'an alert is finished only once');
select throws_ok(format('select public.finish_staff_alert(%s, %L, true, null)', (select max(alert_id) from claim_a), gen_random_uuid()),
  'P0001', null, 'a wrong claim token cannot finish an alert');
reset role;
select is(tests.alert_status((select min(alert_id) from claim_a)), 'sent|test|-', 'the alert is sent, in test mode');

-- Staff send everything else, the daily cap alert too
select tests.login('c1300000-0000-0000-0000-000000000002');
create temp table claim_s as select * from public.claim_staff_alerts(50);
grant select on claim_s to public;
reset role;
select is((select string_agg(kind, ',' order by kind) from claim_s), 'daily_cap_reached,request_created', 'staff send the cap alert and Bravo''s');

-- An alert claimed long ago and never finished is not sent again
update public.staff_alerts set claimed_at = now() - interval '10 minutes' where id = (select max(alert_id) from claim_a);
select tests.login('c1300000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.claim_staff_alerts(50)), 0, 'a later claim does not take it again');
reset role;
select is(tests.alert_status((select max(alert_id) from claim_a)),
  'failed|test|Interrupted before it was confirmed. Not sent again, so staff are alerted at most once.',
  'it is marked Failed with the reason');

select tests.login('a1300000-0000-0000-0000-000000000004');
select throws_ok($$select * from public.claim_staff_alerts(5)$$, '42501', null, 'a Hiring manager sends no alerts');
select tests.login_anon();
select throws_ok($$select * from public.claim_staff_alerts(5)$$, '42501', null, 'anon cannot claim alerts');
select tests.login_service_role();
select throws_ok($$select * from public.claim_staff_alerts(5)$$, '42501', null, 'service_role cannot claim alerts');
reset role;

-- The log can never be changed
select throws_ok($$update public.activity_log set details = '{}' where action = 'request.internal_note'$$, 'P0001', null,
  'even the table owner cannot change the note''s log entry');

select * from finish();
rollback;
