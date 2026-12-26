import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import { parseFrontmatter } from '@/lib/lichen/frontmatter'
import { BROWSE_CACHE_TTL_MS } from '@/lib/cache-constants'
import type { PublicWikiCacheEntry } from '@/lib/lichen/wiki-cache'

export type WikiAccess = 'public' | 'private'

export interface StoredWikiEntry extends PublicWikiCacheEntry {
  pinned: boolean
  access: WikiAccess
  pdsUrl: string | null
}

interface WikiStoreSchema extends DBSchema {
  wikis: {
    key: string
    value: StoredWikiEntry
    indexes: { pinned: number }
  }
  media: {
    key: string
    value: { url: string; blob: Blob; fetchedAt: number }
  }
}

const DB_NAME = 'pckt-wiki-offline'
const DB_VERSION = 1

let dbPromise: Promise<IDBPDatabase<WikiStoreSchema>> | null = null

function getDb(): Promise<IDBPDatabase<WikiStoreSchema>> {
  if (!dbPromise) {
    dbPromise = openDB<WikiStoreSchema>(DB_NAME, DB_VERSION, {
      terminated() { dbPromise = null },
      upgrade(db) {
        const wikiStore = db.createObjectStore('wikis', { keyPath: 'key' })
        wikiStore.createIndex('pinned', 'pinned')
        db.createObjectStore('media', { keyPath: 'url' })
      },
    }).catch((error) => {
      dbPromise = null
      throw error
    })
  }
  return dbPromise
}

export function wikiStoreKey(handle: string, slug: string): string {
  return `${handle.replace(/^@/, '').toLowerCase()}:${slug}`
}

export async function getWiki(
  handle: string,
  slug: string,
  maxAgeMs = BROWSE_CACHE_TTL_MS,
  allowStale = false,
): Promise<StoredWikiEntry | null> {
  try {
    const db = await getDb()
    const entry = await db.get('wikis', wikiStoreKey(handle, slug))
    if (!entry) return null
    const age = Date.now() - entry.fetchedAt
    if (!allowStale && age > maxAgeMs) return null
    return entry
  } catch {
    return null
  }
}

// Read and modify in one transaction so a refresh cannot undo a concurrent pin.
async function updateWiki(
  key: string,
  update: (existing?: StoredWikiEntry) => StoredWikiEntry | null | undefined,
): Promise<boolean> {
  try {
    const db = await getDb()
    const tx = db.transaction('wikis', 'readwrite')
    try {
      const entry = update(await tx.store.get(key))
      if (entry === undefined) return false
      if (entry === null) {
        await tx.store.delete(key)
        return true
      }
      const stored = { ...entry, key }
      await tx.store.put(stored)
    } finally {
      await tx.done
    }
    return true
  } catch {
    return false
  }
}

function completePublicCopy(entry: PublicWikiCacheEntry, existing?: StoredWikiEntry): boolean {
  const wiki = entry.wiki
  if (wiki?.visibility !== 'public' || wiki.deletedAt || wiki.redirectSlug ||
    wiki.ownerDid !== entry.did || wiki.slug !== entry.slug) return false

  // A recent window can be complete for reading even without the full history.
  const revisions = new Map(entry.revisionRecords.map((revision) => [revision.uri, revision]))
  const notes = new Map(entry.notesWithContent.map((note) => [note.uri, note]))
  // Owner-only reads and failed AppView lookups can silently omit contributors.
  if (existing?.pinned && (existing.wiki?.uri !== wiki.uri || existing.did !== entry.did ||
    existing.noteRecords.some((note) => !notes.has(note.uri)) ||
    existing.revisionRecords.some((revision) => !revisions.has(revision.uri)))) return false

  if (entry.revisionRecords.some((revision) => !notes.has(revision.noteRef))) return false
  return notes.size === entry.noteRecords.length && entry.noteRecords.every((record) => {
    const note = notes.get(record.uri)
    if (record.wikiRef !== wiki.uri || note?.wikiRef !== wiki.uri || !note.latestRevisionUri || note.damagedRevisions ||
      parseFrontmatter(note.content).frontmatter.status === 'draft') return false
    let revision = revisions.get(note.latestRevisionUri)
    for (let count = 0; revision && count < revisions.size; count++) {
      if (revision.noteRef !== record.uri) return false
      if (!revision.parentRevision || typeof revision.snapshot === 'string' || revision.diffFormat === 'full-text') return true
      revision = revisions.get(revision.parentRevision)
    }
    return false
  })
}

