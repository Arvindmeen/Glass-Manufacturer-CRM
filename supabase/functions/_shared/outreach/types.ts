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
  /** Rewrite links through the click-tracking redirect. */
  trackClicks: boolean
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
  /** Replies come in through Resend (MX record on this subdomain); emails get a unique Reply-To here. */
  receiveReplies: boolean
  /** Where replies are forwarded; '' = the Reply-To address. */
  forwardTo: string
  dailyLimit: number
  providerStatus: DomainStatus
  active: boolean
  createdAt: string
  updatedAt: string
}

/** What the UI may know about a provider key: never the key itself. */
export type SecretProvider = 'resend' | 'resend_webhook'

export interface SecretStatus {
  clientId: OID
  /** resend = API key, resend_webhook = webhook signing secret (whsec_…). */
  provider: SecretProvider
  keyHint: string
  updatedAt: string
}

/** Free-form per-lead data, e.g. tender_title for simap winners. Values are strings. */
export type LeadCustom = Record<string, string>

/** A lead (company). Field names map 1:1 to the import schema (docs/LEAD_IMPORT_SCHEMA.md). */
export interface Lead {
  id: OID
  clientId: OID
  companyName: string
  uid: string
  legalForm: string
  address: string
  canton: string
  purpose: string
  website: string
  email: string
  contactName: string
  source: string
  researchNote: string
  tags: string[]
  custom: LeadCustom
  createdAt: string
  updatedAt: string
}

export interface ProductLink {
  label: string
  url: string
}

export interface Product {
  id: OID
  clientId: OID
  name: string
  description: string
  features: string[]
  links: ProductLink[]
  createdAt: string
  updatedAt: string
}

/** One email draft. Several templates in one campaign are rotated across leads as variants. */
export interface Template {
  id: OID
  clientId: OID
  name: string
  subject: string
  body: string
  productId: OID | null
  archived: boolean
  createdAt: string
  updatedAt: string
}

export type CampaignStatus = 'draft' | 'running' | 'paused' | 'completed' | 'cancelled'

/** Which leads a campaign takes: filter plus leads unticked by hand. */
export interface LeadFilter {
  search: string
  cantons: string[]
  tags: string[]
  sources: string[]
  excludedLeadIds: OID[]
}

/** A campaign: leads × template variants × sending domains, sent by the queue (phase 6). */
export interface Campaign {
  id: OID
  clientId: OID
  name: string
  status: CampaignStatus
  /** Variants, rotated over the recipients (A, B, …). */
  templateIds: OID[]
  domainIds: OID[]
  leadFilter: LeadFilter
  /** Runs the whole queue (window, limits, spacing) without handing emails to the provider. */
  dryRun: boolean
  /** Why the queue paused the campaign (empty when paused by a person). */
  pauseReason: string
  startedAt: string | null
  completedAt: string | null
  createdAt: string
  updatedAt: string
}

export type RecipientStatus = 'queued' | 'sending' | 'sent' | 'simulated' | 'skipped' | 'failed' | 'cancelled'

/** One lead in a campaign, with its variant (stored when the campaign starts). */
export interface Recipient {
  id: OID
  campaignId: OID
  clientId: OID
  leadId: OID | null
  email: string
  templateId: OID | null
  position: number
  status: RecipientStatus
  /** no_email | duplicate | suppressed | already_contacted | missing:<fields> | lead_deleted | … */
  skipReason: string
  domainId: OID | null
  messageId: OID | null
  attempts: number
  lastError: string
  notBefore: string | null
  sentAt: string | null
  createdAt: string
}

export interface Suppression {
  clientId: OID
  email: string
  reason: 'unsubscribe' | 'bounce' | 'complaint' | 'manual'
  /** Why it was added by hand, e.g. the reply "please never contact me again". */
  note?: string
  createdAt: string
}

/** One entry of a campaign's own block list: an address or a whole domain (`@firma.ch`). */
export interface CampaignBlock {
  campaignId: OID
  clientId: OID
  entry: string
  note: string
  createdAt: string
}

export interface OutreachDB {
  clients: OutreachClient[]
  domains: SendingDomain[]
  secrets: SecretStatus[]
  leads: Lead[]
  products: Product[]
  templates: Template[]
  campaigns: Campaign[]
  recipients: Recipient[]
  suppressions: Suppression[]
  campaignBlocks: CampaignBlock[]
}
