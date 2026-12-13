-- Step 6: campaigns and the email connector (F5, section 5, rules 6.1, 6.2,
-- 6.4, 6.6; DECISIONS.md "Campaigns: how it is built").
--   * Adding people opens the ones the company has not opened yet, under the
--     same daily lock as open_contact. If that would pass the cap, or there is
--     no active plan, nobody is added or opened. The customer confirms the
--     number of records first; if it grew since, nobody is added.
--   * Do-not-contact people go in as Blocked with the reason, and are never
--     opened, charged for or emailed. The flag is checked again at send time.
--   * One recipient row per person per campaign, one email row per recipient
--     ever, claimed before sending, and finished once. A retry after a crash
--     never sends a claimed email again.
--   * Every outgoing email row saves its mode, which can only be test. Live
--     mode is refused with the reason. Invite emails use the same outbox.
--   * Staff work for a customer, and the log says it was staff.
-- Two senders at once are tested through the real API in Vitest
-- (tests/integration/campaigns.test.ts). Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(106);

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

-- add_to_campaign as text: status|added|blocked|new_opens|opens_left
create function tests.add(p_campaign uuid, p_people uuid[], p_max integer) returns text
language sql as $$
  select concat_ws('|', a.status, a.added, a.blocked, a.new_opens, coalesce(a.opens_left_today::text, '-'))
  from public.add_to_campaign(p_campaign, p_people, p_max) a;
$$;

-- preview as text: selected|already_in|blocked|already_opened|new_opens|plan_active
create function tests.preview(p_campaign uuid, p_people uuid[]) returns text
language sql as $$
  select concat_ws('|', p.selected, p.already_in, p.blocked, p.already_opened, p.new_opens, p.plan_active::text)
  from public.preview_campaign_add(p_campaign, p_people) p;
$$;

-- As the table owner: no row-level security.
create function tests.recipients(p_campaign uuid) returns text
language sql security definer set search_path = '' as $$
  select coalesce(string_agg(concat_ws(':', p.last_name, r.status, coalesce(r.reason, '-'), coalesce(r.mode, '-')), ',' order by p.last_name), '')
    from public.campaign_recipients r join public.people p on p.id = r.person_id
   where r.campaign_id = p_campaign;
$$;

