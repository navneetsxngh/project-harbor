-- F6: jobs and the job board connector (rules 6.1, 6.2, 6.4; DECISIONS.md
-- "Jobs: how it is built").
--   * Owner, Admin and Recruiter create jobs for their company; staff create
--     them for a customer they name. Hiring managers only view.
--   * Title, location, yearly pay range and description are required; the
--     lowest pay can't be above the highest.
--   * Draft, Published, Closed. Only drafts are edited; Closed is final.
--   * Publishing claims one post per job, ever, saved with its mode (test
--     only), claimed with a one-time token and finished once. A second click
--     gets "already published" or "in progress". A failure keeps the draft
--     and can be tried again. Live mode is refused with the reason.
--   * One company can't see or change another's jobs. Every change is logged,
--     staff marked as staff, and each job keeps a history every member reads.
-- Parallel publishing is tested through the real API in Vitest
-- (tests/integration/jobs.test.ts). Everything is rolled back.
begin;
create extension if not exists pgtap with schema extensions;

select plan(98);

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
create function tests.job(p_id uuid) returns text
language sql security definer set search_path = '' as $$
  select concat_ws('|', j.status, j.title, j.pay_min, j.pay_max) from public.jobs j where j.id = p_id;
$$;
create function tests.post(p_job uuid) returns text
language sql security definer set search_path = '' as $$
  select concat_ws('|', p.status, p.mode, p.attempts, coalesce(p.error, '-')) from public.job_board_posts p where p.job_id = p_job;
$$;
create function tests.posts(p_job uuid) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.job_board_posts p where p.job_id = p_job;
$$;
create function tests.logs(p_action text) returns integer
language sql security definer set search_path = '' as $$
  select count(*)::int from public.activity_log
   where action = p_action and customer_visible and company_id = '00000000-0000-0000-0000-0000000000a6' and created_at = now();
$$;
create function tests.staff_log(p_action text) returns text
language sql security definer set search_path = '' as $$
  select string_agg(concat_ws('|', actor_is_staff::text, actor_name, customer_visible::text), ',' order by id) from public.activity_log
   where action = p_action and company_id = '00000000-0000-0000-0000-0000000000a6' and created_at = now() and actor_is_staff;
$$;
create function tests.events(p_job uuid) returns text
language sql security definer set search_path = '' as $$
  select string_agg(kind, ',' order by created_at, id) from public.job_events where job_id = p_job;
$$;
create function tests.age_claim(p_job uuid) returns void
language sql security definer set search_path = '' as $$
  update public.job_board_posts set claimed_at = now() - interval '10 minutes' where job_id = p_job;
$$;
grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain, plan_status) values
  ('00000000-0000-0000-0000-0000000000a6', 'Alpha Sixteen', 'alpha16.test', 'none'),
  ('00000000-0000-0000-0000-0000000000b6', 'Bravo Sixteen', 'bravo16.test', 'none');

insert into auth.users (id, email) values
  ('a1600000-0000-0000-0000-000000000001', 'owner@alpha16.test'),
  ('a1600000-0000-0000-0000-000000000002', 'admin@alpha16.test'),
  ('a1600000-0000-0000-0000-000000000003', 'recruiter@alpha16.test'),
  ('a1600000-0000-0000-0000-000000000004', 'hm@alpha16.test'),
  ('b1600000-0000-0000-0000-000000000003', 'recruiter@bravo16.test'),
  ('c1600000-0000-0000-0000-000000000001', 'admin@staff16.test'),
  ('c1600000-0000-0000-0000-000000000002', 'op@staff16.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a1600000-0000-0000-0000-000000000001', 'owner@alpha16.test', 'Alpha Owner', '00000000-0000-0000-0000-0000000000a6', 'owner', null),
  ('a1600000-0000-0000-0000-000000000002', 'admin@alpha16.test', 'Alpha Admin', '00000000-0000-0000-0000-0000000000a6', 'admin', null),
  ('a1600000-0000-0000-0000-000000000003', 'recruiter@alpha16.test', 'Alpha Recruiter', '00000000-0000-0000-0000-0000000000a6', 'recruiter', null),
  ('a1600000-0000-0000-0000-000000000004', 'hm@alpha16.test', 'Alpha HM', '00000000-0000-0000-0000-0000000000a6', 'hiring_manager', null),
  ('b1600000-0000-0000-0000-000000000003', 'recruiter@bravo16.test', 'Bravo Recruiter', '00000000-0000-0000-0000-0000000000b6', 'recruiter', null),
  ('c1600000-0000-0000-0000-000000000001', 'admin@staff16.test', 'Staff Admin Sixteen', null, null, 'staff_admin'),
  ('c1600000-0000-0000-0000-000000000002', 'op@staff16.test', 'Operator Sixteen', null, null, 'operator');

