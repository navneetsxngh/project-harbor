-- Step 4: the usage page numbers (F4, section 5; DECISIONS.md "Records and
-- usage"). public.company_usage is counted from contact_opens, the same table
-- the opens are written to, with prices and limits from settings. The month
-- follows US Central time. Owner, Admin and staff (for a named customer) may
-- read it; nobody else.
begin;
create extension if not exists pgtap with schema extensions;

select plan(30);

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

-- Usage as text: used|included|left|extra records|extra charges in cents.
create function tests.usage(p_company uuid default null) returns text
language sql as $$
  select concat_ws('|', u.used, u.included, u.records_left, u.extra_records, u.extra_charges_cents)
  from public.company_usage(p_company) u;
$$;

create function tests.usage_at(p_company uuid, p_at timestamptz) returns text
language sql as $$
  select concat_ws('|', u.month_start, u.used)
  from private.usage_at(p_company, p_at) u;
$$;

create function tests.open_status(p_person uuid) returns text
language sql as $$
  select o.status from public.open_contact(p_person) o;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain, plan_status) values
  ('00000000-0000-0000-0000-0000000000a9', 'Usage Nine', 'usage9.test', 'active'),
  ('00000000-0000-0000-0000-0000000000b9', 'Other Nine', 'other9.test', 'none'),
  ('00000000-0000-0000-0000-0000000000c9', 'Month Nine', 'month9.test', 'active');

insert into auth.users (id, email) values
  ('a9000000-0000-0000-0000-000000000001', 'owner@usage9.test'),
  ('a9000000-0000-0000-0000-000000000002', 'admin@usage9.test'),
  ('a9000000-0000-0000-0000-000000000003', 'recruiter@usage9.test'),
  ('a9000000-0000-0000-0000-000000000004', 'hm@usage9.test'),
  ('b9000000-0000-0000-0000-000000000001', 'owner@other9.test'),
  ('c9000000-0000-0000-0000-000000000002', 'operator@staff9.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a9000000-0000-0000-0000-000000000001', 'owner@usage9.test', 'Owner', '00000000-0000-0000-0000-0000000000a9', 'owner', null),
  ('a9000000-0000-0000-0000-000000000002', 'admin@usage9.test', 'Admin', '00000000-0000-0000-0000-0000000000a9', 'admin', null),
  ('a9000000-0000-0000-0000-000000000003', 'recruiter@usage9.test', 'Recruiter', '00000000-0000-0000-0000-0000000000a9', 'recruiter', null),
  ('a9000000-0000-0000-0000-000000000004', 'hm@usage9.test', 'Hiring Manager', '00000000-0000-0000-0000-0000000000a9', 'hiring_manager', null),
  ('b9000000-0000-0000-0000-000000000001', 'owner@other9.test', 'Other Owner', '00000000-0000-0000-0000-0000000000b9', 'owner', null),
  ('c9000000-0000-0000-0000-000000000002', 'operator@staff9.test', 'Operator', null, null, 'operator');

