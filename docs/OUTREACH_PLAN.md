# Outreach tool: delivery plan (10 phases)

Multi-client email outreach: lead research → templated emails → throttled sending via Resend.
Lives in the same app as a new **Outreach** module (`/outreach`). The existing CRM screens
(companies, people, tasks, inbox, knowledge, leads, simap, settings) are not changed.

Stack target: Supabase (auth + Postgres + edge functions + cron). Until a Supabase project is
connected, the module runs on a local browser store with the same shape as the SQL tables, so
every phase can be used and tested right away.

Password gate: switched off on 2026-12-05 via `PASSWORD_GATE_ENABLED` in `src/config.ts`
(set to `true` to turn it back on).

| # | Phase | Main result | Status |
|---|---|---|---|
| 1 | Foundation: clients and sending domains | SQL schema (multi-tenant + RLS) for clients, members, domains, secrets; Outreach module shell; create/edit clients; sending domains (from name, from, reply-to, daily limit, subdomain check); per-client Resend key (write-only) | ✅ done |
| 2 | Leads | Lead table (fixed fields + custom JSON), list/search/filter, edit, CSV/JSON import with per-client email dedup and an import report | ✅ done |
| 3 | Products and templates | Products (name, description, features, links); templates per campaign with placeholder engine (`{{company.name}}`, `{{lead.custom.x}}`, `{{x\|fallback}}`, required → skip and flag); live preview with real lead data | ✅ done |
| 4 | Supabase wiring and auth | Supabase client, email login, repository adapter switching local ↔ Supabase, data migration from local store, secrets moved to server (Resend key never in browser) | ✅ done (project connected, migrations 1–5 applied 2026-12-07) |
| 5 | Provider interface and Resend | `EmailProvider` interface, Resend implementation (edge function), test send to own address, unsubscribe link + `List-Unsubscribe` / one-click header, sender/company footer, link tracking redirect | ✅ done (deploy functions: SUPABASE_SETUP.md §5) |
| 6 | Campaigns and the send queue | Campaign builder (lead filter/list, products, templates, domains), variant rotation stored per lead, dry-run, queue + cron sender: per-domain daily limit, optional per-recipient-domain limit, sending window (Europe/Zurich), random spacing, pause/resume/cancel, never-twice per client, suppression check | ✅ done (setup: SUPABASE_SETUP.md §6) |
| 7 | Webhooks, suppression, auto-pause | Resend webhook function (delivered, bounced, complained, clicked, opened), signature check, unsubscribe endpoint, per-client suppression list, auto-pause on bounce/complaint threshold, per-email log | ✅ done (setup: SUPABASE_SETUP.md §7) |
| 8 | Dashboard | Overview of clients/campaigns with progress and expected finish date; per campaign: sent, delivered, bounce/complaint/unsubscribe rate, clicks per link (total + unique), split by template variant; per-lead timeline; filters by client/campaign/date; opens shown only as an indicator | ✅ |
| 9 | Reply tracking | Written evaluation first (see `docs/REPLY_TRACKING_EVALUATION.md`) (Resend inbound vs. IMAP polling of the reply-to mailbox) → owner decides → build the chosen way, match replies to sent emails, reply rate in dashboard | ✅ (Resend inbound) |
| 10 | Lead research workflow + acceptance | Claude Code command in the repo (`/lead-research`): Zefix/Handelsregister search by purpose, web search per company, output CSV/JSON in the import schema with `source` + `research_note`, no paid LLM API; end-to-end acceptance tests (200 leads / 30 per day, suppression never sent, dashboard refresh) | ✅ |

## Acceptance criteria → phase

- New client + domain + product + two templates in under 10 minutes → phases 1, 3
- Research file imports without manual edits → phases 2, 10
- 200 leads at 30/day/domain sends exactly up to the limit and continues next day → phase 6
- Suppressed addresses never receive email → phases 6, 7
- Dashboard shows bounce rate and clicks per link, refreshed every few minutes → phase 8

## Phase 1 details

- `supabase/migrations/20261205000001_outreach_foundation.sql`: `clients`, `client_members`,
  `sending_domains`, `client_secrets`; helper `is_client_member()`; RLS on every table, secrets
  readable by the service role only.
- `src/outreach/`: types, local store (`glasscrm:outreach:v1`), validation, encrypted secret box
  for the Resend key (local mode only; moves server-side in phase 4).
- Screens: `/outreach` (client list + create), `/outreach/clients/:id` (client settings,
  sending domains, Resend key status).

## Phase 2 details

- `supabase/migrations/20261205000002_outreach_leads.sql`: `leads` table (fixed fields, `tags`,
  `custom` jsonb), unique email per client (case-insensitive), RLS.