-- Structure ------------------------------------------------------------------
select has_table('public', 'jobs', 'jobs are stored');
select has_table('public', 'job_board_posts', 'job board posts are stored');
select has_table('public', 'job_events', 'each job keeps a history');
select is((select bool_and(relrowsecurity) from pg_class
            where oid in ('public.jobs'::regclass, 'public.job_board_posts'::regclass, 'public.job_events'::regclass)),
  true, 'row-level security is on for all three tables');
select ok(not has_table_privilege('authenticated', 'public.jobs', 'INSERT,UPDATE,DELETE,TRUNCATE'), 'jobs are not written directly');
select ok(not has_table_privilege('authenticated', 'public.job_board_posts', 'INSERT,UPDATE,DELETE,TRUNCATE'), 'posts are not written directly');
select ok(not has_table_privilege('authenticated', 'public.job_events', 'INSERT,UPDATE,DELETE,TRUNCATE'), 'history is not written, changed or deleted directly');
select ok(not has_table_privilege('anon', 'public.jobs', 'SELECT'), 'anon cannot read jobs');
select ok(not has_table_privilege('service_role', 'public.jobs', 'SELECT,INSERT,UPDATE,DELETE'), 'service_role has no access to jobs');
select ok(not has_table_privilege('service_role', 'public.job_board_posts', 'SELECT,INSERT,UPDATE,DELETE'), 'service_role has no access to posts');
select is((select mode from public.connector_settings where name = 'job_board'), 'test', 'the job board connector is in test mode');

-- Creating -------------------------------------------------------------------
select tests.login('a1600000-0000-0000-0000-000000000003');
create temp table j1 as select public.create_job('Chief Financial Officer', 'Dallas, TX', 180000, 220000, 'Lead finance for a SaaS company.') as id;
grant select on j1 to public;
select isnt((select id from j1), null, 'a Recruiter creates a job');
select is(tests.job((select id from j1)), 'draft|Chief Financial Officer|180000|220000', 'a new job is a draft with what was written');
select throws_ok($$select public.create_job('', 'Dallas', 1, 2, 'x')$$, '22023', 'Write the job title (1 to 200 characters).', 'the title is required');
select throws_ok($$select public.create_job(repeat('x', 201), 'Dallas', 1, 2, 'x')$$, '22023', 'Write the job title (1 to 200 characters).', 'the title has a limit');
select throws_ok($$select public.create_job('CFO', '  ', 1, 2, 'x')$$, '22023', 'Write the location (1 to 200 characters).', 'the location is required');
select throws_ok($$select public.create_job('CFO', 'Dallas', null, 2, 'x')$$, '22023', 'Pay must be whole US dollars a year, from 0 to 10,000,000.', 'the lowest pay is required');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, null, 'x')$$, '22023', 'Pay must be whole US dollars a year, from 0 to 10,000,000.', 'the highest pay is required');
select throws_ok($$select public.create_job('CFO', 'Dallas', -1, 2, 'x')$$, '22023', 'Pay must be whole US dollars a year, from 0 to 10,000,000.', 'pay is not negative');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 10000001, 'x')$$, '22023', 'Pay must be whole US dollars a year, from 0 to 10,000,000.', 'pay has a limit');
select throws_ok($$select public.create_job('CFO', 'Dallas', 200001, 200000, 'x')$$, '22023', 'The lowest pay cannot be above the highest pay.', 'the lowest pay cannot be above the highest');
select lives_ok($$select public.create_job('CFO', 'Dallas', 150000, 150000, 'Same both ends.')$$, 'the lowest pay can equal the highest');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, ' ')$$, '22023', 'Write a description (1 to 5,000 characters).', 'the description is required');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, repeat('x', 5001))$$, '22023', 'Write a description (1 to 5,000 characters).', 'the description has a limit');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, 'x', '00000000-0000-0000-0000-0000000000b6')$$, '42501', 'You can only act for your own company.', 'a Recruiter cannot create a job for another company');

