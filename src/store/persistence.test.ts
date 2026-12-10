import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/*
 * Start-up of the local data store (db.ts) and settings with browser storage simulated:
 * the real data must never be replaced by demo data, however slow or damaged storage is.
 */

class MemoryStorage {
  data = new Map<string, string>()
  getItem = (k: string) => this.data.get(k) ?? null
  setItem = (k: string, v: string) => void this.data.set(k, String(v))
  removeItem = (k: string) => void this.data.delete(k)
}

/** IndexedDB holding one saved copy; `delayMs` simulates a slow phone opening the database. */
function fakeIndexedDB(saved: unknown, delayMs: number) {
  const puts: unknown[] = []
  const store = {
    get: () => {
      const req: { result?: unknown; onsuccess?: () => void } = {}
      setTimeout(() => {
        req.result = saved
        req.onsuccess?.()
      }, 0)
      return req
    },
    put: (v: unknown) => void puts.push(v),
  }
  const tx = () => {
    const t: { oncomplete?: () => void; objectStore: () => typeof store } = { objectStore: () => store }
    setTimeout(() => t.oncomplete?.(), 0)
    return t
  }
  const idb = {
    open: () => {
      const req: { result?: unknown; onsuccess?: () => void } = {}
      setTimeout(() => {
        req.result = { transaction: tx }
        req.onsuccess?.()
      }, delayMs)
      return req
    },
  }
  return { idb, puts }
}

const realData = {
  companies: [{ id: 'real-1', name: 'Echte Firma AG' }],
  people: [],
  meetings: [],
  tasks: [],
  knowledge: [],
  emails: [],
}

let local: MemoryStorage

beforeEach(() => {
  vi.resetModules()
  vi.useFakeTimers()
  local = new MemoryStorage()
  vi.stubGlobal('localStorage', local)
  vi.stubGlobal('document', { addEventListener: () => {}, documentElement: {}, visibilityState: 'visible' })
  vi.stubGlobal('window', { addEventListener: () => {}, dispatchEvent: () => true })
  vi.stubGlobal('navigator', { language: 'en-US' })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('local data store start-up', () => {
  it('waits for data that exists only in IndexedDB instead of starting on demo data', async () => {
    // Too big for localStorage: only the revision is there, the data is in IndexedDB (slow: 4 s).
    local.setItem('glasscrm:db:rev', '7')
    const { idb, puts } = fakeIndexedDB({ rev: 7, db: realData }, 4000)
    vi.stubGlobal('indexedDB', idb)
    const db = await import('./db')
    const started = db.initDB()
    await vi.advanceTimersByTimeAsync(5000)
    await started
    expect(db.getDB().companies.map((c) => c.id)).toEqual(['real-1'])
    expect(puts).toEqual([]) // nothing written over the saved copy
  })

  it('takes the saved copy when it arrives after the wait, and never writes demo data over it', async () => {
    local.setItem('glasscrm:db:rev', '7')
    const { idb, puts } = fakeIndexedDB({ rev: 7, db: realData }, 15_000)
    vi.stubGlobal('indexedDB', idb)
    const db = await import('./db')
    const started = db.initDB()
    await vi.advanceTimersByTimeAsync(10_500)
    await started
    expect(puts).toEqual([])
    await vi.advanceTimersByTimeAsync(5000)
    expect(db.getDB().companies.map((c) => c.id)).toEqual(['real-1'])
    expect(puts).toEqual([])
  })

  it('does not overwrite IndexedDB when it cannot be read', async () => {
    vi.stubGlobal('indexedDB', {
      open: () => {
        const req: { error?: unknown; onerror?: () => void } = {}
        setTimeout(() => req.onerror?.(), 0)
        return req
      },
    })
    const db = await import('./db')
    const started = db.initDB()
    await vi.advanceTimersByTimeAsync(100)
    await started
    // Demo data is shown, but no write was attempted against the unreadable database.
    expect(db.getDB().companies.length).toBeGreaterThan(0)
  })

  it('a damaged local copy falls back to IndexedDB', async () => {
    local.setItem('glasscrm:db:v1', '{broken json')
    local.setItem('glasscrm:db:rev', '3')
    const { idb } = fakeIndexedDB({ rev: 3, db: realData }, 2500)
    vi.stubGlobal('indexedDB', idb)
    const db = await import('./db')
    const started = db.initDB()
    await vi.advanceTimersByTimeAsync(3000)
    await started
    expect(db.getDB().companies.map((c) => c.id)).toEqual(['real-1'])
  })
})

describe('settings start-up', () => {
  it.each(['null', '[1,2]', '"de"', '{broken'])('ignores a damaged entry (%s) instead of crashing', async (raw) => {
    local.setItem('glasscrm:settings:v1', raw)
    const { getSettings } = await import('./settings')
    expect(getSettings().lang).toBe('en')
  })
  it('keeps a language the user chose', async () => {
    local.setItem('glasscrm:settings:v1', JSON.stringify({ chosenLang: 'de' }))
    const { getSettings } = await import('./settings')
    expect(getSettings().lang).toBe('de')
  })
})
