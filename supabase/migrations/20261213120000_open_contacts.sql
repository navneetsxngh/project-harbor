-- Step 4: opening contacts, the daily cap and usage (F3, F4, section 5,
-- rules 6.1, 6.2, 6.5; DECISIONS.md "Opening contacts and the daily cap: how
-- it is built").
--
-- public.open_contact is the only way to read private.contacts.
--   1. Who: Owner, Admin and Recruiter open for their own company. Staff must
--      name a customer. Everyone else is refused (42501).
--   2. The person must exist and have an email (P0002), for staff too.
--   3. Already opened by this company: details returned, free. No plan or cap
--      check, no record, no log entry.
--   4. A new open needs an active plan ('no_plan' otherwise).
--   5. The day's lock row (US Central day) is taken, so new opens from every
--      company go one at a time. Under the lock: check "already opened" again,
--      count today's real rows in contact_opens and compare with the cap in
--      settings. At the cap: 'cap_reached', and one staff alert for the day.
--   6. Otherwise one record is written, the open is logged (no email or phone
--      in the log), and the details are returned.
-- Refusals with a status (no_plan, cap_reached) return normally instead of
-- raising, so the staff alert is kept. They write no record.
--
-- public.company_usage gives the usage page numbers, counted from the same
-- contact_opens rows, with prices and limits from settings.

-- ---------------------------------------------------------------------------
-- Plan status: only what step 4 needs. Step 5 adds starting, paying and
-- cancelling. Customers cannot change it (no column grant).
-- ---------------------------------------------------------------------------
create type public.plan_status as enum ('none', 'active');
alter table public.companies add column plan_status public.plan_status not null default 'none';

create function private.log_plan_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.write_activity_log(
    new.id,
    'plan.status_changed',
    jsonb_build_object('old', jsonb_build_object('plan_status', old.plan_status),
                       'new', jsonb_build_object('plan_status', new.plan_status)),
    true
  );
  return null;
end;
$$;
revoke all on function private.log_plan_change() from public, anon, authenticated, service_role;

create trigger companies_log_plan_change
  after update of plan_status on public.companies
  for each row when (old.plan_status is distinct from new.plan_status)
  execute function private.log_plan_change();

-- ---------------------------------------------------------------------------
-- The daily lock: one row per US Central day. Only open_contact touches it.
-- ---------------------------------------------------------------------------
create table private.daily_open_lock (
  day date primary key,
  created_at timestamptz not null default now()
);
alter table private.daily_open_lock enable row level security;   -- no policies: nobody but the owner
revoke all on private.daily_open_lock from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Staff alerts. Saved here; sending them through the staff alert connector is
-- step 7, so status is only 'saved' for now. Staff can read them. Customers
-- and service_role cannot. Nobody changes them from the app.
-- ---------------------------------------------------------------------------
create table public.staff_alerts (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('daily_cap_reached')),
  alert_day date not null,
  details jsonb not null default '{}'::jsonb,
  status text not null default 'saved' check (status in ('saved')),
  created_at timestamptz not null default now(),
  constraint staff_alerts_once_per_day unique (kind, alert_day)
);
alter table public.staff_alerts enable row level security;

create policy staff_alerts_select on public.staff_alerts
  for select to authenticated
  using ((select rls.is_staff()));

revoke all on public.staff_alerts from public, anon, authenticated, service_role;
grant select on public.staff_alerts to authenticated;

