// End to end in a real browser: sign up, confirm the email from the local mail
// catcher, land on home as Owner, invite a colleague, change their role.
// The sign-up part runs on both local addresses.
import { type APIRequestContext, type Page, expect, test } from "@playwright/test";

const MAIL = process.env.NEXT_PUBLIC_MAIL_CATCHER_URL ?? "http://127.0.0.1:54324";
const PASSWORD = "E2e-test-pass-1";
const run = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

async function confirmLink(request: APIRequestContext, email: string): Promise<string> {
  for (let i = 0; i < 60; i++) {
    const res = await request.get(`${MAIL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}`);
    const { messages } = (await res.json()) as { messages: { ID: string }[] };
    if (messages?.length) {
      const msg = (await (await request.get(`${MAIL}/api/v1/message/${messages[0].ID}`)).json()) as { Text: string; HTML: string };
      const match = `${msg.Text}\n${msg.HTML}`.match(/https?:\/\/[^\s"'<>]*\/auth\/v1\/verify\?[^\s"'<>]*/);
      if (match) return match[0].replaceAll("&amp;", "&");
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`No confirmation email for ${email}`);
}

async function signUpAndConfirm(page: Page, base: string, user: { name: string; email: string; company?: string }) {
  await page.goto(`${base}/sign-up${user.company ? "" : `?email=${encodeURIComponent(user.email)}`}`);
  const submit = page.getByRole("button", { name: "Create account" });
  await expect(submit).toBeEnabled(); // the page is interactive (scripts were not blocked)
  await page.getByLabel("Your name").fill(user.name);
  await expect(page.getByLabel("Work email")).toHaveValue(user.company ? "" : user.email);
  if (user.company) {
    await page.getByLabel("Work email").fill(user.email);
    await page.getByLabel("Company name").fill(user.company);
  }
  await page.getByLabel("Password").fill(PASSWORD);
  await submit.click();
  await expect(page.getByTestId("check-mail")).toContainText("Test mode: no real email was sent");
  expect(page.url()).not.toContain(PASSWORD);

  await page.goto(await confirmLink(page.request, user.email));
  await expect(page).toHaveURL(`${base}/home`);
}

for (const base of ["http://localhost:3000", "http://127.0.0.1:3000"]) {
  test(`sign up and confirm lands on home as Owner (${new URL(base).hostname})`, async ({ page }) => {
    const domain = `e2e-${run}-${new URL(base).hostname.replaceAll(".", "-")}.test`;
    await signUpAndConfirm(page, base, { name: "Erin Founder", email: `erin@${domain}`, company: "E2E Founders" });
    await expect(page.locator(".whoami .role")).toHaveText("Owner");
    await expect(page.locator(".whoami")).toContainText("E2E Founders");
    const banner = page.getByTestId("test-mode-banner");
    await expect(banner).toBeVisible();
    // "TEST MODE" shows once, not "TEST MODE Test mode: ...".
    expect((await banner.innerText()).match(/test mode/gi)).toHaveLength(1);
  });
}

test("Owner invites a colleague and changes their role", async ({ browser }) => {
  const base = "http://localhost:3000";
  const domain = `e2e-${run}-team.test`;
  const rita = `rita@${domain}`;

  const owner = await (await browser.newContext()).newPage();
  await signUpAndConfirm(owner, base, { name: "Olive Owner", email: `olive@${domain}`, company: "E2E Team Co" });

  await owner.getByRole("link", { name: "Team", exact: true }).click();
  await expect(owner.getByRole("heading", { name: "Team" })).toBeVisible();
  await owner.waitForLoadState("networkidle");

  // A refused invite keeps what was typed.
  await owner.getByLabel("Email", { exact: true }).fill("someone@gmail.com");
  await owner.getByLabel("Role", { exact: true }).selectOption("admin");
  await owner.getByRole("button", { name: "Invite" }).click();
  await expect(owner.getByTestId("invite-error")).toContainText("limited to your company");
  await expect(owner.getByLabel("Email", { exact: true })).toHaveValue("someone@gmail.com");
  await expect(owner.getByLabel("Role", { exact: true })).toHaveValue("admin");

  // A saved invite shows the link and says nothing was sent.
  await owner.getByLabel("Email", { exact: true }).fill(rita);
  await owner.getByLabel("Role", { exact: true }).selectOption("recruiter");
  await owner.getByRole("button", { name: "Invite" }).click();
  const invite = owner.getByTestId("invite-link");
  await expect(invite).toContainText("No email was sent");
  const link = await invite.getByLabel("Sign-up link").inputValue();
  expect(link).toBe(`${base}/sign-up?email=${encodeURIComponent(rita)}`);

  // The colleague signs up from the link and joins as Recruiter.
  const colleague = await (await browser.newContext()).newPage();
  await signUpAndConfirm(colleague, base, { name: "Rita Recruiter", email: rita });
  await expect(colleague.locator(".whoami .role")).toHaveText("Recruiter");

  // The Owner makes them Admin; the dropdown shows the saved role afterwards.
  await owner.reload();
  const row = owner.getByTestId(`member-${rita}`);
  await expect(row).toContainText("Recruiter");
  await row.getByRole("combobox").selectOption("admin");
  await row.getByRole("button", { name: "Change role" }).click();
  await expect(row.locator(".role")).toHaveText("Admin");
  await expect(row.getByRole("combobox")).toHaveValue("admin");
  await expect(row.getByRole("button", { name: "Change role" })).toBeDisabled();
  await expect(owner.getByText(`Changed ${rita} from Recruiter to Admin`)).toBeVisible();
});

test("a password never goes into the URL, even before the page is interactive", async ({ browser }) => {
  const context = await browser.newContext({ javaScriptEnabled: false });
  const page = await context.newPage();
  for (const path of ["/sign-in", "/sign-up"]) {
    await page.goto(`http://localhost:3000${path}`);
    await page.getByLabel("Work email").fill("someone@acme.test");
    await page.getByLabel("Password").fill("Secret-pass-123");
    await page.getByLabel("Password").press("Enter");
    await page.waitForTimeout(500);
    expect(page.url()).not.toContain("Secret");
    expect(page.url()).not.toContain("password");
    await expect(page.getByRole("button", { name: "Loading…" })).toBeDisabled();
  }
  await context.close();
});