create function tests.opens(p_company uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.contact_opens where company_id = p_company;
$$;

create function tests.outbox(p_campaign uuid) returns text
language sql security definer set search_path = '' as $$
  select coalesce(string_agg(concat_ws(':', p.last_name, o.status, o.mode), ',' order by p.last_name), '')
    from public.email_outbox o
    join public.campaign_recipients r on r.id = o.recipient_id
    join public.people p on p.id = r.person_id
   where o.campaign_id = p_campaign;
$$;

create function tests.campaign_status(p_campaign uuid) returns text
language sql security definer set search_path = '' as $$
  select status from public.campaigns where id = p_campaign;
$$;

create function tests.today_opens() returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.contact_opens
   where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date;
$$;

create function tests.logs(p_company uuid, p_action text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.activity_log where company_id = p_company and action = p_action;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain, plan_status) values
  ('00000000-0000-0000-0000-0000000000a2', 'Alpha Eleven', 'alpha11.test', 'active'),
  ('00000000-0000-0000-0000-0000000000b2', 'Bravo Eleven', 'bravo11.test', 'none');

insert into auth.users (id, email) values
  ('a2000000-0000-0000-0000-000000000001', 'owner@alpha11.test'),
  ('a2000000-0000-0000-0000-000000000003', 'recruiter@alpha11.test'),
  ('a2000000-0000-0000-0000-000000000004', 'hm@alpha11.test'),
  ('b2000000-0000-0000-0000-000000000003', 'recruiter@bravo11.test'),
  ('c2000000-0000-0000-0000-000000000001', 'admin@staff11.test'),
  ('c2000000-0000-0000-0000-000000000002', 'operator@staff11.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a2000000-0000-0000-0000-000000000001', 'owner@alpha11.test', 'Alpha Owner', '00000000-0000-0000-0000-0000000000a2', 'owner', null),
  ('a2000000-0000-0000-0000-000000000003', 'recruiter@alpha11.test', 'Alpha Recruiter', '00000000-0000-0000-0000-0000000000a2', 'recruiter', null),
  ('a2000000-0000-0000-0000-000000000004', 'hm@alpha11.test', 'Alpha HM', '00000000-0000-0000-0000-0000000000a2', 'hiring_manager', null),
  ('b2000000-0000-0000-0000-000000000003', 'recruiter@bravo11.test', 'Bravo Recruiter', '00000000-0000-0000-0000-0000000000b2', 'recruiter', null),
  ('c2000000-0000-0000-0000-000000000001', 'admin@staff11.test', 'Staff Admin Eleven', null, null, 'staff_admin'),
  ('c2000000-0000-0000-0000-000000000002', 'operator@staff11.test', 'Operator Eleven', null, null, 'operator');

insert into public.people (id, person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  ('d2000000-0000-0000-0000-000000000001', 'c|opened|d11.test', 'Ola', 'Opened',  'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000002', 'c|new|d11.test',    'Nia', 'New',     'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000003', 'c|fresh|d11.test',  'Fay', 'Fresh',   'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000004', 'c|dnc|d11.test',    'Dov', 'Dnc',     'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', true,  true),
  ('d2000000-0000-0000-0000-000000000005', 'c|later|d11.test',  'Lea', 'Later',   'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000006', 'c|cap1|d11.test',   'Cai', 'Capone',  'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000007', 'c|cap2|d11.test',   'Cas', 'Captwo',  'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000008', 'c|noem|d11.test',   'Ned', 'Noemail', 'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, false),
  ('d2000000-0000-0000-0000-000000000009', 'c|crash|d11.test',  'Cro', 'Crash',   'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000010', 'c|crash2|d11.test', 'Cru', 'Crashtwo','CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true),
  ('d2000000-0000-0000-0000-000000000011', 'c|late|d11.test',   'Lou', 'Latednc', 'CFO', 'D11 Co', 'd11.test', 'Eleventown', 'ZZ', false, true);

insert into private.contacts (person_id, email, direct_phone)
select id, lower(first_name || '.' || last_name || '@d11.test'), null from public.people where person_key like 'c|%|d11.test' and has_email;

-- Ola was opened by Alpha before (a record already used).
insert into public.contact_opens (company_id, person_id) values ('00000000-0000-0000-0000-0000000000a2', 'd2000000-0000-0000-0000-000000000001');
update public.settings set daily_open_cap = 1000000;

-- Structure ------------------------------------------------------------------
select has_table('public', 'campaigns', 'campaigns are stored');
select has_table('public', 'campaign_recipients', 'campaign recipients are stored');
select has_table('public', 'email_outbox', 'every outgoing email is a row in the outbox');
select has_table('public', 'connector_settings', 'connector modes are stored');
select is((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.campaigns'::regclass, 'public.campaign_recipients'::regclass,
                          'public.email_outbox'::regclass, 'public.connector_settings'::regclass)),
  true, 'row-level security is on for all four tables');
select ok(not has_table_privilege('authenticated', 'public.campaigns', 'INSERT,UPDATE,DELETE'), 'campaigns are not written directly');
select ok(not has_table_privilege('authenticated', 'public.campaign_recipients', 'INSERT,UPDATE,DELETE'), 'recipients are not written directly');
select ok(not has_table_privilege('authenticated', 'public.email_outbox', 'INSERT,UPDATE,DELETE'), 'the outbox is not written directly');
select ok(not has_table_privilege('service_role', 'public.email_outbox', 'SELECT,INSERT,UPDATE,DELETE'), 'service_role has no access to the outbox');
select ok(not has_table_privilege('anon', 'public.campaigns', 'SELECT'), 'anon cannot read campaigns');
select is((select string_agg(name || '=' || mode, ',' order by name) from public.connector_settings),
  'email=test,job_board=test,payments=test,staff_alerts=test', 'every connector starts in test mode');
select throws_ok($$update public.connector_settings set mode = 'live' where name = 'email'$$, '23514', null,
  'even the table owner cannot store live mode');
select throws_ok($$insert into public.email_outbox (kind, to_email, subject, body, mode, status) values ('invite', 'x@y.test', 's', 'b', 'live', 'queued')$$,
  '23514', null, 'an outgoing row can only be saved in test mode');

-- Live mode is refused, with the reason --------------------------------------------
select tests.login('c2000000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_connector_mode('email', 'live')$$, 'P0001',
  'Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.',
  'a Staff admin asking for live mode is refused with the reason');
select lives_ok($$select public.set_connector_mode('email', 'test')$$, 'test mode can be chosen');
select throws_ok($$select public.set_connector_mode('fax', 'test')$$, '22023', null, 'an unknown connector is refused');
select tests.login('c2000000-0000-0000-0000-000000000002');
select throws_ok($$select public.set_connector_mode('email', 'test')$$, '42501', null, 'an Operator cannot change connector modes');
select tests.login('a2000000-0000-0000-0000-000000000001');
select throws_ok($$select public.set_connector_mode('email', 'live')$$, '42501', null, 'a customer cannot change connector modes');
select is((select count(*)::int from public.connector_settings), 0, 'customers cannot read connector settings');
reset role;

-- Who can make campaigns ----------------------------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000004');
select throws_ok($$select public.create_campaign('HM campaign')$$, '42501', null, 'a Hiring manager cannot create a campaign');
select tests.login_anon();
select throws_ok($$select public.create_campaign('Anon campaign')$$, '42501', null, 'anon cannot create a campaign');
select tests.login('c2000000-0000-0000-0000-000000000002');
select throws_ok($$select public.create_campaign('No customer')$$, '22023', null, 'staff must name the customer');
select tests.login('a2000000-0000-0000-0000-000000000003');
select throws_ok($$select public.create_campaign('  ')$$, 'P0001', null, 'a campaign needs a name');
create temp table c1 as select public.create_campaign('CFO outreach') as id;
grant select on c1 to public;
reset role;
select is(tests.campaign_status((select id from c1)), 'draft', 'a recruiter creates a draft campaign');
select is(tests.logs('00000000-0000-0000-0000-0000000000a2', 'campaign.created'), 1, 'creating a campaign is logged');

select tests.login('b2000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.campaigns where id = (select id from c1)), 0, 'another company cannot see the campaign');
select throws_ok(format('select tests.add(%L, array[%L]::uuid[], 5)', (select id from c1), 'd2000000-0000-0000-0000-000000000002'),
  'P0002', null, 'another company cannot add people to it');
select throws_ok(format('select public.save_campaign_email(%L, %L, %L)', (select id from c1), 'Hi', 'Body'),
  'P0002', null, 'another company cannot change its email');
select tests.login('a2000000-0000-0000-0000-000000000004');
select is((select count(*)::int from public.campaigns), 0, 'a Hiring manager sees no campaigns');
reset role;

-- Preview: how many records it will use ---------------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000003');
select is(tests.preview((select id from c1), array['d2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002',
                                                   'd2000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000004']::uuid[]),
  '4|0|1|1|2|true', 'preview: 4 picked, 1 Do not contact, 1 already opened, 2 new records');
select throws_ok(format('select tests.preview(%L, array[%L]::uuid[])', (select id from c1), 'd2000000-0000-0000-0000-000000000008'),
  'P0002', null, 'a person with no email cannot be picked');
select throws_ok(format('select tests.add(%L, array[]::uuid[], 0)', (select id from c1)), 'P0001', null, 'adding nobody is refused');

-- The records grew since the customer confirmed: nobody is added
select is(tests.add((select id from c1), array['d2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002',
                                               'd2000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000004']::uuid[], 1),
  'confirm_again|0|0|2|-', 'confirmed 1 record but 2 are needed: nothing happens, confirm again');
reset role;
select is(tests.recipients((select id from c1)), '', 'nobody was added');
select is(tests.opens('00000000-0000-0000-0000-0000000000a2'), 1, 'and nobody was opened');

-- Add: new people are opened, Do not contact goes in Blocked ------------------------
select tests.login('a2000000-0000-0000-0000-000000000003');
select is(tests.add((select id from c1), array['d2000000-0000-0000-0000-000000000001', 'd2000000-0000-0000-0000-000000000002',
                                               'd2000000-0000-0000-0000-000000000003', 'd2000000-0000-0000-0000-000000000004']::uuid[], 2),
  'added|4|1|2|-', '4 added: 2 new records, 1 blocked');
reset role;
select is(tests.recipients((select id from c1)), 'Dnc:blocked:Do not contact:-,Fresh:queued:-:-,New:queued:-:-,Opened:queued:-:-',
  'Do not contact is Blocked with the reason; the others are Queued');
select is(tests.opens('00000000-0000-0000-0000-0000000000a2'), 3, 'exactly 2 new records: the already opened person was free');
select is((select count(*)::int from public.contact_opens where person_id = 'd2000000-0000-0000-0000-000000000004'), 0,
  'the Do not contact person was never opened or charged for');
select is(tests.logs('00000000-0000-0000-0000-0000000000a2', 'contact.opened'), 2, 'each new open is logged, like Show contact');
select is(tests.logs('00000000-0000-0000-0000-0000000000a2', 'campaign.recipients_added'), 1, 'adding people is logged');

select tests.login('a2000000-0000-0000-0000-000000000003');
select is(tests.add((select id from c1), array['d2000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000004']::uuid[], 0),
  'added|0|0|0|-', 'adding the same people again adds nobody twice');
reset role;
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1)), 4, 'still 4 recipients');
select throws_ok(format($$insert into public.campaign_recipients (campaign_id, company_id, person_id, status)
                          values (%L, '00000000-0000-0000-0000-0000000000a2', 'd2000000-0000-0000-0000-000000000002', 'queued')$$, (select id from c1)),
  '23505', null, 'the database allows each person once per campaign, even for the table owner');

-- The cap: if it would pass, nobody is opened ------------------------------------------
update public.settings set daily_open_cap = tests.today_opens() + 1;
select tests.login('a2000000-0000-0000-0000-000000000003');
select is(tests.add((select id from c1), array['d2000000-0000-0000-0000-000000000006', 'd2000000-0000-0000-0000-000000000007',
                                               'd2000000-0000-0000-0000-000000000005']::uuid[], 3),
  'cap_reached|0|0|3|1', 'three new opens with one left today: nobody is added, and 1 is left');
reset role;
select is((select count(*)::int from public.contact_opens where person_id in ('d2000000-0000-0000-0000-000000000006', 'd2000000-0000-0000-0000-000000000007',
                                                                               'd2000000-0000-0000-0000-000000000005')),
  0, 'nobody was opened');
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1)), 4, 'nobody was added');
update public.settings set daily_open_cap = 1000000;

