/**
 * Migration only. Older versions kept the OpenAI key in this browser (AES-GCM under a
 * non-extractable WebCrypto key in IndexedDB, or in sessionStorage for "until I close the browser",
 * or — very old — in plain localStorage). Keys now live on the server (see aiServer.ts):
 * this module reads such a leftover key once so it can be moved there, then destroys every copy.
 * Nothing new is ever stored here.
 */

import type { KeyMode } from './aiServer'

const DB_NAME = 'glasscrm-vault'
const STORE = 'vault'
const WRAP_ID = 'wrap-key'
const SECRET_ID = 'openai'
const SESSION_ID = 'glasscrm:vault'
const LEGACY_SETTINGS = 'glasscrm:settings:v1'
const AAD = new TextEncoder().encode(`glasscrm-vault-v2|${location.origin}`)
const KEY_PATTERN = /^sk-[A-Za-z0-9_-]{20,}$/

interface StoredSecret {
  iv: Uint8Array
  data: ArrayBuffer
  v?: number
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await openDB()
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = fn(db.transaction(STORE, mode).objectStore(STORE))
      req.onsuccess = () => resolve(req.result as T)
      req.onerror = () => reject(req.error)
    })
  } finally {
    db.close()
  }
}

const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0))

function readSession(): StoredSecret | null {
  try {
    const raw = sessionStorage.getItem(SESSION_ID)
    if (!raw) return null
    const v = JSON.parse(raw) as { iv: string; data: string }
    return { iv: fromB64(v.iv), data: fromB64(v.data).buffer as ArrayBuffer, v: 2 }
  } catch {
    return null
  }
}

function readPlainLegacy(): string | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(LEGACY_SETTINGS) ?? 'null') as { openaiKey?: unknown } | null
    return parsed && typeof parsed.openaiKey === 'string' && KEY_PATTERN.test(parsed.openaiKey) ? parsed.openaiKey : null
  } catch {
    return null
  }
}

/** A key left in this browser by an older version, decrypted for the move to the server. */
export async function takeLegacyKey(): Promise<{ key: string; mode: KeyMode } | null> {
  const plain = readPlainLegacy()
  if (plain) return { key: plain, mode: 'device' }
  try {
    const session = readSession()
    const record = session ?? (await idb<StoredSecret | undefined>('readonly', (s) => s.get(SECRET_ID)))
    const wrap = record && (await idb<CryptoKey | undefined>('readonly', (s) => s.get(WRAP_ID)))
    if (!record || !wrap) return null
    const params: AesGcmParams = { name: 'AES-GCM', iv: record.iv as BufferSource, ...(record.v === 2 ? { additionalData: AAD } : {}) }
    const key = new TextDecoder().decode(await crypto.subtle.decrypt(params, wrap, record.data))
    return KEY_PATTERN.test(key) ? { key, mode: session ? 'session' : 'device' } : null
  } catch {
    return null
  }
}

/** Destroys every browser copy: the ciphertext, the wrapping key and any plain old setting. */
export async function eraseLegacyKey() {
  try {
    sessionStorage.removeItem(SESSION_ID)
  } catch {
    // storage blocked
  }
  try {
    const raw = localStorage.getItem(LEGACY_SETTINGS)
    if (raw) {
      const { openaiKey: _drop, ...rest } = JSON.parse(raw) as Record<string, unknown>
      localStorage.setItem(LEGACY_SETTINGS, JSON.stringify(rest))
    }
  } catch {
    // nothing readable to clean
  }
  try {
    await idb('readwrite', (s) => s.delete(SECRET_ID))
    await idb('readwrite', (s) => s.delete(WRAP_ID))
  } catch {
    // nothing stored
  }
}
