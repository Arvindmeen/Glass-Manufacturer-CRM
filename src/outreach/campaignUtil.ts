import type { TKey } from '../i18n'
import type { CampaignStatus, Recipient, RecipientStatus } from './types'

export function campaignCounts(rs: Recipient[]) {
  const by = {} as Record<RecipientStatus, number>
  for (const s of ['queued', 'sending', 'sent', 'simulated', 'skipped', 'failed', 'cancelled'] as RecipientStatus[]) by[s] = 0
  for (const r of rs) by[r.status]++
  const sendable = rs.length - by.skipped
  return { ...by, total: sendable, done: by.sent + by.simulated, open: by.queued + by.sending }
}

export const statusTone = (s: CampaignStatus) => (s === 'running' ? 'primary' : s === 'paused' ? 'warn' : s === 'completed' ? 'ok' : '')

const REASONS = ['no_email', 'duplicate', 'suppressed', 'blocked', 'already_contacted', 'missing', 'unknown', 'lead_deleted', 'template_deleted', 'replied'] as const

/** "missing:company.name,contact.name" → readable text. */
export function skipText(t: (k: TKey, v?: Record<string, string | number>) => string, reason: string) {
  const [code = '', rest = ''] = reason.split(/:(.*)/s)
  if ((REASONS as readonly string[]).includes(code)) return t(`out.skip.${code as (typeof REASONS)[number]}`, { list: rest.replace(/,/g, ', ') })
  return reason
}

const PAUSES = ['footer_incomplete', 'no_provider_key', 'no_active_domain', 'client_missing', 'provider_auth', 'bounce_rate', 'complaint_rate'] as const

export function pauseText(t: (k: TKey, v?: Record<string, string | number>) => string, reason: string) {
  if (!reason) return t('out.pause.manual')
  const [code = '', rest = ''] = reason.split(/:\s?(.*)/s)
  if ((PAUSES as readonly string[]).includes(code)) return t(`out.pause.${code as (typeof PAUSES)[number]}`, { message: rest })
  return reason
}

/** Date and time of an ISO timestamp (formatDate in lib/format is date-only). */
export const fmtDateTime = (iso: string, locale: string, short = false) =>
  new Date(iso).toLocaleString(locale, { dateStyle: short ? 'short' : 'medium', timeStyle: 'short' })

const EVENTS = ['created', 'handed_over', 'simulated', 'failed', 'sent', 'delivered', 'delivery_delayed', 'bounced', 'complained', 'opened', 'clicked', 'link_click', 'unsubscribed', 'replied', 'auto_reply'] as const
export const EVENT_TONE: Record<string, string> = { delivered: 'ok', bounced: 'danger', complained: 'danger', failed: 'danger', unsubscribed: 'warn', link_click: 'primary', clicked: 'primary', delivery_delayed: 'warn', replied: 'ok' }

/** Readable name of a message event type (timeline entries). */
export const eventLabel = (t: (k: TKey) => string, type: string) =>
  (EVENTS as readonly string[]).includes(type) ? t(`out.ev.${type as (typeof EVENTS)[number]}`) : type