export async function putWiki(
  entry: PublicWikiCacheEntry,
  options?: { pinned?: boolean; access?: WikiAccess; pdsUrl?: string | null },
): Promise<void> {
  // Local edits, including unsynced queue contents, stay in the session.
  if (entry.sessionOnly || options?.access !== 'public') return
  await updateWiki(wikiStoreKey(entry.handle, entry.slug), (existing) => {
    if (existing && (existing.access !== 'public' || existing.wiki?.visibility !== 'public' ||
      existing.fetchedAt > entry.fetchedAt)) return
    if (!completePublicCopy(entry, existing)) return
    return {
      ...entry,
      notesWithContent: entry.notesWithContent.filter((note) => note.status !== 'deleted'),
      pinned: options.pinned ?? existing?.pinned ?? false,
      access: 'public',
      pdsUrl: options.pdsUrl ?? (existing?.did === entry.did ? existing.pdsUrl : null),
    }
  })
}

/** Only invalidate a confirmed public copy of this exact wiki. */
export async function withdrawPublicCopy(handle: string, slug: string, wikiUri: string): Promise<void> {
  await updateWiki(wikiStoreKey(handle, slug), (entry) =>
    entry?.access === 'public' && entry.wiki?.uri === wikiUri ? null : undefined)
}

/** A partial refresh must not replace the rest of a pinned wiki. */
export async function removeStoredNotes(
  handle: string, slug: string, wikiUri: string,
  hidden: (note: PublicWikiCacheEntry['noteRecords'][number]) => boolean,
): Promise<void> {
  await updateWiki(wikiStoreKey(handle, slug), (entry) => {
    if (!entry || entry.wiki?.uri !== wikiUri || entry.access !== 'public') return
    const removed = new Set(entry.noteRecords.filter(hidden).map((note) => note.uri))
    if (!removed.size) return
    return {
      ...entry,
      noteRecords: entry.noteRecords.filter((note) => !removed.has(note.uri)),
      notesWithContent: entry.notesWithContent.filter((note) => !removed.has(note.uri)),
      revisionRecords: entry.revisionRecords.filter((revision) => !removed.has(revision.noteRef)),
    }
  })
}

export async function listCached(): Promise<StoredWikiEntry[]> {
  try {
    const db = await getDb()
    return await db.getAll('wikis')
  } catch {
    return []
  }
}

export function setPinned(handle: string, slug: string, pinned: boolean, wikiUri?: string): Promise<boolean> {
  return updateWiki(wikiStoreKey(handle, slug), (entry) => {
    if (!entry || (wikiUri && entry.wiki?.uri !== wikiUri)) return
    return { ...entry, pinned }
  })
}

export async function isPinned(handle: string, slug: string, wikiUri?: string): Promise<boolean> {
  const entry = await getWiki(handle, slug, Infinity, true)
  return !!entry?.pinned && (!wikiUri || entry.wiki?.uri === wikiUri)
}

export async function deleteWiki(handle: string, slug: string): Promise<void> {
  try {
    const db = await getDb()
    await db.delete('wikis', wikiStoreKey(handle, slug))
  } catch {
    // ignore
  }
}

export async function putMediaBlob(url: string, blob: Blob): Promise<void> {
  try {
    const db = await getDb()
    await db.put('media', { url, blob, fetchedAt: Date.now() })
  } catch {
    // ignore
  }
}

export async function getMediaBlob(url: string): Promise<Blob | null> {
  try {
    const db = await getDb()
    const entry = await db.get('media', url)
    return entry?.blob ?? null
  } catch {
    return null
  }
}
