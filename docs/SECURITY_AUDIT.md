# Security & privacy audit — whole CRM (2026-12-08, keys updated 2026-12-10)

## Update 2026-12-10: every key encrypted on the server, none in the browser

- **OpenAI: each user saves their own key in Settings.** It goes once to the edge function `ai`, which checks it with OpenAI and stores it in **Supabase Vault**, linked to the user's account. After that the browser never holds, sees or sends it. Every AI request goes to the function with the user's sign-in token, and the function adds the key.
  - *Remember:* kept until the user removes it.
  - *Until I close the browser:* the stored key is additionally locked with a random code that only that browser tab holds. Once the browser closes, the copy can't be unlocked any more, and it is deleted within 24 h of last use (hourly clean-up job).
- **Resend:** each client's API key and webhook signing secret moved from a plain-text column into Vault (migration `20261210000014_secrets_in_vault.sql`). The app and its screens are unchanged.
- **Only the service role (edge functions) can read keys in plain text.** Tables keep only a Vault reference and the last 4 characters. A database copy or backup reveals no key.
- **The browser no longer talks to OpenAI at all.** `api.openai.com` was removed from the Content-Security-Policy. The browser key store (`keyVault.ts`) only moves a key left by older versions to the server once, then erases it.
- The Vercel route `/api/ai` (one shared company key) was removed. Nothing is configured on Vercel.

The sections below are the original audit; where they talk about `/api/ai` and `OPENAI_API_KEY`, the update above replaces them.


No screen or flow was changed. Everything below is about where secrets live and who may use them.

## Phase 1 — OpenAI key moved to the server

| Before | After |
|---|---|
| The OpenAI key had to be typed into Settings and was kept (encrypted) in the browser, which sent it to OpenAI with every AI request. | New server route `api/ai.ts` holds the key in the Vercel environment variable `OPENAI_API_KEY`. The browser sends only the user's own sign-in token. |

How the server route protects the key and the company's OpenAI credit:
- Only **signed-in team members** can use it (checked with Supabase on each new token, and the account must belong to a client workspace).
- The server picks the model (`gpt-4o-mini`, voice: `gpt-4o-mini-transcribe` / `whisper-1`) and caps answers at 4,000 tokens; the browser cannot ask for anything more expensive.
- 30 requests per user per minute; request size limits (400 KB text, 4 MB audio).
- Requests from other websites are refused; answers are never cached; any key fragment in an OpenAI error is removed.
- Tested: no token → 401, fake token → 401, other site → 403, bad input → 400, 31st request → 429, model forced, key redacted.

**Fallback (so nothing breaks):** until `OPENAI_API_KEY` is set on Vercel, or when nobody is signed in, AI works exactly as before with a key saved on the device. Once the server key is set, the server is always used first and the device key can be removed in Settings.

**To finish (owner):** Vercel → Project → Settings → Environment Variables → add `OPENAI_API_KEY` (Production) → redeploy. Then remove the key from Settings on each device.

## Phase 2 — password gate

- Removed the browser fallback that compared the password with `VITE_GATE_PASSWORD_HASH`. Any build with that variable set put the hash into public JavaScript, where it could be guessed offline. The live site did not include it (checked), and the line was removed from `.env.local`.
- `api/verify.ts` no longer signs sessions with a built-in fallback key when no secret is set. Anyone could have used that known key to create a valid cookie.
- The gate itself stays **switched off** (`PASSWORD_GATE_ENABLED = false`), as agreed.
- ⚠ An old `GATE_SECRET` value was committed in `.env.example` on 2026-11-02 and is still in git history. **Change `GATE_SECRET` on Vercel** before the gate is switched back on.

## Phase 3 — database, server functions, headers

- All 15 database tables have row-level security on. `client_secrets` (Resend keys) has no read policy at all, so its keys can never be read through the API, only set or deleted through checked functions.
- The functions that anonymous users can call are only `is_client_member` (returns false for them) and trigger functions, which cannot be called directly.
- Edge functions: `send-test` and `domain-status` require a signed-in owner or editor, `send-queue` requires the cron secret, `resend-webhook` checks the Svix signature, and `click`/`unsubscribe` use signed tokens. The service-role key exists only in Supabase.
- New headers: `Cross-Origin-Resource-Policy: same-origin` on everything, and `Cache-Control: no-store` with `noindex` on `/api/*`. The existing strict CSP, HSTS and frame blocking are unchanged.

## Secret scan

- Git history: no OpenAI, Resend, GitHub, AWS or service-role keys. The only finding is the old `GATE_SECRET` above.
- Live JavaScript and the new build: no secrets (`check-secrets` runs on every build and commit).
- Public by design: the Supabase URL and anon key. Row-level security protects the data.

## Known limits (not changed, to keep the app's behaviour)

- CRM records (companies, people, tasks) are stored in the browser's local storage on each device, like before. Anyone with access to that device's browser profile can read them. Moving them to the server would mean a sign-in for the whole CRM, which is a product decision.
- Edge functions answer CORS for any origin. They use bearer tokens, not cookies, so other sites gain nothing. Narrowing it needs a function redeploy.
