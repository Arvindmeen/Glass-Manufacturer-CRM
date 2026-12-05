/**
 * Local-mode storage for per-client provider keys (Resend).
 *
 * Write-only from the UI's point of view: the key is AES-256-GCM encrypted under a
 * non-extractable WebCrypto key kept in IndexedDB, and only a 4-character hint is exposed.
 * There is no getter for the plain key in the UI layer; `readSecret` exists for the
 * sending code and is replaced in phase 4, when keys move to Supabase (service role only)
 * and never reach the browser again.
 */

const DB_NAME = 'glasscrm-outreach-secrets'
const STORE = 'secrets'
const WRAP_ID = 'wrap-key'
const AAD = new TextEncoder().encode(`glasscrm-outreach-secret-v1|${location.origin}`)

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE)
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

async function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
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

async function wrapKey(): Promise<CryptoKey> {
  const existing = await tx<CryptoKey | undefined>('readonly', (s) => s.get(WRAP_ID))
  if (existing) return existing
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  await tx('readwrite', (s) => s.put(key, WRAP_ID))
  return key
}

const id = (clientId: string, provider: string) => `${provider}:${clientId}`

export async function storeSecret(clientId: string, provider: string, value: string) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, await wrapKey(), new TextEncoder().encode(value))
  await tx('readwrite', (s) => s.put({ iv, data }, id(clientId, provider)))
}

export async function deleteSecret(clientId: string, provider: string) {
  await tx('readwrite', (s) => s.delete(id(clientId, provider)))
}

/** For the sending code only (phase 5, local mode). */
export async function readSecret(clientId: string, provider: string): Promise<string | null> {
  const rec = await tx<{ iv: Uint8Array; data: ArrayBuffer } | undefined>('readonly', (s) => s.get(id(clientId, provider)))
  if (!rec) return null
  const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: rec.iv as BufferSource, additionalData: AAD }, await wrapKey(), rec.data)
  return new TextDecoder().decode(clear)
}
