-- Step 5: the plan and charges (F4, section 5, rules 6.1, 6.2; DECISIONS.md
-- "Plan and charges: how it is built").
--   * Only the Owner starts or cancels the plan. Starting issues one charge at
--     the price in settings, saved on the charge. Starting again while it is
--     waiting for payment gives back the same charge, never a second one.
--   * The plan is active once that charge is marked paid. If it is voided, the
--     Owner can start again. Cancelling voids the charge if it is still unpaid.
--   * Only a Staff admin creates, issues, voids or marks charges paid. Paid and
--     void are final, even for the table owner.
--   * Customers (Owner and Admin) never see drafts, in the table or the log.
-- Parallel double clicks are tested through the real API in Vitest
-- (tests/integration/plan-charges.test.ts). Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(86);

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

-- As the table owner: no row-level security.
create function tests.plan(p_company uuid) returns text
language sql security definer set search_path = '' as $$
  select plan_status::text from public.companies where id = p_company;
$$;

create function tests.charges(p_company uuid, p_kind text default null) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.charges where company_id = p_company and (p_kind is null or kind::text = p_kind);
$$;

create function tests.charge(p_id uuid) returns text
language sql security definer set search_path = '' as $$
  select concat_ws('|', kind, status, amount_cents) from public.charges where id = p_id;
$$;

create function tests.logs(p_company uuid, p_action text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.activity_log where company_id = p_company and action = p_action;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-0000000000a1', 'Alpha Ten', 'alpha10.test'),
  ('00000000-0000-0000-0000-0000000000b1', 'Bravo Ten', 'bravo10.test');

insert into auth.users (id, email) values
  ('a1000000-0000-0000-0000-000000000001', 'owner@alpha10.test'),
  ('a1000000-0000-0000-0000-000000000002', 'admin@alpha10.test'),
  ('a1000000-0000-0000-0000-000000000003', 'recruiter@alpha10.test'),
  ('a1000000-0000-0000-0000-000000000004', 'hm@alpha10.test'),
  ('b1000000-0000-0000-0000-000000000001', 'owner@bravo10.test'),
  ('c1000000-0000-0000-0000-000000000001', 'admin@staff10.test'),
  ('c1000000-0000-0000-0000-000000000002', 'operator@staff10.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a1000000-0000-0000-0000-000000000001', 'owner@alpha10.test', 'Alpha Owner', '00000000-0000-0000-0000-0000000000a1', 'owner', null),
  ('a1000000-0000-0000-0000-000000000002', 'admin@alpha10.test', 'Alpha Admin', '00000000-0000-0000-0000-0000000000a1', 'admin', null),
  ('a1000000-0000-0000-0000-000000000003', 'recruiter@alpha10.test', 'Alpha Recruiter', '00000000-0000-0000-0000-0000000000a1', 'recruiter', null),
  ('a1000000-0000-0000-0000-000000000004', 'hm@alpha10.test', 'Alpha HM', '00000000-0000-0000-0000-0000000000a1', 'hiring_manager', null),
  ('b1000000-0000-0000-0000-000000000001', 'owner@bravo10.test', 'Bravo Owner', '00000000-0000-0000-0000-0000000000b1', 'owner', null),
  ('c1000000-0000-0000-0000-000000000001', 'admin@staff10.test', 'Staff Admin Ten', null, null, 'staff_admin'),
  ('c1000000-0000-0000-0000-000000000002', 'operator@staff10.test', 'Operator Ten', null, null, 'operator');

-- A person to try opening, so "active only once paid" is checked where it matters.
insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email)
values ('d1000000-0000-0000-0000-000000000001', 't|ten|d10.test', 'Tess', 'Ten', 'CFO', 'D10 Co', 'd10.test', 'Tentown', 'ZZ', false, true);
insert into private.contacts (person_id, email, direct_phone) values ('d1000000-0000-0000-0000-000000000001', 'tess.ten@d10.test', null);
update public.settings set daily_open_cap = 1000000;

-- Structure ------------------------------------------------------------------
select has_table('public', 'charges', 'charges are stored');
select is((select relrowsecurity from pg_class where oid = 'public.charges'::regclass), true, 'charges has row-level security on');
select ok(not has_table_privilege('authenticated', 'public.charges', 'INSERT,UPDATE,DELETE,TRUNCATE'),
  'signed-in users cannot write charges directly');
