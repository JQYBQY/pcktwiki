import { HANDLE_CACHE_TTL_MS } from '@/lib/cache-constants'

function identityCache<K extends string>(storage: () => Storage, storageKey: string, valueKey: K) {
  type Entry = Record<K, string> & { expiresAt: number }
  const memory = new Map<string, Entry>()

  function readStorage(): Record<string, Entry> {
    try {
      return JSON.parse(storage().getItem(storageKey) ?? '{}') ?? {}
    } catch {
      return {}
    }
  }

  function get(key: string): string | null {
    const cached = memory.get(key)
    const now = Date.now()
    if (cached && cached.expiresAt > now) return cached[valueKey]
    const stored = readStorage()[key]
    if (stored?.expiresAt > now && typeof stored[valueKey] === 'string') {
      memory.set(key, stored)
      return stored[valueKey]
    }
    return null
  }

  function set(key: string, value: string): void {
    const now = Date.now()
    const entry = { [valueKey]: value, expiresAt: now + HANDLE_CACHE_TTL_MS } as Entry
    memory.set(key, entry)
    try {
      const valid = Object.entries(readStorage()).filter(([, stored]) => stored?.expiresAt > now)
      storage().setItem(storageKey, JSON.stringify(Object.fromEntries([...valid, [key, entry]])))
    } catch {
      // Browser settings may disable storage. The in-memory entry still works.
    }
  }

  return { get, set }
}

const dids = identityCache(() => sessionStorage, 'pckt.wiki.handle-cache', 'did')
const handles = identityCache(() => sessionStorage, 'pckt.wiki.did-handle-cache', 'handle')
const pds = identityCache(() => localStorage, 'pckt.wiki.pds-cache', 'pdsUrl')

function normalizeHandle(handle: string): string {
  return handle.replace(/^@/, '').toLowerCase()
}

export function getCachedDid(handle: string): string | null {
  return dids.get(normalizeHandle(handle))
}

export function setCachedDid(handle: string, did: string): void {
  dids.set(normalizeHandle(handle), did)
  setCachedHandle(did, handle)
}

export const getCachedHandle = handles.get

export function setCachedHandle(did: string, handle: string): void {
  handles.set(did, normalizeHandle(handle))
}

export const getCachedPdsUrl = pds.get
export const setCachedPdsUrl = pds.set
