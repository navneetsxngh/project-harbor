// People search in a real browser, on the full seed data (step 3).
// A recruiter searches, pages through results, sees the do-not-contact badge
// and never an email or phone number. A Hiring manager is turned away by the
// server. Screenshots for desktop and phone go to test-results/.
// Needs `npm run up` (seed loaded) first.
import { type Page, expect, test } from "@playwright/test";
import postgres from "postgres";

const BASE = "http://localhost:3000";
let TEST_PASSWORD = "";
// Read only: used to know what the lists should hold on the seed data.
const sql = postgres(process.env.DATABASE_URL!, { max: 1, onnotice: () => {} });

test.afterAll(async () => {
  await sql.end();
});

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
  const box = page.getByRole("combobox", { name: "Job title" });
  await box.fill(title);
  await box.press("Tab"); // closes the suggestions without picking one
  // State first: changing the state clears a city that is not in it.
  await page.getByLabel("State").selectOption(state);
  await page.getByLabel("City").selectOption(city);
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
  await page.getByRole("combobox", { name: "Job title" }).fill("Controller");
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
  // Tapping the job title shows the suggestions, each big enough to tap.
  await page.getByRole("combobox", { name: "Job title" }).fill("");
  await page.getByRole("combobox", { name: "Job title" }).tap();
  const list = page.getByRole("listbox", { name: "Job title suggestions" });
  await expect(list).toBeVisible();
  const option = await list.getByRole("option").first().boundingBox();
  expect(option!.height).toBeGreaterThanOrEqual(44);
  const cityBox = await page.getByLabel("City").boundingBox();
  expect(cityBox!.height).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.screenshot({ path: "test-results/search-phone-title-list.png", fullPage: false });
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

// The search form lists (DECISIONS.md, "Search form lists"). They help people
// pick; search itself matches exactly as before.
function titleBox(page: Page) {
  return page.getByRole("combobox", { name: "Job title" });
}
function suggestions(page: Page) {
  return page.getByRole("listbox", { name: "Job title suggestions" });
}
async function expectNothingHighlighted(page: Page) {
  await expect(suggestions(page).locator('[role="option"][aria-selected="true"]')).toHaveCount(0);
  expect(await titleBox(page).getAttribute("aria-activedescendant")).toBeNull();
}
async function waitForSearch(page: Page, title: string) {
  await page.waitForURL((url) => url.pathname === "/search" && url.searchParams.get("title") === title);
  await expect(page.getByRole("button", { name: "Search", exact: true })).toBeEnabled();
  await expect(page.getByTestId("search-results").or(page.getByTestId("search-empty"))).toBeVisible();
}
async function shownTitles(page: Page) {
  return new Set(await page.locator('[data-testid="person"] td[data-label="Title"]').allInnerTexts());
}