select tests.login('a1600000-0000-0000-0000-000000000001');
select lives_ok($$select public.create_job('COO', 'Austin, TX', 150000, 190000, 'Run operations.')$$, 'the Owner creates a job');
select tests.login('a1600000-0000-0000-0000-000000000002');
select lives_ok($$select public.create_job('Controller', 'Austin, TX', 110000, 140000, 'Own the books.')$$, 'an Admin creates a job');
select tests.login('a1600000-0000-0000-0000-000000000004');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, 'x')$$, '42501', 'Your role cannot do this.', 'a Hiring manager cannot create a job');

-- The table checks hold even for the table owner.
reset role;
select throws_ok($$insert into public.jobs (company_id, title, location, pay_min, pay_max, description)
                   values ('00000000-0000-0000-0000-0000000000a6', 'CFO', 'Dallas', 5, 4, 'x')$$,
  '23514', null, 'the table itself refuses a lowest pay above the highest');
select throws_ok($$insert into public.jobs (company_id, title, location, pay_min, pay_max, description, status)
                   values ('00000000-0000-0000-0000-0000000000a6', 'CFO', 'Dallas', 1, 2, 'x', 'live')$$,
  '23514', null, 'the table only knows Draft, Published and Closed');

-- Staff create for a customer --------------------------------------------------
select tests.login('c1600000-0000-0000-0000-000000000002');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, 'x')$$, '22023', 'Pick a customer first.', 'staff must name a customer');
create temp table j2 as select public.create_job('VP Sales', 'Houston, TX', 160000, 200000, 'Build the team.', '00000000-0000-0000-0000-0000000000a6') as id;
grant select on j2 to public;
select is(tests.job((select id from j2)), 'draft|VP Sales|160000|200000', 'an Operator creates a job for a customer');
select is(tests.staff_log('job.created'), 'true|Operator Sixteen|true', 'the customer sees that it was staff, and who');

-- Editing a draft --------------------------------------------------------------
select tests.login('a1600000-0000-0000-0000-000000000003');
select is(public.update_job((select id from j1), 'Chief Financial Officer', 'Dallas, TX', 190000, 230000, 'Lead finance for a SaaS company.'),
  'updated', 'a Recruiter edits a draft');
select is(tests.job((select id from j1)), 'draft|Chief Financial Officer|190000|230000', 'the edit is saved');
select is(public.update_job((select id from j1), 'Chief Financial Officer', 'Dallas, TX', 190000, 230000, 'Lead finance for a SaaS company.'),
  'unchanged', 'saving without a change changes nothing');
select is(tests.logs('job.updated'), 1, 'one log row for the real edit, none for the save without a change');
select throws_ok(format($$select public.update_job(%L, 'CFO', 'Dallas', 300000, 200000, 'x')$$, (select id from j1)),
  '22023', 'The lowest pay cannot be above the highest pay.', 'an edit cannot put the lowest pay above the highest');
select is(tests.job((select id from j1)), 'draft|Chief Financial Officer|190000|230000', 'a refused edit changes nothing');

select tests.login('a1600000-0000-0000-0000-000000000004');
select throws_ok(format($$select public.update_job(%L, 'X', 'Dallas', 1, 2, 'x')$$, (select id from j1)),
  '42501', 'Your role cannot change jobs.', 'a Hiring manager cannot edit a job');

-- Publishing: claimed once, finished once ---------------------------------------
select tests.login('a1600000-0000-0000-0000-000000000004');
select throws_ok(format($$select * from public.publish_job(%L)$$, (select id from j1)),
  '42501', 'Your role cannot change jobs.', 'a Hiring manager cannot publish');

select tests.login('a1600000-0000-0000-0000-000000000003');
create temp table c1 as select * from public.publish_job((select id from j1), true);
grant select on c1 to public;
select is((select outcome || '|' || mode || '|' || test_fail from c1), 'claimed|test|true', 'publishing claims the post, in test mode, with the fail-on-purpose choice');
select is(tests.post((select id from j1)), 'sending|test|1|-', 'one post row, saved with its mode');
select is((select outcome from public.publish_job((select id from j1))), 'in_progress', 'a second click while it is being posted claims nothing');
select is(tests.posts((select id from j1)), 1, 'still one post row');
select throws_ok(format($$select public.update_job(%L, 'X', 'Dallas', 1, 2, 'x')$$, (select id from j1)),
  'P0001', 'This job is being published right now. Try again in a moment.', 'a job cannot be edited while it is being posted');
