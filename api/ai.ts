import type { IncomingMessage, ServerResponse } from 'node:http'

/**
 * Vercel Serverless Function: /api/ai — the server side of every AI feature.
 *
 * - The OpenAI key lives only in the server environment (OPENAI_API_KEY). It is never sent to
 *   the browser, never logged, and OpenAI error texts are cleaned of any key fragment.
 * - Only signed-in team members may use it: the caller sends their Supabase access token, which
 *   is checked with Supabase, and the account must belong to at least one client workspace.
 *   Nobody else can spend the company's OpenAI credit through this address.
 * - The server decides the model and the limits; the browser cannot ask for anything else.
 *
 *   GET                  → { configured }  (whether the server key is set; nothing else)
 *   POST ?op=chat        → JSON { messages, json?, temperature? }  → OpenAI's answer
 *   POST ?op=transcribe  → multipart form with "file" (+ "prompt", "model")  → OpenAI's answer
 */

const OPENAI = 'https://api.openai.com/v1'
const CHAT_MODEL = 'gpt-4o-mini'
const TRANSCRIBE_MODELS = new Set(['gpt-4o-mini-transcribe', 'whisper-1'])
const MAX_JSON_BYTES = 400_000
const MAX_AUDIO_BYTES = 4_000_000 // Vercel accepts 4.5 MB request bodies
const MAX_MESSAGES = 40
const MAX_TOKENS = 4000
const PER_MINUTE = 30 // requests per user per minute
const AUTH_TTL_MS = 5 * 60_000

const env = (k: string) => (process.env[k] ?? '').trim()
const openaiKey = () => env('OPENAI_API_KEY')
const supabaseUrl = () => env('SUPABASE_URL') || env('VITE_SUPABASE_URL')
const supabaseAnon = () => env('SUPABASE_ANON_KEY') || env('VITE_SUPABASE_ANON_KEY')

function send(res: ServerResponse, status: number, body: unknown) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(body))
}
const fail = (res: ServerResponse, status: number, message: string) => send(res, status, { error: { message } })

/** The raw request body, refusing anything larger than `limit`. */
function readRaw(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = []
    let size = 0
    req.on('data', (c: Buffer) => {
      size += c.length
      if (size > limit) {
        reject(new Error('too-large'))
        req.destroy()
      } else parts.push(c)
    })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })
}

/* ---------- who is calling ---------- */

const authCache = new Map<string, { user: string; until: number }>()

/** The Supabase user id behind the bearer token, if it belongs to a team member. */
async function teamMember(req: IncomingMessage): Promise<string | null> {
  const header = req.headers.authorization ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(token)) return null
  const now = Date.now()
  const hit = authCache.get(token)
  if (hit && hit.until > now) return hit.user
  const base = supabaseUrl()
  const anon = supabaseAnon()
  if (!base || !anon) return null
  const headers = { apikey: anon, Authorization: `Bearer ${token}` }
  const who = await fetch(`${base}/auth/v1/user`, { headers })
  if (!who.ok) return null
  const user = ((await who.json()) as { id?: string }).id
  if (!user) return null
  // Row-level security shows a user only the workspaces they belong to.
  const member = await fetch(`${base}/rest/v1/client_members?select=client_id&user_id=eq.${encodeURIComponent(user)}&limit=1`, { headers })
  if (!member.ok || !((await member.json()) as unknown[]).length) return null
  for (const [k, v] of authCache) if (v.until <= now) authCache.delete(k)
  authCache.set(token, { user, until: now + AUTH_TTL_MS })
  return user
}

const usage = new Map<string, number[]>()
function overLimit(user: string) {
  const now = Date.now()
  const recent = (usage.get(user) ?? []).filter((t) => now - t < 60_000)
  recent.push(now)
  usage.set(user, recent)
  return recent.length > PER_MINUTE
}

/* ---------- forwarding ---------- */

