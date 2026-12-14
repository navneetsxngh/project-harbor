// Campaigns in a real browser (step 6), on the full seed data. A recruiter
// ticks a person in search, starts a campaign, sees how many records it uses
// and confirms. More people are added (one already opened, one Do not
// contact). The email is written and sent with one failing on purpose: each
// person shows Sent · test mode, not delivered, Failed or Blocked, and a
// double click sends nothing twice. Over the daily cap, nobody is added. Staff
// work for the customer and the log says it was staff. Invite emails go
// through the connector. Then the screens on a phone.
//
// Uses its own company, "E2E Campaign Test" (e2e-camp.test), created once and
// kept, with an active plan. Before and after (even when a test fails) its
// campaigns, recipients, outbox rows, records and test invites, the filler
// records and a cap alert this file caused are deleted, through the local
// database URL. The cap in settings is never changed. Log rows stay.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const DOMAIN = "e2e-camp.test";
const NAME = "E2E Campaign Test";
let TEST_PASSWORD = "";

type Target = { id: string; name: string; title: string; city: string; state: string };

const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
let company = "";
let alertWasThere = false;
const t: Record<"first" | "second" | "dnc" | "cap1" | "cap2", Target> = {} as never;

const todayAlertSql = () => sql`
  select count(*)::int as n from public.staff_alerts
   where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;

async function cleanUp() {
  if (!company) return;
  await sql`delete from public.email_outbox where company_id = ${company}`;
  await sql`delete from public.campaign_recipients where company_id = ${company}`;
  await sql`delete from public.campaigns where company_id = ${company}`;
  await sql`delete from public.contact_opens where company_id = ${company}`;
  await sql`delete from public.invites where company_id = ${company} and email like 'inv-%'`;
  if (!alertWasThere) {
    await sql`delete from public.staff_alerts where kind = 'daily_cap_reached' and alert_day = (now() at time zone 'America/Chicago')::date`;
  }
}

async function pick(where: ReturnType<typeof sql>, exclude: string[]): Promise<Target> {
  const [row] = await sql`
    select p.id, p.first_name || ' ' || p.last_name as name, p.title, p.city, p.state
      from public.people p
     where p.has_email and p.title is not null and p.city is not null and p.state is not null
       and lower(p.title) not in (select term from public.title_synonyms)
       and not exists (select 1 from public.contact_opens o where o.person_id = p.id and o.company_id = ${company})
       and not (p.id = any(${exclude}::uuid[]))
       -- Nobody else has the same name, so lists can be checked by name.
       and not exists (select 1 from public.people q
                        where q.id <> p.id and lower(q.first_name) = lower(p.first_name) and lower(q.last_name) = lower(p.last_name))
       and ${where}
     order by p.id desc
     limit 1`;
  expect(row, "a person to add").toBeTruthy();
  return row as unknown as Target;
}

/**
 * The person's whole name, so "Kai Demo" does not also match "Kai Democrest"
 * (the seed file has 200 such pairs). The page text runs straight on after a
 * name ("Kai DemoBlocked"), so the check is "not followed by a lowercase
 * letter". No name in the file appears inside another one after its start.
 */
function nameRe(p: Target): RegExp {
  const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`${esc(p.name)}(?!\\p{Ll})`, "u");
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const seed = await import("../../scripts/seed-accounts.mjs");
  TEST_PASSWORD = seed.TEST_PASSWORD;
  await seed.seedAccounts(sql);
  await seed.createAccount(sql, { email: `owner@${DOMAIN}`, fullName: "Cam Campaign-Owner", companyName: NAME, companyRole: "owner" });
  await seed.createAccount(sql, { email: `recruiter@${DOMAIN}`, fullName: "Rae Campaign-Recruiter", company: DOMAIN, companyRole: "recruiter" });
  await seed.activatePlan(sql, DOMAIN);
  [{ id: company }] = await sql`select id from public.companies where domain = ${DOMAIN}`;
  alertWasThere = (await todayAlertSql())[0].n > 0;
  await cleanUp();

  const used: string[] = [];
  const take = async (key: keyof typeof t, dnc: boolean) => {
    t[key] = await pick(dnc ? sql`p.on_dnc` : sql`not p.on_dnc`, used);
    used.push(t[key].id);
  };
  await take("first", false);
  await take("second", false);
  await take("dnc", true);
  await take("cap1", false);
  await take("cap2", false);
});

test.afterAll(async () => {
  await cleanUp();
  await sql.end();
});

async function signedIn(browser: Browser, email: string, phone = false): Promise<Page> {
  const context = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : {});
  const page = await context.newPage();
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
async function findPerson(page: Page, p: Target) {
  const q = new URLSearchParams({ title: p.title, city: p.city, state: p.state, page: "1" });
  await page.goto(`${BASE}/search?${q}`);
  const row = page.locator(`tr[data-person-id="${p.id}"]`);
  await expect(page.getByTestId("search-results")).toBeVisible();
  for (let pageNo = 1; pageNo < 20 && !(await row.isVisible()); pageNo++) {
    const next = page.getByRole("link", { name: "Next" });
    if ((await next.count()) === 0) break;
    await next.click();
    await expect(page.getByTestId("page-of")).toContainText(`Page ${pageNo + 1} of`);
  }
  await expect(row).toBeVisible();
  return row;
}

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

let campaignId = "";

test("a recruiter picks people in search, confirms the records it uses, and sends", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`);
  await expect(page.getByRole("link", { name: "Campaigns" })).toBeVisible();

  // Tick one person in search and start a new campaign for them.
  const row = await findPerson(page, t.first);
  await row.getByRole("checkbox", { name: `Select ${t.first.name}` }).check();
  await page.getByRole("button", { name: "Add selected to a campaign" }).click();
  await expect(page.getByTestId("picked")).toContainText(nameRe(t.first));
  await page.getByLabel("Campaign name").fill("E2E CFO outreach");
  await page.getByRole("button", { name: "Create campaign" }).click();

  // Nothing is opened before the confirm.
  await expect(page.getByTestId("preview")).toContainText("This uses 1 record");
  const [before] = await sql`select count(*)::int as n from public.contact_opens where company_id = ${company}`;
  expect(before.n).toBe(0);
  campaignId = new URL(page.url()).searchParams.get("campaign")!;
  await page.screenshot({ path: "test-results/campaign-confirm-desktop.png", fullPage: true });
  await page.getByRole("button", { name: "Confirm: add 1 person, use 1 record" }).click();
  await expect(page).toHaveURL(new RegExp(`/campaigns/${campaignId}`));
  await expect(page.getByTestId("added-notice")).toContainText("Added 1 person. Used 1 record.");

  // Add more: the same person again (not twice), someone new, and a Do not contact person.
  const q = new URLSearchParams({ campaign: campaignId });
  for (const p of [t.first, t.second, t.dnc]) q.append("person", p.id);
  await page.goto(`${BASE}/campaigns/add?${q}`);
  const preview = page.getByTestId("preview");
  await expect(preview).toContainText("This uses 1 record");
  await expect(preview).toContainText("1 Do not contact: added as Blocked, never opened, charged for or emailed.");
  await expect(preview).toContainText("1 already in this campaign: not added twice.");
  await page.getByRole("button", { name: "Confirm: add 2 people, use 1 record" }).click();
  await expect(page.getByTestId("added-notice")).toContainText("Added 2 people (1 Blocked · Do not contact). Used 1 record.");
  const [opens] = await sql`select count(*)::int as n, count(*) filter (where person_id = ${t.dnc.id})::int as dnc
                              from public.contact_opens where company_id = ${company}`;
  expect(opens).toEqual({ n: 2, dnc: 0 });

  // Write the email and send, with one failing on purpose; double click the send.
  await page.getByLabel("Subject").fill("A CFO role");
  await page.getByLabel("Message").fill("Hello, would you like to talk about a CFO role?");
  await page.getByRole("button", { name: "Save email" }).click();
  await expect(page.getByTestId("campaign-email-ok")).toBeVisible();
  await page.reload();
  await page.getByRole("button", { name: "Send to 2 people" }).click();
  await expect(page.getByTestId("send-confirm")).toContainText("Test mode: the email connector sends nothing");
  await page.getByLabel("Test mode only: make one email fail on purpose, to see how Failed looks.").check();
  await page.getByRole("button", { name: "Yes, send" }).dblclick();
  await expect(page.getByTestId("send-notice")).toContainText("Campaign sent in test mode. Nothing was delivered.");
  await page.reload();
  await expect(page.getByTestId("campaign-status")).toHaveText("Sent · test mode");
  const recipients = page.getByTestId("recipients");
  await expect(recipients.locator("tr", { hasText: nameRe(t.dnc) })).toContainText("Blocked · Do not contact");
  await expect(recipients.locator('[data-status="sent"]')).toHaveCount(1);
  await expect(recipients.locator('[data-status="sent"]')).toContainText("Sent · test mode, not delivered");
  await expect(recipients.locator('[data-status="failed"]')).toContainText("Failed on purpose (test mode). Nothing was sent.");
  await expect(page.getByRole("button", { name: /Send to|Resume sending/ })).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toContain("@");
  await page.screenshot({ path: "test-results/campaign-sent-desktop.png", fullPage: true });

  const outbox = await sql`select recipient_id, mode from public.email_outbox where campaign_id = ${campaignId}`;
  expect(outbox.length).toBe(2);
  expect(new Set(outbox.map((o) => o.recipient_id)).size).toBe(2);
  expect(outbox.every((o) => o.mode === "test")).toBe(true);
});

