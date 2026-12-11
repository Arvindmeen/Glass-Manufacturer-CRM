import { describe, expect, it } from 'vitest'
import { extraColumns, leadsToCSV, mapRow, normalizeUid, parseCSV, parseLeadFile, planImport } from './leadImport'
import type { Lead } from './types'

const existing = (o: Partial<Lead>): Lead => ({
  id: 'x1', clientId: 'c1', companyName: 'Old AG', uid: '', legalForm: '', address: '', canton: '', purpose: '', website: '',
  email: '', contactName: '', source: '', researchNote: '', tags: [], custom: {}, createdAt: '', updatedAt: '', ...o,
})

describe('parseCSV', () => {
  it('handles quotes, escaped quotes, newlines and CRLF', () => {
    expect(parseCSV('a,b\r\n"x, y","he said ""hi""\nok"\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"\nok']])
  })
  it('detects semicolons and strips the BOM', () => {
    expect(parseCSV('﻿firma;email\nMuster AG;info@muster.ch')).toEqual([['firma', 'email'], ['Muster AG', 'info@muster.ch']])
  })
  it('drops empty lines', () => {
    expect(parseCSV('a\n\n1\n')).toEqual([['a'], ['1']])
  })
})

describe('parseLeadFile + mapRow', () => {
  it('maps schema columns, aliases and custom.* columns', () => {
    const rows = parseLeadFile(
      'Company Name,UID,Kanton,Website,E-Mail,custom.tender_title,Custom.Tender Date\nMuster Bau AG,che 123 456 789,be,musterbau.ch,INFO@Musterbau.ch,Schulhaus,2026-10-14\n',
      'leads.csv',
    )
    const r = mapRow(rows[0]!)
    expect('fields' in r && r.fields).toMatchObject({
      companyName: 'Muster Bau AG',
      uid: 'CHE-123.456.789',
      canton: 'BE',
      website: 'https://musterbau.ch',
      email: 'info@musterbau.ch',
      custom: { tender_title: 'Schulhaus', tender_date: '2026-10-14' },
    })
  })
  it('reads JSON arrays and {leads: [...]} with custom objects and tag arrays', () => {
    const a = parseLeadFile('[{"company_name":"A","custom":{"tender_title":"T"},"tags":["x","x","y"]}]')
    const b = parseLeadFile('{"leads":[{"company_name":"B"}]}')
    const r = mapRow(a[0]!)
    expect('fields' in r && r.fields.custom).toEqual({ tender_title: 'T' })
    expect('fields' in r && r.fields.tags).toEqual(['x', 'y'])
    expect(b).toHaveLength(1)
  })
  it('rejects rows without company or with a bad email', () => {
    expect(mapRow({ email: 'a@b.ch' })).toEqual({ error: 'company' })
    expect(mapRow({ company_name: 'A', email: 'nope' })).toEqual({ error: 'email' })
  })
  it('throws on broken JSON', () => {
    expect(() => parseLeadFile('[{', 'x.json')).toThrow()
  })
})

describe('planImport dedup', () => {
  const rows = [
    { company_name: 'New AG', email: 'new@new.ch' },
    { company_name: 'Dup in file', email: 'NEW@new.ch' },
    { company_name: 'Known AG', email: 'known@known.ch', research_note: 'fresh note', custom: '{"tender_title":"T2"}' },
    { company_name: 'No email, known UID', uid: 'CHE-111.222.333' },
    { company_name: 'No email, no uid' },
    { email: 'missing@company.ch' },
  ]
  const db = [
    existing({ id: 'k1', email: 'known@known.ch', custom: { a: '1' } }),
    existing({ id: 'k2', uid: 'CHE-111.222.333' }),
    existing({ id: 'other', clientId: 'c1', email: 'unrelated@x.ch' }),
  ]

  it('skips existing by email (and by UID when no email), flags in-file duplicates', () => {
    const p = planImport(rows, db, 'skip')
    expect(p.add.map((a) => a.companyName)).toEqual(['New AG', 'No email, no uid'])
    expect(p.skippedExisting).toBe(2)
    expect(p.duplicatesInFile).toEqual([{ row: 2, key: 'new@new.ch' }])
    expect(p.invalid).toEqual([{ row: 6, error: 'company' }])
    expect(p.withoutEmail).toBe(2)
  })

  it('update mode merges into the existing lead', () => {
    const p = planImport(rows, db, 'update')
    const known = p.update.find((u) => u.id === 'k1')!
    expect(known.fields.researchNote).toBe('fresh note')
    expect(known.fields.custom).toEqual({ a: '1', tender_title: 'T2' })
    expect(p.update.map((u) => u.id).sort()).toEqual(['k1', 'k2'])
  })
})

describe('round trip', () => {
  it('exported CSV imports back to the same fields', () => {
    const lead = existing({ companyName: 'Quote "AG"', address: 'Weg 1, 3000 Bern', email: 'a@b.ch', tags: ['t1', 't2'], custom: { tender_title: 'X; Y' } })
    const r = mapRow(parseLeadFile(leadsToCSV([lead]), 'x.csv')[0]!)
    expect('fields' in r && r.fields).toMatchObject({ companyName: 'Quote "AG"', address: 'Weg 1, 3000 Bern', tags: ['t1', 't2'], custom: { tender_title: 'X; Y' } })
  })
  it('normalizeUid keeps non-Swiss ids', () => {
    expect(normalizeUid('DE123')).toBe('DE123')
  })
})

describe('extra columns', () => {
  const rows = parseLeadFile('company_name,email,Tender Title,custom.lot,lot,id,created_at,empty\nA AG,a@x.ch,Schulhaus,Los 1,ignored,42,2026-01-01,\nB AG,b@x.ch,,Los 2,,,,')

  it('keeps columns that are no lead field as custom fields', () => {
    const r = mapRow(rows[0]!)
    expect('fields' in r && r.fields.custom).toEqual({ tender_title: 'Schulhaus', lot: 'Los 1' })
  })

  it('lets an explicit custom.<key> column win and skips system and empty columns', () => {
    expect(extraColumns(rows)).toEqual(['lot', 'tender_title'])
    const plan = planImport(rows, [], 'skip')
    expect(plan.extraColumns).toEqual(['lot', 'tender_title'])
    expect(plan.add[1]?.custom).toEqual({ lot: 'Los 2' })
  })
})
