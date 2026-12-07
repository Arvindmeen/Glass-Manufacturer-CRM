/** Resend implementation of EmailProvider (https://resend.com/docs/api-reference). */
import { formatAddress, type DomainState, type EmailProvider, type OutgoingEmail, type ProviderDomain, type SendResult } from './provider.ts'

const API = 'https://api.resend.com'

/** Resend tag values: ASCII letters, digits, underscore, dash; at most 256 characters. */
const tagValue = (v: string) => v.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 256)

export function resendPayload(e: OutgoingEmail) {
  return {
    from: formatAddress(e.from.name, e.from.email),
    to: [e.to],
    ...(e.replyTo ? { reply_to: e.replyTo } : {}),
    subject: e.subject,
    html: e.html,
    text: e.text,
    headers: e.headers,
    tags: Object.entries(e.tags).map(([name, value]) => ({ name: tagValue(name), value: tagValue(value) })),
    ...(e.attachments?.length ? { attachments: e.attachments.map((a) => ({ filename: a.filename, content: a.content, ...(a.contentType ? { content_type: a.contentType } : {}) })) } : {}),
  }
}

/** A received email (Resend inbound), as GET /emails/receiving/{id} returns it. */
export interface ReceivedEmail {
  id: string
  from: string
  to: string[]
  cc: string[]
  receivedFor: string[]
  subject: string
  html: string | null
  text: string | null
  /** Header names in lower case. */
  headers: Record<string, string>
  messageId: string
  rawUrl: string | null
  attachments: { filename: string; size: number }[]
}

const strs = (v: unknown) => (Array.isArray(v) ? v.map(String) : typeof v === 'string' && v ? [v] : [])

export function receivedFromApi(b: Record<string, unknown>): ReceivedEmail {
  const headers: Record<string, string> = {}
  const h = b.headers
  if (h && typeof h === 'object' && !Array.isArray(h)) for (const [k, v] of Object.entries(h)) headers[k.toLowerCase()] = Array.isArray(v) ? v.join(', ') : String(v)
  else if (Array.isArray(h)) for (const x of h as { name?: string; value?: string }[]) if (x?.name) headers[x.name.toLowerCase()] = String(x.value ?? '')
  const raw = b.raw as { download_url?: string } | null | undefined
  return {
    id: String(b.id ?? ''),
    from: String(b.from ?? ''),
    to: strs(b.to),
    cc: strs(b.cc),
    receivedFor: strs(b.received_for),
    subject: String(b.subject ?? ''),
    html: typeof b.html === 'string' ? b.html : null,
    text: typeof b.text === 'string' ? b.text : null,
    headers,
    messageId: String(b.message_id ?? ''),
    rawUrl: raw?.download_url ?? null,
    attachments: Array.isArray(b.attachments) ? (b.attachments as { filename?: string; size?: number }[]).map((a) => ({ filename: String(a.filename ?? ''), size: Number(a.size ?? 0) })) : [],
  }
}

export function mapDomainStatus(s: string): DomainState {
  if (s === 'verified') return 'verified'
  if (s === 'failed') return 'failed'
  return 'pending' // not_started, pending, temporary_failure
}

type Fetch = typeof fetch

export class ResendProvider implements EmailProvider {
  readonly name = 'resend'
  private apiKey: string
  private fetcher: Fetch
  constructor(apiKey: string, fetcher: Fetch = fetch) {
    this.apiKey = apiKey
    this.fetcher = fetcher
  }

  async send(email: OutgoingEmail): Promise<SendResult> {
    let res: Response
    try {
      res = await this.fetcher(`${API}/emails`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          ...(email.idempotencyKey ? { 'Idempotency-Key': email.idempotencyKey } : {}),
        },
        body: JSON.stringify(resendPayload(email)),
      })
    } catch (e) {
      return { ok: false, error: `network: ${(e as Error).message}`, retryable: true }
    }
    const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string }
    if (res.ok && body.id) return { ok: true, providerMessageId: body.id }
    return {
      ok: false,
      status: res.status,
      error: body.message || body.name || `HTTP ${res.status}`,
      retryable: res.status === 429 || res.status >= 500,
    }
  }

  async listDomains(): Promise<ProviderDomain[]> {
    const res = await this.fetcher(`${API}/domains`, { headers: { Authorization: `Bearer ${this.apiKey}` } })
    const body = (await res.json().catch(() => ({}))) as { data?: { id: string; name: string; status: string }[]; message?: string; name?: string }
    if (!res.ok) {
      const err = new Error(body.message || `HTTP ${res.status}`) as Error & { code?: string }
      err.code = body.name // e.g. restricted_api_key (a sending-only key cannot list domains)
      throw err
    }
    return (body.data ?? []).map((d) => ({ name: d.name.toLowerCase(), providerDomainId: d.id, status: mapDomainStatus(d.status) }))
  }

  /** Full content of a received email (inbound). Throws on errors so the webhook is retried. */
  async getReceived(id: string): Promise<ReceivedEmail> {
    const res = await this.fetcher(`${API}/emails/receiving/${encodeURIComponent(id)}`, { headers: { Authorization: `Bearer ${this.apiKey}` } })
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown>
    if (!res.ok) throw new Error(String(body.message ?? `HTTP ${res.status}`))
    return receivedFromApi(body)
  }
}
