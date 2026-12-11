import { describe, expect, it } from 'vitest'
import { capDays, dayStartUtc, domainPerDay, estimateFinish, inSendWindow, planRecipients, selectLeads, skipCode, spacingMs, zonedParts } from '../../supabase/functions/_shared/outreach/queue.ts'
import { emptyFilter } from '../../supabase/functions/_shared/outreach/queue.ts'
import type { Lead, OutreachClient } from './types'

const client = (over: Partial<OutreachClient> = {}): OutreachClient => ({
  id: 'c1', name: 'Acme', slug: 'acme', companyName: 'Acme AG', companyAddress: 'Bern', website: '',
  timezone: 'Europe/Zurich', sendDays: [1, 2, 3, 4, 5], sendStart: '08:00', sendEnd: '17:00', spacingMinSec: 60, spacingMaxSec: 240,
  maxPerRecipientDomainPerDay: null, bouncePauseRate: 0.05, complaintPauseRate: 0.003, allowRepeatContact: false, trackClicks: true,
  archived: false, createdAt: '', updatedAt: '', ...over,
})

const lead = (i: number, over: Partial<Lead> = {}): Lead => ({
  id: `l${i}`, clientId: 'c1', companyName: `Firma ${i}`, uid: '', legalForm: '', address: '', canton: 'BE', purpose: '', website: '',
  email: `info${i}@firma${i}.ch`, contactName: '', source: 'zefix', researchNote: '', tags: [], custom: {}, createdAt: '', updatedAt: '', ...over,
})

describe('time in Europe/Zurich', () => {
  it('reads weekday and local time (winter UTC+1, summer UTC+2)', () => {
    expect(zonedParts(new Date('2026-12-07T07:30:00Z'), 'Europe/Zurich')).toMatchObject({ weekday: 1, minutes: 8 * 60 + 30, ymd: '2026-12-07' })
    expect(zonedParts(new Date('2026-07-06T06:30:00Z'), 'Europe/Zurich')).toMatchObject({ weekday: 1, minutes: 8 * 60 + 30 })
  })
  it('knows the sending window', () => {
    const c = client()
    expect(inSendWindow(c, new Date('2026-12-07T06:59:00Z'))).toBe(false) // Mon 07:59
    expect(inSendWindow(c, new Date('2026-12-07T07:00:00Z'))).toBe(true) // Mon 08:00
    expect(inSendWindow(c, new Date('2026-12-07T15:59:00Z'))).toBe(true) // Mon 16:59
    expect(inSendWindow(c, new Date('2026-12-07T16:00:00Z'))).toBe(false) // Mon 17:00
    expect(inSendWindow(c, new Date('2026-12-12T10:00:00Z'))).toBe(false) // Saturday
    expect(inSendWindow(c, new Date('2026-07-06T06:30:00Z'))).toBe(true) // summer Mon 08:30
  })
  it('finds local midnight for daily limits', () => {
    expect(dayStartUtc('Europe/Zurich', new Date('2026-12-07T10:00:00Z')).toISOString()).toBe('2026-12-06T23:00:00.000Z')
    expect(dayStartUtc('Europe/Zurich', new Date('2026-07-06T10:00:00Z')).toISOString()).toBe('2026-07-05T22:00:00.000Z')
    expect(dayStartUtc('Europe/Zurich', new Date('2026-12-06T23:30:00Z')).toISOString()).toBe('2026-12-06T23:00:00.000Z')
  })
  it('finds local midnight on the days the clocks change', () => {
    // 28 Mar 2027: midnight still UTC+1 (23:00Z), afternoon UTC+2
    expect(dayStartUtc('Europe/Zurich', new Date('2027-03-28T12:00:00Z')).toISOString()).toBe('2027-03-27T23:00:00.000Z')
    expect(dayStartUtc('Europe/Zurich', new Date('2027-03-28T00:30:00Z')).toISOString()).toBe('2027-03-27T23:00:00.000Z')
    // 25 Oct 2026: midnight still UTC+2 (22:00Z), afternoon UTC+1
    expect(dayStartUtc('Europe/Zurich', new Date('2026-10-25T12:00:00Z')).toISOString()).toBe('2026-10-24T22:00:00.000Z')
    expect(dayStartUtc('Europe/Zurich', new Date('2026-10-25T23:30:00Z')).toISOString()).toBe('2026-10-25T23:00:00.000Z')
  })
  it('spaces sends randomly between min and max, never under 5 s', () => {
    expect(spacingMs(client(), () => 0)).toBe(60_000)
    expect(spacingMs(client(), () => 1)).toBe(240_000)
    expect(spacingMs(client({ spacingMinSec: 0, spacingMaxSec: 0 }), () => 0.5)).toBe(5_000)
  })
})

