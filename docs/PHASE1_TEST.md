# Phase 1 test report — multi-client setup

Tested 2026-12-08 against the live Supabase project and the app (local preview).
Scope: brief section 1 — everything belongs to a client, sending domains per client
(from name, from address, reply-to, daily limit), one Resend key per client, data isolation.

## 1. Data isolation between clients (live database, Row Level Security)

Test: two throw-away clients A and B, one row in each of the 14 outreach tables for both,
the test user made a member of A only. Each role was checked by running as that user inside
the database. Everything was rolled back afterwards (0 test rows left).

| Check | Result |
|---|---|
| Viewer of A sees only A's rows in all 14 tables | ✅ |
| Viewer cannot insert, edit or set a key | ✅ |
| Editor can add to A | ✅ |
| Editor cannot read, add to, edit or delete anything of B | ✅ |
| Editor cannot move a lead from A to B | ✅ |
| Editor cannot delete client A, set a key or join B | ✅ |
| Owner can set A's key; cannot set B's key or delete B | ✅ |
| Signed-in user who is not a member sees nothing, can change nothing | ✅ |
| Not signed in (public key only): every table returns empty, all functions refused | ✅ |

## 2. Resend API key is write-only

| Check | Result |
|---|---|
| The key table returns 0 rows to every user, owners included | ✅ |
| Only a hint (`…1234`) is ever returned | ✅ |
| The app never reads the key column; only the server-side send functions use it | ✅ |
| Saving a key in the UI shows "Set (…1234)" with Replace / Remove, never the key | ✅ |
| Browser-only mode: the key is stored encrypted, never as plain text | ✅ |

## 3. Client and sending-domain screens (validation)

| Input | Expected | Result |
|---|---|---|
| Empty client form | Save disabled | ✅ |
| Min gap 300 s > max gap 240 s | "Max must be at least min" | ✅ |
| Window 08:00–07:00 | "Start must be before end" | ✅ |
| Unknown time zone "Mars/Base" | Error message | ❌ → **fixed** (see below) |
| Second client with the same name | Short ID becomes `acme-fenster-2`, no clash | ✅ |
| Domain `acme.ch` (main domain) | Warning: use a subdomain such as mail.acme.ch | ✅ |
| From address not on the sending domain | "Must be an address at the sending domain" | ✅ |
| Daily limit 0 or 10001 | "Whole number from 1 to 10000" | ✅ |
| Same domain again (`MAIL.acme.ch`) | "This domain is already added" (case ignored) | ✅ |
| Valid domain `mail.acme.ch`, 30/day | Saved, total shows "30 emails/day" | ✅ |

**Fix:** the time-zone field accepted any text. An unknown zone would make the sending window
calculation fail for that client. It is now checked against the zones the system knows, with a
message in English and German, and a unit test.

## 4. Automated checks

TypeScript build, lint, 130 unit tests (14 files), production build: all pass.

## Note for the client

Any signed-in user can create a new client (they become its owner and see only that client).
So who can use the tool is decided by who can sign up. Recommended: turn off public sign-ups in
Supabase (Authentication → Sign In / Providers → "Allow new users to sign up") and invite users instead.
