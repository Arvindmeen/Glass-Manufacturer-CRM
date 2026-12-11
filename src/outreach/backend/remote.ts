/**
 * Supabase adapter: maps the outreach store (camelCase) to the SQL tables (snake_case),
 * applies write operations and loads everything the signed-in user may see (RLS filters).
 */
import type { OutreachDB, SecretStatus } from '../types'
import { campaignBlockFromRow, campaignFromRow, clientFromRow, domainFromRow, leadFromRow, productFromRow, recipientFromRow, suppressionFromRow, templateFromRow, toRow } from '../../../supabase/functions/_shared/outreach/rows.ts'
import { getSupabase } from './supabase'

export type Entity = 'clients' | 'domains' | 'leads' | 'products' | 'templates' | 'campaigns' | 'recipients' | 'suppressions' | 'campaignBlocks'

export const TABLE: Record<Entity, string> = {
  clients: 'clients',
  domains: 'sending_domains',
  leads: 'leads',
  products: 'products',
  templates: 'templates',
  campaigns: 'campaigns',
  recipients: 'campaign_recipients',
  suppressions: 'suppressions',
  campaignBlocks: 'campaign_blocks',
}

/** A write produced by a store mutation. Applied in order. */
export type Op =
  | { kind: 'insert'; entity: Entity; rows: object[] }
  | { kind: 'upsert'; entity: Entity; rows: object[] }
  | { kind: 'delete'; entity: Entity; ids: string[] }
  /** Only the given columns of one row (see patch.ts: a teammate's other changes stay). */
  | { kind: 'patch'; entity: Entity; id: string; fields: Record<string, unknown> }
  | { kind: 'secret'; clientId: string; key: string | null; provider?: 'resend' | 'resend_webhook' }
  /** Delete rows matching every column (tables without an id, e.g. suppressions). */
  | { kind: 'deleteMatch'; entity: Entity; match: Record<string, string> }
  /** Delete all rows where column = value (e.g. recipients of a draft campaign). */
  | { kind: 'deleteBy'; entity: Entity; column: string; value: string }
  | { kind: 'rpc'; fn: string; args: Record<string, unknown> }

/* ---------- mapping (shared with the edge functions) ---------- */

export { clientFromRow, toRow }

/* ---------- writes ---------- */

const CHUNK = 500

/** Same code Postgres uses for a refused write, so the store shows the read-only message. */
function readOnly() {
  return Object.assign(new Error('permission denied'), { code: '42501' })
}

