import { shallowReactive, toRaw } from 'vue'
import { BROWSE_CACHE_TTL_MS } from '@/lib/cache-constants'
import {
  getWiki as getStoredWiki,
  putWiki,
  removeStoredNotes,
  setPinned,
  isPinned,
  listCached,
  deleteWiki as deleteStoredWiki,
  type StoredWikiEntry,
  type WikiAccess,
  type WikiPinState,
  type WikiWriteOptions,
} from '@/lib/offline/wiki-store'
import type {
  LichenNoteRecord,
  LichenNoteWithContent,
  LichenRevisionRecord,
  LichenWikiRecord,
} from '@/types/lichen'

const STORAGE_PREFIX = 'pckt.wiki.public-wiki.'

export interface PublicWikiCacheEntry {
  handle: string
  slug: string
  did: string
  wiki: LichenWikiRecord | null
  noteRecords: LichenNoteRecord[]
  revisionRecords: LichenRevisionRecord[]
  notesWithContent: LichenNoteWithContent[]
  fetchedAt: number
  /** Unpublished changes or unconfirmed archive policy. */
  sessionOnly?: boolean
}

export type { StoredWikiEntry, WikiAccess }

const memory = shallowReactive(new Map<string, PublicWikiCacheEntry | null>())

/** Search tracks replacements by key without reading storage on each keystroke. */
export function peekWikiCache(handle: string, slug: string) {
  return memory.get(publicWikiCacheKey(handle, slug))
}

export function publicWikiCacheKey(handle: string, slug: string): string {
  return `${handle.replace(/^@/, '').toLowerCase()}:${slug}`
}

function storageKey(key: string): string {
  return `${STORAGE_PREFIX}${key}`
}

function readStorage(key: string): PublicWikiCacheEntry | null {
  try {
    const raw = sessionStorage.getItem(storageKey(key))
    if (!raw) return null
    return JSON.parse(raw) as PublicWikiCacheEntry
  } catch {
    return null
  }
}

function writeStorage(key: string, entry: PublicWikiCacheEntry) {
  try {
    // Serialize the plain record arrays without wrapping each row in a Vue proxy.
    const serialized = JSON.stringify({
      ...entry,
      noteRecords: toRaw(entry.noteRecords),
      revisionRecords: toRaw(entry.revisionRecords),
      notesWithContent: toRaw(entry.notesWithContent),
    })
    try { sessionStorage.setItem(storageKey(key), serialized) } catch { /* Quota or storage policy. */ }
    return serialized
  } catch {
    // Entry could not be serialized.
  }
}

export function getPublicWikiCache(
  handle: string,
  slug: string,
  maxAgeMs = BROWSE_CACHE_TTL_MS,
): PublicWikiCacheEntry | null {
  const key = publicWikiCacheKey(handle, slug)
  const now = Date.now()

  const mem = memory.get(key)
  if (mem && now - mem.fetchedAt < maxAgeMs) {
    return mem
  }

  const stored = readStorage(key)
  if (stored && now - stored.fetchedAt < maxAgeMs) {
    memory.set(key, stored)
    return stored
  }

  return null
}

export async function loadPublicWikiCache(
  handle: string,
  slug: string,
  options?: { maxAgeMs?: number; allowStale?: boolean },
): Promise<StoredWikiEntry | null> {
  const maxAgeMs = options?.maxAgeMs ?? BROWSE_CACHE_TTL_MS
  const fresh = getPublicWikiCache(handle, slug, maxAgeMs)
  if (fresh) {
    const stored = await getStoredWiki(handle, slug, maxAgeMs, options?.allowStale)
    if (stored?.access === 'public' && stored.wiki?.visibility === 'public' && stored.did === fresh.did &&
      stored.wiki.uri === fresh.wiki?.uri && fresh.wiki.visibility === 'public' &&
      !fresh.sessionOnly && (stored.fetchedAt > fresh.fetchedAt ||
        (stored.pinned && options?.allowStale && stored.noteRecords.length > fresh.noteRecords.length))) return stored
    const sameWiki = stored?.wiki?.uri === fresh.wiki?.uri
    return {
      ...fresh,
      pinned: sameWiki && !!stored?.pinned,
      access: fresh.wiki?.visibility === 'private' ? 'private' : 'public',
      pdsUrl: sameWiki ? stored?.pdsUrl ?? null : null,
    }
  }

  const stored = await getStoredWiki(handle, slug, maxAgeMs, options?.allowStale)
  if (stored) {
    memory.set(publicWikiCacheKey(handle, slug), stored)
    writeStorage(publicWikiCacheKey(handle, slug), stored)
  }
  return stored
}

