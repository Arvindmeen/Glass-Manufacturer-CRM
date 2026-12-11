import { useSyncExternalStore } from 'react'
import type { Campaign, CampaignBlock, CampaignStatus, Lead, OID, OutreachClient, OutreachDB, Product, Recipient, SecretStatus, SendingDomain, Suppression, Template } from './types'
import { emptyFilter, type PlannedRecipient } from '../../supabase/functions/_shared/outreach/queue.ts'
import { emptyLeadFields, type ImportPlan, type LeadFields } from './leadImport'
import { normalizeDomain, slugify } from './validate'
import { deleteSecret, readSecret } from './secretBox'
import { applyOps, loadMyRoles, loadRemote, type Op } from './backend/remote'
import { rawError } from './errorText'
import { toPatches } from './patch'

/*
 * Store for the outreach module. Two modes, same API for the screens:
 *
 * - local:  data lives in this browser (localStorage), shared between tabs over a BroadcastChannel.
 * - remote: signed in to Supabase. The snapshot is a cache of what the database returned; every
 *           change updates the cache at once (optimistic) and is written to Supabase in order.
 *           A failed write reloads from the database, so the screen never shows unsaved data.
 *
 * Kept apart from the CRM data (src/store/db.ts) so neither can break the other.
 */
const KEY = 'glasscrm:outreach:v1'
const ACTIVE_KEY = 'glasscrm:outreach:active'
/** Last Supabase snapshot per user: shown at once on the next visit, then refreshed. */
const CACHE_PREFIX = 'glasscrm:outreach:cache:'
const CACHE_MAX = 4_000_000 // characters; bigger data is simply not cached
const UPLOADED_KEY = 'glasscrm:outreach:v1:uploaded'
const HIDE_UPLOAD_KEY = 'glasscrm:outreach:upload-hidden'
export const SYNC_ERROR = 'glasscrm:outreach-sync-error'
/** SYNC_ERROR detail for a write the database refused because the user may only view this client. */
export const SYNC_READ_ONLY = 'read-only'

interface Snapshot {
  rev: number
  db: OutreachDB
}

// Function declarations (hoisted): load() below runs at module start and needs them.
function now() {
  return new Date().toISOString()
}
function uid() {
  return crypto.randomUUID()
}

const empty = (): OutreachDB => ({ clients: [], domains: [], secrets: [], leads: [], products: [], templates: [], campaigns: [], recipients: [], suppressions: [], campaignBlocks: [] })

const arr = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : [])

function sanitize(raw: Partial<OutreachDB> | null | undefined): OutreachDB {
  if (!raw || typeof raw !== 'object') return empty()
  return {
    clients: arr<OutreachClient>(raw.clients).filter((c) => c && typeof c.id === 'string').map((c) => ({ ...blankClient(), ...c })),
    domains: arr<SendingDomain>(raw.domains).filter((d) => d && typeof d.id === 'string' && typeof d.clientId === 'string'),
    secrets: arr<SecretStatus>(raw.secrets).filter((s) => s && typeof s.clientId === 'string'),
    leads: arr<Lead>(raw.leads)
      .filter((l) => l && typeof l.id === 'string' && typeof l.clientId === 'string')
      .map((l) => ({ ...emptyLeadFields(), ...l, tags: arr<string>(l.tags), custom: l.custom && typeof l.custom === 'object' ? l.custom : {} })),
    products: arr<Product>(raw.products)
      .filter((p) => p && typeof p.id === 'string' && typeof p.clientId === 'string')
      .map((p) => ({ ...p, description: p.description ?? '', features: arr<string>(p.features), links: arr(p.links) })),
    templates: arr<Template>(raw.templates)
      .filter((t) => t && typeof t.id === 'string' && typeof t.clientId === 'string')
      .map((t) => ({ ...t, subject: t.subject ?? '', body: t.body ?? '', productId: t.productId ?? null, archived: !!t.archived })),
    campaigns: arr<Campaign>(raw.campaigns)
      .filter((c) => c && typeof c.id === 'string' && typeof c.clientId === 'string')
      .map((c) => ({ ...c, templateIds: arr<string>(c.templateIds), domainIds: arr<string>(c.domainIds), leadFilter: { ...emptyFilter(), ...(c.leadFilter ?? {}) }, pauseReason: c.pauseReason ?? '' })),
    recipients: arr<Recipient>(raw.recipients).filter((r) => r && typeof r.id === 'string' && typeof r.campaignId === 'string'),
    suppressions: arr<Suppression>(raw.suppressions).filter((s) => s && typeof s.email === 'string' && typeof s.clientId === 'string'),
    campaignBlocks: arr<CampaignBlock>(raw.campaignBlocks).filter((b) => b && typeof b.entry === 'string' && typeof b.campaignId === 'string'),
  }
}

