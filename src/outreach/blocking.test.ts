import { describe, expect, it } from 'vitest'
import { blockKeys, isBlocked, planRecipients } from '../../supabase/functions/_shared/outreach/queue.ts'
import { parseBlockList } from './validate'
import type { Lead } from './types'

const lead = (id: string, email: string): Lead => ({
  id, clientId: 'c1', companyName: id, uid: '', legalForm: '', address: '', canton: 'BE', purpose: '', website: '',
  email, contactName: '', source: '', researchNote: '', tags: [], custom: {}, createdAt: '', updatedAt: '',
})

describe('block lists', () => {
  it('matches an address, its domain and parent domains, never the bare top-level domain', () => {
    expect(blockKeys('Hans@Mail.Firma.CH')).toEqual(['hans@mail.firma.ch', '@mail.firma.ch', '@firma.ch'])
    expect(blockKeys('a@firma.ch')).toEqual(['a@firma.ch', '@firma.ch'])
    expect(blockKeys('')).toEqual([])
    const list = new Set(['@firma.ch', 'stop@other.ch'])
    expect(isBlocked(list, 'x@firma.ch')).toBe(true)
    expect(isBlocked(list, 'x@sub.firma.ch')).toBe(true)
    expect(isBlocked(list, 'x@nichtfirma.ch')).toBe(false)
    expect(isBlocked(list, 'STOP@other.ch')).toBe(true)
    expect(isBlocked(list, 'go@other.ch')).toBe(false)
  })

  it('skips suppressed and campaign-blocked leads with their own reason', () => {
    const plan = planRecipients({
      leads: [lead('a', 'a@firma.ch'), lead('b', 'b@sub.firma.ch'), lead('c', 'c@test.ch'), lead('d', 'd@ok.ch'), lead('e', 'e@blocked.ch')],
      templateIds: ['T'],
      suppressed: new Set(['@firma.ch']),
      blocked: new Set(['c@test.ch', '@blocked.ch']),
      contacted: new Set(),
      allowRepeat: false,
      missingFor: () => [],
    })
    expect(plan.map((p) => [p.lead.id, p.status, p.skipReason])).toEqual([
      ['a', 'skipped', 'suppressed'],
      ['b', 'skipped', 'suppressed'],
      ['c', 'skipped', 'blocked'],
      ['d', 'queued', ''],
      ['e', 'skipped', 'blocked'],
    ])
  })

  it('reads addresses and domains from pasted text', () => {
    const { valid, invalid } = parseBlockList('"Hans Muster" <Hans@Firma.ch>, @spam.ch\n*@werbung.ch; https://www.agentur.ch/kontakt mailto:info@acme.ch kaputt@ x@y.ch x@y.ch')
    expect(valid).toEqual(['hans@firma.ch', '@spam.ch', '@werbung.ch', '@agentur.ch', 'info@acme.ch', 'x@y.ch'])
    expect(invalid).toEqual(['kaputt@'])
    expect(parseBlockList('Bitte nicht mehr anschreiben').valid).toEqual([])
    expect(parseBlockList('@x').invalid).toEqual(['@x'])
  })
})