test("adding people that would pass the daily cap turns Confirm off, says how many are left, and adds and opens nobody", async ({ browser }) => {
  const filler: string[] = [];
  const page = await signedIn(browser, `recruiter@${DOMAIN}`);
  try {
    await page.goto(`${BASE}/campaigns`);
    await page.getByLabel("Campaign name").fill("E2E cap");
    await page.getByRole("button", { name: "Create campaign" }).click();
    await expect(page).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
    const capCampaign = page.url().split("/").pop()!;

    // Fill today up to one below the cap with filler records (no opener), kept by id.
    const [today] = await sql`
      select (select daily_open_cap from public.settings) - count(*)::int as left from public.contact_opens
       where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date`;
    const rows = await sql`
      insert into public.contact_opens (company_id, person_id)
      select ${company}, p.id from public.people p
       where p.has_email and p.id not in (${t.cap1.id}, ${t.cap2.id})
         and not exists (select 1 from public.contact_opens o where o.company_id = ${company} and o.person_id = p.id)
       order by p.id limit ${Math.max(today.left - 1, 0)}
      returning id`;
    filler.push(...rows.map((r) => String(r.id)));

    const q = new URLSearchParams({ campaign: capCampaign });
    q.append("person", t.cap1.id);
    q.append("person", t.cap2.id);
    await page.goto(`${BASE}/campaigns/add?${q}`);
    const over = page.getByTestId("over-limit");
    await expect(over).toContainText("Over today's limit");
    await expect(over).toContainText("Only 1 new contact can be opened today, for all customers together, so Confirm is turned off.");
    // The button is off; the database check behind it (add_to_campaign) is
    // tested in tests/integration/campaigns.test.ts and 11_campaigns.test.sql.
    await expect(page.getByRole("button", { name: "Confirm: add 2 people, use 2 records" })).toBeDisabled();
    await page.screenshot({ path: "test-results/campaign-cap-desktop.png", fullPage: true });

    const [r] = await sql`select count(*)::int as n from public.campaign_recipients where campaign_id = ${capCampaign}`;
    expect(r.n).toBe(0);
    const [o] = await sql`select count(*)::int as n from public.contact_opens where person_id in (${t.cap1.id}, ${t.cap2.id})
                                                                          and company_id = ${company}`;
    expect(o.n).toBe(0);
  } finally {
    if (filler.length) await sql`delete from public.contact_opens where id = any(${filler}::bigint[])`;
  }
});

