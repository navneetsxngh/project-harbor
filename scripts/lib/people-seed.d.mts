// Types for scripts/lib/people-seed.mjs, so TypeScript tests can import it.
import type { Sql } from "postgres";

export type SeedPerson = {
  person_key: string;
  first_name: string;
  last_name: string;
  title: string | null;
  company_name: string | null;
  company_domain: string | null;
  city: string | null;
  state: string | null;
  on_dnc: boolean;
  has_email: boolean;
  source_updated_at: string | null;
  email: string | null;
  direct_phone: string | null;
};

export type SeedStats = { rows: number; people: number; duplicates: number };
export type SeedChanges = { peopleInserted: number; peopleUpdated: number; contactsInserted: number; contactsUpdated: number };

export declare const SEED_FILE: string;
export declare function parseCsv(text: string): Record<string, string>[];
export declare function personKey(firstName: string, lastName: string, domain: string): string;
export declare function buildPeople(rows: Record<string, string>[]): { people: SeedPerson[]; stats: SeedStats };
export declare function loadPeople(sql: Sql, people: SeedPerson[]): Promise<SeedChanges>;
export declare function seedPeopleFromFile(sql: Sql, file?: string): Promise<{ stats: SeedStats; changes: SeedChanges }>;
