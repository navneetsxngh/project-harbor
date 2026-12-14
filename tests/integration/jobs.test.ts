// F6 jobs against the real local Supabase, through the API the way anyone
// could call it: publishing a job with many clicks from two people at once
// posts once; a post that fails on purpose keeps the draft and can be tried
// again; live mode is refused; another company cannot read or change a job;
// staff work for a customer and are shown as staff.
//
// Two test companies, "Jobs Test A" and "Jobs Test B" (it-jobs-a.test,
// it-jobs-b.test), are created once and kept. Their jobs, posts and history
// are deleted again, even when a test fails. Log rows stay: the log cannot be deleted.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_MODE_REFUSED } from "@/lib/connectors/mode";
import { TEST_FAIL_ERROR } from "@/lib/connectors/job-board";
import { runJobPublish } from "@/lib/job-posting";
import { createAccount, seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

const A = { domain: "it-jobs-a.test", name: "Jobs Test A (integration tests)" };
const B = { domain: "it-jobs-b.test", name: "Jobs Test B (integration tests)" };

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

let companyA = "";
let companyB = "";
let aOwner: SupabaseClient;
let aRecruiter: SupabaseClient;
let aHm: SupabaseClient;
let bRecruiter: SupabaseClient;
let operator: SupabaseClient;
let staffAdmin: SupabaseClient;

async function cleanUp() {
  const ids = [companyA, companyB].filter(Boolean);
  if (ids.length === 0) return;
  await sql`delete from public.job_events where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.job_board_posts where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.jobs where company_id = any(${ids}::uuid[])`;
}

async function newJob(c: SupabaseClient, title = "Chief Financial Officer", company?: string): Promise<string> {
  const { data, error } = await c.rpc("create_job", {
    p_title: title,
    p_location: "Dallas, TX",
    p_pay_min: 180000,
    p_pay_max: 220000,
    p_description: "Lead finance for a SaaS company.",
    ...(company ? { p_company_id: company } : {}),
  });
  expect(error).toBeNull();
  return data as string;
}

beforeAll(async () => {
  await seedAccounts(sql);
  for (const c of [A, B]) {
    await createAccount(sql, { email: `owner@${c.domain}`, fullName: "Jobs Owner", companyName: c.name, companyRole: "owner" });
    await createAccount(sql, { email: `recruiter@${c.domain}`, fullName: "Jobs Recruiter", company: c.domain, companyRole: "recruiter" });
  }
  await createAccount(sql, { email: `hm@${A.domain}`, fullName: "Jobs Hiring Manager", company: A.domain, companyRole: "hiring_manager" });
  const ids = await sql`select domain, id from public.companies where domain in (${A.domain}, ${B.domain})`;
  companyA = ids.find((r) => r.domain === A.domain)!.id;
  companyB = ids.find((r) => r.domain === B.domain)!.id;
  await cleanUp();
  [aOwner, aRecruiter, aHm, bRecruiter, operator, staffAdmin] = await Promise.all([
    signedIn(`owner@${A.domain}`),
    signedIn(`recruiter@${A.domain}`),
    signedIn(`hm@${A.domain}`),
    signedIn(`recruiter@${B.domain}`),
    signedIn("operator@harbor-staff.test"),
    signedIn("admin@harbor-staff.test"),
  ]);
});

afterAll(async () => {
  await cleanUp();
  await sql.end();
});

describe("publishing a job", () => {
  it("twenty clicks from two people at once post it once", async () => {
    const id = await newJob(aRecruiter);
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => runJobPublish(i % 2 ? aOwner : aRecruiter, id)));

    expect(results.filter((r) => !r.ok)).toEqual([]);
    const outcomes = results.map((r) => (r.ok ? r.outcome : "error"));
    expect(outcomes.filter((o) => o === "published")).toHaveLength(1);
    expect(outcomes.every((o) => ["published", "already_published", "in_progress"].includes(o))).toBe(true);

    const posts = await sql`select status, mode, attempts from public.job_board_posts where job_id = ${id}`;
    expect(posts).toEqual([{ status: "posted", mode: "test", attempts: 1 }]);
    const [job] = await sql`select status from public.jobs where id = ${id}`;
    expect(job.status).toBe("published");
    const [ev] = await sql`select count(*)::int as n from public.job_events where job_id = ${id} and kind = 'published'`;
    expect(ev.n).toBe(1);
    const [log] = await sql`select count(*)::int as n from public.activity_log where action = 'job.published' and details->>'job_id' = ${id}`;
    expect(log.n).toBe(1);
  });

  it("a post that fails on purpose keeps the draft, and trying again publishes it", async () => {
    const id = await newJob(aRecruiter, "Controller");
    const failed = await runJobPublish(aRecruiter, id, true);
    expect(failed).toEqual({ ok: true, outcome: "failed", status: "draft", error: TEST_FAIL_ERROR });
    expect(await sql`select status, attempts, error from public.job_board_posts where job_id = ${id}`).toEqual([
      { status: "failed", attempts: 1, error: TEST_FAIL_ERROR },
    ]);

    const again = await runJobPublish(aRecruiter, id);
    expect(again).toEqual({ ok: true, outcome: "published", status: "published" });
    expect(await sql`select status, attempts, error, mode from public.job_board_posts where job_id = ${id}`).toEqual([
      { status: "posted", attempts: 2, error: null, mode: "test" },
    ]);
    const events = await sql`select kind from public.job_events where job_id = ${id} order by created_at, id`;
    expect(events.map((e) => e.kind)).toEqual(["created", "publish_failed", "published"]);
  });

  it("live mode is refused with the reason, even for a Staff admin", async () => {
    const { error } = await staffAdmin.rpc("set_connector_mode", { p_name: "job_board", p_mode: "live" });
    expect(error?.message).toBe(LIVE_MODE_REFUSED);
    const [row] = await sql`select mode from public.connector_settings where name = 'job_board'`;
    expect(row.mode).toBe("test");
  });

  it("a Hiring manager can read jobs but not publish, edit or close them", async () => {
    const id = await newJob(aRecruiter, "Hiring manager check");
    const { data } = await aHm.from("jobs").select("id, title").eq("id", id);
    expect(data).toEqual([{ id, title: "Hiring manager check" }]);
    const publish = await runJobPublish(aHm, id);
    expect(publish.ok).toBe(false);
    if (!publish.ok) expect(publish.error.code).toBe("42501");
    const close = await aHm.rpc("close_job", { p_job_id: id });
    expect(close.error?.code).toBe("42501");
    const create = await aHm.rpc("create_job", { p_title: "x", p_location: "x", p_pay_min: 1, p_pay_max: 2, p_description: "x" });
    expect(create.error?.code).toBe("42501");
    const [job] = await sql`select status from public.jobs where id = ${id}`;
    expect(job.status).toBe("draft");
  });
});

