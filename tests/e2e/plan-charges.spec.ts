// The plan and charges in a real browser (step 5): the Owner starts the plan
// with a double click and gets one $900 charge, the payment link is a test
// page that marks nothing paid, an Admin sees the charge but cannot change
// the plan, a Staff admin's draft stays hidden from the customer, an Operator
// only reads, the Staff admin marks the charge paid and the plan is active,
// and the Owner cancels after confirming. Then the same screens on a phone.
//
// Uses its own company, "E2E Plan Test" (e2e-plan.test), created once and
// kept. Before and after (even when a test fails) its charges are deleted
// and its plan put back to "none", through the local database URL. Log rows
// stay: the log cannot be deleted. Needs `npm run up` first.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const DOMAIN = "e2e-plan.test";
const NAME = "E2E Plan Test";
let TEST_PASSWORD = "";

const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
let company = "";

async function cleanUp() {
  if (!company) return;
  await sql`delete from public.charges where company_id = ${company}`;
  await sql`update public.companies set plan_status = 'none' where id = ${company} and plan_status <> 'none'`;
}

async function charges() {
  return sql`select id, kind::text, status::text, amount_cents from public.charges where company_id = ${company} order by created_at`;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const seed = await import("../../scripts/seed-accounts.mjs");
  TEST_PASSWORD = seed.TEST_PASSWORD;
  await seed.seedAccounts(sql);
  await seed.createAccount(sql, { email: `owner@${DOMAIN}`, fullName: "Petra Plan-Owner", companyName: NAME, companyRole: "owner" });
  await seed.createAccount(sql, { email: `admin@${DOMAIN}`, fullName: "Pat Plan-Admin", company: DOMAIN, companyRole: "admin" });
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

test("the Owner starts the plan, staff mark it paid, and the Owner cancels after confirming", async ({ browser }) => {
  const [settings] = await sql`select plan_price_cents from public.settings`;
  const priceText = `$${(settings.plan_price_cents / 100).toLocaleString("en-US", { minimumFractionDigits: 2 })}`;

  // The Owner starts the plan with a double click: one charge.
  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/usage`);
  await expect(owner.getByTestId("plan-status")).toHaveText("No plan");
  await owner.getByRole("button", { name: `Start plan · ${priceText} a month` }).dblclick();
  await expect(owner.getByTestId("plan-status")).toHaveText("Waiting for payment");
  let rows = await charges();
  expect(rows).toEqual([expect.objectContaining({ kind: "plan", status: "issued", amount_cents: settings.plan_price_cents })]);
  const planCharge = rows[0].id as string;
  const row = owner.locator(`tr[data-charge-id="${planCharge}"]`);
  await expect(row).toContainText(priceText);
  await expect(row).toContainText("Issued · unpaid");
  await owner.screenshot({ path: "test-results/plan-pending-desktop.png", fullPage: true });

  // The payment link is a test page; opening it marks nothing paid.
  await row.getByTestId("payment-link").click();
  await expect(owner).toHaveURL(`${BASE}/pay/${planCharge}`);
  await expect(owner.getByTestId("pay-test-mode")).toContainText("Test mode · nothing is charged");
  await expect(owner.getByTestId("pay-amount")).toHaveText(priceText);
  await expect(owner.getByTestId("pay-status")).toHaveText("Issued · unpaid");
  await expect(owner.getByRole("button", { name: /pay/i })).toHaveCount(0);
  await owner.screenshot({ path: "test-results/pay-page-desktop.png", fullPage: true });
  await owner.reload();
  expect((await charges())[0].status).toBe("issued");

  // An Admin sees the charge but cannot start or cancel the plan.
  const admin = await signedIn(browser, `admin@${DOMAIN}`);
  await admin.goto(`${BASE}/usage`);
  await expect(admin.locator(`tr[data-charge-id="${planCharge}"]`)).toBeVisible();
  await expect(admin.getByText("Only the Owner can start or cancel the plan.")).toBeVisible();
  await expect(admin.getByRole("button", { name: /Cancel plan|Start plan/ })).toHaveCount(0);

  // A Staff admin's draft stays hidden from the customer.
  const staff = await signedIn(browser, "admin@harbor-staff.test");
  await staff.goto(`${BASE}/staff/charges`);
  await staff.getByLabel("Customer").selectOption({ label: NAME });
  await staff.getByLabel("Description").fill("Extra records, e2e");
  await staff.getByLabel("Amount (USD)").fill("4.00");
  await staff.getByRole("button", { name: "Save draft" }).click();
  await expect(staff.getByTestId("create-charge-ok")).toBeVisible();
  rows = await charges();
  const draft = rows.find((r) => r.status === "draft")!.id as string;
  await expect(staff.locator(`tr[data-charge-id="${draft}"]`)).toContainText("Draft");
  await staff.screenshot({ path: "test-results/staff-charges-desktop.png", fullPage: true });

  await owner.goto(`${BASE}/usage`);
  await expect(owner.getByTestId("charge-row")).toHaveCount(1);
  expect(await owner.locator("main").innerText()).not.toContain("Extra records, e2e");
  await owner.goto(`${BASE}/pay/${draft}`);
  await expect(owner.getByText("This charge is not available")).toBeVisible();
  await owner.goto(`${BASE}/team`);
  expect(await owner.locator("main").innerText()).not.toContain("Extra records, e2e");

  // An Operator reads charges but has no buttons.
  const operator = await signedIn(browser, "operator@harbor-staff.test");
  await operator.goto(`${BASE}/staff/charges`);
  await expect(operator.getByTestId("charges-read-only")).toBeVisible();
  await expect(operator.locator(`tr[data-charge-id="${planCharge}"]`)).toBeVisible();
  await expect(operator.getByRole("button", { name: /Issue|Mark paid|Void|Save draft/ })).toHaveCount(0);

  // The Staff admin marks the plan charge paid, after confirming.
  const staffRow = staff.locator(`tr[data-charge-id="${planCharge}"]`);
  await staffRow.getByTestId("op-paid").click();
  await staffRow.getByRole("button", { name: "Yes, mark paid (final)" }).click();
  await expect(staffRow).toContainText("Paid");
  await expect(staffRow).toContainText("Final");
  await owner.goto(`${BASE}/usage`);
  await expect(owner.getByTestId("plan-status")).toHaveText("Plan active");
  await expect(owner.locator(`tr[data-charge-id="${planCharge}"]`)).toContainText("Paid");
  await owner.goto(`${BASE}/team`);
  await expect(owner.locator(".log li", { hasText: "Marked paid: Harbor plan, one month" }).first()).toContainText("Harbor staff");

  // Cancelling asks first; "Keep my plan" changes nothing.
  await owner.goto(`${BASE}/usage`);
  await owner.getByRole("button", { name: "Cancel plan" }).click();
  await expect(owner.getByTestId("cancel-plan-confirm")).toContainText("Cancel the plan?");
  await owner.getByRole("button", { name: "Keep my plan" }).click();
  await expect(owner.getByTestId("plan-status")).toHaveText("Plan active");
  await owner.getByRole("button", { name: "Cancel plan" }).click();
  await owner.getByRole("button", { name: "Yes, cancel the plan" }).click();
  await expect(owner.getByTestId("plan-status")).toHaveText("No plan");
  expect((await charges()).find((r) => r.id === planCharge)!.status).toBe("paid");
});

test("cancelling while unpaid voids the plan charge, and the Owner can start again", async ({ browser }) => {
  await cleanUp();
  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/usage`);
  await owner.getByRole("button", { name: /Start plan/ }).click();
  await expect(owner.getByTestId("plan-status")).toHaveText("Waiting for payment");
  await owner.getByRole("button", { name: "Cancel plan" }).click();
  await expect(owner.getByTestId("cancel-plan-confirm")).toContainText("The unpaid plan charge is voided.");
  await owner.getByRole("button", { name: "Yes, cancel the plan" }).click();
  await expect(owner.getByTestId("plan-status")).toHaveText("No plan");
  await expect(owner.getByTestId("charge-row").first()).toContainText("Void");
  expect((await charges()).map((r) => r.status)).toEqual(["void"]);

  await owner.getByRole("button", { name: /Start plan/ }).click();
  await expect(owner.getByTestId("plan-status")).toHaveText("Waiting for payment");
  expect((await charges()).map((r) => r.status)).toEqual(["void", "issued"]);
});

test("on a phone, the plan, the payment page and staff charges fit the screen", async ({ browser }) => {
  const owner = await signedIn(browser, `owner@${DOMAIN}`, true);
  await owner.goto(`${BASE}/usage`);
  await expect(owner.getByTestId("plan-panel")).toBeVisible();
  await noSideScroll(owner);
  await owner.screenshot({ path: "test-results/plan-phone.png", fullPage: true });
  const issued = (await charges()).find((r) => r.status === "issued");
  expect(issued, "the previous test left an issued plan charge").toBeTruthy();
  await owner.goto(`${BASE}/pay/${issued!.id}`);
  await expect(owner.getByTestId("pay-test-mode")).toBeVisible();
  await noSideScroll(owner);
  await owner.screenshot({ path: "test-results/pay-page-phone.png", fullPage: true });

  const staff = await signedIn(browser, "admin@harbor-staff.test", true);
  await staff.goto(`${BASE}/staff/charges`);
  await expect(staff.getByTestId("charges")).toBeVisible();
  await noSideScroll(staff);
  await staff.screenshot({ path: "test-results/staff-charges-phone.png", fullPage: true });
});
