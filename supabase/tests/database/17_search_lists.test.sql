-- The lists behind the search form (DECISIONS.md, "Search form lists"):
-- the cities with their state, and the job titles to suggest. Both come from
-- the people who can show up in search (people with an email), plus the
-- short forms from title_synonyms, and both use the same role check as
-- search, so a Hiring manager cannot read them.
-- The real seed may also be loaded, so every check is scoped to fixture
-- states and titles that the seed file does not use.
begin;
create extension if not exists pgtap with schema extensions;

select plan(28);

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

-- The fixture cities, as "state:city" in order, for easy comparing.
create function tests.fixture_cities() returns text language sql as $$
  select coalesce(string_agg(c.state || ':' || c.city, ',' order by c.state, c.city), '')
  from public.search_cities() c where c.state in ('ZX', 'ZY');
$$;

-- The fixture titles (they all start with "Zq"), in order.
create function tests.fixture_titles() returns text language sql as $$
  select coalesce(string_agg(t, ',' order by t), '') from public.search_titles() t where t like 'Zq%';
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

-- Fixtures (as the table owner) ----------------------------------------------
insert into public.companies (id, name, domain) values
  ('00000000-0000-0000-0000-0000000000b7', 'Bravo Seven', 'bravo7.test');

insert into auth.users (id, email) values
  ('b7000000-0000-0000-0000-000000000001', 'owner@bravo7.test'),
  ('b7000000-0000-0000-0000-000000000002', 'admin@bravo7.test'),
  ('b7000000-0000-0000-0000-000000000003', 'recruiter@bravo7.test'),
  ('b7000000-0000-0000-0000-000000000004', 'hm@bravo7.test'),
  ('d7000000-0000-0000-0000-000000000001', 'admin@staff17.test'),
  ('d7000000-0000-0000-0000-000000000002', 'operator@staff17.test'),
  ('f7000000-0000-0000-0000-000000000001', 'nobody@delta7.test');

insert into public.profiles (user_id, email, full_name, company_id, company_role, staff_role) values
  ('b7000000-0000-0000-0000-000000000001', 'owner@bravo7.test', 'Owner', '00000000-0000-0000-0000-0000000000b7', 'owner', null),
  ('b7000000-0000-0000-0000-000000000002', 'admin@bravo7.test', 'Admin', '00000000-0000-0000-0000-0000000000b7', 'admin', null),
  ('b7000000-0000-0000-0000-000000000003', 'recruiter@bravo7.test', 'Recruiter', '00000000-0000-0000-0000-0000000000b7', 'recruiter', null),
  ('b7000000-0000-0000-0000-000000000004', 'hm@bravo7.test', 'Hiring Manager', '00000000-0000-0000-0000-0000000000b7', 'hiring_manager', null),
  ('d7000000-0000-0000-0000-000000000001', 'admin@staff17.test', 'Staff Admin', null, null, 'staff_admin'),
  ('d7000000-0000-0000-0000-000000000002', 'operator@staff17.test', 'Operator', null, null, 'operator');

insert into public.people (person_key, first_name, last_name, title, company_name, company_domain, city, state, on_dnc, has_email) values
  -- Two cities in ZX, one of them written two ways.
  ('l|a|zx.test', 'L', 'A', 'Zq Shown Title',   'Zx Co', 'zx.test', 'Alderton',   'ZX', false, true),
  ('l|b|zx.test', 'L', 'B', 'zq  shown title',  'Zx Co', 'zx.test', 'alderton ',  'ZX', false, true),
  ('l|c|zx.test', 'L', 'C', 'Zq Other Title',   'Zx Co', 'zx.test', 'Birchford',  'ZX', true,  true),
  -- ZY: the same city name as ZX, and a city where nobody has an email.
  ('l|d|zy.test', 'L', 'D', 'Zq Other Title',   'Zy Co', 'zy.test', 'Birchford',  'ZY', false, true),
  ('l|e|zy.test', 'L', 'E', 'Zq Hidden Title',  'Zy Co', 'zy.test', 'Hiddenvale', 'ZY', false, false),
  -- So the real CFO and COO groups have someone in search, even without the seed.
  ('l|f|zy.test', 'L', 'F', 'Chief Financial Officer', 'Zy Co', 'zy.test', 'Birchford', 'ZY', false, true),
  ('l|g|zy.test', 'L', 'G', 'Chief Operating Officer', 'Zy Co', 'zy.test', 'Birchford', 'ZY', false, true);

