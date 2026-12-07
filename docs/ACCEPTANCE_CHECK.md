# Outreach tool – check against the client's brief

Checked 2026-12-07 (after phase 9; section 7 completed with phase 10). ✅ = built and tested, 🟡 = built with a note, ❌ = not built yet.

## 1. Multi-client setup

| Requirement | Status | How / where |
|---|---|---|
| Everything scoped to a client (leads, products, templates, domains, campaigns, suppression list) | ✅ | Every table has `client_id`; Postgres RLS via `is_client_member()`; UI per client workspace |
| Several sending domains per client (from name, from, reply-to, daily limit) | ✅ | Client page → Sending domains |
| Own Resend API key per client | ✅ | Stored server-side only (`client_secrets`), never readable in the browser |
| New client without touching code | ✅ | Tested in the UI (see acceptance) |
| Stack: Supabase auth + Postgres + edge functions + cron | ✅ | 6 edge functions, pg_cron every minute |

## 2. Leads

| Requirement | Status | How / where |
|---|---|---|
| Fixed fields (company, UID, legal form, address, canton, purpose, website, email, contact, source) | ✅ | Plus `research_note` and tags |
| Custom JSON per lead | ✅ | `custom` (e.g. tender_title, tender_date, awarding_authority) |
| Import CSV/JSON, dedup on email per client | ✅ | Duplicates in the file and against existing leads: skip or update |

## 3. Products

| Requirement | Status |
|---|---|
| Several per client: name, short description, features/benefits, links | ✅ |

## 4. Templates

| Requirement | Status | How / where |
|---|---|---|
| Several drafts, subject + body, placeholders (`{{company.name}}`, `{{contact.name}}`, `{{lead.custom.*}}`, `{{product.*}}`) | ✅ | Template editor with placeholder chips |
| Fallback `{{contact.name\|Damen und Herren}}`; empty required placeholder → lead skipped and flagged | ✅ | Live test: 5 leads without tender_title skipped as `missing:lead.custom.tender_title` |
| Links in templates, each tracked | ✅ | Redirect with signed token, click per link stored |
| Preview with real lead data, test send to own address | ✅ | Editor preview per lead; "Test send" button |
| Drafts rotated across leads, variant stored per lead | ✅ | `campaign_recipients.template_id`, `messages.template_id`; live test alternated A/B |

## 5. Campaigns and sending

| Requirement | Status | How / where |
|---|---|---|
| Campaign = client + lead selection + products + templates + domains | 🟡 | Products are attached to each template (each variant names its product). Lead selection: filters (search, canton, source, tag) + untick single leads; a research batch can be imported with its own tag and selected as a list |
| Resend, subdomains for sending | ✅ | Warning when a main domain is entered |
| Provider interface, only Resend implemented | ✅ | `provider.ts` / `resend.ts` |
| Queue with cron: max per sending domain per day | ✅ | Live test (below) |
| Optional max per recipient domain per day | ✅ | `claim_recipient` cap |
| Sending window + random spacing | ✅ | Spacing shorter than one minute fixed during this check (queue waits inside a run) |
| Pause, resume, cancel, dry run | ✅ | Live test used dry run |
| Never the same address twice per client unless allowed | ✅ | Checked at planning and again right before sending; live test: `already_contacted` |
| Unsubscribe link + List-Unsubscribe header (one-click) + company footer | ✅ | Campaign blocked while footer data is missing |
| Webhooks (delivered, bounced, complained, clicked) + unsubscribes stored; bounces/complaints/unsubscribes → suppression list | ✅ | Svix signature checked |
| Auto-pause above bounce/complaint threshold | ✅ | Configurable per client |
| Log per email: status, timestamp, variant, Resend message id | ✅ | Per-email timeline in the campaign |

## 6. Dashboard

| Requirement | Status |
|---|---|
| Overview of clients/campaigns: running/paused/finished, progress, expected finish date | ✅ |
| Per campaign: sent, delivered, bounce, complaint, unsubscribe rate | ✅ |
| Clicks per link: total and unique | ✅ |
| Reply rate (evaluated first: Resend inbound chosen) | ✅ |
| Same numbers per template variant | ✅ |
| Per-lead timeline (sent, delivered, clicked which link, replied, bounced, unsubscribed) | ✅ |
| Filters: client, campaign, date range | ✅ |
| Opens only as an indicator | ✅ |
| Refresh every few minutes | ✅ (3 minutes) |

## 7. Lead research via Claude Code

| Requirement | Status |
|---|---|
| Slash command in the repo (`/lead-research`) | ✅ `.claude/commands/lead-research.md` |
| Handelsregister search by purpose (Zefix REST checked: needs credentials, name search only → LINDAS copy of Zefix with purpose, live status from Zefix) | ✅ `scripts/lead-research.mjs search` |
| Web search per company: website, generic email/contact, facts (simap award) | ✅ done by Claude Code in the command; tried on real companies |
| Output CSV/JSON exactly in the import schema incl. `source` and `research_note` | ✅ `check` uses the app's own parser; test `leadResearch.test.ts` |
| No paid LLM API calls | ✅ only free public data + the Claude Code session |

## Acceptance criteria

| Criterion | Result | Evidence |
|---|---|---|
| New client, domain, product and two templates in the UI in under 10 minutes | ✅ | Done in the browser in about 2 minutes (client with footer data, domain `mail.…`, product with 2 features and a link, templates A and B from the example) |
| Importing a Claude Code research file works without manual edits | ✅ | A JSON file in the import schema (incl. `custom.tender_title`, `research_note`, `source`, uppercase email, website without https) imported cleanly; optional batch tag applied. The `/lead-research` command that writes such files is phase 10 |
| 200 leads, 30/day/domain: exactly up to the limit, continues next day | ✅ | Live dry run on the production backend (temporary client, deleted afterwards): day 1 stopped at exactly 30 (16 variant A, 14 variant B) and stayed there; after moving day 1 to "yesterday" it sent exactly 30 more (60 total), 60 different addresses |
| Suppressed addresses are never sent to | ✅ | 3 addresses suppressed after the campaign was queued were skipped at send time (`suppressed`); 0 sends to suppressed addresses |
| Dashboard shows bounce rate and clicks per link for a running campaign, updated every few minutes | ✅ | Dashboard refreshes every 3 minutes; covered by `stats.test.ts` |

Also seen in the live run: 5 leads without the required `tender_title` were skipped as `missing:lead.custom.tender_title`,
and a lead contacted by an earlier campaign was skipped as `already_contacted`.

## Fixed during this check

- Spacing below one minute was not honoured (the queue sent at most one email per domain per cron run). The queue
  now waits for the next free slot inside a run.
- Import: optional tag for all imported leads, so a research batch can be picked as a list in a campaign.
- "Upload to Supabase" banner came back after reload: the browser copy is now cleared after a successful upload
  (backup kept), and "Hide" is remembered.
- Speed: last loaded data is shown at once (per-user cache, cleared on sign-out) and refreshed in the background;
  key status loads in parallel; tab-focus reload at most every 30 s; outreach screens load on demand (main bundle
  659 kB → 523 kB).

## Still open

- Real sending not yet tried end to end: needs a client with a verified Resend domain, its API key and webhook.