select throws_ok(format($$select public.close_job(%L)$$, (select id from j1)),
  'P0001', 'This job is being published right now. Try again in a moment.', 'a job cannot be closed while it is being posted');
select throws_ok(format($$select public.finish_job_post(%s, gen_random_uuid(), true, null)$$, (select post_id from c1)),
  'P0001', 'This post was already finished, or the claim is not valid.', 'a wrong claim token is refused');

-- The connector failed on purpose: the job stays a draft and says why.
select is(public.finish_job_post((select post_id from c1), (select claim_token from c1), false, 'Failed on purpose (test mode). Nothing was posted.'),
  'draft', 'a failed post leaves the job a draft');
select is(tests.post((select id from j1)), 'failed|test|1|Failed on purpose (test mode). Nothing was posted.', 'the failure and its reason are saved');
select throws_ok(format($$select public.finish_job_post(%s, %L, true, null)$$, (select post_id from c1), (select claim_token from c1)),
  'P0001', 'This post was already finished, or the claim is not valid.', 'a claim is finished only once');
select is(tests.logs('job.publish_failed'), 1, 'the failure is logged for the customer');

-- Try again: the same row, a new token, and this time it works.
create temp table c2 as select * from public.publish_job((select id from j1), false);
grant select on c2 to public;
select is((select outcome || '|' || test_fail from c2), 'claimed|false', 'trying again claims the post again, without failing on purpose');
select is((select post_id from c2), (select post_id from c1), 'trying again uses the same post row');
select isnt((select claim_token from c2), (select claim_token from c1), 'with a new claim token');
select throws_ok(format($$select public.finish_job_post(%s, %L, true, null)$$, (select post_id from c1), (select claim_token from c1)),
  'P0001', 'This post was already finished, or the claim is not valid.', 'the old token cannot finish the new try');
select is(public.finish_job_post((select post_id from c2), (select claim_token from c2), true, null), 'published', 'a post that works publishes the job');
select is(tests.job((select id from j1)), 'published|Chief Financial Officer|190000|230000', 'the job is Published');
select is(tests.post((select id from j1)), 'posted|test|2|-', 'one post row, posted in test mode after two tries');
select is(tests.logs('job.published'), 1, 'publishing is logged for the customer');

select is((select outcome from public.publish_job((select id from j1))), 'already_published', 'publishing again claims nothing');
select is(tests.posts((select id from j1)), 1, 'still one post row, ever');
select is(tests.logs('job.published'), 1, 'and no second log row');
select throws_ok(format($$select public.update_job(%L, 'X', 'Dallas', 1, 2, 'x')$$, (select id from j1)),
  'P0001', 'Only a draft can be edited. Close this job and create a new one to change it.', 'a published job cannot be edited');

-- An interrupted post: claimed, never finished.
select tests.login('c1600000-0000-0000-0000-000000000002');
create temp table c3 as select * from public.publish_job((select id from j2));
select is((select outcome from c3), 'claimed', 'staff publish a job for the customer');
select tests.age_claim((select id from j2));
create temp table c4 as select * from public.publish_job((select id from j2));
select is((select outcome from c4), 'claimed', 'a claim left unfinished for 5 minutes is taken again');
select is(tests.logs('job.publish_failed'), 2, 'the interrupted try is logged as failed');
select is(public.finish_job_post((select post_id from c4), (select claim_token from c4), true, null), 'published', 'and the new try finishes');
select is(tests.staff_log('job.published'), 'true|Operator Sixteen|true', 'staff publishing is shown to the customer as staff, with the name');

-- Closing ----------------------------------------------------------------------
select tests.login('a1600000-0000-0000-0000-000000000004');
select throws_ok(format($$select public.close_job(%L)$$, (select id from j1)), '42501', 'Your role cannot change jobs.', 'a Hiring manager cannot close a job');
select tests.login('a1600000-0000-0000-0000-000000000002');
select is(public.close_job((select id from j1)), 'closed', 'an Admin closes a published job');
select is(public.close_job((select id from j1)), 'already_closed', 'closing twice changes nothing');
select is(tests.logs('job.closed'), 1, 'closing is logged once');
select throws_ok(format($$select * from public.publish_job(%L)$$, (select id from j1)), 'P0001', 'A closed job cannot be published.', 'Closed is final: no publishing');
select throws_ok(format($$select public.update_job(%L, 'X', 'Dallas', 1, 2, 'x')$$, (select id from j1)),
  'P0001', 'Only a draft can be edited. Close this job and create a new one to change it.', 'Closed is final: no editing');