-- ---------------------------------------------------------------------------
-- Time helpers: the day and the month follow US Central time.
-- ---------------------------------------------------------------------------
create function private.central_day(p_at timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select (p_at at time zone 'America/Chicago')::date;
$$;

-- New opens on one US Central day, every company together.
create function private.opens_on_day(p_day date)
returns integer
language sql
stable
set search_path = ''
as $$
  select count(*)::int
    from public.contact_opens o
   where o.opened_at >= (p_day::timestamp at time zone 'America/Chicago')
     and o.opened_at < ((p_day + 1)::timestamp at time zone 'America/Chicago');
$$;

-- Usage for one company in the US Central month that contains p_at.
create function private.usage_at(p_company_id uuid, p_at timestamptz)
returns table (
  month_start date,
  used integer,
  included integer,
  records_left integer,
  extra_records integer,
  extra_record_price_cents integer,
  extra_charges_cents integer,
  plan_status public.plan_status
)
language sql
stable
set search_path = ''
as $$
  with m as (
    select date_trunc('month', p_at at time zone 'America/Chicago')::date as first_day
  ),
  u as (
    select m.first_day,
           (select count(*)::int
              from public.contact_opens o
             where o.company_id = p_company_id
               and o.opened_at >= (m.first_day::timestamp at time zone 'America/Chicago')
               and o.opened_at < ((m.first_day + interval '1 month')::timestamp at time zone 'America/Chicago')) as n
      from m
  )
  select u.first_day,
         u.n,
         s.included_records,
         greatest(s.included_records - u.n, 0),
         greatest(u.n - s.included_records, 0),
         s.extra_record_price_cents,
         greatest(u.n - s.included_records, 0) * s.extra_record_price_cents,
         c.plan_status
    from u
   cross join public.settings s
    join public.companies c on c.id = p_company_id;
$$;

revoke all on function private.central_day(timestamptz), private.opens_on_day(date),
  private.usage_at(uuid, timestamptz)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Which company the caller acts for. Members: their own (a different id is
-- refused). Staff: the customer they name, which must exist. Everyone else
-- is refused. p_roles are the company roles allowed.
-- ---------------------------------------------------------------------------
create function private.acting_company(p_company_id uuid, p_roles public.company_role[])
returns uuid
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare
  v_profile public.profiles;
begin
  select * into v_profile from public.profiles p where p.user_id = (select auth.uid());
  if not found then
    raise exception 'Sign in with a company or staff account.' using errcode = '42501';
  end if;

  if v_profile.staff_role is not null then
    if p_company_id is null then
      raise exception 'Pick a customer first.' using errcode = '22023';
    end if;
    if not exists (select 1 from public.companies c where c.id = p_company_id) then
      raise exception 'That customer does not exist.' using errcode = '22023';
    end if;
    return p_company_id;
  end if;

  if not (v_profile.company_role = any (p_roles)) then
    raise exception 'Your role cannot do this.' using errcode = '42501';
  end if;
  if p_company_id is not null and p_company_id <> v_profile.company_id then
    raise exception 'You can only act for your own company.' using errcode = '42501';
  end if;
  return v_profile.company_id;
end;
$$;
revoke all on function private.acting_company(uuid, public.company_role[]) from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Open a contact
-- ---------------------------------------------------------------------------
create function public.open_contact(p_person_id uuid, p_company_id uuid default null)
returns table (
  status text,
  person_id uuid,
  email text,
  direct_phone text,
  on_dnc boolean,
  new_open boolean
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_company uuid;
  v_person public.people;
  v_day date := private.central_day(now());
  v_cap integer;
  v_today integer;
  v_inserted integer;
begin
  v_company := private.acting_company(p_company_id, '{owner,admin,recruiter}'::public.company_role[]);

  select * into v_person from public.people p where p.id = p_person_id and p.has_email;
  if not found then
    raise exception 'No person with an email has that id.' using errcode = 'P0002';
  end if;

  -- Already opened by this company: free, always allowed.
  if exists (select 1 from public.contact_opens o where o.company_id = v_company and o.person_id = v_person.id) then
    return query
      select 'already_opened'::text, v_person.id, c.email, c.direct_phone, v_person.on_dnc, false
        from private.contacts c where c.person_id = v_person.id;
    return;
  end if;

  if (select c.plan_status from public.companies c where c.id = v_company) <> 'active' then
    return query select 'no_plan'::text, v_person.id, null::text, null::text, v_person.on_dnc, false;
    return;
  end if;

  -- One new open at a time across every company, for this Central day.
  insert into private.daily_open_lock (day) values (v_day) on conflict do nothing;
  perform 1 from private.daily_open_lock l where l.day = v_day for update;

  -- Someone in this company may have opened the same person while we waited.
  if exists (select 1 from public.contact_opens o where o.company_id = v_company and o.person_id = v_person.id) then
    return query
      select 'already_opened'::text, v_person.id, c.email, c.direct_phone, v_person.on_dnc, false
        from private.contacts c where c.person_id = v_person.id;
    return;
  end if;

  -- The plan may have changed while we waited.
  if (select c.plan_status from public.companies c where c.id = v_company) <> 'active' then
    return query select 'no_plan'::text, v_person.id, null::text, null::text, v_person.on_dnc, false;
    return;
  end if;

  select s.daily_open_cap into v_cap from public.settings s;
  v_today := private.opens_on_day(v_day);

  if v_today >= v_cap then
    insert into public.staff_alerts (kind, alert_day, details)
    values ('daily_cap_reached', v_day, jsonb_build_object('cap', v_cap, 'opened_today', v_today))
    on conflict (kind, alert_day) do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted > 0 then
      perform private.write_activity_log(null, 'daily_cap.reached',
        jsonb_build_object('day', v_day, 'cap', v_cap, 'opened_today', v_today), false);
    end if;
    return query select 'cap_reached'::text, v_person.id, null::text, null::text, v_person.on_dnc, false;
    return;
  end if;

  -- The unique key is the last guard: a duplicate is never a second record.
  insert into public.contact_opens (company_id, person_id, opened_by, opened_at)
  values (v_company, v_person.id, (select auth.uid()), now())
  on conflict (company_id, person_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return query
      select 'already_opened'::text, v_person.id, c.email, c.direct_phone, v_person.on_dnc, false
        from private.contacts c where c.person_id = v_person.id;
    return;
  end if;

  -- Who, for which company, and whom. Never the email or the phone number.
  perform private.write_activity_log(
    v_company,
    'contact.opened',
    jsonb_build_object(
      'person_id', v_person.id,
      'name', concat_ws(' ', v_person.first_name, v_person.last_name),
      'title', v_person.title,
      'company_name', v_person.company_name
    ),
    true
  );

  return query
    select 'opened'::text, v_person.id, c.email, c.direct_phone, v_person.on_dnc, true
      from private.contacts c where c.person_id = v_person.id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Usage for the usage page: Owner and Admin for their own company, staff for
-- a named customer.
-- ---------------------------------------------------------------------------
create function public.company_usage(p_company_id uuid default null)
returns table (
  month_start date,
  used integer,
  included integer,
  records_left integer,
  extra_records integer,
  extra_record_price_cents integer,
  extra_charges_cents integer,
  plan_status public.plan_status
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_company uuid;
begin
  v_company := private.acting_company(p_company_id, '{owner,admin}'::public.company_role[]);
  return query select * from private.usage_at(v_company, now());
end;
$$;

revoke all on function public.open_contact(uuid, uuid) from public, anon, authenticated, service_role;
revoke all on function public.company_usage(uuid) from public, anon, authenticated, service_role;
grant execute on function public.open_contact(uuid, uuid) to authenticated;
grant execute on function public.company_usage(uuid) to authenticated;