describe("another company", () => {
  it("cannot read, publish, edit or close a job, even through the API", async () => {
    const id = await newJob(aRecruiter, "Separation check");
    for (const table of ["jobs", "job_board_posts", "job_events"]) {
      const { data, error } = await bRecruiter.from(table).select("*").eq("company_id", companyA);
      expect(error).toBeNull();
      expect(data).toEqual([]);
    }
    const publish = await runJobPublish(bRecruiter, id);
    expect(publish.ok ? publish.outcome : publish.error.message).toBe("Job not found.");
    const edit = await bRecruiter.rpc("update_job", {
      p_job_id: id, p_title: "Hacked", p_location: "x", p_pay_min: 1, p_pay_max: 2, p_description: "x",
    });
    expect(edit.error?.message).toBe("Job not found.");
    const close = await bRecruiter.rpc("close_job", { p_job_id: id });
    expect(close.error?.message).toBe("Job not found.");
    const create = await bRecruiter.rpc("create_job", {
      p_title: "x", p_location: "x", p_pay_min: 1, p_pay_max: 2, p_description: "x", p_company_id: companyA,
    });
    expect(create.error?.code).toBe("42501");
    const direct = await bRecruiter.from("jobs").update({ title: "Hacked" }).eq("id", id).select();
    expect(direct.data ?? []).toEqual([]);
    const [job] = await sql`select title, status from public.jobs where id = ${id}`;
    expect(job).toEqual({ title: "Separation check", status: "draft" });
  });
});

describe("staff working for a customer", () => {
  it("an Operator creates and publishes a job for a customer, shown to the customer as staff", async () => {
    const id = await newJob(operator, "VP Sales", companyA);
    const r = await runJobPublish(operator, id);
    expect(r).toEqual({ ok: true, outcome: "published", status: "published" });
    const { data: events } = await aRecruiter.from("job_events").select("kind, actor_name, actor_is_staff").eq("job_id", id).order("created_at");
    expect(events).toEqual([
      { kind: "created", actor_name: "Olly Operator", actor_is_staff: true },
      { kind: "published", actor_name: "Olly Operator", actor_is_staff: true },
    ]);
    const { data: log } = await aOwner.from("activity_log").select("action, actor_name, actor_is_staff").eq("company_id", companyA)
      .in("action", ["job.created", "job.published"]).filter("details->>job_id", "eq", id);
    expect(log).toHaveLength(2);
    for (const row of log ?? []) expect(row).toMatchObject({ actor_name: "Olly Operator", actor_is_staff: true });
  });
});
