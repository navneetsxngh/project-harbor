// Step 2 against the real local Supabase, calling Auth and the API directly
// with the publishable key, the way anyone could without our app.
// Needs `npm run up` (or the stack started) first. Emails are read from the
// local mail catcher (Mailpit); nothing real is sent.
import { randomUUID } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seedAccounts } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
const mailpit = process.env.NEXT_PUBLIC_MAIL_CATCHER_URL!;
// Direct database connection, used only to look at what happened.
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

const run = randomUUID().slice(0, 8);
const domain = `it-${run}.test`;
const password = "Integration-test-pass-1";

function client(): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function confirmLink(email: string): Promise<string> {
  for (let i = 0; i < 40; i++) {
    const res = await fetch(`${mailpit}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await res.json()) as { messages: { ID: string }[] };
    if (messages?.length) {
      const msg = (await (await fetch(`${mailpit}/api/v1/message/${messages[0].ID}`)).json()) as { Text: string; HTML: string };
      const match = `${msg.Text}\n${msg.HTML}`.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]*/);
      if (match) return match[0].replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No confirmation email for ${email} in the mail catcher`);
}

async function confirm(email: string) {
  const res = await fetch(await confirmLink(email), { redirect: "manual" });
  expect([302, 303]).toContain(res.status);
}

async function signIn(email: string, pass = password) {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: pass });
  return { c, error };
}

async function myProfile(c: SupabaseClient) {
  const { data: user } = await c.auth.getUser();
  const { data, error } = await c.from("profiles").select("company_id, company_role, staff_role").eq("user_id", user.user!.id).single();
  expect(error).toBeNull();
  return data!;
}

afterAll(async () => {
  await sql.end();
});

describe("sign-up rules hold when Supabase Auth is called directly", () => {
  it("refuses a free mail domain and creates no user", async () => {
    const email = `someone-${run}@gmail.com`;
    const { error } = await client().auth.signUp({ email, password });
    expect(error?.message).toMatch(/work email/i);
    const [{ n }] = await sql`select count(*)::int as n from auth.users where email = ${email}`;
    expect(n).toBe(0);
  });

  it("refuses the staff domain without a staff invite", async () => {
    const { error } = await client().auth.signUp({
      email: `me-${run}@harbor-staff.test`,
      password,
      options: { data: { staff_role: "staff_admin" } },
    });
    expect(error?.message).toMatch(/Staff admin/i);
  });

  it("needs a confirmed email; then the founder is Owner whatever the metadata says", async () => {
    const email = `founder@${domain}`;
    const { data, error } = await client().auth.signUp({
      email,
      password,
      options: { data: { company_name: `Integration ${run}`, company_role: "recruiter", staff_role: "staff_admin" } },
    });
    expect(error).toBeNull();
    expect(data.session).toBeNull(); // confirmation is required

    const before = await signIn(email);
    expect(before.error?.message).toMatch(/not confirmed/i);

    await confirm(email);

    const { c, error: signInError } = await signIn(email);
    expect(signInError).toBeNull();
    const profile = await myProfile(c);
    expect(profile.company_role).toBe("owner");
    expect(profile.staff_role).toBeNull();
    const { data: company } = await c.from("companies").select("name, domain").eq("id", profile.company_id).single();
    expect(company).toEqual({ name: `Integration ${run}`, domain });
  });

  it("refuses a second sign-up on a taken domain and points to the Owner", async () => {
    const { error } = await client().auth.signUp({ email: `colleague@${domain}`, password });
    expect(error?.message).toMatch(/Owner for an invite/i);
  });

  it("an invited colleague joins with the invited role", async () => {
    const { c: owner } = await signIn(`founder@${domain}`);
    const { error: inviteError } = await owner.rpc("create_invite", { p_email: `rita@${domain}`, p_role: "recruiter" });
    expect(inviteError).toBeNull();

    const { error } = await client().auth.signUp({
      email: `rita@${domain}`,
      password,
      options: { data: { company_role: "owner" } },
    });
    expect(error).toBeNull();
    await confirm(`rita@${domain}`);

    const { c, error: signInError } = await signIn(`rita@${domain}`);
    expect(signInError).toBeNull();
    const profile = await myProfile(c);
    expect(profile.company_role).toBe("recruiter");
  });

  it("a Recruiter cannot invite or change roles through the API", async () => {
    const { c } = await signIn(`rita@${domain}`);
    const invite = await c.rpc("create_invite", { p_email: `x@${domain}`, p_role: "admin" });
    expect(invite.error?.code).toBe("42501");
    const insert = await c.from("invites").insert({ email: `x@${domain}`, company_role: "admin" });
    expect(insert.error).not.toBeNull();
    const selfPromote = await c.from("profiles").update({ company_role: "owner" }).eq("email", `rita@${domain}`);
    expect(selfPromote.error).not.toBeNull();
  });
});

describe("seeded test accounts", () => {
  const expected = [
    { email: "owner@acme.test", company: "acme.test", role: "owner" },
    { email: "admin@acme.test", company: "acme.test", role: "admin" },
    { email: "recruiter@acme.test", company: "acme.test", role: "recruiter" },
    { email: "hiring.manager@acme.test", company: "acme.test", role: "hiring_manager" },
    { email: "owner@globex.test", company: "globex.test", role: "owner" },
    { email: "recruiter@globex.test", company: "globex.test", role: "recruiter" },
    { email: "admin@harbor-staff.test", staff: "staff_admin" },
    { email: "operator@harbor-staff.test", staff: "operator" },
  ];

  beforeAll(async () => {
    // The seed is safe to run again; this makes the test stand on its own.
    await seedAccounts(sql);
  });

  it.each(expected)("$email signs in with the documented password and has the right role", async (account) => {
    const { c, error } = await signIn(account.email, "Harbor-test-2026");
    expect(error).toBeNull();
    const profile = await myProfile(c);
    if ("staff" in account) {
      expect(profile.staff_role).toBe(account.staff);
      expect(profile.company_id).toBeNull();
    } else {
      expect(profile.company_role).toBe(account.role);
      const { data } = await c.from("companies").select("domain").eq("id", profile.company_id).single();
      expect(data?.domain).toBe(account.company);
    }
  });

  it("Acme cannot see Globex, and the other way round", async () => {
    const { c: acme } = await signIn("owner@acme.test", "Harbor-test-2026");
    const { c: globex } = await signIn("owner@globex.test", "Harbor-test-2026");
    const acmeSees = await acme.from("companies").select("domain");
    const globexSees = await globex.from("companies").select("domain");
    expect(acmeSees.data).toEqual([{ domain: "acme.test" }]);
    expect(globexSees.data).toEqual([{ domain: "globex.test" }]);
  });

  it("a wrong password is refused", async () => {
    const { error } = await signIn("owner@acme.test", "wrong-password");
    expect(error).not.toBeNull();
  });
});
