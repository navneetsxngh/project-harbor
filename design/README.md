# Harbor design

The approved designs are in `harbor.pen` (pen.dev). This file holds everything needed to build from them without opening that file.

**Direction:** a serious work tool, not a landing page. Easy to scan, dense where there is data, one main action per screen, readable contrast, and it works on a phone.

## Colours

Use the token names in code (CSS custom properties). Never put raw hex values in components.

| Token | Hex | Use |
|---|---|---|
| `--bg` | `#F1F4F5` | Page background (cool harbour grey) |
| `--surface` | `#FFFFFF` | Panels, tables, inputs |
| `--surface-sunken` | `#F6F8F9` | Table headers, staff messages, code-like boxes |
| `--ink` | `#0F2530` | Text, headings, the left rail and phone top bar |
| `--text-2` | `#4B626C` | Secondary text (about 6.4:1 on white, 5.9:1 on `--bg`) |
| `--border` | `#D5DEE2` | Dividers, panel borders |
| `--border-strong` | `#A9BAC1` | Input and secondary button borders |
| `--accent` | `#0B5D6B` | Main buttons, links, focus ring (white text on it is 7.4:1) |
| `--accent-hover` | `#07444F` | Main button hover; text on `--accent-wash` |
| `--accent-wash` | `#E1EEF0` | Role badges, focus halo |
| `--signal` | `#F4C430` | **Test mode only:** the banner, the active nav marker, the records bar |
| `--danger` | `#B42318` | Errors, Blocked, Failed, Do not contact, destructive buttons |
| `--danger-wash` | `#FDECEA` | Error and Do-not-contact backgrounds |
| `--success` | `#1E6B3D` | Opened, Paid, Done, confirmations |
| `--success-wash` | `#E4F2EA` | Success backgrounds |
| `--warn` | `#8A5A00` | Waiting on customer, Issued, limits |
| `--warn-wash` | `#FFF4D6` | Warning and internal-note backgrounds |

On the dark rail and top bar, text is `#FFFFFF` (active) or `#D3E0E5` (normal), and muted text is `#B9CCD3`. The active rail item has a `#FFFFFF1A` fill. Borders on dark surfaces are `#FFFFFF33`.

## Type

| Role | Font | Size / weight |
|---|---|---|
| Page title (h1) | Bricolage Grotesque | 28 / 700 (24 on phones) |
| Section title (h2) | Bricolage Grotesque | 18–20 / 700 |
| Brand ("Harbor") | Bricolage Grotesque | 22 / 800 |
| Body | IBM Plex Sans | 16 / 400, line height 1.5 |
| Table and dense text | IBM Plex Sans | 14 / 400; names 600 |
| Labels | IBM Plex Sans | 13 / 600 |
| Caption | IBM Plex Sans | 12 / 500, never smaller than 12 |
| Data: counts, money, emails, dates | IBM Plex Mono | 13–14 / 500; large figures 28–34 |
| Eyebrow above a title | IBM Plex Mono | 12, letter spacing 0.04em, upper case |

Phone inputs use 16 px text, so iOS does not zoom in.

## Spacing and shape

- A 4-point scale: 4, 8, 12, 16, 20, 24, 28, 32, 40, 48.
- Page padding is 28 × 40 on desktop and 20 × 16 on phones. Panels have 20 px padding (16 on phones), and the gap between panels is 20.
- Controls are 40 px tall on desktop and 44 px on phones; small buttons are 32 px. Every touch target on a phone is at least 44 px.
- Corner radius is 6 on controls and 10 on panels. Badges are fully rounded.
- No shadows. A 1 px border separates surfaces.
- Focus is a visible 3 px `--accent` outline with a 2 px offset.

## Layout

- **Desktop (from 900 px):** the test mode banner across the top, then a dark `--ink` **left rail** 248 px wide.
  - The rail holds the brand, the company name (or "Harbor staff"), the nav items, and at the bottom the signed-in person (initials avatar, name, role) and Sign out.
  - The main column is fluid, up to about 1150 px of content.
- **Phone:** the banner (short text: "TEST MODE · Nothing real is sent."), then a dark **top bar** 56 px tall with the brand and company, and the nav as a row of links under it. Content is one column, and tables turn into cards.
- **Auth pages** (sign in, sign up): a dark side panel of 560 px on desktop, with the brand, a large title and the four sign-up rules (each with a 2 px `--signal` left border). Beside it is a 440 px white card centred in the main area. On phones the side panel sits on top and the card is full width.