-- No plan: new opens refused, nobody added ---------------------------------------------
select tests.login('b2000000-0000-0000-0000-000000000003');
create temp table cb as select public.create_campaign('Bravo outreach') as id;
grant select on cb to public;
select is(tests.add((select id from cb), array['d2000000-0000-0000-0000-000000000002', 'd2000000-0000-0000-0000-000000000004']::uuid[], 1),
  'no_plan|0|0|1|-', 'without an active plan, adding someone new adds nobody');
select is(tests.add((select id from cb), array['d2000000-0000-0000-0000-000000000004']::uuid[], 0),
  'added|1|1|0|-', 'a Do not contact person needs no record, so they can go in as Blocked without a plan');
reset role;
select is(tests.opens('00000000-0000-0000-0000-0000000000b2'), 0, 'Bravo has no records');

-- Sending ---------------------------------------------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000003');
select throws_ok(format('select public.start_campaign_send(%L, false)', (select id from c1)), 'P0001', null,
  'a campaign without a subject and body cannot be sent');
select lives_ok(format('select public.save_campaign_email(%L, %L, %L)', (select id from c1), 'A CFO role in Dallas', 'Hello, would you talk?'),
  'the recruiter writes the email');
reset role;

-- Lea is added, then flagged Do not contact before sending.
select tests.login('a2000000-0000-0000-0000-000000000003');
select is(tests.add((select id from c1), array['d2000000-0000-0000-0000-000000000005']::uuid[], 1), 'added|1|0|1|-', 'Lea is added and opened');
reset role;
update public.people set on_dnc = true where id = 'd2000000-0000-0000-0000-000000000005';

