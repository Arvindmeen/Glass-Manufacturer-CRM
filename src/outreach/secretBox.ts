/**
 * Migration only. Older versions kept per-client Resend keys in this browser (AES-256-GCM under a
 * non-extractable WebCrypto key in IndexedDB). Keys now live only in Supabase Vault: these helpers
 * read such a leftover key once for the upload to the server and then delete it. Nothing new is stored.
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