function loadLocal(): Snapshot {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const s = JSON.parse(raw) as Snapshot
      return { rev: Number(s.rev) || 0, db: sanitize(s.db) }
    }
  } catch {
    // corrupt or blocked storage: start empty
  }
  return { rev: 0, db: empty() }
}

let snap = loadLocal()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

/* ---------- mode ---------- */

export type StoreStatus =
  | { mode: 'local' }
  /** userId: whose data this is, so the shell can wait until the store has switched to the signed-in user. */
  | { mode: 'remote'; userId: string; state: 'loading' | 'ready' | 'error'; error?: string }

let status: StoreStatus = { mode: 'local' }
const statusListeners = new Set<() => void>()
const setStatus = (s: StoreStatus) => {
  status = s
  statusListeners.forEach((l) => l())
}
export const useStoreStatus = () =>
  useSyncExternalStore(
    (l) => {
      statusListeners.add(l)
      return () => statusListeners.delete(l)
    },
    () => status,
  )
const isRemote = () => status.mode === 'remote'

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('glasscrm:outreach') : null
channel?.addEventListener('message', (e: MessageEvent<Snapshot>) => {
  if (isRemote() || !e.data || e.data.rev <= snap.rev) return
  snap = { rev: e.data.rev, db: sanitize(e.data.db) }
  emit()
})

function syncFailed(err: unknown) {
  const code = err && typeof err === 'object' && 'code' in err ? (err as { code: unknown }).code : null
  const msg =
    code === '42501' ? SYNC_READ_ONLY : err && typeof err === 'object' && 'message' in err ? String((err as { message: unknown }).message) : String(err)
  window.dispatchEvent(new CustomEvent(SYNC_ERROR, { detail: msg }))
  void reloadRemote()
}

function commit(next: OutreachDB, ops: Op[] = []) {
  const before = snap.db
  snap = { rev: snap.rev + 1, db: next }
  if (isRemote()) {
    const writes = toPatches(before, ops)
    if (writes.length) applyOps(writes).catch(syncFailed)
    writeCache()
  } else {
    try {
      localStorage.setItem(KEY, JSON.stringify(snap))
    } catch {
      window.dispatchEvent(new Event('glasscrm:storage-full'))
    }
    channel?.postMessage(snap)
  }
  emit()
}

let cacheKey = ''
let cacheTimer: ReturnType<typeof setTimeout> | undefined

function readCache(key: string): OutreachDB | null {
  try {
    const raw = localStorage.getItem(key)
    return raw ? sanitize(JSON.parse(raw) as OutreachDB) : null
  } catch {
    return null
  }
}

function writeCache() {
  clearTimeout(cacheTimer)
  if (!cacheKey || !isRemote()) return
  const key = cacheKey
  const db = snap.db
  cacheTimer = setTimeout(() => {
    try {
      const raw = JSON.stringify(db)
      if (raw.length <= CACHE_MAX) localStorage.setItem(key, raw)
      else localStorage.removeItem(key)
    } catch {
      // storage full or blocked: run without cache
    }
  }, 300)
}

