/**
 * Campaign queue rules, shared by the campaign builder (dry-run preview, finish estimate) and
 * the send-queue edge function (sending window, daily boundary, spacing). Pure functions.
 */
import type { Campaign, Lead, LeadFilter, OutreachClient, SendingDomain } from './types.ts'

/* ---------- time in the client's timezone ---------- */

export interface ZonedParts {
  year: number
  month: number
  day: number
  /** ISO weekday, 1 = Monday … 7 = Sunday. */
  weekday: number
  /** Minutes since local midnight. */
  minutes: number
  /** YYYY-MM-DD (local). */
  ymd: string
}

const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }

export function zonedParts(at: Date, timeZone: string): ZonedParts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short',
  })
  const p = Object.fromEntries(f.formatToParts(at).map((x) => [x.type, x.value]))
  const year = Number(p.year), month = Number(p.month), day = Number(p.day)
  return {
    year, month, day,
    weekday: WEEKDAYS[p.weekday ?? ''] ?? 1,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    ymd: `${p.year}-${p.month}-${p.day}`,
  }
}

const hhmmToMinutes = (s: string) => {
  const [h, m] = s.split(':').map(Number)
  return (h || 0) * 60 + (m || 0)
}

/** Is `at` inside the client's sending window (send days, start ≤ time < end, client timezone)? */
export function inSendWindow(client: Pick<OutreachClient, 'timezone' | 'sendDays' | 'sendStart' | 'sendEnd'>, at: Date): boolean {
  const z = zonedParts(at, client.timezone || 'Europe/Zurich')
  if (!client.sendDays.includes(z.weekday)) return false
  return z.minutes >= hhmmToMinutes(client.sendStart) && z.minutes < hhmmToMinutes(client.sendEnd)
}

/** UTC instant of local midnight (start of "today" for daily limits) in the timezone. */
export function dayStartUtc(timeZone: string, at: Date): Date {
  const z = zonedParts(at, timeZone)
  const midnightAsUtc = Date.UTC(z.year, z.month - 1, z.day)
  // The offset must be the one at midnight, not at `at`: on the days the clocks change they differ
  // (e.g. Zurich 28 Mar 2027: midnight is still UTC+1, noon is UTC+2). Guess with the offset at `at`,
  // then correct with the offset at the guessed instant.
  const first = midnightAsUtc - zoneOffsetMs(timeZone, at)
  return new Date(midnightAsUtc - zoneOffsetMs(timeZone, new Date(first)))
}

/** Offset of the zone at an instant: local wall clock read as UTC minus the real instant. */
function zoneOffsetMs(timeZone: string, at: Date) {
  const z = zonedParts(at, timeZone)
  const localAsUtc = Date.UTC(z.year, z.month - 1, z.day, Math.floor(z.minutes / 60), z.minutes % 60, at.getUTCSeconds())
  return Math.round((localAsUtc - at.getTime()) / 60000) * 60000
}

/** Random gap before the next send from the same domain, at least 5 s. */
export function spacingMs(client: Pick<OutreachClient, 'spacingMinSec' | 'spacingMaxSec'>, rnd: () => number = Math.random) {
  const min = Math.max(0, client.spacingMinSec)
  const max = Math.max(min, client.spacingMaxSec)
  return Math.max(5, min + rnd() * (max - min)) * 1000
}

/* ---------- capacity and finish estimate ---------- */

/** Emails one domain can send per day: its limit, or fewer when spacing does not leave room for more. */
export function domainPerDay(client: OutreachClient, domain: Pick<SendingDomain, 'dailyLimit'>) {
  const windowSec = Math.max(0, hhmmToMinutes(client.sendEnd) - hhmmToMinutes(client.sendStart)) * 60
  const avgGap = Math.max(5, (client.spacingMinSec + client.spacingMaxSec) / 2)
  return Math.min(domain.dailyLimit, Math.floor(windowSec / avgGap) + (windowSec > 0 ? 1 : 0))
}

export interface Estimate {
  perDay: number
  /** Sending days needed. */
  days: number
  /** Local date (YYYY-MM-DD) of the last sending day, null when nothing can be sent. */
  finish: string | null
}

/**
 * When will `count` emails be out? Walks the calendar over the client's send days; today counts
 * only while the window is not over. Approximation: assumes full capacity on every send day.
 */
/** Part of an address after the @ (lower case). */
export const recipientDomain = (email: string) => email.slice(email.lastIndexOf('@') + 1).trim().toLowerCase()

/**
 * Sending days the per-recipient-domain cap needs on its own: e.g. 3 leads at one company with
 * a cap of 1 per day take at least 3 days, however many sending domains there are.
 */
export function capDays(emails: string[], cap: number | null): number {
  if (!cap || cap <= 0) return 0
  const per = new Map<string, number>()
  for (const e of emails) per.set(recipientDomain(e), (per.get(recipientDomain(e)) ?? 0) + 1)
  return Math.max(0, ...[...per.values()].map((n) => Math.ceil(n / cap)))
}

/**
 * Days until `count` emails are out. `emails` (optional) adds the per-recipient-domain cap; `usedToday` is the
 * number of emails these sending domains already sent today, which leaves less (or nothing) of today's limit.
 */
