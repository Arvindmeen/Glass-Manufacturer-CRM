import { describe, expect, it, vi } from 'vitest'
import { clickToken, readClickToken, readUnsubscribeToken, unsubscribeToken } from '../../supabase/functions/_shared/outreach/tokens.ts'
import { composeEmail, footerLines, footerProblems } from '../../supabase/functions/_shared/outreach/compose.ts'
import { mapDomainStatus, ResendProvider, resendPayload } from '../../supabase/functions/_shared/outreach/resend.ts'
import { formatAddress } from '../../supabase/functions/_shared/outreach/provider.ts'
import { buildContext, renderTemplate } from './template'
import type { OutreachClient, SendingDomain } from './types'

const SECRET = 'x'.repeat(40)
const MID = '1b4e28ba-2fa1-11d2-883f-0016d3cca427'

describe('signed tokens', () => {
  it('round-trips unsubscribe and click tokens', async () => {
    const u = await unsubscribeToken(SECRET, MID)
    expect(await readUnsubscribeToken(SECRET, u)).toEqual({ messageId: MID })
    const c = await clickToken(SECRET, MID, 3)
    expect(await readClickToken(SECRET, c)).toEqual({ messageId: MID, index: 3 })
    expect(u).toMatch(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/)
  })
  it('rejects tampered tokens, other secrets and the wrong token type', async () => {
    const u = await unsubscribeToken(SECRET, MID)
    const [p = '', s = ''] = u.split('.')
    expect(await readUnsubscribeToken(SECRET, `${p}.${s.slice(0, -1)}${s.endsWith('A') ? 'B' : 'A'}`)).toBeNull()
    expect(await readUnsubscribeToken('y'.repeat(40), u)).toBeNull()
    expect(await readClickToken(SECRET, u)).toBeNull()
    expect(await readUnsubscribeToken(SECRET, 'garbage')).toBeNull()
    // a validly signed payload that is not a message id
    const forged = await clickToken(SECRET, 'not-a-uuid', 1)
    expect(await readClickToken(SECRET, forged)).toBeNull()
  })
})

const client = (): OutreachClient => ({
  id: 'c1', name: 'Acme', slug: 'acme', companyName: 'Acme AG', companyAddress: 'Hauptstrasse 1, 3000 Bern', website: 'acme.ch',
  timezone: 'Europe/Zurich', sendDays: [1, 2, 3, 4, 5], sendStart: '08:00', sendEnd: '17:00', spacingMinSec: 60, spacingMaxSec: 240,
  maxPerRecipientDomainPerDay: null, bouncePauseRate: 0.05, complaintPauseRate: 0.003, allowRepeatContact: false, trackClicks: true,
  archived: false, createdAt: '', updatedAt: '',
})
const domain: SendingDomain = {
  id: 'd1', clientId: 'c1', domain: 'mail.acme.ch', fromName: 'Anna "A" Muster', fromEmail: 'anna@mail.acme.ch', replyTo: 'anna@acme.ch', receiveReplies: false, forwardTo: '',
  dailyLimit: 30, providerStatus: 'verified', active: true, createdAt: '', updatedAt: '',
}

