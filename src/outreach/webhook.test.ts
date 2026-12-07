import { describe, expect, it } from 'vitest'
import { nextStatus, parseEvent, pauseDecision, signWebhook, verifyWebhook } from '../../supabase/functions/_shared/outreach/webhook.ts'

const SECRET = 'whsec_' + btoa('0123456789abcdef0123456789abcdef')
const NOW = 1_800_000_000

describe('webhook signature (Svix)', () => {
  it('accepts a correct signature, also among several', async () => {
    const body = '{"type":"email.delivered"}'
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW), body)
    expect(await verifyWebhook(SECRET, { id: 'msg_1', timestamp: String(NOW), signature: `v1,${sig}` }, body, NOW)).toBe(true)
    expect(await verifyWebhook(SECRET, { id: 'msg_1', timestamp: String(NOW), signature: `v1,AAAA v1,${sig}` }, body, NOW)).toBe(true)
  })
  it('rejects a changed body, another secret, old timestamps and missing headers', async () => {
    const body = '{"type":"email.delivered"}'
    const sig = await signWebhook(SECRET, 'msg_1', String(NOW), body)
    const h = { id: 'msg_1', timestamp: String(NOW), signature: `v1,${sig}` }
    expect(await verifyWebhook(SECRET, h, body + ' ', NOW)).toBe(false)
    expect(await verifyWebhook('whsec_' + btoa('another-secret-another-secret!!'), h, body, NOW)).toBe(false)
    expect(await verifyWebhook(SECRET, h, body, NOW + 301)).toBe(false)
    expect(await verifyWebhook(SECRET, { ...h, signature: null }, body, NOW)).toBe(false)
    expect(await verifyWebhook(SECRET, { ...h, signature: `v2,${sig}` }, body, NOW)).toBe(false)
  })
})

describe('events', () => {
  it('maps Resend events and bounce types', () => {
    expect(parseEvent({ type: 'email.bounced', created_at: '2026-12-07T10:00:00Z', data: { email_id: 'e1', bounce: { type: 'Permanent', message: 'no such user' } } })).toMatchObject({
      type: 'bounced', providerMessageId: 'e1', hardBounce: true, occurredAt: '2026-12-07T10:00:00Z',
    })
    expect(parseEvent({ type: 'email.bounced', data: { email_id: 'e1', bounce: { type: 'Transient' } } })?.hardBounce).toBe(false)
    expect(parseEvent({ type: 'email.clicked', data: { email_id: 'e1', click: { link: 'https://x.ch' } } })?.detail).toEqual({ link: 'https://x.ch' })
    expect(parseEvent({ type: 'contact.created', data: { email_id: 'e1' } })).toBeNull()
    expect(parseEvent({ type: 'email.delivered', data: {} })).toBeNull()
  })
  it('moves message status forward only', () => {
    expect(nextStatus('sent', 'delivered')).toBe('delivered')
    expect(nextStatus('delivered', 'bounced')).toBe('bounced')
    expect(nextStatus('bounced', 'delivered')).toBe('bounced')
    expect(nextStatus('complained', 'bounced')).toBe('complained')
    expect(nextStatus('delivered', 'opened')).toBe('delivered')
  })
})

describe('auto-pause', () => {
  const limits = { bouncePauseRate: 0.05, complaintPauseRate: 0.003 }
  it('waits for enough emails', () => {
    expect(pauseDecision({ sent: 10, bounced: 5, complained: 1 }, limits)).toEqual({ pause: false })
  })
  it('pauses above the bounce rate, not at it', () => {
    expect(pauseDecision({ sent: 100, bounced: 5, complained: 0 }, limits)).toEqual({ pause: false })
    expect(pauseDecision({ sent: 100, bounced: 6, complained: 0 }, limits)).toEqual({ pause: true, reason: 'bounce_rate: 6.0% (6/100)' })
  })
  it('pauses on complaints first', () => {
    expect(pauseDecision({ sent: 200, bounced: 20, complained: 1 }, limits)).toEqual({ pause: true, reason: 'complaint_rate: 0.5% (1/200)' })
    expect(pauseDecision({ sent: 400, bounced: 0, complained: 1 }, limits)).toEqual({ pause: false })
  })
})
