# Phase 8 test report — dashboard and lead history

Tested 2026-12-08 in the app (Supabase mode, signed in as the owner) against the live database.
Scope: `/outreach/dashboard` (campaign progress, results of a period, by campaign, by template variant,
clicks per link, filters, refresh), the per-lead history, who can see which numbers.

## Setup

Two throw-away clients: one the signed-in user is a member of, one they are not.
- Campaign "Running": 10 recipients, 4 sent, 2 templates (variants A/B).
- Campaign "Paused": 5 recipients, 2 sent, plus **1005 dry-run emails all with the same creation time**
  (more than one page of 1000 rows).
- Emails: delivered and opened + 2 clicks on "Demo"; delivered + reply + click on "Preise" + unsubscribe;
  hard bounce; spam complaint; sent; failed; one email 40 days old; one test email to the same lead.
- The other client: a delivered email with a click and an unsubscribe.

Everything was deleted afterwards (only the existing client is left).

## 1. Numbers (live, default period = last 30 days)

| Check | Expected | Shown |
|---|---|---|
| Sent (handed to Resend) | 5 | ✅ 5 |
| Delivered / bounced / spam / unsubscribed / replied | 60 % / 20 % / 20.00 % / 20 % / 20 % | ✅ |
| Emails with a click / total clicks / opens (indicator) | 2 (40 %) / 3 / 1 | ✅ |
| Failed shown apart | 1 | ✅ |
| Dry-run emails not counted, shown apart (over 1000 rows) | 1005 | ✅ |
| 40-day-old email and test emails left out | — | ✅ |
| By campaign: Running 5 sent; Paused 0 sent · 1005 simulated | — | ✅ |
| By variant: A 2 sent (100 % delivered, 100 % clicked); B 3 sent (33.3 % each bounce/spam/delivered) | — | ✅ |
| Clicks per link: Demo 2 total / 1 unique, Preise 1 / 1 | — | ✅ |
| **Other client's email, click and unsubscribe** never shown (database rules) | — | ✅ |

## 2. Campaign progress and filters (live)

| Check | Result |
|---|---|
| Running: "4 of 10 sent · 40 %", expected finish date, progress bar | ✅ |
| Paused: "2 of 5 sent · 40 % · 3 still queued" | ✅ |
| Campaign filter "Paused": only that campaign, 0 sent, 1005 simulated, no clicks | ✅ |
| Period = today only: 2 sent (spam + sent), 1 failed, older emails and their clicks left out | ✅ |
| "Updated …" time and 3-minute refresh note; no errors in the browser console | ✅ |
| App can only read these tables (no insert/update/delete rules for users) | ✅ |

## 3. Lead history (live)

| Check | Result |
|---|---|
| Lists every email to the lead, test email included ("2 emails") | ✅ |
| Prepared, handed to Resend, delivered, each link click with its URL, in time order, campaign named | ✅ |

## 4. Fixes (code review)

- **Outdated numbers after a quick filter change:** when a filter changed while the previous load was
  still running, a slower earlier answer could arrive last and show the numbers of the old filter.
  Now only the newest request may update the screen.
- **Paging over 1000 emails:** pages of 1000 were sorted by time only; rows with exactly the same time
  could move between pages, so an email might be counted twice or missed. A unique second sort key
  (id) is added for emails, clicks and unsubscribes (the live test with 1005 equal times gives 1005).

## 5. Automated checks

TypeScript build, lint, 139 unit tests (15 files), production build, secret scan: all pass.