/** Passes OpenAI's status and body back, with any key fragment removed. */
async function relay(res: ServerResponse, upstream: Response) {
  const text = (await upstream.text()).replace(/sk-[\w*.-]+/g, 'sk-…')
  res.statusCode = upstream.status
  res.setHeader('Content-Type', 'application/json')
  res.setHeader('Cache-Control', 'no-store')
  res.end(text)
}

interface Msg {
  role: string
  content: string
}
const validMessages = (v: unknown): v is Msg[] =>
  Array.isArray(v) &&
  v.length > 0 &&
  v.length <= MAX_MESSAGES &&
  v.every((m) => m && typeof m === 'object' && ['system', 'user', 'assistant'].includes((m as Msg).role) && typeof (m as Msg).content === 'string')

async function chat(req: IncomingMessage, res: ServerResponse) {
  let body: { messages?: unknown; json?: unknown; temperature?: unknown }
  try {
    body = JSON.parse((await readRaw(req, MAX_JSON_BYTES)).toString('utf8'))
  } catch {
    return fail(res, 400, 'Invalid request')
  }
  if (!validMessages(body.messages)) return fail(res, 400, 'Invalid request')
  const temperature = typeof body.temperature === 'number' ? Math.min(1, Math.max(0, body.temperature)) : 0.2
  const upstream = await fetch(`${OPENAI}/chat/completions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${openaiKey()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: CHAT_MODEL,
      messages: body.messages.map((m) => ({ role: m.role, content: m.content })),
      temperature,
      max_tokens: MAX_TOKENS,
      ...(body.json === true ? { response_format: { type: 'json_object' } } : {}),
    }),
  })
  return relay(res, upstream)
}

async function transcribe(req: IncomingMessage, res: ServerResponse) {
  const type = req.headers['content-type'] ?? ''
  if (!type.startsWith('multipart/form-data')) return fail(res, 400, 'Invalid request')
  let form: FormData
  try {
    const raw = await readRaw(req, MAX_AUDIO_BYTES)
    form = await new Request('http://local/', { method: 'POST', headers: { 'content-type': type }, body: new Uint8Array(raw) }).formData()
  } catch {
    return fail(res, 413, 'Recording too long')
  }
  const file = form.get('file')
  if (!(file instanceof Blob) || !file.size) return fail(res, 400, 'Invalid request')
  const model = String(form.get('model') ?? '')
  const out = new FormData()
  out.append('file', file, (file as File).name || 'voice.webm')
  out.append('model', TRANSCRIBE_MODELS.has(model) ? model : 'whisper-1')
  out.append('prompt', String(form.get('prompt') ?? '').slice(0, 1000))
  const upstream = await fetch(`${OPENAI}/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${openaiKey()}` },
    body: out,
  })
  return relay(res, upstream)
}

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const method = (req.method ?? 'GET').toUpperCase()
  if (method === 'GET') return send(res, 200, { configured: !!openaiKey() && !!supabaseUrl() && !!supabaseAnon() })
  if (method !== 'POST') return fail(res, 405, 'Method Not Allowed')
  // Only this site may call it (browsers always send Origin on POST).
  const origin = req.headers.origin
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0]?.trim()
  if (origin && host && URL.canParse(origin) && new URL(origin).host !== host) return fail(res, 403, 'Forbidden')
  if (!openaiKey()) return fail(res, 503, 'AI is not configured on the server')
  try {
    const user = await teamMember(req)
    if (!user) return fail(res, 401, 'Sign in to use AI features')
    if (overLimit(user)) return fail(res, 429, 'Too many requests')
    const op = new URL(req.url ?? '/', 'http://local').searchParams.get('op')
    if (op === 'chat') return await chat(req, res)
    if (op === 'transcribe') return await transcribe(req, res)
    return fail(res, 404, 'Unknown operation')
  } catch {
    return fail(res, 502, 'AI service unavailable')
  }
}