describe('composeEmail', () => {
  const rendered = renderTemplate(
    { subject: 'Hallo <Welt>', body: 'Text [Demo](https://acme.ch/demo)\nMail: mailto:x@y.ch\nhttps://acme.ch/b' },
    buildContext({ client: client(), domain }),
  )

  it('adds footer, unsubscribe link, one-click headers and tracking', () => {
    const e = composeEmail({
      rendered, client: client(), domain, to: 'me@x.ch', messageId: MID, kind: 'test',
      unsubscribeUrl: 'https://app/u/T', oneClickUrl: 'https://fn/unsubscribe?t=T',
      clickUrls: ['https://fn/click?t=0', 'https://fn/click?t=1'], subjectPrefix: '[Test] ',
    })
    expect(e.subject).toBe('[Test] Hallo <Welt>')
    expect(e.headers['List-Unsubscribe']).toBe('<https://fn/unsubscribe?t=T>')
    expect(e.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click')
    expect(e.html).toContain('href="https://fn/click?t=0">Demo</a>')
    expect(e.html).toContain('href="https://fn/click?t=1">https://acme.ch/b</a>')
    expect(e.html).toContain('href="https://app/u/T"')
    expect(e.html).toContain('Hauptstrasse 1<br>3000 Bern')
    expect(e.html).toContain('href="https://acme.ch"')
    expect(e.html).toContain('<title>Hallo &lt;Welt&gt;</title>')
    expect(e.text).toContain('Abmelden / Unsubscribe: https://app/u/T')
    expect(e.text).toContain('Demo (https://acme.ch/demo)') // plain text keeps the real links
    expect(e.replyTo).toBe('anna@acme.ch')
    expect(e.tags).toEqual({ message_id: MID, client_id: 'c1', kind: 'test' })
    expect(e.idempotencyKey).toBe(MID)
  })

  it('keeps original links without tracking', () => {
    const e = composeEmail({ rendered, client: client(), domain, to: 'me@x.ch', messageId: MID, kind: 'campaign', unsubscribeUrl: 'u', oneClickUrl: 'o' })
    expect(e.html).toContain('href="https://acme.ch/demo"')
    expect(e.subject).toBe('Hallo <Welt>')
  })

  it('flags a footer without company or address', () => {
    expect(footerProblems({ ...client(), companyAddress: ' ' })).toEqual(['companyAddress'])
    expect(footerProblems({ ...client(), companyName: '', companyAddress: '' })).toEqual(['companyName', 'companyAddress'])
    expect(footerLines(client())).toEqual(['Acme AG', 'Hauptstrasse 1', '3000 Bern', 'acme.ch'])
  })
})

describe('Resend provider', () => {
  it('builds the API payload', () => {
    expect(formatAddress('Anna "A" <x>', 'a@b.ch')).toBe('"Anna A x" <a@b.ch>')
    const p = resendPayload({ from: { name: '', email: 'a@b.ch' }, to: 'c@d.ch', subject: 's', html: 'h', text: 't', headers: {}, tags: { message_id: MID, 'bad key': 'ü' } })
    expect(p).toMatchObject({ from: 'a@b.ch', to: ['c@d.ch'], tags: [{ name: 'message_id', value: MID }, { name: 'bad_key', value: '_' }] })
    expect('reply_to' in p).toBe(false)
  })

  it('maps success, retryable and permanent errors', async () => {
    const reply = (status: number, body: object) => vi.fn(async () => new Response(JSON.stringify(body), { status }))
    const email = { from: { name: 'A', email: 'a@b.ch' }, to: 'c@d.ch', subject: 's', html: 'h', text: 't', headers: {}, tags: {}, idempotencyKey: MID }
    const ok = reply(200, { id: 're_1' })
    expect(await new ResendProvider('k', ok).send(email)).toEqual({ ok: true, providerMessageId: 're_1' })
    const init = (ok.mock.calls[0] as unknown as [string, RequestInit])[1]
    expect((init.headers as Record<string, string>)['Idempotency-Key']).toBe(MID)
    expect(await new ResendProvider('k', reply(429, { message: 'slow down' })).send(email)).toMatchObject({ ok: false, retryable: true, error: 'slow down' })
    expect(await new ResendProvider('k', reply(422, { message: 'bad from' })).send(email)).toMatchObject({ ok: false, retryable: false })
  })

  it('maps domain states', () => {
    expect(['verified', 'failed', 'pending', 'not_started', 'temporary_failure'].map(mapDomainStatus)).toEqual(['verified', 'failed', 'pending', 'pending', 'pending'])
  })
})

describe('token edge cases', () => {
  const SECRET2 = 'z'.repeat(40)
  it('rejects empty, malformed and truncated tokens', async () => {
    for (const bad of ['', '.', 'abc', 'a.b', `${'a'.repeat(10)}.`, '.'.repeat(30)]) {
      expect(await readUnsubscribeToken(SECRET2, bad)).toBeNull()
      expect(await readClickToken(SECRET2, bad)).toBeNull()
    }
  })
  it('rejects a valid signature over a payload that is not a message id', async () => {
    const t = await clickToken(SECRET2, 'not-a-uuid', 1)
    expect(await readClickToken(SECRET2, t)).toBeNull()
  })
})
