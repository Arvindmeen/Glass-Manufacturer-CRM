/**
 * AI through the server (/api/ai), so the OpenAI key never has to be in the browser.
 *
 * Used whenever the server has a key (OPENAI_API_KEY on Vercel) and the user is signed in to a
 * team account; the request carries only the user's own session token. Otherwise the AI
 * features fall back to the key saved on this device, exactly as before.
 */
import { supabaseConfigured } from '../outreach/backend/supabase'

const AUTH_STORAGE = 'glasscrm:outreach:auth'

let configured = false
let checked: Promise<void> | null = null

/** Asks the server once whether it holds a key. Never throws, never blocks longer than ~1.5 s. */
export function initServerAI() {
  checked ??= (async () => {
    if (!supabaseConfigured) return
    try {
      const res = await fetch('/api/ai', { cache: 'no-store', signal: AbortSignal.timeout(1500) })
      const type = res.headers.get('content-type') ?? ''
      configured = res.ok && type.includes('json') && ((await res.json()) as { configured?: boolean }).configured === true
    } catch {
      configured = false
    }
  })()
  return checked
}

/** A Supabase session is saved on this device (no SDK download needed to tell). */
function hasSession() {
  try {
    return !!localStorage.getItem(AUTH_STORAGE)
  } catch {
    return false
  }
}

/** True when AI requests can go through the server instead of a key in the browser. */
export const serverAIReady = () => configured && hasSession()

async function accessToken(): Promise<string | null> {
  const { getSupabase } = await import('../outreach/backend/supabase')
  const { data } = await (await getSupabase()).auth.getSession()
  return data.session?.access_token ?? null
}

/** Sends an AI request to the server with the user's session; null when not possible. */
export async function serverAIFetch(op: 'chat' | 'transcribe', init: RequestInit): Promise<Response | null> {
  if (!serverAIReady()) return null
  const token = await accessToken().catch(() => null)
  if (!token) return null
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  return fetch(`/api/ai?op=${op}`, { ...init, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error' })
}
