# Build Test: Recruiting Platform ("Project Harbor")

**Role:** AI Automation Engineer
**Time:** 5 days from when you receive this. We expect 15 to 20 hours of real work.
**Final step:** a 60-minute review call with screen share.

Everything here is made up for this test: the product name, the prices, the people and the companies. Use only the seed file we give you. Do not use any real personal data.

---

## 1. What this test is

Our main product is a recruiting platform. Most of your work in this role will be on it, and almost all of it is built by directing Claude Code. So this test is the job in small: you get a scope of work the way a product owner really writes one, and you build the product with Claude.

**We are not testing whether Claude can write code. It can.** We are testing you:

- how you plan before you build;
- how you direct Claude: what you tell it, in what order, and how you check what it gives back;
- what you do when the scope is unclear, too big, or wrong;
- whether what you deliver really works when we test it in ways you did not expect.

This scope is larger than the time you have. That is on purpose. Deciding what to build, in what order, and what to leave out is part of the test. A small product that really works beats a large one that only looks finished.

---

## 2. Rules of the test

1. **Build with Claude Code.** Every change to the code goes through Claude. If you edit something by hand, note it in `HAND_EDITS.md` with the reason. This is so your sessions show us the whole story.
2. **Keep every Claude session.** Export all of them, complete and unedited, into `/claude-sessions`. Missing or trimmed sessions lose most of the marks in section 9B.
3. **Plan first.** Your first commit contains `PLAN.md` and no application code. See section 8.
4. **Commit often.** Small commits with clear messages. We read the history.
5. **No paid services and no free trials.** Nothing in this test may cost money or need a credit card.
6. **Nothing real leaves your machine.** No real email, text message, job post or payment. Section 6 explains how to handle features that would normally do this.
7. **Questions.** You may send us one message with questions in the first 24 hours, as a reply to the message this document came in. We answer once, within 12 hours. After that, decide for yourself and write the decision down.
8. **A change request will arrive during the test.** Handle it the way you would at work.

---

## 3. The product

A subscription platform for companies that need to hire. A customer signs up, searches a database of people ("I need a CFO in Dallas"), opens the contact details of the people they want, and reaches out to them. Customers who do not want to do this themselves send us a done-for-you request and our staff do the work for them inside the platform.

There are two sides:

- **The customer app:** used by the companies that pay us.
- **The staff console:** used by our own team to serve every customer.

### Roles

| Side | Role | Can do |
|---|---|---|
| Customer | Owner | Everything for their company, including billing and inviting people |
| Customer | Admin | Everything except changing the plan |
| Customer | Recruiter | Search, open contacts, campaigns, requests |
| Customer | Hiring manager | See requests and jobs for their company. No search, no billing |
| Staff | Staff admin | Everything, including settings, caps and staff accounts |
| Staff | Operator | Work on customer requests, jobs and campaigns. No settings |

---

## 4. Features

**Must** = required. **Should** = build it if the Musts are solid. **Could** = only if you have time left.

### F1. Sign-up and sign-in (Must)
- Anyone can sign up with an email address and a password and create a company.
- Sign-up is for business email addresses only. Free mailbox domains (gmail.com, outlook.com, yahoo.com and similar) are refused.
- The Owner can invite colleagues by email and give each one a role.
- Staff accounts are created by a Staff admin only. A customer can never become staff by signing up.

*Success: a new customer goes from sign-up to their first search without help.*

### F2. Done-for-you requests (Must)
- A customer fills in a request: role to hire, location, how many people, notes.
- The request appears in the staff queue. An Operator assigns it to themselves and changes its status (New, In progress, Waiting on customer, Done).
- Customer and staff exchange messages on the request. Staff can also write internal notes that the customer never sees.
- Staff are alerted when a new request arrives.

*Success: a request goes from the customer's form to "Done" with every step visible to both sides.*

### F3. People search (Must)
- Load the seed file `seed_people.csv` into the database. It comes from two vendors.
- The customer searches by job title, city and state. Results show name, title, company and location. Contact details stay hidden until opened.
- Searching for a short form finds the long form and the other way round: "CFO" finds "Chief Financial Officer".
- Opening a person ("Show contact") reveals their email address, direct dial and mobile number.
- Each time a contact is opened, it counts as one record against the company's plan (see section 5).
- A person who is in the file more than once is shown once.
- A person with no email address is not shown in search at all.
- Search results come back in under 2 seconds.

*Success: a search returns the right people, once each, and the customer can open the ones they want.*

### F4. Plans and billing (Must)
- One plan, see section 5. A company with no active plan can search but cannot open contacts.
- A usage page shows records used this month, records left, and extra charges so far.
- Staff can create a charge for a customer with a payment link, and mark it paid or void. Customers see only charges that have been issued to them.

*Success: the usage page always matches what the customer actually opened.*

### F5. Outreach campaigns (Must)
- From search results, the customer selects people and adds them to a campaign.
- The customer writes an email and sends the campaign to everyone in it.
- Each recipient shows a status (Queued, Sent, Failed, Blocked) and, when blocked, the reason.
- Nobody is ever sent the same campaign email twice.

*Success: a campaign goes out to the right people and the customer can see what happened to each one.*

### F6. Jobs (Should)
- A customer or an Operator creates a job (title, location, pay range, description).
- The job is published to LinkedIn and the job page shows it as live.

