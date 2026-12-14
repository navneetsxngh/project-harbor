# AI review

Times Claude gave us something wrong or risky: what it was, how we noticed, and what we did.

## 1. "502 duplicate pairs have a blank email" (planning, seed data)

**What Claude said.** While analysing `seed_people.csv` for planning, Claude reported that in 502 duplicate pairs one row had an email and the other was blank, and that the newest row was always the one with the email. That claim would have shaped the merge rule ("prefer the row with an email").

**What was wrong.** Its script compared emails as exact strings. In those 502 pairs the two rows have the same email, but one copy is in capitals (all 1,867 emails with capitals come from `vendor_b`). No pair has exactly one blank email. Checked again on the file: 1,121 pairs, 0 with one blank email, 502 that differ only in letter case, 0 with really different emails, 139 with no email on either row.

**How we noticed.** The review session read the claim against the data and pushed back: none of the pairs had a blank email; it was the same email with one copy in capitals. It asked for the script to be rerun with lower-case comparison.

**What we did.** The script was rerun comparing emails in lower case, and DECISIONS.md was corrected: emails are stored in lower case and compared without regard to case, and the 139 pairs with no email are recorded separately. Lesson: when Claude reports a count from data, check what it actually compared before building a rule on it.

## 2. "Use http://127.0.0.1:3000" (step 2, sign-up and sign-in)

**What Claude said.** After building step 2, Claude said every check passed and told us to try the app at `http://127.0.0.1:3000`, the address it also wrote into README.md.

**What was wrong.** Next.js 16's dev server only trusts `localhost` and blocks its development scripts for other hostnames. On `127.0.0.1` the pages rendered but never became interactive, so the sign-in and sign-up forms did not work. Worse, a form that is not interactive submits like plain HTML, so it could put the typed password into the URL. Claude had not opened the app in a browser: the browser extension was not connected, so it checked pages over HTTP only (status codes and server HTML), which cannot see scripts being blocked. Its report did say the forms had not been clicked through in a browser, but it still told us which address to use, and put it in the README, as if that address had been checked. Fixing it also uncovered a second bug: the email confirmation link always redirected to `localhost`, so a sign-up started on `127.0.0.1` lost its session.

**How we noticed.** The review session tried the login screens in a real browser on the address Claude gave, and the forms did nothing.

**What we did.**
- Allowed `127.0.0.1` in the Next.js dev config, so both addresses work.
- Made the confirmation redirect stay on the address the browser used.
- Changed the sign-in and sign-up forms so a password can never reach a URL: the fields have no `name`, the form posts, and the button stays disabled until the page is interactive.
- Switched the README to `localhost`.
- Added a Playwright test in a real browser. It runs sign-up and confirmation on both addresses, and it checks that a password stays out of the URL when JavaScript is off.
- Lesson: "the pages return 200" is not "the forms work". A UI change is not done until it has been used in a real browser, and when that check cannot run, the report must say so plainly.

## 3. "Step 6 is done, every test passes" (step 6, campaigns)

**What Claude said.** Claude reported step 6 done with every test passing, including a test of two people sending the same campaign at once, each clicking twice.

**What was wrong.** The function that hands emails to a sender, `claim_campaign_emails`, did not keep its limit. It updated `where id in (select ... limit n for update skip locked)`. When Postgres picks a nested-loop plan, it runs that subquery again for each row. Rows the same statement has already taken are skipped by `skip locked`, so each run returns the next n rows. One call with a limit of 3 took all 19 emails in the campaign. Claude's tests did not catch it because they ran with the normal plan, where the subquery runs once, and they only checked that each email was sent once, not that each claim stayed within its limit. Whether the bug shows depends on the plan Postgres chooses, so it could have appeared later with more data, without any code change.

**What could have gone wrong.** The limit is what keeps sending in small batches. Without it, one sender takes the whole campaign. If that sender is cut off before it confirms, every email it took is marked Failed after 5 minutes and never sent again (we chose "at most once" over "always delivered"), so a whole campaign could be lost instead of 3 emails. A live email provider with a rate limit would also have been sent everything at once.

**What did not go wrong.** Nobody got two emails. Each email was still claimed once, with its own one-time token, so the "nobody gets the same campaign twice" rule held. Only the limit failed.

**How we noticed.** The review session did not accept "all tests pass". It ran several senders at once against one campaign, with a limit of 3 each, and the first one came back with all 19 emails.

**What we did.**
- The function now picks and locks at most n ids first, keeps them, and then updates only those rows (migration `20261214090000_claim_lock_first.sql`).
- A new pgTAP test, `12_claim_limit.test.sql`, turns off the other join methods to force the nested-loop plan. It failed on the old function (19 claimed) and passes on the new one: a sender with a limit of 3 gets exactly 3, the next sender gets 3 different ones, a large limit takes only the 13 left, and every email has its own token. It also checks the normal plan.
- The staff alert claim built in step 7 uses the same "pick and lock first" shape.
- Lesson: a test that passes is only as good as what it checks. For anything that runs at the same time, test the limits as well as the "only once" rule, and test the plan that breaks it, not only the one Postgres happens to pick today.
