-- Step 2: sign-up, invites and roles.
--
-- People can call Supabase Auth and the API directly, so every rule lives in
-- the database:
--   * hooks.before_user_created (a Supabase Auth hook) refuses a sign-up on a
--     free mail domain, on the staff domain without a staff invite, or on a
--     domain that already has a company without an invite for that email;
--   * a trigger on auth.users runs when the email is confirmed. It checks the
--     rules again and creates the company (the person is Owner) or joins the
--     person with the role on their invite. Role and company never come from
--     user metadata; only the display name and company name are read from it;
--   * invites, revokes and role changes go through the functions below, which
--     check who is calling from the login token. Nobody writes invites or roles
--     directly.
-- Every sign-up, join, invite, revoke and role change writes a log row.

-- ---------------------------------------------------------------------------
-- Settings and the free mail list (private: no API role can read them)
-- ---------------------------------------------------------------------------
create table private.auth_settings (
  id boolean primary key default true check (id),
  staff_domain text not null
    check (staff_domain = lower(staff_domain)
           and staff_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$')
);
alter table private.auth_settings enable row level security;
insert into private.auth_settings (staff_domain) values ('harbor-staff.test');

-- The one list of free mail domains (DECISIONS.md: "a fixed list kept in one place").
create table private.free_email_domains (
  domain text primary key check (domain = lower(domain))
);
alter table private.free_email_domains enable row level security;
insert into private.free_email_domains (domain) values
  ('gmail.com'), ('googlemail.com'),
  ('outlook.com'), ('hotmail.com'), ('hotmail.co.uk'), ('live.com'), ('msn.com'),
  ('yahoo.com'), ('yahoo.co.uk'), ('ymail.com'), ('rocketmail.com'),
  ('aol.com'), ('icloud.com'), ('me.com'), ('mac.com'),
  ('proton.me'), ('protonmail.com'), ('pm.me'),
  ('gmx.com'), ('gmx.net'), ('gmx.de'), ('web.de'), ('mail.com'),
  ('zoho.com'), ('zohomail.com'), ('yandex.com'), ('yandex.ru'), ('mail.ru'),
  ('tutanota.com'), ('tuta.io'), ('fastmail.com'), ('hey.com'),
  ('qq.com'), ('163.com'), ('126.com'), ('rediffmail.com'), ('inbox.com'),
  ('mailinator.com'), ('guerrillamail.com'), ('10minutemail.com'), ('temp-mail.org');

revoke all on private.auth_settings, private.free_email_domains from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Invites
-- ---------------------------------------------------------------------------
create type public.invite_status as enum ('pending', 'accepted', 'revoked');

create table public.invites (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email = lower(btrim(email)) and position('@' in email) > 1),
  company_id uuid references public.companies (id) on delete restrict,
  company_role public.company_role,
  staff_role public.staff_role,
  status public.invite_status not null default 'pending',
  invited_by uuid references public.profiles (user_id) on delete set null,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  accepted_by uuid references auth.users (id) on delete set null,
  constraint invites_company_xor_staff check (
    (company_id is not null and company_role is not null and staff_role is null)
    or (company_id is null and company_role is null and staff_role is not null)
  ),
  constraint invites_never_owner check (company_role is distinct from 'owner')
);
-- At most one open invite per email address.
create unique index invites_one_pending_per_email on public.invites (email) where status = 'pending';
create index invites_company_id_idx on public.invites (company_id);
create index invites_invited_by_idx on public.invites (invited_by);
create index invites_accepted_by_idx on public.invites (accepted_by);

alter table public.invites enable row level security;

