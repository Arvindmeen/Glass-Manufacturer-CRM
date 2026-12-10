import { describe, expect, it } from 'vitest'
import { chatPayload, KEY_PATTERN, lockWithSession, parseChat, rateLimiter, redactKeys, transcribeModel, unlockWithSession } from '../../supabase/functions/_shared/ai/core.ts'

// Built at runtime so the secret scanner never sees a key-shaped literal (not a real key).
const KEY = ['sk', 'proj', 'x'.repeat(30)].join('-')
const code = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

describe('"until I close the browser" key lock', () => {
  it('only the same browser tab code and user unlock the key', async () => {
    const tab = code()
    const locked = await lockWithSession(KEY, tab, 'user-1')
    expect(locked).not.toContain(KEY)
    expect(await unlockWithSession(locked, tab, 'user-1')).toBe(KEY)
    expect(await unlockWithSession(locked, code(), 'user-1')).toBeNull() // browser closed: new code
    expect(await unlockWithSession(locked, tab, 'user-2')).toBeNull() // another account
    expect(await unlockWithSession(`${locked}x`, tab, 'user-1')).toBeNull() // tampered
    expect(await unlockWithSession(locked, 'short', 'user-1')).toBeNull()
  })
})

describe('AI request checks', () => {
  it('accepts a normal chat and fixes model and limits', () => {
    const r = parseChat({ messages: [{ role: 'user', content: 'hi' }], temperature: 9, model: 'gpt-4-expensive', json: true })
    expect(r).not.toBeNull()
    expect(chatPayload(r!)).toEqual({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'hi' }], temperature: 1, max_tokens: 4000, response_format: { type: 'json_object' } })
  })
  it('rejects malformed or oversized requests', () => {
    expect(parseChat(null)).toBeNull()
    expect(parseChat({ messages: [] })).toBeNull()
    expect(parseChat({ messages: [{ role: 'hacker', content: 'x' }] })).toBeNull()
    expect(parseChat({ messages: [{ role: 'user', content: 5 }] })).toBeNull()
    expect(parseChat({ messages: Array.from({ length: 41 }, () => ({ role: 'user', content: 'x' })) })).toBeNull()
    expect(parseChat({ messages: [{ role: 'user', content: 'x'.repeat(300_001) }] })).toBeNull()
  })
  it('allows only known voice models', () => {
    expect(transcribeModel('gpt-4o-mini-transcribe')).toBe('gpt-4o-mini-transcribe')
    expect(transcribeModel('something-else')).toBe('whisper-1')
  })
  it('never passes a key fragment on', () => {
    expect(redactKeys(`Incorrect API key provided: ${KEY}`)).not.toContain(KEY)
  })
  it('accepts only OpenAI secret keys', () => {
    expect(KEY_PATTERN.test(KEY)).toBe(true)
    expect(KEY_PATTERN.test('hello')).toBe(false)
  })
  it('limits requests per user per minute', () => {
    const over = rateLimiter(2)
    expect([over('a', 0), over('a', 1), over('a', 2), over('b', 3), over('a', 61_000)]).toEqual([false, false, true, false, false])
  })
})