select ok(not has_table_privilege('anon', 'public.charges', 'SELECT,INSERT,UPDATE,DELETE'), 'anon has no access to charges');
select ok(not has_table_privilege('service_role', 'public.charges', 'SELECT,INSERT,UPDATE,DELETE'), 'service_role has no access to charges');
select has_column('public', 'charges', 'amount_cents', 'the price is saved on the charge');
select ok(exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'plan_status' and e.enumlabel = 'pending'),
  'a plan can be waiting for payment');
select ok(has_function_privilege('authenticated', 'public.start_plan()', 'EXECUTE'), 'signed-in users can call start_plan');
select ok(not has_function_privilege('anon', 'public.start_plan()', 'EXECUTE'), 'anon cannot call start_plan');
select ok(not has_function_privilege('service_role', 'public.mark_charge_paid(uuid)', 'EXECUTE'), 'service_role cannot mark a charge paid');

-- Who can start the plan (rule 6.2) -------------------------------------------
select tests.login('a1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.start_plan()$$, '42501', null, 'an Admin cannot start the plan');
select tests.login('a1000000-0000-0000-0000-000000000003');
select throws_ok($$select public.start_plan()$$, '42501', null, 'a Recruiter cannot start the plan');
select tests.login('a1000000-0000-0000-0000-000000000004');
select throws_ok($$select public.start_plan()$$, '42501', null, 'a Hiring manager cannot start the plan');
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.start_plan()$$, '42501', null, 'staff cannot start a plan for a customer');
select tests.login_anon();
select throws_ok($$select public.start_plan()$$, '42501', null, 'anon cannot start a plan');
reset role;
select is(tests.charges('00000000-0000-0000-0000-0000000000a1'), 0, 'no refused start made a charge');

-- The Owner starts the plan ----------------------------------------------------
select tests.login('a1000000-0000-0000-0000-000000000001');
create temp table first_charge as select public.start_plan() as id;
grant select on first_charge to public;
reset role;
select is(tests.charge((select id from first_charge)), 'plan|issued|90000', 'starting the plan issues one $900 plan charge');
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'pending', 'the plan waits for payment');
select is(tests.logs('00000000-0000-0000-0000-0000000000a1', 'charge.issued'), 1, 'the issued charge is logged');
select is((select customer_visible from public.activity_log where company_id = '00000000-0000-0000-0000-0000000000a1' and action = 'charge.issued'),
  true, 'the customer can see the issued charge in the log');

select tests.login('a1000000-0000-0000-0000-000000000001');
select is(public.start_plan(), (select id from first_charge), 'starting again (a double click) gives back the same charge');
reset role;
select is(tests.charges('00000000-0000-0000-0000-0000000000a1'), 1, 'still exactly one charge after the second start');
select is(tests.logs('00000000-0000-0000-0000-0000000000a1', 'charge.issued'), 1, 'and still one log entry');
select throws_ok($$insert into public.charges (company_id, kind, description, amount_cents, status, issued_at)
                   values ('00000000-0000-0000-0000-0000000000a1', 'plan', 'second', 90000, 'issued', now())$$,
  '23505', null, 'the database allows one unpaid plan charge per company, even for the table owner');

-- The price is saved on the charge
update public.settings set plan_price_cents = 95000;
select is(tests.charge((select id from first_charge)), 'plan|issued|90000', 'a later price change does not change the saved charge');
update public.settings set plan_price_cents = 90000;

-- Pending is not active: new opens are still refused
select tests.login('a1000000-0000-0000-0000-000000000003');
select is((select status from public.open_contact('d1000000-0000-0000-0000-000000000001')), 'no_plan',
  'while the charge is unpaid, new opens are refused');

-- Customers read charges: Owner and Admin of the company only ------------------
select tests.login('a1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.charges), 1, 'the Owner sees the issued charge');
select tests.login('a1000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.charges), 1, 'an Admin sees the issued charge');
select tests.login('a1000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.charges), 0, 'a Recruiter sees no charges');
select tests.login('a1000000-0000-0000-0000-000000000004');
select is((select count(*)::int from public.charges), 0, 'a Hiring manager sees no charges');
select tests.login('b1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.charges where company_id = '00000000-0000-0000-0000-0000000000a1'), 0,
  'another company''s Owner cannot see the charge');
select tests.login('c1000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.charges where company_id = '00000000-0000-0000-0000-0000000000a1'), 1, 'an Operator can read charges');
reset role;

-- Only a Staff admin marks charges paid ---------------------------------------
select tests.login('a1000000-0000-0000-0000-000000000001');
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from first_charge)), '42501', null,
  'the Owner cannot mark their own charge paid');
select throws_ok(format('update public.charges set status = %L where id = %L', 'paid', (select id from first_charge)), '42501', null,
  'the Owner cannot update the charge directly');
select tests.login('c1000000-0000-0000-0000-000000000002');
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from first_charge)), '42501', null,
  'an Operator cannot mark a charge paid');