/** Remove cached Supabase data from this browser (on sign-out). */
export function clearRemoteCache() {
  clearTimeout(cacheTimer)
  cacheKey = ''
  try {
    for (const k of Object.keys(localStorage)) if (k.startsWith(CACHE_PREFIX)) localStorage.removeItem(k)
  } catch {
    // ignore
  }
}

/**
 * Switch to Supabase (after sign-in). Shows this user's last snapshot at once (if any) and
 * refreshes it in the background. Local data stays untouched.
 */
let remoteUser = ''
export async function enterRemote(userId = '') {
  // Back in Outreach after another CRM screen: the data is still in memory, so keep showing it
  // and refresh only when it is older than 30 s (instead of downloading everything again each time).
  if (status.mode === 'remote' && status.state === 'ready' && remoteUser === userId) {
    reloadRemoteIfStale(30_000)
    return
  }
  remoteUser = userId
  cacheKey = userId ? CACHE_PREFIX + userId : ''
  const cached = cacheKey ? readCache(cacheKey) : null
  setStatus({ mode: 'remote', userId: remoteUser, state: cached ? 'ready' : 'loading' })
  snap = { rev: snap.rev + 1, db: cached ?? empty() }
  emit()
  await reloadRemote()
}

let loadSeq = 0
let lastLoaded = 0
export async function reloadRemote() {
  if (!isRemote()) return
  const seq = ++loadSeq
  try {
    // roles only hide buttons (the database enforces them): a failed lookup must not block loading
    const [db, roles] = await Promise.all([loadRemote(), loadMyRoles(remoteUser).catch(() => null)])
    if (seq !== loadSeq || !isRemote()) return
    if (roles) myRoles = roles
    snap = { rev: snap.rev + 1, db: sanitize(db) }
    lastLoaded = Date.now()
    setStatus({ mode: 'remote', userId: remoteUser, state: 'ready' })
    emit()
    writeCache()
  } catch (e) {
    if (seq !== loadSeq) return
    const msg = rawError(e)
    // with cached data on screen keep working and only report the failed refresh
    if (status.mode === 'remote' && status.state === 'ready') window.dispatchEvent(new CustomEvent(SYNC_ERROR, { detail: msg }))
    else setStatus({ mode: 'remote', userId: remoteUser, state: 'error', error: msg })
  }
}

/** Reload only when the data is older than `maxAgeMs` (tab focus). */
export function reloadRemoteIfStale(maxAgeMs = 30_000) {
  if (Date.now() - lastLoaded > maxAgeMs) void reloadRemote()
}

/** Back to the browser store (after sign-out, or when Supabase is not configured). */
export function enterLocal() {
  loadSeq++
  setStatus({ mode: 'local' })
  snap = { ...loadLocal(), rev: snap.rev + 1 }
  emit()
}

/** What is stored in this browser (shown as "upload to Supabase" when signed in). */
export function localSummary() {
  const s = loadLocal()
  const db = s.db
  let hidden = false
  try {
    hidden = localStorage.getItem(HIDE_UPLOAD_KEY) === String(s.rev)
  } catch {
    // ignore
  }
  return { clients: db.clients.length, leads: db.leads.length, products: db.products.length, templates: db.templates.length, domains: db.domains.length, hidden }
}

/** "Hide" on the upload offer: remembered until the browser data changes. */
export function hideUploadOffer() {
  try {
    localStorage.setItem(HIDE_UPLOAD_KEY, String(loadLocal().rev))
  } catch {
    // ignore
  }
}

