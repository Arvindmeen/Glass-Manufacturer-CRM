# Phase 5 test report — sending via Resend

Tested 2026-12-08 against the live Supabase functions, the deployed app and the local preview.
Scope: provider interface, the email that is actually sent (footer, unsubscribe link and headers,
click tracking), test send, domain check in Resend, click and unsubscribe endpoints, the public
unsubscribe page.

A real email could not be sent yet: no client has a Resend key and a verified sending domain so far.
Everything that does not need them was tested live; the parts that do are listed in section 6.

## 1. The email as it is sent

Same code as the real sending functions.

| Check | Result |
|---|---|
| Footer: company name, postal address (one line per part), website as a link | ✅ |
| Footer missing company or address → sending blocked ("footer_incomplete") | ✅ |
| Unsubscribe link in HTML and plain text ("Abmelden / Unsubscribe") | ✅ |
| `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click` headers (Gmail / Yahoo bulk-sender rules) | ✅ |
| Links in the HTML go through click tracking; `mailto:` links, footer website and unsubscribe link do not | ✅ |
| Click tracking switched off for a client → original links | ✅ |
| Plain-text part keeps the original links (clicks there are not counted) | ✅ by design |
| Bare URL followed by a full stop: the dot is not part of the link | ✅ |
| Sender name `Evil "Name" <x@evil.com>` → quotes and brackets removed, cannot add another address | ✅ |
| Line breaks in subject or sender name removed | ✅ |
| Every send has an idempotency key (a retry never sends twice) and tags message / client / kind | ✅ |
| Retryable vs. permanent Resend errors told apart | ✅ (unit test) |

## 2. Server functions (live, without sign-in)

| Call | Expected | Result |
|---|---|---|
| Test send without sign-in / with the public key / with a fake token | 401 not signed in | ✅ |
| "Check in Resend" (domain status) without sign-in / with the public key | 401 not signed in | ✅ |
| Click link without token, with a forged token | 400 invalid link | ✅ |
| Click link with `&url=https://evil.example` (open-redirect attempt) | 400; the target always comes from the stored email | ✅ |
| Click link via POST | 405 | ✅ |
| Unsubscribe link opened (GET, e.g. by a virus scanner) | Only redirects to the confirmation page, nothing is changed | ✅ |
| One-click unsubscribe POST with a forged token (mail client button) | 400 invalid token | ✅ |
| Confirmation button with a forged token | 400 invalid token | ✅ |

Test send (code review): only to the signed-in user's own address, never to the lead; owner/editor only;
same template, footer and placeholder checks as a campaign; at most 20 test sends per hour; unsubscribing
from a test email is not recorded.

## 3. Unsubscribe page `/u/<token>`

| Check | Result |
|---|---|
| Bilingual (DE / EN), standalone page without the app menu | ✅ |
| Nothing happens until "Abmelden bestätigen / Confirm" is clicked | ✅ |
| Forged link: friendly fallback ("reply to the email with «Abmelden»") | ✅ |
| Live on the deployed site, no console errors | ✅ |
| Never behind the password gate (excluded in code) | ✅ |

## 4. Database rules

| Check | Result |
|---|---|
| Sent emails, clicks and events: read-only for users, written only by the server functions (logs and click counts cannot be faked from the app) | ✅ |
| Suppression list: one entry per address per client; addresses must be lower case (no `Info@` / `info@` loophole) | ✅ |
| Unsubscribe saves into the suppression list without failing on an existing entry | ✅ |

## 5. Automated checks

TypeScript build, lint, 138 unit tests (15 files, 8 for tokens / compose / Resend), production build: all pass.
No fixes were needed in this phase.

## 6. Still to test once a client's Resend account is connected

Needs: the client's Resend API key and a sending subdomain (e.g. `mail.clientdomain.ch`) with the DNS
records Resend shows (SPF, DKIM; MX for replies).

- "Check in Resend" shows the domain as verified.
- Test send arrives in the inbox (not spam), with footer, unsubscribe link and one-click button in Gmail.
- Clicking a link in the test email is counted and redirects to the right page.
- Unsubscribing from a campaign email adds the address to the suppression list.
