/**
 * Lead import: CSV/JSON → validated lead fields → plan against existing leads (dedup).
 * Pure functions, no storage access; the schema is documented in docs/LEAD_IMPORT_SCHEMA.md.
 */
import type { Lead, LeadCustom } from './types'
import { customKey } from '../../supabase/functions/_shared/outreach/keys.ts'
import { EMAIL_RE } from './validate.ts'

/** Lead fields that come from a file (everything but ids and timestamps). */
export type LeadFields = Omit<Lead, 'id' | 'clientId' | 'createdAt' | 'updatedAt'>

export const emptyLeadFields = (): LeadFields => ({
  companyName: '',
  uid: '',
  legalForm: '',
  address: '',
  canton: '',
  purpose: '',
  website: '',
  email: '',
  contactName: '',
  source: '',
  researchNote: '',
  tags: [],
  custom: {},
})

type TextField = Exclude<keyof LeadFields, 'tags' | 'custom'>

/** Import column names (lower-case, spaces/dashes → "_") and accepted aliases. */
const COLUMNS: Record<string, TextField | 'tags' | 'custom'> = {
  company_name: 'companyName', company: 'companyName', name: 'companyName', firma: 'companyName', firmenname: 'companyName',
  uid: 'uid', uid_nr: 'uid', che: 'uid',
  legal_form: 'legalForm', rechtsform: 'legalForm',
  address: 'address', adresse: 'address', anschrift: 'address',
  canton: 'canton', kanton: 'canton',
  purpose: 'purpose', zweck: 'purpose',
  website: 'website', url: 'website', webseite: 'website',
  email: 'email', e_mail: 'email', mail: 'email',
  contact_name: 'contactName', contact: 'contactName', contact_person: 'contactName', kontakt: 'contactName', kontaktperson: 'contactName',
  source: 'source', quelle: 'source',
  research_note: 'researchNote', note: 'researchNote', notiz: 'researchNote',
  tags: 'tags',
  custom: 'custom',
}

const headerKey = (h: string) => h.trim().toLowerCase().replace(/[\s-]+/g, '_')

/** Database/system columns (e.g. from an export of another tool): never turned into custom fields. */
const RESERVED = new Set(['id', 'client_id', 'lead_id', 'created_at', 'updated_at'])

/**
 * A column that is no lead field (e.g. `tender_title` without the `custom.` prefix): its values
 * are kept as a custom field instead of being dropped. Returns the custom key, or '' if ignored.
 */
function extraKey(rawKey: string): string {
  const key = headerKey(rawKey)
  if (key in COLUMNS || key.startsWith('custom.') || key.startsWith('custom_') || RESERVED.has(key)) return ''
  return customKey(key)
}

/** Custom-field names the file adds through such extra columns (shown in the import report). */
export function extraColumns(rows: RawRow[]): string[] {
  const out = new Set<string>()
  for (const r of rows) for (const [k, v] of Object.entries(r)) if (str(v) && extraKey(k)) out.add(extraKey(k))
  return [...out].sort()
}

/* ---------- CSV ---------- */

function detectDelimiter(text: string) {
  // Count separators in the header line, outside quotes.
  let comma = 0
  let semi = 0
  let tab = 0
  let quoted = false
  for (const ch of text) {
    if (ch === '"') quoted = !quoted
    else if (!quoted && (ch === '\n' || ch === '\r')) break
    else if (!quoted && ch === ',') comma++
    else if (!quoted && ch === ';') semi++
    else if (!quoted && ch === '\t') tab++
  }
  return tab > comma && tab > semi ? '\t' : semi > comma ? ';' : ','
}

/** RFC 4180 CSV with auto-detected separator; quoted fields may contain separators, quotes ("") and newlines. */
export function parseCSV(input: string): string[][] {
  const text = input.replace(/^﻿/, '')
  const sep = detectDelimiter(text)
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += ch
    } else if (ch === '"' && field === '') quoted = true
    else if (ch === sep) {
      row.push(field)
      field = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(field)
      rows.push(row)
      row = []
      field = ''
    } else field += ch
  }
  if (field !== '' || row.length) {
    row.push(field)
    rows.push(row)
  }
  return rows.filter((r) => r.some((c) => c.trim() !== ''))
}

/* ---------- file → raw rows ---------- */

export type RawRow = Record<string, unknown>

export class ImportFormatError extends Error {}

export function parseLeadFile(text: string, fileName = ''): RawRow[] {
  const trimmed = text.replace(/^﻿/, '').trim()
  if (!trimmed) return []
  const json = /\.json$/i.test(fileName) || trimmed.startsWith('[') || trimmed.startsWith('{')
  if (json) {
    let data: unknown
    try {
      data = JSON.parse(trimmed)
    } catch {
      throw new ImportFormatError('json')
    }
    const list = Array.isArray(data) ? data : data && typeof data === 'object' && Array.isArray((data as { leads?: unknown }).leads) ? (data as { leads: unknown[] }).leads : null
    if (!list) throw new ImportFormatError('json')
    return list.filter((r): r is RawRow => !!r && typeof r === 'object' && !Array.isArray(r))
  }
  const [header, ...rest] = parseCSV(trimmed)
  if (!header) return []
  return rest.map((cells) => Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ''])))
}

/* ---------- normalisation ---------- */

const str = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v)).trim()

/** "CHE123456789", "che-123 456 789" → "CHE-123.456.789"; anything else is kept as typed. */
export function normalizeUid(v: string) {
  const digits = v.replace(/\D/g, '')
  if (/^che/i.test(v.trim()) && digits.length === 9) return `CHE-${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`
  return v.trim()
}

export function normalizeWebsite(v: string) {
  const s = v.trim()
  if (!s) return ''
  return /^https?:\/\//i.test(s) ? s : `https://${s}`
}

