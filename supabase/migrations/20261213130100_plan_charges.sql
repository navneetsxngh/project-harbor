-- Step 5: the plan and charges (F4, section 5, rules 6.1, 6.2, 6.4;
-- DECISIONS.md "Plan and charges: how it is built").
--
-- Charges move draft -> issued -> paid or void (a draft can also be voided).
-- Paid and void are final, and the amount is saved on the charge when it is
-- created, so a later price change never changes it.
--
--   start_plan()             Owner. Issues one plan charge at the price in
--                            settings; the plan waits for payment ('pending').
--                            A second start while it waits returns the same
--                            charge (double clicks), never a second one.
--   cancel_plan()            Owner. Voids the plan charge if it is still unpaid.
--   create_charge(...)       Staff admin. A draft for a customer.
--   issue_charge(id)         Staff admin. Draft -> issued.
--   mark_charge_paid(id)     Staff admin. Issued -> paid. A paid plan charge
--                            makes the plan active.
--   void_charge(id, reason)  Staff admin. Draft or issued -> void. Voiding the
--                            unpaid plan charge puts the plan back to 'none', so
--                            the Owner can start again.
--
-- Every function locks the company row first, so a double click, or the Owner
-- and staff acting at the same moment, go one at a time.
-- Customers (Owner and Admin) see only charges that were issued, in the table
-- and in the log. Payment links are test pages (payment_mode is always 'test').

create type public.charge_status as enum ('draft', 'issued', 'paid', 'void');
create type public.charge_kind as enum ('plan', 'other');

create table public.charges (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  kind public.charge_kind not null,
  description text not null check (length(btrim(description)) between 1 and 200),
  amount_cents integer not null check (amount_cents > 0),
  status public.charge_status not null default 'draft',
  -- The payments connector only has a test mode: the link is a test page.
  payment_mode text not null default 'test' check (payment_mode = 'test'),
  created_by uuid,
  created_at timestamptz not null default now(),
  issued_at timestamptz,
  paid_at timestamptz,
  voided_at timestamptz,
  void_reason text check (void_reason is null or length(void_reason) <= 200),
  constraint charges_draft_not_issued check (status <> 'draft' or issued_at is null),
  constraint charges_issued_has_date check (status not in ('issued', 'paid') or issued_at is not null),
  constraint charges_paid_has_date check (status <> 'paid' or paid_at is not null),
  constraint charges_void_has_date check (status <> 'void' or voided_at is not null)
);
create index charges_company_id_created_at_idx on public.charges (company_id, created_at desc);

-- One unpaid plan charge per company: the last guard against a double charge.
create unique index charges_one_open_plan_charge on public.charges (company_id)
  where kind = 'plan' and status in ('draft', 'issued');

-- Paid and void are final, and a charge's customer, kind and amount never
-- change. Holds for everyone, the table owner included.
create function private.guard_charge_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status in ('paid', 'void') then
    raise exception 'Paid and void charges are final.' using errcode = 'P0001';
  end if;
  if new.company_id <> old.company_id or new.kind <> old.kind or new.amount_cents <> old.amount_cents
     or new.description <> old.description or new.created_at <> old.created_at
     or new.created_by is distinct from old.created_by then
    raise exception 'A charge''s customer, description and amount cannot change.' using errcode = 'P0001';
  end if;
  if not ((old.status = 'draft' and new.status in ('draft', 'issued', 'void'))
          or (old.status = 'issued' and new.status in ('issued', 'paid', 'void'))) then
    raise exception 'A charge cannot go from % to %.', old.status, new.status using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function private.guard_charge_change() from public, anon, authenticated, service_role;

create trigger charges_guard_change
  before update on public.charges
  for each row execute function private.guard_charge_change();

-- Row-level security: staff read every charge; the Owner and Admins read their
-- own company's charges once issued. Drafts (and drafts that were voided) are
-- never shown to customers.
alter table public.charges enable row level security;

