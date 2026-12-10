import type { T, TKey } from '../i18n'

/**
 * Errors from the browser, Supabase (auth, database) and our database functions arrive as English
 * technical text. This turns the known ones into a sentence in the selected language; anything else
 * becomes a translated general message with the technical detail in brackets (useful for support).
 */
const RULES: [RegExp, TKey][] = [
  [/failed to fetch|networkerror|load failed|network request failed|fetch failed/i, 'err.network'],
  [/invalid login credentials/i, 'err.auth.invalid'],
  [/email not confirmed/i, 'err.auth.unconfirmed'],
  [/already registered|already been registered|user already exists/i, 'err.auth.exists'],
  [/password should|weak password|password is too/i, 'err.auth.weak'],
  [/rate limit|for security purposes|too many requests/i, 'err.auth.rate'],
  [/unable to validate email|invalid email|email address .*invalid/i, 'err.auth.email'],
  [/jwt expired|invalid jwt|not signed in|not_signed_in|auth session missing/i, 'err.signedOut'],
  [/clients_slug_key/i, 'out.err.slugTaken'],
  [/duplicate key|23505/i, 'err.duplicate'],
  [/campaign is not a draft|cannot change/i, 'err.campaignState'],
  [/no recipients to send to/i, 'err.noRecipients'],
  [/last_owner/i, 'err.lastOwner'],
  [/permission denied|row-level security|not allowed|not_allowed|42501/i, 'err.permission'],
  [/needs supabase|supabase is not configured/i, 'err.needsSignIn'],
]

/** The raw message of anything thrown: Error, Supabase error object or string. */
export function rawError(e: unknown): string {
  if (e instanceof Error) return e.message
  if (e && typeof e === 'object') {
    const o = e as { message?: unknown; code?: unknown; error_description?: unknown }
    const msg = typeof o.message === 'string' ? o.message : typeof o.error_description === 'string' ? o.error_description : ''
    return [msg, typeof o.code === 'string' ? o.code : ''].filter(Boolean).join(' ') || JSON.stringify(e)
  }
  return String(e)
}

/** A translated sentence for a known error, else null. */
export function knownError(t: T, e: unknown): string | null {
  const raw = rawError(e)
  const hit = RULES.find(([re]) => re.test(raw))
  return hit ? t(hit[1]) : null
}

/** Always a sentence in the selected language. */
export function errorText(t: T, e: unknown): string {
  return knownError(t, e) ?? t('err.generic', { detail: rawError(e) })
}

/** For texts that already say what failed ("Not saved: {msg}"): the translated reason, or the raw detail. */
export function errorDetail(t: T, e: unknown): string {
  return knownError(t, e) ?? rawError(e)
}
