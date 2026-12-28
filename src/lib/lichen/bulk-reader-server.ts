import { fetchPublicQuery, parseAtRecordUri, type RepoReader } from '@pocket-app/atproto'
import { listLichenNoteHeads, readLichenNote } from '@pocket-app/wiki/discovery'
import { boundedAtprotoFetch } from '@/lib/atproto/bounded-fetch'
import { listPolicies } from '@/lib/atproto/collab'
import { getWikiBySlug, listNotes, listRevisions } from '@/lib/atproto/lichen'
import { publicReadAgent } from '@/lib/atproto/public-agent'
import type { LichenNoteRecord, LichenNoteWithContent, LichenRevisionRecord } from '@/types/lichen'
import { mergeLichenAppViewNotes } from './appview-notes'
import {
  BULK_MAX_AGE, BULK_MAX_BYTES, BULK_MAX_NOTES, BULK_READER_VERSION, bulkReaderPath,
  bulkWikiIsPublic, type BulkReaderSnapshot,
} from './bulk-reader'
import { COLLECTIONS } from './collections'
import { listRecentChanges } from './recent-changes'
import { isDraftArticle } from './frontmatter'
import { attachContentToNotes, buildNoteContents } from './revisions'

export interface BulkWikiTarget {
  handle: string
  did: string
  slug: string
  /** Origins pinned by the operator for the owner and any permitted contributors. */
  repos: Record<string, string>
}

const appView = 'https://lichen.wiki'
const refreshAfter = 15_000
const retryAfter = 5_000
const maxParallelRefreshes = 2

