// POST /functions/v1/send-queue — called every minute by pg_cron (migration 8).
// Sends the next emails of all running campaigns, honouring per client: sending window and
// timezone, random spacing per domain, daily limit per domain, optional cap per recipient domain,
// suppression list and "never twice per address". Dry-run campaigns go through the same steps
// without handing anything to the provider.
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2'
import { adminClient, appUrl, functionsUrl, json, resendKey, tokenSecret } from '../_shared/http.ts'
import { campaignFromRow, clientFromRow, domainFromRow, leadFromRow, productFromRow, templateFromRow } from '../_shared/outreach/rows.ts'
import { buildContext, renderTemplate } from '../_shared/outreach/template.ts'
import { composeEmail, footerProblems } from '../_shared/outreach/compose.ts'
import { ResendProvider } from '../_shared/outreach/resend.ts'
import { clickToken, unsubscribeToken } from '../_shared/outreach/tokens.ts'
import { replyAddress } from '../_shared/outreach/replies.ts'
import { blockKeys, dayStartUtc, inSendWindow, spacingMs } from '../_shared/outreach/queue.ts'
import type { Campaign, OutreachClient, Product, SendingDomain, Template } from '../_shared/outreach/types.ts'

const BUDGET_MS = 45_000
const MAX_SENDS_PER_RUN = 60
const MAX_ATTEMPTS = 5
const CONTACTED = ['queued', 'sent', 'delivered', 'bounced', 'complained']

type Rec = { id: string; campaign_id: string; client_id: string; lead_id: string | null; email: string; template_id: string | null; message_id: string | null; attempts: number }

interface Ctx {
  admin: SupabaseClient
  secret: string
  log: string[]
  templates: Map<string, Template | null>
  products: Map<string, Product | null>
}

