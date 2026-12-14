// Step 8 against the real local Supabase, through the API the way anyone
// could call it: the overview is staff only and matches the real counts;
// only a Staff admin may set the cap or a connector mode; live is refused with
// the reason. The cap in settings is never changed here (every change is
// logged for good, DECISIONS.md step 4): saving the same cap again writes
// nothing. The cap change itself is tested in 14_staff_console.test.sql.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LIVE_MODE_REFUSED } from "@/lib/connectors/mode";
import { seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

let staffAdmin: SupabaseClient;
let operator: SupabaseClient;
let owner: SupabaseClient;
let anon: SupabaseClient;

beforeAll(async () => {
  await seedAccounts(sql);
  [staffAdmin, operator, owner] = await Promise.all([
    signedIn("admin@harbor-staff.test"),
    signedIn("operator@harbor-staff.test"),
    signedIn("owner@acme.test"),
  ]);
  anon = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
});

afterAll(async () => {
  await sql.end();
});

describe("the overview", () => {
  it("staff see the real counts for every customer together", async () => {
    const { data, error } = await operator.rpc("staff_overview");
    expect(error).toBeNull();
    const [real] = await sql`
      select (select count(*)::int from public.requests where status <> 'done') as open_requests,
             (select count(*)::int from public.contact_opens
               where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date) as opened_today,
             (select daily_open_cap from public.settings) as daily_cap`;
    expect(data[0]).toMatchObject(real);
  });

  it("customers and anon are refused", async () => {
    expect((await owner.rpc("staff_overview")).error?.code).toBe("42501");
    expect((await anon.rpc("staff_overview")).error?.code).toBe("42501");
  });
});

describe("settings", () => {
  it("only a Staff admin sets the cap; saving the same cap changes and logs nothing", async () => {
    const [{ cap }] = await sql`select daily_open_cap as cap from public.settings`;
    const [{ n: before }] = await sql`select count(*)::int as n from public.activity_log where action = 'settings.updated'`;

    expect((await operator.rpc("set_daily_cap", { p_cap: cap })).error?.code).toBe("42501");
    expect((await owner.rpc("set_daily_cap", { p_cap: cap })).error?.code).toBe("42501");
    expect((await anon.rpc("set_daily_cap", { p_cap: cap })).error?.code).toBe("42501");
    const zero = await staffAdmin.rpc("set_daily_cap", { p_cap: 0 });
    expect(zero.error).toMatchObject({ code: "22023", message: "The daily cap must be a whole number of at least 1." });

    const same = await staffAdmin.rpc("set_daily_cap", { p_cap: cap });
    expect(same.error).toBeNull();
    expect(same.data).toBe(cap);
    const [{ n: after }] = await sql`select count(*)::int as n from public.activity_log where action = 'settings.updated'`;
    expect(after).toBe(before);
  });

  it("live mode is refused with the reason, for every connector", async () => {
    for (const name of ["email", "payments", "job_board", "staff_alerts"]) {
      const r = await staffAdmin.rpc("set_connector_mode", { p_name: name, p_mode: "live" });
      expect(r.error).toMatchObject({ code: "P0001", message: LIVE_MODE_REFUSED });
    }
    expect((await operator.rpc("set_connector_mode", { p_name: "email", p_mode: "test" })).error?.code).toBe("42501");
    const modes = await sql`select string_agg(mode, ',' order by name) as m from public.connector_settings`;
    expect(modes[0].m).toBe("test,test,test,test");
  });
});
