# Phase 6 test report — campaigns and the send queue

Tested 2026-12-08 against the live Supabase project (database rules, the real `send-queue` function in
dry-run mode) and the app (local preview).
Scope: campaign builder (variants, domains, lead selection, dry run, preview, finish date), start /
pause / resume / cancel, the queue (sending window, daily limit per domain, cap per recipient domain,
spacing, suppression and "never twice" checked right before each email, variant rotation).

The 200-leads-at-30-per-day acceptance run (see ACCEPTANCE_CHECK.md) already showed: exactly 30 a day,
no suppressed address ever sent, already contacted and incomplete leads skipped. This test covers the rest.

## 1. Rights and status changes (live, one transaction, rolled back)

| Check | Result |
|---|---|
| Viewer creates or starts a campaign | ✅ blocked ("not allowed") |
| Create a campaign that is already "running" (skipping the start checks) | ✅ blocked |
| Start a campaign without recipients | ✅ blocked ("no recipients to send to") |
| Same address twice in one campaign / address with capitals | ✅ blocked |
| Recipient pointing at **another client's lead or template** | ❌ → **fixed** (now blocked) |
| After start: edit the campaign (e.g. switch dry run off), add recipients, mark recipients as sent, delete it | ✅ all blocked (0 rows) |
| App calls the sender's internal functions (claim next recipient) | ✅ blocked (server only) |
| Pause → paused; pause again → refused; resume → running | ✅ |
| Force "completed" | ✅ refused |
| Cancel → every queued recipient becomes "cancelled"; resume after cancel refused; delete allowed | ✅ |

## 2. Live dry run through the real send queue

Three throw-away clients, dry run (no email handed to Resend), the real `send-queue` function started
by the minute timer; everything deleted afterwards (only the existing client is left).

- Client A: window open all day, at most **2 emails per recipient domain per day**, 5 s spacing,
  variants A/B. 12 leads: 6 at the same company domain (`samecorp`), 6 at their own domains.
  Its campaign also listed **client B's sending domain** by mistake, and its queue contained a
  recipient pointing at **client B's lead** with an outside address.
- Client C: window 00:00–00:05 (closed at test time), 1 lead.

| Check | Result |
|---|---|
| Same company domain: exactly 2 sent today, the other 4 stay queued for tomorrow | ✅ |
| Other leads all sent (6) | ✅ |
| Nothing sent from client B's domain (0); all from A's own domain | ❌ before → **fixed**, ✅ live |
| Recipient pointing at B's lead: skipped, B's data never rendered or sent | ❌ before → **fixed**, ✅ live |
| Variant split 4 A / 4 B, subjects alternate ("Hallo …" / "Guten Tag …") | ✅ |
| Gap between sends exactly the configured 5 s | ✅ |
| Dry run: every email "simulated", none handed to Resend | ✅ |
| Client C with closed window: nothing sent, campaign stays running (not paused) | ✅ |
| Campaign A stays "running" while recipients wait for tomorrow | ✅ |

**Fix — campaigns stay inside their client:** a campaign stores its sending domains and each recipient
its lead as plain ids. The send queue loaded both by id only, so a wrong id (another client's domain or
lead) would have been used: emails sent from another client's domain, or another client's lead data put
into an email. Ids are random and cannot be guessed, but this must not depend on luck: the queue now
uses only domains and leads of the campaign's own client, and the database refuses a recipient that
points at another client's lead or template (migration `20261208000011_outreach_recipient_scope.sql`).

## 3. Queue rules (code)

| Check | Result |
|---|---|
| Sending window in summer and winter time (08:00 = 06:00 / 07:00 UTC), end time exclusive, weekend skipped | ✅ |
| Start of "today" for the daily limit on the two days the clocks change | ❌ → **fixed** |
| Random spacing between min and max, never under 5 s; a short window caps a domain by spacing | ✅ (unit tests) |
| 200 leads at 30/day on one domain take 7 weekdays | ✅ (unit test) |
| Variants rotate over sendable leads only; skips listed with their reason | ✅ (unit test) |

**Fix — daily limit on clock-change days:** local midnight was worked out with the time offset of the
current moment, not of midnight. On 28 March (summer time starts) "today" began an hour early, on
25 October (summer time ends) an hour late — sends right after midnight on that Sunday would not have
counted towards the day's limit. Midnight is now calculated with the offset that applied at midnight.
Unit test added.

## 4. Campaign builder (browser)

| Check | Result |
|---|---|
| Templates offered as variants A, B …; sending domain with its daily limit | ✅ |
| Dry-run switch with explanation | ✅ |
| Preview: will be sent / skipped, per day, sending days, expected finish date | ✅ |
| 6 leads (1 without email, 1 on the suppression list entered as `STOP@Blocked.example`): 4 sent, 2 skipped with reasons, split A 2 / B 2 | ✅ |
| Untick a lead: 5 of 6 selected, 3 sent, split A 2 / B 1 | ✅ |
| "Suppression list and earlier contacts are checked again right before each email" shown | ✅ |
| Missing name blocks start ("Give the campaign a name") | ✅ |

## 5. Automated checks

TypeScript build, lint, 139 unit tests (15 files), production build, Deno type check of all functions: all pass.
