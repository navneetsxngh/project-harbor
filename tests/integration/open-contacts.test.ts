// Step 4 against the real local Supabase, calling the API directly the way
// anyone could (no app): opening contacts, the shared daily cap under parallel
// requests, one record per company and person, refusals, staff opens, and
// usage matching the real opens. Needs `npm run up` (or the stack started).
//
// Two test companies with active plans, "Open Test A" and "Open Test B", are
// created once and kept. Every open this file makes belongs to one of them.
// The cap in settings is never changed (a change would be logged for good).
// Instead, filler records for Open Test B bring today's count up to a few
// below the cap. The test companies' records (filler included) and a cap
// alert this file caused are deleted again, even when a test fails. Log rows
// stay: the activity log cannot be deleted.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_FILE } from "../../scripts/lib/people-seed.mjs";
import { activatePlan, createAccount, seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
// Direct database connection: setup, looking at the result, and cleanup of
// rows this file made. Never used for the opens themselves.
const sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

const A = { domain: "it-open-a.test", name: "Open Test A (integration tests)" };
const B = { domain: "it-open-b.test", name: "Open Test B (integration tests)" };
const RESULT_COLUMNS = ["direct_phone", "email", "new_open", "on_dnc", "person_id", "status"];

type OpenRow = { status: string; person_id: string; email: string | null; direct_phone: string | null; on_dnc: boolean; new_open: boolean };
type Usage = { used: number; included: number; records_left: number; extra_records: number; extra_charges_cents: number };

function client(): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

async function open(c: SupabaseClient, personId: string | null, companyId?: string) {
  const args: Record<string, unknown> = { p_person_id: personId };
  if (companyId !== undefined) args.p_company_id = companyId;
  const { data, error } = await c.rpc("open_contact", args);
  return { row: (data as OpenRow[] | null)?.[0] ?? null, rows: data as OpenRow[] | null, error };
}

let companyA: string;
let companyB: string;
let globex: string;
let aOwner: SupabaseClient;
let aRecruiter: SupabaseClient;
let bRecruiter: SupabaseClient;
let globexRecruiter: SupabaseClient;
let acmeHiringManager: SupabaseClient;
let operator: SupabaseClient;
let operatorId: string;

async function todayOpens(): Promise<number> {
  const [r] = await sql`
    select count(*)::int as n from public.contact_opens
     where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date`;
  return r.n;
}

/** Records the tests opened through the API (filler records have no opener). */
async function testOpens(): Promise<number> {
  const [r] = await sql`
    select count(*)::int as n from public.contact_opens
     where company_id in (${companyA}, ${companyB}) and opened_by is not null`;
  return r.n;
}

async function cap(): Promise<number> {
  const [r] = await sql`select daily_open_cap from public.settings`;
  return r.daily_open_cap;
}

async function todayAlert(): Promise<boolean> {
  const [r] = await sql`
    select count(*)::int as n from public.staff_alerts
     where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  return r.n > 0;
}

/** Deletes only what this file made: the test companies' records and its cap alert. Safe to call twice. */
async function cleanUp(alertWasThere: boolean) {
  await sql`delete from public.contact_opens where company_id in (${companyA}, ${companyB})`;
  if (!alertWasThere) {
    await sql`delete from public.staff_alerts
               where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  }
}

/**
 * Runs a test body with exactly `room` new opens left today, and always cleans
 * up after. Filler records for Open Test B (with no opener) take up the rest.
 * The body gets the database time it started at: log rows from earlier runs
 * stay (the log is append-only), so log checks look only at rows written since.
 */
async function withRoom<T>(room: number, body: (since: Date) => Promise<T>): Promise<T> {
  const alertWasThere = await todayAlert();
  try {
    const fill = (await cap()) - (await todayOpens()) - room;
    if (fill < 0) throw new Error(`Only ${room + fill} new opens are left today and this test needs ${room}. Run it after midnight US Central time.`);
    await sql`
      insert into public.contact_opens (company_id, person_id)
      select ${companyB}, p.id from public.people p
       where p.has_email
         and not exists (select 1 from public.contact_opens o where o.company_id = ${companyB} and o.person_id = p.id)
       order by p.id desc
       limit ${fill}`;
    expect(await todayOpens()).toBe((await cap()) - room);
    const [{ now }] = await sql`select now()`;
    return await body(now as Date);
  } finally {
    await cleanUp(alertWasThere);
  }
}

