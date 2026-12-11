import type { OutreachClient, SendingDomain } from './types'

/** Field-level problems; keys are field names, values are i18n keys. */
export type Problems = Partial<Record<string, 'out.err.required' | 'out.err.email' | 'out.err.domain' | 'out.err.fromDomain' | 'out.err.limit' | 'out.err.slug' | 'out.err.slugTaken' | 'out.err.domainTaken' | 'out.err.mainDomain' | 'out.err.time' | 'out.err.timezone' | 'out.err.website' | 'out.err.spacing' | 'out.err.rate' | 'out.err.days' | 'out.err.forwardLoop' | 'out.err.forwardNeeded'>>

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i
export const DOMAIN_RE = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}$/
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

/** "Müller & Söhne AG" → "muller-sohne-ag". */
export function slugify(name: string) {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 63)
}

export const normalizeDomain = (d: string) =>
  d.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '')

/**
 * Two-label domains (clientdomain.ch) are the client's main domain; sending should use a
 * subdomain (mail.clientdomain.ch) so a reputation problem never hits their normal email.
 * Known two-part public suffixes (co.uk …) need one more label.
 */
const TWO_PART_SUFFIXES = ['co.uk', 'org.uk', 'ac.uk', 'com.au', 'co.at', 'or.at', 'co.nz']
export function isSubdomain(domain: string) {
  const d = normalizeDomain(domain)
  const labels = d.split('.')
  const suffixLabels = TWO_PART_SUFFIXES.some((s) => d.endsWith('.' + s)) ? 2 : 1
  return labels.length > suffixLabels + 1
}

/** True when the browser/Deno Intl knows this IANA zone (an unknown zone would make the queue throw). */
export function isValidTimeZone(tz: string) {
  if (!tz.trim()) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz.trim() })
    return true
  } catch {
    return false
  }
}