export function estimateFinish(count: number, client: OutreachClient, domains: Pick<SendingDomain, 'dailyLimit' | 'active'>[], from: Date, emails?: string[], usedToday = 0): Estimate {
  const perDay = domains.filter((d) => d.active).reduce((n, d) => n + domainPerDay(client, d), 0)
  const minDays = emails ? capDays(emails, client.maxPerRecipientDomainPerDay) : 0
  if (count <= 0) return { perDay, days: 0, finish: null }
  if (perDay <= 0 || client.sendDays.length === 0) return { perDay, days: 0, finish: null }
  let left = count
  let days = 0
  const tz = client.timezone || 'Europe/Zurich'
  const end = hhmmToMinutes(client.sendEnd)
  for (let i = 0; i < 3660; i++) {
    const at = new Date(from.getTime() + i * 86400_000)
    const z = zonedParts(at, tz)
    if (!client.sendDays.includes(z.weekday)) continue
    if (i === 0 && z.minutes >= end) continue
    const capacity = i === 0 ? perDay - usedToday : perDay
    if (capacity <= 0) continue
    left -= capacity
    days++
    if (left <= 0 && days >= minDays) return { perDay, days, finish: z.ymd }
  }
  return { perDay, days, finish: null }
}

/* ---------- recipient plan (builder + dry-run preview) ---------- */

export const emptyFilter = (): LeadFilter => ({ search: '', cantons: [], tags: [], sources: [], excludedLeadIds: [] })

export function matchesFilter(lead: Lead, f: LeadFilter) {
  if (f.cantons.length && !f.cantons.includes(lead.canton)) return false
  if (f.sources.length && !f.sources.includes(lead.source)) return false
  if (f.tags.length && !f.tags.some((t) => lead.tags.includes(t))) return false
  const q = f.search.trim().toLowerCase()
  if (q && ![lead.companyName, lead.email, lead.address, lead.purpose, lead.contactName].some((v) => v.toLowerCase().includes(q))) return false
  return true
}

/** Leads chosen by the filter, minus the ones unticked by hand. */
export const selectLeads = (leads: Lead[], f: LeadFilter) => {
  const out = new Set(f.excludedLeadIds)
  return leads.filter((l) => matchesFilter(l, f) && !out.has(l.id))
}

export type SkipReason = 'no_email' | 'duplicate' | 'suppressed' | 'blocked' | 'already_contacted' | 'missing'

/**
 * Block-list entries that match an address: the address itself and `@domain` for its domain and every
 * parent domain (`a@mail.firma.ch` → `a@mail.firma.ch`, `@mail.firma.ch`, `@firma.ch`), never a bare `@ch`.
 */
export function blockKeys(email: string): string[] {
  const e = email.trim().toLowerCase()
  const at = e.lastIndexOf('@')
  if (at < 0) return e ? [e] : []
  const keys = [e]
  const parts = e.slice(at + 1).split('.')
  for (let i = 0; i < parts.length - 1; i++) keys.push('@' + parts.slice(i).join('.'))
  return keys
}

/** Whether a block list (addresses and `@domain` entries) covers this address. */
export const isBlocked = (list: Set<string>, email: string) => blockKeys(email).some((k) => list.has(k))

export interface PlannedRecipient {
  lead: Lead
  email: string
  templateId: string | null
  status: 'queued' | 'skipped'
  skipReason: string
}

/**
 * Who gets which variant. Skipped leads are listed with a reason (shown in the dry-run and stored);
 * variants rotate over the queued leads only, so A/B stay balanced.
 */
export function planRecipients(input: {
  leads: Lead[]
  templateIds: string[]
  /** The client's suppression list: addresses and `@domain` entries, all campaigns. */
  suppressed: Set<string>
  /** This campaign's own block list (same kind of entries). */
  blocked?: Set<string>
  contacted: Set<string>
  allowRepeat: boolean
  /** Required placeholders that are empty for this lead and template. */
  missingFor: (lead: Lead, templateId: string) => string[]
}): PlannedRecipient[] {
  const seen = new Set<string>()
  const out: PlannedRecipient[] = []
  let n = 0
  for (const lead of input.leads) {
    const email = lead.email.trim().toLowerCase()
    const skip = (reason: string) => out.push({ lead, email, templateId: null, status: 'skipped', skipReason: reason })
    if (!email) { skip('no_email'); continue }
    if (seen.has(email)) { skip('duplicate'); continue }
    seen.add(email)
    if (isBlocked(input.suppressed, email)) { skip('suppressed'); continue }
    if (input.blocked && isBlocked(input.blocked, email)) { skip('blocked'); continue }
    if (!input.allowRepeat && input.contacted.has(email)) { skip('already_contacted'); continue }
    const templateId = input.templateIds[n % input.templateIds.length]
    if (!templateId) { skip('missing:template'); continue }
    const missing = input.missingFor(lead, templateId)
    if (missing.length) { skip(`missing:${missing.join(',')}`); continue }
    out.push({ lead, email, templateId, status: 'queued', skipReason: '' })
    n++
  }
  return out
}

/** Short code of a skip reason ("missing:company.name" → "missing"). */
export const skipCode = (reason: string) => reason.split(':', 1)[0] ?? ''

export const canEditCampaign = (c: Pick<Campaign, 'status'>) => c.status === 'draft'
