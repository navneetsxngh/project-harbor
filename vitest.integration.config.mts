// Integration tests run against the local Supabase stack started by `npm run up`.
// They read the generated .env.local for the URLs and keys.
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { defineConfig } from "vitest/config";

const envFile = fileURLToPath(new URL("./.env.local", import.meta.url));
if (!existsSync(envFile)) {
  throw new Error(".env.local is missing. Run `npm run up` first; integration tests need the local Supabase stack.");
}
const env = parseEnv(readFileSync(envFile, "utf8")) as Record<string, string>;

export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    env,
    testTimeout: 30_000,
    hookTimeout: 60_000,
    fileParallelism: false,
  },
});
