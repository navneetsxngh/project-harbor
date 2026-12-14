-- Step 8: the staff console (F7; DECISIONS.md "Staff console: how it is built").
--
--   staff_overview  Staff only. Open requests (and how many nobody took yet),
--                   new customers (companies created in the last 7 days),
--                   records opened today by every customer together, the
--                   daily cap from settings, and saved staff alerts.
--   set_daily_cap   Staff admin only. Saves settings.daily_open_cap; the
--                   settings trigger logs the change for staff (who, old and
--                   new). open_contact and add_to_campaign read the cap on
--                   every call, so it works at once, even below today's opens.
--
-- Connector modes already go through public.set_connector_mode (step 6),
-- which only a Staff admin may call and which refuses live with the reason.

create function public.staff_overview()
returns table (
  open_requests integer,
  unassigned_requests integer,
  new_customers integer,
  opened_today integer,
  daily_cap integer,
  saved_alerts integer
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not coalesce((select rls.is_staff()), false) then
    raise exception 'Only Harbor staff can see the overview.' using errcode = '42501';
  end if;
  return query
  select (select count(*)::int from public.requests r where r.status <> 'done'),
         (select count(*)::int from public.requests r where r.status <> 'done' and r.assigned_to is null),
         (select count(*)::int from public.companies c where c.created_at >= now() - interval '7 days'),
         private.opens_on_day(private.central_day(now())),
         (select s.daily_open_cap from public.settings s),
         (select count(*)::int from public.staff_alerts a where a.status = 'saved');
end;
$$;

create function public.set_daily_cap(p_cap integer)
returns integer
language plpgsql
volatile
security definer
set search_path = ''
as $$
begin
  if not coalesce((select rls.is_staff_admin()), false) then
    raise exception 'Only a Staff admin can change the daily cap.' using errcode = '42501';
  end if;
  if p_cap is null or p_cap < 1 then
    raise exception 'The daily cap must be a whole number of at least 1.' using errcode = '22023';
  end if;
  -- The settings trigger logs a real change (staff only), and nothing for
  -- a save without a change.
  update public.settings set daily_open_cap = p_cap where daily_open_cap is distinct from p_cap;
  return (select s.daily_open_cap from public.settings s);
end;
$$;

revoke all on function public.staff_overview(), public.set_daily_cap(integer) from public, anon, authenticated, service_role;
grant execute on function public.staff_overview(), public.set_daily_cap(integer) to authenticated;
