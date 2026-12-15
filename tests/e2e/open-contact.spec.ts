// Opening contacts in a real browser (step 4), on the full seed data.
// An Acme recruiter opens people (direct number, no direct number,
// do-not-contact), opening again is free, the Owner's usage page goes up by
// exactly the new records, Globex (no plan) is refused, the daily cap message
// shows, and staff open for Acme only after picking it, logged as staff.
//
// Cleans up after itself, even when a test fails: the Acme records, the
// filler records and the cap alert this file made are deleted (through the
// local database URL, only rows this file made). The cap in settings is never
// changed: filler records bring today's count up to the cap instead. Running it twice gives the same
// result, and Acme's usage does not grow. Log rows stay: the log cannot be
// deleted. Needs `npm run up` (seed loaded) first.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
let TEST_PASSWORD = "";

type Target = {
  id: string;
  name: string;
  title: string;
  city: string;
  state: string;
  email: string;
  direct_phone: string | null;
};

const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
let acme = "";
let globex = "";
let alertWasThere = false;
const filler: string[] = []; // ids of filler records, deleted at the end
const t: Record<"direct" | "noDirect" | "dnc" | "staff" | "globex" | "cap", Target> = {} as never;

const todayAlertSql = () => sql`
  select count(*)::int as n from public.staff_alerts
   where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;

async function pick(where: ReturnType<typeof sql>, exclude: string[]): Promise<Target> {
  const [row] = await sql`
    select p.id, p.first_name || ' ' || p.last_name as name, p.title, p.city, p.state, c.email, c.direct_phone
      from public.people p join private.contacts c on c.person_id = p.id
     where p.has_email and p.title is not null and p.city is not null and p.state is not null
       and lower(p.title) not in (select term from public.title_synonyms)
       and not exists (select 1 from public.contact_opens o where o.person_id = p.id and o.company_id in (${acme}, ${globex}))
       and not (p.id = any(${exclude}::uuid[]))
       -- Nobody else has the same name, so lists can be checked by name.
       and not exists (select 1 from public.people q
                        where q.id <> p.id and lower(q.first_name) = lower(p.first_name) and lower(q.last_name) = lower(p.last_name))
       and ${where}
     order by p.id
     limit 1`;
  expect(row, "a person to open").toBeTruthy();
  return row as unknown as Target;
}

/**
 * The person's whole name, so "Kai Demo" does not also match "Kai Democrest"
 * (the seed file has 200 such pairs). The page text runs straight on after a
 * name ("Kai DemoBlocked"), so the check is "not followed by a lowercase
 * letter". No name in the file appears inside another one after its start.
 */
function nameRe(p: Target, before = ""): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${esc(before)}${esc(p.name)}(?!\\p{Ll})`, "u");
}

