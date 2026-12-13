-- Step 6: campaigns and the email connector (F5, section 5, rules 6.1, 6.2,
-- 6.4, 6.6; DECISIONS.md "Campaigns: how it is built").
--
-- Connectors
--   connector_settings holds each connector's mode. Only 'test' can be
--   stored; set_connector_mode refuses live with the reason. Every outgoing
--   email is a row in email_outbox and saves the mode it ran in.
--
-- Campaigns
--   create_campaign        Owner, Admin, Recruiter for their company; staff for
--                          a named customer.
--   preview_campaign_add   How many records adding these people would use.
--   add_to_campaign        Opens the people the company has not opened yet,
--                          under the same daily lock as open_contact. If that
--                          would pass the cap, needs a plan the company does
--                          not have, or uses more records than the customer
--                          confirmed, nobody is added or opened. Do-not-contact
--                          people go in as Blocked and are never opened.
--   save_campaign_email    Subject and body, while the campaign is a draft.
--   start_campaign_send    Draft -> sending, once. Checks do-not-contact again,
--                          and writes one outbox row per sendable recipient
--                          (unique per recipient, ever). A retry marks emails
--                          claimed before a crash as Failed, never sends them
--                          again, and goes on with the rest.
--   claim_campaign_emails  Checks do-not-contact again, then takes queued rows
--                          for sending with a one-time claim token.
--   finish_email           The connector's answer for one claimed row, once.
--                          The campaign is sent when no row is left.
--   send_invite_email      An invite email, through the same outbox, once.
--
-- The app's email connector (src/lib/connectors/email.ts) delivers claimed
-- rows. In test mode it sends nothing. It never receives an address: the
-- outbox can be read by staff only, and the claim returns the row id, mode and
-- token. Customers see their campaigns and recipients, never the outbox.

-- ---------------------------------------------------------------------------
-- Connector settings
-- ---------------------------------------------------------------------------
create table public.connector_settings (
  name text primary key check (name in ('email', 'payments', 'job_board', 'staff_alerts')),
  mode text not null default 'test' check (mode = 'test')
);
insert into public.connector_settings (name) values ('email'), ('payments'), ('job_board'), ('staff_alerts');

alter table public.connector_settings enable row level security;
create policy connector_settings_select on public.connector_settings
  for select to authenticated using ((select rls.is_staff()));
revoke all on public.connector_settings from public, anon, authenticated, service_role;
grant select on public.connector_settings to authenticated;

create function private.connector_mode(p_name text)
returns text
language sql
stable
set search_path = ''
as $$
  select coalesce((select s.mode from public.connector_settings s where s.name = p_name), 'test');
$$;
revoke all on function private.connector_mode(text) from public, anon, authenticated, service_role;

create function public.set_connector_mode(p_name text, p_mode text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not coalesce((select rls.is_staff_admin()), false) then
    raise exception 'Only a Staff admin can change connector modes.' using errcode = '42501';
  end if;
  if not exists (select 1 from public.connector_settings s where s.name = p_name) then
    raise exception 'There is no connector called %.', coalesce(p_name, '') using errcode = '22023';
  end if;
  if p_mode = 'live' then
    raise exception 'Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.'
      using errcode = 'P0001';
  end if;
  if p_mode is distinct from 'test' then
    raise exception 'The only mode is test.' using errcode = '22023';
  end if;
  -- Test is the only mode there is, so there is nothing to change.
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------
create table public.campaigns (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  name text not null check (length(btrim(name)) between 1 and 200),
  subject text not null default '' check (length(subject) <= 200),
  body text not null default '' check (length(body) <= 20000),
  status text not null default 'draft' check (status in ('draft', 'sending', 'sent')),
  -- Test mode only: make one email fail on purpose, to see Failed safely.
  test_fail_one boolean not null default false,
  created_by uuid,
  created_at timestamptz not null default now(),
  send_started_at timestamptz,
  sent_at timestamptz
);
create index campaigns_company_id_created_at_idx on public.campaigns (company_id, created_at desc);

create table public.campaign_recipients (
  id bigint generated always as identity primary key,
  campaign_id uuid not null references public.campaigns (id) on delete restrict,
  company_id uuid not null references public.companies (id) on delete restrict,
  person_id uuid not null references public.people (id) on delete restrict,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'blocked')),
  reason text check (reason is null or length(reason) <= 300),
  mode text check (mode is null or mode = 'test'),
  added_by uuid,
  added_at timestamptz not null default now(),
  finished_at timestamptz,
  constraint campaign_recipients_once unique (campaign_id, person_id),
  constraint campaign_recipients_blocked_reason check (status <> 'blocked' or reason is not null)
);
create index campaign_recipients_person_id_idx on public.campaign_recipients (person_id);
create index campaign_recipients_company_id_idx on public.campaign_recipients (company_id);

