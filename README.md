# Project Harbor

Harbor is a recruiting platform, built as a test. Companies sign up, search a database of made-up people ("a CFO in Dallas"), open the contact details they want, and send outreach campaigns. Companies that want help send a done-for-you request, and Harbor staff work on it from a staff console.

**This is a test build. Nothing real is ever sent.** No real email, text, job post or payment leaves your machine. Every screen has a yellow TEST MODE band to remind you.

## What works

Sign-up and sign-in, people search, opening contacts with a daily cap, the plan and charges, campaigns, done-for-you requests, jobs (published in test mode only), the staff console and the activity log. Reports, Referrals and the public API are not built.

[STATUS.md](STATUS.md) has the full, honest list, and the known limits. One to know before you start: **mobile numbers are never shown to customers**, on purpose.

## Start it

You need:

- **Node.js 22.12 or newer**
- **Docker Desktop**, running. On Windows it needs WSL2 (Docker Desktop sets this up when you install it).
- **Git**
- Free ports: 3000 for the app, 54321 to 54324 for local Supabase.

Then, in a terminal:

```
git clone https://github.com/navneetsxngh/project-harbor.git
cd project-harbor
npm run up
```

That one command installs the packages, starts local Supabase in Docker, sets up the database, writes `.env.local`, creates the test accounts, loads the people from `seed_people.csv`, and starts the app. When you see `Ready`, open **http://localhost:3000**.

Press Ctrl+C to stop the app. `npm run db:stop` stops Supabase. Running `npm run up` again is safe: it keeps your data and changes nothing that is already there.

### The first start is slow, especially on Windows

That is normal. Nothing is broken.

- **Start Docker Desktop first** and wait until it says the engine is running. If it is not running, `npm run up` stops and tells you so.
- **The first `npm run up` downloads the Supabase images**, about 2 GB on disk. Depending on your connection this can take several minutes, and the output may sit on one line for a while.
- **Each page is slow the first time you open it** (several seconds, sometimes more on Windows), because the app is running in development mode and builds each page on first use. After that it is quick.
- After the first time, `npm run up` takes under a minute.
- If you just installed Docker Desktop and the terminal cannot find `docker`, `npm run up` finds Docker Desktop's copy itself.
- Two things in the output look odd but are expected: the line `no files matched pattern: supabase/seed.sql` (the seed is loaded by `npm run up` instead), and a block of local Supabase keys. Those keys are the Supabase CLI's standard local keys and only work on your machine.

## Test accounts

Every account uses the password **`Harbor-test-2026`**. It only works on your local test stack.

| Email | Side | Company | Role |
|---|---|---|---|
| owner@acme.test | Customer | Acme Corp | Owner |
| admin@acme.test | Customer | Acme Corp | Admin |
| recruiter@acme.test | Customer | Acme Corp | Recruiter |
| hiring.manager@acme.test | Customer | Acme Corp | Hiring manager |
| owner@globex.test | Customer | Globex Ltd | Owner |
| recruiter@globex.test | Customer | Globex Ltd | Recruiter |
| admin@harbor-staff.test | Staff | | Staff admin |
| operator@harbor-staff.test | Staff | | Operator |

Acme has an active plan, so it can open contacts. Globex has no plan, so it can search but not open anyone new.

## A short walkthrough

1. **Search.** Sign in as `recruiter@acme.test`. Open Search, type `CFO` (or click the job title box and pick it from the list), pick state `TX`, then city `Dallas`. You see Chief Financial Officers and Interim CFOs, each person once. People marked Do not contact have a badge.
2. **Open a contact.** Press Show contact on someone. You see their email and a direct number, or "No direct number available". You never see a mobile number. Opening the same person again is free.
3. **Run a campaign.** Tick a few people, including one marked Do not contact, and add them to a new campaign. Write the email and send it. Each person shows "Sent · test mode, not delivered", and the Do not contact person shows Blocked with the reason.
4. **Check usage.** Sign in as `owner@acme.test` and open Usage and plan. The records used match what you opened. Try the same as `owner@globex.test`: search works, but Show contact says there is no active plan.
5. **Send a request.** As an Acme user, open Requests and send one.
6. **Work it as staff.** Sign in as `operator@harbor-staff.test`. The request is in the queue with its staff alert ("Sent · test mode, not delivered"). Take it, write a message and an internal note, and move it to Done. Back as Acme, you see every step and the message, but never the internal note.
7. **Jobs.** As `recruiter@acme.test`, open Jobs and create a draft (try a lowest pay above the highest: it is refused). Publish it with "make this post fail on purpose" ticked: it stays a draft and shows why. Press Try again: it shows "Published · test mode, not posted to LinkedIn". Nothing is posted anywhere. Close it: Closed is final. `hiring.manager@acme.test` can see jobs but not change them.
8. **Staff console.** As `admin@harbor-staff.test`, open the overview, a customer's workspace (with their jobs) and Settings. Try switching a connector to Live: it is refused, with the reason.

Sign-up confirmation emails go to the local mail catcher at http://127.0.0.1:54324, not to a real inbox.

## Run the tests

Keep `npm run up` running in one terminal and run these in another, one after another:

```
npm run test:unit         # Vitest: server code
npm run test:db           # pgTAP: the database rules
npm run test:integration  # Vitest against the running local Supabase
npm run test:e2e          # Playwright in a real browser
```

`npm test` runs all four in that order. The browser tests use your installed Google Chrome. Without Chrome, run `npx playwright install chromium` (about 150 MB) and remove `channel: "chrome"` from `playwright.config.ts`.

The tests use the same local database as the app. They add their own test companies (`it-*.test`, `e2e-*.test`) and log rows, and log rows can never be deleted. For a clean database afterwards, stop the app and run:

```
npm run db:reset
npm run up
```

## Other documents

| File | What it is |
|---|---|
| [STATUS.md](STATUS.md) | Each feature F1 to F11, what works, and the known limits |
| [PLAN.md](PLAN.md) | The plan: build order, what we left out, risks |
| [DECISIONS.md](DECISIONS.md) | Every place the brief was unclear, and what we decided |
| [QUESTIONS.md](QUESTIONS.md) | Questions for the client (none were sent) and the assumptions we made |
| [AI_REVIEW.md](AI_REVIEW.md) | Three times Claude got something wrong, and what we did |
| [HAND_EDITS.md](HAND_EDITS.md) | Changes made without Claude |
| [CLAUDE.md](CLAUDE.md) | The standing rules for Claude in this project |
| [design/README.md](design/README.md) | The design rules |
