import { useSyncExternalStore } from 'react'
import type { Lead, OID, OutreachClient, OutreachDB, Product, SecretStatus, SendingDomain, Template } from './types'
import { emptyLeadFields, type ImportPlan, type LeadFields } from './leadImport'
import { normalizeDomain, slugify } from './validate'
import { deleteSecret, storeSecret } from './secretBox'

/*
 * Local store for the outreach module (used until Supabase is connected in phase 4).
 * Kept apart from the CRM data (src/store/db.ts) so neither can break the other.
 * Shared between tabs over a BroadcastChannel; newest revision wins.
 */
const KEY = 'glasscrm:outreach:v1'
const ACTIVE_KEY = 'glasscrm:outreach:active'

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

const empty = (): OutreachDB => ({ clients: [], domains: [], secrets: [], leads: [], products: [], templates: [] })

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
  }
}

function load(): Snapshot {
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

let snap = load()
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('glasscrm:outreach') : null
channel?.addEventListener('message', (e: MessageEvent<Snapshot>) => {
  if (!e.data || e.data.rev <= snap.rev) return
  snap = { rev: e.data.rev, db: sanitize(e.data.db) }
  emit()
})

function commit(next: OutreachDB) {
  snap = { rev: snap.rev + 1, db: next }
  try {
    localStorage.setItem(KEY, JSON.stringify(snap))
  } catch {
    window.dispatchEvent(new Event('glasscrm:storage-full'))
  }
  channel?.postMessage(snap)
  emit()
}

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

export const useOutreach = () => useSyncExternalStore(subscribe, () => snap.db)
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
  commit({ ...db, clients: exists ? db.clients.map((x) => (x.id === c.id ? saved : x)) : [...db.clients, saved] })
  return saved
}

/** Removes the client and everything scoped to it (domains, secrets). */
export function deleteClient(id: OID) {
  const db = snap.db
  commit({
    clients: db.clients.filter((c) => c.id !== id),
    domains: db.domains.filter((d) => d.clientId !== id),
    secrets: db.secrets.filter((s) => s.clientId !== id),
    leads: db.leads.filter((l) => l.clientId !== id),
    products: db.products.filter((p) => p.clientId !== id),
    templates: db.templates.filter((t) => t.clientId !== id),
  })
  void deleteSecret(id, 'resend').catch(() => undefined)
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
    fromName: d.fromName.trim(),
    updatedAt: now(),
  }
  const exists = db.domains.some((x) => x.id === d.id)
  commit({ ...db, domains: exists ? db.domains.map((x) => (x.id === d.id ? saved : x)) : [...db.domains, saved] })
  return saved
}

export function deleteDomain(id: OID) {
  const db = snap.db
  commit({ ...db, domains: db.domains.filter((d) => d.id !== id) })
}

/* ---------- provider key ---------- */

export async function setResendKey(clientId: OID, key: string) {
  await storeSecret(clientId, 'resend', key)
  const db = snap.db
  const status: SecretStatus = { clientId, provider: 'resend', keyHint: key.slice(-4), updatedAt: now() }
  commit({ ...db, secrets: [...db.secrets.filter((s) => s.clientId !== clientId), status] })
}

export async function removeResendKey(clientId: OID) {
  await deleteSecret(clientId, 'resend')
  const db = snap.db
  commit({ ...db, secrets: db.secrets.filter((s) => s.clientId !== clientId) })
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
  commit({ ...db, leads: exists ? db.leads.map((x) => (x.id === l.id ? saved : x)) : [...db.leads, saved] })
  return saved
}

export function deleteLeads(ids: OID[]) {
  const gone = new Set(ids)
  const db = snap.db
  commit({ ...db, leads: db.leads.filter((l) => !gone.has(l.id)) })
}

/** Applies a plan from planImport() in one write. Returns the number of added and updated leads. */
export function applyImport(clientId: OID, plan: ImportPlan) {
  const db = snap.db
  const t = now()
  const updates = new Map<string, LeadFields>(plan.update.map((u) => [u.id, u.fields]))
  const leads = db.leads.map((l) => (l.clientId === clientId && updates.has(l.id) ? { ...l, ...updates.get(l.id)!, updatedAt: t } : l))
  const added: Lead[] = plan.add.map((f) => ({ ...f, id: uid(), clientId, createdAt: t, updatedAt: t }))
  commit({ ...db, leads: [...leads, ...added] })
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
  commit({ ...db, products: exists ? db.products.map((x) => (x.id === p.id ? saved : x)) : [...db.products, saved] })
  return saved
}

/** Templates pointing at the product keep working, without a default product. */
export function deleteProduct(id: OID) {
  const db = snap.db
  commit({
    ...db,
    products: db.products.filter((p) => p.id !== id),
    templates: db.templates.map((t) => (t.productId === id ? { ...t, productId: null } : t)),
  })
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
  commit({ ...db, templates: exists ? db.templates.map((x) => (x.id === tpl.id ? saved : x)) : [...db.templates, saved] })
  return saved
}

export function deleteTemplate(id: OID) {
  const db = snap.db
  commit({ ...db, templates: db.templates.filter((t) => t.id !== id) })
}
