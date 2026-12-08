# Phase 9 test report — reply tracking (Resend inbound)

Tested 2026-12-08: the real reply handler (`resend-webhook/inbound.ts`) run against the live database,
with Resend's API simulated (no real client Resend account exists yet); the deployed function for routing;
the app screens (Supabase mode, signed in).
Scope: matching replies to emails, automatic replies, stopping further emails, forwarding to the client's
mailbox, duplicates, loops, client separation, dashboard / campaign / lead screens, domain settings.

## Setup

Two throw-away clients. Client X: sending domain with "Track replies" on, Reply-To `sales@…`, three leads,
campaign "Herbst" (one email to each lead) and campaign "Follow-up" with all three leads still queued.
Client Y: one email. Everything was deleted afterwards (only the existing client is left).

## 1. Reply handling (live database)

| # | Case | Result |
|---|---|---|
| 1 | Real reply to email 1 via its unique reply address | ✅ matched to the email; quoted original cut from the snippet; lead's queued follow-up stopped ("Lead has replied"); forwarded to `sales@…` with the lead as Reply-To and "Hans Eins via Test X" as sender |
| 2 | Same email again (Resend retry) | ✅ duplicate, stored and forwarded only once |
| 3 | Out-of-office from lead 2 (`Auto-Submitted` header) | ✅ stored as "automatic", **follow-up not stopped**, forwarded as "[Auto] …" |
| 4 | Lead 3 writes a new email to the normal address (no reply address, other capitalisation) | ✅ matched by sender, follow-up stopped, HTML turned into text ("Was kostet VSG?") |
| 5 | Reply address of **client Y's** email arriving at client X | ✅ not matched to Y's email, Y unchanged; stored as "not matched" and forwarded |
| 6 | Forged reply address (wrong signature) | ✅ not matched |
| 7 | Mail from the client's own sending domain (e.g. bounce of a forward) | ✅ ignored, no loop |
| 8 | Reply with an attachment | ✅ original email attached as `original.eml` |
| 9 | Resend API fails while fetching the reply | ✅ nothing stored, function answers with an error so Resend retries later |
| 10 | Forward address on the sending domain itself | ✅ not forwarded ("forward_loop" shown), reply still stored and lead stopped |
| 11 | Deployed function: reply for a client without Resend key | ✅ 503, Resend retries |
| 12 | Deployed function: delivery event of a forwarded reply | ✅ ignored (not counted as a campaign email) |

Per email: "replied" / "automatic reply" events, reply time set once (first real reply), Y's data untouched.

## 2. App screens (browser)

| Check | Result |
|---|---|
| Dashboard: replies tile and column 100 % (3 of 3), latest replies list with company, campaign, subject, text, "automatic" chip, "not matched to an email", "not forwarded: forward_loop" | ✅ |
| Campaign page: "Replied · 100 %", "Replied" chip on each recipient | ✅ |
| Follow-up campaign: the 3 queued recipients skipped with "Lead has replied" | ✅ |
| Lead history: automatic reply and real reply with their text, in time order | ✅ |
| Domain settings: "Track replies" switch, setup note, forward address; an address on the sending domain is refused ("would loop") | ✅ |
| Webhook setup steps list `email.received` when a domain tracks replies | ❌ → **fixed** |
| Lead history count "1 emails" | ❌ → **fixed** ("1 email" / "1 E-Mail") |

**Fix — webhook setup steps:** the list of events to tick in Resend did not include `email.received`, so a
client following the steps on the client page would never receive replies (the note was only in the
domain dialog). It is now listed as soon as one of the client's domains tracks replies.

## 3. Automated checks

TypeScript build, lint, 139 unit tests (15 files, incl. reply address signing, auto-reply detection in
DE/EN/FR/IT, snippet, forward), production build, secret scan, Deno type check: all pass.

**Before going live with a real client:** add the MX record from Resend (Domains → domain → Receiving) on
the sending subdomain, tick `email.received` on the webhook, switch on "Track replies" on the domain, then
send one test email and answer it from a normal mailbox.
