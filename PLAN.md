# Plan: Project Harbor

## Goal

A small product that really works: every Must feature, with a test for every section 6 rule, in 20 hours including the change request.

## Stack

Next.js and TypeScript with local Supabase (PostgreSQL, Auth and a local mail catcher) in Docker, started with `npm run up`. Row-level security based on the signed login token keeps customers apart even if the app has a bug. Tests use pgTAP, Vitest and one Playwright path.

## Build order (riskiest first)

Status on 14 December 2026: steps 0 to 8 and 10 are done. Step 9 (the change request) and step 11 (the video) are not done yet. See STATUS.md for each feature.

| # | Step | Done when | Hours | Status |
|---|---|---|---|---|
| 0 | Planning and documents | Documents committed, no app code | 1.5 | Done |
| 1 | Schema, customer separation, activity log, `service_role` rule | Tests prove that one customer cannot read or change another's data, even in the database directly, and that the log cannot be edited or deleted | 1.0 | Done |
| 2 | Sign-up, sign-in and roles | Free domains refused, one company per domain, invites only on the company domain, staff created only by a Staff admin, roles checked on the server | 2.0 | Done |
| 2b | UI design in pen.dev | The look, the basic parts and the key screens are designed in `design/harbor.pen` and approved before more screens are built. The 2 hours come from step 1, which finished early | 2.0 | Done |
| 3 | Seed loader and search | Duplicates merged, people without email hidden, CFO and COO synonyms, no mobile numbers, under 2 seconds | 1.5 | Done |
| 4 | Opening contacts, daily cap, usage | One record per company and person ever, the cap holds under parallel requests, usage matches the opens | 2.0 | Done |
| 5 | Plan and charges | Plan active once the $900 charge is paid, drafts hidden from customers, prices from the database | 1.0 | Done |
| 6 | Campaigns | Do-not-contact people show as Blocked and are never opened, charged for or emailed; nobody gets a campaign twice; a campaign that would pass the cap opens nobody | 2.0 | Done |
| 7 | Requests and the staff alert connector | Form to Done visible to both sides, internal notes hidden, staff alerted in test mode | 1.5 | Done |
| 8 | Staff console | Overview, customer workspaces, admin-only settings, live mode refused with the reason | 1.5 | Done |
| 9 | Change request (held back) | Handled as described below | 2.5 | Not done |
| 10 | README, STATUS, AI_REVIEW, clean-machine run | `npm run up` works from a fresh clone and STATUS.md is honest | 1.0 | Done |
| 11 | Video | Under 8 minutes | 0.5 | Not done |
| | **Total** | | **20.0** | |

The activity log is built in step 1, and each later step logs its own actions and tests them.

## After all Musts work

In this order: F6 Jobs, F9 Reports, F10 Referrals, F11 Public API. There are no spare hours, so these happen only if earlier steps finish early. STATUS.md marks the rest "not built". F6 Jobs was built on 14 December, before step 9, because I asked for it then; its choices are in DECISIONS.md.

## What we leave out

- **Live connectors.** Nothing real may leave the machine. Every connector runs in test mode and refuses to switch to live.
- **A real payment provider.** It is undecided and would cost money, so payment links are test placeholders.
- **Automatic invoicing.** Staff issue charges by hand.
- **Mobile numbers** (rule 6.5) and **real unsubscribe handling.**
- **Polish beyond the approved design.** The look is designed once in pen.dev (step 2b), and each later step builds its screens to that design. There are no separate polish passes.

## If we fall behind

We cut staff console polish first, then the end-to-end tests down to one path. We never cut the section 6 tests, the staff alert connector or the change request hours. If a step runs more than 50% over, we stop and decide what to cut.

## Risks

1. **Separation leaking through Supabase's automatic API.** Table access is locked down, and tests try direct access as every role.
2. **The `service_role` key skips every separation rule.** It is not used anywhere. Invites and staff accounts are database rows created by the signed-in user, and the seed scripts use the local database URL. `npm run up` does not write the key to `.env.local`, and a test fails if any code reads it. If a later step needs it, only creating or inviting users may use it, on the server.
3. **Parallel requests passing the daily cap.** The check and the open run in one locked transaction. A test sends 60 opens at once from two companies when 5 opens are left under the cap, and exactly 5 go through. Another sends 20 opens of the same person at once, and exactly 1 record is made.
4. **Usage drifting from the real opens.** Usage counts from the same table the opens are written to.
5. **A retry sending twice.** Recipients are unique per campaign and claimed before sending.
6. **A slow first start or Docker trouble on Windows.** The README covers WSL2 and the wait.
7. **The change request landing mid-step.** We finish the step to a clean commit first.
8. **No spare hours.** We track hours per step and use the cut list early.

## How I work with Claude

- **I make the decisions.** Claude suggests options, and my choice goes into DECISIONS.md before any code is written.
- **A review session** keeps the plan, writes each step's prompt with me, and checks the build session's code and test results. It does not write app code.
- **A fresh build session for each step,** starting from CLAUDE.md and a short prompt: the scope, the rules that apply, the tests to write first and what "done" means. In practice, steps 5 to 8 were done two to a session.
- **Tests first** for every section 6 rule. The build session runs the tests and shows the output. Nothing is done until they pass.
- **Small commits.** I approve each commit after the review session has checked it.
- **What really happened from step 5 on.** The plan above was not followed exactly. From step 5, the build session committed and pushed each piece once its tests passed, and the review came after the push. Problems the review found were fixed in later commits (for example the campaign claim limit and the Confirm button in step 6). The build session also made some smaller choices itself, such as "new customers" meaning the last 7 days, the request limits (1 to 100 people, 5,000 characters of notes) and allowing request statuses to be skipped. It wrote each one in DECISIONS.md, but I did not choose them before the code was written.
- **A written record.** Mistakes go into AI_REVIEW.md, hand changes into HAND_EDITS.md, and every session is exported unedited to `/claude-sessions`.
- **The change request** goes to the review session first, to work out its effect on the schema, tests and hours, and PLAN.md and DECISIONS.md are updated before building.
