import { describe, expect, it } from 'vitest'
import { buildContext, checkTemplate, leadsMissing, parsePlaceholders, renderTemplate } from './template'
import type { Lead, Product } from './types'

const lead = (o: Partial<Lead> = {}): Lead => ({
  id: 'l1', clientId: 'c1', companyName: 'Muster Bau AG', uid: '', legalForm: 'AG', address: '', canton: 'BE', purpose: '',
  website: 'https://musterbau.ch', email: 'info@musterbau.ch', contactName: '', source: 'simap', researchNote: '', tags: [],
  custom: { tender_title: 'Sanierung Schulhaus' }, createdAt: '', updatedAt: '', ...o,
})
const product: Product = {
  id: 'p1', clientId: 'c1', name: 'TenderBot', description: 'Automates tender follow-up', features: ['Finds tenders', 'Writes offers', ''],
  links: [{ label: 'Demo video', url: 'https://example.com/demo' }, { label: 'Booking', url: 'https://example.com/book' }], createdAt: '', updatedAt: '',
}
const ctx = (l: Partial<Lead> = {}) => buildContext({ lead: lead(l), product })

describe('parsePlaceholders', () => {
  it('reads path, fallback and optional-empty', () => {
    expect(parsePlaceholders('{{ company.name }} {{contact.name|Damen und Herren}} {{lead.custom.x|}}')).toEqual([
      { raw: '{{ company.name }}', path: 'company.name', fallback: null },
      { raw: '{{contact.name|Damen und Herren}}', path: 'contact.name', fallback: 'Damen und Herren' },
      { raw: '{{lead.custom.x|}}', path: 'lead.custom.x', fallback: '' },
    ])
  })
})

describe('renderTemplate', () => {
  const tpl = {
    subject: 'Ihr Zuschlag: {{lead.custom.tender_title}}',
    body: 'Sehr geehrte {{contact.name|Damen und Herren}}\n\nSie haben den simap-Zuschlag «{{lead.custom.tender_title}}» erhalten. {{product.name}} kann:\n{{product.features}}\n\n[Demo ansehen]({{product.link.demo_video}}) oder {{product.url}}',
  }

  it('fills values, uses fallbacks and renders lists and links', () => {
    const r = renderTemplate(tpl, ctx())
    expect(r.missing).toEqual([])
    expect(r.subject).toBe('Ihr Zuschlag: Sanierung Schulhaus')
    expect(r.text).toContain('Sehr geehrte Damen und Herren')
    expect(r.text).toContain('- Finds tenders\n- Writes offers')
    expect(r.text).toContain('Demo ansehen (https://example.com/demo)')
    expect(r.html).toContain('<ul><li>Finds tenders</li><li>Writes offers</li></ul>')
    expect(r.html).toContain('<a href="https://example.com/demo">Demo ansehen</a>')
    expect(r.links.map((l) => l.url)).toEqual(['https://example.com/demo', 'https://example.com/demo'])
  })

  it('flags empty required placeholders instead of leaving a gap', () => {
    const r = renderTemplate(tpl, ctx({ custom: {} }))
    expect(r.missing).toEqual(['lead.custom.tender_title'])
  })

  it('reports unknown placeholders', () => {
    expect(renderTemplate({ subject: '{{company.nmae}}', body: '' }, ctx()).unknown).toEqual(['company.nmae'])
  })

  it('reports malformed placeholders that would be sent literally', () => {
    const body = 'Hallo {{contact-name}}, {{company.name}, {{company name}} {{contact.name|Team}}'
    const r = renderTemplate({ subject: '', body }, ctx())
    expect(r.unknown).toEqual(['{{contact-name}}', '{{company.name}', '{{company name}}'])
    expect(checkTemplate({ subject: '', body }).unknown).toEqual(['{{contact-name}}', '{{company.name}', '{{company name}}'])
    // braces inside lead values are text, not template errors
    expect(renderTemplate({ subject: '', body: '{{company.name}}' }, ctx({ companyName: '{{x}} AG' })).unknown).toEqual([])
  })

  it('escapes HTML and never turns lead data into links', () => {
    const r = renderTemplate({ subject: '', body: 'Hi {{company.name}}' }, ctx({ companyName: '<b>Evil</b> [click](https://evil.example)' }))
    expect(r.html).toBe('<p>Hi &lt;b&gt;Evil&lt;/b&gt; [click](<a href="https://evil.example">https://evil.example</a>)</p>')
    expect(r.text).toBe('Hi <b>Evil</b> [click](https://evil.example)')
  })

  it('renders product.links as a linked list', () => {
    const r = renderTemplate({ subject: '', body: '{{product.links}}' }, ctx())
    expect(r.html).toBe('<ul><li><a href="https://example.com/demo">Demo video</a></li><li><a href="https://example.com/book">Booking</a></li></ul>')
  })
})

describe('checkTemplate + leadsMissing', () => {
  const tpl = { subject: 'Hi {{company.name}}', body: '{{contact.name|Team}} {{lead.custom.tender_title}} {{product.foo}}' }
  it('lists required and unknown placeholders', () => {
    expect(checkTemplate(tpl)).toEqual({ unknown: ['product.foo'], required: ['company.name', 'lead.custom.tender_title'], emptySubject: false, emptyBody: false })
  })
  it('finds leads that would be skipped', () => {
    const res = leadsMissing(tpl, [lead(), lead({ id: 'l2', custom: {} })], { product })
    expect(res.map((r) => r.missing)).toEqual([[], ['lead.custom.tender_title']])
  })
})

describe('dash written before a list placeholder', () => {
  it('does not double the dash', async () => {
    const { renderTemplate } = await import('../../supabase/functions/_shared/outreach/template.ts')
    const ctx = { 'product.features': '- A\n- B' } as unknown as Parameters<typeof renderTemplate>[1]
    const r = renderTemplate({ subject: 's', body: 'Intro\n\n- {{product.features}}' }, ctx)
    expect(r.text).not.toContain('- - ')
    expect(r.html).toContain('<li>A</li><li>B</li>')
  })
})
