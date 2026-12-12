// Types for scripts/seed-accounts.mjs, so TypeScript tests can import it.
import type { Sql } from "postgres";

export declare const TEST_PASSWORD: string;
export declare const ACCOUNTS: ReadonlyArray<{
  email: string;
  fullName: string;
  companyName?: string;
  company?: string;
  companyRole?: "owner" | "admin" | "recruiter" | "hiring_manager";
  staffRole?: "staff_admin" | "operator";
}>;
export declare function seedAccounts(sql: Sql): Promise<string[]>;
