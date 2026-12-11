import { describe, expect, it } from 'vitest'
import { isSubdomain, normalizeDomain, parseEmailList, RESEND_KEY_RE, slugify, validateClient, validateDomain, WEBSITE_RE } from './validate'
import type { OutreachClient, SendingDomain } from './types'

const client = (o: Partial<OutreachClient> = {}): OutreachClient => ({
  id: 'c1', name: 'Acme', slug: 'acme', companyName: '', companyAddress: '', website: '', timezone: 'Europe/Zurich',
  sendDays: [1, 2, 3, 4, 5], sendStart: '08:00', sendEnd: '17:00', spacingMinSec: 60, spacingMaxSec: 240,
  maxPerRecipientDomainPerDay: null, bouncePauseRate: 0.05, complaintPauseRate: 0.003, allowRepeatContact: false,
  archived: false, trackClicks: false, createdAt: '', updatedAt: '', ...o,
})
const domain = (o: Partial<SendingDomain> = {}): SendingDomain => ({
  id: 'd1', clientId: 'c1', domain: 'mail.acme.ch', fromName: 'Acme', fromEmail: 'hello@mail.acme.ch', replyTo: '', receiveReplies: false, forwardTo: '',
  dailyLimit: 30, providerStatus: 'pending', active: true, createdAt: '', updatedAt: '', ...o,
})

describe('outreach validation', () => {
  it('slugifies names', () => {
    expect(slugify('Müller & Söhne AG')).toBe('muller-sohne-ag')
  })
  it('normalizes domains', () => {
    expect(normalizeDomain(' https://Mail.Acme.CH/path ')).toBe('mail.acme.ch')
  })
  it('detects main domain vs subdomain', () => {
    expect(isSubdomain('acme.ch')).toBe(false)
    expect(isSubdomain('mail.acme.ch')).toBe(true)
    expect(isSubdomain('acme.co.uk')).toBe(false)
    expect(isSubdomain('mail.acme.co.uk')).toBe(true)
  })
  it('accepts a valid client and rejects bad windows and taken slugs', () => {
    expect(validateClient(client(), [])).toEqual({})
    expect(validateClient(client({ sendStart: '18:00' }), []).sendWindow).toBe('out.err.time')
    expect(validateClient(client({ timezone: 'Mars/Base' }), []).timezone).toBe('out.err.timezone')
    expect(validateClient(client({ timezone: 'Europe/Berlin' }), []).timezone).toBeUndefined()
    expect(validateClient(client(), [client({ id: 'c2' })]).slug).toBe('out.err.slugTaken')
    expect(validateClient(client({ sendDays: [] }), []).sendDays).toBe('out.err.days')
    expect(validateClient(client({ spacingMaxSec: 10 }), []).spacing).toBe('out.err.spacing')
  })
  it('requires the from address on the sending domain', () => {
    expect(validateDomain(domain(), [])).toEqual({})
    expect(validateDomain(domain({ fromEmail: 'hello@acme.ch' }), []).fromEmail).toBe('out.err.fromDomain')
    expect(validateDomain(domain({ dailyLimit: 0 }), []).dailyLimit).toBe('out.err.limit')
    expect(validateDomain(domain(), [domain({ id: 'd2' })]).domain).toBe('out.err.domainTaken')
    expect(validateDomain(domain({ replyTo: 'nope' }), []).replyTo).toBe('out.err.email')
    // main domains are refused (send from mail.…), one saved before the rule may stay
    expect(validateDomain(domain({ domain: 'acme.ch', fromEmail: 'info@acme.ch' }), []).domain).toBe('out.err.mainDomain')
    expect(validateDomain(domain({ domain: 'acme.co.uk', fromEmail: 'info@acme.co.uk' }), []).domain).toBe('out.err.mainDomain')
    expect(validateDomain(domain({ domain: 'mail.acme.co.uk', fromEmail: 'info@mail.acme.co.uk' }), []).domain).toBeUndefined()
    const legacy = domain({ domain: 'acme.ch', fromEmail: 'info@acme.ch' })
    expect(validateDomain({ ...legacy, fromName: 'Changed' }, [legacy]).domain).toBeUndefined()
  })
  it('recognises Resend keys', () => {
    expect(RESEND_KEY_RE.test('re_123456789abcdefghij')).toBe(true)
    expect(RESEND_KEY_RE.test('sk-123456789abcdefghij')).toBe(false)
  })
  it('checks client websites', () => {
    for (const ok of ['acme.ch', 'www.acme.ch', 'https://acme.ch/de/', 'http://shop.acme-glas.ch:8080/x']) expect(WEBSITE_RE.test(ok)).toBe(true)
    for (const bad of ['acme', 'acme .ch', 'https://', 'ftp://acme.ch', '-acme.ch']) expect(WEBSITE_RE.test(bad)).toBe(false)
    expect(validateClient(client({ website: 'acme' }), []).website).toBe('out.err.website')
    expect(validateClient(client({ website: ' acme.ch ' }), []).website).toBeUndefined()
  })
  it('reads addresses from pasted text', () => {
    expect(parseEmailList('"Hans Muster" <Hans@Firma.ch>, mailto:info@acme.ch; hans@firma.ch\nkein-at')).toEqual(['hans@firma.ch', 'info@acme.ch'])
    expect(parseEmailList('broken@ x@y.ch')).toEqual(['broken@', 'x@y.ch'])
    expect(parseEmailList('')).toEqual([])
  })
})
