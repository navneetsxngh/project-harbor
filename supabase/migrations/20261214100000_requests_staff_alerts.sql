-- Step 7: done-for-you requests and the staff alert connector (F2, F8,
-- rules 6.1, 6.2, 6.4; DECISIONS.md "Requests and staff alerts: how it is built").
--
-- Tables
--   requests                What a customer wants hired, its status and who
--                           at Harbor took it.
--   request_updates         What happened on a request, for both sides: sent,
--                           taken, every status change and every message,
--                           each with who did it.
--   request_internal_notes  Staff only. Its own table, so customers cannot
--                           read, count or join to it. A note changes nothing
--                           customers can see (not even the request's
--                           updated_at), and its log entry is staff only.
--
-- Functions (each checks the caller's role from the login token)
--   create_request          Owner, Admin, Recruiter for their company; staff
--                           for a customer they name. Saves one staff alert.
--   assign_request_to_me    Staff. Only one gets it: the update only matches
--                           while nobody has it.
--   set_request_status      The staff member who took it (or a Staff admin):
--                           In progress, Waiting on customer, Done. Done is final.
--   post_request_message    Owner, Admin, Recruiter of the company, and staff.
--   add_request_note        Staff only.
--   claim_staff_alerts      Takes saved alerts for sending with a one-time
--                           token. Customers' servers take only the alerts
--                           their own company caused; staff take any.
--   finish_staff_alert      The connector's answer for one claimed alert, once.
--
-- The staff alert connector (src/lib/connectors/staff-alerts.ts) runs in test
-- mode only: it delivers nothing and says so. Alerts store their mode, which
-- can only be test.

-- ---------------------------------------------------------------------------
-- Requests
-- ---------------------------------------------------------------------------
create type public.request_status as enum ('new', 'in_progress', 'waiting_on_customer', 'done');

create table public.requests (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  role_title text not null check (length(btrim(role_title)) between 1 and 200),
  location text not null check (length(btrim(location)) between 1 and 200),
  headcount integer not null check (headcount between 1 and 100),
  notes text not null default '' check (length(notes) <= 5000),
  status public.request_status not null default 'new',
  assigned_to uuid,
  assigned_name text,
  assigned_at timestamptz,
  created_by uuid,
  created_by_name text,
  created_by_staff boolean not null default false,
  created_at timestamptz not null default now(),
  -- The last change the customer can see. Internal notes never touch it.
  updated_at timestamptz not null default now(),
  constraint requests_assigned_shape check ((assigned_to is null) = (assigned_name is null) and (assigned_to is null) = (assigned_at is null)),
  constraint requests_done_was_taken check (status = 'new' or assigned_to is not null)
);
create index requests_company_id_created_at_idx on public.requests (company_id, created_at desc);
create index requests_status_created_at_idx on public.requests (status, created_at);

create table public.request_updates (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete restrict,
  company_id uuid not null references public.companies (id) on delete restrict,
  kind text not null check (kind in ('created', 'assigned', 'status_changed', 'message')),
  from_status public.request_status,
  to_status public.request_status,
  body text check (body is null or length(body) between 1 and 5000),
  actor_id uuid,
  actor_name text,
  actor_is_staff boolean not null default false,
  -- clock_timestamp: updates written in one transaction still keep their order.
  created_at timestamptz not null default clock_timestamp(),
  constraint request_updates_shape check (
    (kind = 'message') = (body is not null)
    and (kind = 'status_changed') = (to_status is not null)
  )
);
create index request_updates_request_id_created_at_idx on public.request_updates (request_id, created_at);
create index request_updates_company_id_idx on public.request_updates (company_id);

create table public.request_internal_notes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.requests (id) on delete restrict,
  company_id uuid not null references public.companies (id) on delete restrict,
  body text not null check (length(body) between 1 and 5000),
  author_id uuid,
  author_name text,
  created_at timestamptz not null default clock_timestamp()
);
create index request_internal_notes_request_id_idx on public.request_internal_notes (request_id, created_at);

alter table public.requests enable row level security;
alter table public.request_updates enable row level security;
alter table public.request_internal_notes enable row level security;

-- Every member of the company (Hiring managers too: they view), and staff.
create policy requests_select on public.requests
  for select to authenticated
  using ((select rls.is_staff()) or company_id = (select rls.current_company_id()));
create policy request_updates_select on public.request_updates
  for select to authenticated
  using ((select rls.is_staff()) or company_id = (select rls.current_company_id()));
-- Staff only. Customers read zero rows, so they also count zero.
create policy request_internal_notes_select on public.request_internal_notes
  for select to authenticated
  using ((select rls.is_staff()));

revoke all on public.requests, public.request_updates, public.request_internal_notes
  from public, anon, authenticated, service_role;
grant select on public.requests, public.request_updates, public.request_internal_notes to authenticated;