-- A synonym group with a short form, where someone has the long title, and a
-- group nobody in search has.
insert into public.title_synonyms (term, group_name, label) values
  ('zqx', 'zq test group', 'ZQX'),
  ('zq other title', 'zq test group', 'Zq Other Title'),
  ('zq lonely', 'zq lonely group', 'Zq Lonely'),
  ('zq lonely long', 'zq lonely group', 'Zq Lonely Long');

-- Structure ------------------------------------------------------------------
select has_function('public', 'search_cities', array[]::text[], 'search_cities exists');
select has_function('public', 'search_titles', array[]::text[], 'search_titles exists');
select is((select prosecdef from pg_proc where oid = 'public.search_cities()'::regprocedure), false,
  'search_cities runs as the caller, so row-level security and column grants apply');
select is((select prosecdef from pg_proc where oid = 'public.search_titles()'::regprocedure), false,
  'search_titles runs as the caller, so row-level security and column grants apply');
select is(pg_get_function_result('public.search_cities()'::regprocedure), 'TABLE(state text, city text)',
  'search_cities returns only the state and the city');
select is(pg_get_function_result('public.search_titles()'::regprocedure), 'SETOF text',
  'search_titles returns only the title text');
select is((select count(*)::int from public.title_synonyms where label is null), 0, 'every synonym has a label to show');

-- Lists for someone who can search (a recruiter) -----------------------------------
select tests.login('b7000000-0000-0000-0000-000000000003');

select is(tests.fixture_cities(), 'ZX:Alderton,ZX:Birchford,ZY:Birchford',
  'cities come with their state, one per state and city, ignoring case and spaces');
select ok(not exists (select 1 from public.search_cities() where city = 'Hiddenvale'),
  'a city where nobody has an email is not listed');
select ok(exists (select 1 from public.search_cities() where state = 'ZX' and city = 'Birchford'),
  'a city where only do-not-contact people live is listed, because they show up in search');

select is(tests.fixture_titles(), 'Zq Other Title,Zq Shown Title',
  'titles come from people in search, one per title, ignoring case and spaces');
select ok(not exists (select 1 from public.search_titles() t where t = 'Zq Hidden Title'),
  'a title nobody with an email has is not listed');
select ok(exists (select 1 from public.search_titles() t where t = 'ZQX'),
  'the short form of a synonym group is listed when someone in search has a title in the group');
select ok(not exists (select 1 from public.search_titles() t where t in ('Zq Lonely', 'Zq Lonely Long')),
  'a synonym group nobody in search has is not listed');
select is((select count(*)::int from public.search_titles() t where lower(t) = 'zq other title'), 1,
  'a synonym that is also a real title is listed once');

-- CFO and COO on the real synonyms. Nobody has the title COO, but a Chief
-- Operating Officer is in search (fixture below), so COO is suggested.
select ok(exists (select 1 from public.search_titles() t where t = 'CFO'), 'CFO is suggested');
select ok(exists (select 1 from public.search_titles() t where t = 'COO'),
  'COO is suggested, even though nobody has the title COO');

-- Who can read the lists: the same people who can search ------------------------
select tests.login('b7000000-0000-0000-0000-000000000001');
select is(tests.fixture_cities(), 'ZX:Alderton,ZX:Birchford,ZY:Birchford', 'Owner can read the cities');
select tests.login('b7000000-0000-0000-0000-000000000002');
select is(tests.fixture_titles(), 'Zq Other Title,Zq Shown Title', 'Admin can read the titles');
select tests.login('d7000000-0000-0000-0000-000000000002');
select is(tests.fixture_cities(), 'ZX:Alderton,ZX:Birchford,ZY:Birchford', 'staff can read the cities');

select tests.login('b7000000-0000-0000-0000-000000000004');
select throws_ok($$select * from public.search_cities()$$, '42501', null, 'Hiring manager cannot read the cities');
select throws_ok($$select * from public.search_titles()$$, '42501', null, 'Hiring manager cannot read the titles');

select tests.login('f7000000-0000-0000-0000-000000000001');
select throws_ok($$select * from public.search_cities()$$, '42501', null, 'a user with no company cannot read the cities');
select throws_ok($$select * from public.search_titles()$$, '42501', null, 'a user with no company cannot read the titles');

select tests.login_anon();
select throws_ok($$select * from public.search_cities()$$, '42501', null, 'anon cannot read the cities');
select throws_ok($$select * from public.search_titles()$$, '42501', null, 'anon cannot read the titles');

select tests.login_service_role();
select throws_ok($$select * from public.search_cities()$$, '42501', null, 'service_role cannot read the cities');
select throws_ok($$select * from public.search_titles()$$, '42501', null, 'service_role cannot read the titles');

select * from finish();
rollback;
