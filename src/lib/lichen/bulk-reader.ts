import type { LichenNoteRecord, LichenPolicyRecord, LichenRevisionRecord, LichenWikiRecord } from '@/types/lichen'
import { COLLECTIONS } from './collections'
import type { RecentChangeTeaser } from './recent-changes'
import { isWikiTrashed } from './wiki-trash'

export const BULK_READER_VERSION = 1
export const BULK_MAX_BYTES = 4 * 1024 * 1024
export const BULK_MAX_AGE = 30_000
export const BULK_MAX_NOTES = 5000

export interface BulkReaderSnapshot {
  version: typeof BULK_READER_VERSION
  handle: string
  wiki: LichenWikiRecord
  policies: LichenPolicyRecord[]
  notes: LichenNoteRecord[]
  revisions: LichenRevisionRecord[]
  indexedAt: number
  recentChanges: RecentChangeTeaser[]
}

export function bulkWikiIsPublic(wiki: LichenWikiRecord | null, did: string, slug: string): wiki is LichenWikiRecord {
  return wiki?.visibility === 'public' && wiki.ownerDid === did && wiki.slug === slug &&
    wiki.uri === `at://${did}/${COLLECTIONS.wiki}/${slug}` && !wiki.redirectSlug && !isWikiTrashed(wiki)
}

export function bulkReaderPath(handle: string, slug: string): string {
  return `wiki-bulk/v1/${encodeURIComponent(handle)}/${encodeURIComponent(slug)}.json`
}

export function matchesBulkReader(snapshot: BulkReaderSnapshot, handle: string, did: string, slug: string): boolean {
  if (snapshot?.version !== BULK_READER_VERSION || snapshot.handle !== handle ||
    !Number.isFinite(snapshot.indexedAt) || Math.abs(Date.now() - snapshot.indexedAt) > BULK_MAX_AGE ||
    !bulkWikiIsPublic(snapshot.wiki, did, slug) || !Array.isArray(snapshot.policies) ||
    !Array.isArray(snapshot.notes) || !Array.isArray(snapshot.revisions) ||
    !Array.isArray(snapshot.recentChanges) || snapshot.recentChanges.length > 4 ||
    snapshot.notes.length > BULK_MAX_NOTES || snapshot.notes.length !== snapshot.revisions.length) return false

  const wikiUri = snapshot.wiki.uri
  if (!snapshot.policies.every(policy => policy?.wikiRef === wikiUri)) return false
  const seen = new Set<string>()
  const complete = snapshot.notes.every((note, index) => {
    const rev = snapshot.revisions[index]
    if (!note || typeof note.uri !== 'string' || seen.has(note.uri) || note.wikiRef !== wikiUri ||
      typeof note.slug !== 'string' || typeof note.title !== 'string' ||
      !rev || typeof rev.uri !== 'string' || rev.noteRef !== note.uri || typeof rev.snapshot !== 'string' ||
      rev.status === 'deleted') return false
    seen.add(note.uri)
    return true
  })
  return complete && snapshot.recentChanges.every(change =>
    seen.has(change?.note?.uri) && typeof change.note.slug === 'string' &&
    typeof change.note.title === 'string' && typeof change.summary === 'string' &&
    typeof change.revision?.createdAt === 'string',
  )
}
