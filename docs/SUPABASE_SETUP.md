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

## Security notes

- The anon key is public; row level security (`is_client_member`) protects every outreach table.
- The creator of a client becomes its owner (`client_members`). Owners can add members with SQL for now
  (a member screen can follow): `insert into client_members (client_id, user_id, role) values (…, …, 'editor');`
- Resend keys are written through `set_client_secret()` and can never be read back from the browser;
  only edge functions (service role) read `client_secrets`. The service-role key is never put in the app.