create table public.email_outbox (
  id bigint generated always as identity primary key,
  kind text not null check (kind in ('campaign', 'invite')),
  company_id uuid references public.companies (id) on delete restrict,
  campaign_id uuid references public.campaigns (id) on delete restrict,
  recipient_id bigint unique references public.campaign_recipients (id) on delete restrict,
  invite_id uuid unique references public.invites (id) on delete restrict,
  to_email text not null,
  subject text not null,
  body text not null,
  mode text not null check (mode = 'test'),
  test_fail boolean not null default false,
  status text not null check (status in ('queued', 'sending', 'sent', 'failed', 'blocked')),
  claim_token uuid,
  claimed_at timestamptz,
  finished_at timestamptz,
  error text,
  created_at timestamptz not null default now(),
  constraint email_outbox_campaign_has_recipient check ((kind = 'campaign') = (recipient_id is not null))
);
create index email_outbox_campaign_id_status_idx on public.email_outbox (campaign_id, status);

alter table public.campaigns enable row level security;
alter table public.campaign_recipients enable row level security;
alter table public.email_outbox enable row level security;

-- Owner, Admin and Recruiter see their own company's campaigns; staff see all.
create policy campaigns_select on public.campaigns
  for select to authenticated
  using ((select rls.is_staff())
         or (company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin,recruiter}'::public.company_role[]))));

create policy campaign_recipients_select on public.campaign_recipients
  for select to authenticated
  using ((select rls.is_staff())
         or (company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin,recruiter}'::public.company_role[]))));

-- The outbox holds addresses: staff only.
create policy email_outbox_select on public.email_outbox
  for select to authenticated using ((select rls.is_staff()));

revoke all on public.campaigns, public.campaign_recipients, public.email_outbox from public, anon, authenticated, service_role;
grant select on public.campaigns, public.campaign_recipients, public.email_outbox to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- The campaign, if the caller may work on it: staff, or the Owner, an Admin
-- or a Recruiter of its company. Another company gets "not found".
create function private.campaign_access(p_campaign_id uuid, p_lock boolean)
returns public.campaigns
language plpgsql
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_c public.campaigns;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found then
    raise exception 'Sign in with a company or staff account.' using errcode = '42501';
  end if;
  if p_lock then
    select * into v_c from public.campaigns c where c.id = p_campaign_id for update;
  else
    select * into v_c from public.campaigns c where c.id = p_campaign_id;
  end if;
  if not found then
    raise exception 'Campaign not found.' using errcode = 'P0002';
  end if;
  if v_me.staff_role is not null then
    return v_c;
  end if;
  if v_me.company_id is distinct from v_c.company_id then
    raise exception 'Campaign not found.' using errcode = 'P0002';
  end if;
  if v_me.company_role not in ('owner', 'admin', 'recruiter') then
    raise exception 'Your role cannot work on campaigns.' using errcode = '42501';
  end if;
  return v_c;
end;
$$;

-- The distinct people picked; every one must exist and have an email.
create function private.campaign_people(p_person_ids uuid[])
returns uuid[]
language plpgsql
stable
set search_path = ''
as $$
declare
  v_ids uuid[] := array(select distinct x from unnest(coalesce(p_person_ids, '{}'::uuid[])) x where x is not null);
begin
  if cardinality(v_ids) = 0 then
    raise exception 'Pick at least one person.' using errcode = 'P0001';
  end if;
  if cardinality(v_ids) > 100 then
    raise exception 'Pick at most 100 people at a time.' using errcode = 'P0001';
  end if;
  if (select count(*) from public.people p where p.id = any (v_ids) and p.has_email) <> cardinality(v_ids) then
    raise exception 'Someone you picked cannot be added. They may have no email address.' using errcode = 'P0002';
  end if;
  return v_ids;
end;
$$;

-- Marks the campaign sent when no email is left to send, and logs the result.
create function private.finish_campaign(p_campaign_id uuid)
returns void
language plpgsql
set search_path = ''
as $$
declare
  v_c public.campaigns;
begin
  update public.campaigns c set status = 'sent', sent_at = now()
   where c.id = p_campaign_id and c.status = 'sending'
     and not exists (select 1 from public.email_outbox o where o.campaign_id = c.id and o.status in ('queued', 'sending'))
  returning * into v_c;
  if not found then
    return;
  end if;
  perform private.write_activity_log(v_c.company_id, 'campaign.sent',
    (select jsonb_build_object('campaign_id', v_c.id, 'name', v_c.name,
                               'sent', count(*) filter (where r.status = 'sent'),
                               'failed', count(*) filter (where r.status = 'failed'),
                               'blocked', count(*) filter (where r.status = 'blocked'),
                               'mode', private.connector_mode('email'))
       from public.campaign_recipients r where r.campaign_id = v_c.id),
    true);
end;
$$;

revoke all on function private.campaign_access(uuid, boolean), private.campaign_people(uuid[]),
  private.finish_campaign(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Creating and filling a campaign
-- ---------------------------------------------------------------------------
create function public.create_campaign(p_name text, p_company_id uuid default null)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_company uuid := private.acting_company(p_company_id, '{owner,admin,recruiter}'::public.company_role[]);
  v_id uuid;
begin
  if p_name is null or length(btrim(p_name)) not between 1 and 200 then
    raise exception 'Give the campaign a name (1 to 200 characters).' using errcode = 'P0001';
  end if;
  insert into public.campaigns (company_id, name, created_by)
  values (v_company, btrim(p_name), (select auth.uid()))
  returning id into v_id;
  perform private.write_activity_log(v_company, 'campaign.created',
    jsonb_build_object('campaign_id', v_id, 'name', btrim(p_name)), true);
  return v_id;
end;
$$;

create function public.save_campaign_email(p_campaign_id uuid, p_subject text, p_body text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns := private.campaign_access(p_campaign_id, true);
begin
  if v_c.status <> 'draft' then
    raise exception 'The email cannot be changed once sending starts.' using errcode = 'P0001';
  end if;
  if length(coalesce(p_subject, '')) > 200 or length(coalesce(p_body, '')) > 20000 then
    raise exception 'The subject can be 200 characters and the message 20,000.' using errcode = 'P0001';
  end if;
  update public.campaigns set subject = coalesce(p_subject, ''), body = coalesce(p_body, '') where id = v_c.id;
end;
$$;

create function public.preview_campaign_add(p_campaign_id uuid, p_person_ids uuid[])
returns table (
  selected integer,
  already_in integer,
  blocked integer,
  already_opened integer,
  new_opens integer,
  opens_left_today integer,
  plan_active boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns := private.campaign_access(p_campaign_id, false);
  v_ids uuid[] := private.campaign_people(p_person_ids);
begin
  return query
  with picked as (
    select p.id, p.on_dnc,
           exists (select 1 from public.campaign_recipients r where r.campaign_id = v_c.id and r.person_id = p.id) as is_in,
           exists (select 1 from public.contact_opens o where o.company_id = v_c.company_id and o.person_id = p.id) as is_opened
      from public.people p where p.id = any (v_ids)
  )
  select count(*)::int,
         count(*) filter (where is_in)::int,
         count(*) filter (where not is_in and on_dnc)::int,
         count(*) filter (where not is_in and not on_dnc and is_opened)::int,
         count(*) filter (where not is_in and not on_dnc and not is_opened)::int,
         greatest((select s.daily_open_cap from public.settings s) - private.opens_on_day(private.central_day(now())), 0),
         (select c.plan_status = 'active' from public.companies c where c.id = v_c.company_id)
    from picked;
end;
$$;

create function public.add_to_campaign(p_campaign_id uuid, p_person_ids uuid[], p_max_new_opens integer)
returns table (
  status text,
  added integer,
  blocked integer,
  new_opens integer,
  opens_left_today integer
)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- Locking the campaign row makes adds to one campaign, and the start of
  -- sending, go one at a time.
  v_c public.campaigns := private.campaign_access(p_campaign_id, true);
  v_ids uuid[] := private.campaign_people(p_person_ids);
  v_rest uuid[];
  v_new uuid[];
  v_day date := private.central_day(now());
  v_cap integer;
  v_today integer;
  v_added integer;
  v_blocked integer;
  v_inserted integer;
  v_person public.people;
  v_opened uuid[];
begin
  if v_c.status <> 'draft' then
    raise exception 'People can only be added before sending starts.' using errcode = 'P0001';
  end if;

  v_rest := array(select x from unnest(v_ids) x
                   where not exists (select 1 from public.campaign_recipients r where r.campaign_id = v_c.id and r.person_id = x));
  v_new := array(select p.id from public.people p
                  where p.id = any (v_rest) and not p.on_dnc
                    and not exists (select 1 from public.contact_opens o where o.company_id = v_c.company_id and o.person_id = p.id));

  if cardinality(v_new) > 0 then
    -- The customer confirmed how many records this uses. Never use more.
    if cardinality(v_new) > coalesce(p_max_new_opens, 0) then
      return query select 'confirm_again'::text, 0, 0, cardinality(v_new), null::integer;
      return;
    end if;
    if (select c.plan_status from public.companies c where c.id = v_c.company_id) <> 'active' then
      return query select 'no_plan'::text, 0, 0, cardinality(v_new), null::integer;
      return;
    end if;

    -- The same lock as open_contact: new opens from every company go one at a time.
    insert into private.daily_open_lock (day) values (v_day) on conflict do nothing;
    perform 1 from private.daily_open_lock l where l.day = v_day for update;

    -- Someone may have opened some of them, or changed the plan, while we waited.
    v_new := array(select x from unnest(v_new) x
                    where not exists (select 1 from public.contact_opens o where o.company_id = v_c.company_id and o.person_id = x));
    if cardinality(v_new) > 0 and (select c.plan_status from public.companies c where c.id = v_c.company_id) <> 'active' then
      return query select 'no_plan'::text, 0, 0, cardinality(v_new), null::integer;
      return;
    end if;

    select s.daily_open_cap into v_cap from public.settings s;
    v_today := private.opens_on_day(v_day);
    if v_today + cardinality(v_new) > v_cap then
      if v_today >= v_cap then
        insert into public.staff_alerts (kind, alert_day, details)
        values ('daily_cap_reached', v_day, jsonb_build_object('cap', v_cap, 'opened_today', v_today))
        on conflict (kind, alert_day) do nothing;
        get diagnostics v_inserted = row_count;
        if v_inserted > 0 then
          perform private.write_activity_log(null, 'daily_cap.reached',
            jsonb_build_object('day', v_day, 'cap', v_cap, 'opened_today', v_today), false);
        end if;
      end if;
      return query select 'cap_reached'::text, 0, 0, cardinality(v_new), greatest(v_cap - v_today, 0);
      return;
    end if;

    -- Open them: one record each, logged like Show contact.
    with ins as (
      insert into public.contact_opens (company_id, person_id, opened_by, opened_at)
      select v_c.company_id, x, (select auth.uid()), now() from unnest(v_new) x
      on conflict (company_id, person_id) do nothing
      returning person_id
    )
    select coalesce(array_agg(ins.person_id), '{}'::uuid[]) into v_opened from ins;
    for v_person in select * from public.people p where p.id = any (v_opened) order by p.id
    loop
      perform private.write_activity_log(v_c.company_id, 'contact.opened',
        jsonb_build_object('person_id', v_person.id, 'name', concat_ws(' ', v_person.first_name, v_person.last_name),
                           'title', v_person.title, 'company_name', v_person.company_name, 'via', 'campaign'),
        true);
    end loop;
  end if;

  with ins as (
    insert into public.campaign_recipients (campaign_id, company_id, person_id, status, reason, added_by)
    select v_c.id, v_c.company_id, p.id,
           case when p.on_dnc then 'blocked' else 'queued' end,
           case when p.on_dnc then 'Do not contact' end,
           (select auth.uid())
      from public.people p where p.id = any (v_rest)
    on conflict (campaign_id, person_id) do nothing
    returning status
  )
  select count(*)::int, count(*) filter (where ins.status = 'blocked')::int into v_added, v_blocked from ins;

  if v_added > 0 then
    perform private.write_activity_log(v_c.company_id, 'campaign.recipients_added',
      jsonb_build_object('campaign_id', v_c.id, 'name', v_c.name, 'added', v_added, 'blocked', v_blocked,
                         'new_opens', cardinality(v_new)),
      true);
  end if;
  return query select 'added'::text, v_added, v_blocked, cardinality(v_new), null::integer;
end;
$$;

-- ---------------------------------------------------------------------------
-- Sending
-- ---------------------------------------------------------------------------
create function public.start_campaign_send(p_campaign_id uuid, p_test_fail_one boolean default false)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_c public.campaigns := private.campaign_access(p_campaign_id, true);
  v_mode text := private.connector_mode('email');
  v_interrupted constant text := 'Interrupted before it was confirmed. Not sent again, so nobody gets it twice.';
begin
  if v_c.status = 'sent' then
    return 'already_sent';
  end if;

  if v_c.status = 'draft' then
    if btrim(v_c.subject) = '' or btrim(v_c.body) = '' then
      raise exception 'Write a subject and a message before sending.' using errcode = 'P0001';
    end if;
    if not exists (select 1 from public.campaign_recipients r where r.campaign_id = v_c.id) then
      raise exception 'Add people before sending.' using errcode = 'P0001';
    end if;
    update public.campaigns
       set status = 'sending', send_started_at = now(), test_fail_one = coalesce(p_test_fail_one, false) and v_mode = 'test'
     where id = v_c.id;
    perform private.write_activity_log(v_c.company_id, 'campaign.send_started',
      jsonb_build_object('campaign_id', v_c.id, 'name', v_c.name, 'mode', v_mode), true);
  end if;

  -- A retry after a crash: an email claimed long ago was never confirmed. It
  -- may have gone out, so it is never sent again. Rows a live sender holds
  -- right now are skipped.
  with stale as (
    update public.email_outbox o
       set status = 'failed', finished_at = now(), error = v_interrupted
     where o.id in (select x.id from public.email_outbox x
                     where x.campaign_id = v_c.id and x.status = 'sending' and x.claimed_at < now() - interval '5 minutes'
                     for update skip locked)
    returning o.recipient_id, o.mode
  )
  update public.campaign_recipients r
     set status = 'failed', reason = v_interrupted, mode = stale.mode, finished_at = now()
    from stale where r.id = stale.recipient_id;

  -- Do not contact, checked again: people flagged after they were added.
  update public.campaign_recipients r
     set status = 'blocked', reason = 'Do not contact', finished_at = now()
    from public.people p
   where r.campaign_id = v_c.id and r.status = 'queued' and p.id = r.person_id and p.on_dnc
     and not exists (select 1 from public.email_outbox o where o.recipient_id = r.id);

  -- One email row per recipient, ever (unique recipient_id).
  insert into public.email_outbox (kind, company_id, campaign_id, recipient_id, to_email, subject, body, mode, status)
  select 'campaign', v_c.company_id, v_c.id, r.id, ct.email, v_c.subject,
         v_c.body || E'\n\n--\nTo stop getting these emails, reply "unsubscribe". '
                  || '(Placeholder: real unsubscribe handling is not built in this test.)',
         v_mode, 'queued'
    from public.campaign_recipients r
    join private.contacts ct on ct.person_id = r.person_id
   where r.campaign_id = v_c.id and r.status = 'queued' and ct.email is not null
     and not exists (select 1 from public.email_outbox o where o.recipient_id = r.id)
   order by r.id
  on conflict (recipient_id) do nothing;

  update public.campaign_recipients r
     set status = 'failed', reason = 'No email address on file. Nothing was sent.', finished_at = now()
   where r.campaign_id = v_c.id and r.status = 'queued'
     and not exists (select 1 from public.email_outbox o where o.recipient_id = r.id);

  perform private.finish_campaign(v_c.id);
  return (select c.status from public.campaigns c where c.id = v_c.id);
end;
$$;

create function public.claim_campaign_emails(p_campaign_id uuid, p_limit integer default 50)
returns table (outbox_id bigint, claim_token uuid, mode text, test_fail boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  -- One claimer at a time per campaign, so "fail one" marks exactly one.
  v_c public.campaigns := private.campaign_access(p_campaign_id, true);
  v_row record;
begin
  if v_c.status <> 'sending' then
    return;
  end if;

  -- Do not contact, checked again right before sending.
  with b as (
    update public.email_outbox o
       set status = 'blocked', finished_at = now(), error = 'Do not contact'
      from public.campaign_recipients r, public.people p
     where o.campaign_id = v_c.id and o.status = 'queued' and r.id = o.recipient_id and p.id = r.person_id and p.on_dnc
    returning o.recipient_id
  )
  update public.campaign_recipients r
     set status = 'blocked', reason = 'Do not contact', finished_at = now()
    from b where r.id = b.recipient_id;

  -- Test mode only: the first email still to send fails on purpose.
  if v_c.test_fail_one and not exists (select 1 from public.email_outbox o where o.campaign_id = v_c.id and o.test_fail) then
    update public.email_outbox o set test_fail = true
     where o.id = (select min(x.id) from public.email_outbox x where x.campaign_id = v_c.id and x.status = 'queued' and x.mode = 'test');
  end if;

  for v_row in
    update public.email_outbox o
       set status = 'sending', claim_token = gen_random_uuid(), claimed_at = now()
     where o.id in (select x.id from public.email_outbox x
                     where x.campaign_id = v_c.id and x.status = 'queued'
                     order by x.id limit greatest(coalesce(p_limit, 50), 1)
                     for update skip locked)
    returning o.id, o.claim_token, o.mode, o.test_fail
  loop
    outbox_id := v_row.id;
    claim_token := v_row.claim_token;
    mode := v_row.mode;
    test_fail := v_row.test_fail;
    return next;
  end loop;

  perform private.finish_campaign(v_c.id);
end;
$$;

create function public.finish_email(p_outbox_id bigint, p_claim_token uuid, p_ok boolean, p_error text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_o public.email_outbox;
  v_error text := case when p_ok then null else coalesce(nullif(btrim(coalesce(p_error, '')), ''), 'The email connector reported a failure.') end;
begin
  if (select auth.uid()) is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  select * into v_o from public.email_outbox o where o.id = p_outbox_id for update;
  if not found or v_o.status <> 'sending' or v_o.claim_token is distinct from p_claim_token then
    raise exception 'This email was already finished, or the claim is not valid.' using errcode = 'P0001';
  end if;

  update public.email_outbox
     set status = case when p_ok then 'sent' else 'failed' end, finished_at = now(), error = left(v_error, 300)
   where id = v_o.id;

  if v_o.kind = 'campaign' then
    update public.campaign_recipients
       set status = case when p_ok then 'sent' else 'failed' end, reason = left(v_error, 300), mode = v_o.mode, finished_at = now()
     where id = v_o.recipient_id;
    perform private.finish_campaign(v_o.campaign_id);
  else
    perform private.write_activity_log(v_o.company_id,
      case when p_ok then 'invite.email_sent' else 'invite.email_failed' end,
      jsonb_build_object('invite_id', v_o.invite_id, 'email', v_o.to_email, 'mode', v_o.mode, 'error', v_error),
      v_o.company_id is not null);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Invite emails, through the same outbox
-- ---------------------------------------------------------------------------
create function public.send_invite_email(p_invite_id uuid, p_link text)
returns table (outbox_id bigint, claim_token uuid, mode text, test_fail boolean)
language plpgsql
volatile
security definer
set search_path = ''
as $$
#variable_conflict use_column
declare
  v_invite public.invites;
  v_company text;
  v_role text;
  v_o public.email_outbox;
begin
  select * into v_invite from public.invites i where i.id = p_invite_id for update;
  if not found then
    raise exception 'Invite not found.' using errcode = 'P0002';
  end if;
  if v_invite.company_id is null then
    if not coalesce((select rls.is_staff_admin()), false) then
      raise exception 'Only a Staff admin can email staff invites.' using errcode = '42501';
    end if;
  elsif not (v_invite.company_id = (select rls.current_company_id())
             and coalesce((select rls.has_company_role('{owner,admin}'::public.company_role[])), false)) then
    raise exception 'Only the company''s Owner or an Admin can email this invite.' using errcode = '42501';
  end if;
  if v_invite.status <> 'pending' then
    raise exception 'Only a pending invite can be emailed.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.email_outbox o where o.invite_id = v_invite.id) then
    raise exception 'The invite email was already sent.' using errcode = 'P0001';
  end if;
  if p_link is null or p_link !~ '^https?://' or length(p_link) > 500 then
    raise exception 'The sign-up link is not valid.' using errcode = 'P0001';
  end if;

  select c.name into v_company from public.companies c where c.id = v_invite.company_id;
  v_role := coalesce(v_invite.company_role::text, v_invite.staff_role::text);
  insert into public.email_outbox (kind, company_id, invite_id, to_email, subject, body, mode, status, claim_token, claimed_at)
  values ('invite', v_invite.company_id, v_invite.id, v_invite.email,
          'You are invited to Harbor',
          format('You have been invited to join %s on Harbor (role: %s). Sign up with this email address here: %s',
                 coalesce(v_company, 'Harbor staff'), replace(v_role, '_', ' '), p_link),
          private.connector_mode('email'), 'sending', gen_random_uuid(), now())
  returning * into v_o;

  outbox_id := v_o.id;
  claim_token := v_o.claim_token;
  mode := v_o.mode;
  test_fail := v_o.test_fail;
  return next;
end;
$$;

revoke all on function public.set_connector_mode(text, text), public.create_campaign(text, uuid),
  public.save_campaign_email(uuid, text, text), public.preview_campaign_add(uuid, uuid[]),
  public.add_to_campaign(uuid, uuid[], integer), public.start_campaign_send(uuid, boolean),
  public.claim_campaign_emails(uuid, integer), public.finish_email(bigint, uuid, boolean, text),
  public.send_invite_email(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.set_connector_mode(text, text), public.create_campaign(text, uuid),
  public.save_campaign_email(uuid, text, text), public.preview_campaign_add(uuid, uuid[]),
  public.add_to_campaign(uuid, uuid[], integer), public.start_campaign_send(uuid, boolean),
  public.claim_campaign_emails(uuid, integer), public.finish_email(bigint, uuid, boolean, text),
  public.send_invite_email(uuid, text)
  to authenticated;
