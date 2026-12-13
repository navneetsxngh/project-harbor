// People search in a real browser, on the full seed data (step 3).
// A recruiter searches, pages through results, sees the do-not-contact badge
// and never an email or phone number. A Hiring manager is turned away by the
// server. Screenshots for desktop and phone go to test-results/.
// Needs `npm run up` (seed loaded) first.
import { type Page, expect, test } from "@playwright/test";

const BASE = "http://localhost:3000";
let TEST_PASSWORD = "";

// The seed script is an ES module; Playwright loads specs as CommonJS, so it
// is imported dynamically. The password is the documented local test one.
test.beforeAll(async () => {
  ({ TEST_PASSWORD } = await import("../../scripts/seed-accounts.mjs"));
});

async function signIn(page: Page, email: string) {
  await page.goto(`${BASE}/sign-in`);
  const submit = page.getByRole("button", { name: "Sign in" });
  await expect(submit).toBeEnabled();
  await page.getByLabel("Work email").fill(email);
  await page.getByLabel("Password").fill(TEST_PASSWORD);
  await submit.click();
  await expect(page).toHaveURL(`${BASE}/home`);
}

/** The visible text of the main column must not hold an email or a phone number. */
async function expectNoContactDetails(page: Page) {
  const text = await page.locator("main").innerText();
  expect(text).not.toContain("@");
  expect(text).not.toMatch(/\d{3}[\s.-]?\d{3}[\s.-]?\d{4}/);
}

async function search(page: Page, { title = "", city = "", state = "" }) {
  await page.getByLabel("Job title").fill(title);
  await page.getByLabel("City").fill(city);
  await page.getByLabel("State").selectOption(state);
  const start = Date.now();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  // Old results stay on screen while the new ones load, so wait for the new
  // URL and for the button to leave its busy state before reading anything.
  await page.waitForURL((url) =>
    url.pathname === "/search" &&
    (url.searchParams.get("title") ?? "") === title.trim() &&
    (url.searchParams.get("city") ?? "") === city.trim() &&
    (url.searchParams.get("state") ?? "") === state &&
    url.searchParams.get("page") === "1",
  );
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
  await expect(page.getByTestId("search-results").or(page.getByTestId("search-empty"))).toBeVisible();
  return Date.now() - start;
}

