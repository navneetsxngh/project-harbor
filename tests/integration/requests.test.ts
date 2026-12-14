// Step 7 against the real local Supabase, through the API the way anyone
// could call it: two staff taking the same request at once, the staff alert
// for a new request going out once through the connector in test mode,
// internal notes that customers cannot read, count or find in the log, and
// another company that cannot read or write a request.
//
// Two test companies, "Request Test A" and "Request Test B" (it-req-a.test,
// it-req-b.test), and a second Operator (it-req-op2@harbor-staff.test) are
// created once and kept. Their requests, updates, notes and alerts are
// deleted again, even when a test fails. Log rows stay: the log cannot be deleted.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { dispatchStaffAlerts } from "@/lib/staff-alerts";
import { createAccount, seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

const A = { domain: "it-req-a.test", name: "Request Test A (integration tests)" };
const B = { domain: "it-req-b.test", name: "Request Test B (integration tests)" };
const OP2 = { email: "it-req-op2@harbor-staff.test", fullName: "Ivy Second-Operator" };
const OP1_NAME = "Olly Operator";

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
let op1: SupabaseClient;
let op2: SupabaseClient;
const startedAt = new Date();

async function cleanUp() {
  const ids = [companyA, companyB].filter(Boolean);
  if (ids.length === 0) return;
  await sql`delete from public.staff_alerts where request_id in (select id from public.requests where company_id = any(${ids}::uuid[]))`;
  await sql`delete from public.request_internal_notes where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.request_updates where company_id = any(${ids}::uuid[])`;
  await sql`delete from public.requests where company_id = any(${ids}::uuid[])`;
}

async function newRequest(c: SupabaseClient, role = "CFO"): Promise<string> {
  const { data, error } = await c.rpc("create_request", { p_role_title: role, p_location: "Dallas, TX", p_headcount: 1, p_notes: "" });
  expect(error).toBeNull();
  return data as string;
}

beforeAll(async () => {
  await seedAccounts(sql);
  await createAccount(sql, { email: OP2.email, fullName: OP2.fullName, staffRole: "operator" });
  for (const c of [A, B]) {
    await createAccount(sql, { email: `owner@${c.domain}`, fullName: "Req Owner", companyName: c.name, companyRole: "owner" });
    await createAccount(sql, { email: `recruiter@${c.domain}`, fullName: "Req Recruiter", company: c.domain, companyRole: "recruiter" });
  }
  await createAccount(sql, { email: `hm@${A.domain}`, fullName: "Req Hiring Manager", company: A.domain, companyRole: "hiring_manager" });
  const ids = await sql`select domain, id from public.companies where domain in (${A.domain}, ${B.domain})`;
  companyA = ids.find((r) => r.domain === A.domain)!.id;
  companyB = ids.find((r) => r.domain === B.domain)!.id;
  await cleanUp();
  [aOwner, aRecruiter, aHm, bRecruiter, op1, op2] = await Promise.all([
    signedIn(`owner@${A.domain}`),
    signedIn(`recruiter@${A.domain}`),
    signedIn(`hm@${A.domain}`),
    signedIn(`recruiter@${B.domain}`),
    signedIn("operator@harbor-staff.test"),
    signedIn(OP2.email),
  ]);
});

afterAll(async () => {
  await cleanUp();
  await sql.end();
});

describe("taking a request", () => {
  it("two staff taking it at once (ten clicks): only one gets it", async () => {
    const id = await newRequest(aRecruiter);
    const results = await Promise.all(
      Array.from({ length: 10 }, (_, i) => (i % 2 === 0 ? op1 : op2).rpc("assign_request_to_me", { p_request_id: id })),
    );
    const assigned = results.filter((r) => r.data === "assigned");
    expect(assigned).toHaveLength(1);
    const winner = results.indexOf(assigned[0]) % 2 === 0 ? OP1_NAME : OP2.fullName;
    const loserCalls = results.filter((_, i) => (i % 2 === 0 ? OP1_NAME : OP2.fullName) !== winner);
    for (const r of loserCalls) {
      expect(r.error?.code).toBe("P0001");
      expect(r.error?.message).toBe(`${winner} already took this request.`);
    }
    for (const r of results.filter((_, i) => (i % 2 === 0 ? OP1_NAME : OP2.fullName) === winner && results[i] !== assigned[0])) {
      expect(r.data).toBe("already_yours");
    }
    const [row] = await sql`select assigned_name from public.requests where id = ${id}`;
    expect(row.assigned_name).toBe(winner);
    const [u] = await sql`select count(*)::int as n from public.request_updates where request_id = ${id} and kind = 'assigned'`;
    expect(u.n).toBe(1);
  });
});

describe("staff alerts", () => {
  it("a new request alerts staff once, through the connector in test mode", async () => {
    const id = await newRequest(aRecruiter, "COO");
    const [saved] = await sql`select status, mode from public.staff_alerts where request_id = ${id}`;
    expect(saved).toEqual({ status: "saved", mode: "test" });

    // Another company's server cannot send it.
    const other = await dispatchStaffAlerts(bRecruiter);
    expect(other.error).toBeUndefined();
    const [still] = await sql`select status from public.staff_alerts where request_id = ${id}`;
    expect(still.status).toBe("saved");

    // Company A's server sends A's saved alerts (this one, and any from the
    // test above). Staff dispatch is not used here: it would also send real
    // alerts saved in the local database.
    const first = await dispatchStaffAlerts(aRecruiter);
    expect(first.error).toBeUndefined();
    expect(first.failed).toBe(0);
    expect(first.sent).toBe(first.claimed);
    expect(first.claimed).toBeGreaterThanOrEqual(1);
    const again = await Promise.all([dispatchStaffAlerts(aRecruiter), dispatchStaffAlerts(aOwner)]);
    const [sent] = await sql`select status, mode, claim_token is not null as claimed from public.staff_alerts where request_id = ${id}`;
    expect(sent).toEqual({ status: "sent", mode: "test", claimed: true });
    expect(again.map((r) => r.claimed)).toEqual([0, 0]);
    const [alerts] = await sql`select count(*)::int as n from public.staff_alerts where request_id = ${id}`;
    expect(alerts.n).toBe(1);

    const log = await sql`select customer_visible, details->>'mode' as mode from public.activity_log
                           where action = 'staff_alert.sent' and details->>'request_id' = ${id}`;
    expect(log).toEqual([{ customer_visible: false, mode: "test" }]);
  });

  it("customers never read alerts", async () => {
    const { count, error } = await aOwner.from("staff_alerts").select("id", { count: "exact", head: true });
    expect(error).toBeNull();
    expect(count).toBe(0);
  });
});

describe("internal notes", () => {
  it("customers cannot read, count, embed or find them in the log", async () => {
    const id = await newRequest(aRecruiter, "Controller");
    const { error: noteError } = await op1.rpc("add_request_note", { p_request_id: id, p_body: "NOTE-INTEGRATION budget is low" });
    expect(noteError).toBeNull();

    for (const c of [aOwner, aRecruiter, aHm]) {
      const direct = await c.from("request_internal_notes").select("id", { count: "exact", head: true });
      expect(direct.count).toBe(0);
      const rows = await c.from("request_internal_notes").select("body").eq("request_id", id);
      expect(rows.data).toEqual([]);
      const embedded = await c.from("requests").select("id, request_internal_notes(count)").eq("id", id).single();
      expect(embedded.error).toBeNull();
      expect(embedded.data).toEqual({ id, request_internal_notes: [{ count: 0 }] });
      const updates = await c.from("request_updates").select("body").eq("request_id", id);
      expect(JSON.stringify(updates.data)).not.toContain("NOTE-INTEGRATION");
    }
    const log = await aOwner.from("activity_log").select("action, details").gte("created_at", startedAt.toISOString());
    expect(log.error).toBeNull();
    expect(log.data!.some((r) => r.action === "request.internal_note")).toBe(false);
    expect(JSON.stringify(log.data)).not.toContain("NOTE-INTEGRATION");

    const staffRead = await op2.from("request_internal_notes").select("body").eq("request_id", id);
    expect(staffRead.data).toEqual([{ body: "NOTE-INTEGRATION budget is low" }]);
  });
});

describe("both sides see every step", () => {
  it("the customer sees each status change and which staff member made it; Hiring managers only view", async () => {
    const id = await newRequest(aRecruiter, "VP Finance");
    expect((await op1.rpc("assign_request_to_me", { p_request_id: id })).error).toBeNull();
    for (const s of ["in_progress", "waiting_on_customer", "done"]) {
      expect((await op1.rpc("set_request_status", { p_request_id: id, p_status: s })).error).toBeNull();
    }
    const { data } = await aHm.from("request_updates").select("kind, from_status, to_status, actor_name, actor_is_staff").eq("request_id", id).order("created_at");
    expect(data).toEqual([
      { kind: "created", from_status: null, to_status: null, actor_name: "Req Recruiter", actor_is_staff: false },
      { kind: "assigned", from_status: null, to_status: null, actor_name: OP1_NAME, actor_is_staff: true },
      { kind: "status_changed", from_status: "new", to_status: "in_progress", actor_name: OP1_NAME, actor_is_staff: true },
      { kind: "status_changed", from_status: "in_progress", to_status: "waiting_on_customer", actor_name: OP1_NAME, actor_is_staff: true },
      { kind: "status_changed", from_status: "waiting_on_customer", to_status: "done", actor_name: OP1_NAME, actor_is_staff: true },
    ]);

    const hmCreate = await aHm.rpc("create_request", { p_role_title: "CFO", p_location: "Dallas", p_headcount: 1, p_notes: "" });
    expect(hmCreate.error?.code).toBe("42501");
    const hmMessage = await aHm.rpc("post_request_message", { p_request_id: id, p_body: "Hi" });
    expect(hmMessage.error?.code).toBe("42501");
    const hmMove = await aHm.rpc("set_request_status", { p_request_id: id, p_status: "in_progress" });
    expect(hmMove.error?.code).toBe("42501");
  });

  it("another company can neither read nor write the request", async () => {
    const id = await newRequest(aRecruiter, "Treasurer");
    const read = await bRecruiter.from("requests").select("id").eq("id", id);
    expect(read.data).toEqual([]);
    const updates = await bRecruiter.from("request_updates").select("id").eq("request_id", id);
    expect(updates.data).toEqual([]);
    const write = await bRecruiter.rpc("post_request_message", { p_request_id: id, p_body: "Hello" });
    expect(write.error?.code).toBe("P0002");
    const forA = await bRecruiter.rpc("create_request", { p_role_title: "CFO", p_location: "Dallas", p_headcount: 1, p_notes: "", p_company_id: companyA });
    expect(forA.error?.code).toBe("42501");
  });
});