Deno.serve(async (req): Promise<Response> => {
  if (req.method !== 'POST') return json({ error: 'method' }, 405)
  const started = Date.now()
  try {
    const admin = adminClient()
    const { data: expected } = await admin.rpc('outreach_cron_secret')
    const given = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    if (!expected || typeof expected !== 'string' || given !== expected) return json({ error: 'not_allowed' }, 401)

    await admin.rpc('release_stale_recipients')
    const { data: rows } = await admin.from('campaigns').select('*').eq('status', 'running').order('started_at')
    const campaigns = (rows ?? []).map(campaignFromRow)
    if (!campaigns.length) return json({ ok: true, sent: 0, campaigns: 0 })

    const ctx: Ctx = { admin, secret: tokenSecret(), log: [], templates: new Map(), products: new Map() }
    const clientIds = [...new Set(campaigns.map((c) => c.clientId))]
    const domainIds = [...new Set(campaigns.flatMap((c) => c.domainIds))]
    const [{ data: cRows }, { data: dRows }] = await Promise.all([
      admin.from('clients').select('*').in('id', clientIds),
      domainIds.length ? admin.from('sending_domains').select('*').in('id', domainIds) : Promise.resolve({ data: [] as Record<string, unknown>[] }),
    ])
    const clients = new Map((cRows ?? []).map((r) => [String(r.id), clientFromRow(r)]))
    const domains = new Map((dRows ?? []).map((r) => [String(r.id), { ...domainFromRow(r), nextSendAt: r.next_send_at as string | null }]))
    // A campaign only ever sends from its own client's domains (domain_ids is a plain id list).
    for (const c of campaigns) c.domainIds = c.domainIds.filter((id) => domains.get(id)?.clientId === c.clientId)
    const keys = new Map<string, string | null>()
    for (const id of clientIds) keys.set(id, await resendKey(admin, id))

    // Campaigns that cannot send at all are paused with a reason the app shows.
    const live: Campaign[] = []
    for (const c of campaigns) {
      const client = clients.get(c.clientId)
      const reason = !client ? 'client_missing' : footerProblems(client).length ? 'footer_incomplete' : !c.dryRun && !keys.get(c.clientId) ? 'no_provider_key' : !c.domainIds.some((id) => domains.get(id)?.active) ? 'no_active_domain' : ''
      if (reason) await pause(admin, c.id, reason)
      else live.push(c)
    }

    let sent = 0
    // Round robin: every round, each domain of each campaign may send one email.
    for (let round = 0; round < MAX_SENDS_PER_RUN && Date.now() - started < BUDGET_MS; round++) {
      let progress = false
      for (const c of live) {
        const client = clients.get(c.clientId)!
        const now = new Date()
        if (!inSendWindow(client, now)) continue
        const dayStart = dayStartUtc(client.timezone, now)
        for (const domainId of c.domainIds) {
          if (Date.now() - started >= BUDGET_MS || sent >= MAX_SENDS_PER_RUN) break
          const d = domains.get(domainId)
          if (!d || !d.active || d.providerStatus === 'failed') continue
          if (d.nextSendAt && new Date(d.nextSendAt) > now) continue
          const { count } = await admin.from('messages').select('id', { count: 'exact', head: true })
            .eq('domain_id', d.id).eq('kind', 'campaign').gte('created_at', dayStart.toISOString()).neq('status', 'failed')
          if ((count ?? 0) >= d.dailyLimit) continue
          const next = new Date(Date.now() + spacingMs(client))
          const { data: gotSlot } = await admin.rpc('claim_domain_slot', { p_domain: d.id, p_next: next.toISOString() })
          if (gotSlot !== true) continue
          d.nextSendAt = next.toISOString()
          // Skipped recipients do not use the slot: take the next one (bounded).
          let used = false
          for (let tries = 0; tries < 25 && !used; tries++) {
            const { data: claimed } = await admin.rpc('claim_recipient', { p_campaign: c.id, p_day_start: dayStart.toISOString(), p_cap: client.maxPerRecipientDomainPerDay })
            const r = (claimed as Rec[] | null)?.[0]
            if (!r) break
            const outcome = await processRecipient(ctx, r, c, client, d, keys.get(c.clientId) ?? '')
            if (outcome === 'sent') used = true
            if (outcome === 'pause') break
          }
          if (used) {
            sent++
            progress = true
          } else {
            await admin.from('sending_domains').update({ next_send_at: null }).eq('id', d.id)
            d.nextSendAt = null
          }
        }
      }
      if (!progress) {
        // Spacing shorter than the cron interval: wait for the next free domain slot inside this run.
        const waits = live
          .flatMap((c) => c.domainIds)
          .map((id) => domains.get(id)?.nextSendAt)
          .filter((t): t is string => Boolean(t))
          .map((t) => new Date(t).getTime() - Date.now())
          .filter((ms) => ms > 0)
        const wait = waits.length ? Math.min(...waits) : Infinity
        if (!Number.isFinite(wait) || Date.now() - started + wait >= BUDGET_MS) break
        await new Promise((r) => setTimeout(r, wait + 50))
      }
    }

    // Finished campaigns: nothing queued or in progress any more.
    for (const c of live) {
      const { count } = await admin.from('campaign_recipients').select('id', { count: 'exact', head: true }).eq('campaign_id', c.id).in('status', ['queued', 'sending'])
      if ((count ?? 0) === 0) await admin.from('campaigns').update({ status: 'completed', completed_at: new Date().toISOString() }).eq('id', c.id).eq('status', 'running')
    }
    return json({ ok: true, sent, campaigns: live.length, ms: Date.now() - started, log: ctx.log.slice(0, 50) })
  } catch (e) {
    console.error(e)
    return json({ error: 'server_error', message: (e as Error).message }, 500)
  }
})

async function pause(admin: SupabaseClient, campaignId: string, reason: string) {
  await admin.from('campaigns').update({ status: 'paused', pause_reason: reason }).eq('id', campaignId).eq('status', 'running')
}

async function skip(admin: SupabaseClient, r: Rec, reason: string) {
  await admin.from('campaign_recipients').update({ status: 'skipped', skip_reason: reason, claimed_at: null }).eq('id', r.id)
  return 'skipped' as const
}

async function cached<T>(map: Map<string, T | null>, id: string, load: () => Promise<T | null>) {
  if (!map.has(id)) map.set(id, await load())
  return map.get(id) ?? null
}