/** Searchable people that neither test company has opened. */
async function freshPeople(n: number, where = sql`true`): Promise<string[]> {
  const rows = await sql`
    select p.id from public.people p
     where p.has_email and ${where}
       and not exists (select 1 from public.contact_opens o where o.person_id = p.id and o.company_id in (${companyA}, ${companyB}))
     order by p.id
     limit ${n}`;
  expect(rows.length).toBe(n);
  return rows.map((r) => r.id as string);
}

beforeAll(async () => {
  await seedAccounts(sql);
  for (const c of [A, B]) {
    await createAccount(sql, { email: `owner@${c.domain}`, fullName: "Test Owner", companyName: c.name, companyRole: "owner" });
    await createAccount(sql, { email: `recruiter@${c.domain}`, fullName: "Test Recruiter", company: c.domain, companyRole: "recruiter" });
    await activatePlan(sql, c.domain);
  }
  const ids = await sql`select domain, id from public.companies where domain in (${A.domain}, ${B.domain}, 'globex.test')`;
  const id = (d: string) => ids.find((r) => r.domain === d)!.id as string;
  companyA = id(A.domain);
  companyB = id(B.domain);
  globex = id("globex.test");

  // A crashed earlier run may have left opens behind; start clean.
  await cleanUp(true);

  [aOwner, aRecruiter, bRecruiter, globexRecruiter, acmeHiringManager, operator] = await Promise.all([
    signedIn(`owner@${A.domain}`),
    signedIn(`recruiter@${A.domain}`),
    signedIn(`recruiter@${B.domain}`),
    signedIn("recruiter@globex.test"),
    signedIn("hiring.manager@acme.test"),
    signedIn("operator@harbor-staff.test"),
  ]);
  operatorId = (await operator.auth.getUser()).data.user!.id;
});

afterAll(async () => {
  if (companyA) await cleanUp(true);
  await sql.end();
});

describe("the daily cap under parallel requests", () => {
  it("never goes past the cap when two companies send 60 opens at once", async () => {
    await withRoom(5, async () => {
      const before = await todayOpens();
      const limit = await cap();
      expect(before).toBe(limit - 5);
      const people = await freshPeople(60);
      const results = await Promise.all(people.map((id, i) => open(i % 2 ? bRecruiter : aRecruiter, id)));

      expect(results.map((r) => r.error).filter(Boolean)).toEqual([]);
      const statuses = results.map((r) => r.row!.status);
      expect(statuses.filter((s) => s === "opened")).toHaveLength(5);
      expect(statuses.filter((s) => s === "cap_reached")).toHaveLength(55);
      for (const r of results.filter((x) => x.row!.status === "cap_reached")) {
        expect(r.row).toMatchObject({ email: null, direct_phone: null, new_open: false });
      }

      expect(await testOpens()).toBe(5);
      expect(await todayOpens()).toBe(limit);
      const alerts = await sql`
        select status from public.staff_alerts
         where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
      expect(alerts.map((a) => a.status)).toEqual(["saved"]);

      // Reopening at the cap is free and still works.
      const openedByA = results.find((r, i) => i % 2 === 0 && r.row!.status === "opened");
      if (openedByA) {
        const again = await open(aOwner, openedByA.row!.person_id);
        expect(again.row).toMatchObject({ status: "already_opened", new_open: false });
        expect(again.row!.email).toContain("@");
        expect(await todayOpens()).toBe(limit);
      }
    });
    expect(await testOpens()).toBe(0);
  });

  it("uses one record when two people open the same contact at once", async () => {
    await withRoom(50, async (since) => {
      const before = await todayOpens();
      const [person] = await freshPeople(1);
      const results = await Promise.all(Array.from({ length: 20 }, (_, i) => open(i % 2 ? aOwner : aRecruiter, person)));

      expect(results.map((r) => r.error).filter(Boolean)).toEqual([]);
      const statuses = results.map((r) => r.row!.status).sort();
      expect(statuses.filter((s) => s === "opened")).toHaveLength(1);
      expect(statuses.filter((s) => s === "already_opened")).toHaveLength(19);
      const emails = new Set(results.map((r) => r.row!.email));
      expect(emails.size).toBe(1);
      expect([...emails][0]).toContain("@");

      const [rows] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${companyA} and person_id = ${person}`;
      expect(rows.n).toBe(1);
      expect(await todayOpens()).toBe(before + 1);
      const [logs] = await sql`
        select count(*)::int as n from public.activity_log
         where company_id = ${companyA} and action = 'contact.opened' and details->>'person_id' = ${person}
           and created_at >= ${since}`;
      expect(logs.n).toBe(1);
    });
  });
});

