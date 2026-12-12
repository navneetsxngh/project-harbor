-- Step 2: sign-up rules, enforced in the database so they hold even when
-- someone calls Supabase Auth directly and skips the app.
--
--   * the before-user-created hook refuses free mail domains, the staff
--     domain without a staff invite, and a domain that already has a company
--     without an invite for that exact email;
--   * confirming an email (email_confirmed_at set) creates the company with
--     the person as Owner, or joins them with the role on their invite.
--     Role and company never come from user metadata;
--   * someone who confirmed but got no company (the domain was taken in the
--     meantime) sees why, and joins normally if they are invited later;
--   * an unconfirmed sign-up does not reserve a domain;
--   * a member cannot move their login to another email domain.
begin;
create extension if not exists pgtap with schema extensions;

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

-- Use after `reset role`: clears the signed-in user so later steps run as nobody.
create function tests.logout() returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', '', true);
end $$;

-- What Supabase Auth sends to the hook (only the fields we read matter).
create function tests.hook(p_email text) returns jsonb language sql as $$
  select hooks.before_user_created(jsonb_build_object(
    'metadata', jsonb_build_object('name', 'before-user-created', 'ip_address', '127.0.0.1'),
    'user', jsonb_build_object('id', gen_random_uuid(), 'email', p_email, 'aud', 'authenticated',
                               'app_metadata', '{"provider":"email","providers":["email"]}'::jsonb,
                               'user_metadata', '{}'::jsonb)));
$$;

-- A user as Supabase Auth would store it. Inserted as the table owner, which
-- skips the hook, so these tests also prove the confirm step re-checks every rule.
create function tests.new_user(p_id uuid, p_email text, p_meta jsonb default '{}', p_confirmed boolean default false)
returns void language sql as $$
  insert into auth.users (id, email, raw_user_meta_data, email_confirmed_at)
  values (p_id, p_email, p_meta, case when p_confirmed then now() end);
$$;

create function tests.confirm(p_id uuid) returns void language sql as $$
  update auth.users set email_confirmed_at = now() where id = p_id;
$$;

grant execute on all functions in schema tests to anon, authenticated, service_role;

select plan(70);

-- ---------------------------------------------------------------------------
-- The hook and the shared check are wired up safely
-- ---------------------------------------------------------------------------
select has_function('hooks', 'before_user_created', array['jsonb'], 'hooks.before_user_created(jsonb) exists');
select ok(has_function_privilege('supabase_auth_admin', 'hooks.before_user_created(jsonb)', 'EXECUTE'),
  'Supabase Auth can run the sign-up hook');
select ok(not has_function_privilege('anon', 'hooks.before_user_created(jsonb)', 'EXECUTE'), 'anon cannot run the hook');
select ok(not has_function_privilege('authenticated', 'hooks.before_user_created(jsonb)', 'EXECUTE'), 'authenticated cannot run the hook');
select ok(not has_function_privilege('service_role', 'hooks.before_user_created(jsonb)', 'EXECUTE'), 'service_role cannot run the hook');
select ok(not has_schema_privilege('anon', 'hooks', 'USAGE'), 'the hooks schema is not reachable by anon');
select ok(not has_schema_privilege('authenticated', 'hooks', 'USAGE'), 'the hooks schema is not reachable by authenticated');
select is((select staff_domain from private.auth_settings), 'harbor-staff.test', 'the staff domain is stored in the database');

-- ---------------------------------------------------------------------------
-- Free mail domains are refused (list lives in private.free_email_domains)
-- ---------------------------------------------------------------------------
select is(tests.hook(e) -> 'error' ->> 'http_code', '403', 'hook refuses ' || e)
  from unnest(array['someone@gmail.com', 'someone@outlook.com', 'someone@yahoo.com', 'someone@hotmail.com',
                    'someone@icloud.com', 'someone@aol.com', 'someone@proton.me', 'someone@googlemail.com']) as e;
