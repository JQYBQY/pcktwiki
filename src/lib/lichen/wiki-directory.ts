import { isDiscoverableWiki } from '@pocket-app/wiki'
import { searchLichenWikis } from '@pocket-app/wiki/discovery'
import { fetchWikiDirectorySnapshot } from './wiki-directory-snapshot'
import { listWikis } from '@/lib/atproto/lichen'
import { getRepoReadAgent, resolveDidDoc } from '@/lib/atproto/pds'
import { listReposByCollection } from '@/lib/atproto/relay'
import { WIKI_DIRECTORY_CONCURRENCY, WIKI_DIRECTORY_TTL_MS } from '@/lib/cache-constants'
import { runSettledWithConcurrency } from '@/lib/concurrency'
import { accentColorForSlug, listFeaturedWikiReferences } from '@/lib/lichen/featured-wiki-loader'
import { COLLECTIONS } from '@/lib/lichen/collections'
import type { LichenWikiRecord } from '@/types/lichen'

/**
 * Every public wiki on the network, as far as the relay knows about it. This is
 * deliberately metadata-only: names and descriptions are small enough to hold
 * for the whole network at once, where article bodies are not.
 */
export interface DirectoryWiki {
  did: string
  /** Handle when the DID document declares one, otherwise the DID itself. */
  handle: string
  slug: string
  name: string
  description: string
  /** Domain the wiki is published under — shown to distinguish same-named wikis. */
  pdsHost: string
  accentColor: string
  createdAt: string
  lastActivity?: string
  noteCount?: number
}

const STORAGE_KEY = 'pckt.wiki.wiki-directory'

interface StoredDirectory {
  wikis: DirectoryWiki[]
  fetchedAt: number
}

let memoryCache: StoredDirectory | null = null
let inflight: Promise<DirectoryWiki[]> | null = null

export function pdsHostFromHandle(handle: string): string {
  const labels = handle.split('.')
  // A two-label handle is already its own domain — dropping the first label
  // would leave a bare TLD ("j3s.sh" shown as "sh"). Longer handles are a
  // subdomain of the host that issued them, which is the part worth showing.
  if (labels.length <= 2) return handle
  return labels.slice(1).join('.')
}

export function directoryKey(handle: string, slug: string): string {
  return `${handle.toLowerCase()}:${slug}`
}

export async function loadIndexedLichenWikis(query?: string, signal?: AbortSignal): Promise<DirectoryWiki[]> {
  return indexedDirectoryRows((await searchLichenWikis({ query, signal })).wikis)
}

export async function loadIndexedDirectory(): Promise<DirectoryWiki[]> {
  const rows: DirectoryWiki[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await searchLichenWikis({ cursor })
    rows.push(...indexedDirectoryRows(page.wikis))
    cursor = page.cursor
    if (!cursor) return rows
    if (seen.has(cursor) || seen.size >= 199) throw new Error('Incomplete Lichen directory pagination.')
    seen.add(cursor)
  } while (true)
}

function indexedDirectoryRows(wikis: Awaited<ReturnType<typeof searchLichenWikis>>['wikis']): DirectoryWiki[] {
  return wikis.map((wiki) => {
    const handle = wiki.ownerHandle && /^[a-z0-9.-]+$/i.test(wiki.ownerHandle) ? wiki.ownerHandle : wiki.did
    return {
      did: wiki.did, handle, slug: wiki.slug, name: wiki.name, description: wiki.description,
      pdsHost: pdsHostFromHandle(handle),
      accentColor: accentColorForSlug(wiki.slug),
      createdAt: '',
      lastActivity: wiki.updatedAt,
      noteCount: wiki.noteCount,
    }
  })
}