describe("refused opens, through the API directly", () => {
  it("refuses unknown ids, people with no email, wrong roles and other companies, using no record", async () => {
    await withRoom(50, async () => {
      const today = await todayOpens();
      const [{ id: noEmail }] = await sql`select id from public.people where not has_email order by id limit 1`;
      const [person] = await freshPeople(1);
      const [globexBefore] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${globex}`;

      const cases: [string, Promise<Awaited<ReturnType<typeof open>>>, string][] = [
        ["recruiter, unknown id", open(aRecruiter, randomUUID()), "P0002"],
        ["recruiter, no email", open(aRecruiter, noEmail), "P0002"],
        ["recruiter, no id", open(aRecruiter, null), "P0002"],
        ["staff, no customer", open(operator, person), "22023"],
        ["staff, unknown customer", open(operator, person, randomUUID()), "22023"],
        ["staff, unknown id", open(operator, randomUUID(), companyA), "P0002"],
        ["staff, no email", open(operator, noEmail, companyA), "P0002"],
        ["hiring manager", open(acmeHiringManager, person), "42501"],
        ["other company's id", open(globexRecruiter, person, companyA), "42501"],
      ];
      for (const [label, call, code] of cases) {
        const { rows, error } = await call;
        expect(error?.code, label).toBe(code);
        expect(rows, label).toBeNull();
      }

      const anon = await open(client(), person);
      expect(anon.error).not.toBeNull();
      expect(anon.rows).toBeNull();

      const noPlan = await open(globexRecruiter, person);
      expect(noPlan.error).toBeNull();
      expect(noPlan.row).toMatchObject({ status: "no_plan", email: null, direct_phone: null, new_open: false });

      expect(await testOpens()).toBe(0);
      expect(await todayOpens()).toBe(today);
      const [globexAfter] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${globex}`;
      expect(globexAfter.n).toBe(globexBefore.n);
    });
  });
});

