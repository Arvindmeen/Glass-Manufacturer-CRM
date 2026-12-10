import { useSyncExternalStore } from 'react'
import type { Company, DB, Email, ID, KnowledgeEntry, Meeting, Person, Task } from '../types'
import { todayISO } from '../lib/format'
import { seed, seedTexts, type SeedText } from './seed'
import { sanitizeDB } from './validate'
import type { Lang } from './settings'

const KEY = 'glasscrm:db:v1'
const REV_KEY = 'glasscrm:db:rev'
export const STORAGE_FULL = 'glasscrm:storage-full'

/*
 * Persistence: every change is written at once to IndexedDB (large quota, photos fit) and, while it
 * fits, to localStorage (synchronous, survives an immediate reload). Each write carries a revision;
 * on start the newest copy wins. Open tabs share changes over a BroadcastChannel, so a tab with old
 * data can never overwrite newer changes made in another tab.
 */
const IDB_NAME = 'glasscrm-data'
const IDB_STORE = 'db'
const IDB_ID = 'state'

function normalizeDB(data: Partial<DB> | null | undefined): DB {
  // Every record is coerced to its type; missing or malformed collections fall back to the seed.
  return sanitizeDB(data, seed())
}

function loadLocal(): { db: DB; rev: number } | null {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return { db: normalizeDB(JSON.parse(raw) as Partial<DB>), rev: Number(localStorage.getItem(REV_KEY)) || 0 }
  } catch {
    // fall through
  }
  return null
}

const local = loadLocal()
let state: DB = local?.db ?? seed()
let rev = local?.rev ?? 0
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function openIDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(IDB_STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}
let idb: Promise<IDBDatabase> | null = null
const getIDB = () => (idb ??= openIDB())

/** Writes are queued, so they land in the order they were made. */
let queue: Promise<unknown> = Promise.resolve()
function writeIDB(db: DB, r: number) {
  queue = queue
    .then(() => getIDB())
    .then(
      (d) =>
        new Promise<void>((resolve, reject) => {
          const tx = d.transaction(IDB_STORE, 'readwrite')
          tx.objectStore(IDB_STORE).put({ rev: r, db }, IDB_ID)
          tx.oncomplete = () => resolve()
          tx.onerror = tx.onabort = () => reject(tx.error)
        }),
    )
    .catch(() => {
      if (!localOk) window.dispatchEvent(new Event(STORAGE_FULL))
    })
}

let localOk = true
function writeLocal(db: DB, r: number) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db))
    localStorage.setItem(REV_KEY, String(r))
    localOk = true
  } catch {
    // Too big for localStorage (e.g. photos): IndexedDB holds the data; drop the old copy so it never wins.
    localOk = false
    try {
      localStorage.removeItem(KEY)
      localStorage.setItem(REV_KEY, String(r))
    } catch {
      // storage blocked
    }
  }
}

const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('glasscrm:db') : null
channel?.addEventListener('message', (e: MessageEvent<{ rev: number; db: DB }>) => {
  if (!e.data || e.data.rev <= rev) return
  rev = e.data.rev
  state = normalizeDB(e.data.db)
  emit()
})

const storedRev = () => {
  try {
    return Number(localStorage.getItem(REV_KEY)) || 0
  } catch {
    return 0
  }
}

type Saved = { rev: number; db: DB }
/** The copy in IndexedDB: undefined when there is none, 'error' when it could not be read. */
const readIDB = (): Promise<Saved | undefined | 'error'> =>
  getIDB()
    .then(
      (d) =>
        new Promise<Saved | undefined>((resolve, reject) => {
          const req = d.transaction(IDB_STORE).objectStore(IDB_STORE).get(IDB_ID)
          req.onsuccess = () => {
            const v = req.result as Partial<Saved> | undefined
            resolve(v && typeof v === 'object' && typeof v.rev === 'number' ? (v as Saved) : undefined)
          }
          req.onerror = () => reject(req.error)
        }),
    )
    .catch(() => 'error' as const)

/** Take a saved copy if it is newer than what this tab shows. */
function adopt(saved: Saved | undefined | 'error') {
  if (!saved || saved === 'error' || saved.rev <= rev) return false
  rev = saved.rev
  state = normalizeDB(saved.db)
  emit()
  return true
}

/** Take over a newer copy saved by another tab (e.g. this tab was in the background or frozen). */
async function resync() {
  if (storedRev() <= rev) return
  const fromLocal = loadLocal()
  if (fromLocal && fromLocal.rev > rev) {
    rev = fromLocal.rev
    state = fromLocal.db
    emit()
  } else adopt(await readIDB())
}
document.addEventListener('visibilitychange', () => document.visibilityState === 'visible' && void resync())
window.addEventListener('pageshow', () => void resync())

