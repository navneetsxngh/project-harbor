# Project Harbor: rules for Claude

Read `PLAN.md` and `DECISIONS.md` before starting any work. The brief is in `Project_Harbor_Build_Test/SCOPE_OF_WORK.md`.

## How to work

- Answer in plain English and keep replies short.
- Work on one step at a time, in the order in PLAN.md. Do only the step you were asked to do.
- If the scope is unclear or a decision is missing, stop and ask. Do not guess. Every new decision goes into DECISIONS.md.
- Say so when you are not sure about something.
- Make small commits with clear messages, one per working piece. Do not commit unless asked.
- Nothing is done until its test has run and passed. Show the command you ran and its output. Never change or skip a test just to make it pass.

## Tech

- TypeScript and PostgreSQL are required. The stack is Next.js with local Supabase.
- Database changes go through migrations in `supabase/migrations`. Never change the database by hand.
- Prices, limits and the daily cap are read from the database. Never write them into code.

## Security and data

- **No secrets in the repository.** Keys and passwords go in `.env` files, which git ignores. Only `.env.example`, with placeholder values, is committed.
- **Customer data is separated in the database** with row-level security. Every table that holds customer data has row-level security turned on and is covered by a test that proves one customer cannot read or change another's data.
- **The `service_role` key skips every separation rule.** Normal app requests must never use it. Only creating or inviting users may use it, and only on the server. Never send it to the browser. The seed script uses the local database URL instead, and only for seeding.
- **Permissions are checked on the server** and in the database. Hiding a button is not a permission check.
- **Customers never read contact details directly.** Email and phone live in `private.contacts`, which no app role can reach. Search reads `public.people`, where the app roles can only read the columns search needs (not `person_key` or `company_domain`, which would give the email away). Never add a view to work around this. Opening a contact goes through the open-contact database function only.
- **Mobile numbers are never shown to customers.** This includes any number that is mobile or has no type anywhere in the seed file. Show "No direct number available" when there is no number to show.
- **Do-not-contact people never receive outreach,** from customers or staff. In a campaign they show as Blocked with the reason, and they are never opened, charged for or emailed. The flag is checked again at send time.
- **Only new opens need an active plan.** Reopening a person the company already opened is always free and always allowed.
- **The activity log can never be edited or deleted** from the app. Every important action writes a log entry.
- **We never store passwords.** Sign-in goes through Supabase Auth only.

## Outside systems

- **Nothing real is ever sent.** No real email, text message, job post or payment.
- Every outside system (email sending, job boards, payments, staff alerts) sits behind its own connector with a test mode.
- Test mode must be obvious on screen and must never claim that something real happened.
- Live mode does not exist in this test. A request to switch to live is refused, with the reason shown.

## Tests

- Every rule in section 6 of the brief has an automated test.
- Database rules are tested with pgTAP (`supabase test db`), server code with Vitest, and one end-to-end path with Playwright.
- Write the test for a rule before the code for it.
