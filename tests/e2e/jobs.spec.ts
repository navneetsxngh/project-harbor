// Jobs in a real browser (F6). A Recruiter writes a job (a lowest pay above
// the highest is refused and the form keeps what was typed), edits the draft,
// publishes it with "fail on purpose" (it stays a draft and says why), tries
// again, and sees "Published · test mode, not posted to LinkedIn" with no
// LinkedIn link and no word "live". A double click publishes once. Closed is
// final. A Hiring manager only views. An Operator creates and publishes a
// job from the customer's workspace, and the customer sees it was Harbor
// staff and who. Another company cannot open the job. Then the screens on a phone.
//
// Uses its own company, "E2E Jobs Test" (e2e-jobs.test), created once and
// kept. Before and after (even when a test fails) its jobs, posts and history
// are deleted, through the local database URL. Log rows stay: the log cannot
// be deleted.
import { type Browser, type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
const DOMAIN = "e2e-jobs.test";
const NAME = "E2E Jobs Test";
const FAIL_TEXT = "Failed on purpose (test mode). Nothing was posted.";
const PUBLISHED = "Published · test mode, not posted to LinkedIn";
// Log rows from earlier runs stay (the log cannot be deleted), so the job the
// log check looks for has a title that is new on every run.
const STAFF_JOB = `E2E Staff VP Sales ${Date.now()}`;
let TEST_PASSWORD = "";

const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });
let company = "";

