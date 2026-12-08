# Phase 4 test report — Supabase connection

Tested 2026-12-08 against the live Supabase project and the app (local preview).
Scope: sign-in (password, sign-up, magic link), the shared database as the store (writes, reads,
key handling), offline browser mode and its upload, security of keys.

The user signed in themselves; the signed-in check is in section 5. Everything up to the
sign-in screen was tested live; the sync code was tested against a simulated Supabase that
behaves like the real API (including network delays and a lower row limit). Data isolation for a
signed-in user was tested live in phase 1.

## 1. Live server settings

| Check | Result |
|---|---|
| Sign-in by email + password enabled; phone / Google off | ✅ |
| New accounts must confirm their email before they can sign in | ✅ |
| Public sign-up is **on** — anyone can create an account (and then their own empty client) | ⚠️ recommend turning off, see phase 1 |
| Rows per request: Supabase default (1000); query time limit 8 s for signed-in users | ✅ |
| Without sign-in the API returns no outreach data | ✅ (phase 1) |
| Browser security header allows only `*.supabase.co` (plus the existing OpenAI connection) | ✅ |

## 2. Sign-in screen (browser, Supabase connected)

| Check | Result |
|---|---|
| `/outreach` and deep links (`/outreach/clients/…/leads`) show the sign-in screen | ✅ |
| Sign in / Create an account / Email me a sign-in link offered | ✅ |
| "Sign in" stays disabled until email and password are filled | ✅ |
| No data request is made before sign-in (Supabase code is only loaded) | ✅ |
| No console errors | ✅ |

## 3. Sync code (simulated Supabase, new automated tests)

| Check | Result |
|---|---|
| Import of 1200 leads is written in chunks of 500 (500 / 500 / 200) | ✅ |
| Writes reach the database in the order they were made, even when requests are slow | ✅ |
| A failed write is reported (the app shows a message and reloads); later writes still run | ✅ |
| Saving / removing the Resend key goes through the protected functions, never a table write | ✅ |
| Loading the key status asks for the hint only, never the key table | ✅ |
| 2500 leads are loaded completely, page by page | ✅ |
| Server sends fewer rows per request than asked (row limit lowered in Supabase) | ❌ → **fixed** |

**Fix 1 — complete loading:** the app loaded data in pages of 1000 and stopped at the first shorter
page. If the "Max rows" setting in Supabase were ever lowered (e.g. to 500), the app would have shown
only the first 500 leads without any warning. It now asks for the total with the first page and keeps
loading until every row is there. No extra requests in the normal case.

## 4. Key protection

| Check | Result |
|---|---|
| The scanner (runs before every build and commit) catches a Resend key | ✅ |
| A bare Supabase **service-role** key, e.g. pasted straight into code | ❌ → **fixed** |
| The public (anon) key, which the app needs, is not flagged | ✅ |
| Build output with the real public key: clean | ✅ |

**Fix 2 — service-role key:** the scanner only caught the service-role key when it stood next to the
text `SERVICE_ROLE_KEY=`. It now decodes every Supabase key it finds and blocks any key with the
service role, wherever it is, so it can never end up in the app or in GitHub.

## 5. Signed-in check (live, user signed in themselves)

A throw-away client "ZZ Test Phase 4" was used and deleted afterwards; the existing client was not touched.

| Check | Result |
|---|---|
| Create a client → row in the database, signed-in user is its owner | ✅ |
| Edit the postal address → saved in the database | ✅ |
| Reload with the browser copy cleared → data comes from the database | ✅ |
| Open a client page by direct link right after sign-in (no browser copy) | ❌ → **fixed** |
| Save a dummy Resend key → screen shows only "Set (…9999)" | ✅ |
| Full key stored on the server; not in the page, not in browser storage | ✅ |
| Owner reads the key table directly with their own session → 0 rows; status call → hint only | ✅ |
| Key note under the field in signed-in mode | ❌ → **fixed** |
| Remove the key (asks first) → gone from the database | ✅ |
| Delete the client (asks "Delete this client with all its domains and settings?") → gone from the database | ✅ |
| Sign out → sign-in screen, browser storage empty, Back shows no data | ✅ |

**Fix 3 — direct links:** right after sign-in the app drew the page once before switching from the
browser store to the database. A page opened by link (e.g. a client page shared with a colleague, or
the first visit after signing in) found no client in that moment and jumped back to the client list.
The pages now wait ("Loading") until the data of the signed-in user is there.

**Fix 4 — key note:** in signed-in mode the key field said "Encrypted on this device. Moves to the
server once Supabase is connected". It now says the key is stored on the server, never shown again,
only the last 4 characters are visible (English and German).

"Upload to Supabase" for data saved in the browser was fixed and checked with the user earlier (banner
no longer returns after upload).

## 6. Automated checks

TypeScript build, lint, 138 unit tests (15 files, 7 new), production build with secret scan: all pass.
