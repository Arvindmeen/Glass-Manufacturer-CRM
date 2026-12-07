/**
 * Supabase adapter: maps the outreach store (camelCase) to the SQL tables (snake_case),
 * applies write operations and loads everything the signed-in user may see (RLS filters).
 */
import type { OutreachDB, SecretStatus } from '../types'
import { clientFromRow, domainFromRow, leadFromRow, productFromRow, templateFromRow, toRow } from '../../../supabase/functions/_shared/outreach/rows.ts'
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

/* ---------- mapping (shared with the edge functions) ---------- */

export { clientFromRow, toRow }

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
    domains: domains.map(domainFromRow),
    leads: leads.map(leadFromRow),
    products: products.map(productFromRow),
    templates: templates.map(templateFromRow),
    secrets,
  }
}
