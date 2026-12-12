#!/usr/bin/env node
// Test accounts for every role: two customer companies (to check separation)
// and both staff roles. Run by `npm run up`; safe to run again.
//
// Connects with the local DATABASE_URL, never the service_role key (CLAUDE.md).
// It does not write profiles or companies itself: it adds invites, then
// confirmed users, so every account goes through the same confirm trigger as a
// real sign-up. The first Staff admin's invite has no inviter (logged as "database").
//
// The password is for the local test stack only and is documented in README.md.

import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const TEST_PASSWORD = "Harbor-test-2026";

// Order matters: an Owner creates the company before its members are invited.
export const ACCOUNTS = [
  { email: "admin@harbor-staff.test", fullName: "Sam Staff-Admin", staffRole: "staff_admin" },
  { email: "operator@harbor-staff.test", fullName: "Olly Operator", staffRole: "operator" },
  { email: "owner@acme.test", fullName: "Avery Owner", companyName: "Acme Corp", companyRole: "owner" },
  { email: "admin@acme.test", fullName: "Adrian Admin", company: "acme.test", companyRole: "admin" },
  { email: "recruiter@acme.test", fullName: "Riley Recruiter", company: "acme.test", companyRole: "recruiter" },
  { email: "hiring.manager@acme.test", fullName: "Harper Hiring-Manager", company: "acme.test", companyRole: "hiring_manager" },
  { email: "owner@globex.test", fullName: "Gale Owner", companyName: "Globex Ltd", companyRole: "owner" },
  { email: "recruiter@globex.test", fullName: "Glen Recruiter", company: "globex.test", companyRole: "recruiter" },
];

/** Seeds the accounts with an open `postgres` connection. Returns the emails it created. */
export async function seedAccounts(sql) {
  const created = [];
  for (const account of ACCOUNTS) {
    const done = await sql.begin(async (tx) => {
      const [existing] = await tx`select 1 from auth.users where email = ${account.email}`;
      if (existing) return false;

      if (account.staffRole) {
        await tx`insert into public.invites (email, staff_role) values (${account.email}, ${account.staffRole})`;
      } else if (account.company) {
        const [company] = await tx`select id from public.companies where domain = ${account.company}`;
        if (!company) throw new Error(`Seed order: ${account.company} does not exist yet`);
        await tx`insert into public.invites (email, company_id, company_role)
                 values (${account.email}, ${company.id}, ${account.companyRole})`;
      }

      const meta = { full_name: account.fullName, ...(account.companyName ? { company_name: account.companyName } : {}) };
      const [user] = await tx`
        insert into auth.users (
          instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
          raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
          confirmation_token, recovery_token, email_change_token_new, email_change)
        values (
          '00000000-0000-0000-0000-000000000000', gen_random_uuid(), 'authenticated', 'authenticated',
          ${account.email}, extensions.crypt(${TEST_PASSWORD}, extensions.gen_salt('bf')), now(),
          ${sql.json({ provider: "email", providers: ["email"] })}, ${sql.json(meta)}, now(), now(),
          '', '', '', '')
        returning id`;
      await tx`
        insert into auth.identities (provider_id, user_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
        values (${user.id}, ${user.id},
                ${sql.json({ sub: user.id, email: account.email, email_verified: true })},
                'email', now(), now(), now())`;

      // The confirm trigger must have given the account its place.
      const [profile] = await tx`select company_role, staff_role from public.profiles where user_id = ${user.id}`;
      const role = profile?.staff_role ?? profile?.company_role;
      const want = account.staffRole ?? account.companyRole;
      if (role !== want) throw new Error(`Seeding ${account.email}: expected role ${want}, got ${role ?? "none"}`);
      return true;
    });
    if (done) created.push(account.email);
  }
  return created;
}

// Run directly: `node scripts/seed-accounts.mjs`
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const { default: nextEnv } = await import("@next/env");
  nextEnv.loadEnvConfig(root, true, { info: () => {}, error: console.error });
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("[seed] DATABASE_URL is not set. Run `npm run up` first (it writes .env.local).");
    process.exit(1);
  }
  const { default: postgres } = await import("postgres");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const created = await seedAccounts(sql);
    console.log(created.length ? `Seeded test accounts: ${created.join(", ")}` : "Test accounts already exist.");
  } finally {
    await sql.end();
  }
}
