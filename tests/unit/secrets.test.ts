// Rule 6.8: no secrets in the repository (CLAUDE.md "No secrets in the
// repository", DECISIONS.md "The service_role key").
//   * No file tracked by git is a .env file (only .env.example) or a key file.
//   * No file tracked by git holds something shaped like a real key or token.
//   * .env files are ignored by git, and .env.example holds placeholders only.
//   * Nothing in the app, the scripts or the tests reads the service_role key.
// "Tracked" means in git's index (`git ls-files`), so a file that was only
// `git add`-ed is checked too, before it is ever committed.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const root = path.resolve(__dirname, "..", "..");
const thisFile = "tests/unit/secrets.test.ts";

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" });
}

function trackedFiles(): string[] {
  return git("ls-files", "-z").split("\0").filter(Boolean);
}

// Shapes of real keys and tokens. Each is specific enough not to match normal
// code or prose. A test builds its fake keys at run time, so this file never
// holds one itself.
const KEY_PATTERNS: { name: string; re: RegExp }[] = [
  { name: "private key block", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "JWT (Supabase anon or service_role key)", re: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: "Supabase secret key", re: /sb_secret_[A-Za-z0-9_-]{10,}/ },
  { name: "Supabase publishable key", re: /sb_publishable_[A-Za-z0-9_-]{10,}/ },
  { name: "AWS access key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "GitHub token", re: /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/ },
  { name: "Anthropic key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/ },
  { name: "OpenAI key", re: /\bsk-(proj-)?[A-Za-z0-9]{32,}/ },
  { name: "Stripe key", re: /\b(sk|rk)_(live|test)_[A-Za-z0-9]{16,}/ },
  { name: "Slack token", re: /\bxox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: "Google API key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
];

// A database URL with a password in it, unless the password is the placeholder.
const DB_URL = /\bpostgres(?:ql)?:\/\/[^:\s/@]+:([^@\s]+)@/g;
// .env-style NAME=value lines (no spaces around "=") for anything named like a
// secret, unless the value is a placeholder. Code such as `const X = y` is not
// .env syntax and is not matched.
const SECRET_ASSIGNMENT = /^(?:export )?([A-Z0-9_]*(?:SECRET|KEY|TOKEN|PASSWORD|PASSWD)[A-Z0-9_]*)=['"]?([^'"\s#]+)/gm;
const PLACEHOLDER = /^(replace-me|<[^>]+>|\$\{[^}]+\}|\$[A-Z_]+|changeme|xxx+)$/i;

function findSecrets(file: string, text: string): string[] {
  const hits: string[] = [];
  for (const { name, re } of KEY_PATTERNS) {
    if (re.test(text)) hits.push(`${file}: ${name}`);
  }
  for (const m of text.matchAll(DB_URL)) {
    if (!PLACEHOLDER.test(m[1])) hits.push(`${file}: database URL with a password`);
  }
  for (const m of text.matchAll(SECRET_ASSIGNMENT)) {
    if (!PLACEHOLDER.test(m[2])) hits.push(`${file}: ${m[1]} has a value`);
  }
  return hits;
}

const ENV_FILE = /(^|\/)\.env(\..+)?$/;
const KEY_FILE = /(^|\/)(id_rsa|id_ed25519|id_ecdsa)$|\.(pem|key|p12|pfx)$/;

function forbiddenFileName(file: string): string | null {
  if (ENV_FILE.test(file) && !file.endsWith(".env.example")) return `${file}: .env file`;
  if (KEY_FILE.test(file)) return `${file}: key file`;
  return null;
}

function isBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 8000).includes(0);
}

function scanRepository(): string[] {
  const hits: string[] = [];
  for (const file of trackedFiles()) {
    const badName = forbiddenFileName(file);
    if (badName) hits.push(badName);
    if (file === thisFile) continue;
    let buffer: Buffer;
    try {
      buffer = readFileSync(path.join(root, file));
    } catch {
      continue; // deleted in the working tree but still in the index
    }
    if (isBinary(buffer)) continue;
    hits.push(...findSecrets(file, buffer.toString("utf8")));
  }
  return hits;
}

// Fake keys, put together at run time so this file never holds one.
const fake = {
  supabaseSecret: "sb_" + "secret_" + "N0tAR3alKeyJustF0rTh3Test",
  jwt: ["eyJ" + "hbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9", "eyJ" + "yb2xlIjoic2VydmljZV9yb2xlIn0", "c2lnbmF0dXJlLW5vdC1yZWFs"].join("."),
  anthropic: "sk-" + "ant-" + "api03-" + "x".repeat(30),
  privateKey: "-----BEGIN " + "RSA PRIVATE KEY-----",
};

describe("the secret scanner itself", () => {
  it("finds each kind of fake key", () => {
    expect(findSecrets("a.ts", `const k = "${fake.supabaseSecret}";`)).toEqual(["a.ts: Supabase secret key"]);
    expect(findSecrets("a.ts", `key: ${fake.jwt}`)).toEqual(["a.ts: JWT (Supabase anon or service_role key)"]);
    expect(findSecrets("a.ts", fake.anthropic)).toEqual(["a.ts: Anthropic key"]);
    expect(findSecrets("a.pem", fake.privateKey)).toEqual(["a.pem: private key block"]);
    expect(findSecrets("x", "DATABASE_URL=postgresql://postgres:" + "hunter2@db:5432/postgres")).toEqual([
      "x: database URL with a password",
    ]);
    expect(findSecrets("x", "SUPABASE_SECRET_KEY=" + "abc123realvalue")).toEqual(["x: SUPABASE_SECRET_KEY has a value"]);
  });

  it("lets placeholders and normal code through", () => {
    expect(findSecrets(".env.example", "SUPABASE_URL_KEY=replace-me\nDATABASE_URL=postgresql://postgres:replace-me@127.0.0.1:54322/postgres")).toEqual([]);
    expect(findSecrets("a.ts", "const apiKey = process.env.SOME_KEY;\nexport const KEY_PATTERNS = [];")).toEqual([]);
    expect(findSecrets("README.md", "Run `npm run up`. The keys are written to .env.local.")).toEqual([]);
  });

  it("refuses .env files and key files by name, but not .env.example", () => {
    expect(forbiddenFileName(".env")).toBe(".env: .env file");
    expect(forbiddenFileName(".env.local")).toBe(".env.local: .env file");
    expect(forbiddenFileName("apps/web/.env.production")).toBe("apps/web/.env.production: .env file");
    expect(forbiddenFileName("certs/server.pem")).toBe("certs/server.pem: key file");
    expect(forbiddenFileName(".env.example")).toBeNull();
    expect(forbiddenFileName("src/lib/supabase/env.ts")).toBeNull();
  });
});

describe("rule 6.8: no secrets in the repository", () => {
  it("no file tracked by git holds a real key, and no .env or key file is tracked", () => {
    expect(scanRepository()).toEqual([]);
  });

  it("git ignores .env files but not .env.example", () => {
    const ignored = (file: string) => {
      try {
        git("check-ignore", "-q", "--no-index", file);
        return true;
      } catch {
        return false;
      }
    };
    for (const file of [".env", ".env.local", ".env.production", ".env.test.local"]) {
      expect(ignored(file), `${file} should be ignored`).toBe(true);
    }
    expect(ignored(".env.example")).toBe(false);
  });

  it(".env.example holds placeholders only", () => {
    const text = readFileSync(path.join(root, ".env.example"), "utf8");
    const values = [...text.matchAll(/^([A-Z0-9_]+)=(.*)$/gm)].map((m) => ({ name: m[1], value: m[2] }));
    expect(values.length).toBeGreaterThan(0);
    for (const { name, value } of values) {
      const ok = value === "replace-me" || (/^https?:\/\/127\.0\.0\.1:\d+$/.test(value) && !/KEY|SECRET|TOKEN|PASSWORD/.test(name))
        || value === "postgresql://postgres:replace-me@127.0.0.1:54322/postgres";
      expect(ok, `${name}=${value} is not a placeholder`).toBe(true);
    }
  });

  it("nothing in the app, the scripts or the tests reads the service_role key", () => {
    const code = trackedFiles().filter((f) => /^(src|scripts|tests)\/.*\.(ts|tsx|mts|mjs|js)$/.test(f) && f !== thisFile);
    const readers = code.filter((f) => /SUPABASE_SECRET_KEY|SERVICE_ROLE_KEY|SUPABASE_SERVICE_ROLE/.test(readFileSync(path.join(root, f), "utf8")));
    expect(readers).toEqual([]);
    expect(readFileSync(path.join(root, ".env.example"), "utf8")).not.toMatch(/^SUPABASE_SECRET_KEY=/m);
  });
});