- Import schema: [LEAD_IMPORT_SCHEMA.md](./LEAD_IMPORT_SCHEMA.md), example files in `docs/examples/`.
- `src/outreach/leadImport.ts`: CSV (`,` `;` tab, quotes, BOM) and JSON parser, header aliases
  (EN/DE), `custom.<key>` columns, UID/website/canton normalisation, dedup plan (email, else UID;
  skip or update/merge), CSV export in the same schema.
- Screen `/outreach/clients/:id/leads`: search, filters (canton, source, tag, without email),
  bulk delete, lead form with custom-field editor, import sheet with a report before importing.

## Phase 3 details

- `supabase/migrations/20261205000003_outreach_products_templates.sql`: `products`, `templates`, RLS.
- `src/outreach/template.ts`: placeholder engine (required / fallback / optional-empty), context from
  lead + product + client + sending domain, renders subject, plain text, HTML and a block structure
  (React preview without innerHTML, Trusted-Types safe), collects links, flags missing and unknown
  placeholders; `leadsMissing` checks every lead of the client.
- Screens: `/outreach/clients/:id/products` (product form with features and links),
  `/outreach/clients/:id/templates` (list, duplicate as variant B),
  `/outreach/clients/:id/templates/:tid` (editor with placeholder palette, example draft, live preview
  with a real lead, lead check showing which leads would be skipped). Test send comes in phase 5.
- Syntax reference: [TEMPLATES.md](./TEMPLATES.md).

## Phase 4 details

- `@supabase/supabase-js`, loaded on demand only when `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY` are set
  (`src/outreach/backend/supabase.ts`); email + password login, sign-up, magic link.
- `src/outreach/backend/remote.ts`: camelCase ↔ snake_case mapping, ordered writes (insert / upsert / delete in
  chunks of 500, key via `set_client_secret` / `delete_client_secret`), paginated load of everything RLS allows.
- `src/outreach/store.ts`: same API in two modes — local (browser) and remote (optimistic cache + database
  writes; a failed write shows a message and reloads). Reload on tab focus.
- `src/outreach/OutreachShell.tsx`: wraps all `/outreach` routes — login screen, status bar (local / Supabase
  user, reload, sign out), "Upload to Supabase" for data saved in the browser earlier.
- Migration `20261205000004_outreach_secret_delete.sql`; CSP allows `*.supabase.co`; secret scanner also
  catches Resend keys and service-role keys; setup guide [SUPABASE_SETUP.md](./SUPABASE_SETUP.md).

## Phase 5 details

- Shared code for browser and edge functions in `supabase/functions/_shared/outreach/` (the app re-exports it):
  types, row mapping, template engine, `provider.ts` (`EmailProvider` interface), `resend.ts` (Resend implementation
  with idempotency key, retryable vs. permanent errors, domain status), `compose.ts` (HTML document, plain text,
  legal footer, `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`, click-tracking links),
  `tokens.ts` (HMAC-signed unsubscribe/click tokens).
- Migration `20261207000006_outreach_messages.sql`: `messages` (every email handed to the provider, kind test/campaign),
  `link_clicks`, `suppressions` (per client; used by the queue in phase 6, webhooks in phase 7), `clients.track_clicks`.
- Edge functions `send-test`, `domain-status`, `click`, `unsubscribe` (setup: [SUPABASE_SETUP.md](./SUPABASE_SETUP.md) §5).
- App: **Test send to me** in the template editor (saved version, preview lead, choice of sending domain), click-tracking
  switch per client, footer check (company name + postal address required), **Check in Resend** for domains,
  public page `/u/<token>` (DE/EN, confirm button, never behind the password gate).

## Phase 6 details

- Migration `20261207000007_outreach_campaigns.sql`: `campaigns` (variants, domains, lead filter, dry run, pause reason),
  `campaign_recipients` (the queue: variant per lead, status, skip reason, attempts), `sending_domains.next_send_at`,
  `messages.campaign_id / recipient_id / to_domain`; drafts are edited directly, status changes only through
  `start_campaign` / `set_campaign_status`; sender functions `claim_recipient` (skip locked, recipient-domain cap),
  `claim_domain_slot` (spacing), `release_stale_recipients` — service role only.
- Migration `20261207000008_outreach_cron.sql`: pg_cron job every minute → `send-queue`, caller secret in Vault.
- Shared rules `supabase/functions/_shared/outreach/queue.ts`: sending window and local midnight (Intl, DST-safe),
  random spacing, capacity per domain, finish estimate, lead filter, recipient plan with variant rotation and skip reasons.
- Edge function `send-queue` (see SUPABASE_SETUP.md §6).
- Screens: `/outreach/clients/:id/campaigns` (list with status and progress), `/outreach/clients/:id/campaigns/:cid`
  — builder for drafts (templates as variants A/B…, domains, lead filter + untick list, dry-run toggle, preview with
  sendable/skipped by reason, split per variant, per-day capacity and expected finish date) and, once started,
  progress (sent/queued/skipped/failed, per variant), pause/resume/cancel, recipient list with filters; refreshes
  every minute while running.

