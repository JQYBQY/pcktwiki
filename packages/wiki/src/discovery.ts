import { fetchPublicQuery } from '@pocket-app/atproto'
import { LICHEN_COLLECTIONS } from './index.js'

export interface LichenDirectoryEntry {
  uri: string
  did: string
  ownerHandle?: string
  slug: string
  name: string
  description: string
  language: string
  noteCount: number
  updatedAt: string
}

export interface LichenNoteHead {
  uri: string
  slug: string
  title: string
  latestRevisionUri: string
  updatedAt: string
  status?: 'live' | 'deleted'
}

export async function listLichenNoteHeads(
  wiki: string,
  signal?: AbortSignal,
  isCurrent: () => boolean = () => true,
  request = fetchPublicQuery,
): Promise<LichenNoteHead[]> {
  const url = new URL('https://lichen.wiki/xrpc/wiki.lichen.listNotes')
  url.searchParams.set('wiki', wiki)
  url.searchParams.set('limit', '100')
  url.searchParams.set('includeDeleted', 'true')
  const seen = new Set<string>()
  const rows: LichenNoteHead[] = []
  do {
    if (!isCurrent()) return []
    const response = await request(url, { signal })
    if (!response.ok) throw new Error(`Lichen note listing failed (${response.status}).`)
    const body = await response.json() as { notes: LichenNoteHead[]; cursor?: string }
    rows.push(...body.notes)
    if (!body.cursor) return rows
    if (seen.has(body.cursor)) throw new Error('Lichen repeated a note cursor')
    seen.add(body.cursor)
    url.searchParams.set('cursor', body.cursor)
  } while (true)
}

export async function readLichenNote(uri: string, signal?: AbortSignal, request = fetchPublicQuery): Promise<LichenNoteHead & { wiki: string; content: string }> {
  const url = new URL('https://lichen.wiki/xrpc/wiki.lichen.getNote')
  url.searchParams.set('uri', uri)
  const response = await request(url, { signal })
  if (!response.ok) throw new Error(`Lichen note lookup failed (${response.status}).`)
  return response.json()
}

export async function searchLichenWikis(options: { query?: string; cursor?: string; signal?: AbortSignal } = {}) {
  const url = new URL('https://lichen.wiki/xrpc/wiki.lichen.searchWikis')
  url.searchParams.set('limit', '100')
  if (options.query) url.searchParams.set('q', Array.from(options.query.trim()).slice(0, 100).join(''))
  if (options.cursor) url.searchParams.set('cursor', options.cursor)
  const response = await fetchPublicQuery(url, { signal: options.signal ?? AbortSignal.timeout(8000) })
  if (!response.ok) throw new Error(`Lichen search failed (${response.status}).`)
  const body = await response.json() as { wikis?: LichenDirectoryEntry[]; cursor?: string }
  const wikis = Array.isArray(body.wikis) ? body.wikis.filter((wiki) =>
    typeof wiki.did === 'string' && /^did:[a-z]+:[A-Za-z0-9._:%-]+$/.test(wiki.did) &&
    typeof wiki.slug === 'string' && /^[a-z0-9_~.:-]{1,512}$/i.test(wiki.slug) &&
    wiki.uri === `at://${wiki.did}/${LICHEN_COLLECTIONS.wiki}/${wiki.slug}` &&
    typeof wiki.name === 'string' && typeof wiki.description === 'string' &&
    typeof wiki.updatedAt === 'string' && Number.isFinite(wiki.noteCount),
  ) : []
  return { wikis, cursor: body.cursor }
}