/**
 * Load the newest saved copy before the first render. Never throws.
 * Waits ~1.5 s for IndexedDB, or up to 10 s when the data is known to be only there (too big for
 * localStorage, or the local copy is damaged): starting on demo data then could save it over the real data.
 */
export async function initDB() {
  const dataOnlyInIDB = storedRev() > rev
  const reading = readIDB()
  const timeout = new Promise<'timeout'>((r) => setTimeout(() => r('timeout'), dataOnlyInIDB ? 10_000 : 1500))
  const saved = await Promise.race([reading, timeout])
  if (saved === 'timeout') {
    // Still loading: take the copy when it arrives (if nothing newer was saved meanwhile).
    void reading.then(adopt)
  } else if (!adopt(saved) && saved !== 'error' && (!saved || saved.rev < rev)) {
    writeIDB(state, rev) // first run or localStorage is newer: bring IndexedDB up to date
  }
  // Ask the browser not to evict the data under storage pressure.
  void navigator.storage?.persist?.().catch(() => undefined)
}

function commit(next: DB) {
  state = next
  rev = Math.max(rev, storedRev()) + 1
  writeLocal(state, rev)
  writeIDB(state, rev)
  channel?.postMessage({ rev, db: state })
  emit()
}

function subscribe(l: () => void) {
  listeners.add(l)
  return () => listeners.delete(l)
}

export function useDB(): DB {
  return useSyncExternalStore(subscribe, () => state)
}

export function getDB(): DB {
  return state
}

export const uid = () => crypto.randomUUID()
const now = () => new Date().toISOString()

type Collection = keyof DB
type Item<C extends Collection> = DB[C][number]

function upsert<C extends Collection>(col: C, item: Item<C>) {
  const list = state[col] as Item<C>[]
  const exists = list.some((x) => x.id === item.id)
  const next = exists ? list.map((x) => (x.id === item.id ? item : x)) : [item, ...list]
  commit({ ...state, [col]: next })
  return item
}

function remove<C extends Collection>(col: C, id: ID) {
  commit({ ...state, [col]: (state[col] as Item<C>[]).filter((x) => x.id !== id) })
}

export const blankCompany = (patch: Partial<Company> = {}): Company => ({
  id: uid(),
  name: '',
  industry: '',
  street: '',
  zip: '',
  city: '',
  phone: '',
  email: '',
  website: '',
  notes: '',
  createdAt: now(),
  ...patch,
})

export const blankPerson = (patch: Partial<Person> = {}): Person => ({
  id: uid(),
  firstName: '',
  lastName: '',
  role: '',
  phone: '',
  email: '',
  notes: '',
  companyIds: [],
  createdAt: now(),
  ...patch,
})

export const blankMeeting = (patch: Partial<Meeting> = {}): Meeting => ({
  id: uid(),
  date: todayISO(),
  title: '',
  summary: '',
  companyIds: [],
  personIds: [],
  createdAt: now(),
  ...patch,
})

export const blankTask = (patch: Partial<Task> = {}): Task => ({
  id: uid(),
  title: '',
  due: '',
  status: 'planned',
  createdAt: now(),
  ...patch,
})

export const saveCompany = (c: Company) => upsert('companies', c)
export const savePerson = (p: Person) => upsert('people', p)
export const saveMeeting = (m: Meeting) => upsert('meetings', m)
export const saveTask = (t: Task) => upsert('tasks', t)
export const saveKnowledge = (k: KnowledgeEntry) => upsert('knowledge', k)
export const saveEmail = (e: Email) => upsert('emails', e)

export function deleteCompany(id: ID) {
  commit({
    ...state,
    companies: state.companies.filter((c) => c.id !== id),
    people: state.people.map((p) => ({ ...p, companyIds: p.companyIds.filter((x) => x !== id) })),
    meetings: state.meetings.map((m) => ({ ...m, companyIds: m.companyIds.filter((x) => x !== id) })),
    tasks: state.tasks.map((t) => (t.companyId === id ? { ...t, companyId: undefined } : t)),
  })
}

export function deletePerson(id: ID) {
  commit({
    ...state,
    people: state.people.filter((p) => p.id !== id),
    meetings: state.meetings.map((m) => ({ ...m, personIds: m.personIds.filter((x) => x !== id) })),
    tasks: state.tasks.map((t) => (t.personId === id ? { ...t, personId: undefined } : t)),
  })
}

export const deleteMeeting = (id: ID) => remove('meetings', id)
export const deleteTask = (id: ID) => remove('tasks', id)
export const deleteKnowledge = (id: ID) => remove('knowledge', id)

export function appendNotes(col: 'companies' | 'people', id: ID, text: string) {
  const list = state[col] as (Company | Person)[]
  const item = list.find((x) => x.id === id)
  if (!item) return
  const notes = item.notes ? `${item.notes}\n${text}` : text
  upsert(col, { ...item, notes } as Item<typeof col>)
}

