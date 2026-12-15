# Decisions

Every place where the scope was unclear, contradicted itself or could not be built as written, with what we decided and why. New decisions are added as the work goes on.

## Seed data (F3)

The figures below come from a script run on `seed_people.csv`.

- **The same person.** Two rows are the same person when their first name, last name and company domain match, ignoring case and spaces. The file has 8,398 rows and 7,277 people. All 1,121 duplicates are pairs with one row from each vendor. We match on name and domain, not on email, because 139 of the pairs have no email on either row.
- **Which copy wins.** We keep the row with the latest `updated_at`. In the 4 pairs where both rows have the same date, we keep the `vendor_a` row.
- **Email case.** In 502 pairs the two copies have the same email, but one is in capitals. All 1,867 emails with capitals come from `vendor_b`. Emails are stored in lowercase and compared without regard to case.
- **Do-not-contact.** If any copy of a person has `on_dnc` set to true, the person is treated as do-not-contact. No pair disagrees today, but the rule keeps us safe if one ever does.
- **No email.** A person with no email on any copy is loaded but never shown in search. 6,406 people are searchable, and 554 of them are do-not-contact.
- **Same name at different companies.** 2,110 names appear at more than one company. We treat them as different people, because nothing in the file proves they are the same person.
- **The loader can be run again safely.** Each person gets a stable key from name and domain, so reloading the seed does not break records that companies have already opened.

## Phone numbers (F3 vs 6.5)

- F3 says opening a contact shows the mobile number, but rule 6.5 says mobile numbers are never shown to customers. Rule 6.5 wins, and mobile numbers are never shown.
- 1,690 rows have a blank `phone_type`. They could be mobiles, so they are hidden too.
- 77 numbers are marked `direct` for one person and `mobile` for another. If a number is mobile or has no type anywhere in the file, it is hidden everywhere. This hides 156 rows that would otherwise show as direct.
- After these rules, 3,069 of the 6,406 searchable people have a direct number to show. For everyone else the app shows "No direct number available" rather than a blank.

## Search (F3)

- Short and long forms are matched with a small synonym list: "CFO", "Chief Financial Officer" and "Chief Financial Officer (CFO)" find each other, and so do "COO" and "Chief Operating Officer". The file has only 20 titles, so a list is enough.
- A CFO search includes "Interim CFO". An interim CFO is a working CFO and is likely open to a new role, and the title is shown in the results, so the customer can skip them if they want.
- "VP Finance", "Controller" and "Finance Manager" do not match a CFO search. They are different roles.
- Results show a do-not-contact badge before a contact is opened, so the customer knows before paying for a record.

## Contact details stay hidden (F3, 6.1, 6.2)

- **Email and phone live in their own table, `private.contacts`, in a schema customers cannot reach at all.** The client roles (`anon`, `authenticated`) and the `service_role` key have no access to the `private` schema. We do not rely on a view to hide them: in Supabase a view skips row-level security by default, so one mistake in a view would leak every email.
- `public.people` holds no email or phone. Search reads it directly, under row-level security. There is no search view.
- **The app can read only the columns search needs** from `people`: id, name, title, company name, city, state, do-not-contact and "has an email". Every email in the file is first.last@domain, so `person_key` (name and domain) and `company_domain` would give the email away without opening the contact. They are not granted to any app role, including `service_role`. A column added later stays unreadable until a migration grants it, and a test checks the exact list.
- Known limit: the company name is shown in results (F3 asks for it), and someone could guess the domain from it. The exact domain is never shown.
- Only the open-contact function reads `private.contacts`. It checks the plan and the daily cap, records the open and returns the details. (Built in step 4.)

## Records and usage (section 5 vs F4)

- A record is counted once per company, ever. It is stored as one row per company and person, kept unique by the database, with the date of the first open.
- "Records used this month" counts the first opens in the current calendar month. The month follows US Central time (America/Chicago).
- Extra charges are $2 for each record above 50 in the month. The usage page is calculated from the same table the opens are written to, so it always matches what was actually opened.
- The price, the records included, the price per extra record and the daily cap are stored in the database and read from there. None of them are written into the code.

## Daily cap (section 5)

- Only new opens count, meaning a company opening a person for the first time. Opening someone the company already opened is free and is never blocked by the cap.
- The day follows US Central time (America/Chicago).
- The cap check and the open happen in one database transaction with a lock, so parallel requests can never go past the cap.
- **The cap counts every company together, but row-level security shows each company only its own opens.** So the cap is not counted through the customer's view of the data. The open-contact function locks a row for the day in `private.daily_open_lock`, then counts that day's real rows in `contact_opens` and compares the count with the cap from `settings`. (Changed in step 4: the first plan was a separate counter that is added to. Counting the real rows under the lock gives the same safety, and the count can never drift from the opens.)
- Opens made by staff inside a customer account count toward the cap and toward that customer's records.
- When the cap is reached, the customer sees a clear message and one staff alert is saved for that day, then sent through the staff alert connector in test mode (step 7). It is never described as delivered.
- If adding people to a campaign would pass the cap, nobody is opened, and the customer is told how many opens are left today. Do-not-contact people are not counted in this check, because they are never opened.

## Plan and charges (F4)

- The Owner can start or cancel the plan. Admins cannot. Starting the plan creates a $900 charge. The plan becomes active when staff mark that charge paid, and it stays active until the Owner cancels it.
- New sign-ups start without an active plan. They can search but cannot open new contacts, which still meets the F1 goal of reaching a first search without help.
- An active plan is needed only for new opens. Section 5 says reopening a person the company already opened is free, so reopening works with or without an active plan.
- Charges move from Draft to Issued, then to Paid or Void. Customers never see drafts. A paid charge cannot be voided.
- Payment links are test-mode placeholders, clearly marked, because no payment provider is chosen and nothing may cost money.

## Campaigns (F5, 6.6)

- Adding people the company has not opened yet first opens them, after a confirmation that shows how many records it will use. Otherwise a campaign could reach people without counting records or the cap.
- Do-not-contact people go into the campaign as Blocked with the reason "Do not contact", so the customer can see why. They are never opened, charged for or emailed.
- Every send checks the do-not-contact flag again. A person flagged after being added is marked Blocked at send time. Staff sends follow the same rule.
- Each person can appear only once in a campaign, which the database enforces. A campaign is sent only once and cannot be edited after it is sent. Each recipient is marked as taken before sending, so a retry cannot send twice.
- Campaign emails include a placeholder unsubscribe line. Real cold email would need proper unsubscribe handling, which is outside this test.