/** Keep the owner's archive in the store, outside public search and offline replay. */
export function withoutArchived(
  entry: PublicWikiCacheEntry, slugs?: readonly string[], updateStored = true,
): PublicWikiCacheEntry {
  if (!slugs?.length || !entry.wiki) return entry
  const archived = new Set(slugs)
  const hidden = (note: LichenNoteRecord) => archived.has(note.slug)
  if (updateStored) void removeStoredNotes(entry.handle, entry.slug, entry.wiki.uri, hidden)
  const noteRecords = entry.noteRecords.filter((note) => !hidden(note))
  const visible = new Set(noteRecords.map((note) => note.uri))
  return {
    ...entry, noteRecords,
    notesWithContent: entry.notesWithContent.filter((note) => visible.has(note.uri)),
    revisionRecords: entry.revisionRecords.filter((rev) => visible.has(rev.noteRef)),
  }
}

export function setPublicWikiCache(
  entry: PublicWikiCacheEntry,
  options?: WikiWriteOptions,
): void {
  const key = publicWikiCacheKey(entry.handle, entry.slug)
  memory.set(key, entry)
  let serialized = writeStorage(key, entry)
  // Reuse the exact serialized snapshot. The worker parses and writes the
  // existing IndexedDB format without cloning its full object graph here.
  const backgroundSave = options?.access === 'public' && serialized && serialized.length >= 1024 * 1024 &&
    typeof Worker !== 'undefined' && navigator.onLine
    ? () => {
      const snapshot = serialized!
      serialized = undefined
      return writeLargePublicCopy(snapshot, options)
    }
    : undefined
  void putWiki(entry, options, backgroundSave)
}

function writeLargePublicCopy(serialized: string, options: WikiWriteOptions) {
  const worker = new Worker(new URL('../offline/wiki-write.worker.ts', import.meta.url), { type: 'module' })
  try {
    worker.postMessage({ serialized, options })
    return awaitWorkerWrite(worker)
  } catch (error) {
    worker.terminate()
    throw error
  }
}

function awaitWorkerWrite(worker: Worker) {
  return new Promise<WikiPinState | null>((resolve, reject) => {
    function fail() {
      worker.terminate()
      reject(new Error('Could not save the offline snapshot'))
    }
    worker.onmessage = ({ data }: MessageEvent<WikiPinState | null>) => {
      worker.terminate()
      resolve(data)
    }
    worker.onerror = event => { event.preventDefault(); fail() }
    worker.onmessageerror = fail
  })
}

export function clearPublicWikiCache(handle: string, slug: string): void {
  const key = publicWikiCacheKey(handle, slug)
  memory.set(key, null)
  try {
    sessionStorage.removeItem(storageKey(key))
  } catch {
    // ignore
  }
  void deleteStoredWiki(handle, slug)
}

export { setPinned, isPinned, listCached }

export function viewingCachedCopy(entry: PublicWikiCacheEntry | null): boolean {
  if (!entry) return false
  return Date.now() - entry.fetchedAt > BROWSE_CACHE_TTL_MS || !navigator.onLine
}

// Race IndexedDB against normal cold-route setup, without making either the
// network or the UI wait for a slow database. The loader still checks the DID.
export async function warmPinnedReader(handle: string, slug: string, identity: Promise<string>) {
  const key = publicWikiCacheKey(handle, slug)
  if (memory.has(key) || getPublicWikiCache(handle, slug)) return
  const [stored, did] = await Promise.all([getStoredWiki(handle, slug), identity])
  if (memory.has(key) || !stored?.pinned || stored.sessionOnly || stored.access !== 'public' ||
    stored.handle !== handle || stored.slug !== slug || stored.did !== did ||
    stored.wiki?.visibility !== 'public' || stored.wiki.ownerDid !== did || stored.wiki.slug !== slug ||
    stored.wiki.uri !== 'at://' + did + '/wiki.lichen.wiki/' + slug ||
    stored.wiki.deletedAt || stored.wiki.redirectSlug) return
  memory.set(key, stored)
}