-- ---------------------------------------------------------------------------
-- Staff alerts: request alerts, claim and finish, test mode only
-- ---------------------------------------------------------------------------
alter table public.staff_alerts drop constraint staff_alerts_kind_check;
alter table public.staff_alerts drop constraint staff_alerts_status_check;
alter table public.staff_alerts
  alter column alert_day drop not null,
  add column company_id uuid references public.companies (id) on delete restrict,
  add column request_id uuid references public.requests (id) on delete restrict,
  add column mode text not null default 'test',
  add column claim_token uuid,
  add column claimed_at timestamptz,
  add column finished_at timestamptz,
  add column error text check (error is null or length(error) <= 300),
  add constraint staff_alerts_kind_check check (kind in ('daily_cap_reached', 'request_created')),
  add constraint staff_alerts_status_check check (status in ('saved', 'sending', 'sent', 'failed')),
  add constraint staff_alerts_mode_check check (mode = 'test'),
  -- A cap alert is one per day (the existing unique key on kind and day);
  -- a request alert is one per request, ever.
  add constraint staff_alerts_shape check (
    (kind = 'daily_cap_reached' and alert_day is not null and request_id is null)
    or (kind = 'request_created' and request_id is not null and alert_day is null)
  ),
  add constraint staff_alerts_request_once unique (request_id);
create index staff_alerts_status_idx on public.staff_alerts (status, id);

-- The cap alert is saved by open_contact and add_to_campaign. Remember which
-- company's open hit the cap, so that company's server can send the alert.
-- Staff opening for a customer have no company: staff send those.
create function private.staff_alert_company()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.company_id is null and new.kind = 'daily_cap_reached' then
    new.company_id := (select p.company_id from public.profiles p where p.user_id = (select auth.uid()));
  end if;
  return new;
end;
$$;
revoke all on function private.staff_alert_company() from public, anon, authenticated, service_role;
create trigger staff_alerts_company
  before insert on public.staff_alerts
  for each row execute function private.staff_alert_company();

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function private.require_staff()
returns public.profiles
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_me public.profiles;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found or v_me.staff_role is null then
    raise exception 'Only Harbor staff can do this.' using errcode = '42501';
  end if;
  return v_me;
end;
$$;

-- The request, if the caller may act on it. Staff: any request. Members:
-- their own company's, and only with one of p_roles. Another company's
-- request is "not found", so its existence is not given away.
create function private.request_access(p_request_id uuid, p_roles public.company_role[], p_lock boolean)
returns public.requests
language plpgsql
volatile
security invoker
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_r public.requests;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found then
    raise exception 'Sign in with a company or staff account.' using errcode = '42501';
  end if;
  if p_lock then
    select * into v_r from public.requests r where r.id = p_request_id for update;
  else
    select * into v_r from public.requests r where r.id = p_request_id;
  end if;
  if not found or (v_me.staff_role is null and v_r.company_id is distinct from v_me.company_id) then
    raise exception 'Request not found.' using errcode = 'P0002';
  end if;
  if v_me.staff_role is null and not (v_me.company_role = any (p_roles)) then
    raise exception 'Your role can view requests but not change them.' using errcode = '42501';
  end if;
  return v_r;
end;
$$;

-- Trimmed text that must not be empty and has a limit. p_what is "the role
-- to hire", "a message" and so on; the messages say what to do.
create function private.request_text(p_text text, p_what text, p_max integer)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v text := btrim(coalesce(p_text, ''));
begin
  if v = '' then
    raise exception 'Write %.', p_what using errcode = '22023';
  end if;
  if length(v) > p_max then
    raise exception 'Too long: % can be at most % characters.', p_what, to_char(p_max, 'FM9,999') using errcode = '22023';
  end if;
  return v;
end;
$$;

revoke all on function private.require_staff(), private.request_access(uuid, public.company_role[], boolean),
                       private.request_text(text, text, integer)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Send a request
-- ---------------------------------------------------------------------------
create function public.create_request(
  p_role_title text,
  p_location text,
  p_headcount integer,
  p_notes text,
  p_company_id uuid default null
)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_company uuid := private.acting_company(p_company_id, '{owner,admin,recruiter}'::public.company_role[]);
  v_me public.profiles;
  v_name text;
  v_role text := private.request_text(p_role_title, 'the role to hire', 200);
  v_location text := private.request_text(p_location, 'the location', 200);
  v_notes text := btrim(coalesce(p_notes, ''));
  v_id uuid;
