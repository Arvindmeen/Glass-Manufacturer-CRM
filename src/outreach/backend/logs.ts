/**
 * Read-only queries for the per-email log (messages, provider events, link clicks). Loaded on
 * demand instead of into the store, because these tables grow with every email.
 */
import { getSupabase } from './supabase'

export interface MessageRow {
  id: string
  kind: string
  campaignId: string | null
  templateId: string | null
  leadId: string | null
  recipientId: string | null
  toEmail: string
  fromEmail: string
  subject: string
  status: string
  error: string
  links: { url: string; label: string }[]
  createdAt: string
  sentAt: string | null
  deliveredAt: string | null
  openedAt: string | null
  bouncedAt: string | null
  complainedAt: string | null
  repliedAt: string | null
  bounceType: string
}

export interface LogEntry {
  at: string
  type: string
  detail: string
}

const toMessage = (r: Record<string, unknown>): MessageRow => ({
  id: String(r.id),
  kind: String(r.kind ?? 'campaign'),
  campaignId: (r.campaign_id as string | null) ?? null,
  templateId: (r.template_id as string | null) ?? null,
  leadId: (r.lead_id as string | null) ?? null,
  recipientId: (r.recipient_id as string | null) ?? null,
  toEmail: String(r.to_email ?? ''),
  fromEmail: String(r.from_email ?? ''),
  subject: String(r.subject ?? ''),
  status: String(r.status ?? ''),
  error: String(r.error ?? ''),
  links: Array.isArray(r.links) ? (r.links as MessageRow['links']) : [],
  createdAt: String(r.created_at ?? ''),
  sentAt: (r.sent_at as string | null) ?? null,
  deliveredAt: (r.delivered_at as string | null) ?? null,
  openedAt: (r.opened_at as string | null) ?? null,
  bouncedAt: (r.bounced_at as string | null) ?? null,
  complainedAt: (r.complained_at as string | null) ?? null,
  repliedAt: (r.replied_at as string | null) ?? null,
  bounceType: String(r.bounce_type ?? ''),
})

/** Delivery state of every email of a campaign, by recipient id. */
export async function loadCampaignMessages(campaignId: string): Promise<Map<string, MessageRow>> {
  const sb = await getSupabase()
  const out = new Map<string, MessageRow>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('messages').select('*').eq('campaign_id', campaignId).order('created_at').order('id').range(from, from + 999)
    if (error) throw error
    for (const r of data ?? []) {
      const m = toMessage(r)
      if (m.recipientId) out.set(m.recipientId, m)
    }
    if (!data || data.length < 1000) return out
  }
}

/** One email with its timeline: handed over, provider events, clicks (newest last). */
export async function loadMessageLog(messageId: string): Promise<{ message: MessageRow; entries: LogEntry[] } | null> {
  const sb = await getSupabase()
  const [m, ev, cl] = await Promise.all([
    sb.from('messages').select('*').eq('id', messageId).maybeSingle(),
    sb.from('message_events').select('type, occurred_at, data').eq('message_id', messageId).order('occurred_at'),
    sb.from('link_clicks').select('url, clicked_at').eq('message_id', messageId).order('clicked_at'),
  ])
  if (m.error || !m.data) return null
  const message = toMessage(m.data)
  const entries: LogEntry[] = []
  entries.push({ at: message.createdAt, type: 'created', detail: message.subject })
  if (message.sentAt) entries.push({ at: message.sentAt, type: message.status === 'simulated' ? 'simulated' : 'handed_over', detail: '' })
  if (message.status === 'failed') entries.push({ at: message.sentAt ?? message.createdAt, type: 'failed', detail: message.error })
  for (const e of (ev.data ?? []) as { type: string; occurred_at: string; data: Record<string, unknown> }[]) {
    const bounce = e.data?.bounce as { type?: string; message?: string } | undefined
    const detail = e.type === 'bounced' ? [bounce?.type, bounce?.message].filter(Boolean).join(' – ') : e.type === 'clicked' ? String(e.data?.link ?? '') : e.type === 'unsubscribed' ? String(e.data?.via ?? '') : e.type === 'replied' || e.type === 'auto_reply' ? String(e.data?.snippet ?? '') : ''
    entries.push({ at: e.occurred_at, type: e.type, detail })
  }
  for (const c of (cl.data ?? []) as { url: string; clicked_at: string }[]) entries.push({ at: c.clicked_at, type: 'link_click', detail: c.url })
  entries.sort((a, b) => a.at.localeCompare(b.at))
  return { message, entries }
}

export interface StatsQuery {
  clientId?: string
  campaignId?: string
  /** ISO start (inclusive) and end (exclusive) of the period, on message creation time. */
  from: string
  to: string
}

export interface StatsData {
  messages: MessageRow[]
  clicks: { messageId: string; linkIndex: number; url: string; at: string }[]
  /** Message ids with an unsubscribe event. */
  unsubscribed: Set<string>
  /** Replies received in the period (newest first). */
  replies: ReplyRow[]
}

