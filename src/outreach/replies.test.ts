import { describe, expect, it } from 'vitest'
import { findReplyToken, forwardEmail, isAutoReply, parseAddress, replyAddress, replySnippet } from '../../supabase/functions/_shared/outreach/replies.ts'
import { receivedFromApi, resendPayload } from '../../supabase/functions/_shared/outreach/resend.ts'

const SECRET = 'x'.repeat(40)
const MID = '3f2a9c1e-5b7d-4e8f-9a0b-1c2d3e4f5a6b'

describe('reply address', () => {
  it('round-trips and stays within 64 characters', async () => {
    const a = await replyAddress(SECRET, MID, 'Mail.Acme.CH')
    expect(a).toMatch(/^r-[0-9a-f]{32}-[0-9a-f]{16}@mail\.acme\.ch$/)
    expect(a.split('@')[0]?.length).toBeLessThanOrEqual(64)
    expect(await findReplyToken(SECRET, ['someone@else.ch', `"Acme" <${a.toUpperCase()}>`])).toEqual({ messageId: MID, host: 'mail.acme.ch' })
  })
  it('rejects a changed id or another secret', async () => {
    const a = await replyAddress(SECRET, MID, 'mail.acme.ch')
    expect(await findReplyToken(SECRET, [a.replace('r-3f', 'r-4f')])).toBeNull()
    expect(await findReplyToken('y'.repeat(40), [a])).toBeNull()
    expect(await findReplyToken(SECRET, ['info@acme.ch'])).toBeNull()
  })
})

describe('auto replies', () => {
  it('uses headers first', () => {
    expect(isAutoReply('Re: Ihre Anfrage', { 'auto-submitted': 'auto-replied' })).toBe(true)
    expect(isAutoReply('Re: Ihre Anfrage', { 'auto-submitted': 'no' })).toBe(false)
    expect(isAutoReply('Re: Glas', { precedence: 'bulk' })).toBe(true)
    expect(isAutoReply('Re: Glas', { 'x-autoreply': 'yes' })).toBe(true)
  })
  it('falls back to typical subjects in DE/EN/FR/IT', () => {
    for (const s of ['Out of Office: Glas', 'Abwesenheitsnotiz', 'Automatische Antwort: Offerte', 'Réponse automatique', 'Risposta automatica: vetro', 'Unzustellbar: Glas']) {
      expect(isAutoReply(s, {})).toBe(true)
    }
    expect(isAutoReply('Re: Offerte Glasfassade', {})).toBe(false)
  })
})

describe('snippet and addresses', () => {
  it('drops the quoted original', () => {
    const t = 'Guten Tag\n\nGerne, rufen Sie mich an.\n\nAm 07.12.2026 um 10:00 schrieb Acme <r-x@mail.acme.ch>:\n> Sehr geehrte\n> ...'
    expect(replySnippet(t)).toBe('Guten Tag Gerne, rufen Sie mich an.')
    expect(replySnippet('Yes please\n> quoted\nOn Mon, 7 Dec 2026, Acme wrote:\nold')).toBe('Yes please')
    expect(replySnippet('a'.repeat(600), 10)).toBe('aaaaaaaaa…')
  })
  it('parses senders', () => {
    expect(parseAddress('"Hans Muster" <Hans@Firma.ch>')).toEqual({ name: 'Hans Muster', email: 'hans@firma.ch' })
    expect(parseAddress('hans@firma.ch')).toEqual({ name: '', email: 'hans@firma.ch' })
  })
})

describe('forward', () => {
  it('sends from the client domain with the lead as Reply-To', () => {
    const e = forwardEmail({
      from: { name: 'Acme', email: 'info@mail.acme.ch' }, to: 'sales@acme.ch', sender: { name: 'Hans', email: 'hans@firma.ch' },
      subject: 'Re: Glas', html: null, text: 'Gerne <b>', autoReply: false, context: 'Herbst 2026', receivedId: 'rcv1',
    })
    expect(e).toMatchObject({ to: 'sales@acme.ch', replyTo: '"Hans" <hans@firma.ch>', subject: 'Re: Glas', idempotencyKey: 'fwd-rcv1' })
    expect(e.from).toEqual({ name: 'Hans via Acme', email: 'info@mail.acme.ch' })
    expect(e.html).toContain('Gerne &lt;b&gt;')
    expect(resendPayload({ ...e, attachments: [{ filename: 'original.eml', content: 'QQ==', contentType: 'message/rfc822' }] }).attachments).toEqual([
      { filename: 'original.eml', content: 'QQ==', content_type: 'message/rfc822' },
    ])
  })
  it('reads the received-email API response', () => {
    const r = receivedFromApi({ id: 'e1', from: 'hans@firma.ch', to: ['r-a@mail.acme.ch'], subject: 'Re', html: '<p>x</p>', text: null, headers: { 'Auto-Submitted': 'no' }, raw: { download_url: 'https://x' }, attachments: [{ filename: 'a.pdf', size: 3 }] })
    expect(r).toMatchObject({ id: 'e1', to: ['r-a@mail.acme.ch'], cc: [], headers: { 'auto-submitted': 'no' }, rawUrl: 'https://x', attachments: [{ filename: 'a.pdf', size: 3 }] })
  })
})
