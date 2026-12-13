// Types for scripts/seed-accounts.mjs, so TypeScript tests can import it.
import type { Sql } from "postgres";

export declare const TEST_PASSWORD: string;
export type SeedAccount = {
  email: string;
  fullName: string;
  companyName?: string;
  company?: string;
  companyRole?: "owner" | "admin" | "recruiter" | "hiring_manager";
  staffRole?: "staff_admin" | "operator";
};
export declare const ACCOUNTS: ReadonlyArray<SeedAccount>;
export declare const ACTIVE_PLANS: ReadonlyArray<string>;
export declare function createAccount(sql: Sql, account: SeedAccount, password?: string): Promise<boolean>;
export declare function activatePlan(sql: Sql, domain: string): Promise<boolean>;
export declare function seedAccounts(sql: Sql): Promise<string[]>;