begin
  if p_headcount is null or p_headcount < 1 or p_headcount > 100 then
    raise exception 'How many people: a whole number from 1 to 100.' using errcode = '22023';
  end if;
  if length(v_notes) > 5000 then
    raise exception 'Notes can be at most 5,000 characters.' using errcode = '22023';
  end if;
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  v_name := coalesce(v_me.full_name, v_me.email);

  insert into public.requests (company_id, role_title, location, headcount, notes, created_by, created_by_name, created_by_staff)
  values (v_company, v_role, v_location, p_headcount, v_notes, v_me.user_id, v_name, v_me.staff_role is not null)
  returning id into v_id;

  insert into public.request_updates (request_id, company_id, kind, actor_id, actor_name, actor_is_staff)
  values (v_id, v_company, 'created', v_me.user_id, v_name, v_me.staff_role is not null);

  perform private.write_activity_log(v_company, 'request.created',
    jsonb_build_object('request_id', v_id, 'role_title', v_role, 'location', v_location, 'headcount', p_headcount), true);

  -- One alert per request, ever (unique request_id). Sent by the connector.
  insert into public.staff_alerts (kind, request_id, company_id, details)
  values ('request_created', v_id, v_company,
          jsonb_build_object('request_id', v_id, 'company_name', (select c.name from public.companies c where c.id = v_company),
                             'role_title', v_role, 'location', v_location, 'headcount', p_headcount));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Take a request: only one staff member gets it
-- ---------------------------------------------------------------------------
create function public.assign_request_to_me(p_request_id uuid)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me public.profiles := private.require_staff();
  v_name text := coalesce(v_me.full_name, v_me.email);
  v_r public.requests;
begin
  -- Two staff at once: the second waits for the first, then finds it taken.
  update public.requests r
     set assigned_to = v_me.user_id, assigned_name = v_name, assigned_at = now(), updated_at = now()
   where r.id = p_request_id and r.assigned_to is null and r.status <> 'done'
  returning * into v_r;

  if found then
    insert into public.request_updates (request_id, company_id, kind, actor_id, actor_name, actor_is_staff)
    values (v_r.id, v_r.company_id, 'assigned', v_me.user_id, v_name, true);
    perform private.write_activity_log(v_r.company_id, 'request.assigned',
      jsonb_build_object('request_id', v_r.id, 'role_title', v_r.role_title, 'assigned_name', v_name), true);
    return 'assigned';
  end if;

  select * into v_r from public.requests r where r.id = p_request_id;
  if not found then
    raise exception 'Request not found.' using errcode = 'P0002';
  end if;
  if v_r.assigned_to = v_me.user_id then
    return 'already_yours';
  end if;
  raise exception '% already took this request.', v_r.assigned_name using errcode = 'P0001';
end;
$$;

-- ---------------------------------------------------------------------------
-- Move a request: In progress, Waiting on customer, Done (final)
-- ---------------------------------------------------------------------------
create function public.set_request_status(p_request_id uuid, p_status text)
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me public.profiles := private.require_staff();
  v_name text := coalesce(v_me.full_name, v_me.email);
  v_r public.requests;
begin
  if p_status = 'new' then
    raise exception 'A request cannot go back to New.' using errcode = '22023';
  end if;
  if p_status is null or p_status not in ('in_progress', 'waiting_on_customer', 'done') then
    raise exception 'Pick In progress, Waiting on customer or Done.' using errcode = '22023';
  end if;

  select * into v_r from public.requests r where r.id = p_request_id for update;
  if not found then
    raise exception 'Request not found.' using errcode = 'P0002';
  end if;
  if v_r.status = 'done' then
    raise exception 'This request is done. It cannot change any more.' using errcode = 'P0001';
  end if;
  if v_r.assigned_to is null then
    raise exception 'Take this request first.' using errcode = 'P0001';
  end if;
  if v_r.assigned_to <> v_me.user_id and v_me.staff_role <> 'staff_admin' then
    raise exception '% is working on this request.', v_r.assigned_name using errcode = 'P0001';
  end if;
  if v_r.status::text = p_status then
    return p_status;
  end if;

  update public.requests set status = p_status::public.request_status, updated_at = now() where id = v_r.id;
  insert into public.request_updates (request_id, company_id, kind, from_status, to_status, actor_id, actor_name, actor_is_staff)
  values (v_r.id, v_r.company_id, 'status_changed', v_r.status, p_status::public.request_status, v_me.user_id, v_name, true);
  perform private.write_activity_log(v_r.company_id, 'request.status_changed',
    jsonb_build_object('request_id', v_r.id, 'role_title', v_r.role_title, 'old', v_r.status, 'new', p_status), true);
  return p_status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Messages (both sides) and internal notes (staff only)
