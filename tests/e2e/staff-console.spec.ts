// The staff console in a real browser (step 8). The overview shows open
// requests, new customers and records opened today against the cap, matching
// the database. Staff open a customer's workspace (requests, campaigns, usage,
// charges, activity, jobs) and work inside it: a request
// sent there shows in the customer's log as Harbor staff, with the name.
// Settings are for a Staff admin only; live mode is refused with the reason.
// Then the screens on a phone.
//
// Uses its own company, "E2E Console Test" (e2e-console.test), created once
// and kept. Its requests, updates and their alerts are deleted before and
// after, through the local database URL. The cap in settings is never changed
// here (every change is logged for good): the cap form is saved with the value
// it already has, which changes and logs nothing. Log rows stay.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const DOMAIN = "e2e-console.test";
const NAME = "E2E Console Test";
const LIVE_REFUSED = "Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode.";
let TEST_PASSWORD = "";

const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
let company = "";

async function cleanUp() {
  if (!company) return;
  await sql`delete from public.staff_alerts where request_id in (select id from public.requests where company_id = ${company})`;
  await sql`delete from public.request_internal_notes where company_id = ${company}`;
  await sql`delete from public.request_updates where company_id = ${company}`;
  await sql`delete from public.requests where company_id = ${company}`;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const seed = await import("../../scripts/seed-accounts.mjs");
  TEST_PASSWORD = seed.TEST_PASSWORD;
  await seed.seedAccounts(sql);
  await seed.createAccount(sql, { email: `owner@${DOMAIN}`, fullName: "Cleo Console-Owner", companyName: NAME, companyRole: "owner" });
  [{ id: company }] = await sql`select id from public.companies where domain = ${DOMAIN}`;
  await cleanUp();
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

async function noSideScroll(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

async function realCounts() {
  const [r] = await sql`
    select (select count(*)::int from public.requests where status <> 'done') as open_requests,
           (select count(*)::int from public.companies where created_at >= now() - interval '7 days') as new_customers,
           (select count(*)::int from public.contact_opens
             where (opened_at at time zone 'America/Chicago')::date = (now() at time zone 'America/Chicago')::date) as opened_today,
           (select daily_open_cap from public.settings) as cap`;
  return r as { open_requests: number; new_customers: number; opened_today: number; cap: number };
}

test("the overview shows open requests, new customers and records opened today against the cap", async ({ browser }) => {
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  await staff.getByRole("link", { name: "Overview" }).first().click();
  await expect(staff).toHaveURL(`${BASE}/staff`);
  const real = await realCounts();
  await expect(staff.getByTestId("overview-open-requests")).toHaveText(String(real.open_requests));
  await expect(staff.getByTestId("overview-new-customers")).toHaveText(String(real.new_customers));
  await expect(staff.getByTestId("overview-opened-today")).toHaveText(String(real.opened_today));
  await expect(staff.getByTestId("overview-cap")).toContainText(`/ ${real.cap}`);
  await expect(staff.getByTestId("overview-cap-text")).toContainText(`${real.opened_today} of ${real.cap} opened today`);
  await expect(staff.getByTestId("staff-alerts")).toBeVisible();
  await staff.screenshot({ path: "test-results/staff-overview-desktop.png", fullPage: true });
});

test("staff open a customer's workspace and work inside it; the customer sees it was staff and who", async ({ browser }) => {
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  await staff.goto(`${BASE}/staff/customers`);
  const row = staff.getByTestId("customer-row").filter({ hasText: NAME });
  await expect(row).toContainText(DOMAIN);
  await row.getByRole("link", { name: NAME }).click();
  await expect(staff).toHaveURL(`${BASE}/staff/customers/${company}`);
  for (const id of ["workspace-usage", "workspace-requests", "workspace-campaigns", "workspace-charges", "workspace-activity"]) {
    await expect(staff.getByTestId(id)).toBeVisible();
  }
  // Jobs (F6) are built: the workspace lists the customer's jobs and has a form to create one.
  await expect(staff.getByTestId("workspace-jobs")).toBeVisible();
  await expect(staff.getByTestId("new-job")).toBeVisible();
  await expect(staff.getByTestId("workspace-notice")).toContainText("logged on E2E Console Test's account as Harbor staff");
  await expect(staff.getByRole("link", { name: `Search people for ${NAME}` })).toHaveAttribute("href", `/search?customer=${company}`);

  // Send a request inside the customer's account.
  // The workspace also has a job form with its own Location field, so stay inside the request form.
  const requestForm = staff.getByTestId("new-request");
  await requestForm.getByLabel("Role to hire").fill("E2E Console CFO");
  await requestForm.getByLabel("Location").fill("Austin, TX");
  await requestForm.getByRole("button", { name: "Send request" }).click();
  await expect(staff).toHaveURL(/\/requests\/[0-9a-f-]{36}\?sent=1/);
  await expect(staff.locator("h1")).toHaveText("1 × E2E Console CFO");
  await expect(staff.locator(".lead")).toContainText("by Olly Operator (Harbor staff)");

  await staff.goto(`${BASE}/staff/customers/${company}`);
  await expect(staff.getByTestId("workspace-requests")).toContainText("1 × E2E Console CFO");
  const sentLine = staff.getByTestId("workspace-activity").locator("li").filter({ hasText: "Sent a request: 1 × E2E Console CFO in Austin, TX" }).first();
  await expect(sentLine).toContainText("by Olly Operator");
  // The staff alert it caused is in the workspace log too, marked Staff only.
  await expect(staff.getByTestId("workspace-activity").locator("li").filter({ hasText: "Staff alert for a new request" }).first()).toContainText("Staff only");
  await staff.screenshot({ path: "test-results/staff-workspace-desktop.png", fullPage: true });

  // The customer's Owner sees it in their log: Harbor staff, and who.
  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/team`);
  const line = owner.locator(".log li").filter({ hasText: "Sent a request: 1 × E2E Console CFO" }).first();
  await expect(line).toContainText("by Olly Operator");
  await expect(line).toContainText("Harbor staff");
  await owner.goto(`${BASE}/requests`);
  await expect(owner.getByTestId("request-row").filter({ hasText: "E2E Console CFO" })).toBeVisible();
});

test("settings are for a Staff admin only, and live mode is refused with the reason", async ({ browser }) => {
  // An Operator: no link, and the server turns them away.
  const op = await signedIn(browser, "operator@harbor-staff.test");
  await expect(op.getByRole("link", { name: "Settings" })).toHaveCount(0);
  await op.goto(`${BASE}/staff/settings`);
  await expect(op.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  await expect(op.getByTestId("cap-form")).toHaveCount(0);

  // A customer cannot open the console at all.
  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  for (const path of ["/staff", "/staff/customers", `/staff/customers/${company}`, "/staff/settings"]) {
    await owner.goto(`${BASE}${path}`);
    await expect(owner.getByRole("heading", { name: "Not available for your role" })).toBeVisible();
  }

  const admin = await signedIn(browser, "admin@harbor-staff.test");
  await admin.getByRole("link", { name: "Settings" }).first().click();
  await expect(admin).toHaveURL(`${BASE}/staff/settings`);
  const { cap } = await realCounts();
  await expect(admin.getByLabel(/Daily cap/)).toHaveValue(String(cap));

  // Live is refused with the reason, and the connector stays in test mode.
  const email = admin.getByTestId("connector-email");
  await email.getByLabel("Email sending mode").selectOption("live");
  await email.getByRole("button", { name: "Save mode" }).click();
  const refused = admin.getByTestId("connector-email-error");
  await expect(refused).toContainText("Live mode refused");
  await expect(refused).toContainText(LIVE_REFUSED);
  const staffAlerts = admin.getByTestId("connector-staff_alerts");
  await staffAlerts.getByLabel("Staff alerts mode").selectOption("live");
  await staffAlerts.getByRole("button", { name: "Save mode" }).click();
  await expect(admin.getByTestId("connector-staff_alerts-error")).toContainText(LIVE_REFUSED);
  const modes = await sql`select string_agg(mode, ',' order by name) as m from public.connector_settings`;
  expect(modes[0].m).toBe("test,test,test,test");
  await admin.screenshot({ path: "test-results/staff-settings-desktop.png", fullPage: true });

  // Saving the cap it already has: accepted, nothing changes, nothing logged.
  const [{ n: before }] = await sql`select count(*)::int as n from public.activity_log where action = 'settings.updated'`;
  await admin.getByRole("button", { name: "Save daily cap" }).click();
  await expect(admin.getByTestId("cap-form-ok")).toContainText(`Daily cap saved: ${cap} new contacts a day`);
  const [{ n: after }] = await sql`select count(*)::int as n from public.activity_log where action = 'settings.updated'`;
  expect(after).toBe(before);
});

test("on a phone, the overview, a workspace and settings fit the screen", async ({ browser }) => {
  const admin = await signedIn(browser, "admin@harbor-staff.test", true);
  for (const [path, testId, shot] of [
    ["/staff", "overview", "staff-overview-phone"],
    [`/staff/customers`, "customers", "staff-customers-phone"],
    [`/staff/customers/${company}`, "workspace-usage", "staff-workspace-phone"],
    ["/staff/settings", "settings-cap", "staff-settings-phone"],
  ] as const) {
    await admin.goto(`${BASE}${path}`);
    await expect(admin.getByTestId(testId)).toBeVisible();
    await noSideScroll(admin);
    await admin.screenshot({ path: `test-results/${shot}.png`, fullPage: true });
  }
});