test("job title: the whole list on click, Enter searches what was typed, arrows pick a suggestion", async ({ page }) => {
  const real = await sql`select distinct title from public.people where has_email and title is not null`;
  const [want] = await sql`
    select count(*) filter (where title in ('CFO', 'Chief Financial Officer', 'Chief Financial Officer (CFO)', 'Interim CFO'))::int as cfo
    from public.people where has_email`;

  await signIn(page, "recruiter@acme.test");
  await page.goto(`${BASE}/search`);
  const box = titleBox(page);
  const list = suggestions(page);

  // Clicking into the empty box shows every title, plus CFO and COO, with
  // nothing highlighted.
  await expect(list).toBeHidden();
  await box.click();
  await expect(list).toBeVisible();
  const all = await list.getByRole("option").allInnerTexts();
  expect(new Set(all)).toEqual(new Set([...real.map((r) => r.title as string), "COO"]));
  expect(all).toContain("CFO");
  await expectNothingHighlighted(page);
  await page.screenshot({ path: "test-results/search-title-list.png" });

  // Typing filters the list, still with nothing highlighted, and Enter
  // searches exactly what was typed.
  await box.fill("CFO");
  await expect(list.getByRole("option")).toHaveText(["CFO", "Chief Financial Officer (CFO)", "Interim CFO"]);
  await expectNothingHighlighted(page);
  await box.press("Enter");
  await waitForSearch(page, "CFO");
  await expect(box).toHaveValue("CFO");
  await expect(page.getByTestId("search-results").getByRole("heading")).toHaveText(`${want.cfo} people`);
  for (const t of await shownTitles(page)) expect(t).toMatch(/^(CFO|Chief Financial Officer|Chief Financial Officer \(CFO\)|Interim CFO)$/);

  // Arrow keys move through the suggestions; Enter then picks one into the
  // box without searching. Escape closes the list and keeps the text.
  await box.fill("chief fin");
  await expect(list.getByRole("option")).toHaveText(["Chief Financial Officer", "Chief Financial Officer (CFO)"]);
  await box.press("ArrowDown");
  await expect(list.getByRole("option", { name: "Chief Financial Officer", exact: true })).toHaveAttribute("aria-selected", "true");
  await box.press("ArrowDown");
  await box.press("ArrowUp");
  await box.press("ArrowDown");
  const second = list.getByRole("option", { name: "Chief Financial Officer (CFO)" });
  await expect(second).toHaveAttribute("aria-selected", "true");
  await expect(box).toHaveAttribute("aria-activedescendant", (await second.getAttribute("id"))!);
  await box.press("Enter");
  await expect(box).toHaveValue("Chief Financial Officer (CFO)");
  await expect(list).toBeHidden();
  await expect(page).toHaveURL(/title=CFO&/); // picking did not search
  await box.press("Enter");
  await waitForSearch(page, "Chief Financial Officer (CFO)");
  await expect(page.getByTestId("search-results").getByRole("heading")).toHaveText(`${want.cfo} people`);

  await box.fill("manag");
  await expect(list).toBeVisible();
  await box.press("Escape");
  await expect(list).toBeHidden();
  await expect(box).toHaveValue("manag");

  // Part of a title, typed and not picked, finds the same people as before.
  await box.fill("manager");
  await box.press("Enter");
  await waitForSearch(page, "manager");
  for (const t of await shownTitles(page)) expect(t).toMatch(/\bManager\b/);

  // COO, picked with the mouse, finds Chief Operating Officers.
  await box.fill("");
  await box.click();
  await list.getByRole("option", { name: "COO", exact: true }).click();
  await expect(box).toHaveValue("COO");
  await expect(list).toBeHidden();
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await waitForSearch(page, "COO");
  expect(await shownTitles(page)).toEqual(new Set(["Chief Operating Officer"]));
});

test("city is a dropdown that follows the state", async ({ page }) => {
  const cities = await sql`select distinct city from public.people where has_email and city is not null`;
  await signIn(page, "recruiter@acme.test");
  await page.goto(`${BASE}/search`);
  const city = page.getByLabel("City");
  const state = page.getByLabel("State");

  // Any state: every city, with its state.
  await expect(city).toHaveValue("");
  await expect(city.locator("option")).toHaveCount(cities.length + 1);
  await expect(city.locator("option").first()).toHaveText("Any city");
  await expect(city.locator('option[value="Dallas"]')).toHaveText("Dallas, TX");

  // A state shows only its cities.
  await state.selectOption("TX");
  await expect(city.locator("option")).toHaveText(["Any city", "Dallas", "Houston"]);
  await city.selectOption("Dallas");

  // A city that is not in the new state is cleared; one that is stays.
  await state.selectOption("IL");
  await expect(city).toHaveValue("");
  await expect(city.locator("option")).toHaveText(["Any city", "Chicago"]);
  await state.selectOption("");
  await city.selectOption("Chicago");
  await state.selectOption("IL");
  await expect(city).toHaveValue("Chicago");

  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.waitForURL((url) => url.searchParams.get("city") === "Chicago" && url.searchParams.get("state") === "IL");
  await expect(page.getByTestId("search-results")).toBeVisible();
  for (const loc of await page.locator('[data-testid="person"] td[data-label="Location"]').allInnerTexts()) {
    expect(loc).toContain("Chicago");
  }
});

test("old search links still open: a city in any case, and a city that is not in the list", async ({ page }) => {
  await signIn(page, "recruiter@acme.test");

  await page.goto(`${BASE}/search?title=CFO&city=dallas&state=TX`);
  await expect(page.getByLabel("City")).toHaveValue("Dallas");
  await expect(titleBox(page)).toHaveValue("CFO");
  await expect(page.getByTestId("search-results").getByRole("heading")).toHaveText("51 people");

  await page.goto(`${BASE}/search?city=Dalas&state=TX`);
  await expect(page.getByLabel("City")).toHaveValue("Dalas");
  await expect(page.getByTestId("search-empty")).toContainText("No people match");
});