export function linkPersonCompany(personId: ID, companyId: ID, linked: boolean) {
  const p = state.people.find((x) => x.id === personId)
  if (!p) return
  const ids = new Set(p.companyIds)
  if (linked) ids.add(companyId)
  else ids.delete(companyId)
  savePerson({ ...p, companyIds: [...ids] })
}

/**
 * The demo data exists in English and German. Switch every demo text the user has not changed to
 * the selected language; anything the user typed or edited stays exactly as it is.
 */
export function localizeDemoData(lang: Lang) {
  const texts = seedTexts()
  const other: Lang = lang === 'de' ? 'en' : 'de'
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  type Step = { text: string; image?: string }
  let changed = false
  const fix = <T extends { id: string }>(record: T): T => {
    const tx = texts[record.id]
    if (!tx) return record
    const r = record as unknown as Record<string, unknown>
    let next: Record<string, unknown> | null = null
    for (const [k, target] of Object.entries(tx[lang]) as [string, SeedText[string]][]) {
      const from = tx[other][k]
      const cur = r[k]
      if (k === 'steps' && Array.isArray(cur) && Array.isArray(from) && Array.isArray(target)) {
        // Per step, so photos the user added stay on their step.
        const steps = (cur as Step[]).map((st, i) => {
          const f = from[i] as Step | undefined
          const to = target[i] as Step | undefined
          return f && to && st.text === f.text ? { ...st, text: to.text, ...(st.image === f.image ? { image: to.image } : {}) } : st
        })
        if (!same(steps, cur)) (next ??= { ...r }).steps = steps
      } else if (same(cur, from) && !same(cur, target)) {
        ;(next ??= { ...r })[k] = target
      }
    }
    if (!next) return record
    changed = true
    return next as unknown as T
  }
  const next: DB = {
    companies: state.companies.map(fix),
    people: state.people.map(fix),
    meetings: state.meetings.map(fix),
    tasks: state.tasks.map(fix),
    knowledge: state.knowledge.map(fix),
    emails: state.emails.map(fix),
  }
  if (changed) commit(next)
}

/* ---------- text fields that follow the app language ---------- */

type Step = { text: string; image?: string }
const TEXT_FIELDS: Record<keyof DB, string[]> = {
  companies: ['industry', 'notes'],
  people: ['role', 'notes'],
  meetings: ['title', 'summary'],
  tasks: ['title'],
  knowledge: ['title', 'product', 'summary', 'tags', 'steps'],
  emails: ['subject', 'body'],
}

/** Every translatable string in the data (tags and step texts/captions one by one). */
export function allTexts(db: DB = state): string[] {
  const out: string[] = []
  for (const col of Object.keys(TEXT_FIELDS) as (keyof DB)[])
    for (const r of db[col] as unknown as Record<string, unknown>[])
      for (const k of TEXT_FIELDS[col]) {
        const v = r[k]
        if (typeof v === 'string') out.push(v)
        else if (k === 'tags' && Array.isArray(v)) out.push(...(v as string[]))
        else if (k === 'steps' && Array.isArray(v)) (v as Step[]).forEach((st) => out.push(st.text, st.image ?? ''))
      }
  return out.filter((x) => x.trim())
}

/** Replace texts through `map` (undefined = keep); one commit for all changes. Returns how many changed. */
export function mapTexts(map: (text: string) => string | undefined): number {
  let changed = 0
  const tr = (v: string) => {
    const next = v.trim() ? map(v) : undefined
    if (next === undefined || next === v) return v
    changed++
    return next
  }
  const next = Object.fromEntries(
    (Object.keys(TEXT_FIELDS) as (keyof DB)[]).map((col) => [
      col,
      (state[col] as unknown as Record<string, unknown>[]).map((r) => {
        let out: Record<string, unknown> | null = null
        for (const k of TEXT_FIELDS[col]) {
          const v = r[k]
          let nv: unknown = v
          if (typeof v === 'string') nv = tr(v)
          else if (k === 'tags' && Array.isArray(v)) nv = (v as string[]).map(tr)
          else if (k === 'steps' && Array.isArray(v)) nv = (v as Step[]).map((st) => ({ ...st, text: tr(st.text), ...(st.image ? { image: tr(st.image) } : {}) }))
          if (JSON.stringify(nv) !== JSON.stringify(v)) (out ??= { ...r })[k] = nv
        }
        return out ?? r
      }),
    ]),
  ) as unknown as DB
  if (changed) commit(next)
  return changed
}

export function resetDemoData() {
  commit(seed())
}

export const fullName = (p: Pick<Person, 'firstName' | 'lastName'>) =>
  `${p.firstName} ${p.lastName}`.trim()