### F7. Staff console (Must)
- Overview: open requests, new customers, records opened today against the daily cap.
- Customers: a list of every customer, and a workspace per customer showing their requests, jobs, campaigns, usage and charges.
- Staff can see and work inside every customer's account.
- Settings (Staff admin only): the daily cap in section 5, and test mode or live mode for each connector in section 6.

### F8. Activity log (Must)
- Every important action is recorded: who did it, for which company, what, and when.
- When staff act inside a customer's account, the customer can see that it was staff and who.
- The log can never be edited or deleted from the app.

### F9. Reports (Could)
- Requests by status, records opened per week, campaign results.

### F10. Referrals (Could)
- A customer refers other companies and earns a reward.

### F11. Public API (Could)
- REST endpoints for jobs, people and campaigns, with API keys per customer.

---

## 5. Plan and money rules

| Item | Rule |
|---|---|
| Plan price | $900 a month per company, unlimited users |
| Included | 50 records a month |
| Extra records | $2 each, after the first 50 |
| What a "record" is | One person whose contact details the company has opened. It is counted once per company, ever. Opening the same person again, by anyone in the company, in any month, is free |
| Daily cap | Opening contacts costs us money. Across all customers together, no more than 200 new contacts may be opened in one day. At the cap, opening stops for everyone, the customer sees a clear message, and staff are alerted |

---

## 6. Rules that apply to everything

1. **Customer data is separated in the database itself.** One customer must never be able to see another customer's data, even if there is a bug in the application code. Automated tests must prove this.
2. **Permissions are checked on the server.** Hiding a button is not a permission check.
3. **We never store passwords ourselves.** Sign-in goes through a managed login provider.
4. **Connectors.** Anything that talks to an outside system (email sending, job boards, payments, staff alerts) sits behind its own connector with two modes: test and live. In this test everything runs in test mode. Test mode must be obvious on screen, and it must never claim that something real happened.
5. **Mobile numbers are never shown to customers.** They stay hidden until our lawyers sign off.
6. **Do-not-contact.** A person marked `on_dnc` in the seed file must never receive outreach.
7. **One company per business email domain.** Two companies cannot share a domain.
8. **No secrets in the repository.**
9. **Tech:** TypeScript and PostgreSQL are required. Everything else is your choice. The whole thing must start on a clean machine with one documented command, with seed data and test accounts for every role.

---

## 7. Open decisions

These are not decided yet on our side. Do not wait for us.

- Which managed login provider we will use in production.
- Which payment provider.
- The reward amount for referrals.
- Which reports matter most.

---

## 8. What to deliver

One private GitHub repository. When you submit, send us the link and we will tell you who to give access to.

| File or folder | What it is |
|---|---|
| `PLAN.md` | Written **before any code**, in your first commit. What you will build and in what order, what you will not build and why, the risks you see, and how you plan to use Claude (how you split the work, what you will tell it up front, how you will check it). Maximum two pages |
| `QUESTIONS.md` | The questions you sent us, if any, and our answers |
| `DECISIONS.md` | Every place where the scope was unclear, contradicted itself, or could not be done as written: what you decided and why. Keep adding to it as you go |
| `CLAUDE.md` (and any other instruction files) | The standing instructions you gave Claude for this project |
| `/claude-sessions` | Every Claude session, exported, complete and unedited |
| `HAND_EDITS.md` | Anything you changed without Claude, and why |
| `STATUS.md` | An honest table: every feature F1 to F11, and for each one "works and tested", "works, not tested", "partly", "test mode only" or "not built" |
| `AI_REVIEW.md` | Three specific times Claude gave you something wrong or risky: what it was, how you noticed, what you did |
| `README.md` | How to start it with one command, and the test accounts |
| The product | Code, tests, seed loader |
| Video | One recording, maximum 8 minutes, your own voice: the product working, then one thing that does not work yet |

---

## 9. How we judge it (100 points)

| | What we look at | Points |
|---|---|---|
| **A. Strategy** | Is the plan realistic for the time? Did you build the riskiest and most important things first? Did you say clearly what you cut? Were your questions the right ones? | 20 |
| **B. Directing Claude** | From your sessions: did you give Claude the context and rules it needed? Did you work in small steps? Did you make it prove things with tests instead of accepting "done"? Did you catch its mistakes? Did you stay in control when it went the wrong way? | 25 |
| **C. Judgement on the scope** | Did you find the places where this document is unclear, contradicts itself or asks for something that should not be built as written? Are your decisions sensible and written down? Is your `STATUS.md` honest? | 15 |
| **D. Does it really work** | In the review call we test the product ourselves with checks you have not seen. Each check passes or fails. We test behaviour, not screens | 25 |
| **E. Change request and live build** | How you handled the change request, and a 20-minute live task in the call where you direct Claude while we watch | 15 |

Things that cost marks quickly:

- a feature that looks finished on screen but is not real;
- `STATUS.md` saying something works when it does not;
- no tests for the rules in section 6;
- one huge instruction to Claude ("build all of this") followed by fixing whatever came out;
- missing sessions.

---

## 10. Timeline

| When | What |
|---|---|
| Hour 0 | You receive this document and the seed file |
| First 24 hours | Your one message of questions (optional) |
| About hour 48 | We send a change request |
| Day 5 | You submit the repository link and the video |
| After that | 60-minute review call: we test the product, you explain your decisions, and you do a short live task with Claude |