## Phase 7 details

- Migration `20261207000009_outreach_events.sql`: `message_events` (one row per provider event, deduplicated by
  svix-id), `messages.delivered_at / opened_at / bounced_at / complained_at / bounce_type`.
- `supabase/functions/_shared/outreach/webhook.ts`: Svix signature check (HMAC-SHA256, 5-minute window), Resend event
  mapping (hard vs. soft bounce), forward-only message status, auto-pause decision (min. 20 emails).
- Edge function `resend-webhook?client=<id>` with the per-client signing secret (stored like the API key, provider
  `resend_webhook`, never readable from the browser); unsubscribes are logged as events.
- Screens: client page → webhook setup (URL to copy, events, signing secret); `/outreach/clients/:id/suppressions`
  (search, add many by hand, remove, CSV export; reasons unsubscribe / hard bounce / complaint / manual); campaign
  detail → delivered / bounced / complained with rates, opens as indicator, delivery chip per recipient, and a
  per-email timeline (prepared, handed to Resend, delivered, bounced, opened, link clicks, unsubscribed).

## Phase 8 details

- `/outreach/dashboard` (button on the Outreach page). Filters: client, campaign, date range (default last 30 days).
- Campaigns overview from the store: progress bar, done/total, expected finish date for running campaigns, open
  count for paused ones; click opens the campaign.
- Results of the period (Supabase only, loaded on demand from `messages`, `link_clicks`, `message_events`): sent,
  delivered, bounced, spam complaints, unsubscribed (all as rate of sent), emails with a click, total clicks, opens as
  an indicator only; dry-run emails are counted apart. Emails per day as a small bar chart. Tables by campaign and by
  template variant; clicks per link (total and unique emails).
- Refreshes every 3 minutes (statistics and campaign progress) and with the refresh button.
- Per-lead timeline: lead form → "History" lists every email to the lead (test emails too) with deliveries, bounces,
  clicks and unsubscribes.
- Numbers are computed in `src/outreach/stats.ts` (tested in `stats.test.ts`). No migration or function changes.

## Phase 9 details

- Decision: Resend inbound (see `docs/REPLY_TRACKING_EVALUATION.md`).
- Migration `20261207000010_outreach_replies.sql`: `replies` table, `messages.replied_at`,
  `sending_domains.receive_replies / forward_to`.
- Per sending domain: switch "Track replies (Resend inbound)" + forward address (default the Reply-To). Then every
  campaign and test email gets the Reply-To `r-<message id>-<signature>@<sending subdomain>`.
- `resend-webhook` handles `email.received` (`inbound.ts`): fetches the email from Resend, matches it by the signed
  reply address (fallback: sender = a recipient of the last 180 days), detects automatic replies (RFC 3834 headers,
  DE/EN/FR/IT subjects), stores it, logs a `replied` / `auto_reply` event, sets `replied_at`, stops the lead's queued
  emails (skip reason "replied") and forwards it to the client's mailbox from the sending domain with the lead as
  Reply-To (original attached as `original.eml` when it has attachments). Events of forwards are ignored.
- Dashboard: reply rate tile and column (campaign, variant), latest replies list; campaign detail: replied count
  and chip; lead history and per-email log: replies with the text snippet.
- Setup per client: MX record from Resend (Domains → domain → Receiving) on the sending subdomain, tick
  `email.received` on the existing webhook, switch on "Track replies" on the domain.

## Phase 10 details

- Claude Code command `/lead-research` (`.claude/commands/lead-research.md`), run manually with the Claude
  subscription. Arguments: `keywords`, `exclude`, `canton`, `legal-form`, `limit`, `signals`, `name`.
- Register search: the official Zefix REST API needs credentials and only searches by name. The full register incl.
  the purpose (Zweck) is free on LINDAS (federal linked data, `https://ld.admin.ch/query`), so
  `scripts/lead-research.mjs search` queries it by purpose/name keywords, canton and legal form (about 2 s), then
  checks each company's live status on the public Zefix website backend and drops deleted / liquidated ones.
- Claude then does the relevance pass and the web research per company (website, generic email from the company's
  own Kontakt/Impressum page, contact person, simap award → `custom.tender_title/tender_date/awarding_authority`,
  `research_note`, `custom.source_url`), never inventing data.
- `scripts/lead-research.mjs check <file> --csv` runs the file through the app's own import parser
  (`src/outreach/leadImport.ts`) and writes the CSV; `invalid` must be empty. Output goes to `research/` (git-ignored).
- No paid API anywhere. npm shortcuts: `npm run lead:search -- …`, `npm run lead:check -- …`.
- Tests: `src/outreach/leadResearch.test.ts` (query building, register row → import schema, researched file imports
  with no rejected rows). End-to-end acceptance (200 leads / 30 per day, suppression, dashboard): see
  `docs/ACCEPTANCE_CHECK.md`.
