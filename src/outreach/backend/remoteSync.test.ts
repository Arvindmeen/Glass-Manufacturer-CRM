import { beforeEach, describe, expect, it, vi } from 'vitest'

/* A small fake of the parts of supabase-js the adapter uses. */
type Row = Record<string, unknown>
const state: { tables: Record<string, Row[]>; cap: number; calls: string[]; failOn: string | null } = { tables: {}, cap: 1000, calls: [], failOn: null }

function fakeClient() {
  return {
    from(table: string) {
      return {
        select(_cols: string, opts?: { count?: string }) {
          const b = {
            order: () => b,
            range: async (from: number, to: number) => {
              state.calls.push(`select ${table} ${from}-${to}${opts?.count ? ' count' : ''}`)
              const all = state.tables[table] ?? []
              const data = all.slice(from, Math.min(to + 1, from + state.cap))
              return { data, error: null, count: opts?.count ? all.length : null }
            },
          }
          return b
        },
        insert: async (rows: Row[]) => write('insert', table, rows),
        upsert: async (rows: Row[]) => write('upsert', table, rows),
        delete: () => ({
          in: async (_c: string, ids: string[]) => write('delete', table, ids.map((id) => ({ id }))),
          match: async (m: Row) => write('deleteMatch', table, [m]),
          eq: async (c: string, v: string) => write('deleteBy', table, [{ [c]: v }]),
        }),
      }
    },
    rpc: async (fn: string, args: Row) => {
      state.calls.push(`rpc ${fn} ${JSON.stringify(args)}`)
      return { data: [], error: null }
    },
  }
}

async function write(kind: string, table: string, rows: Row[]) {
  await new Promise((r) => setTimeout(r, Math.random() * 5)) // network jitter: order must still hold
  state.calls.push(`${kind} ${table} ${rows.length}`)
  if (state.failOn && `${kind} ${table}` === state.failOn) return { error: { message: 'boom', code: '23505' } }
  return { error: null }
}

vi.mock('./supabase', () => ({ getSupabase: async () => fakeClient() }))
const { applyOps, loadRemote } = await import('./remote')

const rows = (n: number, extra: Row = {}) => Array.from({ length: n }, (_, i) => ({ id: `id${i}`, ...extra }))

beforeEach(() => {
  state.tables = {}
  state.cap = 1000
  state.calls = []
  state.failOn = null
})

describe('applyOps (writes)', () => {
  it('splits 1200 imported leads into chunks of 500 and maps them to columns', async () => {
    await applyOps([{ kind: 'insert', entity: 'leads', rows: rows(1200, { clientId: 'c', companyName: 'A' }) }])
    expect(state.calls).toEqual(['insert leads 500', 'insert leads 500', 'insert leads 200'])
  })

  it('keeps the order of writes made one after another, even when requests are slow', async () => {
    void applyOps([{ kind: 'insert', entity: 'clients', rows: rows(1) }])
    void applyOps([{ kind: 'upsert', entity: 'domains', rows: rows(1) }])
    void applyOps([{ kind: 'secret', clientId: 'c', key: 're_x' }])
    await applyOps([{ kind: 'delete', entity: 'leads', ids: ['a', 'b'] }])
    expect(state.calls).toEqual([
      'insert clients 1',
      'upsert sending_domains 1',
      'rpc set_client_secret {"cid":"c","prov":"resend","key":"re_x"}',
      'delete leads 2',
    ])
  })

  it('a failed write rejects (so the app can warn and reload), later writes still run', async () => {
    state.failOn = 'insert leads'
    await expect(applyOps([{ kind: 'insert', entity: 'leads', rows: rows(2) }, { kind: 'upsert', entity: 'leads', rows: rows(1) }])).rejects.toMatchObject({ message: 'boom' })
    expect(state.calls).toEqual(['insert leads 2']) // the rest of that batch is not applied
    await applyOps([{ kind: 'upsert', entity: 'products', rows: rows(1) }])
    expect(state.calls.at(-1)).toBe('upsert products 1')
  })

  it('removing a key uses the delete RPC, never a table write', async () => {
    await applyOps([{ kind: 'secret', clientId: 'c', key: null }])
    expect(state.calls).toEqual(['rpc delete_client_secret {"cid":"c","prov":"resend"}'])
  })
})

describe('loadRemote (reads)', () => {
  it('loads more than 1000 rows page by page', async () => {
    state.tables = { clients: rows(1), leads: rows(2500, { client_id: 'c', company_name: 'A' }) }
    const db = await loadRemote()
    expect(db.leads).toHaveLength(2500)
    expect(state.calls.filter((c) => c.startsWith('select leads'))).toEqual(['select leads 0-999 count', 'select leads 1000-1999', 'select leads 2000-2999'])
  })

  it('still loads everything when the server returns fewer rows per request than asked', async () => {
    state.cap = 300
    state.tables = { clients: rows(1), leads: rows(1250, { client_id: 'c', company_name: 'A' }) }
    const db = await loadRemote()
    expect(db.leads).toHaveLength(1250)
    expect(new Set(db.leads.map((l) => l.id)).size).toBe(1250)
  })

  it('asks for the key status of every client, never for the key table', async () => {
    state.tables = { clients: rows(3) }
    await loadRemote()
    expect(state.calls.filter((c) => c.startsWith('rpc client_secret_status'))).toHaveLength(3)
    expect(state.calls.some((c) => c.includes('client_secrets'))).toBe(false)
  })
})
