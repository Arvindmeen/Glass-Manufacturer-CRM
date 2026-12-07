# Supabase setup (outreach module)

Without these steps the outreach module runs on the browser store ("saved in this browser only").
With them, everyone signs in and works on the same data; each user sees only clients they are a member of.

## 1. Project

1. Create a project at supabase.com (region: Frankfurt / Zurich for Swiss data).
2. **Authentication → Providers → Email**: enabled. Optional: turn off "Allow new users to sign up"
   after the team has accounts.
3. **Authentication → URL Configuration**: Site URL = the deployed app (e.g. `https://<app>.vercel.app`),
   add `http://localhost:5173/outreach` to redirect URLs for local development.

## 2. Database

Apply the migrations in order (`supabase/migrations/*.sql`):

- with the CLI: `supabase link --project-ref <ref>` then `supabase db push`, or
- in the dashboard: **SQL editor** → paste and run each file in filename order.

## 3. App settings

`.env.local` (local) and Vercel environment variables (deployed), see `.env.example`:

```
VITE_SUPABASE_URL=https://<ref>.supabase.co
VITE_SUPABASE_ANON_KEY=<anon public key>
```

Restart `npm run dev` after changing `.env.local`. The CSP in `vercel.json` already allows `*.supabase.co`.

## 4. First login

Open **Outreach** → "Create account" (or invite users in the dashboard) → sign in.
If this browser still has local outreach data, a banner offers **Upload to Supabase**: clients, domains,
products, templates, leads and the Resend keys are copied (re-running is safe).

## 5. Sending functions (phase 5)

Four edge functions in `supabase/functions/` do the sending; the Resend key never leaves the server.

| Function | Who calls it | What it does |
|---|---|---|
| `send-test` | the app (signed in, owner/editor) | renders a saved template for the preview lead and sends it to **your own** address with `[Test]` in the subject (max 20 per hour) |
| `domain-status` | the app (signed in, owner/editor) | asks Resend whether the client's sending domains are verified and stores the status |
| `click` | email recipients | records a link click and redirects (302) to the real link |
| `unsubscribe` | email recipients / mail clients | one-click unsubscribe (RFC 8058) and the confirm button on `/u/<token>` → suppression list |

Steps (one time, then again after code changes to `supabase/functions/`):

1. Run migration `20261207000006_outreach_messages.sql` in the SQL editor.
2. Install nothing: use the CLI through npx. Log in once (opens the browser):
   ```
   npx supabase login
   ```
3. Set the function secrets. `OUTREACH_TOKEN_SECRET` signs unsubscribe and click links: a random string
   of at least 32 characters, set once and never changed (changing it breaks links in emails already sent).
   ```
   npx supabase secrets set --project-ref drrugmsxjigcpsmilzso OUTREACH_TOKEN_SECRET=<random 48 chars> OUTREACH_APP_URL=https://glass-manufacturer-crm.vercel.app
   ```
   A random value in PowerShell: `-join ((48..57)+(65..90)+(97..122) | Get-Random -Count 48 | % {[char]$_})`
4. Deploy all four functions (settings come from `supabase/config.toml`; every function checks access itself):
   ```
   npx supabase functions deploy --project-ref drrugmsxjigcpsmilzso
   ```
5. In Resend, add and verify the client's sending subdomain (e.g. `mail.clientdomain.ch`, DNS records from Resend),
   save the client's Resend API key in the app, then **Check in Resend** on the client page and
   **Test send to me** in a template.

`SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.
A Resend key with "sending access" only can send but cannot run the status check; use a full-access key or
check the domain in the Resend dashboard.

## Security notes

- The anon key is public; row level security (`is_client_member`) protects every outreach table.
- The creator of a client becomes its owner (`client_members`). Owners can add members with SQL for now
  (a member screen can follow): `insert into client_members (client_id, user_id, role) values (…, …, 'editor');`
- Resend keys are written through `set_client_secret()` and can never be read back from the browser;
  only edge functions (service role) read `client_secrets`. The service-role key is never put in the app.
- Unsubscribe and click links carry an HMAC-signed token naming only the message (and link number); the redirect
  target comes from the database, so the click endpoint cannot be used as an open redirect. Opening an unsubscribe
  link changes nothing until the recipient confirms (link scanners open links too); mail clients use the one-click POST.