async function cleanUp() {
  if (!company) return;
  await sql`delete from public.job_events where company_id = ${company}`;
  await sql`delete from public.job_board_posts where company_id = ${company}`;
  await sql`delete from public.jobs where company_id = ${company}`;
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  const seed = await import("../../scripts/seed-accounts.mjs");
  TEST_PASSWORD = seed.TEST_PASSWORD;
  await seed.seedAccounts(sql);
  await seed.createAccount(sql, { email: `owner@${DOMAIN}`, fullName: "Jo Jobs-Owner", companyName: NAME, companyRole: "owner" });
  await seed.createAccount(sql, { email: `recruiter@${DOMAIN}`, fullName: "Jules Jobs-Recruiter", company: DOMAIN, companyRole: "recruiter" });
  await seed.createAccount(sql, { email: `hm@${DOMAIN}`, fullName: "Hana Jobs-Hiring-Manager", company: DOMAIN, companyRole: "hiring_manager" });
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

/** Nothing on the page says a job is live, and nothing links to LinkedIn. */
async function neverLive(page: Page) {
  await expect(page.locator('a[href*="linkedin" i]')).toHaveCount(0);
  expect(await page.locator("main").innerText()).not.toMatch(/\blive\b/i);
}

async function createJob(page: Page, title: string): Promise<string> {
  const form = page.getByTestId("new-job");
  await form.getByLabel("Job title").fill(title);
  await form.getByLabel("Location").fill("Dallas, TX");
  await form.getByLabel("Lowest pay").fill("120,000");
  await form.getByLabel("Highest pay").fill("150,000");
  await form.getByLabel("Description").fill("Lead finance for a SaaS company.");
  await form.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?created=1/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

let jobId = "";

test("a Recruiter writes a job: every field is checked, and the lowest pay can't be above the highest", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`);
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Jobs" })).toBeVisible();
  await expect(page.getByTestId("home-jobs")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("Not built yet");

  await page.goto(`${BASE}/jobs`);
  await expect(page.getByTestId("jobs-test-mode")).toContainText("posts nothing to LinkedIn");
  const form = page.getByTestId("new-job");
  await form.getByLabel("Job title").fill("E2E Chief Financial Officer");
  await form.getByLabel("Location").fill("Dallas, TX");
  await form.getByLabel("Lowest pay").fill("200,000");
  await form.getByLabel("Highest pay").fill("150,000");
  await form.getByLabel("Description").fill("Lead finance for a SaaS company.");
  await form.getByRole("button", { name: "Create draft" }).click();
  await expect(form.getByText("The lowest pay cannot be above the highest pay.")).toBeVisible();
  await expect(page).toHaveURL(`${BASE}/jobs`);
  await expect(form.getByLabel("Job title")).toHaveValue("E2E Chief Financial Officer");
  await expect(form.getByLabel("Lowest pay")).toHaveValue("200,000");
  expect((await sql`select count(*)::int as n from public.jobs where company_id = ${company}`)[0].n).toBe(0);

  await form.getByLabel("Lowest pay").fill("120,000");
  await form.getByRole("button", { name: "Create draft" }).click();
  await expect(page).toHaveURL(/\/jobs\/[0-9a-f-]{36}\?created=1/);
  jobId = new URL(page.url()).pathname.split("/").pop()!;
  await expect(page.getByTestId("job-status")).toHaveText("Draft");
  await expect(page.getByTestId("job-pay")).toHaveText("$120,000 – $150,000 a year");

  // Edit the draft.
  const edit = page.getByTestId("edit-job");
  await edit.getByLabel("Location").fill("Austin, TX");
  await edit.getByRole("button", { name: "Save draft" }).click();
  await expect(page.getByTestId("edit-job-ok")).toHaveText("Draft saved.");
  await expect(page.getByTestId("job-facts")).toContainText("Austin, TX");
  await expect(page.getByTestId("job-event-updated")).toContainText("Edited the draft: location");
  await page.screenshot({ path: "test-results/jobs-draft-desktop.png", fullPage: true });
});

test("publishing fails on purpose, stays a draft, then works on the second try; closed is final", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`);
  await page.goto(`${BASE}/jobs/${jobId}`);

  await page.getByTestId("publish-job").getByRole("button", { name: "Publish" }).click();
  await expect(page.getByTestId("publish-confirm")).toContainText("does not appear on LinkedIn");
  await page.getByLabel("Test mode only: make this post fail on purpose").check();
  await page.getByRole("button", { name: "Yes, publish in test mode" }).click();
  await expect(page).toHaveURL(`${BASE}/jobs/${jobId}?publish=failed`);
  await expect(page.getByTestId("publish-outcome")).toContainText("Publishing failed");
  await expect(page.getByTestId("publish-outcome")).toContainText(FAIL_TEXT);
  await expect(page.getByTestId("job-status")).toHaveText("Draft");
  await expect(page.getByTestId("post-status")).toHaveText("Publish failed");
  await expect(page.getByTestId("post-error")).toContainText(FAIL_TEXT);
  await expect(page.getByTestId("job-event-publish_failed")).toContainText(`Publishing failed: ${FAIL_TEXT}`);
  await page.screenshot({ path: "test-results/jobs-failed-desktop.png", fullPage: true });

  await page.getByRole("button", { name: "Try again" }).click();
  await page.getByRole("button", { name: "Yes, publish in test mode" }).click();
  await expect(page).toHaveURL(`${BASE}/jobs/${jobId}?publish=published`);
  await expect(page.getByTestId("job-status")).toHaveText(PUBLISHED);
  await expect(page.getByTestId("job-board")).toContainText(PUBLISHED);
  await expect(page.getByTestId("job-event-published")).toContainText(PUBLISHED);
  await expect(page.getByTestId("edit-job")).toHaveCount(0);
  await expect(page.getByTestId("publish-job")).toHaveCount(0);
  await neverLive(page);
  expect(await sql`select status, mode, attempts from public.job_board_posts where job_id = ${jobId}`).toEqual([
    { status: "posted", mode: "test", attempts: 2 },
  ]);
  await page.screenshot({ path: "test-results/jobs-published-desktop.png", fullPage: true });

  await page.goto(`${BASE}/jobs`);
  await expect(page.getByTestId("job-row").filter({ hasText: "E2E Chief Financial Officer" })).toContainText(PUBLISHED);
  await neverLive(page);

  // Close it: final.
  await page.goto(`${BASE}/jobs/${jobId}`);
  await page.getByRole("button", { name: "Close job" }).click();
  await page.getByRole("button", { name: "Yes, close (final)" }).click();
  await expect(page).toHaveURL(`${BASE}/jobs/${jobId}?closed=1`);
  await expect(page.getByTestId("job-status")).toHaveText("Closed");
  await expect(page.getByTestId("close-job")).toHaveCount(0);
  await expect(page.getByTestId("publish-job")).toHaveCount(0);
  await expect(page.getByTestId("edit-job")).toHaveCount(0);
});