describe('capacity and estimate', () => {
  it('caps a domain by spacing when the window is short', () => {
    expect(domainPerDay(client(), { dailyLimit: 30 })).toBe(30)
    // 1 hour window, 150 s average gap → 24 + 1
    expect(domainPerDay(client({ sendStart: '08:00', sendEnd: '09:00' }), { dailyLimit: 30 })).toBe(25)
  })
  it('200 leads at 30/day on one domain take 7 weekdays', () => {
    const monMorning = new Date('2026-12-07T06:00:00Z')
    const e = estimateFinish(200, client(), [{ dailyLimit: 30, active: true }], monMorning)
    expect(e).toEqual({ perDay: 30, days: 7, finish: '2026-12-15' }) // Mon–Fri + Mon, Tue
  })
  it('skips today after the window and counts only active domains', () => {
    const monEvening = new Date('2026-12-07T18:00:00Z')
    expect(estimateFinish(30, client(), [{ dailyLimit: 30, active: true }, { dailyLimit: 50, active: false }], monEvening)).toEqual({ perDay: 30, days: 1, finish: '2026-12-08' })
    expect(estimateFinish(10, client(), [], monEvening).finish).toBeNull()
  })
  it('leaves out what the domains already sent today', () => {
    const monMorning = new Date('2026-12-07T06:00:00Z')
    const one = [{ dailyLimit: 30, active: true }]
    // 162 left, today's 30 already out → Tue–Fri (120) + next Mon/Tue
    expect(estimateFinish(162, client(), one, monMorning, undefined, 30).finish).toBe('2026-12-15')
    expect(estimateFinish(162, client(), one, monMorning).finish).toBe('2026-12-14')
    // half of today's limit left
    expect(estimateFinish(15, client(), one, monMorning, undefined, 15).finish).toBe('2026-12-07')
  })
  it('counts the per-recipient-domain cap', () => {
    const monMorning = new Date('2026-12-07T06:00:00Z')
    const emails = ['a@same.ch', 'b@same.ch', 'c@SAME.ch', 'd@other.ch']
    expect(capDays(emails, 1)).toBe(3)
    expect(capDays(emails, 2)).toBe(2)
    expect(capDays(emails, null)).toBe(0)
    // 4 emails fit into one day by volume, but same.ch may only get 1 a day → Mon, Tue, Wed
    expect(estimateFinish(4, client({ maxPerRecipientDomainPerDay: 1 }), [{ dailyLimit: 30, active: true }], monMorning, emails).finish).toBe('2026-12-09')
    expect(estimateFinish(4, client(), [{ dailyLimit: 30, active: true }], monMorning, emails).finish).toBe('2026-12-07')
  })
})

describe('recipient plan', () => {
  it('rotates variants over queued leads only and lists skips with reasons', () => {
    const leads = [lead(1), lead(2, { email: '' }), lead(3), lead(4, { email: 'INFO1@firma1.ch' }), lead(5), lead(6), lead(7)]
    const plan = planRecipients({
      leads,
      templateIds: ['A', 'B'],
      suppressed: new Set(['info5@firma5.ch']),
      contacted: new Set(['info6@firma6.ch']),
      allowRepeat: false,
      missingFor: (l) => (l.id === 'l7' ? ['contact.name'] : []),
    })
    expect(plan.map((p) => [p.lead.id, p.status, p.templateId, p.skipReason])).toEqual([
      ['l1', 'queued', 'A', ''],
      ['l2', 'skipped', null, 'no_email'],
      ['l3', 'queued', 'B', ''],
      ['l4', 'skipped', null, 'duplicate'],
      ['l5', 'skipped', null, 'suppressed'],
      ['l6', 'skipped', null, 'already_contacted'],
      ['l7', 'skipped', null, 'missing:contact.name'],
    ])
  })
  it('allows repeat contact when the client says so', () => {
    const plan = planRecipients({ leads: [lead(1)], templateIds: ['A'], suppressed: new Set(), contacted: new Set(['info1@firma1.ch']), allowRepeat: true, missingFor: () => [] })
    expect(plan[0]?.status).toBe('queued')
  })
  it('selects leads by filter minus unticked ones', () => {
    const leads = [lead(1, { canton: 'ZH', tags: ['x'] }), lead(2, { canton: 'BE' }), lead(3, { canton: 'ZH' })]
    expect(selectLeads(leads, { ...emptyFilter(), cantons: ['ZH'] }).map((l) => l.id)).toEqual(['l1', 'l3'])
    expect(selectLeads(leads, { ...emptyFilter(), cantons: ['ZH'], excludedLeadIds: ['l3'] }).map((l) => l.id)).toEqual(['l1'])
    expect(selectLeads(leads, { ...emptyFilter(), tags: ['x'] }).map((l) => l.id)).toEqual(['l1'])
    expect(selectLeads(leads, { ...emptyFilter(), search: 'firma 2' }).map((l) => l.id)).toEqual(['l2'])
  })
})

describe('edge cases', () => {
  it('skips every lead when no template is chosen', () => {
    const plan = planRecipients({ leads: [lead(1), lead(2)], templateIds: [], suppressed: new Set(), contacted: new Set(), allowRepeat: false, missingFor: () => [] })
    expect(plan.map((p) => p.skipReason)).toEqual(['missing:template', 'missing:template'])
  })
  it('reads the code of a skip reason', () => {
    expect(skipCode('missing:company.name,contact.name')).toBe('missing')
    expect(skipCode('duplicate')).toBe('duplicate')
    expect(skipCode('')).toBe('')
  })
})