/** Copies the browser data (incl. encrypted Resend keys) to Supabase, then reloads. Re-running is safe. */
export async function uploadLocalToRemote() {
  if (!isRemote()) throw new Error('not signed in')
  const local = loadLocal().db
  const existing = new Set(snap.db.clients.map((c) => c.id))
  const ops: Op[] = [
    { kind: 'insert', entity: 'clients', rows: local.clients.filter((c) => !existing.has(c.id)) },
    { kind: 'upsert', entity: 'clients', rows: local.clients.filter((c) => existing.has(c.id)) },
    { kind: 'upsert', entity: 'domains', rows: local.domains },
    { kind: 'upsert', entity: 'products', rows: local.products },
    { kind: 'upsert', entity: 'templates', rows: local.templates },
    { kind: 'upsert', entity: 'leads', rows: local.leads },
  ]
  for (const s of local.secrets) {
    if (s.provider !== 'resend') continue
    const key = await readSecret(s.clientId, 'resend').catch(() => null)
    if (key) ops.push({ kind: 'secret', clientId: s.clientId, key })
  }
  await applyOps(ops.filter((o) => (o.kind !== 'insert' && o.kind !== 'upsert') || o.rows.length > 0))
  // The keys are on the server now: no copy stays in this browser.
  await Promise.all(local.secrets.map((s) => deleteSecret(s.clientId, s.provider).catch(() => undefined)))
  // Uploaded: keep a backup copy, but stop offering it again (the banner came back after reload).
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) localStorage.setItem(UPLOADED_KEY, raw)
    localStorage.removeItem(KEY)
  } catch {
    // ignore
  }
  await reloadRemote()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useOutreach = () => useSyncExternalStore(subscribe, () => snap.db)

// The signed-in user's role per client (remote mode). Local mode: the browser owner may do everything.
let myRoles: Record<string, string> = {}
/** False only for a viewer of this client in Supabase mode. A new client (no role loaded yet) is editable. */
export const canEditClient = (clientId: string) => !isRemote() || myRoles[clientId] !== 'viewer'
export const useCanEdit = (clientId: string | undefined) => useSyncExternalStore(subscribe, () => (clientId ? canEditClient(clientId) : true))
export const getOutreach = () => snap.db

/* ---------- clients ---------- */

export function blankClient(): OutreachClient {
  const t = now()
  return {
    id: uid(),
    name: '',
    slug: '',
    companyName: '',
    companyAddress: '',
    website: '',
    timezone: 'Europe/Zurich',
    sendDays: [1, 2, 3, 4, 5],
    sendStart: '08:00',
    sendEnd: '17:00',
    spacingMinSec: 60,
    spacingMaxSec: 240,
    maxPerRecipientDomainPerDay: null,
    bouncePauseRate: 0.05,
    complaintPauseRate: 0.003,
    allowRepeatContact: false,
    trackClicks: true,
    archived: false,
    createdAt: t,
    updatedAt: t,
  }
}

/** A free slug based on the name: "acme", then "acme-2", … */
export function suggestSlug(name: string, selfId?: OID) {
  const base = slugify(name) || 'client'
  const taken = new Set(snap.db.clients.filter((c) => c.id !== selfId).map((c) => c.slug))
  let s = base.length < 2 ? `${base}-1` : base
  for (let i = 2; taken.has(s); i++) s = `${base}-${i}`
  return s
}

export function saveClient(c: OutreachClient): OutreachClient {
  const db = snap.db
  const saved: OutreachClient = { ...c, name: c.name.trim(), updatedAt: now() }
  const exists = db.clients.some((x) => x.id === c.id)
  commit(
    { ...db, clients: exists ? db.clients.map((x) => (x.id === c.id ? saved : x)) : [...db.clients, saved] },
    [{ kind: exists ? 'upsert' : 'insert', entity: 'clients', rows: [saved] }],
  )
  return saved
}

/**
 * A new client in Supabase: waits for the database, so a short ID already taken by another account
 * (invisible here) is reported in the form instead of the client vanishing after a failed sync.
 */
