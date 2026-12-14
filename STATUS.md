# Status

Each feature in the brief, with one of the brief's five labels. Each line was checked against the code and the tests before it was written. The tests are listed so you can run them (see README.md).

| Feature | Status | What that means | Tests |
|---|---|---|---|
| F1. Sign-up and sign-in | works and tested | Business email only, one company per domain, email confirmation, invites with a role on the company domain only, staff created only by a Staff admin, roles checked on the server and in the database. The invite email goes through the email connector in test mode, so the Owner copies the sign-up link from the team page. | pgTAP 05, 06; Vitest `access`, `auth-messages`, integration `auth`; Playwright `signup-invite` |
| F2. Done-for-you requests | works and tested | Form, staff queue, take a request, the four statuses, messages both ways, internal notes the customer never sees. Staff are alerted once per new request, through the staff alert connector in test mode: the alert shows in the staff console and is not delivered anywhere. | pgTAP 13; Vitest `requests`, integration `requests`; Playwright `requests` |
| F3. People search | works and tested | Seed loaded with duplicates merged, people without email hidden, CFO and COO short and long forms, results in under 2 seconds, Show contact counts one record. **Mobile numbers are never shown, on purpose** (rule 6.5 wins over F3). | pgTAP 07, 08; Vitest `people-seed`, `search`, `contacts`, integration `people-search`, `open-contacts`; Playwright `search`, `open-contact` |
| F4. Plans and billing | works and tested | $900 plan, 50 records included, $2 per extra record, all read from the database. No active plan means search only. The usage page counts from the same table the opens are written to. Staff create, issue, mark paid and void charges; customers never see drafts. The payment link is a test page on this machine: nothing can be paid. | pgTAP 09, 10; Vitest `charges`, integration `plan-charges`; Playwright `plan-charges` |
| F5. Outreach campaigns | test mode only | Picking people, confirming the records it uses, writing and sending, the four statuses with the reason, Do not contact shown as Blocked and never opened, charged or emailed, and nobody getting the same email twice all work and are tested. The email connector only has a test mode, so no email is delivered: each recipient shows "Sent · test mode, not delivered". | pgTAP 11, 12; Vitest `campaigns`, integration `campaigns`; Playwright `campaigns` |
| F6. Jobs | not built | No job screens. The job board connector exists in settings, in test mode, with nothing using it. | none |
| F7. Staff console | works and tested | Overview (open requests, new customers, records opened today against the cap), customer list, a workspace per customer, working inside a customer's account (search, requests, campaigns), Staff admin only settings for the daily cap and the connector modes. Live mode is refused with the reason. The workspace says Jobs are not built. | pgTAP 14; Vitest `staff-console`, integration `staff-console`; Playwright `staff-console` |
| F8. Activity log | works and tested | Important actions are logged by the database with who, which company, what and when. Staff actions show the customer that it was staff and who. Nobody can edit or delete a log row, not even the database owner. | pgTAP 03, 04 and the log checks in each later file; Playwright `open-contact` (customer sees it was staff) |
| F9. Reports | not built | | none |
| F10. Referrals | not built | | none |
| F11. Public API | not built | | none |

## Known limits

These are on purpose or not built yet. Each one is explained in DECISIONS.md.

**On purpose**

- **Mobile numbers are never shown to customers** (rule 6.5). A number is also hidden if it has no type, or is marked mobile anywhere in the seed file. 3,069 of the 6,406 searchable people have a direct number to show; everyone else shows "No direct number available".
- **Nothing real leaves the machine.** Every connector (email sending, job boards, payments, staff alerts) only has a test mode, and switching one to live is refused with the reason. Invite emails, campaign emails and staff alerts are not delivered. Sign-up confirmation emails go to the local mail catcher.
- **Payment links are test pages** with no pay button, because no payment provider is chosen. A Staff admin marks a charge paid by hand.
- **Charges for extra records are not created automatically.** The usage page shows the extra charges so far; a Staff admin issues the charge by hand.
- **Cancelling a plan stops it at once.** There is no billing period and no refunds in this build.
- **A campaign email is sent at most once, not "always delivered".** If sending is cut off after an email was claimed, that email is marked Failed after 5 minutes and is never sent again.
- **Campaign emails have a placeholder unsubscribe line.** Real unsubscribe handling is not built.
- **The company name is shown in search results**, as F3 asks. The email domain is never shown, but someone could guess it from the name.

**Not built**

- F6 Jobs, F9 Reports, F10 Referrals and F11 Public API.
- Transferring ownership, removing a member, handing a request to another staff member, and invites that expire.
- Step 9, the change request, is not done yet.

**Gaps in the tests and the setup**

- Rules 6.3 (no stored passwords) and 6.8 (no secrets in the repository) have no automated test. They hold today (sign-in is Supabase Auth only, no table has a password column, and `.env*` files except `.env.example` are ignored by git), but nothing fails if that changes. Rule 6.9 (one command on a clean machine) was checked by hand.
- The tests run against the same local database as the app. They leave their own test companies (`it-*.test`, `e2e-*.test`) and log rows behind, because log rows can never be deleted. `npm run db:reset` followed by `npm run up` gives a clean database.
- A customer calling the API directly could claim its own company's staff alert and never finish it. The alert then shows as Failed after 5 minutes. The request itself stays in the staff queue.
- The end-to-end tests use the installed Google Chrome.
- It runs on the local stack only. The production login provider is still open (section 7 of the brief).