select throws_ok(format('select public.void_charge(%L, %L)', (select id from first_charge), 'no'), '42501', null,
  'an Operator cannot void a charge');
select tests.login_service_role();
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from first_charge)), '42501', null,
  'service_role cannot mark a charge paid');
reset role;
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'pending', 'no refused attempt made the plan active');

select tests.login('c1000000-0000-0000-0000-000000000001');
select lives_ok(format('select public.mark_charge_paid(%L)', (select id from first_charge)), 'a Staff admin marks the charge paid');
reset role;
select is(tests.charge((select id from first_charge)), 'plan|paid|90000', 'the charge is paid');
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'active', 'the plan is active once the charge is paid');
select results_eq(
  $$select actor_is_staff, customer_visible from public.activity_log
     where company_id = '00000000-0000-0000-0000-0000000000a1' and action = 'charge.paid'$$,
  $$values (true, true)$$, 'the payment is logged, visible to the customer, marked as staff');

select tests.login('a1000000-0000-0000-0000-000000000003');
select is((select status from public.open_contact('d1000000-0000-0000-0000-000000000001')), 'opened', 'with the plan active, new opens work');

select tests.login('a1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.start_plan()$$, 'P0001', 'Your plan is already active.', 'an active plan cannot be started again');

-- Paid is final -----------------------------------------------------------------
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok(format('select public.void_charge(%L, %L)', (select id from first_charge), 'oops'), 'P0001', null,
  'a paid charge cannot be voided');
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from first_charge)), 'P0001', null,
  'a paid charge cannot be paid again');
reset role;
select throws_ok(format('update public.charges set status = %L where id = %L', 'void', (select id from first_charge)), 'P0001', null,
  'even the table owner cannot change a paid charge');
select throws_ok(format('update public.charges set amount_cents = 1 where id = %L', (select id from first_charge)), 'P0001', null,
  'even the table owner cannot change a paid charge''s amount');

-- Cancelling an active plan ----------------------------------------------------
select tests.login('a1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.cancel_plan()$$, '42501', null, 'an Admin cannot cancel the plan');
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.cancel_plan()$$, '42501', null, 'staff cannot cancel a customer''s plan');
select tests.login('a1000000-0000-0000-0000-000000000001');
select lives_ok($$select public.cancel_plan()$$, 'the Owner cancels the active plan');
reset role;
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'none', 'the cancelled plan is no longer active');
select is(tests.charge((select id from first_charge)), 'plan|paid|90000', 'the paid charge stays paid');
select is((select count(*)::int from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a1' and action = 'plan.status_changed'
              and details = '{"old": {"plan_status": "active"}, "new": {"plan_status": "none"}}'::jsonb and customer_visible),
  1, 'the cancellation is logged for the customer');
select tests.login('a1000000-0000-0000-0000-000000000003');
select is((select status from public.open_contact('d1000000-0000-0000-0000-000000000001')), 'already_opened',
  'after cancelling, people already opened are still free to view');
select tests.login('a1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.cancel_plan()$$, 'P0001', 'There is no plan to cancel.', 'a plan that is not there cannot be cancelled');

-- Cancelling while unpaid voids the charge ----------------------------------------
create temp table second_charge as select public.start_plan() as id;
reset role;
select is(tests.charge((select id from second_charge)), 'plan|issued|90000', 'starting again after cancelling issues a new charge');
select tests.login('a1000000-0000-0000-0000-000000000001');
select lives_ok($$select public.cancel_plan()$$, 'the Owner cancels while the charge is unpaid');
reset role;
select is(tests.charge((select id from second_charge)), 'plan|void|90000', 'cancelling voids the unpaid plan charge');
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'none', 'and the plan is back to none');
select is((select customer_visible from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a1' and action = 'charge.voided'
              and details->>'charge_id' = (select id from second_charge)::text),
  true, 'the voided charge is logged for the customer');
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from second_charge)), 'P0001', null,
  'a void charge cannot be marked paid');
