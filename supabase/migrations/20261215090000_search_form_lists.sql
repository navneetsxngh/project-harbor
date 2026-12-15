-- Search form lists (DECISIONS.md, "Search form lists").
--
-- The city dropdown and the job title suggestions read their lists from the
-- database, from the people who can show up in search (people with an
-- email). Both functions run as the caller (SECURITY INVOKER), so row-level
-- security on people still applies, and both start with the same role check
-- as search (public.assert_can_search): Hiring managers, users with no
-- company, anon and service_role are refused with 42501.
--
-- search_people is not changed: the lists only help people pick, and search
-- still matches exactly what is typed.

-- ---------------------------------------------------------------------------
-- A label for each synonym, so short forms such as "COO" can be suggested in
-- the right case. Nobody in the seed file has the title "COO", so it can only
-- come from here.
-- ---------------------------------------------------------------------------
alter table public.title_synonyms add column label text;

update public.title_synonyms
   set label = case term
     when 'cfo' then 'CFO'
     when 'chief financial officer' then 'Chief Financial Officer'
     when 'chief financial officer (cfo)' then 'Chief Financial Officer (CFO)'
     when 'coo' then 'COO'
     when 'chief operating officer' then 'Chief Operating Officer'
   end;

alter table public.title_synonyms
  alter column label set not null,
  add constraint title_synonyms_label_matches_term
    check (lower(btrim(regexp_replace(label, '\s+', ' ', 'g'))) = term);

-- ---------------------------------------------------------------------------
-- Cities with their state. One row per state and city, ignoring case and
-- extra spaces; the most common spelling is shown.
-- ---------------------------------------------------------------------------
create function public.search_cities()
returns table (state text, city text)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.assert_can_search();
  return query
    with spelled as (
      select p.state as st, btrim(regexp_replace(p.city, '\s+', ' ', 'g')) as ct, count(*) as n
        from public.people p
       where p.has_email and p.city is not null
       group by 1, 2
    ),
    one as (
      select distinct on (s.st, lower(s.ct)) s.st, s.ct
        from spelled s
       where s.ct <> ''
       order by s.st, lower(s.ct), s.n desc, s.ct collate "C"
    )
    select o.st, o.ct from one o order by o.st, o.ct;
end;
$$;

-- ---------------------------------------------------------------------------
-- Job titles to suggest: every title in search, once (ignoring case and
-- extra spaces, most common spelling shown), plus the label of every synonym
-- whose group someone in search has, unless it is already a real title.
-- ---------------------------------------------------------------------------
create function public.search_titles()
returns setof text
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  perform public.assert_can_search();
  return query
    with spelled as (
      select btrim(regexp_replace(p.title, '\s+', ' ', 'g')) as title, count(*) as n
        from public.people p
       where p.has_email and p.title is not null
       group by 1
    ),
    real_titles as (
      select distinct on (lower(s.title)) s.title
        from spelled s
       where s.title <> ''
       order by lower(s.title), s.n desc, s.title collate "C"
    ),
    short_forms as (
      select s.label as title
        from public.title_synonyms s
       where exists (select 1
                       from public.title_synonyms g
                       join real_titles r on lower(r.title) = g.term
                      where g.group_name = s.group_name)
         and not exists (select 1 from real_titles r where lower(r.title) = s.term)
    ),
    all_titles as (
      select r.title from real_titles r
      union all
      select f.title from short_forms f
    )
    select a.title from all_titles a order by lower(a.title), a.title;
end;
$$;

revoke all on function public.search_cities() from public, anon, authenticated, service_role;
revoke all on function public.search_titles() from public, anon, authenticated, service_role;
grant execute on function public.search_cities() to authenticated;
grant execute on function public.search_titles() to authenticated;