select tests.login('a2000000-0000-0000-0000-000000000003');
select is(public.start_campaign_send((select id from c1), true), 'sending', 'sending starts, asking the test connector to fail one');
reset role;
select is(tests.recipients((select id from c1)),
  'Dnc:blocked:Do not contact:-,Fresh:queued:-:-,Later:blocked:Do not contact:-,New:queued:-:-,Opened:queued:-:-',
  'the flag is checked again at send time: Lea is now Blocked');
select is(tests.outbox((select id from c1)), 'Fresh:queued:test,New:queued:test,Opened:queued:test',
  'one outgoing row per sendable recipient, each saved in test mode; none for blocked people');
select is((select test_fail_one from public.campaigns where id = (select id from c1)), true,
  'the campaign asks the test connector to fail one email; it is picked when emails are claimed');
select ok((select bool_and(body like '%unsubscribe%') from public.email_outbox where campaign_id = (select id from c1)),
  'every campaign email has the placeholder unsubscribe line');

select tests.login('a2000000-0000-0000-0000-000000000003');
select throws_ok(format('select public.save_campaign_email(%L, %L, %L)', (select id from c1), 'x', 'y'), 'P0001', null,
  'the email cannot be changed once sending starts');
select throws_ok(format('select tests.add(%L, array[%L]::uuid[], 1)', (select id from c1), 'd2000000-0000-0000-0000-000000000003'), 'P0001', null,
  'nobody can be added once sending starts');
