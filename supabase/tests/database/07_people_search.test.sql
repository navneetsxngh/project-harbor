-- Step 3: people search in the database (F3, rule 6.2, DECISIONS.md "Seed
-- loader and search"). public.search_people is the only search path:
-- synonyms, whole-word title match, literal symbols, paging that never
-- errors, safe columns only, and Hiring managers refused in the database.
-- The real seed may also be loaded, so every search is scoped to fixture
-- cities that the seed file does not use.
begin;
create extension if not exists pgtap with schema extensions;

select plan(54);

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

-- Last names found by a search, sorted, as one text value for easy comparing.
create function tests.found(p_title text, p_city text, p_state text default null) returns text
language sql as $$
  select coalesce(string_agg(s.last_name, ',' order by s.last_name), '')
  from public.search_people(p_title, p_city, p_state, 1) s;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-0000000000a7', 'Alpha Seven', 'alpha7.test');

insert into auth.users (id, email) values
  ('a7000000-0000-0000-0000-000000000001', 'owner@alpha7.test'),
  ('a7000000-0000-0000-0000-000000000002', 'admin@alpha7.test'),
  ('a7000000-0000-0000-0000-000000000003', 'recruiter@alpha7.test'),
  ('a7000000-0000-0000-0000-000000000004', 'hm@alpha7.test'),
  ('c7000000-0000-0000-0000-000000000001', 'admin@staff7.test'),
  ('c7000000-0000-0000-0000-000000000002', 'operator@staff7.test'),
  ('e7000000-0000-0000-0000-000000000001', 'nobody@charlie7.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('a7000000-0000-0000-0000-000000000001', 'owner@alpha7.test', 'Owner', '00000000-0000-0000-0000-0000000000a7', 'owner', null),
  ('a7000000-0000-0000-0000-000000000002', 'admin@alpha7.test', 'Admin', '00000000-0000-0000-0000-0000000000a7', 'admin', null),
  ('a7000000-0000-0000-0000-000000000003', 'recruiter@alpha7.test', 'Recruiter', '00000000-0000-0000-0000-0000000000a7', 'recruiter', null),
  ('a7000000-0000-0000-0000-000000000004', 'hm@alpha7.test', 'Hiring Manager', '00000000-0000-0000-0000-0000000000a7', 'hiring_manager', null),
  ('c7000000-0000-0000-0000-000000000001', 'admin@staff7.test', 'Staff Admin', null, null, 'staff_admin'),
  ('c7000000-0000-0000-0000-000000000002', 'operator@staff7.test', 'Operator', null, null, 'operator');

-- Zedtown, ZZ: one person per title. Last name says what they are.
insert into public.people (person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  ('t|cfo|z.test',        'T', 'Cfo',          'CFO',                           'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|longcfo|z.test',    'T', 'LongCfo',      'Chief Financial Officer',       'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|bothcfo|z.test',    'T', 'BothCfo',      'Chief Financial Officer (CFO)', 'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|interim|z.test',    'T', 'InterimCfo',   'Interim CFO',                   'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|dnccfo|z.test',     'T', 'DncCfo',       'CFO',                           'Zed Co', 'z.test', 'Zedtown', 'ZZ', true,  true),
  ('t|noemail|z.test',    'T', 'NoEmailCfo',   'CFO',                           'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, false),
  ('t|vpfin|z.test',      'T', 'VpFinance',    'VP Finance',                    'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|controller|z.test', 'T', 'Controller',   'Controller',                    'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|finmgr|z.test',     'T', 'FinanceMgr',   'Finance Manager',               'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|coo|z.test',        'T', 'LongCoo',      'Chief Operating Officer',       'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|plant|z.test',      'T', 'PlantMgr',     'Plant Manager (North)',         'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true),
  ('t|cooper|z.test',     'T', 'Cooper',       'Cooperage Lead',                'Zed Co', 'z.test', 'Zedtown', 'ZZ', false, true);

-- Pagetown, ZZ: 30 estimators for paging, last names P01..P30.
insert into public.people (person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email)
select 'p|' || i || '|p.test', 'Page', 'P' || lpad(i::text, 2, '0'), 'Estimator', 'Page Co', 'p.test', 'Pagetown', 'ZZ', false, true
from generate_series(30, 1, -1) as i;

-- Structure ------------------------------------------------------------------
select has_function('public', 'search_people', array['text', 'text', 'text', 'integer'], 'search_people exists');
select is((select prosecdef from pg_proc where oid = 'public.search_people(text,text,text,integer)'::regprocedure), false,
  'search_people runs as the caller, so row-level security and column grants apply');
select is(pg_get_function_result('public.search_people(text,text,text,integer)'::regprocedure),
  'TABLE(id uuid, first_name text, last_name text, title text, company_name text, city text, state text, on_dnc boolean, total_count integer, page integer, page_size integer)',
  'search returns only safe columns: no email, phone, person_key or company_domain');
select has_table('public', 'title_synonyms', 'synonyms are stored in the database');
select is((select relrowsecurity from pg_class where oid = 'public.title_synonyms'::regclass), true, 'title_synonyms has row-level security on');

-- Synonyms and title matching (as a recruiter) ----------------------------------
select tests.login('a7000000-0000-0000-0000-000000000003');

select is(tests.found('CFO', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo',
  'CFO finds CFO, Chief Financial Officer, both forms and Interim CFO');
select is(tests.found('Chief Financial Officer', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo',
  'Chief Financial Officer finds the same people as CFO');
select is(tests.found('chief financial officer (cfo)', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo',
  'Chief Financial Officer (CFO) finds the same people as CFO');
select is(tests.found('cfo', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo', 'synonyms ignore case');
select is(tests.found('Interim CFO', 'Zedtown'), 'InterimCfo', 'Interim CFO finds only interim CFOs');
select is(tests.found('interim cfo', 'Zedtown'), 'InterimCfo', 'interim cfo in lower case finds only interim CFOs');
select is(tests.found('  INTERIM    Cfo ', 'Zedtown'), 'InterimCfo', 'extra spaces and capitals still find only interim CFOs');
select is(tests.found('COO', 'Zedtown'), 'LongCoo', 'COO finds Chief Operating Officer');
select is(tests.found('chief operating officer', 'Zedtown'), 'LongCoo', 'Chief Operating Officer finds itself');
select is(tests.found('VP Finance', 'Zedtown'), 'VpFinance', 'VP Finance finds only VP Finance');
select ok(tests.found('CFO', 'Zedtown') not like '%VpFinance%' and tests.found('CFO', 'Zedtown') not like '%Controller%'
          and tests.found('CFO', 'Zedtown') not like '%FinanceMgr%',
  'CFO does not find VP Finance, Controller or Finance Manager');
select is(tests.found('manager', 'Zedtown'), 'FinanceMgr,PlantMgr', 'title matches whole words in any position');
select is(tests.found('COO', 'Zedtown'), 'LongCoo', 'COO does not match words that only start with coo (Cooperage)');
select is(tests.found('manager (north)', 'Zedtown'), 'PlantMgr', 'brackets in a title are matched literally');
select is(tests.found('manager (n', 'Zedtown'), '', 'an unbalanced bracket finds nothing and does not error');

-- People without an email and do-not-contact ------------------------------------
select ok(tests.found('CFO', 'Zedtown') not like '%NoEmailCfo%', 'a person with no email is never found');
select is((select on_dnc from public.search_people('CFO', 'Zedtown', null, 1) where last_name = 'DncCfo'), true,
  'do-not-contact people are found and marked, so the badge can show before opening');

-- Literal symbols ------------------------------------------------------------
select is(tests.found('%', 'Zedtown'), '', 'title % finds nothing, not everyone');
select is(tests.found('_', 'Zedtown'), '', 'title _ finds nothing, not everyone');
select is(tests.found('.*', 'Zedtown'), '', 'title .* is not a pattern');
select is(tests.found(null, '%'), '', 'city % finds nothing');
select is(tests.found(null, 'Zed%'), '', 'city Zed% finds nothing (no LIKE matching)');
select is(tests.found(null, 'Z_dtown'), '', 'city Z_dtown finds nothing');
select is((select count(*)::int from public.search_people(null, null, '%', 1)), 0, 'state % finds nothing');
select is((select count(*)::int from public.search_people(null, null, '_Z', 1)), 0, 'state _Z finds nothing');

-- City and state --------------------------------------------------------------
select is(tests.found('CFO', 'zedtown', 'zz'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo', 'city and state ignore case');
select is(tests.found('CFO', 'Zed'), '', 'city must match in full');
select is((select max(total_count) from public.search_people(null, null, 'ZZ', 1)), 41, 'state alone finds everyone with an email there (11 + 30)');

-- Paging ---------------------------------------------------------------------
select is((select count(*)::int from public.search_people('Estimator', 'Pagetown', null, 1)), 25, 'page 1 has 25 people');
select is((select string_agg(last_name, ',' order by last_name) from (select last_name from public.search_people('Estimator', 'Pagetown', null, 1) limit 2) s),
  'P01,P02', 'results are sorted by last name');
select is((select max(total_count) from public.search_people('Estimator', 'Pagetown', null, 1)), 30, 'the total counts every match');
select is((select string_agg(last_name, ',' order by last_name) from public.search_people('Estimator', 'Pagetown', null, 2)),
  'P26,P27,P28,P29,P30', 'page 2 has the last 5');
select is((select max(page) from public.search_people('Estimator', 'Pagetown', null, 0)), 1, 'page 0 becomes page 1');
select is((select max(page) from public.search_people('Estimator', 'Pagetown', null, -7)), 1, 'a negative page becomes page 1');
select is((select max(page) from public.search_people('Estimator', 'Pagetown', null, null)), 1, 'no page means page 1');
select is((select max(page) from public.search_people('Estimator', 'Pagetown', null, 99)), 2, 'a page past the end shows the last page');
select is((select count(*)::int from public.search_people('Estimator', 'Pagetown', null, 2147483647)), 5, 'the largest page number does not error');
select is((select count(*)::int from public.search_people('Nobody Title', 'Pagetown', null, 5)), 0, 'no matches returns no rows, not an error');

-- Empty search -----------------------------------------------------------------
select throws_ok($$select * from public.search_people('  ', '', null, 1)$$, '22023', null, 'an empty search is refused with a clear error');

-- Who can search (rule 6.2: checked in the database) ------------------------------
select tests.login('a7000000-0000-0000-0000-000000000001');
select is(tests.found('CFO', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo', 'Owner can search');
select tests.login('a7000000-0000-0000-0000-000000000002');
select is(tests.found('CFO', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo', 'Admin can search');
select tests.login('c7000000-0000-0000-0000-000000000002');
select is(tests.found('CFO', 'Zedtown'), 'BothCfo,Cfo,DncCfo,InterimCfo,LongCfo', 'staff can search, and still never see people without an email');

select tests.login('a7000000-0000-0000-0000-000000000004');
select throws_ok($$select * from public.search_people('CFO', 'Zedtown', null, 1)$$, '42501', null, 'Hiring manager is refused by the database');
select is((select count(*)::int from public.people), 0, 'Hiring manager reading people directly gets nothing');
select throws_ok($$select * from public.search_states()$$, '42501', null, 'Hiring manager cannot list search states either');

select tests.login('e7000000-0000-0000-0000-000000000001');
select throws_ok($$select * from public.search_people('CFO', 'Zedtown', null, 1)$$, '42501', null, 'a user with no company is refused');

select tests.login_anon();
select throws_ok($$select * from public.search_people('CFO', 'Zedtown', null, 1)$$, '42501', null, 'anon cannot search');

select tests.login_service_role();
select throws_ok($$select * from public.search_people('CFO', 'Zedtown', null, 1)$$, '42501', null, 'service_role cannot search');

-- Synonyms cannot be changed from the app --------------------------------------------
select tests.login('c7000000-0000-0000-0000-000000000001');
select throws_ok($$insert into public.title_synonyms (term, group_name) values ('vp finance', 'cfo')$$, '42501', null,
  'nobody can add synonyms from the app, not even a Staff admin');

select * from finish();
rollback;
