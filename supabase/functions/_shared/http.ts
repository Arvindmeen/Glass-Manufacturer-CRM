// Helpers for the outreach edge functions (Deno). Not imported by the browser app.
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2'

export const CORS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } })

export const text = (body: string, status = 200) =>
  new Response(body, { status, headers: { ...CORS, 'Content-Type': 'text/plain; charset=utf-8' } })

export function env(name: string, fallback?: string): string {
  const v = Deno.env.get(name)?.trim()
  if (v) return v
  if (fallback !== undefined) return fallback
  throw new Error(`Missing function secret ${name}`)
}

/** Service-role client: bypasses RLS. Only for rows the function has already authorised. */
export const adminClient = (): SupabaseClient =>
  createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), { auth: { persistSession: false } })

export const functionsUrl = () => `${env('SUPABASE_URL')}/functions/v1`
/** The web app (unsubscribe confirmation page). */
export const appUrl = () => env('OUTREACH_APP_URL', 'https://glass-manufacturer-crm.vercel.app').replace(/\/+$/, '')
export const tokenSecret = () => {
  const s = env('OUTREACH_TOKEN_SECRET')
  if (s.length < 32) throw new Error('OUTREACH_TOKEN_SECRET must be at least 32 characters')
  return s
}

/** Signed-in caller (Bearer token checked by Supabase Auth) who is owner/editor of the client. */
export async function requireEditor(req: Request, admin: SupabaseClient, clientId: string) {
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (!token) return { ok: false as const, response: json({ error: 'not_signed_in' }, 401) }
  const { data: u, error } = await admin.auth.getUser(token)
  if (error || !u.user) return { ok: false as const, response: json({ error: 'not_signed_in' }, 401) }
  const { data: m } = await admin.from('client_members').select('role').eq('client_id', clientId).eq('user_id', u.user.id).maybeSingle()
  if (!m || !['owner', 'editor'].includes(m.role as string)) return { ok: false as const, response: json({ error: 'not_allowed' }, 403) }
  return { ok: true as const, user: u.user }
}

/** A client's provider secret, decrypted from Supabase Vault (service role only). */
export async function clientSecret(admin: SupabaseClient, clientId: string, provider: 'resend' | 'resend_webhook'): Promise<string | null> {
  const { data, error } = await admin.rpc('client_secret_value', { cid: clientId, prov: provider })
  if (error) throw error
  return typeof data === 'string' && data ? data : null
}

export const resendKey = (admin: SupabaseClient, clientId: string) => clientSecret(admin, clientId, 'resend')

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
