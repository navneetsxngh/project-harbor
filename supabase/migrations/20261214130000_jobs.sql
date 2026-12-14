-- F6: jobs and the job board connector (rules 6.1, 6.2, 6.4; DECISIONS.md
-- "Jobs: how it is built").
--
--   create_job       Owner, Admin, Recruiter for their company; staff for a
--                    named customer. Every field required; pay is whole US
--                    dollars a year and the lowest can't be above the highest.
--   update_job       Drafts only, and not while a post is being sent.
--   publish_job      Locks the job and claims its one post row (unique per
--                    job, ever) with a one-time token, saved with the
--                    connector's mode (test only). A second click gets
--                    'in_progress' or 'already_published' and claims nothing.
--                    A failed post can be tried again through the same row.
--   finish_job_post  The connector's answer, once per claim. Success makes the
--                    job Published.
--   close_job        Draft or Published to Closed. Closed is final.
--
-- The app's job board connector (src/lib/connectors/job-board.ts) runs the
-- claimed post. In test mode it posts nothing. Customers write nothing
-- directly: every change goes through these functions, which check the
-- company and the role, log the change and add it to the job's history.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  title text not null check (length(btrim(title)) between 1 and 200),
  location text not null check (length(btrim(location)) between 1 and 200),
  -- Yearly pay in whole US dollars.
  pay_min integer not null check (pay_min between 0 and 10000000),
  pay_max integer not null check (pay_max between 0 and 10000000),
  description text not null check (length(btrim(description)) between 1 and 5000),
  status text not null default 'draft' check (status in ('draft', 'published', 'closed')),
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  published_at timestamptz,
  closed_at timestamptz,
  constraint jobs_pay_range check (pay_min <= pay_max),
  constraint jobs_published_has_time check (status <> 'published' or published_at is not null),
  constraint jobs_closed_has_time check (status <> 'closed' or closed_at is not null)
);
create index jobs_company_id_created_at_idx on public.jobs (company_id, created_at desc);

create table public.job_board_posts (
  id bigint generated always as identity primary key,
  -- One post per job, ever. A retry uses the same row.
  job_id uuid not null unique references public.jobs (id) on delete restrict,
  company_id uuid not null references public.companies (id) on delete restrict,
  board text not null default 'linkedin' check (board = 'linkedin'),
  mode text not null check (mode = 'test'),
  status text not null check (status in ('sending', 'posted', 'failed')),
  -- Test mode only: make this try fail on purpose, to see Failed safely.
  test_fail boolean not null default false,
  attempts integer not null default 1 check (attempts >= 1),
  claim_token uuid,
  claimed_at timestamptz,
  finished_at timestamptz,
  error text check (error is null or length(error) <= 300),
  created_at timestamptz not null default now()
);
create index job_board_posts_company_id_idx on public.job_board_posts (company_id);

-- What happened to a job, for every member of the company (the activity log
-- is for the Owner and Admins only).
create table public.job_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.jobs (id) on delete restrict,
  company_id uuid not null references public.companies (id) on delete restrict,
  kind text not null check (kind in ('created', 'updated', 'publish_failed', 'published', 'closed')),
  details jsonb not null default '{}'::jsonb,
  actor_id uuid,
  actor_name text,
  actor_is_staff boolean not null default false,
  -- clock_timestamp: events written in one transaction still keep their order.
  created_at timestamptz not null default clock_timestamp()
);
create index job_events_job_id_created_at_idx on public.job_events (job_id, created_at);
create index job_events_company_id_idx on public.job_events (company_id);

alter table public.jobs enable row level security;
alter table public.job_board_posts enable row level security;
alter table public.job_events enable row level security;

-- Every member of the company (Hiring managers too) sees its jobs; staff see all.
create policy jobs_select on public.jobs
  for select to authenticated
  using ((select rls.is_staff()) or company_id = (select rls.current_company_id()));