export function mergeWikiDiscoveries(indexed: DirectoryWiki[], direct: DirectoryWiki[]): DirectoryWiki[] {
  const matches = new Map(indexed.map((wiki) => [directoryKey(wiki.did, wiki.slug), wiki]))
  const handles = new Map(indexed.map((wiki) => [directoryKey(wiki.handle, wiki.slug), wiki]))
  for (const wiki of direct) {
    const match = matches.get(directoryKey(wiki.did, wiki.slug)) ?? handles.get(directoryKey(wiki.handle, wiki.slug))
    if (match && !wiki.did) continue
    if (match) matches.delete(directoryKey(match.did, match.slug))
    matches.set(directoryKey(wiki.did || wiki.handle, wiki.slug), {
      ...wiki, lastActivity: match?.lastActivity ?? wiki.lastActivity, noteCount: match?.noteCount ?? wiki.noteCount,
    })
  }
  return [...matches.values()]
}

function readStored(): StoredDirectory | null {
  if (memoryCache) return memoryCache
  if (typeof localStorage === 'undefined') return null

  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as StoredDirectory
    if (!Array.isArray(parsed?.wikis) || typeof parsed.fetchedAt !== 'number') return null
    memoryCache = parsed
    return parsed
  } catch {
    return null
  }
}

function writeStored(wikis: DirectoryWiki[]): void {
  const entry: StoredDirectory = { wikis, fetchedAt: Date.now() }
  memoryCache = entry

  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(entry))
  } catch {
    // localStorage full or unavailable — the memory cache still serves this session.
  }
}

function toDirectoryWiki(wiki: LichenWikiRecord, did: string, handle: string): DirectoryWiki {
  return {
    did,
    handle,
    slug: wiki.slug,
    name: wiki.name,
    description: wiki.description ?? '',
    pdsHost: pdsHostFromHandle(handle),
    accentColor: wiki.accentColor ?? accentColorForSlug(wiki.slug),
    createdAt: wiki.createdAt,
  }
}

async function loadRepoWikis(did: string): Promise<DirectoryWiki[]> {
  const { handle } = await resolveDidDoc(did)
  const agent = await getRepoReadAgent(did)
  const wikis = await listWikis(agent, did)

  return wikis.filter(isDiscoverableWiki).map((wiki) => toDirectoryWiki(wiki, did, handle ?? did))
}

/**
 * Featured entries are merged in by handle rather than crawled, so a wiki stays
 * findable even if its PDS is not federated with the relay we query.
 */
function mergeFeaturedPlaceholders(wikis: DirectoryWiki[]): DirectoryWiki[] {
  const byKey = new Map(wikis.map((wiki) => [directoryKey(wiki.handle, wiki.slug), wiki]))

  for (const ref of listFeaturedWikiReferences()) {
    const key = directoryKey(ref.handle, ref.slug)
    if (byKey.has(key)) continue

    byKey.set(key, {
      did: '',
      handle: ref.handle,
      slug: ref.slug,
      name: ref.slug,
      description: '',
      pdsHost: pdsHostFromHandle(ref.handle),
      accentColor: accentColorForSlug(ref.slug),
      createdAt: '',
    })
  }

  return [...byKey.values()]
}

export function getCachedWikiDirectory(): DirectoryWiki[] | null {
  const stored = readStored()
  if (!stored) return null
  if (Date.now() - stored.fetchedAt > WIKI_DIRECTORY_TTL_MS) return null
  return stored.wikis
}

export async function crawlWikiDirectory(additionalDids: string[] = []) {
  const dids = [...new Set([...(await listReposByCollection(COLLECTIONS.wiki)), ...additionalDids])]
  const results = await runSettledWithConcurrency(dids, WIKI_DIRECTORY_CONCURRENCY, loadRepoWikis)
  const wikis = results.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
  const failedRepos = dids.filter((_, index) => results[index].status === 'rejected')
  return { wikis, failedRepos, repoCount: dids.length }
}

/** Search may use a fresh published directory, without resetting the live cache's age. */
export async function loadSearchDirectory(): Promise<DirectoryWiki[]> {
  if (!inflight && !getCachedWikiDirectory()) {
    const snapshot = await fetchWikiDirectorySnapshot()
    // A manual refresh may have started or finished while the snapshot loaded.
    if (snapshot && !inflight && !getCachedWikiDirectory()) {
      const age = Date.now() - Date.parse(snapshot.generatedAt)
      if (age >= 0 && age < WIKI_DIRECTORY_TTL_MS) return mergeFeaturedPlaceholders(snapshot.wikis)
    }
  }
  return inflight ?? loadWikiDirectory()
}

