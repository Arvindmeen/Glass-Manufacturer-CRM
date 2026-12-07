/**
 * Read-only queries for the per-email log (messages, provider events, link clicks). Loaded on
 * demand instead of into the store, because these tables grow with every email.
 */
import { getSupabase } from './supabase'

export interface MessageRow {
  id: string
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
  bounceType: string
}

export interface LogEntry {
  at: string
  type: string
  detail: string
}

const toMessage = (r: Record<string, unknown>): MessageRow => ({
  id: String(r.id),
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
  bounceType: String(r.bounce_type ?? ''),
})

/** Delivery state of every email of a campaign, by recipient id. */
export async function loadCampaignMessages(campaignId: string): Promise<Map<string, MessageRow>> {
  const sb = await getSupabase()
  const out = new Map<string, MessageRow>()
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb.from('messages').select('*').eq('campaign_id', campaignId).order('created_at').range(from, from + 999)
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
    const detail = e.type === 'bounced' ? [bounce?.type, bounce?.message].filter(Boolean).join(' – ') : e.type === 'clicked' ? String(e.data?.link ?? '') : e.type === 'unsubscribed' ? String(e.data?.via ?? '') : ''
    entries.push({ at: e.occurred_at, type: e.type, detail })
  }
  for (const c of (cl.data ?? []) as { url: string; clicked_at: string }[]) entries.push({ at: c.clicked_at, type: 'link_click', detail: c.url })
  entries.sort((a, b) => a.at.localeCompare(b.at))
  return { message, entries }
}
