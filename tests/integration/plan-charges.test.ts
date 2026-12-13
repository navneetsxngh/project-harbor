// Step 5 against the real local Supabase, calling the API directly the way
// anyone could (no app): starting the plan with many clicks at once makes one
// charge, the plan is active only once staff mark it paid, only a Staff admin
// changes charges, and customers never see drafts in the table or the log.
//
// The test company "Plan Test" (it-plan.test) is created once and kept. Its
// charges are deleted and its plan put back to "none" before and after, even
// when a test fails. Log rows stay: the activity log cannot be deleted.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createAccount, seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const sql = postgres(process.env.DATABASE_URL!, { max: 2, onnotice: () => {} });

const P = { domain: "it-plan.test", name: "Plan Test (integration tests)" };

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

let company: string;
let owner: SupabaseClient;
let admin: SupabaseClient;
let recruiter: SupabaseClient;
let staffAdmin: SupabaseClient;
let operator: SupabaseClient;
let globexOwner: SupabaseClient;

async function cleanUp() {
  await sql`delete from public.charges where company_id = ${company}`;
  await sql`update public.companies set plan_status = 'none' where id = ${company} and plan_status <> 'none'`;
}

async function planStatus(): Promise<string> {
  const [r] = await sql`select plan_status::text as s from public.companies where id = ${company}`;
  return r.s;
}

beforeAll(async () => {
  await seedAccounts(sql);
  await createAccount(sql, { email: `owner@${P.domain}`, fullName: "Plan Owner", companyName: P.name, companyRole: "owner" });
  await createAccount(sql, { email: `admin@${P.domain}`, fullName: "Plan Admin", company: P.domain, companyRole: "admin" });
  await createAccount(sql, { email: `recruiter@${P.domain}`, fullName: "Plan Recruiter", company: P.domain, companyRole: "recruiter" });
  const [c] = await sql`select id from public.companies where domain = ${P.domain}`;
  company = c.id;
  await cleanUp();
  [owner, admin, recruiter, staffAdmin, operator, globexOwner] = await Promise.all([
    signedIn(`owner@${P.domain}`),
    signedIn(`admin@${P.domain}`),
    signedIn(`recruiter@${P.domain}`),
    signedIn("admin@harbor-staff.test"),
    signedIn("operator@harbor-staff.test"),
    signedIn("owner@globex.test"),
  ]);
});

afterAll(async () => {
  if (company) await cleanUp();
  await sql.end();
});

describe("starting the plan", () => {
  it("makes exactly one $900 charge when the Owner clicks 10 times at once", async () => {
    try {
      const results = await Promise.all(Array.from({ length: 10 }, () => owner.rpc("start_plan")));
      for (const r of results) expect(r.error).toBeNull();
      const ids = new Set(results.map((r) => r.data as string));
      expect(ids.size).toBe(1);

      const rows = await sql`select kind::text, status::text, amount_cents from public.charges where company_id = ${company}`;
      const [settings] = await sql`select plan_price_cents from public.settings`;
      expect(rows).toEqual([{ kind: "plan", status: "issued", amount_cents: settings.plan_price_cents }]);
      expect(await planStatus()).toBe("pending");
    } finally {
      await cleanUp();
    }
  });

  it("is refused for an Admin and a Recruiter, through the API", async () => {
    for (const c of [admin, recruiter, staffAdmin]) {
      const { error } = await c.rpc("start_plan");
      expect(error?.code).toBe("42501");
    }
    const [r] = await sql`select count(*)::int as n from public.charges where company_id = ${company}`;
    expect(r.n).toBe(0);
  });
});

describe("paying, voiding and cancelling", () => {
  it("activates the plan only when a Staff admin marks the charge paid; paid is final", async () => {
    try {
      const { data: chargeId } = await owner.rpc("start_plan");
      // Nobody but a Staff admin can mark it paid.
      for (const c of [owner, admin, operator, globexOwner]) {
        const { error } = await c.rpc("mark_charge_paid", { p_charge_id: chargeId });
        expect(error?.code).toBe("42501");
      }
      expect(await planStatus()).toBe("pending");

      // Two staff clicks at once: one goes through, the other is told it is final.
      const both = await Promise.all([0, 1].map(() => staffAdmin.rpc("mark_charge_paid", { p_charge_id: chargeId })));
      expect(both.filter((r) => r.error === null)).toHaveLength(1);
      expect(both.filter((r) => r.error?.code === "P0001")).toHaveLength(1);
      expect(await planStatus()).toBe("active");

      const { error: voidError } = await staffAdmin.rpc("void_charge", { p_charge_id: chargeId, p_reason: "late" });
      expect(voidError?.code).toBe("P0001");
      const { error: updateError } = await owner.from("charges").update({ status: "void" }).eq("id", chargeId).select();
      expect(updateError?.code).toBe("42501");
      const [row] = await sql`select status::text from public.charges where id = ${chargeId}`;
      expect(row.status).toBe("paid");
    } finally {
      await cleanUp();
    }
  });

  it("cancelling an unpaid plan voids its charge, and the Owner can start again", async () => {
    try {
      const { data: first } = await owner.rpc("start_plan");
      expect((await owner.rpc("cancel_plan")).error).toBeNull();
      const [row] = await sql`select status::text from public.charges where id = ${first}`;
      expect(row.status).toBe("void");
      expect(await planStatus()).toBe("none");

      const { data: second, error } = await owner.rpc("start_plan");
      expect(error).toBeNull();
      expect(second).not.toBe(first);
      expect(await planStatus()).toBe("pending");
    } finally {
      await cleanUp();
    }
  });
});

describe("drafts stay hidden from customers", () => {
  it("are not in the charges table or the log for the Owner or an Admin, until issued", async () => {
    try {
      const { data: draftId, error } = await staffAdmin.rpc("create_charge", {
        p_company_id: company,
        p_description: "Extra records (integration test)",
        p_amount_cents: 400,
      });
      expect(error).toBeNull();
      const { error: opError } = await operator.rpc("create_charge", { p_company_id: company, p_description: "x", p_amount_cents: 1 });
      expect(opError?.code).toBe("42501");

      for (const c of [owner, admin]) {
        const charges = await c.from("charges").select("id").eq("id", draftId);
        expect(charges.error).toBeNull();
        expect(charges.data).toEqual([]);
        const log = await c.from("activity_log").select("id").eq("details->>charge_id", draftId);
        expect(log.data).toEqual([]);
      }
      // The Operator can read it (staff see every charge).
      expect((await operator.from("charges").select("id").eq("id", draftId)).data).toHaveLength(1);

      expect((await staffAdmin.rpc("issue_charge", { p_charge_id: draftId })).error).toBeNull();
      const seen = await owner.from("charges").select("id, status, amount_cents").eq("id", draftId);
      expect(seen.data).toEqual([{ id: draftId, status: "issued", amount_cents: 400 }]);
      // Other customers and roles still see nothing.
      expect((await recruiter.from("charges").select("id")).data).toEqual([]);
      expect((await globexOwner.from("charges").select("id").eq("id", draftId)).data).toEqual([]);
    } finally {
      await cleanUp();
    }
  });
});