select is(public.start_campaign_send((select id from c1), true), 'sending', 'a double click on Send starts nothing new');
reset role;
select is((select count(*)::int from public.email_outbox where campaign_id = (select id from c1)), 3, 'still one outgoing row per recipient');
select is((select count(*)::int from public.email_outbox where campaign_id = (select id from c1) and test_fail), 0, 'no email is picked to fail before claiming');

-- Fay is flagged after sending started: checked again when the email is claimed
update public.people set on_dnc = true where id = 'd2000000-0000-0000-0000-000000000003';

-- Customers cannot read the outbox (it holds addresses)
select tests.login('a2000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.email_outbox), 0, 'customers cannot read the outbox');
select tests.login('a2000000-0000-0000-0000-000000000003');
create temp table claim1 as select * from public.claim_campaign_emails((select id from c1), 50);
grant select on claim1 to public;
reset role;
select is((select count(*)::int from claim1), 2, 'two emails are claimed for sending');
select is((select string_agg(mode, ',') from claim1), 'test,test', 'each claim says it is test mode');
select is((select count(*)::int from claim1 where test_fail), 1, 'exactly one claimed email is marked to fail on purpose');
select is(tests.recipients((select id from c1)),
  'Dnc:blocked:Do not contact:-,Fresh:blocked:Do not contact:-,Later:blocked:Do not contact:-,New:queued:-:-,Opened:queued:-:-',
  'Fay, flagged after sending started, is Blocked when her email is claimed, and is never sent');
select is(tests.outbox((select id from c1)), 'Fresh:blocked:test,New:sending:test,Opened:sending:test', 'her email row is blocked, not sent');

select tests.login('a2000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.claim_campaign_emails((select id from c1), 50)), 0,
  'a second sender at the same time claims nothing: every email is already taken');
reset role;

-- Finish: one fails on purpose, one is sent (test mode)
select tests.login('a2000000-0000-0000-0000-000000000003');
select lives_ok(format('select public.finish_email(%s, %L, false, %L)', (select outbox_id from claim1 where test_fail), (select claim_token from claim1 where test_fail),
  'Failed on purpose (test mode). Nothing was sent.'), 'the test connector reports the failed one');
select lives_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim1 where not test_fail), (select claim_token from claim1 where not test_fail)),
  'and the sent one');
