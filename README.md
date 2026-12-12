# Project Harbor

Recruiting platform, test build. Everything runs locally; nothing real is sent.

## Start

Needs Node.js 22.12+ and Docker Desktop (running).

```
npm run up
```

This installs dependencies, starts local Supabase, applies migrations, writes `.env.local`, seeds the test accounts and starts the app on http://localhost:3000 (http://127.0.0.1:3000 works too).

Emails (sign-up confirmations) go to the local mail catcher at http://127.0.0.1:54324.

## Test accounts

All use the password `Harbor-test-2026` (local test stack only).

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

## Tests

```
npm test                 # all of the below
npm run test:unit        # Vitest, server code
npm run test:db          # pgTAP, database rules
npm run test:integration # Vitest against the running local Supabase (run `npm run up` first)
npm run test:e2e         # Playwright, one path in a real browser (needs `npm run up` and Google Chrome)
```

The end-to-end test uses your installed Google Chrome. To use Playwright's own browser instead, run `npx playwright install chromium` (a download of about 150 MB) and remove `channel: "chrome"` from `playwright.config.ts`.