create policy job_board_posts_select on public.job_board_posts
  for select to authenticated
  using ((select rls.is_staff()) or company_id = (select rls.current_company_id()));
create policy job_events_select on public.job_events
  for select to authenticated
  using ((select rls.is_staff()) or company_id = (select rls.current_company_id()));

revoke all on public.jobs, public.job_board_posts, public.job_events from public, anon, authenticated, service_role;
grant select on public.jobs, public.job_board_posts, public.job_events to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The job, locked, if the caller may change it: staff, or the Owner, an Admin
-- or a Recruiter of its company. Another company gets "not found".
create function private.job_access(p_job_id uuid)
returns public.jobs
language plpgsql
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_j public.jobs;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found then
    raise exception 'Sign in with a company or staff account.' using errcode = '42501';
  end if;
  select * into v_j from public.jobs j where j.id = p_job_id for update;
  if not found then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  if v_me.staff_role is not null then
    return v_j;
  end if;
  if v_me.company_id is distinct from v_j.company_id then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;
  if v_me.company_role not in ('owner', 'admin', 'recruiter') then
    raise exception 'Your role cannot change jobs.' using errcode = '42501';
  end if;
  return v_j;
end;
$$;

-- Checks every field and raises the message the form shows.
create function private.job_fields_check(p_title text, p_location text, p_pay_min integer, p_pay_max integer, p_description text)
returns void
language plpgsql
immutable
set search_path = ''
as $$
begin
  if p_title is null or length(btrim(p_title)) not between 1 and 200 then
    raise exception 'Write the job title (1 to 200 characters).' using errcode = '22023';
  end if;
  if p_location is null or length(btrim(p_location)) not between 1 and 200 then
    raise exception 'Write the location (1 to 200 characters).' using errcode = '22023';
  end if;
  if p_pay_min is null or p_pay_max is null or p_pay_min not between 0 and 10000000 or p_pay_max not between 0 and 10000000 then
    raise exception 'Pay must be whole US dollars a year, from 0 to 10,000,000.' using errcode = '22023';
  end if;
  if p_pay_min > p_pay_max then
    raise exception 'The lowest pay cannot be above the highest pay.' using errcode = '22023';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 5000 then
    raise exception 'Write a description (1 to 5,000 characters).' using errcode = '22023';
  end if;
end;
$$;

-- One history row and one log row for a change.
create function private.job_event(p_job public.jobs, p_kind text, p_details jsonb)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_me public.profiles;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  insert into public.job_events (job_id, company_id, kind, details, actor_id, actor_name, actor_is_staff)
  values (p_job.id, p_job.company_id, p_kind, coalesce(p_details, '{}'::jsonb), v_me.user_id,
          coalesce(v_me.full_name, v_me.email, 'database'), v_me.staff_role is not null);
  perform private.write_activity_log(p_job.company_id, 'job.' || p_kind,
    jsonb_build_object('job_id', p_job.id, 'title', p_job.title) || coalesce(p_details, '{}'::jsonb), true);
end;
$$;

-- A post claimed but not finished for 5 minutes: marked failed, so it can be
-- tried again. Returns true when it did that.
create function private.job_post_expire(p_job public.jobs)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_interrupted constant text := 'Interrupted before it was confirmed. In live mode, check the job board before trying again.';
  v_p public.job_board_posts;
begin
  update public.job_board_posts p
     set status = 'failed', finished_at = now(), error = v_interrupted, claim_token = null
   where p.job_id = p_job.id and p.status = 'sending' and p.claimed_at < now() - interval '5 minutes'
  returning * into v_p;
  if not found then
    return false;
  end if;
  perform private.job_event(p_job, 'publish_failed', jsonb_build_object('error', v_interrupted, 'mode', v_p.mode, 'attempt', v_p.attempts));
  return true;
end;
$$;

