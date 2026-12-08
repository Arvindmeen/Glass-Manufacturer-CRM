/**
 * camelCase (app) ↔ snake_case (SQL) mapping for the outreach tables.
 * Pure functions, shared by the browser adapter and the edge functions.
 */
import type { Campaign, CampaignBlock, Lead, OutreachClient, Product, Recipient, SendingDomain, Suppression, Template } from './types.ts'

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const camel = (k: string) => k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase())

/** Fields that exist only in the browser and never go to the database. */
const LOCAL_ONLY = new Set<string>([])

export function toRow(obj: object): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) if (!LOCAL_ONLY.has(k)) row[snake(k)] = v
  return row
}

export function fromRow<T>(row: Record<string, unknown>, keep: (keyof T)[]): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    const ck = camel(k)
    if ((keep as string[]).includes(ck)) out[ck] = v
  }
  return out as T
}

export const CLIENT_KEYS: (keyof OutreachClient)[] = ['id', 'name', 'slug', 'companyName', 'companyAddress', 'website', 'timezone', 'sendDays', 'sendStart', 'sendEnd', 'spacingMinSec', 'spacingMaxSec', 'maxPerRecipientDomainPerDay', 'bouncePauseRate', 'complaintPauseRate', 'allowRepeatContact', 'trackClicks', 'archived', 'createdAt', 'updatedAt']
export const DOMAIN_KEYS: (keyof SendingDomain)[] = ['id', 'clientId', 'domain', 'fromName', 'fromEmail', 'replyTo', 'receiveReplies', 'forwardTo', 'dailyLimit', 'providerStatus', 'active', 'createdAt', 'updatedAt']
export const LEAD_KEYS: (keyof Lead)[] = ['id', 'clientId', 'companyName', 'uid', 'legalForm', 'address', 'canton', 'purpose', 'website', 'email', 'contactName', 'source', 'researchNote', 'tags', 'custom', 'createdAt', 'updatedAt']
export const PRODUCT_KEYS: (keyof Product)[] = ['id', 'clientId', 'name', 'description', 'features', 'links', 'createdAt', 'updatedAt']
export const TEMPLATE_KEYS: (keyof Template)[] = ['id', 'clientId', 'name', 'subject', 'body', 'productId', 'archived', 'createdAt', 'updatedAt']

const hhmm = (v: unknown) => String(v ?? '').slice(0, 5)

export function clientFromRow(r: Record<string, unknown>): OutreachClient {
  const c = fromRow<OutreachClient>(r, CLIENT_KEYS)
  return {
    ...c,
    sendStart: hhmm(c.sendStart),
    sendEnd: hhmm(c.sendEnd),
    // numeric columns come back as strings
    bouncePauseRate: Number(c.bouncePauseRate),
    complaintPauseRate: Number(c.complaintPauseRate),
    sendDays: (c.sendDays ?? []).map(Number),
    // column added in phase 5; older rows / caches default to on
    trackClicks: c.trackClicks ?? true,
  }
}

export const domainFromRow = (r: Record<string, unknown>) => {
  const d = fromRow<SendingDomain>(r, DOMAIN_KEYS)
  return { ...d, receiveReplies: d.receiveReplies ?? false, forwardTo: d.forwardTo ?? '' }
}
export const leadFromRow = (r: Record<string, unknown>) => {
  const l = fromRow<Lead>(r, LEAD_KEYS)
  return { ...l, tags: l.tags ?? [], custom: l.custom ?? {} }
}
export const productFromRow = (r: Record<string, unknown>) => {
  const p = fromRow<Product>(r, PRODUCT_KEYS)
  return { ...p, features: p.features ?? [], links: p.links ?? [] }
}
export const templateFromRow = (r: Record<string, unknown>) => fromRow<Template>(r, TEMPLATE_KEYS)

export const CAMPAIGN_KEYS: (keyof Campaign)[] = ['id', 'clientId', 'name', 'status', 'templateIds', 'domainIds', 'leadFilter', 'dryRun', 'pauseReason', 'startedAt', 'completedAt', 'createdAt', 'updatedAt']
export const RECIPIENT_KEYS: (keyof Recipient)[] = ['id', 'campaignId', 'clientId', 'leadId', 'email', 'templateId', 'position', 'status', 'skipReason', 'domainId', 'messageId', 'attempts', 'lastError', 'notBefore', 'sentAt', 'createdAt']
export const SUPPRESSION_KEYS: (keyof Suppression)[] = ['clientId', 'email', 'reason', 'note', 'createdAt']
export const CAMPAIGN_BLOCK_KEYS: (keyof CampaignBlock)[] = ['campaignId', 'clientId', 'entry', 'note', 'createdAt']

export const campaignFromRow = (r: Record<string, unknown>): Campaign => {
  const c = fromRow<Campaign>(r, CAMPAIGN_KEYS)
  const f = (c.leadFilter ?? {}) as Partial<Campaign['leadFilter']>
  return {
    ...c,
    templateIds: c.templateIds ?? [],
    domainIds: c.domainIds ?? [],
    pauseReason: c.pauseReason ?? '',
    leadFilter: { search: f.search ?? '', cantons: f.cantons ?? [], tags: f.tags ?? [], sources: f.sources ?? [], excludedLeadIds: f.excludedLeadIds ?? [] },
  }
}
export const recipientFromRow = (r: Record<string, unknown>) => fromRow<Recipient>(r, RECIPIENT_KEYS)
export const suppressionFromRow = (r: Record<string, unknown>) => fromRow<Suppression>(r, SUPPRESSION_KEYS)
export const campaignBlockFromRow = (r: Record<string, unknown>): CampaignBlock => {
  const b = fromRow<CampaignBlock>(r, CAMPAIGN_BLOCK_KEYS)
  return { ...b, note: b.note ?? '' }
}