create policy charges_select on public.charges
  for select to authenticated
  using ((select rls.is_staff())
         or (issued_at is not null
             and company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin}'::public.company_role[]))));

revoke all on public.charges from public, anon, authenticated, service_role;
grant select on public.charges to authenticated;

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------
create function private.charge_log_details(p_charge public.charges)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object('charge_id', p_charge.id, 'kind', p_charge.kind, 'description', p_charge.description,
                            'amount_cents', p_charge.amount_cents);
$$;

create function private.require_staff_admin()
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if not coalesce((select rls.is_staff_admin()), false) then
    raise exception 'Only a Staff admin can change charges.' using errcode = '42501';
  end if;
end;
$$;

create function private.require_owner()
returns public.profiles
language plpgsql
stable
set search_path = ''
as $$
declare
  v_me public.profiles;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found or v_me.company_role is distinct from 'owner' then
    raise exception 'Only the Owner can start or cancel the plan.' using errcode = '42501';
  end if;
  return v_me;
end;
$$;

-- Finds a charge and locks its company row, then the charge. Company first,
-- the same order as start_plan and cancel_plan, so they cannot deadlock.
create function private.lock_charge(p_charge_id uuid)
returns public.charges
language plpgsql
set search_path = ''
as $$
declare
  v_company uuid;
  v_charge public.charges;
begin
  select ch.company_id into v_company from public.charges ch where ch.id = p_charge_id;
  if v_company is null then
    raise exception 'Charge not found.' using errcode = 'P0002';
  end if;
  perform 1 from public.companies c where c.id = v_company for update;
  select * into v_charge from public.charges ch where ch.id = p_charge_id for update;
  return v_charge;
end;
$$;

revoke all on function private.charge_log_details(public.charges), private.require_staff_admin(),
  private.require_owner(), private.lock_charge(uuid)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- The Owner starts and cancels the plan
-- ---------------------------------------------------------------------------
create function public.start_plan()
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.profiles := private.require_owner();
  v_status public.plan_status;
  v_charge public.charges;
begin
  -- A double click waits here for the first click, then finds its charge.
  select c.plan_status into v_status from public.companies c where c.id = v_me.company_id for update;

  if v_status = 'active' then
    raise exception 'Your plan is already active.' using errcode = 'P0001';
  end if;

  select * into v_charge from public.charges ch
   where ch.company_id = v_me.company_id and ch.kind = 'plan' and ch.status = 'issued';
  if found then
    if v_status <> 'pending' then
      update public.companies set plan_status = 'pending' where id = v_me.company_id;
    end if;
    return v_charge.id;
  end if;

  insert into public.charges (company_id, kind, description, amount_cents, status, created_by, issued_at)
  select v_me.company_id, 'plan', 'Harbor plan, one month', s.plan_price_cents, 'issued', v_me.user_id, now()
    from public.settings s
  returning * into v_charge;

  update public.companies set plan_status = 'pending' where id = v_me.company_id;
  perform private.write_activity_log(v_me.company_id, 'charge.issued', private.charge_log_details(v_charge), true);
  return v_charge.id;
end;
$$;

create function public.cancel_plan()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.profiles := private.require_owner();
  v_status public.plan_status;
  v_charge public.charges;
begin
  select c.plan_status into v_status from public.companies c where c.id = v_me.company_id for update;
  if v_status = 'none' then
    raise exception 'There is no plan to cancel.' using errcode = 'P0001';
  end if;

  -- A plan charge that is still unpaid is voided. A paid one stays paid.
  for v_charge in
    update public.charges ch
       set status = 'void', voided_at = now(), void_reason = 'Plan cancelled before payment'
     where ch.company_id = v_me.company_id and ch.kind = 'plan' and ch.status = 'issued'
    returning *
  loop
    perform private.write_activity_log(v_me.company_id, 'charge.voided',
      private.charge_log_details(v_charge) || jsonb_build_object('reason', v_charge.void_reason), true);
  end loop;

  update public.companies set plan_status = 'none' where id = v_me.company_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff admin: create, issue, mark paid, void
-- ---------------------------------------------------------------------------
create function public.create_charge(p_company_id uuid, p_description text, p_amount_cents integer)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge public.charges;
begin
  perform private.require_staff_admin();
  if p_company_id is null or not exists (select 1 from public.companies c where c.id = p_company_id) then
    raise exception 'That customer does not exist.' using errcode = '22023';
  end if;
  if p_description is null or length(btrim(p_description)) not between 1 and 200 then
    raise exception 'Describe the charge in 1 to 200 characters.' using errcode = 'P0001';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'A charge must be more than $0.' using errcode = 'P0001';
  end if;

  insert into public.charges (company_id, kind, description, amount_cents, status, created_by)
  values (p_company_id, 'other', btrim(p_description), p_amount_cents, 'draft', (select auth.uid()))
  returning * into v_charge;

  -- A draft is for staff only, in the log too.
  perform private.write_activity_log(p_company_id, 'charge.created', private.charge_log_details(v_charge), false);
  return v_charge.id;
end;
$$;

create function public.issue_charge(p_charge_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge public.charges;
begin
  perform private.require_staff_admin();
  v_charge := private.lock_charge(p_charge_id);
  if v_charge.status <> 'draft' then
    raise exception 'Only a draft can be issued.' using errcode = 'P0001';
  end if;
  update public.charges set status = 'issued', issued_at = now() where id = v_charge.id returning * into v_charge;
  perform private.write_activity_log(v_charge.company_id, 'charge.issued', private.charge_log_details(v_charge), true);
end;
$$;

create function public.mark_charge_paid(p_charge_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge public.charges;
begin
  perform private.require_staff_admin();
  v_charge := private.lock_charge(p_charge_id);
  if v_charge.status <> 'issued' then
    raise exception 'Only an issued charge can be marked paid. Paid and void charges are final.' using errcode = 'P0001';
  end if;
  update public.charges set status = 'paid', paid_at = now() where id = v_charge.id returning * into v_charge;
  perform private.write_activity_log(v_charge.company_id, 'charge.paid', private.charge_log_details(v_charge), true);

  -- The plan is active once its charge is paid.
  if v_charge.kind = 'plan' then
    update public.companies set plan_status = 'active' where id = v_charge.company_id and plan_status = 'pending';
  end if;
end;
$$;

create function public.void_charge(p_charge_id uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_charge public.charges;
begin
  perform private.require_staff_admin();
  v_charge := private.lock_charge(p_charge_id);
  if v_charge.status not in ('draft', 'issued') then
    raise exception 'Paid and void charges are final.' using errcode = 'P0001';
  end if;
  update public.charges
     set status = 'void', voided_at = now(), void_reason = nullif(btrim(coalesce(p_reason, '')), '')
   where id = v_charge.id
  returning * into v_charge;

  -- A draft that never reached the customer stays out of their log.
  perform private.write_activity_log(v_charge.company_id, 'charge.voided',
    private.charge_log_details(v_charge) || jsonb_build_object('reason', v_charge.void_reason),
    v_charge.issued_at is not null);

  -- The unpaid plan charge is gone: the Owner can start again.
  if v_charge.kind = 'plan' and v_charge.issued_at is not null then
    update public.companies set plan_status = 'none' where id = v_charge.company_id and plan_status = 'pending';
  end if;
end;
$$;

revoke all on function public.start_plan(), public.cancel_plan(),
  public.create_charge(uuid, text, integer), public.issue_charge(uuid),
  public.mark_charge_paid(uuid), public.void_charge(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.start_plan(), public.cancel_plan(),
  public.create_charge(uuid, text, integer), public.issue_charge(uuid),
  public.mark_charge_paid(uuid), public.void_charge(uuid, text)
  to authenticated;
