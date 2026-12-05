/**
 * Supabase adapter: maps the outreach store (camelCase) to the SQL tables (snake_case),
 * applies write operations and loads everything the signed-in user may see (RLS filters).
 */
import type { Lead, OutreachClient, OutreachDB, Product, SecretStatus, SendingDomain, Template } from '../types'
import { getSupabase } from './supabase'

export type Entity = 'clients' | 'domains' | 'leads' | 'products' | 'templates'

export const TABLE: Record<Entity, string> = {
  clients: 'clients',
  domains: 'sending_domains',
  leads: 'leads',
  products: 'products',
  templates: 'templates',
}

/** A write produced by a store mutation. Applied in order. */
export type Op =
  | { kind: 'insert'; entity: Entity; rows: object[] }
  | { kind: 'upsert'; entity: Entity; rows: object[] }
  | { kind: 'delete'; entity: Entity; ids: string[] }
  | { kind: 'secret'; clientId: string; key: string | null }

/* ---------- mapping ---------- */

const snake = (k: string) => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)
const camel = (k: string) => k.replace(/_([a-z])/g, (_m, c: string) => c.toUpperCase())

/** Fields that exist only in the browser and never go to the database. */
const LOCAL_ONLY = new Set<string>([])

export function toRow(obj: object): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(obj)) if (!LOCAL_ONLY.has(k)) row[snake(k)] = v
  return row
}

function fromRow<T>(row: Record<string, unknown>, keep: (keyof T)[]): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(row)) {
    const ck = camel(k)
    if ((keep as string[]).includes(ck)) out[ck] = v
  }
  return out as T
}

const CLIENT_KEYS: (keyof OutreachClient)[] = ['id', 'name', 'slug', 'companyName', 'companyAddress', 'website', 'timezone', 'sendDays', 'sendStart', 'sendEnd', 'spacingMinSec', 'spacingMaxSec', 'maxPerRecipientDomainPerDay', 'bouncePauseRate', 'complaintPauseRate', 'allowRepeatContact', 'archived', 'createdAt', 'updatedAt']
const DOMAIN_KEYS: (keyof SendingDomain)[] = ['id', 'clientId', 'domain', 'fromName', 'fromEmail', 'replyTo', 'dailyLimit', 'providerStatus', 'active', 'createdAt', 'updatedAt']
const LEAD_KEYS: (keyof Lead)[] = ['id', 'clientId', 'companyName', 'uid', 'legalForm', 'address', 'canton', 'purpose', 'website', 'email', 'contactName', 'source', 'researchNote', 'tags', 'custom', 'createdAt', 'updatedAt']
const PRODUCT_KEYS: (keyof Product)[] = ['id', 'clientId', 'name', 'description', 'features', 'links', 'createdAt', 'updatedAt']
const TEMPLATE_KEYS: (keyof Template)[] = ['id', 'clientId', 'name', 'subject', 'body', 'productId', 'archived', 'createdAt', 'updatedAt']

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
  }
}

/* ---------- writes ---------- */

const CHUNK = 500

async function applyOne(op: Op) {
  const sb = await getSupabase()
  if (op.kind === 'secret') {
    if (op.key === null) {
      const { error } = await sb.rpc('delete_client_secret', { cid: op.clientId, prov: 'resend' })
      if (error) throw error
    } else {
      const { error } = await sb.rpc('set_client_secret', { cid: op.clientId, prov: 'resend', key: op.key })
      if (error) throw error
    }
    return
  }
  const table = TABLE[op.entity]
  if (op.kind === 'insert' || op.kind === 'upsert') {
    for (let i = 0; i < op.rows.length; i += CHUNK) {
      const rows = op.rows.slice(i, i + CHUNK).map(toRow)
      // Plain insert for new clients and no .select(): a client is readable (RLS) only after the owner trigger has run.
      const { error } = op.kind === 'insert' ? await sb.from(table).insert(rows) : await sb.from(table).upsert(rows)
      if (error) throw error
    }
  } else {
    for (let i = 0; i < op.ids.length; i += CHUNK) {
      const { error } = await sb.from(table).delete().in('id', op.ids.slice(i, i + CHUNK))
      if (error) throw error
    }
  }
}

/** Writes are serialised so they reach the database in the order they were made. */
let queue: Promise<unknown> = Promise.resolve()
export function applyOps(ops: Op[]): Promise<void> {
  const run = queue.then(async () => {
    for (const op of ops) await applyOne(op)
  })
  queue = run.catch(() => undefined)
  return run
}

/* ---------- reads ---------- */

async function selectAll(table: string): Promise<Record<string, unknown>[]> {
  const sb = await getSupabase()
  const out: Record<string, unknown>[] = []
  const page = 1000
  for (let from = 0; ; from += page) {
    const { data, error } = await sb.from(table).select('*').order('created_at').order('id').range(from, from + page - 1)
    if (error) throw error
    out.push(...(data ?? []))
    if (!data || data.length < page) return out
  }
}

export async function loadRemote(): Promise<OutreachDB> {
  const [clients, domains, leads, products, templates] = await Promise.all([
    selectAll(TABLE.clients),
    selectAll(TABLE.domains),
    selectAll(TABLE.leads),
    selectAll(TABLE.products),
    selectAll(TABLE.templates),
  ])
  const sb = await getSupabase()
  const secrets: SecretStatus[] = []
  await Promise.all(
    clients.map(async (c) => {
      const { data } = await sb.rpc('client_secret_status', { cid: c.id })
      for (const s of (data ?? []) as { provider: string; key_hint: string; updated_at: string }[]) {
        if (s.key_hint) secrets.push({ clientId: String(c.id), provider: 'resend', keyHint: s.key_hint, updatedAt: s.updated_at })
      }
    }),
  )
  return {
    clients: clients.map(clientFromRow),
    domains: domains.map((r) => fromRow<SendingDomain>(r, DOMAIN_KEYS)),
    leads: leads.map((r) => fromRow<Lead>(r, LEAD_KEYS)),
    products: products.map((r) => fromRow<Product>(r, PRODUCT_KEYS)),
    templates: templates.map((r) => fromRow<Template>(r, TEMPLATE_KEYS)),
    secrets,
  }
}