reset role;
select throws_ok(format('update public.charges set status = %L where id = %L', 'issued', (select id from second_charge)), 'P0001', null,
  'even the table owner cannot reopen a void charge');

-- Staff void the plan charge: the Owner can start again ----------------------------
select tests.login('a1000000-0000-0000-0000-000000000001');
create temp table third_charge as select public.start_plan() as id;
select tests.login('c1000000-0000-0000-0000-000000000001');
select lives_ok(format('select public.void_charge(%L, %L)', (select id from third_charge), 'Customer asked to wait'),
  'a Staff admin voids the unpaid plan charge');
reset role;
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'none', 'voiding the plan charge puts the plan back to none');
select tests.login('a1000000-0000-0000-0000-000000000001');
select isnt(public.start_plan(), (select id from third_charge), 'after a void the Owner can start again, with a new charge');
reset role;
select is(tests.charges('00000000-0000-0000-0000-0000000000a1', 'plan'), 4, 'four plan charges in all: paid, void, void, issued');
select is(tests.plan('00000000-0000-0000-0000-0000000000a1'), 'pending', 'the new start waits for payment');

-- Drafts: Staff admin only, never seen by customers ---------------------------------
select tests.login('a1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.create_charge('00000000-0000-0000-0000-0000000000a1', 'Extra records', 400)$$, '42501', null,
  'a customer cannot create a charge');
select tests.login('c1000000-0000-0000-0000-000000000002');
select throws_ok($$select public.create_charge('00000000-0000-0000-0000-0000000000a1', 'Extra records', 400)$$, '42501', null,
  'an Operator cannot create a charge');
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok($$select public.create_charge('00000000-0000-0000-0000-0000000000a1', 'Nothing', 0)$$, 'P0001', null,
  'a charge must be more than $0');
select throws_ok($$select public.create_charge('00000000-0000-0000-0000-0000000000ff', 'Extra records', 400)$$, '22023', null,
  'a charge needs a customer that exists');
create temp table draft as select public.create_charge('00000000-0000-0000-0000-0000000000a1', 'Extra records, November', 400) as id;
grant select on draft to public;
reset role;
select is(tests.charge((select id from draft)), 'other|draft|400', 'a Staff admin creates a draft');
select is((select customer_visible from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a1' and action = 'charge.created'),
  false, 'creating a draft is logged for staff only');

select tests.login('a1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.charges where id = (select id from draft)), 0, 'the Owner cannot see the draft');
select is((select count(*)::int from public.activity_log where details->>'charge_id' = (select id from draft)::text), 0,
  'the Owner cannot see the draft in the log');
select tests.login('a1000000-0000-0000-0000-000000000002');
select is((select count(*)::int from public.charges where id = (select id from draft)), 0, 'an Admin cannot see the draft');
select throws_ok(format('select public.issue_charge(%L)', (select id from draft)), '42501', null, 'a customer cannot issue a charge');
select tests.login('c1000000-0000-0000-0000-000000000002');
select throws_ok(format('select public.issue_charge(%L)', (select id from draft)), '42501', null, 'an Operator cannot issue a charge');
select tests.login('c1000000-0000-0000-0000-000000000001');
select throws_ok(format('select public.mark_charge_paid(%L)', (select id from draft)), 'P0001', null, 'a draft cannot be marked paid');
select lives_ok(format('select public.issue_charge(%L)', (select id from draft)), 'a Staff admin issues the draft');
select throws_ok(format('select public.issue_charge(%L)', (select id from draft)), 'P0001', null, 'an issued charge cannot be issued again');
select tests.login('a1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.charges where id = (select id from draft)), 1, 'once issued, the Owner sees it');

-- A draft that is voided stays hidden
select tests.login('c1000000-0000-0000-0000-000000000001');
create temp table draft2 as select public.create_charge('00000000-0000-0000-0000-0000000000a1', 'Mistake', 100) as id;
grant select on draft2 to public;
select lives_ok(format('select public.void_charge(%L, %L)', (select id from draft2), 'Typed by mistake'), 'a Staff admin voids a draft');
select tests.login('a1000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.charges where id = (select id from draft2)), 0, 'a voided draft is never shown to the customer');
select is((select count(*)::int from public.activity_log where details->>'charge_id' = (select id from draft2)::text), 0,
  'nor is it in the customer''s log');
reset role;

select finish();
rollback;
