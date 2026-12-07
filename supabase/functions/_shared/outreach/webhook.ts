/**
 * Resend webhooks (sent through Svix): signature check and event mapping. Pure, shared with tests.
 * Signature: base64(HMAC-SHA256(base64decode(secret without "whsec_"), `${id}.${timestamp}.${body}`)),
 * header `svix-signature: v1,<sig> v1,<sig2>`; timestamps older/newer than 5 minutes are refused.
 */

const enc = new TextEncoder()
const b64 = (bytes: Uint8Array) => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin)
}
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

export const WEBHOOK_SECRET_RE = /^whsec_[A-Za-z0-9+/=]{20,}$/

export async function signWebhook(secret: string, id: string, timestamp: string, body: string) {
  const key = await crypto.subtle.importKey('raw', unb64(secret.replace(/^whsec_/, '')), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return b64(new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(`${id}.${timestamp}.${body}`))))
}

const safeEqual = (a: string, b: string) => {
  if (a.length !== b.length) return false
  let d = 0
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return d === 0
}

export async function verifyWebhook(
  secret: string,
  headers: { id: string | null; timestamp: string | null; signature: string | null },
  body: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<boolean> {
  const { id, timestamp, signature } = headers
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false
  if (Math.abs(nowSec - Number(timestamp)) > 300) return false
  let expected: string
  try {
    expected = await signWebhook(secret, id, timestamp, body)
  } catch {
    return false
  }
  return signature.split(' ').some((part) => {
    const [version, sig] = part.split(',')
    return version === 'v1' && !!sig && safeEqual(sig, expected)
  })
}

/* ---------- events ---------- */

export type EventType = 'sent' | 'delivered' | 'delivery_delayed' | 'bounced' | 'complained' | 'opened' | 'clicked' | 'failed' | 'unsubscribed'

const TYPES: Record<string, EventType> = {
  'email.sent': 'sent',
  'email.delivered': 'delivered',
  'email.delivery_delayed': 'delivery_delayed',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
  'email.failed': 'failed',
}

export interface ResendEvent {
  type?: string
  created_at?: string
  data?: {
    email_id?: string
    created_at?: string
    bounce?: { type?: string; subType?: string; message?: string }
    click?: { link?: string }
    [k: string]: unknown
  }
}

export interface ParsedEvent {
  type: EventType
  providerMessageId: string
  occurredAt: string
  /** Hard bounces (permanent) put the address on the suppression list; soft ones are only logged. */
  hardBounce: boolean
  detail: Record<string, unknown>
}

export function parseEvent(e: ResendEvent): ParsedEvent | null {
  const type = e.type ? TYPES[e.type] : undefined
  const id = e.data?.email_id
  if (!type || !id) return null
  const bounceType = String(e.data?.bounce?.type ?? '').toLowerCase()
  return {
    type,
    providerMessageId: id,
    occurredAt: e.created_at || e.data?.created_at || new Date().toISOString(),
    hardBounce: type === 'bounced' && !['transient', 'undetermined', 'soft'].includes(bounceType),
    detail: {
      ...(e.data?.bounce ? { bounce: e.data.bounce } : {}),
      ...(e.data?.click?.link ? { link: e.data.click.link } : {}),
    },
  }
}

/** Status a message moves to (later stages never go back: complained > bounced > delivered > sent). */
const RANK: Record<string, number> = { queued: 0, simulated: 0, failed: 0, sent: 1, delivered: 2, bounced: 3, complained: 4 }
export function nextStatus(current: string, event: EventType): string {
  const target = event === 'delivered' ? 'delivered' : event === 'bounced' ? 'bounced' : event === 'complained' ? 'complained' : null
  if (!target) return current
  return (RANK[target] ?? 0) > (RANK[current] ?? 0) ? target : current
}

/**
 * Should the campaign pause? Rates over emails handed to the provider; at least `minSent`
 * before acting so that one early bounce does not stop a campaign.
 */
export function pauseDecision(
  counts: { sent: number; bounced: number; complained: number },
  limits: { bouncePauseRate: number; complaintPauseRate: number },
  minSent = 20,
): { pause: false } | { pause: true; reason: string } {
  if (counts.sent < minSent) return { pause: false }
  const b = counts.bounced / counts.sent
  const c = counts.complained / counts.sent
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`
  if (counts.complained > 0 && c > limits.complaintPauseRate) return { pause: true, reason: `complaint_rate: ${pct(c)} (${counts.complained}/${counts.sent})` }
  if (counts.bounced > 0 && b > limits.bouncePauseRate) return { pause: true, reason: `bounce_rate: ${pct(b)} (${counts.bounced}/${counts.sent})` }
  return { pause: false }
}