select is(tests.hook('Someone@GMAIL.com') -> 'error' ->> 'http_code', '403', 'hook refuses a free domain in capitals');
select matches(tests.hook('someone@gmail.com') -> 'error' ->> 'message', 'work email',
  'the refusal tells the person to use a work email');
select is(tests.hook('not-an-email') -> 'error' ->> 'http_code', '403', 'hook refuses something that is not an email');
select is(tests.hook('founder@fresh.test'), '{}'::jsonb, 'hook allows a work email on a new domain');
select is(public.check_signup_email('someone@gmail.com'), 'free_domain', 'check_signup_email reports a free domain');
select is(public.check_signup_email('founder@fresh.test'), 'ok', 'check_signup_email allows a new domain');

-- anon (the sign-up form) can use the check, and only gets a reason code back
select tests.login_anon();
select is(public.check_signup_email('someone@yahoo.com'), 'free_domain', 'anon can run check_signup_email');
reset role; select tests.logout();

-- ---------------------------------------------------------------------------
-- Confirming an email creates the company, with this person as Owner.
-- The role and staff flag in the metadata are ignored.
-- ---------------------------------------------------------------------------
select tests.new_user('f0000000-0000-0000-0000-000000000001', 'founder@fresh.test',
  '{"full_name": "Fran Founder", "company_name": "Fresh Co", "company_role": "recruiter", "staff_role": "staff_admin", "company_id": "00000000-0000-0000-0000-00000000000a"}');

select is((select count(*)::int from public.companies where domain = 'fresh.test'), 0,
  'an unconfirmed sign-up does not create a company');
