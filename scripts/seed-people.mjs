#!/usr/bin/env node
// Loads Project_Harbor_Build_Test/seed_people.csv into the local database.
// Run by `npm run up`; safe to run again (a second run changes nothing).
// Connects with the local DATABASE_URL, never the service_role key (CLAUDE.md).

import path from "node:path";
import { fileURLToPath } from "node:url";
import { seedPeopleFromFile } from "./lib/people-seed.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { default: nextEnv } = await import("@next/env");
nextEnv.loadEnvConfig(root, true, { info: () => {}, error: console.error });

const url = process.env.DATABASE_URL;
if (!url) {
  console.error("[seed-people] DATABASE_URL is not set. Run `npm run up` first (it writes .env.local).");
  process.exit(1);
}

const { default: postgres } = await import("postgres");
const sql = postgres(url, { max: 1, onnotice: () => {} });
try {
  const { stats, changes } = await seedPeopleFromFile(sql);
  console.log(`Read ${stats.rows} rows: ${stats.people} people (${stats.duplicates} duplicates merged).`);
  const changed = Object.values(changes).some((n) => n > 0);
  console.log(
    changed
      ? `People added ${changes.peopleInserted}, updated ${changes.peopleUpdated}; contacts added ${changes.contactsInserted}, updated ${changes.contactsUpdated}.`
      : "People are already up to date. Nothing changed.",
  );
} catch (error) {
  console.error(`[seed-people] ${error instanceof Error ? error.message : error}`);
  process.exitCode = 1;
} finally {
  await sql.end();
}
