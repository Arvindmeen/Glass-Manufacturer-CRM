/**
 * Each user's own OpenAI key lives on the server (Supabase Vault, edge function `ai`).
 * This browser never stores, sees or sends the key after saving it: AI requests go to the
 * function with the user's sign-in token, and the function adds the key.
 *
 * "Until I close the browser": the tab keeps a random code in sessionStorage. The server locks the
 * key with it, so the stored copy is useless once the browser (and with it the code) is gone.
 */
import { getAuth, getSupabase, startAuth, subscribeAuth, supabaseConfigured } from '../outreach/backend/supabase'

export type KeyMode = 'device' | 'session'
/** Accepts OpenAI secret keys (sk-…, sk-proj-…) and nothing else. */
export const KEY_PATTERN = /^sk-[A-Za-z0-9_-]{20,}$/

const URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
const ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()
const AUTH_STORAGE = 'glasscrm:outreach:auth'
const SESSION_CODE = 'glasscrm:ai-session'

export class MissingKeyError extends Error {
  constructor() {
    super('missing-key')
  }
}
export class SignInRequiredError extends Error {
  constructor() {
    super('sign-in-required')
  }
}
export class InvalidKeyError extends Error {
  constructor() {
    super('invalid-key')
  }
}

/* ---------- status for the UI (never any part of the key) ---------- */

export interface KeyStatus {
  signedIn: boolean
  hasKey: boolean
  mode: KeyMode
  /** True until the first answer from the server. */
  loading: boolean
}

let status: KeyStatus = { signedIn: false, hasKey: false, mode: 'device', loading: supabaseConfigured && hasStoredSession() }
const listeners = new Set<() => void>()
function setStatus(next: Partial<KeyStatus>) {
  status = { ...status, ...next }
  listeners.forEach((l) => l())
}
export const subscribeKey = (l: () => void) => {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
export const keyStatus = () => status

/** Resolves once the server has said whether the user has a key (at most `maxMs`). */
export function keyKnown(maxMs = 8000): Promise<void> {
  if (!status.loading) return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer)
      off()
      resolve()
    }
    const off = subscribeKey(() => {
      if (!status.loading) done()
    })
    const timer = setTimeout(done, maxMs)
  })
}

function hasStoredSession() {
  try {
    return !!localStorage.getItem(AUTH_STORAGE)
  } catch {
    return false
  }
}

/** This tab's random code for "until I close the browser" (made on first use). */
function sessionCode() {
  try {
    let code = sessionStorage.getItem(SESSION_CODE)
    if (!code) {
      const bytes = crypto.getRandomValues(new Uint8Array(32))
      code = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      sessionStorage.setItem(SESSION_CODE, code)
    }
    return code
  } catch {
    return ''
  }
}

async function accessToken(): Promise<string | null> {
  if (!supabaseConfigured) return null
  const { data } = await (await getSupabase()).auth.getSession()
  return data.session?.access_token ?? null
}

/** A request to the `ai` function with the user's session; throws SignInRequiredError without one. */
export async function aiRequest(op: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken().catch(() => null)
  if (!token) throw new SignInRequiredError()
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  headers.set('apikey', ANON)
  headers.set('X-AI-Session', sessionCode())
  const res = await fetch(`${URL}/functions/v1/ai?op=${op}`, { ...init, method: 'POST', headers, credentials: 'omit', cache: 'no-store', redirect: 'error' })
  if (res.status === 401) {
    setStatus({ signedIn: false, hasKey: false })
    throw new SignInRequiredError()
  }
  if (res.status === 412) {
    setStatus({ hasKey: false })
    throw new MissingKeyError()
  }
  return res
}

async function keyOp(op: 'status' | 'save' | 'mode' | 'delete', body?: object) {
  const res = await aiRequest(op, body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {})
  const data = (await res.json().catch(() => ({}))) as { hasKey?: boolean; mode?: KeyMode; error?: string }
  if (data.error === 'invalid_key') throw new InvalidKeyError()
  if (!res.ok) throw new Error(data.error ?? `http_${res.status}`)
  setStatus({ signedIn: true, hasKey: !!data.hasKey, mode: data.mode === 'session' ? 'session' : 'device', loading: false })
}

export async function refreshKeyStatus() {
  try {
    await keyOp('status')
  } catch {
    setStatus({ loading: false })
  }
}

/** Sends the key to the server once; nothing of it stays in this browser. */
export const saveKey = (raw: string, mode: KeyMode) => keyOp('save', { key: raw.trim(), mode })
export const setKeyMode = (mode: KeyMode) => keyOp('mode', { mode })
export const removeKey = () => keyOp('delete')

/* ---------- start-up ---------- */

let started = false
/** Follows sign-in and sign-out, and moves a key kept by older versions in this browser to the server. */
export function initAIKey() {
  if (started || !supabaseConfigured) return
  started = true
  const sync = () => {
    const a = getAuth()
    if (a.status === 'signed-in') {
      setStatus({ signedIn: true, loading: true })
      void refreshKeyStatus().then(migrateBrowserKey)
    } else if (a.status === 'signed-out' || a.status === 'off') {
      setStatus({ signedIn: false, hasKey: false, loading: false })
    }
  }
  subscribeAuth(sync)
  if (hasStoredSession()) startAuth()
  sync()
}

/** Older versions kept the key (encrypted) in this browser: move it to the server, then erase it here. */
async function migrateBrowserKey() {
  if (!status.signedIn) return
  try {
    const vault = await import('./keyVault')
    const legacy = await vault.takeLegacyKey()
    if (!legacy) return
    if (!status.hasKey) {
      try {
        await saveKey(legacy.key, legacy.mode)
      } catch (e) {
        if (!(e instanceof InvalidKeyError)) throw e // a key OpenAI no longer accepts is simply dropped
      }
    }
    await vault.eraseLegacyKey()
  } catch {
    // stays in the browser until the next start; never lost
  }
}