export async function createClient(c: OutreachClient): Promise<OutreachClient> {
  if (!isRemote() || snap.db.clients.some((x) => x.id === c.id)) return saveClient(c)
  const saved: OutreachClient = { ...c, name: c.name.trim(), updatedAt: now() }
  await applyOps([{ kind: 'insert', entity: 'clients', rows: [saved] }])
  const db = snap.db
  commit({ ...db, clients: [...db.clients, saved] })
  return saved
}

/** The database refused a short ID that another client (possibly of another account) already has. */
export const isSlugTaken = (e: unknown) => /clients_slug_key/.test(rawError(e))

/** Removes the client and everything scoped to it (the database cascades the same way). */
export function deleteClient(id: OID) {
  const db = snap.db
  commit(
    {
      clients: db.clients.filter((c) => c.id !== id),
      domains: db.domains.filter((d) => d.clientId !== id),
      secrets: db.secrets.filter((s) => s.clientId !== id),
      leads: db.leads.filter((l) => l.clientId !== id),
      products: db.products.filter((p) => p.clientId !== id),
      templates: db.templates.filter((t) => t.clientId !== id),
      campaigns: db.campaigns.filter((c) => c.clientId !== id),
      recipients: db.recipients.filter((r) => r.clientId !== id),
      suppressions: db.suppressions.filter((s) => s.clientId !== id),
      campaignBlocks: db.campaignBlocks.filter((b) => b.clientId !== id),
    },
    [{ kind: 'delete', entity: 'clients', ids: [id] }],
  )
  if (!isRemote()) void deleteSecret(id, 'resend').catch(() => undefined)
  if (getActiveClientId() === id) setActiveClientId(null)
}

/* ---------- active client (workspace switcher) ---------- */

const activeListeners = new Set<() => void>()
let active: string | null = (() => {
  try {
    return localStorage.getItem(ACTIVE_KEY)
  } catch {
    return null
  }
})()

export const getActiveClientId = () => active
export function setActiveClientId(id: OID | null) {
  active = id
  try {
    if (id) localStorage.setItem(ACTIVE_KEY, id)
    else localStorage.removeItem(ACTIVE_KEY)
  } catch {
    // ignore
  }
  activeListeners.forEach((l) => l())
}
export const useActiveClientId = () =>
  useSyncExternalStore(
    (l) => {
      activeListeners.add(l)
      return () => activeListeners.delete(l)
    },
    () => active,
  )

/* ---------- sending domains ---------- */

export function blankDomain(clientId: OID): SendingDomain {
  const t = now()
  return {
    id: uid(),
    clientId,
    domain: '',
    fromName: '',
    fromEmail: '',
    replyTo: '',
    receiveReplies: false,
    forwardTo: '',
    dailyLimit: 30,
    providerStatus: 'pending',
    active: true,
    createdAt: t,
    updatedAt: t,
  }
}

export function saveDomain(d: SendingDomain): SendingDomain {
  const db = snap.db
  const saved: SendingDomain = {
    ...d,
    domain: normalizeDomain(d.domain),
    fromEmail: d.fromEmail.trim().toLowerCase(),
    replyTo: d.replyTo.trim().toLowerCase(),
    receiveReplies: Boolean(d.receiveReplies),
    forwardTo: (d.forwardTo ?? '').trim().toLowerCase(),
    fromName: d.fromName.trim(),
    updatedAt: now(),
  }
  const exists = db.domains.some((x) => x.id === d.id)
  commit(
    { ...db, domains: exists ? db.domains.map((x) => (x.id === d.id ? saved : x)) : [...db.domains, saved] },
    [{ kind: 'upsert', entity: 'domains', rows: [saved] }],
  )
  return saved
}

export function deleteDomain(id: OID) {
  const db = snap.db
  commit({ ...db, domains: db.domains.filter((d) => d.id !== id) }, [{ kind: 'delete', entity: 'domains', ids: [id] }])
}

/* ---------- provider key ---------- */