const normalizeTags = (v: unknown): string[] => {
  const list = Array.isArray(v) ? v.map(str) : str(v).split(/[;,]/)
  return [...new Set(list.map((t) => t.trim()).filter(Boolean))]
}

function toCustom(v: unknown): LeadCustom {
  let obj = v
  if (typeof v === 'string') {
    if (!v.trim()) return {}
    try {
      obj = JSON.parse(v)
    } catch {
      return {}
    }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {}
  const out: LeadCustom = {}
  for (const [k, val] of Object.entries(obj)) {
    const key = customKey(k)
    const value = str(val)
    if (key && value) out[key] = value
  }
  return out
}

export { customKey } from '../../supabase/functions/_shared/outreach/keys.ts'

export type RowError = 'company' | 'email'

export function mapRow(raw: RawRow): { fields: LeadFields } | { error: RowError } {
  const f = emptyLeadFields()
  const extras: LeadCustom = {}
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = headerKey(rawKey)
    if (key.startsWith('custom.') || key.startsWith('custom_') && !(key in COLUMNS)) {
      const ck = customKey(key.slice(7))
      const v = str(value)
      if (ck && v) f.custom[ck] = v
      continue
    }
    const target = COLUMNS[key]
    if (!target) {
      const ek = extraKey(rawKey)
      const v = str(value)
      // an explicit custom.<key> column of the same name wins
      if (ek && v && !(ek in f.custom)) extras[ek] = v
      continue
    }
    if (target === 'tags') f.tags = normalizeTags(value)
    else if (target === 'custom') f.custom = { ...toCustom(value), ...f.custom }
    else if (!f[target]) f[target] = str(value)
  }
  f.custom = { ...extras, ...f.custom }
  f.email = f.email.toLowerCase().replace(/^mailto:/, '')
  f.canton = f.canton.toUpperCase()
  f.uid = normalizeUid(f.uid)
  f.website = normalizeWebsite(f.website)
  if (!f.companyName) return { error: 'company' }
  if (f.email && !EMAIL_RE.test(f.email)) return { error: 'email' }
  return { fields: f }
}

/* ---------- plan against existing leads ---------- */

export type DuplicateMode = 'skip' | 'update'

export interface ImportPlan {
  add: LeadFields[]
  /** Existing lead id → merged fields. */
  update: { id: string; fields: LeadFields }[]
  skippedExisting: number
  duplicatesInFile: { row: number; key: string }[]
  invalid: { row: number; error: RowError }[]
  withoutEmail: number
  total: number
  /** Columns that are no lead field, saved as custom fields. */
  extraColumns: string[]
}

const dedupKey = (f: Pick<LeadFields, 'email' | 'uid'>) =>
  f.email ? `e:${f.email.toLowerCase()}` : f.uid ? `u:${f.uid.toUpperCase()}` : ''

/** Imported non-empty values win; custom and tags are merged. */
export function mergeLead(existing: LeadFields, incoming: LeadFields): LeadFields {
  const out: LeadFields = { ...existing, tags: [...new Set([...existing.tags, ...incoming.tags])], custom: { ...existing.custom, ...incoming.custom } }
  for (const k of Object.keys(incoming) as (keyof LeadFields)[]) {
    if (k === 'tags' || k === 'custom') continue
    if (incoming[k]) out[k] = incoming[k]
  }
  return out
}

/** Row numbers in the plan are 1-based data rows (CSV header not counted). */
export function planImport(rows: RawRow[], existing: Lead[], mode: DuplicateMode): ImportPlan {
  const plan: ImportPlan = { add: [], update: [], skippedExisting: 0, duplicatesInFile: [], invalid: [], withoutEmail: 0, total: rows.length, extraColumns: extraColumns(rows) }
  const byKey = new Map<string, Lead>()
  for (const l of existing) {
    if (l.email) byKey.set(`e:${l.email.toLowerCase()}`, l)
    if (l.uid) {
      const k = `u:${l.uid.toUpperCase()}`
      // UID matching applies only to leads without an email in the file, but any existing lead can match.
      if (!byKey.has(k)) byKey.set(k, l)
    }
  }
  const seen = new Set<string>()
  rows.forEach((raw, i) => {
    const row = i + 1
    const r = mapRow(raw)
    if ('error' in r) {
      plan.invalid.push({ row, error: r.error })
      return
    }
    const f = r.fields
    if (!f.email) plan.withoutEmail++
    const key = dedupKey(f)
    if (key) {
      if (seen.has(key)) {
        plan.duplicatesInFile.push({ row, key: key.slice(2) })
        return
      }
      seen.add(key)
      const match = byKey.get(key)
      if (match) {
        if (mode === 'skip') plan.skippedExisting++
        else plan.update.push({ id: match.id, fields: mergeLead(match, f) })
        return
      }
    }
    plan.add.push(f)
  })
  return plan
}

/* ---------- export (same schema, for round trips and backups) ---------- */

const csvCell = (v: string) => (/[",;\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v)

export function leadsToCSV(leads: Lead[]) {
  const customKeys = [...new Set(leads.flatMap((l) => Object.keys(l.custom)))].sort()
  const header = ['company_name', 'uid', 'legal_form', 'address', 'canton', 'purpose', 'website', 'email', 'contact_name', 'source', 'research_note', 'tags', ...customKeys.map((k) => `custom.${k}`)]
  const lines = leads.map((l) =>
    [l.companyName, l.uid, l.legalForm, l.address, l.canton, l.purpose, l.website, l.email, l.contactName, l.source, l.researchNote, l.tags.join(';'), ...customKeys.map((k) => l.custom[k] ?? '')]
      .map(csvCell)
      .join(','),
  )
  return [header.join(','), ...lines].join('\n') + '\n'
}
