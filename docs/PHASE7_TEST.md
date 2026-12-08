# Phase 7 test report — Resend webhooks, suppression and auto-pause

Tested 2026-12-08 against the live Supabase project: the real `resend-webhook` function, sent signed
events exactly as Resend sends them (Svix signature).
Scope: signature check, replay protection, event per email, status updates, duplicate events,
bounces and complaints added to the suppression list, campaign auto-pause, client separation.

## Setup

Two throw-away clients (X with its own webhook signing secret, Y without), one running dry-run
campaign for X with 40 emails marked as sent, and one sent email of client Y. Everything was deleted
afterwards (0 test clients, suppressions and emails left; the existing client was not touched).

## 1. Security (live)

| Check | Result |
|---|---|
| Event signed with a wrong secret (forged) | ✅ refused (401) |
| Body changed after signing | ✅ refused (401) |
| Timestamp 10 minutes old (replayed event) | ✅ refused (401) |
| Client without a signing secret | ✅ refused (401 "no webhook secret"), nothing stored |
| Event for **client Y's email** sent to client X's webhook address | ✅ ignored, Y's email unchanged |
| Unknown event type (`email.scheduled`) | ✅ accepted and ignored |

## 2. Events and status (live)

| Check | Result |
|---|---|
| Delivered → email "delivered", delivery time stored | ✅ |
| Same event again (Resend retries) | ✅ recognised as duplicate, stored once |
| Opened → open time stored | ✅ |
| Hard bounce (permanent) → email "bounced", address on the suppression list (reason bounce) | ✅ |
| Soft bounce (temporary, e.g. mailbox full) → email stays "sent", **not** suppressed, not counted as bounce | ❌ → **fixed**, ✅ live |
| Complaint → email "complained", address on the suppression list (reason complaint) | ✅ |
| "Delivered" arriving after a complaint does not move the status back | ✅ |
| Every event kept per email (history: delivered, opened, bounced, bounced, complained, delivered, complained) | ✅ |

**Fix — soft bounces:** a temporary bounce (mailbox full, server busy) was handled like a permanent
one for the email's status, so it was counted in the campaign's bounce rate and could pause a
campaign for no real reason. Only permanent bounces now change the status and count; a soft bounce is
still recorded in the email's history. (A soft bounce never put the address on the suppression list —
that part was already correct.)

## 3. Auto-pause (live)

| Check | Result |
|---|---|
| 1 complaint in 40 sent = 2.5 % (limit 0.3 %) → campaign paused, reason stored ("complaint_rate: 2.5 % (1/40)") | ✅ |
| Second complaint while already paused → no second pause, reason unchanged | ✅ |
| Under 20 sent emails: never paused on rates (too few to judge) | ✅ (unit test) |
| Bounce rate over limit → paused with "bounce_rate" reason | ✅ (unit test) |

## 4. Automated checks

TypeScript build, lint, 139 unit tests (15 files), production build, secret scan, Deno type check of
the webhook function: all pass. The fixed function is deployed.