async function applyOne(op: Op) {
  const sb = await getSupabase()
  if (op.kind === 'secret') {
    if (op.key === null) {
      const { error } = await sb.rpc('delete_client_secret', { cid: op.clientId, prov: op.provider ?? 'resend' })
      if (error) throw error
    } else {
      const { error } = await sb.rpc('set_client_secret', { cid: op.clientId, prov: op.provider ?? 'resend', key: op.key })
      if (error) throw error
    }
    return
  }
  if (op.kind === 'rpc') {
    const { error } = await sb.rpc(op.fn, op.args)
    if (error) throw error
    return
  }
  const table = TABLE[op.entity]
  if (op.kind === 'deleteMatch') {
    const { error, count } = await sb.from(table).delete({ count: 'exact' }).match(op.match)
    if (error) throw error
    if (count === 0) {
      // RLS hides rows a viewer may not delete instead of raising: check the row is really gone.
      const { data } = await sb.from(table).select('*').match(op.match).limit(1)
      if (data?.length) throw readOnly()
    }
    return
  }
  if (op.kind === 'deleteBy') {
    const { error } = await sb.from(table).delete().eq(op.column, op.value)
    if (error) throw error
    return
  }
  if (op.kind === 'patch') {
    const { error, count } = await sb.from(table).update(op.fields, { count: 'exact' }).eq('id', op.id)
    if (error) throw error
    if (count === 0) {
      // RLS skips rows this user may not change; a row deleted meanwhile is simply gone
      const { data } = await sb.from(table).select('id').eq('id', op.id).limit(1)
      if (data?.length) throw readOnly()
    }
    return
  }
  if (op.kind === 'insert' || op.kind === 'upsert') {
    for (let i = 0; i < op.rows.length; i += CHUNK) {
      const rows = op.rows.slice(i, i + CHUNK).map(toRow)
      // Plain insert for new clients and no .select(): a client is readable (RLS) only after the owner trigger has run.
      const { error } = op.kind === 'insert' ? await sb.from(table).insert(rows) : await sb.from(table).upsert(rows)
      if (error) throw error
    }
  } else {
    for (let i = 0; i < op.ids.length; i += CHUNK) {
      const ids = op.ids.slice(i, i + CHUNK)
      const { error, count } = await sb.from(table).delete({ count: 'exact' }).in('id', ids)
      if (error) throw error
      if (count !== null && count < ids.length) {
        // Fewer rows deleted than asked: RLS silently skips rows this user may not delete.
        const { data } = await sb.from(table).select('id').in('id', ids).limit(1)
        if (data?.length) throw readOnly()
      }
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

async function selectAll(table: string, order: [string, string] = ['created_at', 'id']): Promise<Record<string, unknown>[]> {
  const sb = await getSupabase()
  const out: Record<string, unknown>[] = []
  const page = 1000
  // The first page also asks for the total, so a lower server row cap (Supabase API "Max rows")
  // cannot cut the list short: we page on until every row is there.
  let total: number | null = null
  for (let from = 0; ; ) {
    const q = from === 0 ? sb.from(table).select('*', { count: 'exact' }) : sb.from(table).select('*')
    const { data, error, count } = await q.order(order[0]).order(order[1]).range(from, from + page - 1)
    if (error) throw error
    const rows = data ?? []
    out.push(...rows)
    if (from === 0) total = typeof count === 'number' ? count : null
    if (rows.length === 0 || (total !== null ? out.length >= total : rows.length < page)) return out
    from += rows.length
  }
}

/** Tables from a later migration that may not be applied yet: load as empty instead of failing. */
async function optional(p: Promise<Record<string, unknown>[]>) {
  try {
    return await p
  } catch (e) {
    const code = (e as { code?: string }).code
    if (code === 'PGRST205' || code === '42P01') return []
    throw e
  }
}

/** The signed-in user's role per client (owner, editor, viewer): hides change buttons for viewers. */
export async function loadMyRoles(userId: string): Promise<Record<string, string>> {
  const sb = await getSupabase()
  const { data, error } = await sb.from('client_members').select('client_id, role').eq('user_id', userId)
  if (error) throw error
  return Object.fromEntries(((data ?? []) as { client_id: string; role: string }[]).map((r) => [r.client_id, r.role]))
}

export async function loadRemote(): Promise<OutreachDB> {
  const sb = await getSupabase()
  const clientsP = selectAll(TABLE.clients)
  // key status per client starts as soon as the clients are there, in parallel with the rest
  const secretsP = clientsP.then(async (clients) => {
    const out: SecretStatus[] = []
    await Promise.all(
      clients.map(async (c) => {
        const { data } = await sb.rpc('client_secret_status', { cid: c.id })
        for (const s of (data ?? []) as { provider: string; key_hint: string; updated_at: string }[]) {
          if (s.key_hint && (s.provider === 'resend' || s.provider === 'resend_webhook')) out.push({ clientId: String(c.id), provider: s.provider, keyHint: s.key_hint, updatedAt: s.updated_at })
        }
      }),
    )
    return out
  })
  const [clients, domains, leads, products, templates, campaigns, recipients, suppressions, campaignBlocks, secrets] = await Promise.all([
    clientsP,
    selectAll(TABLE.domains),
    selectAll(TABLE.leads),
    selectAll(TABLE.products),
    selectAll(TABLE.templates),
    optional(selectAll(TABLE.campaigns)),
    optional(selectAll(TABLE.recipients, ['campaign_id', 'position'])),
    optional(selectAll('suppressions', ['created_at', 'email'])),
    optional(selectAll(TABLE.campaignBlocks, ['created_at', 'entry'])),
    secretsP,
  ])
  return {
    clients: clients.map(clientFromRow),
    domains: domains.map(domainFromRow),
    leads: leads.map(leadFromRow),
    products: products.map(productFromRow),
    templates: templates.map(templateFromRow),
    campaigns: campaigns.map(campaignFromRow),
    recipients: recipients.map(recipientFromRow),
    suppressions: suppressions.map(suppressionFromRow),
    campaignBlocks: campaignBlocks.map(campaignBlockFromRow),
    secrets,
  }
}
