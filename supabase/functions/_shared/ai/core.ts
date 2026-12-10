/**
 * Server logic of the AI features (edge function `ai`), kept free of Deno APIs so the app's
 * tests can run it: request checks, the fixed model and limits, and the session-key encryption.
 */

export const OPENAI = 'https://api.openai.com/v1'
export const CHAT_MODEL = 'gpt-4o-mini'
export const TRANSCRIBE_MODELS = new Set(['gpt-4o-mini-transcribe', 'whisper-1'])
export const MAX_MESSAGES = 40
export const MAX_CHARS = 300_000
export const MAX_TOKENS = 4000
export const MAX_AUDIO_BYTES = 4_000_000
/** Accepts OpenAI secret keys (sk-…, sk-proj-…) and nothing else. */
export const KEY_PATTERN = /^sk-[A-Za-z0-9_-]{20,}$/
/** The random code a browser tab keeps for "until I close the browser" (32 bytes, base64url). */
export const SESSION_RE = /^[A-Za-z0-9_-]{43}$/

export type KeyMode = 'device' | 'session'

export interface ChatRequest {
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[]
  json: boolean
  temperature: number
}

/** A checked chat request, or null when it is malformed or too large. */
export function parseChat(body: unknown): ChatRequest | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { messages?: unknown; json?: unknown; temperature?: unknown }
  if (!Array.isArray(b.messages) || !b.messages.length || b.messages.length > MAX_MESSAGES) return null
  let chars = 0
  const messages: ChatRequest['messages'] = []
  for (const m of b.messages) {
    if (!m || typeof m !== 'object') return null
    const { role, content } = m as { role?: unknown; content?: unknown }
    if ((role !== 'system' && role !== 'user' && role !== 'assistant') || typeof content !== 'string') return null
    chars += content.length
    messages.push({ role, content })
  }
  if (chars > MAX_CHARS) return null
  const temperature = typeof b.temperature === 'number' && Number.isFinite(b.temperature) ? Math.min(1, Math.max(0, b.temperature)) : 0.2
  return { messages, json: b.json === true, temperature }
}

/** The body sent to OpenAI: model and limits are always the server's. */
export const chatPayload = (r: ChatRequest) => ({
  model: CHAT_MODEL,
  messages: r.messages,
  temperature: r.temperature,
  max_tokens: MAX_TOKENS,
  ...(r.json ? { response_format: { type: 'json_object' } } : {}),
})

export const transcribeModel = (requested: unknown) => (typeof requested === 'string' && TRANSCRIBE_MODELS.has(requested) ? requested : 'whisper-1')

/** OpenAI error texts can echo part of a key: never pass any of it on. */
export const redactKeys = (text: string) => text.replace(/sk-[\w*.-]+/g, 'sk-…')

/** Simple per-user limit: at most `max` events per minute. */
export function rateLimiter(max: number) {
  const hits = new Map<string, number[]>()
  return (user: string, now = Date.now()) => {
    const recent = (hits.get(user) ?? []).filter((t) => now - t < 60_000)
    recent.push(now)
    hits.set(user, recent)
    return recent.length > max
  }
}

/* ---------- "until I close the browser": the key is locked with the tab's random code ---------- */

const b64url = (b: Uint8Array) => btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64url = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
const enc = new TextEncoder()

async function sessionKey(code: string, userId: string) {
  const raw = await crypto.subtle.importKey('raw', fromB64url(code) as BufferSource, 'HKDF', false, ['deriveKey'])
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(userId), info: enc.encode('glasscrm-ai-session-key-v1') },
    raw,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  )
}

/** Encrypts `apiKey` so that only the browser tab holding `code` can unlock it again. */
export async function lockWithSession(apiKey: string, code: string, userId: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(userId) }, await sessionKey(code, userId), enc.encode(apiKey))
  return `s1.${b64url(iv)}.${b64url(new Uint8Array(data))}`
}

/** The key locked by `lockWithSession`, or null with a different code, user or a damaged value. */
export async function unlockWithSession(locked: string, code: string, userId: string): Promise<string | null> {
  const [v, iv = '', data = ''] = locked.split('.')
  if (v !== 's1' || !SESSION_RE.test(code)) return null
  try {
    const clear = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64url(iv) as BufferSource, additionalData: enc.encode(userId) },
      await sessionKey(code, userId),
      fromB64url(data) as BufferSource,
    )
    return new TextDecoder().decode(clear)
  } catch {
    return null
  }
}
