/**
 * Dashboard numbers from the raw rows (messages, link clicks, unsubscribe events). Pure, tested.
 * Rates are over emails handed to the provider ("sent"); opens are only an indicator.
 */

export interface StatMessage {
  id: string
  campaignId: string | null
  templateId: string | null
  status: string
  openedAt: string | null
  /** First real (not automatic) reply. */
  repliedAt?: string | null
  links: { url: string; label: string }[]
}

export interface StatClick {
  messageId: string
  linkIndex: number
  url: string
}

export interface LinkStat {
  url: string
  label: string
  total: number
  unique: number
}

export interface Totals {
  sent: number
  simulated: number
  failed: number
  delivered: number
  bounced: number
  complained: number
  unsubscribed: number
  opened: number
  /** Emails with a real reply. */
  replied: number
  /** Emails with at least one link click. */
  clicked: number
  clicks: number
}

const HANDED = new Set(['sent', 'delivered', 'bounced', 'complained'])

export const emptyTotals = (): Totals => ({ sent: 0, simulated: 0, failed: 0, delivered: 0, bounced: 0, complained: 0, unsubscribed: 0, opened: 0, replied: 0, clicked: 0, clicks: 0 })

export function totals(messages: StatMessage[], clicks: StatClick[], unsubscribed: Set<string>): Totals {
  const t = emptyTotals()
  const ids = new Set(messages.map((m) => m.id))
  const clickedIds = new Set<string>()
  for (const c of clicks) {
    if (!ids.has(c.messageId)) continue
    t.clicks++
    clickedIds.add(c.messageId)
  }
  for (const m of messages) {
    if (HANDED.has(m.status)) t.sent++
    if (m.status === 'simulated') t.simulated++
    if (m.status === 'failed') t.failed++
    // delivered counts emails that bounced later as not delivered
    if (m.status === 'delivered' || m.status === 'complained') t.delivered++
    if (m.status === 'bounced') t.bounced++
    if (m.status === 'complained') t.complained++
    if (m.openedAt && HANDED.has(m.status)) t.opened++
    if (m.repliedAt && m.status !== 'simulated') t.replied++
    if (unsubscribed.has(m.id)) t.unsubscribed++
    if (clickedIds.has(m.id)) t.clicked++
  }
  return t
}

/** Share of sent emails, e.g. 0.034; null when nothing was sent. */
export const rate = (n: number, t: Totals) => (t.sent ? n / t.sent : null)

export const pct = (r: number | null, digits = 1) => (r === null ? '—' : `${(r * 100).toFixed(digits)}%`)

/** Clicks per link (by URL): total and unique (different emails). Sorted by total. */
export function linkStats(messages: StatMessage[], clicks: StatClick[]): LinkStat[] {
  const byId = new Map(messages.map((m) => [m.id, m]))
  const out = new Map<string, LinkStat & { emails: Set<string> }>()
  for (const c of clicks) {
    const m = byId.get(c.messageId)
    if (!m) continue
    const label = m.links[c.linkIndex]?.label ?? c.url
    const s = out.get(c.url) ?? { url: c.url, label, total: 0, unique: 0, emails: new Set<string>() }
    s.total++
    s.emails.add(c.messageId)
    s.unique = s.emails.size
    out.set(c.url, s)
  }
  return [...out.values()].map(({ emails: _e, ...s }) => s).sort((a, b) => b.total - a.total || a.url.localeCompare(b.url))
}

/** The same numbers split by template variant (templateId → totals). */
export function byVariant(messages: StatMessage[], clicks: StatClick[], unsubscribed: Set<string>): Map<string, Totals> {
  const groups = new Map<string, StatMessage[]>()
  for (const m of messages) {
    const k = m.templateId ?? ''
    groups.set(k, [...(groups.get(k) ?? []), m])
  }
  const out = new Map<string, Totals>()
  for (const [k, ms] of groups) out.set(k, totals(ms, clicks, unsubscribed))
  return out
}

/** Emails per day (local date of the client view) for a small bar chart. */
export function perDay(rows: { at: string | null }[], toYmd: (iso: string) => string): { day: string; n: number }[] {
  const m = new Map<string, number>()
  for (const r of rows) if (r.at) m.set(toYmd(r.at), (m.get(toYmd(r.at)) ?? 0) + 1)
  return [...m.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([day, n]) => ({ day, n }))
}