-- ---------------------------------------------------------------------------
create function public.post_request_message(p_request_id uuid, p_body text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_r public.requests := private.request_access(p_request_id, '{owner,admin,recruiter}'::public.company_role[], true);
  v_body text := private.request_text(p_body, 'a message', 5000);
  v_me public.profiles;
  v_id uuid;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  insert into public.request_updates (request_id, company_id, kind, body, actor_id, actor_name, actor_is_staff)
  values (v_r.id, v_r.company_id, 'message', v_body, v_me.user_id, coalesce(v_me.full_name, v_me.email), v_me.staff_role is not null)
  returning id into v_id;
  update public.requests set updated_at = now() where id = v_r.id;
  perform private.write_activity_log(v_r.company_id, 'request.message',
    jsonb_build_object('request_id', v_r.id, 'role_title', v_r.role_title), true);
  return v_id;
end;
$$;

create function public.add_request_note(p_request_id uuid, p_body text)
returns uuid
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_me public.profiles := private.require_staff();
  v_r public.requests := private.request_access(p_request_id, '{}'::public.company_role[], false);
  v_body text := private.request_text(p_body, 'a note', 5000);
  v_id uuid;
begin
  insert into public.request_internal_notes (request_id, company_id, body, author_id, author_name)
  values (v_r.id, v_r.company_id, v_body, v_me.user_id, coalesce(v_me.full_name, v_me.email))
  returning id into v_id;
  -- Staff only, and without the note itself. The request is not touched.
  perform private.write_activity_log(v_r.company_id, 'request.internal_note',
    jsonb_build_object('request_id', v_r.id, 'role_title', v_r.role_title), false);
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sending staff alerts through the connector
-- ---------------------------------------------------------------------------
create function public.claim_staff_alerts(p_limit integer default 20)
returns table (alert_id bigint, claim_token uuid, kind text, mode text)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_me public.profiles;
  v_ids bigint[];
  v_row record;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found or (v_me.staff_role is null and (v_me.company_role is null or v_me.company_role = 'hiring_manager')) then
    raise exception 'Your role cannot send staff alerts.' using errcode = '42501';
  end if;

  -- Claimed long ago and never confirmed: it may have gone out, so it is
  -- never sent again.
  update public.staff_alerts a
     set status = 'failed', finished_at = now(),
         error = 'Interrupted before it was confirmed. Not sent again, so staff are alerted at most once.'
   where a.status = 'sending' and a.claimed_at < now() - interval '5 minutes';

  -- Pick and lock first, then claim exactly those (see 20261214090000).
  select coalesce(array_agg(s.id order by s.id), '{}')
    into v_ids
    from (select a.id from public.staff_alerts a
           where a.status = 'saved'
             and (v_me.staff_role is not null or a.company_id = v_me.company_id)
           order by a.id
           limit greatest(coalesce(p_limit, 20), 1)
           for update skip locked) s;

  for v_row in
    update public.staff_alerts a
       set status = 'sending', claim_token = gen_random_uuid(), claimed_at = now()
     where a.id = any (v_ids) and a.status = 'saved'
    returning a.id, a.claim_token, a.kind, a.mode
  loop
    alert_id := v_row.id;
    claim_token := v_row.claim_token;
    kind := v_row.kind;
    mode := v_row.mode;
    return next;
  end loop;
end;
$$;

create function public.finish_staff_alert(p_alert_id bigint, p_claim_token uuid, p_ok boolean, p_error text)
returns void
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_a public.staff_alerts;
begin
  select * into v_a from public.staff_alerts a where a.id = p_alert_id for update;
  if not found or v_a.status <> 'sending' or v_a.claim_token is distinct from p_claim_token then
    raise exception 'This alert was already finished, or the claim is not valid.' using errcode = 'P0001';
  end if;
  update public.staff_alerts
     set status = case when p_ok then 'sent' else 'failed' end,
         error = case when p_ok then null else left(coalesce(nullif(btrim(p_error), ''), 'The staff alert connector failed.'), 300) end,
         finished_at = now()
   where id = v_a.id;
  -- Staff only. The mode says it was test mode: nothing was delivered.
  perform private.write_activity_log(v_a.company_id, case when p_ok then 'staff_alert.sent' else 'staff_alert.failed' end,
    jsonb_build_object('alert_id', v_a.id, 'kind', v_a.kind, 'mode', v_a.mode, 'request_id', v_a.request_id,
                       'error', case when p_ok then null else left(p_error, 300) end), false);
end;
$$;

revoke all on function public.create_request(text, text, integer, text, uuid), public.assign_request_to_me(uuid),
                       public.set_request_status(uuid, text), public.post_request_message(uuid, text),
                       public.add_request_note(uuid, text), public.claim_staff_alerts(integer),
                       public.finish_staff_alert(bigint, uuid, boolean, text)
  from public, anon, authenticated, service_role;
grant execute on function public.create_request(text, text, integer, text, uuid), public.assign_request_to_me(uuid),
                          public.set_request_status(uuid, text), public.post_request_message(uuid, text),
                          public.add_request_note(uuid, text), public.claim_staff_alerts(integer),
                          public.finish_staff_alert(bigint, uuid, boolean, text)
  to authenticated;
