import type { RepoReader } from '@pocket-app/atproto'
import { isDiscoverableWiki } from '@pocket-app/wiki'
import { createPublicReadCache } from '@pocket-app/atproto'
import { withdrawPublicCopy } from '@/lib/offline/wiki-store'
import { listPolicies } from '@/lib/atproto/collab'
import { getWikiBySlug, listNotes, listRevisions } from '@/lib/atproto/lichen'
import { resolveHandleToDid, getReadAgentForRepo } from '@/lib/atproto/auth'
import { buildNoteContents, attachContentToNotes } from '@/lib/lichen/revisions'
import {
  getPublicWikiCache,
  peekWikiCache,
  withoutArchived,
  loadPublicWikiCache,
  setPublicWikiCache,
  type PublicWikiCacheEntry,
} from '@/lib/lichen/wiki-cache'
import { assetUrl } from '@/lib/base-url'
import { isOnline } from '@/lib/offline-queue'
import { mergeLichenAppViewNotes } from '@/lib/lichen/appview-notes'
import type { LichenNoteWithContent } from '@/types/lichen'

export type { PublicWikiCacheEntry }

async function loadMirrorFallback(handle: string, slug: string): Promise<PublicWikiCacheEntry | null> {
  try {
    const previous = peekWikiCache(handle, slug)
    if (previous !== undefined && (!previous?.wiki || previous.sessionOnly || !isDiscoverableWiki(previous.wiki))) return null
    const normalized = handle.replace(/^@/, '').toLowerCase()
    const response = await fetch(
      assetUrl(`mirrors/${encodeURIComponent(normalized)}/${encodeURIComponent(slug)}.json`),
    )
    if (!response.ok) return null
    const entry = (await response.json()) as PublicWikiCacheEntry
    if (peekWikiCache(handle, slug) !== previous || (previous && previous.did !== entry?.did)) return null
    if (!entry?.wiki || !isDiscoverableWiki(entry.wiki) || entry.handle !== normalized ||
      entry.slug !== slug || entry.wiki.slug !== slug || entry.wiki.ownerDid !== entry.did ||
      entry.wiki.uri !== 'at://' + entry.did + '/wiki.lichen.wiki/' + slug) return null
    setPublicWikiCache(entry, { access: 'public' })
    return entry
  } catch {
    return null
  }
}

// Share only overlapping reads. The wiki cache owns freshness and invalidation.
const pendingPublicWikis = createPublicReadCache<string, PublicWikiCacheEntry>(0, 0)

// Lists span the whole account. Evict each as soon as it settles so a slow
// revision scan cannot extend the lifetime of a completed archive policy.
function shareList<T>(read: (agent: RepoReader, did: string) => Promise<T>) {
  const pending = createPublicReadCache<string, T>(0, 0)
  return (agent: RepoReader, did: string, share: boolean) =>
    share ? pending(did, () => read(agent, did)) : read(agent, did)
}

const readNotes = shareList(listNotes)
const readRevisions = shareList(listRevisions)
const readPolicies = shareList(listPolicies)

export async function loadPublicWikiData(
  handle: string,
  slug: string,
  options?: { force?: boolean; includeAppView?: boolean },
): Promise<PublicWikiCacheEntry> {
  if (!options?.force) {
    const cached = getPublicWikiCache(handle, slug)
    if (cached) return cached
  }

  if (!isOnline()) {
    const stale = await loadPublicWikiCache(handle, slug, { allowStale: true })
    if (stale?.wiki) return stale
    const mirror = await loadMirrorFallback(handle, slug)
    if (mirror) return mirror
    throw new Error('Wiki is not available offline')
  }

  if (options?.force || options?.includeAppView) {
    return fetchPublicWiki(handle, slug, options.includeAppView)
  }
  return pendingPublicWikis(JSON.stringify([handle, slug]), () => fetchPublicWiki(handle, slug, false, true))
}

async function fetchPublicWiki(handle: string, slug: string, includeAppView = false, share = false): Promise<PublicWikiCacheEntry> {
  const previous = peekWikiCache(handle, slug)
  try {
    const did = await resolveHandleToDid(handle)
    const agent = await getReadAgentForRepo(did)
    const wiki = await getWikiBySlug(agent, did, slug)

    if (!wiki || wiki.visibility !== 'public' || wiki.deletedAt || wiki.redirectSlug) {
      const unavailable = {
        handle,
        slug,
        did,
        wiki: null,
        noteRecords: [],
        revisionRecords: [],
        notesWithContent: [],
        fetchedAt: Date.now(),
      }
      // A failed metadata request also returns null. Only act on a positive withdrawal.
      if (wiki && peekWikiCache(handle, slug) === previous) {
        if (!previous || (previous.wiki?.uri === wiki.uri && previous.wiki.visibility === 'public' && !previous.sessionOnly)) {
          setPublicWikiCache(unavailable)
        }
        await withdrawPublicCopy(handle, slug, wiki.uri)
      }
      return unavailable
    }

    const [allNotes, allRevisions, policies] = await Promise.all([
      readNotes(agent, did, share),
      readRevisions(agent, did, share),
      readPolicies(agent, did, share),
    ])

    const wikiNotes = allNotes.filter((note) => note.wikiRef === wiki.uri)
    const noteUris = new Set(wikiNotes.map((note) => note.uri))
    const wikiRevisions = allRevisions.filter((revision) => noteUris.has(revision.noteRef))
    const view = includeAppView
      ? await mergeLichenAppViewNotes(wiki, wikiNotes, wikiRevisions)
      : { noteRecords: wikiNotes, revisionRecords: wikiRevisions }
    const contents = buildNoteContents(view.revisionRecords)
    const notesWithContent = attachContentToNotes(view.noteRecords, contents).filter((note) => note.status !== 'deleted')

    // A foreground edit or visibility change wins over an earlier prefetch.
    const current = peekWikiCache(handle, slug)
    if (current !== previous) {
      if (!current || current.sessionOnly || current.wiki?.uri !== wiki.uri ||
        current.wiki.visibility !== 'public' || current.wiki.deletedAt || current.wiki.redirectSlug) {
        throw new Error('Wiki cache cleared during fetch')
      }
      if (share) return current
      // A forced/AppView caller still needs its own result, including contributors.
    }
    const policy = policies.find((item) => item.wikiRef === wiki.uri)
    const entry = withoutArchived({
      handle,
      slug,
      did,
      wiki,
      noteRecords: view.noteRecords,
      revisionRecords: view.revisionRecords,
      notesWithContent,
      fetchedAt: Date.now(),
    }, policy?.archivedSlugs, current === previous)

    if (current === previous) setPublicWikiCache(entry, { access: 'public' })
    return entry
  } catch (err) {
    if (peekWikiCache(handle, slug) !== previous) throw err
    const stale = await loadPublicWikiCache(handle, slug, { allowStale: true })
    if (stale?.wiki) return stale
    const mirror = await loadMirrorFallback(handle, slug)
    if (mirror) return mirror
    throw err
  }
}

export function wikiNotesFromCache(entry: PublicWikiCacheEntry): LichenNoteWithContent[] {
  return entry.notesWithContent
}