## Connectors and test mode (6.4, F6)

- Email sending, job boards, payments and staff alerts each sit behind their own connector with a test mode.
- Live mode does not exist in this test. Switching a connector to live is refused, and the reason is shown on screen.
- Every outgoing action stores the mode it ran in, so the screen always says "test mode" and never claims that something real happened. For example, a campaign recipient shows "Sent (test mode, not delivered)".
- Staff alerts and connector outbox rows are hidden from customers. A company sees what happened to its own campaign emails on the campaign page, without the addresses. (Changed in step 6: the first plan let customers read their own campaign rows in the outbox.)
- F6 says a job is "published to LinkedIn and shown as live". In test mode the job page shows "Published (test mode, not posted to LinkedIn)".

## Sign-up, roles and staff (F1, section 3, 6.7)

- Free mailbox domains are refused using a fixed list kept in one place: the `private.free_email_domains` table, filled by a migration. The brief says "and similar", so the list is written down rather than guessed at. The sign-up hook, the form's pre-check and the confirm step all read the same list.
- Each business email domain can hold only one company, which the database enforces. Someone signing up with a domain that is already taken is told to ask their company's Owner for an invite.
- Email addresses must be confirmed before use. Confirmation emails go to the local mail catcher, so nothing real is sent.
- Invites are limited to the company's own email domain.
- Our own staff email domain cannot be used to sign up as a customer.
- A user is either staff or a member of one company, never both, and the database enforces this. The first Staff admin is created by the seed.
- Owner, Admin and Recruiter can create jobs. Hiring managers can only view requests and jobs. Admins can see usage and charges but cannot start or cancel the plan.
- Recruiters cannot see usage or charges. Only the Owner and Admins can.
- Staff can work inside any customer's account, but customer data is still separated in the database. Staff access is granted by database rules that check staff membership. Every staff action is written to the log with the company it affected, and the customer can see that it was staff and who.

## Sign-up, invites and roles: how it is built (step 2)

- **The rules hold in the database, not only in the forms.** People can call Supabase Auth directly. A `before_user_created` Auth hook (`hooks.before_user_created`) refuses free mail domains, the staff domain without a staff invite, and a domain that already has a company without an invite for that exact email. A trigger on `auth.users` runs when the email is confirmed, checks the rules again, then creates the company or joins the invite.
- **The company is created at confirmation, not at sign-up.** An unconfirmed sign-up does not reserve a domain. If two people on a new domain both sign up, the first to confirm becomes Owner. The database allows one company per domain, and confirmations on the same domain go one at a time.
- **Role and company never come from what the person sends.** Only the display name and company name are read from the sign-up form. A role or staff flag in the sign-up data is ignored.
- **Someone who confirmed but has no company** (the domain was taken in the meantime, or their invite was revoked) can still sign in. Their home page says why. If an Owner or Admin invites that email later, they accept the invite on their home page and join with the invited role. An Owner can invite an email that already has a login, as long as it has no company.
- **Invites send no email in test mode.** After inviting, the team page shows a sign-up link with the email filled in, and says clearly that no email was sent. The Owner copies it and sends it themselves. In step 6, invites will go out through the email connector, still in test mode.
- **Owner and Admin can invite and change roles.** Invites are limited to the company's own domain. Nobody can be invited as Owner or made Owner, so each company has exactly one Owner. Nobody can change their own role, and an Admin cannot change the Owner's role. Transferring ownership and removing members are not built.
- **Staff.** Only a Staff admin invites staff and changes staff roles. Staff invites only work for the staff domain, `harbor-staff.test`, which is stored in `private.auth_settings`. A Staff admin cannot change their own role. Customers can never become staff: the staff domain is refused at sign-up without a staff invite, and only a Staff admin can create one.
- **Invites do not expire.** A pending invite stays open until it is accepted or revoked. There is one pending invite per email at a time.
- **A member cannot move their login to another email domain.** Changing the login email to a different domain is refused in the database. Without this, someone could join and then switch to a Gmail address.
- **Everything is logged by the database.** Company created, member joined, invite created and revoked, and role changed are logged for the company and shown to its Owner and Admins. Staff joined, staff invites and staff role changes are logged for staff only. The person who joined is recorded as the actor, even though nobody is signed in yet at confirmation.
- **No `service_role` in this step.** Invites are database rows created by the signed-in Owner or Admin, so creating or inviting users does not need the key yet.
- **Test accounts.** `npm run up` seeds one account per role: Acme Corp (`acme.test`) with Owner, Admin, Recruiter and Hiring manager; Globex Ltd (`globex.test`) with Owner and Recruiter, to check separation; and a Staff admin and an Operator on `harbor-staff.test`. They all share one password, written in README.md. The password only works on the local test stack, so it is not a secret. The seed uses the local database URL, not `service_role`. It adds invites and then confirmed users, so the accounts go through the same confirm step as a real sign-up. Running it again is safe.
- **Local Auth settings.** Email confirmation is on, and the minimum password length is 8. Email, sign-up and verification rate limits are raised for the local stack only, so the tests and manual testing do not trip them. Every email goes to the local mail catcher (Mailpit).
- **Both local addresses work; the README uses `localhost`.** The Next.js dev server only trusts `localhost`, so `127.0.0.1` is allowed in `next.config.ts`. The confirmation redirect stays on whichever address the browser used, because the session cookie belongs to that host. Supabase's site URL is `localhost`, and both addresses are on its redirect list.
- **A password can never end up in a URL.** The sign-in and sign-up fields have no `name`, the forms use POST, and the button stays disabled until the page is interactive. If the page's scripts never run, nothing is submitted. A Playwright test checks this with JavaScript turned off.
- **Forms keep what people typed.** A refused invite keeps the email and role. After a role change, the dropdown shows the saved role, so a second click cannot apply a stale one.
- **One end-to-end path in Playwright:** sign up, confirm, land on home as Owner, invite someone, change their role. The sign-up part runs on both addresses. It uses the installed Google Chrome, so no browser download is needed.
- **Tests and seeded data share one local database.** A few existing checks counted "staff see every row" against a fixed number. They now compare against the real row count, read as the table owner, so the seeded accounts do not break them. The meaning is the same: staff and `service_role` see every row. One append-only check read the whole log; it now reads only its own test company's rows, which is what it was checking.