export async function loadWikiDirectory(options?: { force?: boolean }): Promise<DirectoryWiki[]> {
  if (!options?.force) {
    const cached = getCachedWikiDirectory()
    if (cached) return cached
    if (inflight) return inflight
  }

  const run: Promise<DirectoryWiki[]> = crawlWikiDirectory().then(({ wikis, failedRepos, repoCount }) => {
    if (repoCount && failedRepos.length === repoCount) throw new Error('Could not reach the wiki repositories.')
    const merged = mergeFeaturedPlaceholders(wikis)
    if (inflight === run) writeStored(merged)
    return merged
  }).catch((err) => {
    // All callers sharing the crawl should also share its offline fallback.
    const stale = readStored()
    if (stale?.wikis.length) return stale.wikis
    throw err
  }).finally(() => {
    if (inflight === run) inflight = null
  })
  inflight = run
  return run
}

// ---------------------------------------------------------------------------
// Live stats — article counts and last activity per owner DID, powering the
// directory's live cards. One pass per owner (not per wiki), cached an hour.
// ---------------------------------------------------------------------------

export interface DirectoryStats {
  notes: number
  lastActivity: string | null
}

const STATS_KEY = 'pckt.wiki.wiki-directory-stats'
const STATS_TTL_MS = 60 * 60 * 1000

let statsMemory: { values: Record<string, DirectoryStats>; fetchedAt: Record<string, number> } | null =
  null

function readStats() {
  if (statsMemory) return statsMemory
  if (typeof localStorage === 'undefined') {
    statsMemory = { values: {}, fetchedAt: {} }
    return statsMemory
  }
  try {
    statsMemory = {
      values: JSON.parse(localStorage.getItem(STATS_KEY) ?? '{}'),
      fetchedAt: JSON.parse(localStorage.getItem(`${STATS_KEY}.at`) ?? '{}'),
    }
  } catch {
    statsMemory = { values: {}, fetchedAt: {} }
  }
  return statsMemory
}

function writeStats(entry: { values: Record<string, DirectoryStats>; fetchedAt: Record<string, number> }) {
  statsMemory = entry
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(entry.values))
    localStorage.setItem(`${STATS_KEY}.at`, JSON.stringify(entry.fetchedAt))
  } catch {
    // quota — the memory cache still serves this session
  }
}

async function loadRepoStats(did: string): Promise<DirectoryStats> {
  const agent = await getRepoReadAgent(did)
  const { listNotes } = await import('@/lib/atproto/lichen')
  const notes = await listNotes(agent, did)
  let lastActivity: string | null = null
  try {
    // The default descending TID order puts the latest revision first.
    const response = await agent.com.atproto.repo.listRecords({
      repo: did,
      collection: COLLECTIONS.noteRevision,
      limit: 1,
    })
    const newest = response.data.records[0]
    if (newest) lastActivity = String((newest.value as Record<string, unknown>).createdAt ?? '')
  } catch {
    // no revisions reachable — activity stays null
  }
  return { notes: notes.length, lastActivity }
}

/** Article counts + last activity for each owner DID, cached for an hour. */
export async function loadDirectoryStats(
  dids: string[],
): Promise<Record<string, DirectoryStats>> {
  const entry = readStats()
  const stale = dids.filter((did) => Date.now() - (entry.fetchedAt[did] ?? 0) > STATS_TTL_MS)

  if (stale.length) {
    const results = await runSettledWithConcurrency(stale, WIKI_DIRECTORY_CONCURRENCY, (did) =>
      loadRepoStats(did),
    )
    results.forEach((result, index) => {
      if (result.status === 'fulfilled') entry.values[stale[index]] = result.value
      entry.fetchedAt[stale[index]] = Date.now()
    })
    writeStats(entry)
  }

  const out: Record<string, DirectoryStats> = {}
  for (const did of dids) out[did] = entry.values[did] ?? { notes: 0, lastActivity: null }
  return out
}
