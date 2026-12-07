# Phase 9 – Reply tracking: Resend inbound vs. IMAP polling

Written 2026-12-07. Status: **decided 2026-12-07: option A (Resend inbound), built in phase 9.**

## What phase 9 must do

1. Notice when a lead answers a campaign email.
2. Match the answer to the email that was sent (lead, campaign, template variant).
3. Stop further emails to that lead (no follow-up to someone who already answered).
4. Show replies in the lead history and a reply rate (overall, per campaign, per variant) in the dashboard.
5. Keep the real conversation in the human's normal mailbox: the sales person must still see and answer the reply.
6. Tell real answers apart from auto-replies (out of office, "no longer with the company").

Today every sending domain has a **Reply-To** address (set in phase 1), usually a normal mailbox such as
`info@acme.ch`. Replies go there, and the tool never sees them.

## Option A – Resend inbound (receiving)

Resend can receive email for a domain: you add an extra MX record, Resend stores every incoming email and calls a
webhook (`email.received`). The webhook carries only metadata; the body is fetched with the "Received emails" API.

**How it would work here**

- Each sending domain (already a subdomain, e.g. `mail.acme.ch`) gets an MX record pointing to Resend. The root
  domain `acme.ch` and its mailbox (Google Workspace, Microsoft 365, Hostpoint …) are **not touched**.
- Every campaign email gets a unique Reply-To on that subdomain, e.g. `r-<token>@mail.acme.ch`. The token is signed
  (like the unsubscribe token), so a reply is matched to the exact email even if the subject is changed.
- We add an `email.received` event to the existing per-client webhook (same URL and signing secret as phase 7).
- The edge function fetches the reply, matches the token, marks the lead "replied", stops its open recipients,
  classifies auto-replies, and **forwards the reply to the client's real mailbox** (the current Reply-To address),
  with Reply-To set to the lead, so the sales person can just press "Reply".

**Pros**

- Push, near real time; no passwords for anybody's mailbox are stored.
- Fits what exists: same provider, same webhook, same signature check, same per-client Resend key.
- Exact matching through the per-email address; no guessing from subjects.
- Resend keeps incoming emails even if our endpoint is down, so nothing is lost.
- Runs entirely on Supabase edge functions; no new infrastructure.

**Cons / risks**

- One more DNS record per sending domain (MX on the subdomain). If the subdomain already has an MX record, the
  Resend one must have the lowest priority value.
- The human sees replies as **forwarded** emails from the tool's address (with the lead as Reply-To). Replies sent
  directly to `info@acme.ch` (lead writes a new email instead of replying) are not seen.
- Forwarding costs one Resend email per reply (small) and counts against the sending domain.
- Inbound is newer at Resend than sending; plan limits/pricing for receiving should be checked once per client
  account.

## Option B – IMAP polling of the Reply-To mailbox

Keep Reply-To on the real mailbox. A scheduled job logs in to that mailbox over IMAP every few minutes, reads new
messages and matches them via the `In-Reply-To` / `References` headers (or the subject) to sent emails.

**Pros**

- No DNS change; replies land in the real mailbox exactly as today.
- Also sees answers that arrive in the mailbox in other ways (if they quote the original email).

**Cons / risks**

- **Mailbox passwords must be stored** for every client. Microsoft 365 has switched off password (basic) login for
  IMAP – it needs OAuth with an Azure app registration per tenant. Google needs OAuth or app passwords (only with
  2-step verification). For a multi-client tool this is the largest risk and the most setup work per client.
- Supabase edge functions are made for HTTP. Raw TCP to IMAP port 993 is not documented as supported; mature IMAP
  libraries for Deno are scarce. Probably needs an extra always-on worker (e.g. a small Node server) = new
  infrastructure, hosting cost and monitoring.
- Polling: delay of minutes, and every poll logs in to every mailbox.
- Matching is weaker: needs the original `Message-ID`, which Resend sets itself; clients that drop the headers or
  leads who start a new email fall back to fuzzy subject matching.
- The tool gets read access to the client's whole mailbox (privacy, GDPR/revDSG questions for the clients).

## Side-by-side

| | A – Resend inbound | B – IMAP polling |
|---|---|---|
| Setup per client | 1 MX record on the sending subdomain | Mailbox credentials or OAuth app per mailbox |
| Secrets stored | none new | mailbox passwords / OAuth tokens |
| Speed | seconds (webhook) | minutes (polling) |
| Matching | exact (unique Reply-To token) | headers, fallback subject |
| Infrastructure | existing edge functions | extra always-on worker likely |
| Microsoft 365 / Google | not affected | OAuth needed, basic auth disabled at M365 |
| Human workflow | gets forwarded replies, presses Reply | unchanged |
| Effort to build | ~1 phase | ~2 phases + per-client OAuth setup |
| Main risk | lead writes a new email instead of replying | credentials, OAuth, blocked TCP, privacy |

Both options need the same auto-reply detection (headers `Auto-Submitted`, `X-Autoreply`, `Precedence`, plus typical
subject words in DE/EN/FR/IT) and the same "stop the lead" logic.

## Recommendation

**Option A – Resend inbound.** It needs no mailbox passwords, runs on what is already built and deployed, matches
replies exactly and is much less work per client. The only behaviour change for the sales person is that replies
arrive as forwards from the tool (one click on Reply still answers the lead).

## What the owner does if A is chosen

1. Per sending domain: add one MX record (value shown in the Resend dashboard under the domain → Receiving).
2. In Resend → Webhooks: tick the extra event `email.received` on the existing webhook (no new secret).
3. Confirm the forward address per sending domain (default: the current Reply-To).

## What would be built (A)

- Migration: `replies` table (message, lead, campaign, variant, from, subject, snippet, auto-reply flag, received
  at), `campaign_recipients` status `replied`/stop reason, `leads` replied flag.
- Shared module: reply-address token (sign/read), auto-reply classifier (tested).
- Webhook: handle `email.received` → fetch body → match → store → stop the lead's queued emails → forward.
- Send: per-email Reply-To `r-<token>@<sending domain>` once receiving is enabled for that domain (a switch per
  domain, so domains without the MX keep the old Reply-To).
- UI: reply rate in dashboard (overall, campaign, variant), replies in lead history and campaign detail, receiving
  setup check on the domain.

## Sources

- Resend – Receiving emails: https://resend.com/docs/dashboard/receiving/introduction
- Resend – Receiving on custom domains (MX record, lowest priority): https://resend.com/docs/dashboard/receiving/custom-domains
- Resend – `email.received` webhook: https://resend.com/docs/webhooks/emails/received
- Resend – Forward emails with Resend inbound: https://resend.com/docs/knowledge-base/forward-emails-with-resend-inbound
- Deno – TCP/TLS sockets (no Supabase statement on IMAP ports found): https://docs.deno.com/api/deno/network/