export const WEBSITE_RE = /^(https?:\/\/)?([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}(:\d+)?(\/\S*)?$/i

export function validateClient(c: OutreachClient, others: OutreachClient[]): Problems {
  const p: Problems = {}
  if (!c.name.trim()) p.name = 'out.err.required'
  if (!c.slug) p.slug = 'out.err.required'
  else if (!SLUG_RE.test(c.slug)) p.slug = 'out.err.slug'
  else if (others.some((o) => o.id !== c.id && o.slug === c.slug)) p.slug = 'out.err.slugTaken'
  if (!TIME_RE.test(c.sendStart) || !TIME_RE.test(c.sendEnd) || c.sendStart >= c.sendEnd) p.sendWindow = 'out.err.time'
  if (!isValidTimeZone(c.timezone)) p.timezone = 'out.err.timezone'
  // shown as a link in every email footer: must be a real address (www.firma.ch or https://…)
  if (c.website.trim() && !WEBSITE_RE.test(c.website.trim())) p.website = 'out.err.website'
  if (c.sendDays.length === 0) p.sendDays = 'out.err.days'
  if (!(c.spacingMinSec >= 0) || !(c.spacingMaxSec >= c.spacingMinSec)) p.spacing = 'out.err.spacing'
  if (c.maxPerRecipientDomainPerDay !== null && !(c.maxPerRecipientDomainPerDay >= 1)) p.maxPerRecipientDomainPerDay = 'out.err.limit'
  if (!(c.bouncePauseRate > 0 && c.bouncePauseRate <= 1)) p.bouncePauseRate = 'out.err.rate'
  if (!(c.complaintPauseRate > 0 && c.complaintPauseRate <= 1)) p.complaintPauseRate = 'out.err.rate'
  return p
}

export function validateDomain(d: SendingDomain, others: SendingDomain[]): Problems {
  const p: Problems = {}
  const domain = normalizeDomain(d.domain)
  if (!domain) p.domain = 'out.err.required'
  else if (!DOMAIN_RE.test(domain)) p.domain = 'out.err.domain'
  else if (others.some((o) => o.id !== d.id && o.clientId === d.clientId && o.domain === domain)) p.domain = 'out.err.domainTaken'
  // send from a subdomain (mail.firma.ch), never the main domain; a domain saved before this rule may stay
  else if (!isSubdomain(domain) && !others.some((o) => o.id === d.id && o.domain === domain)) p.domain = 'out.err.mainDomain'
  const from = d.fromEmail.trim().toLowerCase()
  if (!from) p.fromEmail = 'out.err.required'
  else if (!EMAIL_RE.test(from)) p.fromEmail = 'out.err.email'
  else if (!p.domain && from.split('@')[1] !== domain) p.fromEmail = 'out.err.fromDomain'
  if (d.replyTo.trim() && !EMAIL_RE.test(d.replyTo.trim())) p.replyTo = 'out.err.email'
  const fwd = (d.forwardTo ?? '').trim()
  if (fwd && !EMAIL_RE.test(fwd)) p.forwardTo = 'out.err.email'
  else if (fwd && !p.domain && fwd.split('@')[1]?.toLowerCase() === domain) p.forwardTo = 'out.err.forwardLoop'
  else if (d.receiveReplies && !fwd && !d.replyTo.trim()) p.forwardTo = 'out.err.forwardNeeded'
  else if (d.receiveReplies && !fwd && !p.domain && d.replyTo.trim().split('@')[1]?.toLowerCase() === domain) p.forwardTo = 'out.err.forwardLoop'
  if (!Number.isInteger(d.dailyLimit) || d.dailyLimit < 1 || d.dailyLimit > 10000) p.dailyLimit = 'out.err.limit'
  return p
}

/** Resend keys start with "re_". */
export const RESEND_KEY_RE = /^re_[A-Za-z0-9_]{16,}$/

/**
 * Addresses in pasted text: anything with an @ counts; names, quotes, <…> and mailto: around it are dropped
 * (pasted from a mail program: "Hans Muster" <hans@firma.ch>), lower-cased, duplicates once.
 */
export function parseEmailList(text: string): string[] {
  const found = text.match(/[^\s,;<>"'()]*@[^\s,;<>"'()]*/g) ?? []
  return [...new Set(found.map((e) => e.replace(/^mailto:/i, '').toLowerCase()))]
}

/** A whole-domain block entry: `@firma.ch` (also covers `@mail.firma.ch`). */
export const DOMAIN_ENTRY_RE = /^@([a-z0-9](-?[a-z0-9])*\.)+[a-z]{2,}$/
export const isDomainEntry = (entry: string) => entry.startsWith('@')

/**
 * Entries for a block list from pasted text: addresses (`hans@firma.ch`, also `"Hans" <hans@firma.ch>`
 * or `mailto:`), and whole domains written as `@firma.ch`, `*@firma.ch` or just `firma.ch`.
 * Words without a dot or @ (names) are ignored; anything with an @ that is no valid entry counts as invalid.
 */
export function parseBlockList(text: string): { valid: string[]; invalid: string[] } {
  const valid = new Set<string>()
  const invalid = new Set<string>()
  for (const raw of text.toLowerCase().split(/[\s,;<>"'()[\]]+/)) {
    let tok = raw.replace(/^mailto:/, '').replace(/^\*@/, '@').replace(/^\.+|\.+$/g, '')
    if (!tok) continue
    if (!tok.includes('@')) {
      // a bare domain ("firma.ch", "https://www.firma.ch/") blocks the whole domain
      tok = tok.replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/.*$/, '')
      if (DOMAIN_ENTRY_RE.test('@' + tok)) valid.add('@' + tok)
      continue
    }
    if (tok.startsWith('@') ? DOMAIN_ENTRY_RE.test(tok) : EMAIL_RE.test(tok)) valid.add(tok)
    else invalid.add(tok)
  }
  return { valid: [...valid], invalid: [...invalid] }
}
