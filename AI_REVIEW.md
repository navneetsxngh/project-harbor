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
