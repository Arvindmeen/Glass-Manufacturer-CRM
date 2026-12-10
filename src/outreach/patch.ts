/**
 * Saves only what changed. The screens save whole rows; writing a whole row back would undo
 * what a teammate changed in the meantime in another field (lost update). An upsert of a row
 * that was already in this browser's copy becomes a patch with just the columns that differ
 * from that copy; new rows stay inserts.
 */
import type { OutreachDB } from './types'
import type { Entity, Op } from './backend/remote'
import { toRow } from '../../supabase/functions/_shared/outreach/rows.ts'

const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b)

export function toPatches(before: OutreachDB, ops: Op[]): Op[] {
  const out: Op[] = []
  for (const op of ops) {
    if (op.kind !== 'upsert') {
      out.push(op)
      continue
    }
    const prev = new Map<string, object>()
    for (const r of (before[op.entity as Entity & keyof OutreachDB] ?? []) as object[]) {
      const id = (r as { id?: unknown }).id
      if (typeof id === 'string') prev.set(id, r)
    }
    const fresh: object[] = []
    for (const row of op.rows) {
      const id = (row as { id?: unknown }).id
      const old = typeof id === 'string' ? prev.get(id) : undefined
      if (!old) {
        fresh.push(row)
        continue
      }
      const next = toRow(row)
      const base = toRow(old)
      const fields: Record<string, unknown> = {}
      for (const [k, v] of Object.entries(next)) if (k !== 'id' && !same(v, base[k])) fields[k] = v
      // only the timestamp changed: nothing to save
      if (Object.keys(fields).some((k) => k !== 'updated_at')) out.push({ kind: 'patch', entity: op.entity, id: id as string, fields })
    }
    if (fresh.length) out.push({ ...op, rows: fresh })
  }
  return out
}

/**
 * What a form saves: the latest copy of the row (which may already hold a teammate's change
 * picked up while the form was open) plus only the fields this person changed in the form.
 */
export function mergeEdits<T extends object>(original: T, edited: T, latest: T | undefined): T {
  if (!latest) return edited
  const out = { ...latest } as Record<string, unknown>
  for (const [k, v] of Object.entries(edited)) if (!same(v, (original as Record<string, unknown>)[k])) out[k] = v
  return out as T
}
