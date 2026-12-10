import { describe, expect, it } from 'vitest'
import { mergeEdits, toPatches } from './patch'
import type { OutreachDB } from './types'

const db = (clients: object[]) => ({ clients, domains: [], secrets: [], leads: [], products: [], templates: [], campaigns: [], recipients: [], suppressions: [], campaignBlocks: [] }) as unknown as OutreachDB

describe('toPatches', () => {
  const old = { id: 'c1', name: 'A', website: '', companyName: 'X', sendDays: [1, 2], updatedAt: 't0' }

  it('sends only the changed columns of an existing row', () => {
    const ops = toPatches(db([old]), [{ kind: 'upsert', entity: 'clients', rows: [{ ...old, website: 'https://b.example', updatedAt: 't1' }] }])
    expect(ops).toEqual([{ kind: 'patch', entity: 'clients', id: 'c1', fields: { website: 'https://b.example', updated_at: 't1' } }])
  })

  it('compares arrays by value and skips rows where only the timestamp changed', () => {
    expect(toPatches(db([old]), [{ kind: 'upsert', entity: 'clients', rows: [{ ...old, sendDays: [1, 2], updatedAt: 't1' }] }])).toEqual([])
  })

  it('keeps new rows as upserts and other operations as they are', () => {
    const fresh = { ...old, id: 'c2' }
    const ops = toPatches(db([old]), [
      { kind: 'upsert', entity: 'clients', rows: [fresh] },
      { kind: 'delete', entity: 'clients', ids: ['c1'] },
    ])
    expect(ops).toEqual([
      { kind: 'upsert', entity: 'clients', rows: [fresh] },
      { kind: 'delete', entity: 'clients', ids: ['c1'] },
    ])
  })
})

describe('mergeEdits', () => {
  it('keeps a teammate change picked up while the form was open', () => {
    const original = { id: 'c1', name: 'A', website: '' }
    const latest = { ...original, website: 'https://teammate.example' }
    expect(mergeEdits(original, { ...original, name: 'B' }, latest)).toEqual({ id: 'c1', name: 'B', website: 'https://teammate.example' })
  })
})
