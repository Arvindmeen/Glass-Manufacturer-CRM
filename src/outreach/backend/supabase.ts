/**
 * Supabase connection for the outreach module.
 *
 * Configured with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (.env.local / Vercel env).
 * Without them the module keeps working on the local browser store. The SDK is loaded on
 * demand, so the CRM bundle does not grow for local use.
 */
import type { Session, SupabaseClient } from '@supabase/supabase-js'

const URL = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
const ANON = (import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()

export const supabaseConfigured = /^https:\/\/[a-z0-9-]+\.supabase\.(co|in)$|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(URL) && ANON.length > 20

let clientPromise: Promise<SupabaseClient> | null = null

export function getSupabase(): Promise<SupabaseClient> {
  if (!supabaseConfigured) return Promise.reject(new Error('Supabase is not configured'))
  return (clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(URL, ANON, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, storageKey: 'glasscrm:outreach:auth' },
    }),
  ))
}

/* ---------- auth state ---------- */

export type AuthState = { status: 'off' } | { status: 'loading' } | { status: 'signed-out' } | { status: 'signed-in'; session: Session }

let auth: AuthState = supabaseConfigured ? { status: 'loading' } : { status: 'off' }
const listeners = new Set<() => void>()
const setAuth = (a: AuthState) => {
  auth = a
  listeners.forEach((l) => l())
}

// An invitation or password-reset link: the person signs in through the link and then chooses a
// password. Read before the SDK removes the link details from the address.
let passwordNeeded = typeof location !== 'undefined' && /[#&?]type=(invite|recovery)\b/.test(location.hash + location.search)
export const needsPassword = () => passwordNeeded
const setPasswordNeeded = (v: boolean) => {
  passwordNeeded = v
  listeners.forEach((l) => l())
}

export const getAuth = () => auth
export const subscribeAuth = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

let started = false
/** Starts listening to the Supabase session once (called when the outreach module opens). */
export function startAuth() {
  if (started || !supabaseConfigured) return
  started = true
  void getSupabase().then(async (sb) => {
    const { data } = await sb.auth.getSession()
    setAuth(data.session ? { status: 'signed-in', session: data.session } : { status: 'signed-out' })
    sb.auth.onAuthStateChange((event, session) => {
      if (event === 'PASSWORD_RECOVERY') setPasswordNeeded(true)
      const prev = auth.status === 'signed-in' ? auth.session.user.id : null
      if (session && prev === session.user.id) return // token refresh: nothing to reload
      setAuth(session ? { status: 'signed-in', session } : { status: 'signed-out' })
    })
  }).catch(() => setAuth({ status: 'signed-out' }))
}

export async function signInWithPassword(email: string, password: string) {
  const sb = await getSupabase()
  const { error } = await sb.auth.signInWithPassword({ email, password })
  if (error) throw error
}

/** Sign-up is closed: owners add people (members edge function). This sets the invited person's password. */
export async function setPassword(password: string) {
  const sb = await getSupabase()
  const { error } = await sb.auth.updateUser({ password })
  if (error) throw error
  setPasswordNeeded(false)
}

export async function sendPasswordReset(email: string) {
  const sb = await getSupabase()
  const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: `${location.origin}/outreach` })
  if (error) throw error
}

export async function sendMagicLink(email: string) {
  const sb = await getSupabase()
  const { error } = await sb.auth.signInWithOtp({ email, options: { emailRedirectTo: `${location.origin}/outreach`, shouldCreateUser: false } })
  if (error) throw error
}

export async function signOut() {
  const sb = await getSupabase()
  await sb.auth.signOut()
  setPasswordNeeded(false)
}
