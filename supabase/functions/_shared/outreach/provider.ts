/**
 * Email provider interface. The send queue and the test send talk only to this interface;
 * Resend is the one implementation today (resend.ts). Another provider = another file.
 */

export interface OutgoingEmail {
  from: { name: string; email: string }
  to: string
  replyTo?: string
  subject: string
  html: string
  text: string
  /** Extra headers, e.g. List-Unsubscribe. */
  headers: Record<string, string>
  /** Small ASCII key/values the provider echoes back in webhooks (message id, client id). */
  tags: Record<string, string>
  /** Same key = the provider sends at most once (safe retries). */
  idempotencyKey?: string
  /** Files, base64 content (used when forwarding a reply with its original). */
  attachments?: { filename: string; content: string; contentType?: string }[]
}

export type SendResult =
  | { ok: true; providerMessageId: string }
  | { ok: false; error: string; /** worth trying again later (rate limit, provider down) */ retryable: boolean; status?: number }

export type DomainState = 'pending' | 'verified' | 'failed'

export interface ProviderDomain {
  name: string
  providerDomainId: string
  status: DomainState
}

export interface EmailProvider {
  readonly name: string
  send(email: OutgoingEmail): Promise<SendResult>
  /** Domains registered with the provider and their verification state. */
  listDomains(): Promise<ProviderDomain[]>
}

/** "Name" <address> with characters that would break the header removed. */
export function formatAddress(name: string, email: string) {
  const clean = name.replace(/[\r\n"<>]/g, '').trim()
  return clean ? `"${clean}" <${email}>` : email
}
