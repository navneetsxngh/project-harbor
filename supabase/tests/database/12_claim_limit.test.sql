-- Step 6 fix: claim_campaign_emails never claims more rows than its limit
-- (F5, "nobody is sent the same campaign email twice", DECISIONS.md
-- "Campaigns: how it is built").
--
-- The first version updated `where id in (select ... limit n for update skip
-- locked)`. With a nested-loop plan, Postgres can run that subquery again for
-- each outer row. Rows the same statement already updated are then skipped,
-- so each run returns the next n rows, and one call with limit 3 could claim
-- every queued row. The fix picks and locks the ids first, then updates them.
-- This test forces the nested-loop plan, so it fails on the old version.
-- Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(12);

create schema tests;
grant usage on schema tests to anon, authenticated, service_role;

create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_user, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end $$;

create function tests.outbox_count(p_campaign uuid, p_status text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.email_outbox where campaign_id = p_campaign and status = p_status;
$$;
grant execute on all functions in schema tests to authenticated;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain, plan_status) values
  ('00000000-0000-0000-0000-0000000000c3', 'Claim Twelve', 'claim12.test', 'active');
insert into auth.users (id, email) values ('c3000000-0000-0000-0000-000000000003', 'recruiter@claim12.test');
insert into public.profiles (user_id, email, full_name, company_id, company_role) values
  ('c3000000-0000-0000-0000-000000000003', 'recruiter@claim12.test', 'Claim Recruiter', '00000000-0000-0000-0000-0000000000c3', 'recruiter');

-- 19 people with an email, none do-not-contact.
insert into public.people (person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email)
select 'c|p' || g || '|d12.test', 'P' || g, 'Twelve' || lpad(g::text, 2, '0'), 'CFO', 'D12 Co', 'd12.test', 'Twelvetown', 'ZZ', false, true
  from generate_series(1, 19) g;
insert into private.contacts (person_id, email, direct_phone)
select id, lower(first_name || '.' || last_name || '@d12.test'), null from public.people where company_domain = 'd12.test';
update public.settings set daily_open_cap = 1000000;
create temp table picks as select array_agg(id) as ids from public.people where company_domain = 'd12.test';
grant select on picks to public;

-- A campaign to 19 people, sending started --------------------------------------
select tests.login('c3000000-0000-0000-0000-000000000003');
create temp table c as select public.create_campaign('Claim limit') as id;
grant select on c to public;
select is((select a.added from public.add_to_campaign((select id from c),
            (select ids from picks), 19) a), 19,
  '19 people are added');
select lives_ok(format('select public.save_campaign_email(%L, %L, %L)', (select id from c), 'Hi', 'Body'), 'the email is written');
select is(public.start_campaign_send((select id from c), false), 'sending', 'sending starts');
reset role;
select is(tests.outbox_count((select id from c), 'queued'), 19, '19 emails are queued');

-- Force the nested-loop plan that re-runs a subquery -------------------------------
set local enable_hashjoin = off;
set local enable_mergejoin = off;
set local enable_material = off;
set local enable_memoize = off;

select tests.login('c3000000-0000-0000-0000-000000000003');
create temp table claim_a as select * from public.claim_campaign_emails((select id from c), 3);
grant select on claim_a to public;
reset role;
select is((select count(*)::int from claim_a), 3, 'a sender with limit 3 gets exactly 3 emails, even with a nested-loop plan');
select is(tests.outbox_count((select id from c), 'sending'), 3, 'and exactly 3 rows are marked as being sent');
select is(tests.outbox_count((select id from c), 'queued'), 16, 'the other 16 stay queued');

select tests.login('c3000000-0000-0000-0000-000000000003');
create temp table claim_b as select * from public.claim_campaign_emails((select id from c), 3);
grant select on claim_b to public;
reset role;
select is((select count(*)::int from claim_b), 3, 'the next sender also gets exactly 3');
select is((select count(*)::int from claim_a a join claim_b b using (outbox_id)), 0, 'and none of the first sender''s rows');

-- The normal plan too ------------------------------------------------------------
reset enable_hashjoin;
reset enable_mergejoin;
reset enable_material;
reset enable_memoize;

select tests.login('c3000000-0000-0000-0000-000000000003');
create temp table claim_c as select * from public.claim_campaign_emails((select id from c), 100);
grant select on claim_c to public;
reset role;
select is((select count(*)::int from claim_c), 13, 'a large limit takes only what is left: 13');
select is((select count(distinct claim_token)::int from (select claim_token from claim_a union all select claim_token from claim_b
                                                          union all select claim_token from claim_c) t), 19,
  'every claimed email has its own claim token');
select is(tests.outbox_count((select id from c), 'queued'), 0, 'nothing is left queued, and nothing was claimed twice');

select * from finish();
rollback;