async function cleanUp() {
  if (!acme) return;
  if (filler.length) await sql`delete from public.contact_opens where id = any(${filler}::bigint[])`;
  filler.length = 0;
  const ids = Object.values(t).map((x) => x.id);
  if (ids.length) await sql`delete from public.contact_opens where company_id = ${acme} and person_id = any(${ids}::uuid[])`;
  if (!alertWasThere) {
    await sql`delete from public.staff_alerts
               where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  }
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  ({ TEST_PASSWORD } = await import("../../scripts/seed-accounts.mjs"));
  const companies = await sql`select id, domain, plan_status from public.companies where domain in ('acme.test', 'globex.test')`;
  acme = companies.find((c) => c.domain === "acme.test")!.id;
  globex = companies.find((c) => c.domain === "globex.test")!.id;
  expect(companies.find((c) => c.domain === "acme.test")!.plan_status).toBe("active");
  expect(companies.find((c) => c.domain === "globex.test")!.plan_status).toBe("none");
  alertWasThere = (await todayAlertSql())[0].n > 0;

  const used: string[] = [];
  const take = async (key: keyof typeof t, where: ReturnType<typeof sql>) => {
    t[key] = await pick(where, used);
    used.push(t[key].id);
  };
  await take("direct", sql`not p.on_dnc and c.direct_phone is not null`);
  await take("noDirect", sql`not p.on_dnc and c.direct_phone is null`);
  await take("dnc", sql`p.on_dnc`);
  // Someone on page 2 or later of their own search, so picking the customer
  // (which goes back to page 1) is always followed by paging to them again.
  // At least 25 people with the same title, city and state sort before them.
  await take("staff", sql`not p.on_dnc and (
    select count(*) from public.people q
     where q.has_email and q.title = p.title and q.city = p.city and q.state = p.state
       and (lower(q.last_name), lower(q.first_name), q.id) < (lower(p.last_name), lower(p.first_name), p.id)) >= 25`);
  // Someone whose own search fits on one page, so the search has no pager.
  // With the staff target above, every run pages through both kinds of
  // results, whatever the seed gave each person.
  await take("globex", sql`not p.on_dnc and (
    select count(*) from public.people q
     where q.has_email and q.title = p.title and q.city = p.city and q.state = p.state) <= 25`);
  await take("cap", sql`not p.on_dnc`);
});

test.afterAll(async () => {
  await cleanUp();
  await sql.end();
});

async function signedIn(browser: Browser, email: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await page.goto(`${BASE}/sign-in`);
  const submit = page.getByRole("button", { name: "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await submit.click();
  await expect(page).toHaveURL(`${BASE}/home`);
  return page;
}

/** Searches for the person's title, city and state, and pages on until their row shows. */
async function findPerson(page: Page, p: Target, customer = "") {
  const q = new URLSearchParams({ title: p.title, city: p.city, state: p.state, page: "1" });
  if (customer) q.set("customer", customer);
  await page.goto(`${BASE}/search?${q}`);
  return pageTo(page, p);
}

/**
 * From the results on screen, pages on with Next until the person's row shows.
 * People get new ids on every seed, so anyone can be on any page.
 * Results that fit on one page have no pager ("Page X of Y" and Next are not
 * there), so the page number is only read when the pager is on screen.
 */
async function pageTo(page: Page, p: Target) {
  const row = page.locator(`tr[data-person-id="${p.id}"]`);
  await expect(page.getByTestId("search-results")).toBeVisible();
  const pageOf = page.getByTestId("page-of");
  // The pager is part of the results panel, so once the results show, it is
  // either there or not at all.
  let pageNo = (await pageOf.count()) === 0 ? 1 : Number((/Page (\d+) of/.exec(await pageOf.innerText()) ?? [])[1] ?? 1);
  for (let tries = 0; tries < 20 && !(await row.isVisible()); tries++) {
    const next = page.getByRole("link", { name: "Next" });
    if ((await next.count()) === 0) break;
    await next.click();
    pageNo += 1;
    await expect(pageOf).toContainText(`Page ${pageNo} of`);
  }
  await expect(row).toBeVisible();
  return row;
}

function contactRow(page: Page, p: Target) {
  return page.locator(`tr[data-person-id="${p.id}"] + tr.contact-row`);
}

async function usage(page: Page) {
  await page.goto(`${BASE}/usage`);
  await expect(page.getByTestId("usage")).toBeVisible();
  const n = async (id: string) => Number(await page.getByTestId(id).innerText());
  return { used: await n("usage-used"), left: await n("usage-left"), extra: await page.getByTestId("usage-extra").innerText() };
}

async function realUsed(): Promise<number> {
  const [r] = await sql`
    select count(*)::int as n from public.contact_opens
     where company_id = ${acme}
       and opened_at >= date_trunc('month', now() at time zone 'America/Chicago') at time zone 'America/Chicago'`;
  return r.n;
}

function phoneText(digits: string | null): string {
  return digits ? `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}` : "No direct number available";
}

test("a recruiter opens contacts, reopening is free, and the Owner's usage matches", async ({ browser }) => {
  const owner = await signedIn(browser, "owner@acme.test");
  const before = await usage(owner);
  expect(before.used).toBe(await realUsed());
  await expect(owner.getByTestId("records-meter")).toContainText(`${before.left} of`);

  const recruiter = await signedIn(browser, "recruiter@acme.test");
  // Recruiters cannot see usage, on the page or in the rail.
  await expect(recruiter.getByTestId("records-meter")).toHaveCount(0);
  await recruiter.goto(`${BASE}/usage`);
  await expect(recruiter.getByText("Not available for your role")).toBeVisible();

  // Direct number.
  let row = await findPerson(recruiter, t.direct);
  await expect(row.getByText("Opened", { exact: true })).toHaveCount(0);
  await row.getByRole("button", { name: `Show contact: ${t.direct.name}` }).click();
  let card = contactRow(recruiter, t.direct);
  await expect(card.getByTestId("contact-email")).toHaveText(t.direct.email);
  await expect(card.getByTestId("contact-phone")).toHaveText(phoneText(t.direct.direct_phone));
  await expect(card).toContainText("Opened · used 1 record");
  await expect(row.getByText("Opened", { exact: true })).toBeVisible();
  await recruiter.screenshot({ path: "test-results/contact-opened-desktop.png", fullPage: true });

  // No direct number.
  row = await findPerson(recruiter, t.noDirect);
  await row.getByRole("button", { name: `Show contact: ${t.noDirect.name}` }).click();
  card = contactRow(recruiter, t.noDirect);
  await expect(card.getByTestId("contact-email")).toHaveText(t.noDirect.email);
  await expect(card.getByTestId("contact-phone")).toHaveText("No direct number available");

  // Do not contact: can be opened, keeps the badge, will never be emailed.
  row = await findPerson(recruiter, t.dnc);
  await expect(row.getByText("Do not contact")).toBeVisible();
  await row.getByRole("button", { name: `Show contact: ${t.dnc.name}` }).click();
  card = contactRow(recruiter, t.dnc);
  await expect(card.getByTestId("contact-email")).toHaveText(t.dnc.email);
  await expect(card.getByTestId("contact-dnc")).toHaveText("Do not contact: this person will never be emailed.");
  await expect(row.getByText("Do not contact")).toBeVisible();

  // Opening again, after a reload: marked Opened, "View, free", and free.
  row = await findPerson(recruiter, t.direct);
  await expect(row.getByText("Opened", { exact: true })).toBeVisible();
  await row.getByRole("button", { name: `View, free: ${t.direct.name}` }).click();
  card = contactRow(recruiter, t.direct);
  await expect(card).toContainText("Already opened · free");
  await expect(card.getByTestId("contact-email")).toHaveText(t.direct.email);

  // The Owner sees exactly three more records, matching the database.
  const after = await usage(owner);
  expect(after.used).toBe(before.used + 3);
  expect(after.used).toBe(await realUsed());
  expect(after.left).toBe(Math.max(before.left - 3, 0));
  await expect(owner.getByTestId("latest-records")).toContainText(nameRe(t.dnc));
  await owner.screenshot({ path: "test-results/usage-desktop.png", fullPage: true });
});

test("a company with no active plan is refused, and nothing is shown", async ({ browser }) => {
  const page = await signedIn(browser, "recruiter@globex.test");
  const row = await findPerson(page, t.globex);
  // This person's search fits on one page: no pager, and they are found anyway.
  await expect(page.getByTestId("page-of")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Result pages" })).toHaveCount(0);
  await row.getByRole("button", { name: `Show contact: ${t.globex.name}` }).click();
  const card = contactRow(page, t.globex);
  await expect(card.getByTestId("contact-refused")).toContainText("No active plan");
  await expect(card.getByTestId("contact-email")).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toContain("@");
  const [r] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${globex}`;
  expect(r.n).toBe(0);
});

