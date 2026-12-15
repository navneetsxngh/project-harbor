// Step 3 on the full seed file, against the real local Supabase.
// Loads seed_people.csv with the real loader, checks the numbers from
// DECISIONS.md, calls the API directly the way anyone could (no app), and
// times every search. Needs `npm run up` (or the stack started) first.
import { readFileSync } from "node:fs";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SEED_FILE, seedPeopleFromFile } from "../../scripts/lib/people-seed.mjs";
import { seedAccounts, TEST_PASSWORD } from "../../scripts/seed-accounts.mjs";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
// Direct database connection, used to load the seed and to look at the result.
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

const SAFE_COLUMNS = ["city", "company_name", "first_name", "id", "last_name", "on_dnc", "page", "page_size", "state", "title", "total_count"];

function client(): SupabaseClient {
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signedIn(email: string): Promise<SupabaseClient> {
  const c = client();
  const { error } = await c.auth.signInWithPassword({ email, password: TEST_PASSWORD });
  if (error) throw new Error(`Sign in ${email}: ${error.message}`);
  return c;
}

type Search = { p_title?: string | null; p_city?: string | null; p_state?: string | null; p_page?: number };
type Row = Record<string, unknown> & { total_count: number; page: number };

async function search(c: SupabaseClient, args: Search) {
  return c.rpc("search_people", { p_title: null, p_city: null, p_state: null, p_page: 1, ...args });
}

async function snapshot() {
  const [people] = await sql`
    select count(*)::int as n, md5(string_agg(t::text, '|' order by t.id)) as hash from public.people t`;
  const [contacts] = await sql`
    select count(*)::int as n, md5(string_agg(t::text, '|' order by t.person_id)) as hash from private.contacts t`;
  const [log] = await sql`select count(*)::int as n from public.activity_log`;
  return { people, contacts, log: log.n };
}

let recruiter: SupabaseClient;
let hiringManager: SupabaseClient;
let firstLoad: Awaited<ReturnType<typeof seedPeopleFromFile>>;

beforeAll(async () => {
  await seedAccounts(sql);
  firstLoad = await seedPeopleFromFile(sql);
  recruiter = await signedIn("recruiter@acme.test");
  hiringManager = await signedIn("hiring.manager@acme.test");
});

afterAll(async () => {
  await sql.end();
});

describe("seed loader on the real file", () => {
  it("reads every row of the file", () => {
    expect(firstLoad.stats).toMatchObject({ rows: 8398, people: 7277, duplicates: 1121 });
  });

  it("loads 7,277 people, 6,406 searchable, 554 of them do-not-contact, 3,069 with a direct number", async () => {
    const [n] = await sql`
      select count(*)::int as people,
             count(*) filter (where p.has_email)::int as searchable,
             count(*) filter (where p.has_email and p.on_dnc)::int as searchable_dnc,
             count(*) filter (where p.has_email and c.direct_phone is not null)::int as with_direct
      from public.people p
      left join private.contacts c on c.person_id = p.id`;
    expect(n).toEqual({ people: 7277, searchable: 6406, searchable_dnc: 554, with_direct: 3069 });
  });

  it("gives every person exactly one contacts row, with emails only in lowercase", async () => {
    const [n] = await sql`
      select (select count(*)::int from public.people p where not exists (select 1 from private.contacts c where c.person_id = p.id)) as missing,
             (select count(*)::int from private.contacts where email <> lower(email)) as upper_case,
             (select count(*)::int from public.people p join private.contacts c on c.person_id = p.id
               where p.has_email <> (c.email is not null)) as has_email_wrong`;
    expect(n).toEqual({ missing: 0, upper_case: 0, has_email_wrong: 0 });
  });

  it("never stores a number that is mobile, untyped or any non-direct type anywhere in the file", async () => {
    // Read the file independently of the loader.
    const lines = readFileSync(SEED_FILE, "utf8").trim().split(/\r?\n/);
    const header = lines.shift()!.split(",");
    expect(lines.some((l) => l.includes('"'))).toBe(false); // plain CSV, so split is safe here
    const phone = header.indexOf("phone");
    const type = header.indexOf("phone_type");
    const hidden = new Set<string>();
    const directInFile = new Set<string>();
    for (const line of lines) {
      const cells = line.split(",");
      const digits = cells[phone].replace(/\D/g, "");
      if (!digits) continue;
      if (cells[type].trim().toLowerCase() === "direct") directInFile.add(digits);
      else hidden.add(digits);
    }
    expect(hidden.size).toBeGreaterThan(0);

    const stored = await sql`select direct_phone from private.contacts where direct_phone is not null`;
    const shown = stored.map((r) => r.direct_phone as string);
    expect(shown.filter((p) => hidden.has(p))).toEqual([]);
    expect(shown.filter((p) => !directInFile.has(p))).toEqual([]);
  });

  it("changes nothing when it runs again: no rows, no contacts, no log entries", async () => {
    const before = await snapshot();
    const again = await seedPeopleFromFile(sql);
    const after = await snapshot();
    expect(again.changes).toEqual({ peopleInserted: 0, peopleUpdated: 0, contactsInserted: 0, contactsUpdated: 0 });
    expect(after).toEqual(before);
  });
});

describe("search through the API, called directly", () => {
  it("returns only the safe columns: no email, phone, person_key or company_domain", async () => {
    const { data, error } = await search(recruiter, { p_title: "CFO", p_city: "Dallas", p_state: "TX" });
    expect(error).toBeNull();
    expect(data!.length).toBeGreaterThan(0);
    for (const row of data as Row[]) expect(Object.keys(row).sort()).toEqual(SAFE_COLUMNS);
    const text = JSON.stringify(data);
    expect(text).not.toContain("@");
    // No phone number: no long digit run outside the id (ids are UUIDs and
    // contain digits), and none of the stored numbers anywhere in the reply.
    const withoutIds = JSON.stringify((data as Row[]).map(({ id: _id, ...rest }) => rest));
    expect(withoutIds).not.toMatch(/\d{7,}/);
    const numbers = await sql`select direct_phone from private.contacts where direct_phone is not null`;
    expect(numbers.length).toBeGreaterThan(0);
    expect(numbers.filter((n) => text.includes(n.direct_phone as string))).toEqual([]);
  });

  it("refuses every way of reading contact details directly", async () => {
    for (const cols of ["*", "email", "phone", "direct_phone", "person_key", "company_domain"]) {
      const { data, error } = await recruiter.from("people").select(cols).limit(1);
      expect(error, `select ${cols} from people`).not.toBeNull();
      expect(data).toBeNull();
    }
    const contacts = await recruiter.schema("private").from("contacts").select("*").limit(1);
    expect(contacts.error).not.toBeNull();
    expect(contacts.data).toBeNull();
  });

  it("finds the right people on the full data: CFO, Interim CFO and COO", async () => {
    const [want] = await sql`
      select count(*) filter (where title in ('CFO', 'Chief Financial Officer', 'Chief Financial Officer (CFO)', 'Interim CFO'))::int as cfo,
             count(*) filter (where title = 'Interim CFO')::int as interim,
             count(*) filter (where title = 'Chief Operating Officer')::int as coo
      from public.people where has_email`;
    const total = async (args: Search) => ((await search(recruiter, args)).data as Row[])[0]?.total_count ?? 0;
    expect(await total({ p_title: "CFO" })).toBe(want.cfo);
    expect(await total({ p_title: "Chief Financial Officer" })).toBe(want.cfo);
    expect(await total({ p_title: "interim cfo" })).toBe(want.interim);
    expect(await total({ p_title: "COO" })).toBe(want.coo);
    expect(await total({ p_title: "%" })).toBe(0);
    expect(await total({ p_city: "%" })).toBe(0);
  });

  it("handles page 0, a negative page and a page past the end without an error", async () => {
    for (const p_page of [0, -5, 10_000]) {
      const { data, error } = await search(recruiter, { p_state: "TX", p_page });
      expect(error).toBeNull();
      const rows = data as Row[];
      expect(rows.length).toBeGreaterThan(0);
      const last = Math.ceil(rows[0].total_count / 25);
      expect(rows[0].page).toBe(p_page > 0 ? last : 1);
    }
  });

  it("refuses a Hiring manager in the database, whatever they call", async () => {
    const { data, error } = await search(hiringManager, { p_title: "CFO" });
    expect(data).toBeNull();
    expect(error?.code).toBe("42501");
    const direct = await hiringManager.from("people").select("id, first_name, title").limit(5);
    expect(direct.data ?? []).toEqual([]);
  });

  it("refuses anyone who is not signed in", async () => {
    const { data, error } = await search(client(), { p_title: "CFO" });
    expect(data).toBeNull();
    expect(error).not.toBeNull();
  });
});

describe("the lists behind the search form, through the API", () => {
  type City = { state: string; city: string };

  it("lists every city with its state, only from people who show up in search", async () => {
    const { data, error } = await recruiter.rpc("search_cities");
    expect(error).toBeNull();
    const want = await sql`
      select distinct state, city from public.people where has_email and city is not null order by state, city`;
    expect(data as City[]).toEqual(want.map((r) => ({ state: r.state, city: r.city })));
    for (const row of data as City[]) expect(Object.keys(row).sort()).toEqual(["city", "state"]);
    expect((data as City[]).filter((c) => c.state === "TX").map((c) => c.city)).toEqual(["Dallas", "Houston"]);
  });

  it("lists every title in search, plus CFO and COO", async () => {
    const { data, error } = await recruiter.rpc("search_titles");
    expect(error).toBeNull();
    const titles = data as string[];
    const real = await sql`select distinct title from public.people where has_email and title is not null`;
    for (const r of real) expect(titles).toContain(r.title);
    expect(titles).toContain("CFO");
    expect(titles).toContain("COO");
    expect(titles).toHaveLength(real.length + 1); // COO is the only short form nobody has as a title
  });

  it("never suggests anything that finds nobody, and CFO and COO find the right people", async () => {
    const total = async (args: Search) => ((await search(recruiter, args)).data as Row[])[0]?.total_count ?? 0;
    for (const title of (await recruiter.rpc("search_titles")).data as string[]) {
      expect(await total({ p_title: title }), title).toBeGreaterThan(0);
    }
    for (const c of (await recruiter.rpc("search_cities")).data as City[]) {
      expect(await total({ p_city: c.city, p_state: c.state }), `${c.city}, ${c.state}`).toBeGreaterThan(0);
    }
    const [want] = await sql`
      select count(*) filter (where title in ('CFO', 'Chief Financial Officer', 'Chief Financial Officer (CFO)', 'Interim CFO'))::int as cfo,
             count(*) filter (where title = 'Chief Operating Officer')::int as coo
      from public.people where has_email`;
    expect(await total({ p_title: "CFO" })).toBe(want.cfo);
    expect(await total({ p_title: "COO" })).toBe(want.coo);
  });

  it("refuses a Hiring manager and anyone not signed in", async () => {
    for (const fn of ["search_cities", "search_titles"]) {
      const hm = await hiringManager.rpc(fn);
      expect(hm.data, fn).toBeNull();
      expect(hm.error?.code, fn).toBe("42501");
      const anon = await client().rpc(fn);
      expect(anon.data, fn).toBeNull();
      expect(anon.error, fn).not.toBeNull();
    }
  });
});

describe("speed on the full data (F3: under 2 seconds)", () => {
  it("answers every search in under 2 seconds", async () => {
    const cases: [string, Search][] = [
      ["CFO / Dallas / TX", { p_title: "CFO", p_city: "Dallas", p_state: "TX" }],
      ["Chief Financial Officer", { p_title: "Chief Financial Officer" }],
      ["Interim CFO", { p_title: "Interim CFO" }],
      ["COO / Houston", { p_title: "COO", p_city: "Houston" }],
      ["manager (all states)", { p_title: "manager" }],
      ["manager, last page", { p_title: "manager", p_page: 10_000 }],
      ["state TX only", { p_state: "TX" }],
      ["city Tampa only", { p_city: "tampa" }],
      ["HVAC Technician / Chicago / IL", { p_title: "HVAC Technician", p_city: "Chicago", p_state: "IL" }],
      ["no match", { p_title: "Astronaut" }],
      ["% (literal)", { p_title: "%" }],
    ];
    const timings: { search: string; ms: number; total: number }[] = [];
    for (const [label, args] of cases) {
      const start = performance.now();
      const { data, error } = await search(recruiter, args);
      const ms = Math.round(performance.now() - start);
      expect(error, label).toBeNull();
      timings.push({ search: label, ms, total: (data as Row[])[0]?.total_count ?? 0 });
    }
    const start = performance.now();
    const states = await recruiter.rpc("search_states");
    timings.push({ search: "state list", ms: Math.round(performance.now() - start), total: (states.data as unknown[]).length });
    for (const fn of ["search_cities", "search_titles"]) {
      const t0 = performance.now();
      const list = await recruiter.rpc(fn);
      expect(list.error, fn).toBeNull();
      timings.push({ search: fn, ms: Math.round(performance.now() - t0), total: (list.data as unknown[]).length });
    }

    console.log("\nSearch timings through the API, full data (ms):");
    console.table(timings);
    for (const t of timings) expect(t.ms, t.search).toBeLessThan(2000);
  });
});