-- Refuses a change while a post is being sent right now.
create function private.job_not_sending(p_job public.jobs)
returns void
language plpgsql
set search_path = ''
as $$
begin
  perform private.job_post_expire(p_job);
  if exists (select 1 from public.job_board_posts p where p.job_id = p_job.id and p.status = 'sending') then
    raise exception 'This job is being published right now. Try again in a moment.' using errcode = 'P0001';
  end if;
end;
$$;

revoke all on function private.job_access(uuid), private.job_fields_check(text, text, integer, integer, text),
  private.job_event(public.jobs, text, jsonb), private.job_post_expire(public.jobs), private.job_not_sending(public.jobs)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Creating and editing
-- ---------------------------------------------------------------------------
create function public.create_job(p_title text, p_location text, p_pay_min integer, p_pay_max integer, p_description text,
                                  p_company_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := private.acting_company(p_company_id, '{owner,admin,recruiter}'::public.company_role[]);
  v_j public.jobs;
begin
  perform private.job_fields_check(p_title, p_location, p_pay_min, p_pay_max, p_description);
  insert into public.jobs (company_id, title, location, pay_min, pay_max, description, created_by)
  values (v_company, btrim(p_title), btrim(p_location), p_pay_min, p_pay_max, btrim(p_description), (select auth.uid()))
  returning * into v_j;
  perform private.job_event(v_j, 'created',
    jsonb_build_object('location', v_j.location, 'pay_min', v_j.pay_min, 'pay_max', v_j.pay_max));
  return v_j.id;
end;
$$;

create function public.update_job(p_job_id uuid, p_title text, p_location text, p_pay_min integer, p_pay_max integer, p_description text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_j public.jobs := private.job_access(p_job_id);
  v_new public.jobs;
  v_old jsonb := '{}'::jsonb;
  v_changed jsonb := '{}'::jsonb;
begin
  if v_j.status <> 'draft' then
    raise exception 'Only a draft can be edited. Close this job and create a new one to change it.' using errcode = 'P0001';
  end if;
  perform private.job_not_sending(v_j);
  perform private.job_fields_check(p_title, p_location, p_pay_min, p_pay_max, p_description);

  -- Only the fields that really change, old and new.
  select coalesce(jsonb_object_agg(o.key, o.value), '{}'::jsonb), coalesce(jsonb_object_agg(n.key, n.value), '{}'::jsonb)
    into v_old, v_changed
    from jsonb_each(jsonb_build_object('title', v_j.title, 'location', v_j.location, 'pay_min', v_j.pay_min,
                                       'pay_max', v_j.pay_max, 'description', v_j.description)) o
    join jsonb_each(jsonb_build_object('title', btrim(p_title), 'location', btrim(p_location), 'pay_min', p_pay_min,
                                       'pay_max', p_pay_max, 'description', btrim(p_description))) n on n.key = o.key
   where o.value is distinct from n.value;
  if v_changed = '{}'::jsonb then
    return 'unchanged';
  end if;

  update public.jobs
     set title = btrim(p_title), location = btrim(p_location), pay_min = p_pay_min, pay_max = p_pay_max,
         description = btrim(p_description), updated_at = now()
   where id = v_j.id
  returning * into v_new;
  perform private.job_event(v_new, 'updated', jsonb_build_object('old', v_old, 'new', v_changed));
  return 'updated';
end;
$$;

-- ---------------------------------------------------------------------------
-- Publishing through the job board connector
-- ---------------------------------------------------------------------------
create function public.publish_job(p_job_id uuid, p_test_fail boolean default false)
returns table (outcome text, post_id bigint, claim_token uuid, mode text, test_fail boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- The job row is locked: clicks and people go one at a time.
  v_j public.jobs := private.job_access(p_job_id);
  v_mode text := private.connector_mode('job_board');
  v_p public.job_board_posts;
begin
  if v_j.status = 'published' then
    outcome := 'already_published';
    return next;
    return;
  end if;
  if v_j.status = 'closed' then
    raise exception 'A closed job cannot be published.' using errcode = 'P0001';
  end if;

  perform private.job_post_expire(v_j);
  select * into v_p from public.job_board_posts p where p.job_id = v_j.id;
  if found and v_p.status = 'sending' then
    outcome := 'in_progress';
    return next;
    return;
  end if;

  if not found then
    insert into public.job_board_posts (job_id, company_id, mode, status, test_fail, attempts, claim_token, claimed_at)
    values (v_j.id, v_j.company_id, v_mode, 'sending', coalesce(p_test_fail, false) and v_mode = 'test', 1, gen_random_uuid(), now())
    returning * into v_p;
  else
    -- A failed try: the same row, a new token.
    update public.job_board_posts p
       set status = 'sending', mode = v_mode, test_fail = coalesce(p_test_fail, false) and v_mode = 'test',
           attempts = p.attempts + 1, claim_token = gen_random_uuid(), claimed_at = now(), finished_at = null, error = null
     where p.id = v_p.id
    returning * into v_p;
  end if;

  outcome := 'claimed';
  post_id := v_p.id;
  claim_token := v_p.claim_token;
  mode := v_p.mode;
  test_fail := v_p.test_fail;
  return next;
end;
$$;

create function public.finish_job_post(p_post_id bigint, p_claim_token uuid, p_ok boolean, p_error text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_job_id uuid := (select p.job_id from public.job_board_posts p where p.id = p_post_id);
  v_j public.jobs;
  v_p public.job_board_posts;
  v_error text := case when p_ok then null
                       else left(coalesce(nullif(btrim(coalesce(p_error, '')), ''), 'The job board connector reported a failure.'), 300) end;
begin
  if v_job_id is null then
    raise exception 'This post was already finished, or the claim is not valid.' using errcode = 'P0001';
  end if;
  v_j := private.job_access(v_job_id);
  select * into v_p from public.job_board_posts p where p.id = p_post_id for update;
  if v_p.status <> 'sending' or v_p.claim_token is distinct from p_claim_token or p_claim_token is null then
    raise exception 'This post was already finished, or the claim is not valid.' using errcode = 'P0001';
  end if;

  update public.job_board_posts
     set status = case when p_ok then 'posted' else 'failed' end, finished_at = now(), error = v_error, claim_token = null
   where id = v_p.id;

  if p_ok then
    update public.jobs set status = 'published', published_at = now(), updated_at = now() where id = v_j.id
    returning * into v_j;
    perform private.job_event(v_j, 'published', jsonb_build_object('mode', v_p.mode, 'board', v_p.board, 'attempt', v_p.attempts));
  else
    perform private.job_event(v_j, 'publish_failed', jsonb_build_object('mode', v_p.mode, 'error', v_error, 'attempt', v_p.attempts));
  end if;
  return v_j.status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Closing
-- ---------------------------------------------------------------------------
create function public.close_job(p_job_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_j public.jobs := private.job_access(p_job_id);
  v_was text := v_j.status;
begin
  if v_j.status = 'closed' then
    return 'already_closed';
  end if;
  perform private.job_not_sending(v_j);
  update public.jobs set status = 'closed', closed_at = now(), updated_at = now() where id = v_j.id
  returning * into v_j;
  perform private.job_event(v_j, 'closed', jsonb_build_object('was', v_was));
  return 'closed';
end;
$$;

revoke all on function public.create_job(text, text, integer, integer, text, uuid),
  public.update_job(uuid, text, text, integer, integer, text), public.publish_job(uuid, boolean),
  public.finish_job_post(bigint, uuid, boolean, text), public.close_job(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.create_job(text, text, integer, integer, text, uuid),
  public.update_job(uuid, text, text, integer, integer, text), public.publish_job(uuid, boolean),
  public.finish_job_post(bigint, uuid, boolean, text), public.close_job(uuid)
  to authenticated;
