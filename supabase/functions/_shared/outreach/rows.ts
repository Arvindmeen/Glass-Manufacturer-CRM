/**
 * camelCase (app) ↔ snake_case (SQL) mapping for the outreach tables.
 * Pure functions, shared by the browser adapter and the edge functions.
 */
import type { Lead, OutreachClient, Product, SendingDomain, Template } from './types.ts'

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
export const DOMAIN_KEYS: (keyof SendingDomain)[] = ['id', 'clientId', 'domain', 'fromName', 'fromEmail', 'replyTo', 'dailyLimit', 'providerStatus', 'active', 'createdAt', 'updatedAt']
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

export const domainFromRow = (r: Record<string, unknown>) => fromRow<SendingDomain>(r, DOMAIN_KEYS)
export const leadFromRow = (r: Record<string, unknown>) => {
  const l = fromRow<Lead>(r, LEAD_KEYS)
  return { ...l, tags: l.tags ?? [], custom: l.custom ?? {} }
}
export const productFromRow = (r: Record<string, unknown>) => {
  const p = fromRow<Product>(r, PRODUCT_KEYS)
  return { ...p, features: p.features ?? [], links: p.links ?? [] }
}
export const templateFromRow = (r: Record<string, unknown>) => fromRow<Template>(r, TEMPLATE_KEYS)