test("recruiter searches people, pages through results and never sees contact details", async ({ page }) => {
  await signIn(page, "recruiter@acme.test");
  await page.getByRole("link", { name: "Search people" }).first().click();
  await expect(page).toHaveURL(`${BASE}/search`);
  await expect(page.getByTestId("search-start")).toBeVisible();

  // An empty search is stopped with a clear message.
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("Enter a job title, city or state.")).toBeVisible();

  // Warm-up, so the dev server has compiled the page before timing.
  await search(page, { title: "Owner" });

  // CFO in Dallas, TX: 51 people in the seed file, 25 per page.
  const ms = await search(page, { title: "CFO", city: "Dallas", state: "TX" });
  console.log(`Browser search "CFO / Dallas / TX": ${ms} ms from click to results`);
  expect(ms).toBeLessThan(2000);
  const results = page.getByTestId("search-results");
  await expect(results.getByRole("heading")).toHaveText("51 people");
  await expect(page.getByTestId("person")).toHaveCount(25);
  await expect(page.getByTestId("page-of")).toHaveText("Page 1 of 3");
  for (const title of await page.locator('[data-testid="person"] td[data-label="Title"]').allInnerTexts()) {
    expect(title).toMatch(/^(CFO|Chief Financial Officer|Chief Financial Officer \(CFO\)|Interim CFO)$/);
  }
  await expect(page.getByTestId("person").filter({ hasText: "Do not contact" }).first()).toBeVisible();
  // Step 4: every result has a Show contact button (View, free if the company
  // already opened them), but nothing is shown until it is pressed, and no
  // link opens a contact.
  const main = page.locator("main");
  await expect(main.getByRole("button", { name: /^(Show contact|View, free): / })).toHaveCount(25);
  await expect(main.getByRole("link", { name: /show contact|open|reveal/i })).toHaveCount(0);
  await expectNoContactDetails(page);
  await page.screenshot({ path: "test-results/search-desktop.png", fullPage: true });

  // Paging.
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByTestId("page-of")).toHaveText("Page 2 of 3");
  await expect(page).toHaveURL(/page=2/);
  await page.getByRole("link", { name: "Next" }).click();
  await expect(page.getByTestId("page-of")).toHaveText("Page 3 of 3");
  await expect(page.getByTestId("person")).toHaveCount(1);
  await expect(page.getByRole("link", { name: "Next" })).toHaveCount(0);
  await expectNoContactDetails(page);

  // Odd page numbers in the URL never error.
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX&page=0`);
  await expect(page.getByTestId("page-of")).toHaveText("Page 1 of 3");
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX&page=-3`);
  await expect(page.getByTestId("page-of")).toHaveText("Page 1 of 3");
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX&page=999`);
  await expect(page.getByTestId("page-of")).toHaveText("Page 3 of 3");
  await expect(page.getByTestId("page-adjusted")).toHaveText("There is no page 999. Showing the last page.");
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX&page=abc`);
  await expect(page.getByTestId("page-of")).toHaveText("Page 1 of 3");

  // Interim CFO finds only interim CFOs, in any case.
  await search(page, { title: "interim cfo", state: "TX" });
  const interim = await page.locator('[data-testid="person"] td[data-label="Title"]').allInnerTexts();
  expect(interim.length).toBeGreaterThan(0);
  expect(new Set(interim)).toEqual(new Set(["Interim CFO"]));

  // COO finds Chief Operating Officer.
  await search(page, { title: "COO", city: "Houston" });
  expect(new Set(await page.locator('[data-testid="person"] td[data-label="Title"]').allInnerTexts())).toEqual(
    new Set(["Chief Operating Officer"]),
  );

  // % is a normal character: it finds nobody, not everyone.
  await search(page, { title: "%" });
  await expect(page.getByTestId("search-empty")).toContainText("No people match");
  await page.screenshot({ path: "test-results/search-empty.png", fullPage: true });
});

test("the button says Searching… while results load", async ({ page }) => {
  await signIn(page, "recruiter@acme.test");
  await page.goto(`${BASE}/search`);
  // Hold the next search request for a moment, so the loading state is visible.
  await page.route(/\/search\?/, async (route) => {
    await new Promise((r) => setTimeout(r, 1200));
    await route.continue();
  });
  await page.getByLabel("Job title").fill("Controller");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByRole("button", { name: "Searching…" })).toBeDisabled();
  await page.screenshot({ path: "test-results/search-loading.png" });
  await expect(page.getByTestId("search-results")).toBeVisible();
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
});

test("search works on a phone: cards, no sideways scrolling", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  await signIn(page, "recruiter@acme.test");
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX`);
  // Results stream in; wait until they are on screen, not just in the HTML.
  await expect(page.getByTestId("search-results")).toBeVisible();
  await expect(page.getByTestId("search-loading")).toHaveCount(0);
  await expect(page.getByTestId("person")).toHaveCount(25);
  await expect(page.locator(".results-table thead")).toBeHidden();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
  const box = await page.getByRole("button", { name: "Search", exact: true }).boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await expectNoContactDetails(page);
  await page.screenshot({ path: "test-results/search-phone.png", fullPage: false });
  await page.getByTestId("search-results").screenshot({ path: "test-results/search-phone-results.png" });
  await context.close();
});

test("a Hiring manager cannot search: no link, and the server turns them away", async ({ page }) => {
  await signIn(page, "hiring.manager@acme.test");
  await expect(page.getByRole("link", { name: "Search people" })).toHaveCount(0);
  await page.goto(`${BASE}/search?title=CFO&city=Dallas&state=TX`);
  await expect(page.getByText("Not available for your role")).toBeVisible();
  await expect(page.getByRole("search")).toHaveCount(0);
  await expect(page.getByTestId("person")).toHaveCount(0);
});
