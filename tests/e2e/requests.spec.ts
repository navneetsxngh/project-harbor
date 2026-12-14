// Done-for-you requests in a real browser (step 7). A Recruiter sends a
// request; the staff alert goes out through the connector in test mode and
// never claims it was delivered. An Operator takes it from the queue, moves
// it through In progress, Waiting on customer and Done, writes to the
// customer and writes an internal note. The customer sees every change and
// who made it, never the note. A Hiring manager only views. Two staff taking
// the same request at once: one gets it. Then the screens on a phone.
//
// Uses its own company, "E2E Request Test" (e2e-req.test), created once and
// kept. Before and after (even when a test fails) its requests, updates,
// notes and their alerts are deleted, through the local database URL. Log
// rows stay: the log cannot be deleted.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const DOMAIN = "e2e-req.test";
const NAME = "E2E Request Test";
const NOTE = "E2E-SECRET-NOTE: budget looks low";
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
  await seed.createAccount(sql, { email: `owner@${DOMAIN}`, fullName: "Rory Request-Owner", companyName: NAME, companyRole: "owner" });
  await seed.createAccount(sql, { email: `recruiter@${DOMAIN}`, fullName: "Remy Request-Recruiter", company: DOMAIN, companyRole: "recruiter" });
  await seed.createAccount(sql, { email: `hm@${DOMAIN}`, fullName: "Hal Request-Hiring-Manager", company: DOMAIN, companyRole: "hiring_manager" });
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

