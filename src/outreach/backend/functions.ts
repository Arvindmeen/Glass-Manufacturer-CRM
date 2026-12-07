/**
 * Calls to the outreach edge functions (supabase/functions). Only available in Supabase mode;
 * the signed-in user's session is sent along by the SDK.
 */
import type { T as Translate } from '../../i18n'
import { getSupabase } from './supabase'

/** Error codes returned by the functions (see supabase/functions/*). */
export type FnError = { error: string; message?: string; list?: string[]; fields?: string[]; limit?: number; status?: number }

export async function callFunction<T>(name: string, body: object): Promise<{ ok: true; data: T } | { ok: false; err: FnError }> {
  const sb = await getSupabase()
  const { data, error } = await sb.functions.invoke(name, { body })
  if (!error) return { ok: true, data: data as T }
  // FunctionsHttpError carries the Response with our JSON error body.
  const ctx = (error as { context?: unknown }).context
  if (ctx instanceof Response) {
    const parsed = (await ctx.json().catch(() => null)) as FnError | null
    if (parsed?.error) return { ok: false, err: parsed }
    return { ok: false, err: { error: `http_${ctx.status}` } }
  }
  // Relay / fetch errors: function not deployed, offline, CORS.
  return { ok: false, err: { error: 'unreachable', message: error.message } }
}

export const sendTest = (p: { clientId: string; templateId: string; domainId: string; leadId?: string }) =>
  callFunction<{ ok: true; messageId: string; to: string; tracked: boolean }>('send-test', p)

export const checkDomainStatus = (clientId: string) =>
  callFunction<{ ok: true; domains: { domain: string; status: string; found: boolean }[] }>('domain-status', { clientId })

/** Public endpoint (no session): confirm an unsubscribe from the /u/:token page. */
export async function confirmUnsubscribe(token: string): Promise<{ ok: boolean; test?: boolean; company?: string; error?: string }> {
  const url = (import.meta.env.VITE_SUPABASE_URL ?? '').trim()
  if (!url) return { ok: false, error: 'not_configured' }
  try {
    const res = await fetch(`${url}/functions/v1/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ t: token }),
    })
    return (await res.json()) as { ok: boolean; test?: boolean; company?: string; error?: string }
  } catch {
    return { ok: false, error: 'unreachable' }
  }
}

const KNOWN = ['not_signed_in', 'not_allowed', 'not_found', 'footer_incomplete', 'unknown_placeholders', 'missing_values', 'empty_subject', 'rate_limited', 'no_provider_key', 'restricted_key', 'provider_error', 'unreachable', 'server_error'] as const

/** Readable message for a function error. */
export function fnErrorText(t: Translate, e: FnError): string {
  const code = (KNOWN as readonly string[]).includes(e.error) ? (e.error as (typeof KNOWN)[number]) : null
  if (!code) return t('out.fn.other', { code: e.error })
  return t(`out.fn.${code}`, { list: (e.list ?? []).join(', '), limit: e.limit ?? '', message: e.message ?? '' })
}
