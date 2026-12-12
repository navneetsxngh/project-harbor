-- Core schema: companies, profiles, people, private contacts, contact opens,
-- settings, the activity log, and the helper functions row-level security uses.
--
-- Schemas
--   public   tables the app reads. Row-level security on every table.
--   rls      helper functions used by the security rules. Not exposed by the API.
--   private  contact details and privileged functions. No client role and not
--            service_role can use it.
--
-- Nothing is granted to anon. authenticated and service_role get only the
-- privileges listed here.

-- ---------------------------------------------------------------------------
-- Schemas and default privileges
-- ---------------------------------------------------------------------------
create schema if not exists private;
revoke all on schema private from public, anon, authenticated, service_role;

create schema if not exists rls;
revoke all on schema rls from public, anon, authenticated, service_role;
grant usage on schema rls to authenticated;

-- New objects created by migrations are not reachable by the API roles until
-- a migration grants them on purpose.
alter default privileges for role postgres in schema public revoke all on tables from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated, service_role;
alter default privileges for role postgres in schema public revoke all on functions from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema rls revoke all on functions from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private revoke all on tables from public, anon, authenticated, service_role;
alter default privileges for role postgres in schema private revoke all on functions from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------
create type public.company_role as enum ('owner', 'admin', 'recruiter', 'hiring_manager');
create type public.staff_role as enum ('staff_admin', 'operator');