test("staff work on a customer's campaign, and the customer sees it was staff", async ({ browser }) => {
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  await staff.goto(`${BASE}/campaigns`);
  await staff.getByLabel("Customer").selectOption({ label: NAME });
  await staff.getByLabel("Campaign name").fill("E2E staff campaign");
  await staff.getByRole("button", { name: "Create campaign" }).click();
  await expect(staff).toHaveURL(/\/campaigns\/[0-9a-f-]{36}$/);
  const staffCampaign = staff.url().split("/").pop()!;
  // Someone the customer already opened: free.
  const q = new URLSearchParams({ campaign: staffCampaign, customer: company });
  q.append("person", t.second.id);
  await staff.goto(`${BASE}/campaigns/add?${q}`);
  await expect(staff.getByTestId("preview")).toContainText("This uses no records.");
  await staff.getByRole("button", { name: "Confirm: add 1 person, use 0 records" }).click();
  await expect(staff.getByTestId("added-notice")).toContainText("Added 1 person. No records used.");

  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/campaigns`);
  await expect(owner.getByTestId("campaigns")).toContainText("E2E staff campaign");
  await owner.goto(`${BASE}/team`);
  const log = owner.locator(".log li", { hasText: "Created the campaign E2E staff campaign" }).first();
  await expect(log).toContainText("Olly Operator");
  await expect(log).toContainText("Harbor staff");

  // Invite emails go through the same connector, in test mode.
  const email = `inv-${Date.now()}@${DOMAIN}`;
  await owner.getByLabel("Email").fill(email);
  await owner.getByRole("button", { name: "Invite" }).click();
  const notice = owner.getByTestId("invite-link");
  await expect(notice).toContainText("No email was sent");
  await expect(owner.getByTestId("invite-email-result")).toContainText("Sent · test mode, not delivered");
  const rows = await sql`select kind, status, mode from public.email_outbox where to_email = ${email}`;
  expect(rows).toEqual([{ kind: "invite", status: "sent", mode: "test" }]);
});

test("on a phone, picking in search and the campaign page fit the screen", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`, true);
  const row = await findPerson(page, t.first);
  await expect(row.getByRole("checkbox", { name: `Select ${t.first.name}` })).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: "test-results/campaign-pick-phone.png", fullPage: true });
  await page.goto(`${BASE}/campaigns/${campaignId}`);
  await expect(page.getByTestId("recipients")).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: "test-results/campaign-sent-phone.png", fullPage: true });
});
