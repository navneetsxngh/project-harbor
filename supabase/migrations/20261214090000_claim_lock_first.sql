-- claim_campaign_emails: pick and lock the ids first, then update them.
--
-- The first version updated `where o.id in (select ... limit n for update
-- skip locked)`. With a nested-loop plan, Postgres can run that subquery again
-- for each outer row. Rows the same statement has already updated are then
-- skipped by the lock, so each run returns the next n rows, and one call with
-- limit 3 could claim all 19 queued rows. Nobody got two emails (each row is
-- still claimed once, with one token), but the limit did not hold.
--
-- Now the ids are chosen and locked in one statement and kept in an array, and
-- only those rows are updated. Tested in
-- supabase/tests/database/12_claim_limit.test.sql with the nested-loop plan forced.
create or replace function public.claim_campaign_emails(p_campaign_id uuid, p_limit integer default 50)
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
  v_ids bigint[];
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

  -- Pick and lock at most p_limit rows, once.
  select coalesce(array_agg(s.id order by s.id), '{}')
    into v_ids
    from (select x.id from public.email_outbox x
           where x.campaign_id = v_c.id and x.status = 'queued'
           order by x.id
           limit greatest(coalesce(p_limit, 50), 1)
           for update skip locked) s;

  -- Then claim exactly those rows.
  for v_row in
    update public.email_outbox o
       set status = 'sending', claim_token = gen_random_uuid(), claimed_at = now()
     where o.id = any (v_ids) and o.status = 'queued'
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