describe("what an open shows", () => {
  it("never returns a mobile or untyped number from the seed file, and logs no email or phone", async () => {
    // Read the file independently of the loader.
    const lines = readFileSync(SEED_FILE, "utf8").trim().split(/\r?\n/);
    const header = lines.shift()!.split(",");
    const col = (name: string) => header.indexOf(name);
    const hidden = new Set<string>();
    const direct = new Set<string>();
    const typesByEmail = new Map<string, Set<string>>();
    for (const line of lines) {
      const cells = line.split(",");
      const digits = cells[col("phone")].replace(/\D/g, "");
      const type = cells[col("phone_type")].trim().toLowerCase();
      const email = cells[col("email")].trim().toLowerCase();
      if (digits) (type === "direct" ? direct : hidden).add(digits);
      if (email && digits) {
        const set = typesByEmail.get(email) ?? new Set<string>();
        set.add(type || "blank");
        typesByEmail.set(email, set);
      }
    }
    const onlyMobile = [...typesByEmail].filter(([, t]) => !t.has("direct") && t.has("mobile")).map(([e]) => e);
    const onlyBlank = [...typesByEmail].filter(([, t]) => t.size === 1 && t.has("blank")).map(([e]) => e);
    const anyDirect = [...typesByEmail].filter(([, t]) => t.has("direct")).map(([e]) => e);
    expect(onlyMobile.length).toBeGreaterThan(10);
    expect(onlyBlank.length).toBeGreaterThan(10);

    const idsFor = async (emails: string[], n: number) => {
      const rows = await sql`
        select p.id from public.people p join private.contacts c on c.person_id = p.id
         where p.has_email and c.email in ${sql(emails)}
         order by p.id limit ${n}`;
      return rows.map((r) => r.id as string);
    };
    const mobileIds = await idsFor(onlyMobile, 10);
    const blankIds = await idsFor(onlyBlank, 10);
    const directIds = await idsFor(anyDirect, 20);

    await withRoom(60, async (since) => {
      const mobile = await Promise.all(mobileIds.map((id) => open(aRecruiter, id)));
      const blank = await Promise.all(blankIds.map((id) => open(aRecruiter, id)));
      const withDirect = await Promise.all(directIds.map((id) => open(aRecruiter, id)));
      const all = [...mobile, ...blank, ...withDirect];
      expect(all.map((r) => r.error).filter(Boolean)).toEqual([]);

      for (const r of all) {
        expect(Object.keys(r.row!).sort()).toEqual(RESULT_COLUMNS);
        const phone = r.row!.direct_phone;
        if (phone !== null) {
          expect(hidden.has(phone), `${phone} is mobile or untyped somewhere in the file`).toBe(false);
          expect(direct.has(phone)).toBe(true);
        }
      }
      expect(mobile.map((r) => r.row!.direct_phone)).toEqual(mobile.map(() => null));
      expect(blank.map((r) => r.row!.direct_phone)).toEqual(blank.map(() => null));
      expect(withDirect.some((r) => r.row!.direct_phone !== null)).toBe(true);

      const logs = await sql`
        select details::text as d from public.activity_log
         where company_id = ${companyA} and action = 'contact.opened'
           and details->>'person_id' in ${sql(all.map((r) => r.row!.person_id))}
           and created_at >= ${since}`;
      expect(logs).toHaveLength(all.length);
      for (const { d } of logs) {
        expect(d).not.toContain("@");
        for (const r of all) {
          expect(d).not.toContain(r.row!.email!);
          if (r.row!.direct_phone) expect(d).not.toContain(r.row!.direct_phone);
        }
      }
    });
  });

  it("lets staff open for a customer: the customer's record, logged as staff", async () => {
    await withRoom(10, async (since) => {
      const [person] = await freshPeople(1);
      const { row, error } = await open(operator, person, companyA);
      expect(error).toBeNull();
      expect(row).toMatchObject({ status: "opened", new_open: true });

      const [rec] = await sql`select opened_by from public.contact_opens where company_id = ${companyA} and person_id = ${person}`;
      expect(rec.opened_by).toBe(operatorId);

      // The customer's Owner sees it in their own log, marked as staff.
      const { data, error: logError } = await aOwner
        .from("activity_log")
        .select("actor_is_staff, actor_name, details")
        .eq("action", "contact.opened")
        .eq("details->>person_id", person)
        .gte("created_at", since.toISOString());
      expect(logError).toBeNull();
      expect(data).toEqual([expect.objectContaining({ actor_is_staff: true, actor_name: "Olly Operator" })]);

      // Staff opening for B does not touch A.
      const again = await open(operator, person, companyB);
      expect(again.row).toMatchObject({ status: "opened", new_open: true });
      const [a] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${companyA}`;
      expect(a.n).toBe(1);
    });
  });
});

describe("usage matches the real opens", () => {
  it("counts exactly the company's records this month, for the Owner only", async () => {
    await withRoom(10, async () => {
      const people = await freshPeople(3);
      for (const id of people) expect((await open(aRecruiter, id)).row!.status).toBe("opened");
      await open(aOwner, people[0]); // reopening is free

      const { data, error } = await aOwner.rpc("company_usage");
      expect(error).toBeNull();
      const usage = (data as Usage[])[0];
      const [real] = await sql`
        select count(*)::int as n from public.contact_opens
         where company_id = ${companyA}
           and opened_at >= date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago'`;
      const [s] = await sql`select included_records, extra_record_price_cents from public.settings`;
      expect(usage.used).toBe(real.n);
      expect(usage.used).toBe(3);
      expect(usage.included).toBe(s.included_records);
      expect(usage.records_left).toBe(Math.max(s.included_records - 3, 0));
      expect(usage.extra_charges_cents).toBe(Math.max(3 - s.included_records, 0) * s.extra_record_price_cents);

      const recruiterUsage = await aRecruiter.rpc("company_usage");
      expect(recruiterUsage.error?.code).toBe("42501");
      const otherCompany = await aOwner.rpc("company_usage", { p_company_id: companyB });
      expect(otherCompany.error?.code).toBe("42501");
    });
  });
});