/** Sent once to Supabase (Vault), never readable from the browser again. Keys are never kept in the browser. */
export async function setResendKey(clientId: OID, key: string) {
  if (!isRemote()) throw new Error('needs Supabase')
  await applyOps([{ kind: 'secret', clientId, key }])
  const db = snap.db
  const s: SecretStatus = { clientId, provider: 'resend', keyHint: key.slice(-4), updatedAt: now() }
  commit({ ...db, secrets: [...db.secrets.filter((x) => !(x.clientId === clientId && x.provider === 'resend')), s] })
}

export async function removeResendKey(clientId: OID) {
  if (isRemote()) await applyOps([{ kind: 'secret', clientId, key: null }])
  else await deleteSecret(clientId, 'resend')
  const db = snap.db
  commit({ ...db, secrets: db.secrets.filter((x) => !(x.clientId === clientId && x.provider === 'resend')) })
}

/** Resend webhook signing secret (whsec_…): Supabase only, never readable again from the browser. */
export async function setWebhookSecret(clientId: OID, secret: string | null) {
  if (!isRemote()) throw new Error('needs Supabase')
  await applyOps([{ kind: 'secret', clientId, key: secret, provider: 'resend_webhook' }])
  const db = snap.db
  const rest = db.secrets.filter((x) => !(x.clientId === clientId && x.provider === 'resend_webhook'))
  commit({ ...db, secrets: secret ? [...rest, { clientId, provider: 'resend_webhook', keyHint: secret.slice(-4), updatedAt: now() }] : rest })
}

/* ---------- suppression list ---------- */

/**
 * Adds addresses or whole domains (`@firma.ch`) by hand (reason "manual"); existing entries keep their reason.
 * Returns how many were new.
 */
export function addSuppressions(clientId: OID, emails: string[], note = '') {
  const db = snap.db
  const have = new Set(db.suppressions.filter((s) => s.clientId === clientId).map((s) => s.email))
  const t = now()
  const fresh: Suppression[] = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))]
    .filter((e) => !have.has(e))
    .map((email) => ({ clientId, email, reason: 'manual', note, createdAt: t }))
  if (fresh.length) commit({ ...db, suppressions: [...db.suppressions, ...fresh] }, [{ kind: 'upsert', entity: 'suppressions', rows: fresh }])
  return fresh.length
}

export function removeSuppression(clientId: OID, email: string) {
  const db = snap.db
  commit(
    { ...db, suppressions: db.suppressions.filter((s) => !(s.clientId === clientId && s.email === email)) },
    [{ kind: 'deleteMatch', entity: 'suppressions', match: { client_id: clientId, email } }],
  )
}

/* ---------- campaign block list ---------- */

/** Blocks addresses or whole domains (`@firma.ch`) for one campaign only. Returns how many were new. */
export function addCampaignBlocks(campaign: Pick<Campaign, 'id' | 'clientId'>, entries: string[], note = '') {
  const db = snap.db
  const have = new Set(db.campaignBlocks.filter((b) => b.campaignId === campaign.id).map((b) => b.entry))
  const t = now()
  const fresh: CampaignBlock[] = [...new Set(entries.map((e) => e.trim().toLowerCase()).filter(Boolean))]
    .filter((e) => !have.has(e))
    .map((entry) => ({ campaignId: campaign.id, clientId: campaign.clientId, entry, note, createdAt: t }))
  if (fresh.length) commit({ ...db, campaignBlocks: [...db.campaignBlocks, ...fresh] }, [{ kind: 'upsert', entity: 'campaignBlocks', rows: fresh }])
  return fresh.length
}

export function removeCampaignBlock(campaignId: OID, entry: string) {
  const db = snap.db
  commit(
    { ...db, campaignBlocks: db.campaignBlocks.filter((b) => !(b.campaignId === campaignId && b.entry === entry)) },
    [{ kind: 'deleteMatch', entity: 'campaignBlocks', match: { campaign_id: campaignId, entry } }],
  )
}