-- Owner and Admin see their own company's invites. Staff see every invite.
-- Customers never see staff invites (their company_id is null).
create policy invites_select on public.invites
  for select to authenticated
  using ((select rls.is_staff())
         or (company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin}'::public.company_role[]))));

revoke all on public.invites from public, anon, authenticated, service_role;
grant select on public.invites to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Small helpers (private, so the API cannot call them)
-- ---------------------------------------------------------------------------
create function private.normalize_email(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select lower(btrim(p_email));
$$;

-- The domain of a well-formed email, or null. Same domain shape as companies.domain.
create function private.email_domain(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(btrim(p_email)) ~ '^[^@\s]+@[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
      then split_part(lower(btrim(p_email)), '@', 2)
  end;
$$;

create function private.staff_domain()
returns text
language sql
stable
set search_path = ''
as $$
  select s.staff_domain from private.auth_settings s;
$$;

-- Why an email's domain cannot sign up or join on its own, ignoring invites:
-- invalid_email, free_domain, staff_domain, domain_taken, or ok.
create function private.domain_status(p_email text)
returns text
language plpgsql
stable
set search_path = ''
as $$
declare
  v_domain text := private.email_domain(p_email);
begin
  if v_domain is null then
    return 'invalid_email';
  elsif exists (select 1 from private.free_email_domains f where f.domain = v_domain) then
    return 'free_domain';
  elsif v_domain = private.staff_domain() then
    return 'staff_domain';
  elsif exists (select 1 from public.companies c where c.domain = v_domain) then
    return 'domain_taken';
  end if;
  return 'ok';
end;
$$;

-- The sign-up rule: an email with a pending invite may sign up; otherwise the domain decides.
create function private.signup_check(p_email text)
returns text
language plpgsql
stable
set search_path = ''
as $$
begin
  if private.email_domain(p_email) is not null
     and exists (select 1 from public.invites i
                  where i.email = private.normalize_email(p_email) and i.status = 'pending') then
    return 'ok';
  end if;
  return private.domain_status(p_email);
end;
$$;

create function private.signup_refusal_message(p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_code
    when 'free_domain' then 'Please sign up with your work email. Free mail addresses such as Gmail, Outlook and Yahoo are not accepted.'
    when 'domain_taken' then 'Your company already has an account. Please ask your company''s Owner for an invite.'
    when 'staff_domain' then 'Staff accounts are created by a Staff admin. Please ask a Staff admin for an invite.'
    when 'invalid_email' then 'Please enter a valid email address.'
    else 'This email cannot be used to sign up.'
  end;
$$;

revoke all on function private.normalize_email(text), private.email_domain(text), private.staff_domain(),
  private.domain_status(text), private.signup_check(text), private.signup_refusal_message(text)
  from public, anon, authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Logging with an explicit actor. At email confirmation there is no signed-in
-- user yet, but the log should still say who joined.
-- ---------------------------------------------------------------------------
create function private.write_activity_log_as(
  p_actor uuid,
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
  v_name text;
  v_is_staff boolean;
begin
  if p_actor is null then
    v_name := 'database';
  else
    select coalesce(p.full_name, p.email), p.staff_role is not null
      into v_name, v_is_staff
      from public.profiles p
     where p.user_id = p_actor;
  end if;

  insert into public.activity_log (company_id, actor_id, actor_is_staff, actor_name, action, details, customer_visible)
  values (p_company_id, p_actor, coalesce(v_is_staff, false), v_name, p_action, coalesce(p_details, '{}'::jsonb), p_customer_visible);
end;
$$;
revoke all on function private.write_activity_log_as(uuid, uuid, text, jsonb, boolean) from public, anon, authenticated, service_role;

-- The existing writer now delegates, so there is one insert path. Grants are kept.
create or replace function private.write_activity_log(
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
begin
  perform private.write_activity_log_as((select auth.uid()), p_company_id, p_action, p_details, p_customer_visible);
end;
$$;

-- ---------------------------------------------------------------------------
-- Sign-up hook, called by Supabase Auth before it creates a user
-- ---------------------------------------------------------------------------
create schema if not exists hooks;
revoke all on schema hooks from public, anon, authenticated, service_role;
grant usage on schema hooks to supabase_auth_admin;

create function hooks.before_user_created(event jsonb)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_code text := private.signup_check(event -> 'user' ->> 'email');
begin
  if v_code = 'ok' then
    return '{}'::jsonb;
  end if;
  return jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', private.signup_refusal_message(v_code)
  ));
end;
$$;
revoke all on function hooks.before_user_created(jsonb) from public, anon, authenticated, service_role;
grant execute on function hooks.before_user_created(jsonb) to supabase_auth_admin;

-- The same rule for the sign-up form, so it can explain a refusal before
-- sending anything. Returns only a code; a pending invite shows as plain 'ok'.
create function public.check_signup_email(p_email text)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select private.signup_check(p_email);
$$;

-- ---------------------------------------------------------------------------
-- Giving a confirmed user their place: company Owner, invited member, or staff.
-- Returns 'joined', or why not (free_domain, staff_domain, domain_taken,
-- invalid_email, unconfirmed, already_member, no_user). Never raises for a
-- rule, so confirming an email always succeeds; the person then sees why.
-- ---------------------------------------------------------------------------
create function private.provision_user(p_user_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user record;
  v_email text;
  v_domain text;
  v_full_name text;
  v_company_name text;
  v_invite public.invites;
  v_company public.companies;
  v_status text;
begin
  select u.email, u.email_confirmed_at, coalesce(u.raw_user_meta_data, '{}'::jsonb) as meta
    into v_user
    from auth.users u
   where u.id = p_user_id;
  if not found then
    return 'no_user';
  elsif v_user.email_confirmed_at is null then
    return 'unconfirmed';
  elsif exists (select 1 from public.profiles p where p.user_id = p_user_id) then
    return 'already_member';
  end if;

  v_email := private.normalize_email(v_user.email);
  v_domain := private.email_domain(v_email);
  if v_domain is null then
    return 'invalid_email';
  end if;
  v_full_name := nullif(left(btrim(coalesce(v_user.meta ->> 'full_name', '')), 200), '');

  -- Everyone confirming on the same domain goes one at a time.
  perform pg_advisory_xact_lock(hashtextextended('harbor.domain:' || v_domain, 0));

  select * into v_invite
    from public.invites i
   where i.email = v_email and i.status = 'pending'
   for update;

  if found and v_invite.staff_role is not null and v_domain = private.staff_domain() then
    insert into public.profiles (user_id, email, full_name, staff_role)
    values (p_user_id, v_email, v_full_name, v_invite.staff_role);
    update public.invites set status = 'accepted', decided_at = now(), accepted_by = p_user_id where id = v_invite.id;
    perform private.write_activity_log_as(p_user_id, null, 'staff.joined',
      jsonb_build_object('email', v_email, 'role', v_invite.staff_role, 'invited_by', v_invite.invited_by), false);
    return 'joined';
  end if;

  if found and v_invite.company_id is not null then
    select * into v_company from public.companies c where c.id = v_invite.company_id;
    if v_company.domain = v_domain then
      insert into public.profiles (user_id, email, full_name, company_id, company_role)
      values (p_user_id, v_email, v_full_name, v_company.id, v_invite.company_role);
      update public.invites set status = 'accepted', decided_at = now(), accepted_by = p_user_id where id = v_invite.id;
      perform private.write_activity_log_as(p_user_id, v_company.id, 'member.joined',
        jsonb_build_object('email', v_email, 'role', v_invite.company_role, 'via', 'invite', 'invited_by', v_invite.invited_by), true);
      return 'joined';
    end if;
  end if;

  v_status := private.domain_status(v_email);
  if v_status <> 'ok' then
    return v_status;
  end if;

  -- A new domain: create the company with this person as Owner.
  v_company_name := coalesce(nullif(left(btrim(coalesce(v_user.meta ->> 'company_name', '')), 200), ''), v_domain);
  insert into public.companies (name, domain) values (v_company_name, v_domain) returning * into v_company;
  insert into public.profiles (user_id, email, full_name, company_id, company_role)
  values (p_user_id, v_email, v_full_name, v_company.id, 'owner');
  perform private.write_activity_log_as(p_user_id, v_company.id, 'company.created',
    jsonb_build_object('name', v_company.name, 'domain', v_company.domain), true);
  perform private.write_activity_log_as(p_user_id, v_company.id, 'member.joined',
    jsonb_build_object('email', v_email, 'role', 'owner', 'via', 'sign_up'), true);
  return 'joined';
end;
$$;
revoke all on function private.provision_user(uuid) from public, anon, authenticated, service_role;

create function private.on_auth_user_confirmed()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.provision_user(new.id);
  return null;
end;
$$;
revoke all on function private.on_auth_user_confirmed() from public, anon, authenticated, service_role;

create trigger on_auth_user_created_confirmed
  after insert on auth.users
  for each row when (new.email_confirmed_at is not null)
  execute function private.on_auth_user_confirmed();

create trigger on_auth_user_confirmed
  after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function private.on_auth_user_confirmed();

-- A member or staff user cannot move their login to another domain (that would
-- break "invites only on the company domain"). A change within the domain is
-- copied to the profile.
create function private.guard_auth_email_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_profile_email text;
begin
  select p.email into v_profile_email from public.profiles p where p.user_id = new.id;
  if not found then
    return new;
  end if;
  if private.email_domain(new.email) is distinct from private.email_domain(v_profile_email) then
    raise exception 'A member cannot change their login email to another domain.' using errcode = 'P0001';
  end if;
  update public.profiles set email = private.normalize_email(new.email) where user_id = new.id;
  return new;
end;
$$;
revoke all on function private.guard_auth_email_change() from public, anon, authenticated, service_role;

create trigger guard_auth_email_change
  before update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.guard_auth_email_change();

-- ---------------------------------------------------------------------------
-- What the signed-in user can do, and for someone with no company, why not
-- ---------------------------------------------------------------------------
create function public.my_access()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_profile public.profiles;
  v_email text;
  v_confirmed timestamptz;
  v_invite jsonb;
begin
  if v_uid is null then
    return jsonb_build_object('status', 'signed_out');
  end if;

  select * into v_profile from public.profiles p where p.user_id = v_uid;
  if found then
    if v_profile.staff_role is not null then
      return jsonb_build_object('status', 'staff', 'role', v_profile.staff_role,
        'email', v_profile.email, 'full_name', v_profile.full_name);
    end if;
    return jsonb_build_object('status', 'member', 'role', v_profile.company_role,
      'email', v_profile.email, 'full_name', v_profile.full_name,
      'company_id', v_profile.company_id,
      'company_name', (select c.name from public.companies c where c.id = v_profile.company_id));
  end if;

  select private.normalize_email(u.email), u.email_confirmed_at into v_email, v_confirmed
    from auth.users u where u.id = v_uid;

  select jsonb_build_object('id', i.id, 'company_name', c.name, 'role', coalesce(i.company_role::text, i.staff_role::text),
                            'staff', i.staff_role is not null)
    into v_invite
    from public.invites i
    left join public.companies c on c.id = i.company_id
   where i.email = v_email and i.status = 'pending';

  return jsonb_build_object(
    'status', 'no_access',
    'email', v_email,
    'reason', case when v_confirmed is null then 'unconfirmed' else private.domain_status(v_email) end,
    'invite', v_invite
  );
end;
$$;

-- Join with a pending invite (for someone who confirmed but has no company).
create function public.accept_invite()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
begin
  if v_uid is null then
    raise exception 'Please sign in first.' using errcode = '42501';
  end if;
  return private.provision_user(v_uid);
end;
$$;

-- ---------------------------------------------------------------------------
-- Company invites and roles: Owner and Admin, own company domain, never Owner
-- ---------------------------------------------------------------------------
create function public.create_invite(p_email text, p_role public.company_role)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_domain text;
  v_email text := private.normalize_email(p_email);
  v_id uuid;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found or v_me.company_role is null or v_me.company_role not in ('owner', 'admin') then
    raise exception 'Only the Owner or an Admin can invite people.' using errcode = '42501';
  end if;
  if p_role is null or p_role = 'owner' then
    raise exception 'People can be invited as Admin, Recruiter or Hiring manager. Nobody can be invited as Owner.' using errcode = 'P0001';
  end if;
  if private.email_domain(v_email) is null then
    raise exception 'Please enter a valid email address.' using errcode = 'P0001';
  end if;

  select c.domain into v_domain from public.companies c where c.id = v_me.company_id;
  if private.email_domain(v_email) <> v_domain then
    raise exception 'Invites are limited to your company''s email domain (@%).', v_domain using errcode = 'P0001';
  end if;
  if exists (select 1 from public.profiles p where p.email = v_email) then
    raise exception 'This person already has access.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.invites i where i.email = v_email and i.status = 'pending') then
    raise exception 'This person already has a pending invite.' using errcode = 'P0001';
  end if;

  insert into public.invites (email, company_id, company_role, invited_by)
  values (v_email, v_me.company_id, p_role, v_me.user_id)
  returning id into v_id;

  perform private.write_activity_log(v_me.company_id, 'invite.created',
    jsonb_build_object('invite_id', v_id, 'email', v_email, 'role', p_role), true);
  return v_id;
end;
$$;

-- Revoke a pending invite: Owner or Admin for their company's invites, Staff admin for staff invites.
create function public.revoke_invite(p_invite_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_invite public.invites;
begin
  select * into v_invite from public.invites i where i.id = p_invite_id for update;
  if not found then
    raise exception 'Invite not found.' using errcode = 'P0001';
  end if;

  if v_invite.company_id is null then
    if not (select rls.is_staff_admin()) then
      raise exception 'Only a Staff admin can revoke staff invites.' using errcode = '42501';
    end if;
  elsif not (v_invite.company_id = (select rls.current_company_id())
             and (select rls.has_company_role('{owner,admin}'::public.company_role[]))) then
    raise exception 'Only the company''s Owner or an Admin can revoke this invite.' using errcode = '42501';
  end if;

  if v_invite.status <> 'pending' then
    raise exception 'Only a pending invite can be revoked.' using errcode = 'P0001';
  end if;

  update public.invites set status = 'revoked', decided_at = now() where id = v_invite.id;

  if v_invite.company_id is null then
    perform private.write_activity_log(null, 'staff.invite_revoked',
      jsonb_build_object('invite_id', v_invite.id, 'email', v_invite.email, 'role', v_invite.staff_role), false);
  else
    perform private.write_activity_log(v_invite.company_id, 'invite.revoked',
      jsonb_build_object('invite_id', v_invite.id, 'email', v_invite.email, 'role', v_invite.company_role), true);
  end if;
end;
$$;

create function public.change_member_role(p_user_id uuid, p_role public.company_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_me public.profiles;
  v_target public.profiles;
begin
  select * into v_me from public.profiles p where p.user_id = (select auth.uid());
  if not found or v_me.company_role is null or v_me.company_role not in ('owner', 'admin') then
    raise exception 'Only the Owner or an Admin can change roles.' using errcode = '42501';
  end if;
  if p_role is null or p_role = 'owner' then
    raise exception 'Nobody can be made Owner.' using errcode = 'P0001';
  end if;
  if p_user_id = v_me.user_id then
    raise exception 'You cannot change your own role.' using errcode = 'P0001';
  end if;

  select * into v_target from public.profiles p where p.user_id = p_user_id for update;
  if not found or v_target.company_id is distinct from v_me.company_id then
    raise exception 'That person is not in your company.' using errcode = 'P0001';
  end if;
  if v_target.company_role = 'owner' then
    raise exception 'The Owner''s role cannot be changed.' using errcode = 'P0001';
  end if;
  if v_target.company_role = p_role then
    return;
  end if;

  update public.profiles set company_role = p_role where user_id = p_user_id;
  perform private.write_activity_log(v_me.company_id, 'member.role_changed',
    jsonb_build_object('user_id', p_user_id, 'email', v_target.email,
                       'old', jsonb_build_object('role', v_target.company_role),
                       'new', jsonb_build_object('role', p_role)), true);
end;
$$;

-- ---------------------------------------------------------------------------
-- Staff invites and roles: Staff admin only, staff domain only
-- ---------------------------------------------------------------------------
create function public.create_staff_invite(p_email text, p_role public.staff_role)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_email text := private.normalize_email(p_email);
  v_staff_domain text := private.staff_domain();
  v_id uuid;
begin
  if not (select rls.is_staff_admin()) then
    raise exception 'Only a Staff admin can invite staff.' using errcode = '42501';
  end if;
  if p_role is null then
    raise exception 'Please choose a staff role.' using errcode = 'P0001';
  end if;
  if private.email_domain(v_email) is distinct from v_staff_domain then
    raise exception 'Staff invites only work for @% addresses.', v_staff_domain using errcode = 'P0001';
  end if;
  if exists (select 1 from public.profiles p where p.email = v_email) then
    raise exception 'This person already has access.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.invites i where i.email = v_email and i.status = 'pending') then
    raise exception 'This person already has a pending invite.' using errcode = 'P0001';
  end if;

  insert into public.invites (email, staff_role, invited_by)
  values (v_email, p_role, (select auth.uid()))
  returning id into v_id;

  perform private.write_activity_log(null, 'staff.invite_created',
    jsonb_build_object('invite_id', v_id, 'email', v_email, 'role', p_role), false);
  return v_id;
end;
$$;

create function public.change_staff_role(p_user_id uuid, p_role public.staff_role)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_target public.profiles;
begin
  if not (select rls.is_staff_admin()) then
    raise exception 'Only a Staff admin can change staff roles.' using errcode = '42501';
  end if;
  if p_role is null then
    raise exception 'Please choose a staff role.' using errcode = 'P0001';
  end if;
  if p_user_id = (select auth.uid()) then
    raise exception 'You cannot change your own role.' using errcode = 'P0001';
  end if;

  select * into v_target from public.profiles p where p.user_id = p_user_id for update;
  if not found or v_target.staff_role is null then
    raise exception 'That person is not staff.' using errcode = 'P0001';
  end if;
  if v_target.staff_role = p_role then
    return;
  end if;

  update public.profiles set staff_role = p_role where user_id = p_user_id;
  perform private.write_activity_log(null, 'staff.role_changed',
    jsonb_build_object('user_id', p_user_id, 'email', v_target.email,
                       'old', jsonb_build_object('role', v_target.staff_role),
                       'new', jsonb_build_object('role', p_role)), false);
end;
$$;

-- ---------------------------------------------------------------------------
-- Function privileges: nothing by default, then exactly these
-- ---------------------------------------------------------------------------
revoke all on function public.check_signup_email(text), public.my_access(), public.accept_invite(),
  public.create_invite(text, public.company_role), public.revoke_invite(uuid),
  public.change_member_role(uuid, public.company_role),
  public.create_staff_invite(text, public.staff_role), public.change_staff_role(uuid, public.staff_role)
  from public, anon, authenticated, service_role;

grant execute on function public.check_signup_email(text) to anon, authenticated;
grant execute on function public.my_access(), public.accept_invite(),
  public.create_invite(text, public.company_role), public.revoke_invite(uuid),
  public.change_member_role(uuid, public.company_role),
  public.create_staff_invite(text, public.staff_role), public.change_staff_role(uuid, public.staff_role)
  to authenticated;