## Parts

**Test mode banner.** Sticky at the top of every screen. `--signal` background, `--ink` text, a 2 px `--ink` bottom border, and diagonal `--ink` hazard stripes at both ends. The text is "TEST MODE" in Plex Mono 600 with 1 px letter spacing, then "Nothing real is sent. No email, job post or payment leaves this machine." It is the only loud element on any screen.

**Buttons.** 40 px tall, 16 px side padding, radius 6, label 14/600, optional 16 px icon (lucide) before the label.
- Main: `--accent` fill and white text, `--accent-hover` on hover. One per screen or section.
- Secondary: white fill, `--border-strong` border, `--accent` text.
- Plain: no fill or border, `--accent` text.
- Danger: white fill, `--danger` border and text.
- Disabled: 45% opacity. Busy: the label changes ("Searching…", "Signing in…") and the button is disabled.
- Small: 32 px tall, 12 px padding, 13 px label.

**Fields.** A label above (13/600). The box is 40 px (44 on phones), radius 6, with a 1 px `--border-strong` border, and the text is 14 (16 on phones). A hint goes below (12, `--text-2`).
- Focus: a 2 px `--accent` border.
- Error: a 2 px `--danger` border, and the hint becomes the error message in `--danger`, saying what to do.
- Dropdowns look the same, with a chevron.

**Badges.** Fully rounded, 3 × 8 padding, 12/600 text, optional 12 px icon.

| Tone | Colours | Used for |
|---|---|---|
| Neutral | `--surface-sunken` / `--text-2`, `--border` border | Queued, Draft, Void, No plan |
| Accent | `--accent-wash` / `--accent-hover` | Customer roles, In progress |
| Success | `--success-wash` / `--success` | Opened, Paid, Done, Plan active, Role changed |
| Danger | `--danger-wash` / `--danger` | Do not contact, Blocked, Failed |
| Warn | `--warn-wash` / `--warn` | Waiting on customer, Issued, Test mode (connectors), Internal note |
| Ink | `--ink` / white | Staff roles, the "Harbor staff" label on staff actions |

**Colour never carries meaning alone.** A status badge always has words, and an icon where there is one.

| Status | Badge |
|---|---|
| Queued | Neutral, clock icon |
| Sent | Success, check icon, worded "Sent · test mode, not delivered" |
| Failed | Danger, circle-x icon |
| Blocked | Danger, ban icon, worded "Blocked · Do not contact" |
| In progress | Accent, circle-dot icon |
| Waiting on customer | Warn, hourglass icon |
| Done | Success, check-check icon |

**Panels.** White, 1 px `--border`, radius 10, 20 px padding, with the title in the display font at 18/700. Use a panel only when it groups something real; don't box every element.

**Tables.** The header row is `--surface-sunken`, 12/600 `--text-2`. Rows are 52–56 px with a 1 px bottom border, and names are 600. Actions sit right-aligned as small secondary buttons. On phones, a table becomes stacked cards.

**Notices.**
- Success, error and warn: wash background, a matching icon and title in the tone colour, body text in ink.
- **Test-mode notice:** white, a 1 px `--ink` border with a 6 px `--ink` left border, and a flask icon. Use it whenever something would normally leave the machine: "Saved, not sent", "Test mode: no email was sent", and so on.

**Empty, error and limit states.** An icon, a 16/600 title and a short body saying what to do next, with an optional secondary button. Errors don't apologise and are never vague.

**Role badge in the rail and top bar.** Customer roles use the accent badge; staff roles use the ink badge.

## Content rules (from CLAUDE.md and DECISIONS.md)

- The test mode banner is on every screen. Nothing says something real was sent: emails read "Sent · test mode, not delivered", invites say "No email was sent", and payment links say "Test mode · nothing is charged".
- Mobile numbers are never shown. When there is no direct number, show "No direct number available".
- Do-not-contact people carry the Do not contact badge everywhere. In campaigns they are "Blocked · Do not contact".
- Usage, records left and charges appear only for the Owner and Admins.
- Only show features that exist. No made-up numbers, and no links to pages that are not built.
- Every person and company is made up.

## Screens in harbor.pen

People search (desktop and phone), sign in, sign up, sign up email sent, customer home, team, contact opened (desktop and phone), usage and plan, campaign (desktop and phone), request (desktop and phone), staff overview, customer workspace. Each later step builds its screens to these designs.
