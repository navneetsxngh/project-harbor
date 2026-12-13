-- Step 3: people search (F3, rules 6.1, 6.2, 6.5; DECISIONS.md "Seed loader
-- and search").
--
-- public.search_people is the one search path. It runs as the caller
-- (SECURITY INVOKER), so the people row-level security rules and column grants
-- still apply, and it returns only the safe columns. It refuses anyone who may
-- not search (Hiring managers, users with no company, anon, service_role).
--
-- Matching:
--   - title: whole words, case and extra spaces ignored. A title that is in
--     title_synonyms expands to every term in its group; anything else
--     (for example "Interim CFO") matches only itself.
--   - every typed character is literal: no LIKE, and every symbol is escaped
--     before the title is turned into a pattern.
--   - city: full match, case and extra spaces ignored. state: exact code.
-- Paging: 25 per page; a page below 1 is page 1, a page past the end is the
-- last page.

-- ---------------------------------------------------------------------------
-- Synonyms
-- ---------------------------------------------------------------------------
create table public.title_synonyms (
  term text primary key
    check (term <> '' and term = lower(btrim(regexp_replace(term, '\s+', ' ', 'g')))),
  group_name text not null check (group_name <> '')
);
create index title_synonyms_group_name_idx on public.title_synonyms (group_name);

insert into public.title_synonyms (term, group_name) values
  ('cfo', 'cfo'),
  ('chief financial officer', 'cfo'),
  ('chief financial officer (cfo)', 'cfo'),
  ('coo', 'coo'),
  ('chief operating officer', 'coo');

alter table public.title_synonyms enable row level security;

create policy title_synonyms_select on public.title_synonyms
  for select to authenticated
  using (true);

revoke all on public.title_synonyms from public, anon, authenticated, service_role;
grant select on public.title_synonyms to authenticated;

-- ---------------------------------------------------------------------------
-- Indexes for search (only people with an email are ever searched)
-- ---------------------------------------------------------------------------
create index people_search_state_city_idx on public.people (state, lower(city)) where has_email;
create index people_search_name_idx on public.people (lower(last_name), lower(first_name), id) where has_email;

-- ---------------------------------------------------------------------------
-- Who may search: Owner, Admin, Recruiter and staff. Raises 42501 otherwise.
-- ---------------------------------------------------------------------------
create function public.assert_can_search()
returns void
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if not ((select rls.is_staff())
          or (select rls.has_company_role('{owner,admin,recruiter}'::public.company_role[]))) then
    raise exception 'Your role cannot search people.' using errcode = '42501';
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Search
-- ---------------------------------------------------------------------------
create function public.search_people(
  p_title text default null,
  p_city text default null,
  p_state text default null,
  p_page integer default 1
)
returns table (
  id uuid,
  first_name text,
  last_name text,
  title text,
  company_name text,
  city text,
  state text,
  on_dnc boolean,
  total_count integer,
  page integer,
  page_size integer
)
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  c_page_size constant integer := 25;
  v_title text := nullif(lower(btrim(regexp_replace(coalesce(p_title, ''), '\s+', ' ', 'g'))), '');
  v_city text := nullif(lower(btrim(regexp_replace(coalesce(p_city, ''), '\s+', ' ', 'g'))), '');
  v_state text := nullif(upper(btrim(coalesce(p_state, ''))), '');
  v_terms text[];
  v_patterns text[];
begin
  perform public.assert_can_search();

  if v_title is null and v_city is null and v_state is null then
    raise exception 'Enter a job title, city or state to search.' using errcode = '22023';
  end if;
  if length(coalesce(v_title, '')) > 100 or length(coalesce(v_city, '')) > 100 or length(coalesce(v_state, '')) > 100 then
    raise exception 'Search text can be at most 100 characters.' using errcode = '22023';
  end if;

  if v_title is not null then
    select array_agg(t.term)
      into v_terms
      from public.title_synonyms t
     where t.group_name = (select s.group_name from public.title_synonyms s where s.term = v_title);
    v_terms := coalesce(v_terms, array[v_title]);

    -- Escape every character that is not a letter, digit or space, so the
    -- term is matched literally, then require a word boundary on both sides.
    select array_agg('(^|[^[:alnum:]])' || regexp_replace(term, '([^[:alnum:] ])', '\\\1', 'g') || '($|[^[:alnum:]])')
      into v_patterns
      from unnest(v_terms) as term;
  end if;

  return query
    with hits as (
      select p.id, p.first_name, p.last_name, p.title, p.company_name, p.city, p.state, p.on_dnc,
             count(*) over () as n,
             row_number() over (order by lower(p.last_name), lower(p.first_name), p.id) as rn
        from public.people p
       where p.has_email
         and (v_state is null or p.state = v_state)
         and (v_city is null or lower(btrim(regexp_replace(coalesce(p.city, ''), '\s+', ' ', 'g'))) = v_city)
         and (v_patterns is null
              or lower(regexp_replace(coalesce(p.title, ''), '\s+', ' ', 'g')) ~ any (v_patterns))
    ),
    paged as (
      select h.*,
             least(greatest(coalesce(p_page, 1), 1), greatest(1, ceil(h.n / c_page_size::numeric))::integer) as pg
        from hits h
    )
    select x.id, x.first_name, x.last_name, x.title, x.company_name, x.city, x.state, x.on_dnc,
           x.n::integer, x.pg, c_page_size
      from paged x
     where x.rn > (x.pg - 1)::bigint * c_page_size
       and x.rn <= x.pg::bigint * c_page_size
     order by x.rn;
end;
$$;

-- The states that searchable people are in, for the state dropdown.
create function public.search_states()
returns setof text
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.assert_can_search();
  return query
    select distinct p.state from public.people p where p.has_email and p.state is not null order by 1;
end;
$$;

revoke all on function public.assert_can_search() from public, anon, authenticated, service_role;
revoke all on function public.search_people(text, text, text, integer) from public, anon, authenticated, service_role;
revoke all on function public.search_states() from public, anon, authenticated, service_role;
grant execute on function public.assert_can_search() to authenticated;
grant execute on function public.search_people(text, text, text, integer) to authenticated;
grant execute on function public.search_states() to authenticated;