export function createBulkReader(targets: BulkWikiTarget[], fetcher = fetchPublicQuery) {
  if (!Array.isArray(targets) || targets.length > 32) throw new Error('Expected at most 32 bulk reader targets')
  const transport: typeof fetch = async (input, options) => {
    const budget = AbortSignal.timeout(5000)
    const response = await fetcher(input, {
      ...options,
      redirect: 'error',
      cache: 'no-store',
      credentials: 'omit',
      signal: options?.signal ? AbortSignal.any([budget, options.signal]) : budget,
    })
    const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
    if (response.body && mime !== 'application/json' && !mime?.endsWith('+json')) {
      void response.body.cancel().catch(() => {})
      throw new Error('Bulk sources must return JSON')
    }
    return response
  }
  const request = boundedAtprotoFetch(transport)

  let refreshing = 0
  function setup(target: BulkWikiTarget) {
    const { handle, did, slug, repos } = target
    const uri = `at://${did}/${COLLECTIONS.wiki}/${slug}`
    if (!/^[a-z0-9.-]{1,253}$/.test(handle) || parseAtRecordUri(uri)?.rkey !== slug ||
      !repos || !Object.hasOwn(repos, did) || Object.keys(repos).length > 16) {
      throw new Error('Invalid bulk reader target')
    }
    const origins = new Map(Object.entries(repos).map(([repoDid, value]) => {
      const service = new URL(value)
      if (service.protocol !== 'https:' || service.origin !== value) throw new Error('Expected a configured HTTPS PDS origin')
      return [repoDid, service.origin]
    }))

    async function repo(repoDid: string, fetchRepo = request): Promise<RepoReader> {
      const origin = origins.get(repoDid)
      if (!origin) throw new Error('Contributor PDS is outside the bulk reader configuration')
      return publicReadAgent(origin, fetchRepo)
    }
    async function repoCommit(repoDid: string) {
      const origin = origins.get(repoDid)
      if (!origin) throw new Error('Unconfigured PDS')
      const url = new URL('/xrpc/com.atproto.sync.getLatestCommit', origin)
      url.searchParams.set('did', repoDid)
      // This implementation only indexes PLC identities. Resolve documents
      // via the fixed directory and compare against operator-pinned origins.
      if (!/^did:plc:[a-z2-7]{24}$/.test(repoDid)) throw new Error('Unsupported bulk reader DID')
      const [response, documentResponse] = await Promise.all([
        request(url),
        request(new URL(encodeURIComponent(repoDid), 'https://plc.directory')),
      ])
      if (!documentResponse.ok) throw new Error('Cannot confirm the authoritative PDS')
      const document = await documentResponse.json() as {
        id?: string
        service?: Array<{ id?: string; serviceEndpoint?: string }>
        alsoKnownAs?: string[]
      }
      const pds = document?.service?.find(service =>
        service?.id === '#atproto_pds' || service?.id === repoDid + '#atproto_pds',
      )
      if (document?.id !== repoDid || pds?.serviceEndpoint?.replace(/\/$/, '') !== origin ||
        (repoDid === did && !document.alsoKnownAs?.includes('at://' + handle))) {
        throw new Error('Repository identity or hosting changed')
      }
      if (!response.ok) throw new Error('Cannot confirm the repository head')
      const { cid, rev } = await response.json()
      if (typeof cid !== 'string' || !/^b[a-z2-7]{20,120}$/.test(cid) || !/^[2-7a-z]{13}$/.test(rev)) {
        throw new Error('Invalid repository head')
      }
      return cid
    }

    async function stamp(contributors: readonly string[]) {
      const url = new URL('/xrpc/wiki.lichen.getWiki', appView)
      url.searchParams.set('uri', uri)
      const [indexed, ...commits] = await Promise.all([
        request(url).then(async response => {
          if (!response.ok) throw new Error('Cannot confirm the Lichen wiki')
          const row = await response.json()
          if (row?.uri !== uri || row.did !== did || row.slug !== slug ||
            typeof row.updatedAt !== 'string' || !Number.isFinite(Date.parse(row.updatedAt)) ||
            !Number.isInteger(row.noteCount) || row.noteCount < 0 || row.noteCount > BULK_MAX_NOTES) {
            throw new Error('Invalid Lichen wiki state')
          }
          return [row.updatedAt, row.noteCount] as const
        }),
        repoCommit(did),
        ...contributors.map(repoCommit),
      ])
      const [owner, ...writers] = commits
      return { owner, updatedAt: indexed[0], noteCount: indexed[1], writers }
    }

    let cached: { snapshot: BulkReaderSnapshot; fingerprint: string; contributors: string[] } | undefined
    let pending: Promise<void> | undefined
    let retryAt = 0
    let checking: { copy: NonNullable<typeof cached>; result: Promise<boolean> } | undefined

    function confirm(copy: NonNullable<typeof cached>) {
      if (checking?.copy === copy) return checking.result
      const result = stamp(copy.contributors)
        .then(current => JSON.stringify(current) === copy.fingerprint)
        .catch(() => false)
      checking = { copy, result }
      void result.then(() => { if (checking?.result === result) checking = undefined })
      return result
    }

    async function refresh() {
      const started = Date.now()
      const deadline = AbortSignal.timeout(12_000)
      let bytes = 0
      let calls = 0
      const indexRequest = boundedAtprotoFetch(async (input, options) => {
        if (++calls > 240) throw new Error('Index read request limit exceeded')
        return transport(input, {
          ...options,
          signal: options?.signal ? AbortSignal.any([deadline, options.signal]) : deadline,
        })
      }, count => {
        bytes += count
        if (bytes > 24 * 1024 * 1024) throw new Error('Index read byte limit exceeded')
      })
      const agent = await repo(did, indexRequest)
      const before = await stamp([])
      const [wiki, allPolicies, notes, revisions, heads] = await Promise.all([
        getWikiBySlug(agent, did, slug, true),
        listPolicies(agent, did),
        listNotes(agent, did, () => !deadline.aborted),
        listRevisions(agent, did, () => !deadline.aborted),
        listLichenNoteHeads(uri, deadline, () => !deadline.aborted, indexRequest),
      ])
      if (!bulkWikiIsPublic(wiki, did, slug) || deadline.aborted) throw new Error('Bulk wiki is unavailable')
      const policies = allPolicies.filter(policy => policy.wikiRef === uri)
      const archived = new Set(policies.flatMap(policy => policy.archivedSlugs ?? []))
      const ownNotes = notes.filter(note => note.wikiRef === uri)
      const noteUris = new Set(ownNotes.map(note => note.uri))
      if (heads.length > BULK_MAX_NOTES || ownNotes.length > BULK_MAX_NOTES) throw new Error('Wiki exceeds the bulk reader budget')
      const contributorDids = new Set<string>()
      const indexedNotes = new Set<string>()
      let indexedLiveCount = 0
      for (const head of heads) {
        const noteRef = parseAtRecordUri(head?.uri ?? '')
        const revisionRef = parseAtRecordUri(head?.latestRevisionUri ?? '')
        if (noteRef?.collection !== COLLECTIONS.note || revisionRef?.collection !== COLLECTIONS.noteRevision ||
          indexedNotes.has(head.uri)) {
          throw new Error('Invalid Lichen note head')
        }
        indexedNotes.add(head.uri)
        if (head.status !== 'deleted') indexedLiveCount++
        if (noteRef.did !== did) contributorDids.add(noteRef.did)
        if (revisionRef.did !== did) contributorDids.add(revisionRef.did)
      }
      if (indexedLiveCount !== before.noteCount) throw new Error('Incomplete Lichen note listing')
      const contributors = [...contributorDids].sort()
      const beforeMerge = contributors.length ? await stamp(contributors) : before
      if (beforeMerge.owner !== before.owner || beforeMerge.noteCount !== before.noteCount ||
        beforeMerge.updatedAt !== before.updatedAt) {
        throw new Error('Wiki changed during indexing')
      }
      const fingerprint = JSON.stringify(beforeMerge)

      const view = await mergeLichenAppViewNotes(wiki, ownNotes, revisions.filter(rev => noteUris.has(rev.noteRef)), heads,
        () => !deadline.aborted, {
          repo: contributor => repo(contributor, indexRequest),
          indexed: (note, signal) => readLichenNote(note, signal, indexRequest),
        })
      const contents = 'content' in view && view.content instanceof Map
        ? view.content : buildNoteContents(view.revisionRecords)
      if (deadline.aborted || !heads.every(head => {
        const row = contents.get(head.uri)
        return row?.latestRevisionUri === head.latestRevisionUri &&
          (row.status ?? 'live') === (head.status ?? 'live') && !row.damaged.length
      })) throw new Error('Could not confirm all Lichen note heads')

      const current = attachContentToNotes(view.noteRecords, contents)
      const newest = new Map(view.revisionRecords.map(revision => [revision.uri, revision]))
      const live: LichenNoteWithContent[] = []
      const noteRecords: LichenNoteRecord[] = []
      const revisionRecords: LichenRevisionRecord[] = []
      for (const note of current) {
        if (archived.has(note.slug) || note.status === 'deleted' || isDraftArticle(note.content)) continue
        const head = note.latestRevisionUri && newest.get(note.latestRevisionUri)
        if (!head || note.damagedRevisions) throw new Error('Could not replay a live article')
        const { content, latestRevisionUri: _revision, damagedRevisions: _damaged, damagedRevisionUris: _uris, ...record } = note
        live.push(note)
        noteRecords.push(record)
        revisionRecords.push({ ...head, diff: '', snapshot: content })
      }
      if (noteRecords.length > BULK_MAX_NOTES || JSON.stringify(await stamp(contributors)) !== fingerprint || deadline.aborted) {
        throw new Error('Wiki changed during indexing or exceeded its size limit')
      }
      const snapshot: BulkReaderSnapshot = {
        version: BULK_READER_VERSION, handle, wiki, policies, notes: noteRecords,
        revisions: revisionRecords, indexedAt: started,
        recentChanges: listRecentChanges(view.revisionRecords, live, 4).map(change => ({
          note: { uri: change.note.uri, slug: change.note.slug, title: change.note.title },
          revision: { createdAt: change.revision.createdAt }, action: change.action, summary: change.summary,
        })),
      }
      if (new TextEncoder().encode(JSON.stringify(snapshot)).byteLength > BULK_MAX_BYTES) {
        throw new Error('Bulk response exceeds its size limit')
      }
      cached = { snapshot, fingerprint, contributors }
    }

    function queueRefresh() {
      if (pending || refreshing >= maxParallelRefreshes || Date.now() < retryAt) return pending
      refreshing++
      pending = refresh().catch(() => { retryAt = Date.now() + retryAfter }).finally(() => {
        refreshing--
        pending = undefined
      })
      return pending
    }

    return {
      warm: queueRefresh,
      async read() {
        const copy = cached
        if (copy && Date.now() - copy.snapshot.indexedAt < BULK_MAX_AGE) {
          if (await confirm(copy) && Date.now() - copy.snapshot.indexedAt < BULK_MAX_AGE) {
            if (Date.now() - copy.snapshot.indexedAt >= refreshAfter) void queueRefresh()
            return copy.snapshot
          }
        }
        void queueRefresh()
        return null
      },
    }
  }

  const entries = new Map(targets.map(target => [bulkReaderPath(target.handle, target.slug), setup(target)]))
  if (entries.size !== targets.length) throw new Error('Duplicate bulk reader target')
  return {
    lookup(path: string) { return entries.get(path) },
    async warm() {
      // Bound upstream work even when a site preloads several wikis.
      for (const entry of entries.values()) await entry.warm()
    },
  }
}