/** Checks, renders and sends one recipient. */
async function processRecipient(ctx: Ctx, r: Rec, c: Campaign, client: OutreachClient, domain: SendingDomain, key: string): Promise<'sent' | 'skipped' | 'failed' | 'retry' | 'pause'> {
  const { admin } = ctx
  if (!r.lead_id) return skip(admin, r, 'lead_deleted')
  const { data: leadRow } = await admin.from('leads').select('*').eq('id', r.lead_id).eq('client_id', client.id).maybeSingle()
  if (!leadRow) return skip(admin, r, 'lead_deleted')
  const lead = leadFromRow(leadRow)
  const email = r.email

  // suppression list (all campaigns) and this campaign's block list: the address or its whole domain
  const keys = blockKeys(email)
  const { data: sup } = await admin.from('suppressions').select('email').eq('client_id', client.id).in('email', keys).limit(1)
  if (sup?.length) return skip(admin, r, 'suppressed')
  const { data: blocked } = await admin.from('campaign_blocks').select('entry').eq('campaign_id', c.id).in('entry', keys).limit(1)
  if (blocked?.length) return skip(admin, r, 'blocked')

  if (!client.allowRepeatContact) {
    let q = admin.from('messages').select('id', { count: 'exact', head: true })
      .eq('client_id', client.id).eq('kind', 'campaign').eq('to_email', email).in('status', CONTACTED)
    if (r.message_id) q = q.neq('id', r.message_id)
    const { count } = await q
    if ((count ?? 0) > 0) return skip(admin, r, 'already_contacted')
  }

  if (!r.template_id) return skip(admin, r, 'template_deleted')
  const template = await cached(ctx.templates, r.template_id, async () => {
    const { data } = await admin.from('templates').select('*').eq('id', r.template_id!).eq('client_id', client.id).maybeSingle()
    return data ? templateFromRow(data) : null
  })
  if (!template) return skip(admin, r, 'template_deleted')
  const product = template.productId
    ? await cached(ctx.products, template.productId, async () => {
        const { data } = await admin.from('products').select('*').eq('id', template.productId!).eq('client_id', client.id).maybeSingle()
        return data ? productFromRow(data) : null
      })
    : null

  const rendered = renderTemplate(template, buildContext({ lead, product, client, domain }))
  if (rendered.unknown.length) return skip(admin, r, `unknown:${rendered.unknown.join(',')}`)
  if (rendered.missing.length) return skip(admin, r, `missing:${rendered.missing.join(',')}`)

  // The message row exists before the provider call; a retry reuses it (same idempotency key).
  let messageId = r.message_id
  if (!messageId) {
    const { data: msg, error } = await admin.from('messages').insert({
      client_id: client.id, kind: 'campaign', campaign_id: c.id, recipient_id: r.id, lead_id: lead.id, template_id: template.id,
      domain_id: domain.id, to_email: email, from_email: domain.fromEmail, subject: rendered.subject, links: rendered.links,
    }).select('id').single()
    if (error) throw error
    messageId = msg.id as string
    await admin.from('campaign_recipients').update({ message_id: messageId, domain_id: domain.id }).eq('id', r.id)
  }
  const nowIso = new Date().toISOString()

  if (c.dryRun) {
    await admin.from('messages').update({ status: 'simulated', sent_at: nowIso }).eq('id', messageId)
    await admin.from('campaign_recipients').update({ status: 'simulated', sent_at: nowIso, claimed_at: null }).eq('id', r.id)
    ctx.log.push(`simulated ${email}`)
    return 'sent'
  }

  const ut = await unsubscribeToken(ctx.secret, messageId)
  const clickUrls = client.trackClicks
    ? await Promise.all(rendered.links.map(async (_l, i) => `${functionsUrl()}/click?t=${await clickToken(ctx.secret, messageId!, i)}`))
    : undefined
  const email_ = composeEmail({
    rendered, client, domain, to: email, messageId, kind: 'campaign',
    unsubscribeUrl: `${appUrl()}/u/${ut}`, oneClickUrl: `${functionsUrl()}/unsubscribe?t=${ut}`, clickUrls,
    replyTo: domain.receiveReplies ? await replyAddress(ctx.secret, messageId, domain.domain) : undefined,
  })
  const res = await new ResendProvider(key).send(email_)

  if (res.ok) {
    await admin.from('messages').update({ status: 'sent', provider_message_id: res.providerMessageId, sent_at: nowIso, error: '' }).eq('id', messageId)
    await admin.from('campaign_recipients').update({ status: 'sent', sent_at: nowIso, claimed_at: null, last_error: '' }).eq('id', r.id)
    ctx.log.push(`sent ${email}`)
    return 'sent'
  }
  const error = res.error.slice(0, 500)
  if (res.status === 401 || res.status === 403) {
    // Key or domain problem: stop the campaign instead of failing every recipient.
    await admin.from('campaign_recipients').update({ status: 'queued', claimed_at: null, last_error: error }).eq('id', r.id)
    await pause(admin, c.id, `provider_auth: ${error}`.slice(0, 300))
    return 'pause'
  }
  if (res.retryable && r.attempts < MAX_ATTEMPTS) {
    const later = new Date(Date.now() + 5 * 60_000 * r.attempts).toISOString()
    await admin.from('campaign_recipients').update({ status: 'queued', not_before: later, claimed_at: null, last_error: error }).eq('id', r.id)
    return 'retry'
  }
  await admin.from('messages').update({ status: 'failed', error }).eq('id', messageId)
  await admin.from('campaign_recipients').update({ status: 'failed', claimed_at: null, last_error: error }).eq('id', r.id)
  return 'failed'
}