test("at the daily cap the customer sees a clear message, uses no record, and reopening still works", async ({ browser }) => {
  const page = await signedIn(browser, "recruiter@acme.test");
  const usedBefore = await realUsed();
  const [today] = await sql`
    select (select daily_open_cap from public.settings) - count(*)::int as left
      from public.contact_opens
     where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date`;
  try {
    // Fill today up to the cap with Globex records (no opener), kept by id.
    const rows = await sql`
      insert into public.contact_opens (company_id, person_id)
      select ${globex}, p.id from public.people p
       where p.has_email and p.id <> ${t.cap.id}
         and not exists (select 1 from public.contact_opens o where o.company_id = ${globex} and o.person_id = p.id)
       order by p.id desc
       limit ${Math.max(today.left, 0)}
      returning id`;
    filler.push(...rows.map((r) => String(r.id)));
    let row = await findPerson(page, t.cap);
    await row.getByRole("button", { name: `Show contact: ${t.cap.name}` }).click();
    const card = contactRow(page, t.cap);
    await expect(card.getByTestId("contact-refused")).toContainText("Today's limit for new contacts is reached");
    await expect(card).toContainText("until midnight US Central time");
    await expect(card).not.toContainText(/alert|notified|sent/i);
    await expect(card.getByTestId("contact-email")).toHaveCount(0);
    await page.screenshot({ path: "test-results/contact-cap-desktop.png", fullPage: true });
    expect(await realUsed()).toBe(usedBefore);
    expect((await todayAlertSql())[0].n).toBe(1);

    row = await findPerson(page, t.direct);
    await row.getByRole("button", { name: `View, free: ${t.direct.name}` }).click();
    await expect(contactRow(page, t.direct)).toContainText("Already opened · free");
  } finally {
    await sql`delete from public.contact_opens where id = any(${filler}::bigint[])`;
    filler.length = 0;
  }
});

