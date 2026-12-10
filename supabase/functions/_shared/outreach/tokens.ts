/**
 * Signed tokens for unsubscribe and click links: base64url(payload).base64url(HMAC-SHA256)[:22].
 * The payload only names a message (and a link index); everything else is looked up in the
 * database, so a token can never point a redirect at an arbitrary URL.
 */

const enc = new TextEncoder()

const b64url = (bytes: Uint8Array) => {
  let bin = ''
  for (const b of bytes) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const fromB64url = (s: string) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}

async function hmac(secret: string, data: string) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(data)))
}

const SIG_LEN = 22 // 128+ bits

async function sign(secret: string, payload: string) {
  const p = b64url(enc.encode(payload))
  return `${p}.${b64url(await hmac(secret, p)).slice(0, SIG_LEN)}`
}

async function verify(secret: string, token: string): Promise<string | null> {
  const m = /^([A-Za-z0-9_-]{1,200})\.([A-Za-z0-9_-]{22})$/.exec(token)
  if (!m) return null
  const [, payload = '', sig = ''] = m
  const expected = b64url(await hmac(secret, payload)).slice(0, SIG_LEN)
  let diff = 0
  for (let i = 0; i < SIG_LEN; i++) diff |= expected.charCodeAt(i) ^ sig.charCodeAt(i)
  if (diff !== 0) return null
  try {
    return new TextDecoder().decode(fromB64url(payload))
  } catch {
    return null
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export const unsubscribeToken = (secret: string, messageId: string) => sign(secret, `u:${messageId}`)
export const clickToken = (secret: string, messageId: string, index: number) => sign(secret, `c:${messageId}:${index}`)

export async function readUnsubscribeToken(secret: string, token: string): Promise<{ messageId: string } | null> {
  const p = await verify(secret, token)
  const id = p ? /^u:(.+)$/.exec(p)?.[1] : undefined
  return id && UUID.test(id) ? { messageId: id } : null
}

export async function readClickToken(secret: string, token: string): Promise<{ messageId: string; index: number } | null> {
  const p = await verify(secret, token)
  const [, id, index] = (p ? /^c:(.+):(\d{1,4})$/.exec(p) : null) ?? []
  return id && index && UUID.test(id) ? { messageId: id, index: Number(index) } : null
}