-- ---------------------------------------------------------------------------
-- Companies: one per business email domain (rule 6.7)
-- ---------------------------------------------------------------------------
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 200),
  domain text not null unique
    check (domain = lower(domain)
           and domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Profiles: every signed-in user is a company member or staff, never both
-- ---------------------------------------------------------------------------
create table public.profiles (
  user_id uuid primary key references auth.users (id) on delete cascade,
  email text not null check (email = lower(email)),
  full_name text check (full_name is null or length(full_name) <= 200),
  company_id uuid references public.companies (id) on delete restrict,
  company_role public.company_role,
  staff_role public.staff_role,
  created_at timestamptz not null default now(),
  constraint profiles_member_xor_staff check (
    (company_id is not null and company_role is not null and staff_role is null)
    or (company_id is null and company_role is null and staff_role is not null)
  )
);
create index profiles_company_id_idx on public.profiles (company_id);

-- ---------------------------------------------------------------------------
-- People: safe columns only. Email and phone live in private.contacts.
-- ---------------------------------------------------------------------------
create table public.people (
  id uuid primary key default gen_random_uuid(),
  person_key text not null unique,           -- stable key from name + domain
  first_name text not null,
  last_name text not null,
  title text,
  company_name text,
  company_domain text,
  city text,
  state text,
  on_dnc boolean not null default false,
  has_email boolean not null default false,  -- people without an email never show in search
  source_updated_at timestamptz,
  created_at timestamptz not null default now()
);

create table private.contacts (
  person_id uuid primary key references public.people (id) on delete cascade,
  email text check (email is null or email = lower(email)),
  direct_phone text,                         -- only numbers that are never mobile or untyped
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Contact opens: one row per company and person, ever (section 5)
-- ---------------------------------------------------------------------------
create table public.contact_opens (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies (id) on delete restrict,
  person_id uuid not null references public.people (id) on delete restrict,
  opened_by uuid references public.profiles (user_id) on delete set null,
  opened_at timestamptz not null default now(),
  constraint contact_opens_once_per_company unique (company_id, person_id)
);
create index contact_opens_person_id_idx on public.contact_opens (person_id);
create index contact_opens_opened_by_idx on public.contact_opens (opened_by);
create index contact_opens_opened_at_idx on public.contact_opens (opened_at);

-- ---------------------------------------------------------------------------
-- Settings: one typed row. Prices, limits and the cap are read from here.
-- ---------------------------------------------------------------------------
create table public.settings (
  id boolean primary key default true check (id),
  plan_price_cents integer not null check (plan_price_cents > 0),
  included_records integer not null check (included_records > 0),
  extra_record_price_cents integer not null check (extra_record_price_cents > 0),
  daily_open_cap integer not null check (daily_open_cap > 0)
  -- History of changes lives in the activity log (see settings_log_change).
);

insert into public.settings (plan_price_cents, included_records, extra_record_price_cents, daily_open_cap)
values (90000, 50, 200, 200);

-- ---------------------------------------------------------------------------
-- Activity log: append-only (F8)
-- actor_id has no foreign key on purpose: a cascade would have to update or
-- delete log rows, which the trigger refuses.
-- ---------------------------------------------------------------------------
create table public.activity_log (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  company_id uuid references public.companies (id) on delete restrict,
  actor_id uuid,
  actor_is_staff boolean not null,
  actor_name text,
  action text not null check (length(action) between 1 and 100),
  details jsonb not null default '{}'::jsonb,
  customer_visible boolean not null default true
);
create index activity_log_company_id_created_at_idx on public.activity_log (company_id, created_at desc);

create function private.refuse_activity_log_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'activity_log is append-only' using errcode = 'P0001';
end;
$$;
revoke all on function private.refuse_activity_log_change() from public, anon, authenticated, service_role;

create trigger activity_log_no_update_delete
  before update or delete on public.activity_log
  for each row execute function private.refuse_activity_log_change();

create trigger activity_log_no_truncate
  before truncate on public.activity_log
  for each statement execute function private.refuse_activity_log_change();

-- The one place log rows are written. The actor comes from the signed login
-- token; with no signed-in user (a change made straight in the database) the
-- actor is recorded as "database". SECURITY INVOKER on purpose: only callers
-- that may already insert into the log (privileged functions owned by the
-- table owner) can use it. No app role can execute it.
create function private.write_activity_log(
  p_company_id uuid,
  p_action text,
  p_details jsonb,
  p_customer_visible boolean
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_actor uuid := (select auth.uid());
  v_name text;
  v_is_staff boolean;
begin
  if v_actor is null then
    v_name := 'database';
  else
    select coalesce(p.full_name, p.email), p.staff_role is not null
      into v_name, v_is_staff
      from public.profiles p
     where p.user_id = v_actor;
  end if;

  insert into public.activity_log (company_id, actor_id, actor_is_staff, actor_name, action, details, customer_visible)
  values (p_company_id, v_actor, coalesce(v_is_staff, false), v_name, p_action, coalesce(p_details, '{}'::jsonb), p_customer_visible);
end;
$$;
revoke all on function private.write_activity_log(uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Helper functions for the security rules
-- SECURITY DEFINER so they can read profiles without running into the
-- profiles rules themselves. Each one looks only at the caller's own row,
-- found from auth.uid(), which comes from the signed login token.
-- ---------------------------------------------------------------------------
create function rls.current_company_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select p.company_id from public.profiles p where p.user_id = (select auth.uid());
$$;

create function rls.has_company_role(p_roles public.company_role[])
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.company_role = any (p_roles)
  );
$$;

create function rls.is_staff()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.staff_role is not null
  );
$$;

create function rls.is_staff_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    where p.user_id = (select auth.uid()) and p.staff_role = 'staff_admin'
  );
$$;

revoke all on function rls.current_company_id() from public, anon, service_role;
revoke all on function rls.has_company_role(public.company_role[]) from public, anon, service_role;
revoke all on function rls.is_staff() from public, anon, service_role;
revoke all on function rls.is_staff_admin() from public, anon, service_role;
grant execute on function rls.current_company_id() to authenticated;
grant execute on function rls.has_company_role(public.company_role[]) to authenticated;
grant execute on function rls.is_staff() to authenticated;
grant execute on function rls.is_staff_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Change logging, done in the database so no app path can skip it
-- ---------------------------------------------------------------------------

-- Settings: log every changed value, old and new. Staff only (not customer visible).
create function private.log_settings_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_before jsonb := to_jsonb(old) - 'id';
  v_after jsonb := to_jsonb(new) - 'id';
  v_old jsonb := '{}'::jsonb;
  v_new jsonb := '{}'::jsonb;
  k text;
begin
  for k in select jsonb_object_keys(v_after) loop
    if (v_before -> k) is distinct from (v_after -> k) then
      v_old := v_old || jsonb_build_object(k, v_before -> k);
      v_new := v_new || jsonb_build_object(k, v_after -> k);
    end if;
  end loop;

  if v_new <> '{}'::jsonb then
    perform private.write_activity_log(null, 'settings.updated', jsonb_build_object('old', v_old, 'new', v_new), false);
  end if;
  return null;
end;
$$;
revoke all on function private.log_settings_change() from public, anon, authenticated, service_role;

create trigger settings_log_change
  after update on public.settings
  for each row execute function private.log_settings_change();

-- Company name: visible to the customer, so they see who renamed it (staff or member).
create function private.log_company_rename()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.write_activity_log(
    new.id,
    'company.renamed',
    jsonb_build_object('old', jsonb_build_object('name', old.name), 'new', jsonb_build_object('name', new.name)),
    true
  );
  return null;
end;
$$;
revoke all on function private.log_company_rename() from public, anon, authenticated, service_role;

create trigger companies_log_rename
  after update of name on public.companies
  for each row when (old.name is distinct from new.name)
  execute function private.log_company_rename();

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------
alter table public.companies enable row level security;
alter table public.profiles enable row level security;
alter table public.people enable row level security;
alter table private.contacts enable row level security;   -- no policies: nobody but the owner
alter table public.contact_opens enable row level security;
alter table public.settings enable row level security;
alter table public.activity_log enable row level security;

-- companies: members see their own company, staff see all.
-- Owner and Admin may rename their own company.
create policy companies_select on public.companies
  for select to authenticated
  using (id = (select rls.current_company_id()) or (select rls.is_staff()));

create policy companies_update on public.companies
  for update to authenticated
  using (id = (select rls.current_company_id())
         and (select rls.has_company_role('{owner,admin}'::public.company_role[])))
  with check (id = (select rls.current_company_id())
              and (select rls.has_company_role('{owner,admin}'::public.company_role[])));

-- profiles: yourself, your own company's members, or everyone if staff.
-- Customers never see staff profiles (their company_id is null).
create policy profiles_select on public.profiles
  for select to authenticated
  using (user_id = (select auth.uid())
         or company_id = (select rls.current_company_id())
         or (select rls.is_staff()));

create policy profiles_update_self on public.profiles
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- people: Owner, Admin and Recruiter can search people who have an email.
-- Hiring managers cannot search. Staff see everyone.
create policy people_select on public.people
  for select to authenticated
  using ((select rls.is_staff())
         or (has_email and (select rls.has_company_role('{owner,admin,recruiter}'::public.company_role[]))));

-- contact_opens: Owner, Admin and Recruiter see their own company's opens. Staff see all.
create policy contact_opens_select on public.contact_opens
  for select to authenticated
  using ((select rls.is_staff())
         or (company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin,recruiter}'::public.company_role[]))));

-- settings: everyone signed in can read; only a Staff admin can change.
create policy settings_select on public.settings
  for select to authenticated
  using (true);

create policy settings_update on public.settings
  for update to authenticated
  using ((select rls.is_staff_admin()))
  with check ((select rls.is_staff_admin()));

-- activity_log: staff see everything; Owner and Admin see their own company's
-- customer-visible rows.
create policy activity_log_select on public.activity_log
  for select to authenticated
  using ((select rls.is_staff())
         or (customer_visible
             and company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin}'::public.company_role[]))));

-- ---------------------------------------------------------------------------
-- Table privileges: start from nothing, grant only what is needed
-- ---------------------------------------------------------------------------
revoke all on public.companies, public.profiles, public.people, public.contact_opens,
              public.settings, public.activity_log
  from public, anon, authenticated, service_role;
revoke all on private.contacts from public, anon, authenticated, service_role;

grant select on public.companies, public.profiles, public.contact_opens,
                public.settings, public.activity_log
  to authenticated, service_role;

-- people: only the columns search needs. person_key and company_domain stay
-- unreadable: emails are first.last@domain, so they would give the email away.
-- A column added later is unreadable until a migration grants it.
grant select (id, first_name, last_name, title, company_name, city, state, on_dnc, has_email)
  on public.people to authenticated, service_role;

grant update (name) on public.companies to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant update (plan_price_cents, included_records, extra_record_price_cents, daily_open_cap)
  on public.settings to authenticated;