export interface ReplyRow {
  id: string
  clientId: string
  messageId: string | null
  campaignId: string | null
  leadId: string | null
  templateId: string | null
  fromEmail: string
  fromName: string
  subject: string
  snippet: string
  autoReply: boolean
  forwardedTo: string
  forwardError: string
  receivedAt: string
}

const toReply = (r: Record<string, unknown>): ReplyRow => ({
  id: String(r.id),
  clientId: String(r.client_id ?? ''),
  messageId: (r.message_id as string | null) ?? null,
  campaignId: (r.campaign_id as string | null) ?? null,
  leadId: (r.lead_id as string | null) ?? null,
  templateId: (r.template_id as string | null) ?? null,
  fromEmail: String(r.from_email ?? ''),
  fromName: String(r.from_name ?? ''),
  subject: String(r.subject ?? ''),
  snippet: String(r.snippet ?? ''),
  autoReply: Boolean(r.auto_reply),
  forwardedTo: String(r.forwarded_to ?? ''),
  forwardError: String(r.forward_error ?? ''),
  receivedAt: String(r.received_at ?? ''),
})

/** Replies of a period (table may be missing before migration 10: then none). */
async function loadReplies(q: StatsQuery): Promise<ReplyRow[]> {
  const sb = await getSupabase()
  let r = sb.from('replies').select('*').gte('received_at', q.from).lt('received_at', q.to)
  if (q.clientId) r = r.eq('client_id', q.clientId)
  if (q.campaignId) r = r.eq('campaign_id', q.campaignId)
  const { data, error } = await r.order('received_at', { ascending: false }).limit(200)
  if (error) return []
  return (data ?? []).map(toReply)
}

async function pages<T>(fetchPage: (from: number) => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const out: T[] = []
  for (let from = 0; ; from += 1000) {
    const { data, error } = await fetchPage(from)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < 1000) return out
  }
}

/** Campaign emails of a period with their clicks and unsubscribes (for the dashboard). */
export async function loadStats(q: StatsQuery): Promise<StatsData> {
  const sb = await getSupabase()
  const rows = await pages<Record<string, unknown>>((from) => {
    let r = sb.from('messages').select('*').eq('kind', 'campaign').gte('created_at', q.from).lt('created_at', q.to)
    if (q.clientId) r = r.eq('client_id', q.clientId)
    if (q.campaignId) r = r.eq('campaign_id', q.campaignId)
    // id as tie-breaker: rows with the same time must not shift between pages
    return r.order('created_at').order('id').range(from, from + 999)
  })
  const messages = rows.map(toMessage)
  const replies = await loadReplies(q)
  if (!messages.length) return { messages, clicks: [], unsubscribed: new Set(), replies }
  // clicks and unsubscribes happen after the email was created: same start, no end
  const [clickRows, unsubRows] = await Promise.all([
    pages<{ message_id: string; link_index: number; url: string; clicked_at: string }>((from) => {
      let r = sb.from('link_clicks').select('message_id, link_index, url, clicked_at').gte('clicked_at', q.from)
      if (q.clientId) r = r.eq('client_id', q.clientId)
      return r.order('clicked_at').order('id').range(from, from + 999)
    }),
    pages<{ message_id: string }>((from) => {
      let r = sb.from('message_events').select('message_id').eq('type', 'unsubscribed').gte('occurred_at', q.from)
      if (q.clientId) r = r.eq('client_id', q.clientId)
      return r.order('occurred_at').order('id').range(from, from + 999)
    }),
  ])
  const ids = new Set(messages.map((m) => m.id))
  return {
    messages,
    clicks: clickRows.filter((c) => ids.has(c.message_id)).map((c) => ({ messageId: c.message_id, linkIndex: c.link_index, url: c.url, at: c.clicked_at })),
    unsubscribed: new Set(unsubRows.map((u) => u.message_id).filter((id) => ids.has(id))),
    replies,
  }
}

export interface LeadTimelineEntry extends LogEntry {
  messageId: string
  subject: string
  campaignId: string | null
}

/** Everything that happened with one lead: every email (test emails too) with its events and clicks. */
export async function loadLeadTimeline(leadId: string): Promise<{ messages: MessageRow[]; entries: LeadTimelineEntry[] }> {
  const sb = await getSupabase()
  const { data, error } = await sb.from('messages').select('*').eq('lead_id', leadId).order('created_at').limit(500)
  if (error) throw error
  const messages = (data ?? []).map(toMessage)
  if (!messages.length) return { messages, entries: [] }
  const logs = await Promise.all(messages.map((m) => loadMessageLog(m.id)))
  const entries: LeadTimelineEntry[] = []
  logs.forEach((l, i) => {
    const m = messages[i]
    if (!m) return
    for (const e of l?.entries ?? []) entries.push({ ...e, messageId: m.id, subject: m.subject, campaignId: m.campaignId })
  })
  entries.sort((a, b) => a.at.localeCompare(b.at))
  return { messages, entries }
}
