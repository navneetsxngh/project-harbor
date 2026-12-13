// Step 6 against the real local Supabase, through the API the way anyone
// could call it: double clicks on Add, two people sending one campaign at the
// same time, the shared daily cap across two campaigns at once, the outbox
// hidden from customers, and invite emails through the same connector.
//
// Two test companies with active plans, "Campaign Test A" and "Campaign Test B"
// (it-camp-a.test, it-camp-b.test), are created once and kept. Their
// campaigns, recipients, outbox rows, records and invites, the filler records
// and a cap alert this file caused are deleted again, even when a test fails.
// The cap in settings is never changed. Log rows stay: the log cannot be deleted.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runCampaignSend, sendInviteEmail } from "@/lib/email-outbox";
import { activatePlan, createAccount, seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

const A = { domain: "it-camp-a.test", name: "Campaign Test A (integration tests)" };
const B = { domain: "it-camp-b.test", name: "Campaign Test B (integration tests)" };

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

let companyA: string;
let companyB: string;
let aOwner: SupabaseClient;
let aRecruiter: SupabaseClient;
let bRecruiter: SupabaseClient;

async function cleanUp(alertWasThere: boolean) {
  const ids = [companyA, companyB];
  await sql`delete from public.email_outbox where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.campaign_recipients where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.campaigns where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.contact_opens where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.invites where company_id = any(${ids}::uuid[]) and email like 'inv-%'`;
  if (!alertWasThere) {
    await sql`delete from public.staff_alerts where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  }
}

async function todayAlert(): Promise<boolean> {
  const [r] = await sql`select count(*)::int as n from public.staff_alerts
                         where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  return r.n > 0;
}

async function todayOpens(): Promise<number> {
  const [r] = await sql`select count(*)::int as n from public.contact_opens
                         where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date`;
  return r.n;
}

/** Searchable people, not do-not-contact, that neither test company has opened. */
async function freshPeople(n: number, dnc = false): Promise<string[]> {
  const rows = await sql`
    select p.id from public.people p
     where p.has_email and p.on_dnc = ${dnc}
       and not exists (select 1 from public.contact_opens o where o.person_id = p.id and o.company_id in (${companyA}, ${companyB}))
     order by p.id limit ${n}`;
  expect(rows.length).toBe(n);
  return rows.map((r) => r.id as string);
}

async function newCampaign(c: SupabaseClient, name: string): Promise<string> {
  const { data, error } = await c.rpc("create_campaign", { p_name: name });
  expect(error).toBeNull();
  return data as string;
}

beforeAll(async () => {
  await seedAccounts(sql);
  for (const c of [A, B]) {
    await createAccount(sql, { email: `owner@${c.domain}`, fullName: "Camp Owner", companyName: c.name, companyRole: "owner" });
    await createAccount(sql, { email: `recruiter@${c.domain}`, fullName: "Camp Recruiter", company: c.domain, companyRole: "recruiter" });
    await activatePlan(sql, c.domain);
  }
  const ids = await sql`select domain, id from public.companies where domain in (${A.domain}, ${B.domain})`;
  companyA = ids.find((r) => r.domain === A.domain)!.id;
  companyB = ids.find((r) => r.domain === B.domain)!.id;
  await cleanUp(true);
  [aOwner, aRecruiter, bRecruiter] = await Promise.all([
    signedIn(`owner@${A.domain}`),
    signedIn(`recruiter@${A.domain}`),
    signedIn(`recruiter@${B.domain}`),
  ]);
});

afterAll(async () => {
  if (companyA) await cleanUp(true);
  await sql.end();
});

describe("adding people", () => {
  it("a double click (5 adds at once) adds each person once and uses each record once", async () => {
    const alertWasThere = await todayAlert();
    try {
      const people = [...(await freshPeople(3)), ...(await freshPeople(1, true))];
      const campaign = await newCampaign(aRecruiter, "Double click");
      const results = await Promise.all(
        Array.from({ length: 5 }, () => aRecruiter.rpc("add_to_campaign", { p_campaign_id: campaign, p_person_ids: people, p_max_new_opens: 3 })),
      );
      for (const r of results) expect(r.error).toBeNull();
      const added = results.map((r) => (r.data as { added: number }[])[0].added);
      expect(added.reduce((a, b) => a + b, 0)).toBe(4);

      const [rec] = await sql`select count(*)::int as n, count(*) filter (where status = 'blocked' and reason = 'Do not contact')::int as blocked
                                from public.campaign_recipients where campaign_id = ${campaign}`;
      expect(rec).toEqual({ n: 4, blocked: 1 });
      const [opens] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${companyA}`;
      expect(opens.n).toBe(3);
      const [dnc] = await sql`select count(*)::int as n from public.contact_opens where person_id = ${people[3]}`;
      expect(dnc.n).toBe(0);
    } finally {
      await cleanUp(alertWasThere);
    }
  });

  it("two companies adding at once never pass the shared daily cap: one is refused and opens nobody", async () => {
    const alertWasThere = await todayAlert();
    const filler: string[] = [];
    try {
      const [{ cap }] = await sql`select daily_open_cap as cap from public.settings`;
      const room = 3;
      const fill = cap - (await todayOpens()) - room;
      if (fill < 0) throw new Error(`Only ${room + fill} new opens are left today and this test needs ${room}. Run it after midnight US Central time.`);
      const rows = await sql`
        insert into public.contact_opens (company_id, person_id)
        select ${companyB}, p.id from public.people p
         where p.has_email and not exists (select 1 from public.contact_opens o where o.company_id = ${companyB} and o.person_id = p.id)
         order by p.id desc limit ${fill} returning id`;
      filler.push(...rows.map((r) => String(r.id)));
      expect(await todayOpens()).toBe(cap - room);

      const people = await freshPeople(6);
      const [ca, cb] = await Promise.all([newCampaign(aRecruiter, "Cap A"), newCampaign(bRecruiter, "Cap B")]);
      const [ra, rb] = await Promise.all([
        aRecruiter.rpc("add_to_campaign", { p_campaign_id: ca, p_person_ids: people.slice(0, 3), p_max_new_opens: 3 }),
        bRecruiter.rpc("add_to_campaign", { p_campaign_id: cb, p_person_ids: people.slice(3), p_max_new_opens: 3 }),
      ]);
      const statuses = [ra, rb].map((r) => (r.data as { status: string; opens_left_today: number | null }[])[0]);
      expect(statuses.map((s) => s.status).sort()).toEqual(["added", "cap_reached"]);
      expect(statuses.find((s) => s.status === "cap_reached")!.opens_left_today).toBe(0);
      expect(await todayOpens()).toBe(cap);

      const refused = statuses[0].status === "cap_reached" ? ca : cb;
      const [r] = await sql`select count(*)::int as n from public.campaign_recipients where campaign_id = ${refused}`;
      expect(r.n).toBe(0);
    } finally {
      if (filler.length) await sql`delete from public.contact_opens where id = any(${filler}::bigint[])`;
      await cleanUp(alertWasThere);
    }
  });
});

describe("sending", () => {
  it("two people sending the same campaign at once, each clicking twice, send each email once", async () => {
    const alertWasThere = await todayAlert();
    try {
      const people = [...(await freshPeople(6)), ...(await freshPeople(1, true))];
      const campaign = await newCampaign(aRecruiter, "Two senders");
      const add = await aRecruiter.rpc("add_to_campaign", { p_campaign_id: campaign, p_person_ids: people, p_max_new_opens: 6 });
      expect(add.error).toBeNull();
      expect((await aRecruiter.rpc("save_campaign_email", { p_campaign_id: campaign, p_subject: "Hello", p_body: "A role for you" })).error).toBeNull();

      const results = await Promise.all([
        runCampaignSend(aRecruiter, campaign, true),
        runCampaignSend(aOwner, campaign, true),
        runCampaignSend(aRecruiter, campaign, true),
        runCampaignSend(aOwner, campaign, true),
      ]);
      for (const r of results) expect(r.ok).toBe(true);
      const claimed = results.reduce((n, r) => n + (r.ok ? r.claimed : 0), 0);
      expect(claimed).toBe(6);

      const outbox = await sql`select recipient_id, status, mode from public.email_outbox where campaign_id = ${campaign}`;
      expect(outbox.length).toBe(6);
      expect(new Set(outbox.map((o) => o.recipient_id)).size).toBe(6);
      expect(outbox.every((o) => o.mode === "test")).toBe(true);
      const recipients = await sql`select status, count(*)::int as n from public.campaign_recipients where campaign_id = ${campaign} group by status order by status`;
      expect(recipients).toEqual([
        { status: "blocked", n: 1 },
        { status: "failed", n: 1 },
        { status: "sent", n: 5 },
      ]);
      const [c] = await sql`select status from public.campaigns where id = ${campaign}`;
      expect(c.status).toBe("sent");
      const [log] = await sql`select count(*)::int as n from public.activity_log where action = 'campaign.sent' and details->>'campaign_id' = ${campaign}`;
      expect(log.n).toBe(1);

      // Sending again later does nothing.
      const again = await runCampaignSend(aOwner, campaign, false);
      expect(again).toEqual({ ok: true, status: "already_sent", claimed: 0 });
      const [n] = await sql`select count(*)::int as n from public.email_outbox where campaign_id = ${campaign}`;
      expect(n.n).toBe(6);
    } finally {
      await cleanUp(alertWasThere);
    }
  });

  it("customers never read the outbox, and a claim carries no address", async () => {
    const alertWasThere = await todayAlert();
    try {
      const people = await freshPeople(2);
      const campaign = await newCampaign(aRecruiter, "No addresses");
      await aRecruiter.rpc("add_to_campaign", { p_campaign_id: campaign, p_person_ids: people, p_max_new_opens: 2 });
      await aRecruiter.rpc("save_campaign_email", { p_campaign_id: campaign, p_subject: "Hi", p_body: "Body" });
      expect((await aRecruiter.rpc("start_campaign_send", { p_campaign_id: campaign, p_test_fail_one: false })).error).toBeNull();
      const { data: claims } = await aRecruiter.rpc("claim_campaign_emails", { p_campaign_id: campaign, p_limit: 1 });
      expect(Object.keys((claims as object[])[0]).sort()).toEqual(["claim_token", "mode", "outbox_id", "test_fail"]);
      expect(JSON.stringify(claims)).not.toContain("@");

      for (const c of [aOwner, aRecruiter, bRecruiter]) {
        const { data } = await c.from("email_outbox").select("*");
        expect(data).toEqual([]);
      }
      // Another company cannot claim or see this campaign.
      const other = await bRecruiter.rpc("claim_campaign_emails", { p_campaign_id: campaign, p_limit: 5 });
      expect(other.error?.code).toBe("P0002");
      expect((await bRecruiter.from("campaign_recipients").select("id").eq("campaign_id", campaign)).data).toEqual([]);
    } finally {
      await cleanUp(alertWasThere);
    }
  });
});

describe("invite emails", () => {
  it("go through the email connector in test mode, once", async () => {
    const email = `inv-${randomUUID().slice(0, 8)}@${A.domain}`;
    try {
      const { data: inviteId, error } = await aOwner.rpc("create_invite", { p_email: email, p_role: "recruiter" });
      expect(error).toBeNull();
      const sent = await sendInviteEmail(aOwner, inviteId as string, `http://localhost:3000/sign-up?email=${encodeURIComponent(email)}`);
      expect(sent).toEqual({ ok: true, mode: "test" });
      const rows = await sql`select kind, status, mode, to_email from public.email_outbox where invite_id = ${inviteId}`;
      expect(rows).toEqual([{ kind: "invite", status: "sent", mode: "test", to_email: email }]);

      const again = await sendInviteEmail(aOwner, inviteId as string, "http://localhost:3000/sign-up");
      expect(again.ok).toBe(false);
      const byRecruiter = await sendInviteEmail(aRecruiter, inviteId as string, "http://localhost:3000/sign-up");
      expect(byRecruiter.ok).toBe(false);
    } finally {
      await cleanUp(true);
    }
  });
});