test("a double click on publish posts once", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`);
  await page.goto(`${BASE}/jobs`);
  const id = await createJob(page, "E2E Double Click");
  await page.getByTestId("publish-job").getByRole("button", { name: "Publish" }).click();
  await page.getByRole("button", { name: "Yes, publish in test mode" }).dblclick();
  await expect(page.getByTestId("job-status")).toHaveText(PUBLISHED);
  expect(await sql`select status, attempts from public.job_board_posts where job_id = ${id}`).toEqual([{ status: "posted", attempts: 1 }]);
  expect((await sql`select count(*)::int as n from public.job_events where job_id = ${id} and kind = 'published'`)[0].n).toBe(1);
});

test("a Hiring manager sees the jobs and their history, with no way to change them", async ({ browser }) => {
  const page = await signedIn(browser, `hm@${DOMAIN}`);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Jobs" }).click();
  await expect(page).toHaveURL(`${BASE}/jobs`);
  await expect(page.getByTestId("job-row")).toHaveCount(2);
  await expect(page.getByTestId("new-job")).toHaveCount(0);
  await expect(page.getByTestId("view-only")).toBeVisible();
  await page.goto(`${BASE}/jobs/${jobId}`);
  await expect(page.getByTestId("job-history")).toContainText("Jules Jobs-Recruiter");
  for (const id of ["edit-job", "publish-job", "close-job"]) await expect(page.getByTestId(id)).toHaveCount(0);
});

test("an Operator creates and publishes a job for the customer; the customer sees it was Harbor staff and who", async ({ browser }) => {
  const staff = await signedIn(browser, "operator@harbor-staff.test");
  await staff.goto(`${BASE}/staff/customers/${company}`);
  await expect(staff.getByTestId("workspace-jobs")).toContainText("E2E Chief Financial Officer");
  const id = await createJob(staff, STAFF_JOB);
  await staff.getByTestId("publish-job").getByRole("button", { name: "Publish" }).click();
  await staff.getByRole("button", { name: "Yes, publish in test mode" }).click();
  await expect(staff.getByTestId("job-status")).toHaveText(PUBLISHED);

  const owner = await signedIn(browser, `owner@${DOMAIN}`);
  await owner.goto(`${BASE}/jobs/${id}`);
  const created = owner.getByTestId("job-event-created");
  await expect(created).toContainText("Olly Operator");
  await expect(created).toContainText("Harbor staff");
  await expect(owner.getByTestId("job-event-published")).toContainText("Harbor staff");
  await owner.goto(`${BASE}/team`);
  const row = owner.locator("li").filter({ hasText: `Published the job ${STAFF_JOB} · test mode, not posted to LinkedIn` });
  await expect(row).toContainText("by Olly Operator");
  await expect(row).toContainText("Harbor staff");
});

test("another company cannot open the job", async ({ browser }) => {
  const page = await signedIn(browser, "owner@globex.test");
  await page.goto(`${BASE}/jobs/${jobId}`);
  await expect(page.getByText("This job is not available")).toBeVisible();
  await expect(page.locator("main")).not.toContainText("E2E Chief Financial Officer");
  await page.goto(`${BASE}/jobs`);
  await expect(page.locator("main")).not.toContainText("E2E Chief Financial Officer");
});

test("on a phone: the jobs list and a job fit the screen", async ({ browser }) => {
  const page = await signedIn(browser, `recruiter@${DOMAIN}`, true);
  await page.goto(`${BASE}/jobs`);
  await expect(page.getByTestId("job-row").first()).toBeVisible();
  await noSideScroll(page);
  await page.screenshot({ path: "test-results/jobs-list-phone.png", fullPage: true });
  await page.goto(`${BASE}/jobs/${jobId}`);
  await expect(page.getByTestId("job-status")).toHaveText("Closed");
  await noSideScroll(page);
  await page.screenshot({ path: "test-results/jobs-job-phone.png", fullPage: true });
  await page.goto(`${BASE}/jobs`);
  await page.getByTestId("new-job").getByLabel("Job title").scrollIntoViewIfNeeded();
  await noSideScroll(page);
});
