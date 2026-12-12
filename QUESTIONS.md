# Questions

We did not send any questions. The 24-hour window for questions had passed by the time we finished reviewing the scope, so we decided each open point ourselves. Each decision is explained in full in DECISIONS.md. The main assumptions are:

1. Mobile numbers, and numbers with no type or marked mobile anywhere in the file, are never shown to customers. Rule 6.5 wins over F3.
2. A person who is in the file twice is matched on first name, last name and company domain, and the latest copy is kept. If any copy is do-not-contact, the person is do-not-contact.
3. A CFO search includes "Interim CFO". "CFO" and "Chief Financial Officer" find each other, and so do "COO" and "Chief Operating Officer".
4. A record is counted once per company, ever. "Records this month" counts first opens in the calendar month, in US Central time.
5. The daily cap of 200 counts only new opens across all customers, resets at midnight US Central time, and includes opens made by staff. A campaign that would pass the cap opens nobody.
6. New companies start without a plan. The Owner starts the plan, it becomes active when staff mark the $900 charge paid, and it stays active until the Owner cancels it. Only new opens need an active plan, because reopening is free.
7. Adding unopened people to a campaign opens them first. Do-not-contact people go into the campaign as Blocked with the reason, and are never opened, charged for or emailed.
8. Invites are limited to the company's own email domain, and each domain can hold only one company.
9. Live mode does not exist in this test. Every connector runs in test mode and refuses to switch to live.
10. Staff can work inside every customer's account through audited database rules, while customer data stays separated in the database.
11. Supabase Auth is the managed login provider for this build. The production provider is still open (section 7).
12. Payment links are test-mode placeholders, because no payment provider is chosen.