/* ---------- leads ---------- */

export function blankLead(clientId: OID): Lead {
  const t = now()
  return { id: uid(), clientId, ...emptyLeadFields(), source: 'manual', createdAt: t, updatedAt: t }
}

/** Another lead of the same client with this email (case-insensitive), if any. */
export function findLeadByEmail(clientId: OID, email: string, exceptId?: OID) {
  const e = email.trim().toLowerCase()
  if (!e) return undefined
  return snap.db.leads.find((l) => l.clientId === clientId && l.id !== exceptId && l.email === e)
}

export function saveLead(l: Lead): Lead {
  const db = snap.db
  const saved: Lead = { ...l, companyName: l.companyName.trim(), email: l.email.trim().toLowerCase(), canton: l.canton.trim().toUpperCase(), updatedAt: now() }
  const exists = db.leads.some((x) => x.id === l.id)
  commit(
    { ...db, leads: exists ? db.leads.map((x) => (x.id === l.id ? saved : x)) : [...db.leads, saved] },
    [{ kind: 'upsert', entity: 'leads', rows: [saved] }],
  )
  return saved
}

export function deleteLeads(ids: OID[]) {
  const gone = new Set(ids)
  const db = snap.db
  commit({ ...db, leads: db.leads.filter((l) => !gone.has(l.id)) }, [{ kind: 'delete', entity: 'leads', ids }])
}

/** Applies a plan from planImport() in one write. Returns the number of added and updated leads. */
export function applyImport(clientId: OID, plan: ImportPlan) {
  const db = snap.db
  const t = now()
  const updates = new Map<string, LeadFields>(plan.update.map((u) => [u.id, u.fields]))
  const changed: Lead[] = []
  const leads = db.leads.map((l) => {
    if (l.clientId !== clientId || !updates.has(l.id)) return l
    const u = { ...l, ...updates.get(l.id)!, updatedAt: t }
    changed.push(u)
    return u
  })
  const added: Lead[] = plan.add.map((f) => ({ ...f, id: uid(), clientId, createdAt: t, updatedAt: t }))
  commit({ ...db, leads: [...leads, ...added] }, [{ kind: 'upsert', entity: 'leads', rows: [...changed, ...added] }])
  return { added: added.length, updated: updates.size }
}

/* ---------- products ---------- */

export function blankProduct(clientId: OID): Product {
  const t = now()
  return { id: uid(), clientId, name: '', description: '', features: [], links: [], createdAt: t, updatedAt: t }
}

export function saveProduct(p: Product): Product {
  const db = snap.db
  const saved: Product = { ...p, name: p.name.trim(), updatedAt: now() }
  const exists = db.products.some((x) => x.id === p.id)
  commit(
    { ...db, products: exists ? db.products.map((x) => (x.id === p.id ? saved : x)) : [...db.products, saved] },
    [{ kind: 'upsert', entity: 'products', rows: [saved] }],
  )
  return saved
}

/** Templates pointing at the product keep working, without a default product (FK: on delete set null). */
export function deleteProduct(id: OID) {
  const db = snap.db
  commit(
    {
      ...db,
      products: db.products.filter((p) => p.id !== id),
      templates: db.templates.map((t) => (t.productId === id ? { ...t, productId: null } : t)),
    },
    [{ kind: 'delete', entity: 'products', ids: [id] }],
  )
}

/* ---------- templates ---------- */

export function blankTemplate(clientId: OID, productId: OID | null = null): Template {
  const t = now()
  return { id: uid(), clientId, name: '', subject: '', body: '', productId, archived: false, createdAt: t, updatedAt: t }
}