select throws_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim1 where not test_fail), (select claim_token from claim1 where not test_fail)),
  'P0001', null, 'an email can only be finished once');
select throws_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim1 where test_fail), gen_random_uuid()),
  'P0001', null, 'a wrong claim cannot finish an email');
reset role;
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1) and status = 'sent' and mode = 'test'), 1,
  'one recipient is Sent, in test mode');
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1) and status = 'failed'
            and reason = 'Failed on purpose (test mode). Nothing was sent.'), 1, 'one is Failed, with the reason');
select is(tests.campaign_status((select id from c1)), 'sent', 'with every email finished, the campaign is sent');
select results_eq(
  $$select details->>'sent', details->>'failed', details->>'blocked', customer_visible from public.activity_log
     where company_id = '00000000-0000-0000-0000-0000000000a2' and action = 'campaign.sent'$$,
  $$values ('1', '1', '3', true)$$, 'the finished campaign is logged with its results');

select tests.login('a2000000-0000-0000-0000-000000000003');
select is(public.start_campaign_send((select id from c1), false), 'already_sent', 'sending again does nothing: it was already sent');
reset role;
select is((select count(*)::int from public.email_outbox where campaign_id = (select id from c1)), 3, 'no new outgoing rows after it was sent');
select is((select count(*)::int from public.email_outbox o join public.campaign_recipients r on r.id = o.recipient_id
            where r.person_id = 'd2000000-0000-0000-0000-000000000002'), 1, 'Nia has exactly one email row, ever');

-- What customers see ---------------------------------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1)), 5, 'the Owner sees the recipients');
select tests.login('b2000000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.campaign_recipients where campaign_id = (select id from c1)), 0, 'another company sees none');
reset role;

-- A retry after a crash never sends twice ---------------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000003');
create temp table c2 as select public.create_campaign('Crash test') as id;
grant select on c2 to public;
select is(tests.add((select id from c2), array['d2000000-0000-0000-0000-000000000009', 'd2000000-0000-0000-0000-000000000010']::uuid[], 2),
  'added|2|0|2|-', 'two people added');
select lives_ok(format('select public.save_campaign_email(%L, %L, %L)', (select id from c2), 'Hi', 'Body'), 'email written');
select is(public.start_campaign_send((select id from c2), false), 'sending', 'sending starts');
create temp table claim2 as select * from public.claim_campaign_emails((select id from c2), 1);
grant select on claim2 to public;
reset role;
select is((select count(*)::int from claim2), 1, 'one email is claimed, then the server crashes before it says how it went');
-- Time passes: the claim is old.
update public.email_outbox set claimed_at = now() - interval '10 minutes' where id = (select outbox_id from claim2);

select tests.login('a2000000-0000-0000-0000-000000000003');
select is(public.start_campaign_send((select id from c2), false), 'sending', 'the retry resumes the campaign');
reset role;
select is((select status || ':' || coalesce(error, '') from public.email_outbox where id = (select outbox_id from claim2)),
  'failed:Interrupted before it was confirmed. Not sent again, so nobody gets it twice.',
  'the email claimed before the crash is never sent again: it is marked Failed with the reason');
select tests.login('a2000000-0000-0000-0000-000000000003');
create temp table claim3 as select * from public.claim_campaign_emails((select id from c2), 50);
grant select on claim3 to public;
reset role;
select is((select count(*)::int from claim3), 1, 'only the email that was never claimed is claimed on the retry');
select isnt((select outbox_id from claim3), (select outbox_id from claim2), 'and it is the other one');
select tests.login('a2000000-0000-0000-0000-000000000003');
select lives_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim3), (select claim_token from claim3)), 'it is sent');
select throws_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim2), (select claim_token from claim2)),
  'P0001', null, 'the crashed server coming back later cannot mark the old claim sent');