async function sendRequest(page: Page, role: string): Promise<string> {
  await page.goto(`${BASE}/requests`);
  await page.getByLabel("Role to hire").fill(role);
  await page.getByLabel("Location").fill("Dallas, TX");
  await page.getByLabel("How many people").fill("2");
  await page.getByLabel("Notes").fill("SaaS experience, hybrid");
  await page.getByRole("button", { name: "Send request" }).click();
  await expect(page).toHaveURL(/\/requests\/[0-9a-f-]{36}\?sent=1/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

let requestId = "";

test("a request goes from the customer's form to Done, with every step visible to both sides", async ({ browser }) => {
  // The customer sends it.
  const customer = await signedIn(browser, `recruiter@${DOMAIN}`);
  requestId = await sendRequest(customer, "E2E CFO");
  await expect(customer.getByTestId("request-sent")).toContainText("Request sent");
  await expect(customer.getByTestId("request-status-badge")).toHaveText("New");
  const alertNotice = customer.getByTestId("request-alert-notice");
  await expect(alertNotice).toContainText("Sent · test mode, not delivered");
  await expect(customer.locator("main")).not.toContainText(/\bdelivered to\b|was delivered|has been delivered/i);
  const [alert] = await sql`select status, mode from public.staff_alerts where request_id = ${requestId}`;
  expect(alert).toEqual({ status: "sent", mode: "test" });
  await customer.screenshot({ path: "test-results/request-sent-desktop.png", fullPage: true });

  // Staff see it in the queue and in the alerts.
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  await staff.goto(`${BASE}/requests?status=unassigned`);
  const row = staff.getByTestId("request-row").filter({ hasText: "E2E CFO" });
  await expect(row).toContainText(NAME);
  await expect(row).toContainText("New");
  await expect(staff.getByTestId("staff-alerts")).toContainText(`New request from ${NAME}: 2 × E2E CFO in Dallas, TX`);
  await expect(staff.getByTestId("staff-alert").filter({ hasText: "E2E CFO" })).toContainText("Sent · test mode, not delivered");
  await staff.screenshot({ path: "test-results/request-queue-desktop.png", fullPage: true });

  // The Operator takes it and works on it.
  await row.getByRole("link", { name: "E2E CFO" }).click();
  await expect(staff).toHaveURL(`${BASE}/requests/${requestId}`);
  await staff.getByRole("button", { name: "Take this request" }).click();
  await expect(staff.getByTestId("request-assignee")).toHaveText("Olly Operator");
  await staff.getByLabel("Move to").selectOption({ label: "In progress" });
  await staff.getByRole("button", { name: "Save status" }).click();
  await expect(staff.getByTestId("request-status-badge")).toHaveText("In progress");
  await staff.getByLabel("Message to the customer").fill("Can you share the salary range?");
  await staff.getByRole("button", { name: "Send message" }).click();
  await expect(staff.getByTestId("request-message-ok")).toBeVisible();
  await staff.getByLabel("Internal note").fill(NOTE);
  await staff.getByRole("button", { name: "Save internal note" }).click();
  await expect(staff.getByTestId("internal-note")).toContainText(NOTE);
  await staff.getByLabel("Move to").selectOption({ label: "Waiting on customer" });
  await staff.getByRole("button", { name: "Save status" }).click();
  await expect(staff.getByTestId("request-status-badge")).toHaveText("Waiting on customer");
  await staff.screenshot({ path: "test-results/request-staff-desktop.png", fullPage: true });

  // The customer sees each change and who made it, never the note.
  await customer.goto(`${BASE}/requests/${requestId}`);
  await expect(customer.getByTestId("request-status-badge")).toHaveText("Waiting on customer");
  await expect(customer.getByTestId("request-assignee")).toHaveText("Olly Operator");
  const timeline = customer.getByTestId("request-timeline");
  await expect(timeline.getByTestId("update-assigned")).toContainText("Olly Operator");
  const moves = timeline.getByTestId("update-status_changed");
  await expect(moves).toHaveCount(2);
  await expect(moves.nth(0)).toContainText("Moved it from New to In progress");
  await expect(moves.nth(0)).toContainText("Olly Operator");
  await expect(moves.nth(0)).toContainText("Harbor staff");
  await expect(moves.nth(1)).toContainText("Moved it from In progress to Waiting on customer");
  await expect(timeline.getByTestId("update-message")).toContainText("Can you share the salary range?");
  const body = await customer.locator("body").innerText();
  expect(body).not.toContain("E2E-SECRET-NOTE");
  expect(body).not.toMatch(/internal note/i);
  await customer.getByLabel("Message to Harbor staff").fill("$250k to $300k.");
  await customer.getByRole("button", { name: "Send message" }).click();
  await expect(customer.getByTestId("update-message").filter({ hasText: "$250k to $300k." })).toContainText("Remy Request-Recruiter");
  await customer.screenshot({ path: "test-results/request-customer-desktop.png", fullPage: true });

  // Staff see the answer and finish.
  await staff.reload();
  await expect(staff.getByTestId("update-message").filter({ hasText: "$250k to $300k." })).toBeVisible();
  await staff.getByLabel("Move to").selectOption({ label: "Done" });
  await staff.getByRole("button", { name: "Save status" }).click();
  await expect(staff.getByTestId("request-status-badge")).toHaveText("Done");
  await expect(staff.getByTestId("request-work")).toContainText("This request is done.");

  await customer.reload();
  await expect(customer.getByTestId("request-status-badge")).toHaveText("Done");
  await expect(customer.getByTestId("update-status_changed").last()).toContainText("Moved it from Waiting on customer to Done");

  // The Owner's log names the staff member and never mentions the note.
  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/team`);
  const log = owner.locator(".log");
  await expect(log).toContainText("Moved the request for E2E CFO from Waiting on customer to Done");
  // Newest first. Earlier runs' rows stay, because the log cannot be deleted.
  const done = log.locator("li").filter({ hasText: "to Done" }).first();
  await expect(done).toContainText("by Olly Operator");
  await expect(done).toContainText("Harbor staff");
  expect(await owner.locator("body").innerText()).not.toMatch(/internal note|E2E-SECRET-NOTE/i);
});

test("a Hiring manager only views requests", async ({ browser }) => {
  const hm = await signedIn(browser, `hm@${DOMAIN}`);
  await hm.goto(`${BASE}/requests`);
  await expect(hm.getByTestId("request-row").filter({ hasText: "E2E CFO" })).toBeVisible();
  await expect(hm.getByTestId("new-request")).toHaveCount(0);
  await expect(hm.getByTestId("view-only")).toBeVisible();
  await hm.goto(`${BASE}/requests/${requestId}`);
  await expect(hm.getByTestId("update-status_changed")).toHaveCount(3);
  await expect(hm.getByTestId("request-message")).toHaveCount(0);
  await expect(hm.getByTestId("view-only")).toBeVisible();
  expect(await hm.locator("body").innerText()).not.toContain("E2E-SECRET-NOTE");
});

test("two staff taking the same request at once: only one gets it", async ({ browser }) => {
  const customer = await signedIn(browser, `recruiter@${DOMAIN}`);
  const id = await sendRequest(customer, "E2E COO");
  const a = await signedIn(browser, "operator@harbor-staff.test");
  const b = await signedIn(browser, "admin@harbor-staff.test");
  await Promise.all([a.goto(`${BASE}/requests/${id}`), b.goto(`${BASE}/requests/${id}`)]);
  await Promise.all([
    a.getByRole("button", { name: "Take this request" }).click(),
    b.getByRole("button", { name: "Take this request" }).click(),
  ]);
  // The clicks return before the server answers: wait until one of them took it.
  await expect.poll(async () => (await sql`select assigned_name from public.requests where id = ${id}`)[0].assigned_name).not.toBeNull();
  const [row] = await sql`select assigned_name from public.requests where id = ${id}`;
  expect(["Olly Operator", "Sam Staff-Admin"]).toContain(row.assigned_name);
  const winner = row.assigned_name === "Olly Operator" ? a : b;
  await expect(winner.getByTestId("request-assignee")).toHaveText(row.assigned_name);
  const loser = row.assigned_name === "Olly Operator" ? b : a;
  await expect(loser.getByTestId("assign-request-error")).toContainText(`${row.assigned_name} already took this request.`);
  const [u] = await sql`select count(*)::int as n from public.request_updates where request_id = ${id} and kind = 'assigned'`;
  expect(u.n).toBe(1);
});

test("on a phone, the request pages fit the screen", async ({ browser }) => {
  const customer = await signedIn(browser, `recruiter@${DOMAIN}`, true);
  await customer.goto(`${BASE}/requests`);
  await expect(customer.getByTestId("request-row").first()).toBeVisible();
  await noSideScroll(customer);
  await customer.screenshot({ path: "test-results/requests-list-phone.png", fullPage: true });
  await customer.goto(`${BASE}/requests/${requestId}`);
  await expect(customer.getByTestId("request-timeline")).toBeVisible();
  await noSideScroll(customer);
  await customer.screenshot({ path: "test-results/request-customer-phone.png", fullPage: true });

  const staff = await signedIn(browser, "operator@harbor-staff.test", true);
  await staff.goto(`${BASE}/requests?status=all`);
  await expect(staff.getByTestId("request-row").first()).toBeVisible();
  await noSideScroll(staff);
  await staff.screenshot({ path: "test-results/request-queue-phone.png", fullPage: true });
  await staff.goto(`${BASE}/requests/${requestId}`);
  await expect(staff.getByTestId("internal-note")).toBeVisible();
  await noSideScroll(staff);
  await staff.screenshot({ path: "test-results/request-staff-phone.png", fullPage: true });
});
