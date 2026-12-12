#!/usr/bin/env node
// Runs the pinned Supabase CLI after the same Docker check as `npm run up`.
// Usage: node scripts/supabase.mjs <supabase args...>   (e.g. `test db`)

import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ensureDocker } from "./lib/docker.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const supabaseCli = path.join(root, "node_modules", "supabase", "dist", "supabase.js");

const problem = ensureDocker({ log: () => {} });
if (problem) {
  console.error(`\n[supabase] ERROR: ${problem}\n`);
  process.exit(1);
}

const result = spawnSync(process.execPath, [supabaseCli, ...process.argv.slice(2)], { cwd: root, stdio: "inherit" });
if (result.error) throw result.error;
process.exit(result.status ?? 1);
