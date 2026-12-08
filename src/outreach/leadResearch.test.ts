import { describe, expect, it } from 'vitest'
// @ts-expect-error plain JS helper script (no types)
import { buildQuery, parseArgs, toLead } from '../../scripts/lead-research.mjs'
import { parseLeadFile, planImport } from './leadImport'

const row = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, value]) => [k, { value }]))

const registryRow = row({
  c: 'https://register.ld.admin.ch/zefix/company/1608663',
  name: 'Glas Nussbaum GmbH',
  zweck: 'Die Gesellschaft bezweckt Reparaturen und Montagen von Isolierglas.',
  uid: 'https://register.ld.admin.ch/zefix/company/1608663/UID/CHE353850027',
  form: '0107',
  street: 'Bahnhofstrasse 5',
  zip: '3011',
  town: 'Bern',
  canton: 'BE',
})

describe('lead research: register query', () => {
  it('builds keyword, exclude, canton and legal form filters', () => {
    const q = buildQuery({ keywords: ['Glas', 'verre'], exclude: ['glasfaser'], cantons: ['BE', 'SO'], legalForms: ['AG', 'GmbH'], limit: 40 })
    expect(q).toContain('CONTAINS(LCASE(CONCAT(?name, " ", ?zweck)), "glas") || CONTAINS(LCASE(CONCAT(?name, " ", ?zweck)), "verre")')
    expect(q).toContain('!CONTAINS(LCASE(CONCAT(?name, " ", ?zweck)), "glasfaser")')
    expect(q).toContain('VALUES ?canton { "BE" "SO" }')
    expect(q).toContain('<https://ld.admin.ch/ech/97/legalforms/0106> <https://ld.admin.ch/ech/97/legalforms/0107>')
    expect(q).toContain('schema:legalName ?name')
    expect(q).toContain('LIMIT 40')
    // spread over the alphabet, stable: not cut after the first letters
    expect(q).toContain('ORDER BY MD5(STR(?c))')
    expect(q).not.toContain('ORDER BY ?name')
  })
  it('escapes quotes in keywords and rejects bad criteria', () => {
    expect(buildQuery({ keywords: ['a"b'] })).toContain('"a\\"b"')
    expect(() => buildQuery({ keywords: [] })).toThrow(/keyword/)
    expect(() => buildQuery({ keywords: ['glas'], cantons: ['XX'] })).toThrow(/canton/)
    expect(() => buildQuery({ keywords: ['glas'], legalForms: ['Ltd'] })).toThrow(/legal form/)
    expect(buildQuery({ keywords: ['glas'], limit: 99999 })).toContain('LIMIT 1000')
  })
  it('parses command line arguments', () => {
    expect(parseArgs(['search', '--keywords', 'glas,fenster', '--no-status', '--limit', '5'])).toEqual({ _: ['search'], keywords: 'glas,fenster', status: false, limit: '5' })
  })
})

describe('lead research: output imports without manual edits', () => {
  it('maps a register row to the import schema', () => {
    expect(toLead(registryRow, '2026-12-07')).toEqual({
      company_name: 'Glas Nussbaum GmbH',
      uid: 'CHE-353.850.027',
      legal_form: 'GmbH',
      address: 'Bahnhofstrasse 5, 3011 Bern',
      canton: 'BE',
      purpose: 'Die Gesellschaft bezweckt Reparaturen und Montagen von Isolierglas.',
      website: '',
      email: '',
      contact_name: '',
      source: 'zefix 2026-12-07',
      research_note: '',
      tags: [],
      custom: { zefix_id: '1608663' },
    })
  })
  it('a researched file goes through the app import with no rejected rows', () => {
    const researched = [
      {
        ...toLead(registryRow, '2026-12-07'),
        website: 'glas-nussbaum.ch',
        email: 'Info@Glas-Nussbaum.ch',
        contact_name: 'Peter Nussbaum',
        source: 'zefix+web 2026-12-07',
        research_note: 'Glaserei in Bern; Zuschlag simap "Schulhaus Nord" (Stadt Bern, 2026-11).',
        custom: { zefix_id: '1608663', tender_title: 'Schulhaus Nord', tender_date: '2026-11-20', awarding_authority: 'Stadt Bern', source_url: 'https://glas-nussbaum.ch/kontakt' },
      },
      { ...toLead({ ...registryRow, name: { value: 'Ohne Mail AG' }, uid: { value: '' }, form: { value: '0106' } }, '2026-12-07'), research_note: 'Keine E-Mail auf der Website gefunden.' },
    ]
    const plan = planImport(parseLeadFile(JSON.stringify(researched), 'x.json'), [], 'skip')
    expect(plan.invalid).toEqual([])
    expect(plan.add).toHaveLength(2)
    expect(plan.add[0]).toMatchObject({
      companyName: 'Glas Nussbaum GmbH', uid: 'CHE-353.850.027', legalForm: 'GmbH', canton: 'BE', email: 'info@glas-nussbaum.ch',
      website: 'https://glas-nussbaum.ch', contactName: 'Peter Nussbaum', source: 'zefix+web 2026-12-07',
      custom: { zefix_id: '1608663', tender_title: 'Schulhaus Nord', tender_date: '2026-11-20', awarding_authority: 'Stadt Bern' },
    })
    expect(plan.add[1]).toMatchObject({ companyName: 'Ohne Mail AG', legalForm: 'AG', email: '' })
    expect(plan.withoutEmail).toBe(1)
  })
})