## Seed loader and search: how it is built (step 3)

- **The loader runs in `npm run up`**, after the test accounts. It is `scripts/seed-people.mjs` and connects with the local `DATABASE_URL`, never `service_role`. It loads everything in one transaction, so a failed load changes nothing.
- **Running it again changes nothing.** A person is matched on the stable key (name and domain), and a row is updated only when its data really changed. The second run writes no rows and no log entry. People who drop out of the file are kept, because opens will point at them.
- **A load that changes something writes one log entry** ("people seed loaded", with the counts). It is for staff only and is not shown to customers.
- **Which details are kept.** Name, title, company, city and state come from the winning copy. The email comes from the winning copy, or from the other copy if the winning one has none (no person in today's file needs this). The direct number comes from the winning copy, and only if it is marked `direct` and that number is never mobile, blank or any other type anywhere in the file.
- **Search fields.** Job title, city and state; at least one must be filled. Title matches whole words and ignores case and extra spaces ("manager" finds "HR Manager", not "Managerial"). City must match in full, ignoring case. State is a two-letter dropdown, filled from the states that searchable people are in.
- **Synonyms are one way only when the search is more specific.** The list is in the `public.title_synonyms` table, filled by a migration. A search for "CFO", "Chief Financial Officer" or "Chief Financial Officer (CFO)" finds all three titles and "Interim CFO". A search for "Interim CFO" (in any case) is not in the list, so it finds only titles that contain "Interim CFO". "COO" and "Chief Operating Officer" find each other.
- **Typed characters are always taken literally.** `%`, `_`, brackets and other symbols in any search box are normal characters, so typing `%` finds nothing instead of everyone. Search does not use `LIKE` patterns; title matching escapes every symbol, and city and state are compared exactly.
- **Results.** 25 per page, sorted by last name, then first name, with the total. Each result shows name, title, company, city and state, and the Do not contact badge. Search shows no email, phone or "has a phone" hint. People with no email never appear, not even for staff.
- **Any page number works.** A page number of zero, a negative number or text means page 1. A page past the end shows the last page. No error is shown for either.
- **Search is one database function**, `public.search_people`. It runs as the signed-in user, so row-level security and the column grants still apply, and it returns only the safe columns. It refuses Hiring managers, users with no company, `anon` and `service_role` with a permission error (code 42501), so calling the API directly gives the same answer as the page. Reading `public.people` straight from the API still gives a Hiring manager zero rows.
- **Who searches.** Owner, Admin, Recruiter and staff. A Hiring manager does not see the Search link, and opening `/search` shows "Not available for your role", checked on the server.
- **Opening a contact is step 4.** Step 3 has no "Show contact" button and no records meter.
- **The speed check runs on the full data.** An integration test runs a set of searches through the real API as a recruiter and fails if any takes 2 seconds or more. It prints each time.
- **One existing test was updated to the real data.** The separation test in step 1 expected exactly 2 searchable people, which was its fixture count. Once the seed loads, the real number is higher. It now compares against the real count of people with an email, read as the table owner. It still checks the same thing: customers who can search see every person with an email and nobody without one.

## Opening contacts and the daily cap: how it is built (step 4)

- **One database function opens a contact:** `public.open_contact(person, customer)`. It is the only code that reads `private.contacts`, and it returns the email and the direct number only. There is no mobile column anywhere it can read, so a mobile number cannot be returned.
- **Who can open.** Owner, Admin and Recruiter open for their own company. Passing another company's id is refused. Hiring managers, users with no company, `anon` and `service_role` are refused (42501). Staff (Staff admin and Operator) must name a customer that exists (22023 otherwise).
- **Which people.** A person who does not exist, or who has no email, is refused (P0002) for customers and staff alike, with no record used.
- **In order:**
  1. If the company already opened this person, the details are returned for free. There is no plan or cap check and no log entry.
  2. Otherwise the company needs an active plan.
  3. Then the day's lock row is taken (US Central day). New opens from every company go one at a time, and reopens never wait for it. Under the lock it checks again for "already opened" and for the plan, counts today's real opens, and compares the count with `settings.daily_open_cap`.
  4. Then it writes the record. The unique key on company and person is the last guard against a second record.
- **Refusals return a status.** "No plan" and "cap reached" come back as an answer, not an error, so the staff alert saved at the cap is kept. They write no record and so never count toward the cap. Everything else that is refused raises an error and changes nothing.
- **Staff alerts.** `public.staff_alerts` holds at most one `daily_cap_reached` alert per day (the database enforces this). Its status is "saved" until the step 7 connector sends it. Staff can read alerts; customers see none, and `service_role` has no access. Nobody can change an alert from the app. The first refusal at the cap also writes one staff-only log entry.
- **The customer's message at the cap:** "Today's limit for new contacts is reached. Opening new contacts has stopped for all customers until midnight US Central time. No record was used. People your company already opened stay free to view." It does not say staff were told.
- **Log.** Every new open writes `contact.opened` on the customer, which the customer can see. It holds the person's id, name, title and company, and never the email or phone number. Staff opens are marked as staff, with the staff member's name. Reopens are not logged.
- **Plan status, only what step 4 needs.** `companies.plan_status` is `none` or `active`, and starts at `none`. Customers cannot change it. A change is logged for the customer, with the old and new value. Step 5 adds starting, paying and cancelling. `npm run up` gives Acme an active plan if it has never had one; Globex has none, so the "no plan" path can be tried.
- **Usage.** `public.company_usage` gives the Owner and Admin of a company used this month, included, left, extra records and extra charges. Staff can read a named customer's usage. Recruiters, Hiring managers and other companies are refused. It counts the company's rows in `contact_opens` in the US Central month, with the included records and extra price from `settings`, so it always matches the real opens. Records left never goes below 0. The usage page shows these numbers, the plan status and the latest 10 records (who opened them, with "Harbor staff" for staff). The rail shows records left to the Owner and Admins only.
- **Search shows what is already opened.** For the people on the current page, the app reads the company's own rows in `contact_opens` (row-level security limits members to their own company). Opened people show an "Opened" badge and a "View, free" button. `search_people` is unchanged.
- **Do-not-contact people can be opened.** They keep the badge, and the opened details say "Do not contact: this person will never be emailed."
- **Staff on the normal search page.** Staff have no company, so they have no records of their own. The page has a "Working for customer" picker, which is kept in the URL. Until a customer is picked, there is no "Show contact" button, and the database refuses a staff open without a customer anyway. With a customer picked, opens use that customer's plan, records and cap, and the "Opened" badges show that customer's records.
- **Phone numbers** are shown as (214) 555-8971. When there is none, the page says "No direct number available".
- **Tests share the real local database, so they clean up.** The integration tests use two test companies, "Open Test A" and "Open Test B" (`it-open-a.test`, `it-open-b.test`), which are created once and kept. The Playwright test uses Acme and Globex.
  - The tests never change the cap in `settings`, because every change is logged for good and would clutter the settings history staff read. To get close to the cap, a test adds filler records with no opener (for Open Test B, or for Globex in Playwright) until only a few opens are left today.
  - Each test deletes only the records it made (its test companies' records, the filler records by id, or the Acme people it picked), and today's cap alert if the test caused it. This runs even when a test fails, through the local database URL.
  - Running the tests again gives the same result, and Acme's usage does not grow. The `contact.opened` and `daily_cap.reached` log rows stay, because the log cannot be deleted.
  - If fewer opens are left today than a test needs, it stops with a clear message.
  - Log checks look only at rows written since the test started. pgTAP checks look only at rows from their own transaction.
- **One step 1 test now reads only its own log rows.** `04_change_logging` counted every `settings.updated` row in the whole log. Settings changed outside the test, by an earlier run of the step 4 tests or later by a Staff admin in the app, made it fail even though logging worked. It now counts only the rows written in its own transaction. It still checks the same thing: one row per real change, none for a save without a change, none for a refused change.
- **One step 3 browser check changed with the feature.** `search.spec.ts` checked that search had no button that opens a contact, because that was step 4. It now checks that every result has a "Show contact" (or "View, free") button, that no link opens a contact, and, as before, that no email or phone number is on the page until a button is pressed.
- **Parallel opens are tested through the real API,** because pgTAP runs in one session. The tests cover 60 opens at once from two companies with 5 left under the cap (exactly 5 go through), and 20 opens of the same person at once from two users (exactly 1 record).

## Plan and charges: how it is built (step 5)

- **Plan status has three values:** `none`, `pending` (started, the plan charge is issued but not paid) and `active`. Only `active` allows new opens. Reopening is free with any status.
- **The Owner starts the plan** with `public.start_plan()`. It issues one plan charge at `settings.plan_price_cents`, and the price is saved on the charge, so a later price change does not change it. The function locks the company row first. A double click, or ten clicks at once, wait for the first one and get the same charge back. A unique index allows one unpaid plan charge per company as the last guard. Starting an active plan is refused.
- **Charges are issued straight away when the Owner starts the plan.** Drafts are only for charges a Staff admin creates by hand.
- **The plan is active once a Staff admin marks the plan charge paid.** If a Staff admin voids the unpaid plan charge, the plan goes back to `none` and the Owner can start again with a new charge.
- **Cancelling** asks the Owner to confirm on the page (no browser pop-up). It stops the plan at once, not at the end of the month, because there is no billing period in this test. An unpaid plan charge is voided with the reason "Plan cancelled before payment". A paid charge stays paid; there are no refunds. Admins and staff cannot start or cancel a customer's plan.
- **Only a Staff admin** creates (as a draft), issues, voids or marks charges paid, through database functions that check the role. Operators can read every charge on the staff charges page but get no buttons. Paid and void are final, and a trigger refuses any change to a paid or void charge, or to a charge's customer, description or amount, even from the table owner. A draft can be voided; it then stays hidden from the customer.
- **Customers never see drafts.** Row-level security shows the Owner and Admins only charges that were issued (`issued_at` is set). Creating a draft is logged for staff only, and voiding a draft that was never issued is also staff only. Issued, paid and voided charges are logged for the customer, with the description and amount. Recruiters and Hiring managers see no charges. `service_role` and `anon` have no access to the table.
- **Staff paid and void clicks ask to confirm first**, because they cannot be undone.
- **The payment link is a test page**, `/pay/<charge id>`, made by the payments connector (`src/lib/connectors/payments.ts`), which only has a test mode and refuses live with the reason. The page says "Test mode · nothing is charged", has no pay button, and only reads, so opening it marks nothing paid. A draft's link shows "This charge is not available" to customers. Each charge stores `payment_mode`, which can only be `test`.
- **Where it shows.** The Owner and Admins see the plan and the issued charges on the usage page ("Usage and plan"). Staff get a simple Charges page with every customer's charges, newest first. The customer workspace is step 8.
- **Seed.** `npm run up` gives Acme a paid plan charge and then the active plan, so it looks the way a real paid plan does. It only does this for a company that has no plan and never had a plan charge.
- **Tests clean up after themselves.** The integration test uses "Plan Test" (`it-plan.test`) and the Playwright test uses "E2E Plan Test" (`e2e-plan.test`). Both are created once and kept; their charges are deleted and their plan put back to `none` before and after. Log rows stay.

## Campaigns and the email connector: how it is built (step 6)

- **Who.** Owner, Admin and Recruiter work on their own company's campaigns. Staff (Staff admin and Operator) work on any customer's campaigns, naming the customer; records they use count for that customer. Hiring managers have no campaigns. Every staff action is logged on the customer, marked as staff, with the staff member's name.
- **Picking people.** Search results have a checkbox per person (only when opens are possible: members, or staff with a customer picked). "Add selected to a campaign" goes to a page where you choose a draft campaign or start a new one. Picks are limited to one search page (25), and at most 100 people per add.
- **The records are shown before anything happens.** `public.preview_campaign_add` counts the people picked: already in the campaign, Do not contact, already opened (free) and new (one record each). The confirm button says how many records it uses. `public.add_to_campaign` gets that number and refuses ("confirm again") if it now needs more, so it never uses more records than the customer saw.
- **Adding opens the new people with the same lock as `open_contact`** (the day's row in `private.daily_open_lock`), and counts today's real opens against the cap. If the new people would pass the cap, nobody is added or opened (not even the free or Do not contact ones), and the customer is told how many new contacts can still be opened today. One staff alert is saved if the cap is already reached. A new open needs an active plan; without one, nobody is added. Each new open writes the usual `contact.opened` log row.
- **Do not contact people go in as Blocked** with the reason "Do not contact", need no plan and no record, and are never opened or emailed. The flag is checked again when sending starts and again when each email is claimed; someone flagged after being added becomes Blocked and gets no email.
- **Nobody gets the same campaign twice.** Each person is in a campaign once (unique key). Sending starts once (the campaign row is locked; Draft, then Sending, then Sent). Each recipient gets one outbox row, ever (unique key). Rows are claimed with a one-time token before the connector runs (`for update skip locked`, so two senders take different rows), and finished once with that token. A double click or a second person sending at the same time finds nothing new to send. After a crash, a claimed row that was never confirmed for 5 minutes is marked Failed ("Interrupted before it was confirmed. Not sent again, so nobody gets it twice.") and never sent again; the rest go out when sending is resumed. This prefers "at most once" over "always delivered".
- **A campaign cannot change once sending starts**: no edits to the email, no new people, and it cannot be sent again.
- **Statuses** are Queued, "Sent · test mode, not delivered", Failed (with the reason) and "Blocked · Do not contact", each with words and an icon.
- **A safe failure.** When sending, a checkbox "Test mode only: make one email fail on purpose" marks the campaign; the first email claimed is then failed by the test connector with "Failed on purpose (test mode). Nothing was sent." It only works in test mode. The failing email is chosen at claim time, so a person flagged Do not contact later cannot use it up.
- **The email connector** (`src/lib/connectors/email.ts`) has only a test mode: it sends nothing and returns "not delivered". It refuses live with the reason. It never receives an email address; a live connector would read it from the outbox itself.
- **Every outgoing email is a row in `public.email_outbox`** with its mode, which the database allows only as `test`. `public.connector_settings` holds a mode per connector (email, payments, job board, staff alerts), only `test` can be stored, and `public.set_connector_mode` refuses live with the reason "Live mode does not exist in this build. Nothing real may leave this machine, so every connector stays in test mode." Only a Staff admin may call it. The settings screen for it is step 8.
- **Customers do not read the outbox.** It holds email addresses, and customers read contact details only through `open_contact`. They see their campaigns and each recipient's status instead. This changes the earlier "Connectors" decision that a company could see its own campaign emails: they see the same information through the campaign page, without the addresses.
- **Invite emails go through the same outbox and connector**, once per invite (`public.send_invite_email`). The team and staff pages still show the copy-the-link notice and "No email was sent", and now also "Invite email through the email connector: Sent · test mode, not delivered". The send is logged (`invite.email_sent`), for the customer on company invites and for staff only on staff invites.
- **Placeholder unsubscribe line.** Every campaign email gets one, saying real unsubscribe handling is not built.
- **Tests clean up after themselves.** pgTAP rolls back. The integration tests use "Campaign Test A/B" (`it-camp-a.test`, `it-camp-b.test`) and the Playwright test uses "E2E Campaign Test" (`e2e-camp.test`). Their campaigns, recipients, outbox rows, records, test invites, filler records and a cap alert they caused are deleted afterwards. The cap in settings is never changed.
- **Fix after review: claiming keeps its limit.** `claim_campaign_emails` used to update `where id in (select ... limit n for update skip locked)`. With a nested-loop plan Postgres runs that subquery again for each row, skips the rows the statement already took, and so claims the next n each time: one claim with limit 3 took all 19. Each row was still claimed once, so nobody got two emails. It now picks and locks the ids first, then updates only those (migration `20261214090000_claim_lock_first.sql`). `12_claim_limit.test.sql` forces the nested-loop plan; it failed on the old version (19 claimed) and passes now. The crash-retry sweep in `start_campaign_send` uses the same shape, but with no limit, so running it again gives the same rows; it was left as is.
- **Fix after review: Confirm is off when an add would pass today's limit.** When the new opens are more than the opens left today, the add page says so and the Confirm button is disabled. `add_to_campaign` still refuses it in the database. The browser test for this now checks the disabled button instead of clicking it; the database refusal stays tested in pgTAP and the integration test. A missing plan does not turn the button off: that was not asked for, and the page already says confirming will add nobody.
- **Phone top bar fix.** A long company name pushed into "Harbor" on phones. The brand now keeps its width and the company name is cut with "…".

## Requests and staff alerts: how it is built (step 7)

- **Who.** Owner, Admin and Recruiter send requests and write messages for their own company. Hiring managers see the company's requests and every update, but cannot send, write or change anything (the database refuses them, 42501). Every member sees all of the company's requests, not only their own, the same as campaigns. Staff (Staff admin and Operator) see every customer's requests, and can send one for a customer they name.
- **A request** holds the role to hire, the location, how many people (1 to 100) and optional notes (up to 5,000 characters). The limits are written down because the brief gives none.
- **Taking a request.** Staff take a request for themselves ("Take this request"). Only one gets it: the database only assigns a request nobody has, so when two staff take it at once, the second is told who took it. Taking it again yourself changes nothing. A request cannot be handed to someone else or released; that is not built.
- **Status.** New, In progress, Waiting on customer and Done. Only the staff member who took it, or a Staff admin, moves it. It must be taken first, it never goes back to New, and Done is final (a new need is a new request). Statuses can be skipped (New straight to Done is allowed), because the brief only lists them. A customer reply does not change the status by itself; staff decide.
- **Both sides see every step.** `public.request_updates` holds what happened: sent, taken, every status change and every message, each with the name of who did it and whether they are Harbor staff. Customers read it through row-level security, so Hiring managers see it too, even though they cannot read the activity log. Each step is also logged for the customer (`request.created`, `request.assigned`, `request.status_changed`, `request.message`). Messages still work on a Done request.
- **Internal notes are a separate table**, `public.request_internal_notes`, which row-level security shows to staff only. Customers read, count and embed zero rows from it, through the API as well as the page. A note does not change anything customers can see: it is not an update, it does not move the request's "last updated" time, and its log entry (`request.internal_note`) is staff only and does not hold the note's words.
- **Staff alerts.** `public.staff_alerts` now holds two kinds: one alert per new request (unique per request) and, as before, one daily cap alert per day. Each alert stores its mode, which can only be `test`, and a status: saved, sending, sent or failed.
- **The staff alert connector** (`src/lib/connectors/staff-alerts.ts`) only has a test mode: it delivers nothing, says "not delivered", and refuses live with the reason. Alerts are claimed with a one-time token (ids picked and locked first, as in the step 6 fix) and finished once. An alert claimed but not confirmed after 5 minutes is marked Failed and never sent again, so staff are alerted at most once.
- **Who sends an alert.** The server sends it straight after the action that saved it, as the signed-in user, never with `service_role`: a new request, an open refused at the cap, or a campaign add refused at the cap. A customer's server can only claim alerts its own company caused (the database records which company hit the cap). Staff can send any saved alert with "Send saved alerts", so an alert saved before this step, or by staff opening for a customer, still goes out. Known limit: a customer calling the API directly could claim its own company's alert and never finish it; it then shows as Failed after 5 minutes. The request itself is still in the staff queue, so nothing is lost.
- **On screen.** Staff see alerts on the request queue (and on the overview in step 8) as "Sent · test mode, not delivered". The customer is told after sending a request that the staff alert went through the connector in test mode and was not delivered. The customer's cap message is unchanged and does not mention staff.
- **Tests clean up after themselves.** The integration test uses "Request Test A/B" (`it-req-a.test`, `it-req-b.test`) and a second Operator (`it-req-op2@harbor-staff.test`); the Playwright test uses "E2E Request Test" (`e2e-req.test`). Their requests, updates, notes and alerts are deleted afterwards. Log rows stay. The integration test does not use staff "send saved alerts", because that would also send real alerts saved in the local database.

## Staff console: how it is built (step 8)

- **Who.** Every staff member (Staff admin and Operator) sees the overview, the customer list and each customer's workspace. Customers are turned away on the server ("Not available for your role"), and the overview numbers come from `public.staff_overview`, which refuses anyone who is not staff (42501). Settings are for a Staff admin only, checked on the server and in the database.
- **Overview.** Open requests (not Done) and how many nobody took yet; new customers, meaning companies created in the last 7 days (the brief does not say how new, so a week was chosen); records opened today by every customer together against the daily cap from settings, with how many are left or "cap reached, new opens stopped"; and the staff alerts. Today follows US Central time, as the cap does.
- **Customer workspace.** For one customer: usage this month (from `company_usage`, the same numbers the customer sees), their requests, campaigns, charges (staff also see drafts, marked as such), the people in the company, and the activity log. Staff see the customer's staff-only log rows too, marked "Staff only". Jobs are not built, and the workspace says so plainly instead of showing an empty list.
- **Working inside a customer's account** starts from the workspace: search people for them (the search page with that customer picked), send a request for them, and start a campaign for them. A notice says it is all logged on the customer's account. Each action is logged on the customer as Harbor staff, with the staff member's name, and the customer's Owner and Admins see it in their log. Staff do not sign in as the customer; they act as themselves for the customer, so the log is always true.
- **Daily cap.** A Staff admin changes it with `public.set_daily_cap` (a whole number of at least 1). The settings trigger logs a real change for staff only, with who, the old and the new value; saving the same value writes nothing. Opening contacts reads the cap on every call, so a change applies at once. A cap below today's opens stops new opens straight away, until midnight US Central time; reopening stays free. The change is never shown to customers.
- **Connector modes.** The settings page lists email sending, job boards, payments and staff alerts, each in test mode, with a Test or Live choice. Choosing live is refused by `public.set_connector_mode` and the page shows the database's reason as it is. A refused live choice is not logged, because nothing changed and the refusal rolls back.
- **Tests do not change the cap.** As decided in step 4, the cap in settings is never changed by the integration or browser tests, because every change is logged for good. The cap change, the log entry and "below today's opens works at once" are tested in pgTAP (`14_staff_console.test.sql`, rolled back). The browser test saves the cap with the value it already has, which goes through the real form and action and changes nothing.
- **Tests clean up after themselves.** The Playwright test uses "E2E Console Test" (`e2e-console.test`), created once and kept; its requests, updates and their alerts are deleted afterwards. Log rows stay.

## Jobs: how it is built (F6)

Chosen by the product owner before the code (14 December 2026): the pay range is yearly, in whole US dollars; only drafts can be edited; statuses go Draft, then Published, then Closed, and a draft can also be closed; title, location, both pay figures and the description are always required, even on a draft.

- **Who.** Owner, Admin and Recruiter create, edit, publish and close jobs for their own company. Staff (Staff admin and Operator) do the same for a customer they name. Hiring managers see their company's jobs and each job's history, and nothing else: the database refuses them (42501) and the pages give them no buttons.
- **A job** has a title and a location (1 to 200 characters each), the lowest and highest yearly pay in whole US dollars (0 to 10,000,000, and the lowest can't be above the highest), and a description (1 to 5,000 characters). The database checks all of it, in the table and in the functions. Shown as "$120,000 – $150,000 a year".
- **Statuses.** Draft, Published, Closed. Only a draft can be edited. A draft becomes Published only when the job board connector reports success. A draft or a published job can be closed; Closed is final, and nothing is ever deleted. A published job cannot be edited: close it and create a new one, so what went to the job board never changes behind its back.
- **Publishing goes through the job board connector** (`src/lib/connectors/job-board.ts`), the same way as email. `public.job_board_posts` holds one row per job, ever (unique key), saved with its mode, which the database allows only as `test`. `public.publish_job` locks the job, then claims the post with a one-time token; the connector runs; `public.finish_job_post` records the answer once, with that token. A double click or a second person at the same time gets "already published" or "being published right now", never a second post.
- **A safe failure.** When publishing, a checkbox "Test mode only: make this post fail on purpose" makes the test connector fail with "Failed on purpose (test mode). Nothing was posted." The job stays a Draft and shows Failed with the reason. "Try again" publishes again through the same row, without the checkbox unless it is ticked again. The number of tries is kept.
- **Interrupted publishing.** If a post was claimed but never finished after 5 minutes, the next publish marks it Failed ("Interrupted before it was confirmed. In live mode, check the job board before trying again.") and then tries again. In test mode nothing can be posted twice. Chosen by Claude, not asked; a live connector would need to check the board first.
- **Live mode is refused** with the reason, three times over: `connector_settings` can only store `test`, `set_connector_mode` refuses live with the reason, and the connector throws `LiveModeRefused` for anything but test mode.
- **On screen.** A published job reads "Published · test mode, not posted to LinkedIn". No page says a job is live, and there is no link to LinkedIn.
- **Closing does not call the job board.** In test mode nothing was posted, so there is nothing to take down. A live connector would also need to remove the post; that is not built. Chosen by Claude, not asked.
- **Separation.** Row-level security shows a company only its own jobs, posts and history; staff see all. Customers write nothing directly: every change goes through a database function that checks the company and the role. Another company's job is "Job not found" (P0002).
- **Log and history.** Every change is logged on the customer (`job.created`, `job.updated` with the old and new values, `job.published`, `job.publish_failed`, `job.closed`), with the mode where a connector ran. Staff are marked as Harbor staff with their name, as everywhere. The Owner and Admins see this in the activity log. Because Recruiters and Hiring managers cannot read the log, each job also has its own history (`public.job_events`), which every member of the company can read, with "Harbor staff" shown for staff. Customers cannot change or delete either.
- **Where it shows.** "Jobs" in the menu for every company role and staff, a Jobs panel on home, and the customer workspace lists the customer's jobs with a form to create one for them. Staff see every customer's jobs on the Jobs page and create them from the customer's workspace.
- **Tests clean up after themselves.** pgTAP rolls back. The integration test uses "Jobs Test A/B" (`it-jobs-a.test`, `it-jobs-b.test`) and the Playwright test uses "E2E Jobs Test" (`e2e-jobs.test`). Their jobs, posts and history are deleted before and after, through the local database URL. Log rows stay.
- **One step 8 browser check changed with the feature.** `staff-console.spec.ts` checked that the workspace said "Jobs are not built yet". It now checks that the workspace has a Jobs panel.

## Search form lists (15 December 2026)

Asked for by the product owner after trying the app: there are only 20 job titles and 10 cities, but both had to be typed blind, and a small typo in the city found nobody. Only the search form changed. How search matches and what it returns are unchanged (`search_people` is untouched), and the Jobs form is unchanged.

- **City is a dropdown, like State,** with "Any city" first. With a state picked it lists only that state's cities. With any state it lists every city with its state ("Dallas, TX"). Changing the state clears a city that is not in the new state; going back to any state keeps it.
- **Job title stays a text box with suggestions.** Clicking or tapping into the box shows the list (every title when the box is empty), and typing narrows it to titles that contain the text, ignoring case. Nothing is highlighted by itself, so Enter searches exactly what was typed. Enter picks a suggestion only after moving to it with the arrow keys, and picking fills the box without searching. Escape and Tab close the list and keep the text. Our own list in the WAI-ARIA combobox pattern, styled to the design (the browser's `<datalist>` could not be styled). Rows are 44 px on phones.
- **The lists come from the database**, from people who can show up in search (people with an email): `public.search_cities()` returns state and city, and `public.search_titles()` returns the titles. They run as the signed-in user with the same role check as search (`assert_can_search`), so Hiring managers, users with no company, `anon` and `service_role` are refused (42501). They return nothing but the city, state or title.
- **CFO and COO are suggested.** Nobody in the seed file has the title "COO", so the short forms come from `title_synonyms`, which now has a `label` column holding the shown spelling ("COO"). A synonym is suggested only when someone in search has a title in its group, and only once if it is also a real title. Today this gives the 20 titles plus COO. The synonym table was already readable by every signed-in user and holds no people data.
- **Spelling.** A city or title written two ways (case or spaces) is listed once, in its most common spelling.
- **Old search links still work.** A city in the URL is matched to the list ignoring case, so `city=dallas` shows Dallas. A city that is not in the list, such as a typo, is still shown in the dropdown as typed and searched exactly as before, the same way State already handled it.
- **If a list does not load, typed search still works.** The city falls back to a text box, the title loses its suggestions, and each field says so. Without JavaScript the form is still a plain GET form; the city list then follows the state the page was loaded with. This was checked by hand by breaking the two calls for one run (not an automated test).
- **Tests.** pgTAP `17_search_lists.test.sql` covers the lists, people with no email left out, CFO and COO, and every refused role. The integration test checks the lists against the real data through the API, that every suggested title and city finds someone, the CFO and COO counts, and that a Hiring manager and `anon` are refused. Unit tests cover the city filtering and title matching. Playwright covers the whole list on click, Enter searching what was typed, arrow keys picking, the city following the state, old links and the phone layout.
- **Existing tests changed with the form.** In `search.spec.ts`, the search helper now picks the city from the dropdown (state first) instead of typing it, and finds the title box by its role, because the suggestion list's name also contains "Job title". What they check is unchanged.

## UI design (step 2b)

- **Designs live in `design/harbor.pen`** (pen.dev) and are approved before the screens are built. Code follows the design's colours, type and parts.
- **A work tool, not a landing page.** Dense tables, one primary action per screen, a dark left rail for navigation on desktop and a top bar on phones. Search results become cards on phones.
- **Look.** Cool grey background, deep ink text, one teal for actions. Fonts: Bricolage Grotesque for headings, IBM Plex Sans for text, IBM Plex Mono for numbers and record counts. A 4-point spacing scale, 40 px controls on desktop and 44 px on phones. Secondary text is at least 6:1 contrast on white.
- **The test mode band is the one loud element**, yellow with hazard stripes, on every screen. Nothing on any screen says something was really sent: sent emails read "Sent · test mode, not delivered".
- **Status colour always comes with words and an icon** (Do not contact, Blocked · Do not contact, Failed, Opened), so colour is never the only signal.
- **Records left is shown in the rail** for the Owner and Admins only. Recruiters and Hiring managers cannot see usage, so they do not get the meter.
- **Search never shows contact details or phone numbers.** A Do-not-contact person can still be opened, but is marked in the results before anyone pays for the record.
- **Only features from the plan appear** (no Reports, Referrals or API screens; Jobs were added after the Musts), and every person and company is made up.

## Activity log (F8)

- The log is written from the start, as part of step 1.
- The database itself blocks editing or deleting log rows, through table permissions and a trigger, so it does not rely on app code.
- Each log row is marked as visible or not visible to the customer. Staff internal notes and anything about them are never shown to the customer.
- Inside a company, the Owner and Admins can read the company's visible log rows. Recruiters and Hiring managers cannot. Staff can read every row.
- Nobody can update, delete or truncate log rows: not customers, not staff, not the `service_role` key (no table permission), and not even the database owner (a trigger refuses it).
- **Changes are logged by the database, not the app**, so no code path can skip them. Triggers log settings changes (staff only, changed values old and new) and company renames (visible to the customer, old and new name). The actor comes from the login token; a change with no signed-in user is logged as "database". Saving without a change writes nothing.
- Log rows are written by one function, `private.write_activity_log`, which no app role can call. `actor_id` has no foreign key, because a cascade would have to change log rows.
- Settings have no "updated at" column. The log is their history.

## Database layout (step 1)

- **Three schemas.** `public` holds the tables the app reads, all with row-level security on. `rls` holds the small helper functions the security rules use ("which company is this user in", "is this user staff", "does this user have one of these roles"); the API does not expose it. `private` holds contact details and, later, privileged functions such as the cap; no client role and not the `service_role` key can use it.
- **Who you are comes only from the login token.** The helpers look up `auth.uid()` in `profiles`. Nothing the browser sends decides the company or the role.
- **A user is a company member or staff, never both.** One row in `profiles` per user, with a check that exactly one of "company and company role" or "staff role" is set.
- **Customers write nothing directly** in the core tables except their own company name (Owner, Admin) and their own display name. Everything else goes through database functions added in later steps. A user cannot change their own role or company.
- **`service_role` gets only what it needs.** For now it can read the public tables (and only the search columns of `people`). It gets more only when a later step needs it (creating or inviting users), and never access to `private`.
- **The seed script connects with the local database URL**, not the `service_role` key, and only for seeding. That is the only way to load `private.contacts`, since no API role can reach it.
- **Settings are one typed row** (price, records included, price per extra record, daily cap), with checks that every value is positive. Everyone signed in can read it; only a Staff admin can change it.

## Login and passwords (6.3, section 7)

- Sign-in uses Supabase Auth, which is the managed login provider. The browser sends the password straight to Supabase Auth. Our code never receives, hashes or stores a password, and none of our tables has a password column.
- When running locally, Supabase Auth keeps its password hashes in its own `auth` schema inside the same PostgreSQL container. We do not own or touch those tables. In production the same service runs as a managed provider.
- Section 7 says the production login provider is not decided, so all login code sits in one small module that can be swapped later.
- **Tested** in `15_no_passwords.test.sql` (pgTAP). "Our" tables are every schema that is not PostgreSQL's or Supabase's own, so a schema added later is checked too. No column may be named like a password, passcode or password hash, and no text value in any of our tables may look like a password hash (bcrypt, argon2, scrypt, pbkdf2, crypt-style SHA). Supabase's own `auth` schema is left out, because that is the managed provider's store. We checked that both parts fail: a `public.companies.admin_password` column fails the first, and a bcrypt-shaped value in a table fails the second.

## The service_role key

The Supabase `service_role` key skips every separation rule. **Nothing in this build uses it.** Invites and staff accounts are database rows created by the signed-in Owner, Admin or Staff admin, so creating or inviting users never needed it (see step 2). The seed scripts connect with the local database URL, only for seeding. So `npm run up` no longer writes the key to `.env.local`, and `.env.example` explains why it is not listed. A test fails if any file in `src`, `scripts` or `tests` reads it. The database grants the `service_role` role only what step 1 lists, and the separation tests still check it, because the key exists in every Supabase project even when we do not use it. If a later step ever needs it, only creating or inviting users may use it, on the server, never sent to the browser.

## Local setup (step 1, setup part)

- **Pinned versions.** Every npm package has an exact version (`save-exact` in `.npmrc`) and `package-lock.json` is committed. The Supabase CLI is an npm dev dependency (3.6.0), so everyone gets the same CLI and the same Docker images. Postgres is version 17.
- **TypeScript 5.9, not 7.** TypeScript 7 is the newest release, but Next.js support for it is not proven yet. 5.9 is the safe choice.
- **Supabase services.** On: database, Auth, API and the local mail catcher (Mailpit). Off: Studio, Storage, Realtime, Edge Functions and the log collector. Nothing in the brief needs them, and fewer containers means a faster, lighter start.
- **No automatic API access for new tables.** `auto_expose_new_tables` is off. Each table must be granted to the API roles on purpose, in a migration, next to its row-level security rules.
- **Not using the CLI's "experimental stack".** The CLI offers a newer, faster local stack. It is marked experimental, so we use the standard one.
- **`npm run up` is a Node script** (`scripts/up.mjs`) with no shell commands, so it runs the same on Windows, macOS and Linux. It checks Docker before starting and stops with a clear message if Docker is not running.
- **`.env.local` is generated** by `npm run up` from the running local stack every time. It holds the API URL, the browser-safe publishable key, the mail catcher URL and the local database URL. It does not hold the `service_role` key, because nothing uses it. `.env.example` lists the names with placeholder values.

## No secrets in the repository (6.8)

- `.env` and every `.env.*` file are ignored by git, except `.env.example`, which holds placeholders only.
- **Tested** in `tests/unit/secrets.test.ts` (Vitest). It reads every file in git's index (`git ls-files`), so a file that was only `git add`-ed is caught before it is committed. It fails on a tracked `.env` or key file (`.pem`, `.key`, `id_rsa` and similar), on anything shaped like a real key (Supabase keys and JWTs, private key blocks, AWS, GitHub, Anthropic, OpenAI, Stripe, Slack and Google keys), on a database URL with a real password, and on a `.env`-style `NAME=value` line for a secret with a real value. It also checks that git ignores `.env` files but not `.env.example`, that `.env.example` holds placeholders only, and that no code reads the `service_role` key. Its own fake keys are put together at run time, so the test file holds none.
- **The shared test password is not treated as a secret.** The test accounts' password is in `scripts/seed-accounts.mjs` and README.md. It only works on the local test stack (see step 2), so the scanner does not flag it. It only checks `.env`-style lines, not code such as `const X = "..."`.
- We checked that it fails: staging a file with a fake Supabase secret key and a `.env.demo` file made it fail with both named, and it passed again once they were removed.

## Scope

- Must features are built first, in the order in PLAN.md.
- After all Musts work, the order is F6 Jobs, then F9 Reports, F10 Referrals and F11 Public API, if time allows.
- Tech: Next.js and TypeScript with local Supabase (PostgreSQL). It starts with one command, `npm run up`.