select is((select count(*)::int from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000001'), 0,
  'an unconfirmed sign-up has no profile');
select is(public.check_signup_email('second@fresh.test'), 'ok', 'an unconfirmed sign-up does not reserve the domain');

select tests.confirm('f0000000-0000-0000-0000-000000000001');

select is((select name from public.companies where domain = 'fresh.test'), 'Fresh Co',
  'confirming creates the company with the name given at sign-up');
select results_eq(
  $$select company_role::text, staff_role::text, full_name, email from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000001'$$,
  $$values ('owner', null::text, 'Fran Founder', 'founder@fresh.test')$$,
  'the founder becomes Owner; role, staff flag and company in the metadata are ignored'
);
select is((select p.company_id from public.profiles p where p.user_id = 'f0000000-0000-0000-0000-000000000001'),
          (select c.id from public.companies c where c.domain = 'fresh.test'),
  'the Owner belongs to the new company, not the one named in the metadata');
select results_eq(
  $$select action, actor_id, actor_is_staff, customer_visible from public.activity_log
     where company_id = (select id from public.companies where domain = 'fresh.test') order by id$$,
  $$values ('company.created', 'f0000000-0000-0000-0000-000000000001'::uuid, false, true),
           ('member.joined',   'f0000000-0000-0000-0000-000000000001'::uuid, false, true)$$,
  'the sign-up is logged as company created and member joined, by the new Owner'
);
select is((select details ->> 'role' from public.activity_log
            where action = 'member.joined' and actor_id = 'f0000000-0000-0000-0000-000000000001'), 'owner',
  'the join log row records the role');

-- Now the domain is taken: the hook and the check say so
select is(tests.hook('second@fresh.test') -> 'error' ->> 'http_code', '403', 'hook refuses a domain that already has a company');
select matches(tests.hook('second@fresh.test') -> 'error' ->> 'message', 'Owner',
  'the refusal tells the person to ask their Owner for an invite');
select is(public.check_signup_email('Second@Fresh.test'), 'domain_taken', 'check_signup_email reports a taken domain');

-- No company name given: the domain is used
select tests.new_user('f0000000-0000-0000-0000-000000000002', 'boss@noname.test', '{}', true);
select is((select name from public.companies where domain = 'noname.test'), 'noname.test',
  'with no company name the domain is used as the name (a confirmed insert works too)');

-- ---------------------------------------------------------------------------
-- An invited person joins with the role on the invite, not one they pick
-- ---------------------------------------------------------------------------
select tests.login('f0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.create_invite('Rita@Fresh.test', 'recruiter')$$, 'the Owner invites rita@fresh.test as Recruiter');
reset role; select tests.logout();

select is(tests.hook('rita@fresh.test'), '{}'::jsonb, 'hook allows the invited email on a taken domain');
select is(public.check_signup_email('rita@fresh.test'), 'ok', 'check_signup_email allows the invited email');
select is(tests.hook('other@fresh.test') -> 'error' ->> 'http_code', '403', 'the invite is for that exact email only');

select tests.new_user('f0000000-0000-0000-0000-000000000003', 'rita@fresh.test', '{"full_name": "Rita", "company_role": "owner"}');
select tests.confirm('f0000000-0000-0000-0000-000000000003');
select results_eq(
  $$select p.company_role::text, c.domain from public.profiles p join public.companies c on c.id = p.company_id
     where p.user_id = 'f0000000-0000-0000-0000-000000000003'$$,
  $$values ('recruiter', 'fresh.test')$$,
  'the invited person joins the inviting company as Recruiter (metadata asked for owner)'
);
select is((select status::text from public.invites where email = 'rita@fresh.test'), 'accepted', 'the invite is marked accepted');
select is((select count(*)::int from public.activity_log
            where action = 'member.joined' and actor_id = 'f0000000-0000-0000-0000-000000000003'
              and details ->> 'role' = 'recruiter' and details ->> 'via' = 'invite'), 1,
  'joining by invite is logged with the role');
select is((select count(*)::int from public.companies where domain = 'fresh.test'), 1, 'still one company for the domain');

-- A revoked invite no longer lets anyone in
select tests.login('f0000000-0000-0000-0000-000000000001');
select lives_ok($$select public.create_invite('gone@fresh.test', 'admin')$$, 'the Owner invites gone@fresh.test');
select lives_ok($$select public.revoke_invite((select id from public.invites where email = 'gone@fresh.test'))$$, 'and revokes it');
reset role; select tests.logout();
select is(tests.hook('gone@fresh.test') -> 'error' ->> 'http_code', '403', 'hook refuses an email whose invite was revoked');

-- ---------------------------------------------------------------------------
-- Staff: the staff domain needs a staff invite. A customer cannot become staff.
-- ---------------------------------------------------------------------------
select is(tests.hook('someone@harbor-staff.test') -> 'error' ->> 'http_code', '403',
  'hook refuses the staff domain without a staff invite');
select is(public.check_signup_email('someone@harbor-staff.test'), 'staff_domain', 'check_signup_email reports the staff domain');

insert into public.invites (email, staff_role) values ('first.admin@harbor-staff.test', 'staff_admin');
select is(tests.hook('first.admin@harbor-staff.test'), '{}'::jsonb, 'hook allows the staff domain with a staff invite');
select tests.new_user('f0000000-0000-0000-0000-000000000004', 'first.admin@harbor-staff.test', '{"company_name": "Sneaky"}');
select tests.confirm('f0000000-0000-0000-0000-000000000004');
select results_eq(
  $$select staff_role::text, company_id from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000004'$$,
  $$values ('staff_admin', null::uuid)$$,
  'the staff invitee becomes staff with the invited role and no company'
);
select is((select count(*)::int from public.companies where domain = 'harbor-staff.test'), 0, 'no company is created for the staff domain');
select results_eq(
  $$select company_id, customer_visible, details ->> 'role' from public.activity_log
     where action = 'staff.joined' and actor_id = 'f0000000-0000-0000-0000-000000000004'$$,
  $$values (null::uuid, false, 'staff_admin')$$,
  'a staff join is logged, staff only'
);

-- Someone who skips the hook (direct insert) still gets nothing on the staff domain
select tests.new_user('f0000000-0000-0000-0000-000000000005', 'sneaky@harbor-staff.test', '{"staff_role": "staff_admin"}', true);
select is((select count(*)::int from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000005'), 0,
  'a confirmed staff-domain user without an invite gets no profile');

-- ...and nothing on a free domain
select tests.new_user('f0000000-0000-0000-0000-000000000006', 'someone@gmail.com', '{"company_name": "Gmail Inc"}', true);
select is((select count(*)::int from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000006'), 0,
  'a confirmed free-domain user gets no profile');
select is((select count(*)::int from public.companies where domain = 'gmail.com'), 0, 'no company is ever created for a free domain');

-- ---------------------------------------------------------------------------
-- Race: two people on a new domain both sign up before either confirms.
-- The first to confirm is Owner. The second gets no company, sees why,
-- and joins normally once invited.
-- ---------------------------------------------------------------------------
select tests.new_user('f0000000-0000-0000-0000-000000000007', 'first@race.test', '{"company_name": "Race One"}');
select tests.new_user('f0000000-0000-0000-0000-000000000008', 'second@race.test', '{"company_name": "Race Two"}');
select tests.confirm('f0000000-0000-0000-0000-000000000007');
select tests.confirm('f0000000-0000-0000-0000-000000000008');

select is((select count(*)::int from public.companies where domain = 'race.test'), 1, 'one company per domain, even in a race');
select is((select name from public.companies where domain = 'race.test'), 'Race One', 'the first to confirm created it');
select is((select count(*)::int from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000008'), 0,
  'the second person has no company');

select tests.login('f0000000-0000-0000-0000-000000000008');
select results_eq(
  $$select public.my_access() ->> 'status', public.my_access() ->> 'reason', public.my_access() -> 'invite'$$,
  $$values ('no_access', 'domain_taken', 'null'::jsonb)$$,
  'they are told why: the domain already has a company, and there is no invite yet'
);
select is(public.accept_invite(), 'domain_taken', 'accepting with no invite does nothing');
reset role; select tests.logout();
select is((select count(*)::int from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000008'), 0,
  'still no company without an invite');

select tests.login('f0000000-0000-0000-0000-000000000007');
select lives_ok($$select public.create_invite('second@race.test', 'hiring_manager')$$,
  'the Owner can invite someone who already has a login but no company');
reset role; select tests.logout();

select tests.login('f0000000-0000-0000-0000-000000000008');
select results_eq(
  $$select public.my_access() -> 'invite' ->> 'company_name', public.my_access() -> 'invite' ->> 'role'$$,
  $$values ('Race One', 'hiring_manager')$$,
  'they now see the invite: company and role'
);
select is(public.accept_invite(), 'joined', 'they accept it');
select results_eq(
  $$select public.my_access() ->> 'status', public.my_access() ->> 'role'$$,
  $$values ('member', 'hiring_manager')$$,
  'they are now a member with the invited role'
);
reset role; select tests.logout();
select is((select count(*)::int from public.activity_log
            where action = 'member.joined' and actor_id = 'f0000000-0000-0000-0000-000000000008'), 1,
  'the late join is logged');

-- A free-domain login is told why too
select tests.login('f0000000-0000-0000-0000-000000000006');
select is(public.my_access() ->> 'reason', 'free_domain', 'a free-domain login is told why it has no company');
reset role; select tests.logout();

-- ---------------------------------------------------------------------------
-- A member cannot move their login to another domain
-- ---------------------------------------------------------------------------
select throws_ok($$update auth.users set email = 'founder@gmail.com' where id = 'f0000000-0000-0000-0000-000000000001'$$,
  'P0001', null, 'a member cannot change their email to another domain');
select lives_ok($$update auth.users set email = 'fran@fresh.test' where id = 'f0000000-0000-0000-0000-000000000001'$$,
  'a member can change their email within the same domain');
select is((select email from public.profiles where user_id = 'f0000000-0000-0000-0000-000000000001'), 'fran@fresh.test',
  'the profile email follows the change');

select * from finish();
rollback;
