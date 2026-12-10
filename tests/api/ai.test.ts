import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import handler from '../../api/ai.ts'

const realFetch = globalThis.fetch
// Built at runtime so the secret scanner never sees a key-shaped literal (it is not a real key).
const KEY = ['sk', 'test', 'dummy', '0'.repeat(24)].join('-')
let base = ''
let server: http.Server
const upstream: { url: string; body: unknown }[] = []

/** Stands in for Supabase (user + membership) and OpenAI; requests to the test server pass through. */
function fakeNetwork(member = true) {
  vi.stubGlobal('fetch', async (input: string | URL, init: RequestInit = {}) => {
    const url = String(input)
    if (url.startsWith(base)) return realFetch(url, init)
    // Each token is its own user, so rate limits of one test never affect another.
    if (url.endsWith('/auth/v1/user')) return Response.json({ id: new Headers(init.headers).get('Authorization')?.slice(7) })
    if (url.includes('/rest/v1/client_members')) return Response.json(member ? [{ client_id: 'c1' }] : [])
    if (url.includes('/chat/completions')) {
      upstream.push({ url, body: JSON.parse(String(init.body)) })
      return Response.json({ choices: [{ message: { content: 'hi' } }], echo: `bad key ${KEY}` })
    }
    if (url.includes('/audio/transcriptions')) {
      const form = init.body as FormData
      upstream.push({ url, body: { model: form.get('model'), size: (form.get('file') as Blob).size } })
      return Response.json({ text: 'hallo' })
    }
    throw new Error(`unexpected request ${url}`)
  })
}

const post = (op: string, body: BodyInit, headers: Record<string, string> = {}, token = 'aaa.bbb.ccc') =>
  realFetch(`${base}?op=${op}`, { method: 'POST', body, headers: { Authorization: `Bearer ${token}`, ...headers } })

beforeAll(async () => {
  server = http.createServer((req, res) => void handler(req, res))
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api/ai`
})
afterAll(() => {
  server.close()
})
beforeEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  upstream.length = 0
  vi.stubEnv('OPENAI_API_KEY', KEY)
  vi.stubEnv('VITE_SUPABASE_URL', 'https://sb.example')
  vi.stubEnv('VITE_SUPABASE_ANON_KEY', 'x'.repeat(30))
})

describe('/api/ai', () => {
  it('reports whether the server holds a key, and nothing else', async () => {
    expect(await (await realFetch(base)).json()).toEqual({ configured: true })
    vi.stubEnv('OPENAI_API_KEY', '')
    expect(await (await realFetch(base)).json()).toEqual({ configured: false })
  })

  it('refuses callers without a valid team session', async () => {
    fakeNetwork(false)
    expect((await post('chat', '{}', {}, '')).status).toBe(401)
    expect((await post('chat', '{}', {}, 'not-a-jwt')).status).toBe(401)
    // Signed in, but not a member of any workspace.
    expect((await post('chat', '{}', {}, 'member.less.token')).status).toBe(401)
  })

  it('refuses other websites', async () => {
    fakeNetwork()
    expect((await post('chat', '{}', { Origin: 'https://evil.example' })).status).toBe(403)
  })

  it('forces the model and limits, and never returns the key', async () => {
    fakeNetwork()
    const res = await post('chat', JSON.stringify({ messages: [{ role: 'user', content: 'x' }], model: 'gpt-4-expensive', temperature: 5 }), {}, 'chat.user.token')
    expect(res.status).toBe(200)
    const text = await res.text()
    expect(text).not.toContain(KEY)
    expect(upstream[0]?.body).toMatchObject({ model: 'gpt-4o-mini', max_tokens: 4000, temperature: 1 })
  })

  it('rejects malformed chat requests', async () => {
    fakeNetwork()
    expect((await post('chat', JSON.stringify({ messages: [{ role: 'hacker', content: 'x' }] }), {}, 'bad.role.token')).status).toBe(400)
    expect((await post('chat', 'not json', {}, 'bad.json.token')).status).toBe(400)
    expect((await post('nope', '{}', {}, 'bad.op.token')).status).toBe(404)
  })

  it('forwards voice recordings with an allowed model only', async () => {
    fakeNetwork()
    const form = new FormData()
    form.append('file', new Blob([new Uint8Array(500)], { type: 'audio/webm' }), 'voice.webm')
    form.append('model', 'some-other-model')
    const res = await post('transcribe', form, {}, 'voice.user.token')
    expect(await res.json()).toEqual({ text: 'hallo' })
    expect(upstream[0]?.body).toEqual({ model: 'whisper-1', size: 500 })
  })

  it('rate-limits each user', async () => {
    fakeNetwork()
    const statuses: number[] = []
    for (let i = 0; i < 31; i++) statuses.push((await post('nope', '{}', {}, 'busy.user.token')).status)
    // The first 30 reach the router (404 for the unknown op), the 31st is stopped before it.
    expect(statuses.slice(0, 30).every((s) => s === 404)).toBe(true)
    expect(statuses[30]).toBe(429)
  })
})
