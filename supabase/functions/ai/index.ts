// POST /functions/v1/ai?op=status|save|mode|delete|chat|transcribe
//
// Every user's own OpenAI key, kept encrypted in Supabase Vault and used only here:
// the browser saves it once and never holds, sees or sends it again.
//   status      → { hasKey, mode, hint }                  (never the key)
//   save        → { key, mode }   checks the key with OpenAI, then stores it
//   mode        → { mode }        "remember" ↔ "until I close the browser"
//   delete      → removes the key
//   chat        → { messages, json?, temperature? }       → OpenAI's answer
//   transcribe  → multipart "file" (+ "model", "prompt")   → OpenAI's answer
// Signed-in users only (Authorization: Bearer <session token>). "Until I close the browser"
// keys are locked with the tab's random code (header X-AI-Session), see _shared/ai/core.ts.
import { adminClient, CORS, json } from '../_shared/http.ts'
import {
  chatPayload,
  KEY_PATTERN,
  lockWithSession,
  MAX_AUDIO_BYTES,
  OPENAI,
  parseChat,
  rateLimiter,
  redactKeys,
  SESSION_RE,
  transcribeModel,
  unlockWithSession,
  type KeyMode,
} from '../_shared/ai/core.ts'

const CORS_AI = { ...CORS, 'Access-Control-Allow-Headers': `${CORS['Access-Control-Allow-Headers']}, x-ai-session` }
const reply = (body: unknown, status = 200) => {
  const r = json(body, status)
  for (const [k, v] of Object.entries(CORS_AI)) r.headers.set(k, v)
  r.headers.set('Cache-Control', 'no-store')
  return r
}

const aiLimit = rateLimiter(30) // AI requests per user per minute
const keyLimit = rateLimiter(10) // key changes per user per minute

type Admin = ReturnType<typeof adminClient>

/** The user's key in clear text, or null (none saved, expired, or locked to another browser tab). */
async function userKey(admin: Admin, userId: string, code: string, touch: boolean): Promise<{ key: string | null; mode: KeyMode | null; hint: string }> {
  const { data, error } = await admin.rpc('ai_key_get', { uid: userId, touch })
  if (error) throw error
  const row = (data as { mode: KeyMode; val: string; key_hint: string }[] | null)?.[0]
  if (!row) return { key: null, mode: null, hint: '' }
  const key = row.mode === 'session' ? await unlockWithSession(row.val, code, userId) : row.val
  return { key, mode: row.mode, hint: row.key_hint }
}

async function storeKey(admin: Admin, userId: string, key: string, mode: KeyMode, code: string) {
  const val = mode === 'session' ? await lockWithSession(key, code, userId) : key
  const expires = mode === 'session' ? new Date(Date.now() + 24 * 3600_000).toISOString() : null
  const { error } = await admin.rpc('ai_key_put', { uid: userId, val, key_mode: mode, hint: key.slice(-4), expires })
  if (error) throw error
}

/** OpenAI's status and body, with any key fragment removed. */
async function relay(upstream: Response) {
  return new Response(redactKeys(await upstream.text()), {
    status: upstream.status,
    headers: { ...CORS_AI, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  })
}

Deno.serve(async (req): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_AI })
  if (req.method !== 'POST') return reply({ error: 'method' }, 405)
  try {
    const admin = adminClient()
    const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
    const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } }
    const user = auth.user
    if (!user) return reply({ error: 'not_signed_in' }, 401)
    const code = req.headers.get('x-ai-session') ?? ''
    const op = new URL(req.url).searchParams.get('op')

    if (op === 'status') {
      const k = await userKey(admin, user.id, code, false)
      return reply({ hasKey: !!k.key, mode: k.mode ?? 'device', hint: k.key ? k.hint : '' })
    }

    if (op === 'save' || op === 'mode' || op === 'delete') {
      if (keyLimit(user.id)) return reply({ error: 'rate' }, 429)
      if (op === 'delete') {
        const { error } = await admin.rpc('ai_key_delete', { uid: user.id })
        if (error) throw error
        return reply({ hasKey: false, mode: 'device', hint: '' })
      }
      const body = (await req.json().catch(() => ({}))) as { key?: unknown; mode?: unknown }
      const mode: KeyMode = body.mode === 'session' ? 'session' : 'device'
      if (mode === 'session' && !SESSION_RE.test(code)) return reply({ error: 'bad_request' }, 400)
      let key: string
      if (op === 'save') {
        key = typeof body.key === 'string' ? body.key.trim() : ''
        if (!KEY_PATTERN.test(key)) return reply({ error: 'invalid_key' }, 400)
        // Check it before storing, so a typo is reported now and not at the first voice command.
        const check = await fetch(`${OPENAI}/models`, { headers: { Authorization: `Bearer ${key}` } })
        if (check.status === 401 || check.status === 403) return reply({ error: 'invalid_key' }, 400)
      } else {
        const current = await userKey(admin, user.id, code, false)
        if (!current.key) return reply({ error: 'no_key' }, 412)
        key = current.key
      }
      await storeKey(admin, user.id, key, mode, code)
      return reply({ hasKey: true, mode, hint: key.slice(-4) })
    }

    if (op === 'chat' || op === 'transcribe') {
      if (aiLimit(user.id)) return reply({ error: { message: 'Too many requests' } }, 429)
      const { key } = await userKey(admin, user.id, code, true)
      if (!key) return reply({ error: 'no_key' }, 412)

      if (op === 'chat') {
        const parsed = parseChat(await req.json().catch(() => null))
        if (!parsed) return reply({ error: { message: 'Invalid request' } }, 400)
        return relay(
          await fetch(`${OPENAI}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(chatPayload(parsed)),
          }),
        )
      }

      if (Number(req.headers.get('content-length') ?? 0) > MAX_AUDIO_BYTES) return reply({ error: { message: 'Recording too long' } }, 413)
      const form = await req.formData().catch(() => null)
      const file = form?.get('file')
      if (!(file instanceof File) || !file.size || file.size > MAX_AUDIO_BYTES) return reply({ error: { message: 'Invalid request' } }, 400)
      const out = new FormData()
      out.append('file', file, file.name || 'voice.webm')
      out.append('model', transcribeModel(form?.get('model')))
      out.append('prompt', String(form?.get('prompt') ?? '').slice(0, 1000))
      return relay(await fetch(`${OPENAI}/audio/transcriptions`, { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: out }))
    }

    return reply({ error: 'unknown_operation' }, 404)
  } catch (e) {
    console.error('ai function failed', e instanceof Error ? e.message : 'unknown error')
    return reply({ error: { message: 'AI service unavailable' } }, 502)
  }
})