test("staff open for a customer only after picking it, and the customer sees it was staff", async ({ browser }) => {
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  // No customer picked: no Show contact button at all.
  let row = await findPerson(staff, t.staff);
  await expect(staff.getByTestId("pick-customer")).toBeVisible();
  await expect(staff.getByRole("button", { name: /Show contact|View, free/ })).toHaveCount(0);

  // Pick Acme: its records show as Opened, and a new open uses Acme's record.
  await staff.getByLabel("Working for customer").selectOption({ label: "Acme Corp" });
  await staff.getByRole("button", { name: "Use this customer" }).click();
  await expect(staff.getByTestId("working-for")).toContainText("Acme Corp");
  await expect(staff).toHaveURL(new RegExp(`customer=${acme}`));
  // Picking the customer goes back to page 1: page to the person again, and
  // the customer stays picked on every page.
  await expect(staff.getByTestId("page-of")).toContainText("Page 1 of");
  row = await pageTo(staff, t.staff);
  // This person is on page 2 or later, so the helper really paged.
  await expect(staff.getByTestId("page-of")).not.toContainText("Page 1 of");
  await expect(staff).toHaveURL(new RegExp(`customer=${acme}`));
  await expect(staff.getByTestId("working-for")).toContainText("Acme Corp");
  const usedBefore = await realUsed();
  await row.getByRole("button", { name: `Show contact: ${t.staff.name}` }).click();
  await expect(contactRow(staff, t.staff).getByTestId("contact-email")).toHaveText(t.staff.email);
  expect(await realUsed()).toBe(usedBefore + 1);

  const direct = await findPerson(staff, t.direct, acme);
  await expect(direct.getByText("Opened", { exact: true })).toBeVisible();
  await expect(direct.getByRole("button", { name: `View, free: ${t.direct.name}` })).toBeVisible();

  // The Owner sees the record and the log entry, both marked Harbor staff.
  const owner = await signedIn(browser, "owner@acme.test");
  await usage(owner);
  const item = owner.getByTestId("latest-records").locator("li", { hasText: nameRe(t.staff) });
  await expect(item).toContainText("opened by Harbor staff");
  await owner.goto(`${BASE}/team`);
  const log = owner.locator(".log li", { hasText: nameRe(t.staff, "Opened the contact for ") }).first();
  await expect(log).toContainText("Olly Operator");
  await expect(log).toContainText("Harbor staff");
  expect(await owner.locator("main").innerText()).not.toContain(t.staff.email);
});

test("on a phone, the opened contact and the usage page fit the screen", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await page.goto(`${BASE}/sign-in`);
  await expect(page.getByRole("button", { name: "Sign in" })).toBeEnabled();
  await page.getByLabel("Work email").fill("owner@acme.test");
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(`${BASE}/home`);

  const row = await findPerson(page, t.direct);
  await row.getByRole("button", { name: `View, free: ${t.direct.name}` }).click();
  await expect(contactRow(page, t.direct).getByTestId("contact-email")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/contact-opened-phone.png", fullPage: true });

  await page.goto(`${BASE}/usage`);
  await expect(page.getByTestId("usage")).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: "test-results/usage-phone.png", fullPage: true });
});