export function saveTemplate(tpl: Template): Template {
  const db = snap.db
  const saved: Template = { ...tpl, name: tpl.name.trim(), updatedAt: now() }
  const exists = db.templates.some((x) => x.id === tpl.id)
  commit(
    { ...db, templates: exists ? db.templates.map((x) => (x.id === tpl.id ? saved : x)) : [...db.templates, saved] },
    [{ kind: 'upsert', entity: 'templates', rows: [saved] }],
  )
  return saved
}

export function deleteTemplate(id: OID) {
  const db = snap.db
  commit({ ...db, templates: db.templates.filter((t) => t.id !== id) }, [{ kind: 'delete', entity: 'templates', ids: [id] }])
}

/* ---------- campaigns ---------- */

export const isRemoteMode = () => isRemote()

export function blankCampaign(clientId: OID): Campaign {
  const t = now()
  const db = snap.db
  return {
    id: uid(),
    clientId,
    name: '',
    status: 'draft',
    templateIds: db.templates.filter((x) => x.clientId === clientId && !x.archived).slice(0, 2).map((x) => x.id),
    domainIds: db.domains.filter((d) => d.clientId === clientId && d.active).map((d) => d.id),
    leadFilter: emptyFilter(),
    dryRun: false,
    pauseReason: '',
    startedAt: null,
    completedAt: null,
    createdAt: t,
    updatedAt: t,
  }
}

/** Drafts only: after the start a campaign changes through startCampaign / setCampaignStatus. */
export function saveCampaign(c: Campaign): Campaign {
  const db = snap.db
  const saved: Campaign = { ...c, name: c.name.trim(), updatedAt: now() }
  const exists = db.campaigns.some((x) => x.id === c.id)
  commit(
    { ...db, campaigns: exists ? db.campaigns.map((x) => (x.id === c.id ? saved : x)) : [...db.campaigns, saved] },
    [{ kind: 'upsert', entity: 'campaigns', rows: [saved] }],
  )
  return saved
}

export function deleteCampaign(id: OID) {
  const db = snap.db
  commit(
    {
      ...db,
      campaigns: db.campaigns.filter((c) => c.id !== id),
      recipients: db.recipients.filter((r) => r.campaignId !== id),
      campaignBlocks: db.campaignBlocks.filter((b) => b.campaignId !== id),
    },
    [{ kind: 'delete', entity: 'campaigns', ids: [id] }],
  )
}

/** Stores the planned recipients (variant per lead) and starts the queue. Supabase only. */
export async function startCampaign(c: Campaign, plan: PlannedRecipient[]) {
  if (!isRemote()) throw new Error('needs Supabase')
  const t = now()
  const recipients: Recipient[] = plan.map((p, i) => ({
    id: uid(),
    campaignId: c.id,
    clientId: c.clientId,
    leadId: p.lead.id,
    email: p.email,
    templateId: p.templateId,
    position: i,
    status: p.status,
    skipReason: p.skipReason,
    domainId: null,
    messageId: null,
    attempts: 0,
    lastError: '',
    notBefore: null,
    sentAt: null,
    createdAt: t,
  }))
  const saved: Campaign = { ...c, name: c.name.trim(), updatedAt: t }
  await applyOps([
    { kind: 'upsert', entity: 'campaigns', rows: [saved] },
    { kind: 'deleteBy', entity: 'recipients', column: 'campaign_id', value: c.id },
    // skipped leads without an email cannot be stored (unique per campaign) and are only shown in the dry-run
    { kind: 'insert', entity: 'recipients', rows: recipients.filter((r) => r.email) },
    { kind: 'rpc', fn: 'start_campaign', args: { cid: c.id } },
  ])
  await reloadRemote()
}

/** Pause, resume or cancel (database function checks the allowed transitions). */
export async function setCampaignStatus(id: OID, status: Extract<CampaignStatus, 'running' | 'paused' | 'cancelled'>) {
  if (!isRemote()) throw new Error('needs Supabase')
  await applyOps([{ kind: 'rpc', fn: 'set_campaign_status', args: { cid: id, new_status: status } }])
  await reloadRemote()
}