reset role;
select is(tests.campaign_status((select id from c2)), 'sent', 'the campaign finishes');
select is((select count(*)::int from public.email_outbox where campaign_id = (select id from c2)), 2, 'two people, two rows, never more');

-- Staff work for a customer, and the log says so ---------------------------------------
select tests.login('c2000000-0000-0000-0000-000000000002');
create temp table c3 as select public.create_campaign('Staff campaign', '00000000-0000-0000-0000-0000000000a2') as id;
grant select on c3 to public;
select is(tests.add((select id from c3), array['d2000000-0000-0000-0000-000000000011']::uuid[], 1), 'added|1|0|1|-', 'an Operator adds a person for the customer');
reset role;
select is((select company_id from public.campaigns where id = (select id from c3)), '00000000-0000-0000-0000-0000000000a2'::uuid,
  'the campaign belongs to the customer');
select is((select opened_by from public.contact_opens where person_id = 'd2000000-0000-0000-0000-000000000011'),
  'c2000000-0000-0000-0000-000000000002'::uuid, 'the record counts for the customer, opened by staff');
select results_eq(
  $$select action, actor_is_staff, customer_visible from public.activity_log
     where company_id = '00000000-0000-0000-0000-0000000000a2' and actor_id = 'c2000000-0000-0000-0000-000000000002' order by id$$,
  $$values ('campaign.created', true, true), ('contact.opened', true, true), ('campaign.recipients_added', true, true)$$,
  'the customer can see that staff did it');
select tests.login('a2000000-0000-0000-0000-000000000004');
select throws_ok(format('select public.start_campaign_send(%L, false)', (select id from c3)), '42501', null, 'a Hiring manager cannot send');
reset role;

-- Invite emails go through the same connector -----------------------------------------
select tests.login('a2000000-0000-0000-0000-000000000001');
create temp table inv as select public.create_invite('new.person@alpha11.test', 'recruiter') as id;
grant select on inv to public;
create temp table claim4 as select * from public.send_invite_email((select id from inv), 'http://localhost:3000/sign-up?email=new.person%40alpha11.test');
grant select on claim4 to public;
reset role;
select is((select kind || ':' || status || ':' || mode || ':' || to_email from public.email_outbox where id = (select outbox_id from claim4)),
  'invite:sending:test:new.person@alpha11.test', 'the invite email is an outgoing row in test mode, claimed for sending');
select tests.login('a2000000-0000-0000-0000-000000000001');
select lives_ok(format('select public.finish_email(%s, %L, true, null)', (select outbox_id from claim4), (select claim_token from claim4)),
  'the test connector finishes it');
select throws_ok(format('select public.send_invite_email(%L, %L)', (select id from inv), 'http://localhost:3000/sign-up'), 'P0001', null,
  'an invite email goes out once');
select tests.login('a2000000-0000-0000-0000-000000000003');
select throws_ok(format('select public.send_invite_email(%L, %L)', (select id from inv), 'http://localhost:3000/sign-up'), '42501', null,
  'a Recruiter cannot send invite emails');
reset role;
select is((select status from public.email_outbox where id = (select outbox_id from claim4)), 'sent', 'the invite email row is sent (test mode)');
select is((select customer_visible::text || ':' || (details->>'mode') from public.activity_log
            where company_id = '00000000-0000-0000-0000-0000000000a2' and action = 'invite.email_sent'),
  'true:test', 'the invite email is logged for the customer, with its mode');

select finish();
rollback;