create temp table j3 as select public.create_job('Draft to drop', 'Austin, TX', 1, 2, 'x') as id;
select is(public.close_job((select id from j3)), 'closed', 'a draft can be closed without publishing');
select is(tests.posts((select id from j3)), 0, 'closing a draft posts nothing');

-- Each job's history, readable by every member ---------------------------------
select tests.login('a1600000-0000-0000-0000-000000000004');
select is(tests.events((select id from j1)), 'created,updated,publish_failed,published,closed', 'the history holds every change in order');
select is((select count(*)::int from public.job_events where job_id = (select id from j1)), 5, 'a Hiring manager reads the history');
select is((select actor_is_staff from public.job_events where job_id = (select id from j2) and kind = 'created'), true,
  'the history marks staff');
select is((select count(*)::int from public.jobs where company_id = '00000000-0000-0000-0000-0000000000a6'), 6, 'a Hiring manager sees the company''s jobs');
select is((select count(*)::int from public.job_board_posts where job_id = (select id from j1)), 1, 'and the post status');
select throws_ok(format($$update public.jobs set title = 'Hacked' where id = %L$$, (select id from j1)), '42501', null,
  'a member cannot update a job directly');
select throws_ok(format($$delete from public.job_events where job_id = %L$$, (select id from j1)), '42501', null,
  'a member cannot delete history');

-- Another company sees nothing and changes nothing -------------------------------
select tests.login('b1600000-0000-0000-0000-000000000003');
select is((select count(*)::int from public.jobs where company_id = '00000000-0000-0000-0000-0000000000a6'), 0, 'another company sees none of the jobs');
select is((select count(*)::int from public.job_board_posts where company_id = '00000000-0000-0000-0000-0000000000a6'), 0, 'or their posts');
select is((select count(*)::int from public.job_events where company_id = '00000000-0000-0000-0000-0000000000a6'), 0, 'or their history');
select throws_ok(format($$select public.update_job(%L, 'Hacked', 'Dallas', 1, 2, 'x')$$, (select id from j3)), 'P0002', 'Job not found.', 'another company cannot edit a job');
select throws_ok(format($$select * from public.publish_job(%L)$$, (select id from j2)), 'P0002', 'Job not found.', 'another company cannot publish a job');
select throws_ok(format($$select public.close_job(%L)$$, (select id from j2)), 'P0002', 'Job not found.', 'another company cannot close a job');
select throws_ok(format($$select public.finish_job_post(%s, %L, false, 'x')$$, (select post_id from c4), (select claim_token from c4)),
  'P0002', 'Job not found.', 'another company cannot finish a post');

select tests.login_anon();
select throws_ok($$select count(*) from public.jobs$$, '42501', null, 'anon cannot read jobs');
select throws_ok($$select public.create_job('CFO', 'Dallas', 1, 2, 'x')$$, '42501', null, 'anon cannot create a job');
select tests.login_service_role();
select throws_ok($$select count(*) from public.jobs$$, '42501', null, 'service_role cannot read jobs');

-- Staff see every job; live mode is refused ---------------------------------------
select tests.login('c1600000-0000-0000-0000-000000000001');
select is((select count(*)::int from public.jobs where company_id = '00000000-0000-0000-0000-0000000000a6'), 6, 'staff see every customer''s jobs');
select throws_ok($$select public.set_connector_mode('job_board', 'live')$$, 'P0001',
  'Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.',
  'switching the job board connector to live is refused with the reason');
reset role;
select throws_ok($$update public.connector_settings set mode = 'live' where name = 'job_board'$$, '23514', null,
  'the database cannot store live mode for the job board, even for the table owner');
select throws_ok(format($$update public.job_board_posts set mode = 'live' where job_id = %L$$, (select id from j1)), '23514', null,
  'a post can only be saved in test mode');

select * from finish();
rollback;