-- 60 people with an email, ids d9000000-...-0000000000NN.
insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email)
select ('d9000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'u|' || i || '|u9.test', 'Use', 'U' || lpad(i::text, 2, '0'),
       'Estimator', 'U9 Co', 'u9.test', 'Ninetown', 'ZZ', false, true
from generate_series(1, 60) as i;
insert into private.contacts (person_id, email)
select ('d9000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid, 'use.u' || i || '@u9.test'
from generate_series(1, 60) as i;

update public.settings set daily_open_cap = 1000000;

-- 49 records already used this month.
insert into public.contact_opens (company_id, person_id)
select '00000000-0000-0000-0000-0000000000a9', ('d9000000-0000-0000-0000-' || lpad(i::text, 12, '0'))::uuid
from generate_series(1, 49) as i;

-- Structure ------------------------------------------------------------------
select has_function('public', 'company_usage', array['uuid'], 'company_usage exists');
select is(pg_get_function_result('public.company_usage(uuid)'::regprocedure),
  'TABLE(month_start date, used integer, included integer, records_left integer, extra_records integer, extra_record_price_cents integer, extra_charges_cents integer, plan_status plan_status)',
  'company_usage returns the usage numbers');
select ok(not has_function_privilege('anon', 'public.company_usage(uuid)', 'EXECUTE'), 'anon cannot call company_usage');
select ok(not has_function_privilege('service_role', 'public.company_usage(uuid)', 'EXECUTE'), 'service_role cannot call company_usage');

-- The 50th and 51st record ---------------------------------------------------------
select tests.login('a9000000-0000-0000-0000-000000000001');
select is(tests.usage(), '49|50|1|0|0', 'after 49 records: 1 left, no extra charges');

select tests.login('a9000000-0000-0000-0000-000000000003');
select is(tests.open_status('d9000000-0000-0000-0000-000000000050'), 'opened', 'the 50th record is opened');
select tests.login('a9000000-0000-0000-0000-000000000001');
select is(tests.usage(), '50|50|0|0|0', 'the 50th record is included: 0 left, still no extra charges');

select tests.login('a9000000-0000-0000-0000-000000000003');
select is(tests.open_status('d9000000-0000-0000-0000-000000000051'), 'opened', 'the 51st record is opened');
select tests.login('a9000000-0000-0000-0000-000000000001');
select is(tests.usage(), '51|50|0|1|200', 'the 51st record is the first extra one: $2.00 so far');

select tests.login('a9000000-0000-0000-0000-000000000003');
select is(tests.open_status('d9000000-0000-0000-0000-000000000051'), 'already_opened', 'reopening the 51st is free');
select is(tests.open_status('d9000000-0000-0000-0000-000000000001'), 'already_opened', 'reopening the 1st is free');
select tests.login('a9000000-0000-0000-0000-000000000001');
select is(tests.usage(), '51|50|0|1|200', 'reopening changes nothing on the usage page');

-- Usage always matches the real opens ---------------------------------------------------
reset role;
select is((select used from private.usage_at('00000000-0000-0000-0000-0000000000a9', now())),
          (select count(*)::int from public.contact_opens where company_id = '00000000-0000-0000-0000-0000000000a9'),
  'used this month is the number of records in contact_opens');

-- Who can see usage (rule 6.2) -------------------------------------------------------------
select tests.login('a9000000-0000-0000-0000-000000000002');
select is(tests.usage(), '51|50|0|1|200', 'an Admin sees the same numbers');
select is(tests.usage('00000000-0000-0000-0000-0000000000a9'), '51|50|0|1|200', 'an Admin passing their own company id is fine');
select tests.login('a9000000-0000-0000-0000-000000000003');
select throws_ok($$select tests.usage()$$, '42501', null, 'a Recruiter cannot see usage');
select tests.login('a9000000-0000-0000-0000-000000000004');
select throws_ok($$select tests.usage()$$, '42501', null, 'a Hiring manager cannot see usage');
select tests.login('b9000000-0000-0000-0000-000000000001');
select throws_ok($$select tests.usage('00000000-0000-0000-0000-0000000000a9')$$, '42501', null,
  'another company''s Owner cannot read this company''s usage');
select is(tests.usage(), '0|50|50|0|0', 'another company sees only its own usage');
select tests.login('c9000000-0000-0000-0000-000000000002');
select is(tests.usage('00000000-0000-0000-0000-0000000000a9'), '51|50|0|1|200', 'staff can see a customer''s usage');
select throws_ok($$select tests.usage()$$, '22023', null, 'staff must name the customer');
select tests.login_anon();
select throws_ok($$select tests.usage()$$, '42501', null, 'anon cannot see usage');
select tests.login_service_role();
select throws_ok($$select tests.usage()$$, '42501', null, 'service_role cannot see usage');
reset role;

-- Prices and limits come from settings ------------------------------------------------------
update public.settings set included_records = 10, extra_record_price_cents = 300;
select tests.login('a9000000-0000-0000-0000-000000000001');
select is(tests.usage(), '51|10|0|41|12300', 'changing settings changes the numbers: nothing is hard-coded');
reset role;

-- The month follows US Central time ---------------------------------------------------------
insert into public.contact_opens (company_id, person_id, opened_at) values
  ('00000000-0000-0000-0000-0000000000c9', 'd9000000-0000-0000-0000-000000000001', '2030-11-30 23:30 America/Chicago'),
  ('00000000-0000-0000-0000-0000000000c9', 'd9000000-0000-0000-0000-000000000002', '2030-12-01 00:30 America/Chicago'),
  ('00000000-0000-0000-0000-0000000000c9', 'd9000000-0000-0000-0000-000000000003', '2030-12-31 23:59 America/Chicago'),
  ('00000000-0000-0000-0000-0000000000c9', 'd9000000-0000-0000-0000-000000000004', '2031-01-01 00:00:30 America/Chicago');

select is(tests.usage_at('00000000-0000-0000-0000-0000000000c9', '2030-11-30 23:45 America/Chicago'), '2030-11-01|1',
  'on Nov 30 at 23:45 Central, the 23:30 open counts in November');
select is(tests.usage_at('00000000-0000-0000-0000-0000000000c9', '2030-12-01 05:45+00'), '2030-11-01|1',
  'Dec 1 at 05:45 UTC is still November in Central time');
select is(tests.usage_at('00000000-0000-0000-0000-0000000000c9', '2030-12-01 06:15+00'), '2030-12-01|2',
  'Dec 1 at 06:15 UTC is December: the Nov 30 open no longer counts');
select is(tests.usage_at('00000000-0000-0000-0000-0000000000c9', '2030-12-15 12:00 America/Chicago'), '2030-12-01|2',
  'mid-December counts the 00:30 and 23:59 opens only');
select is(tests.usage_at('00000000-0000-0000-0000-0000000000c9', '2031-01-01 00:00:10 America/Chicago'), '2031-01-01|1',
  'a new month starts at midnight Central, with the new year''s first open');
select is((select extra_records from private.usage_at('00000000-0000-0000-0000-0000000000c9', '2031-01-15 12:00 America/Chicago')), 0,
  'last month''s records do not carry into the new month');

select * from finish();
rollback;
