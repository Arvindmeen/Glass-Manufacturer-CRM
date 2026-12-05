/**
 * Outreach module types. Each mirrors a table in supabase/migrations (snake_case there,
 * camelCase here) so the local store and the Supabase adapter (phase 4) share one shape.
 */
export type OID = string

/** A client (workspace). Everything else in the outreach module belongs to exactly one client. */
export interface OutreachClient {
  id: OID
  name: string
  slug: string
  /** Legal sender details for the email footer. */
  companyName: string
  companyAddress: string
  website: string
  timezone: string
  /** ISO weekdays the queue may send on (1 = Monday … 7 = Sunday). */
  sendDays: number[]
  /** "HH:MM" in the client's timezone. */
  sendStart: string
  sendEnd: string
  spacingMinSec: number
  spacingMaxSec: number
  /** null = no cap per recipient domain. */
  maxPerRecipientDomainPerDay: number | null
  /** Fractions: 0.05 = 5 %. */
  bouncePauseRate: number
  complaintPauseRate: number
  allowRepeatContact: boolean
  archived: boolean
  createdAt: string
  updatedAt: string
}

export type DomainStatus = 'pending' | 'verified' | 'failed'

export interface SendingDomain {
  id: OID
  clientId: OID
  /** Sending subdomain, e.g. mail.clientdomain.ch. */
  domain: string
  fromName: string
  fromEmail: string
  replyTo: string
  dailyLimit: number
  providerStatus: DomainStatus
  active: boolean
  createdAt: string
  updatedAt: string
}

/** What the UI may know about a provider key: never the key itself. */
export interface SecretStatus {
  clientId: OID
  provider: 'resend'
  keyHint: string
  updatedAt: string
}

export interface OutreachDB {
  clients: OutreachClient[]
  domains: SendingDomain[]
  secrets: SecretStatus[]
}
