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

## 6. Send queue (phase 6)

The `send-queue` function sends running campaigns. pg_cron calls it every minute.

1. Run migration `20261207000007_outreach_campaigns.sql` in the SQL editor.
2. Deploy the functions again (adds `send-queue`):
   ```
   npx supabase functions deploy --project-ref drrugmsxjigcpsmilzso
   ```
3. Run migration `20261207000008_outreach_cron.sql`. It enables `pg_cron` and `pg_net`, creates a random
   caller secret in Supabase Vault (nothing to copy) and schedules the job `outreach-send-queue`.
   Check: **Integrations → Cron → Jobs** shows it; `select * from cron.job_run_details order by start_time desc limit 5;`
   shows the runs, and `select * from net._http_response order by created desc limit 5;` the function's answers.

What one run does (at most ~45 s and 60 emails):

- only campaigns with status *running*, only inside the client's sending window (days and hours, client timezone,
  default Europe/Zurich);
- per sending domain: daily limit (counted from local midnight) and a random gap between `spacing_min_sec` and
  `spacing_max_sec` (at least 5 s); optional cap per recipient domain per day;
- right before each email: suppression list, "never twice per address" (unless the client allows repeat contact),
  required placeholders; failures are recorded per recipient;
- temporary provider errors are retried up to 5 times (5, 10, 15 … minutes later); a refused key/domain pauses the campaign;
- a campaign with nothing left in the queue becomes *completed*.

Dry run: the campaign goes through all of this, but no email is handed to Resend (recipients become *simulated*).
Good for checking the schedule, e.g. 200 leads at 30/day finish after 7 weekdays.

To stop all sending at once: `select cron.unschedule('outreach-send-queue');` (re-run migration 8 to start again).

## 7. Delivery events: Resend webhook (phase 7)

1. Run migration `20261207000009_outreach_events.sql`.
2. Deploy the functions (adds `resend-webhook`): `npx supabase functions deploy --project-ref drrugmsxjigcpsmilzso`
3. Per client (each client has its own Resend account), on the client page → **Delivery events (Resend webhook)**:
   copy the URL `…/functions/v1/resend-webhook?client=<client id>`, add it in Resend → **Webhooks → Add endpoint**
   with the events `email.delivered`, `email.bounced`, `email.complained`, `email.delivery_delayed`, `email.opened`,
   `email.clicked`, then copy the webhook's **signing secret** (`whsec_…`) back into the app.

What happens with each event:

- the Svix signature is checked (wrong or older than 5 minutes → refused); the same delivery twice is stored once;
- the event is logged per email (`message_events`) and the message status moves forward (delivered → bounced → complained);
- hard bounces and complaints put the address on the client's suppression list (soft bounces are only logged);
- after a bounce or complaint, the campaign's rates are computed over the emails handed to Resend (from 20 emails on);
  above the client's limits (default 5 % bounces, 0.3 % complaints) the campaign pauses with the reason shown in the app.

Opens are stored only as an indicator (first open per email). Unsubscribes are logged as events too.

## Security notes

- The anon key is public; row level security (`is_client_member`) protects every outreach table.
- The creator of a client becomes its owner (`client_members`). Owners can add members with SQL for now
  (a member screen can follow): `insert into client_members (client_id, user_id, role) values (…, …, 'editor');`
- Resend keys are written through `set_client_secret()` and can never be read back from the browser;
  only edge functions (service role) read `client_secrets`. The service-role key is never put in the app.
- Unsubscribe and click links carry an HMAC-signed token naming only the message (and link number); the redirect
  target comes from the database, so the click endpoint cannot be used as an open redirect. Opening an unsubscribe
  link changes nothing until the recipient confirms (link scanners open links too); mail clients use the one-click POST.
