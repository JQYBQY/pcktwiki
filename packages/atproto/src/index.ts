import type { Agent } from '@atproto/api'

export { createPublicReadCache, fetchPublicQuery } from './public-queries.js'

export interface AtRecordRef {
  did: string
  collection: string
  rkey: string
}

export interface AtRecordLocation {
  authority: string
  collection: string
  rkey: string
}

const didPattern = /^did:[a-z]+:[A-Za-z0-9._:%-]+$/
const handlePattern = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])?$/i

export function parseAtRecordLocation(uri: string): AtRecordLocation | null {
  const match = /^at:\/\/([^/?#]+)\/([a-zA-Z][a-zA-Z0-9.-]*\.[a-zA-Z0-9-]+)\/([A-Za-z0-9_~.:-]{1,512})$/.exec(uri)
  if (!match || match[3] === '.' || match[3] === '..') return null
  const [, authority, collection, rkey] = match
  if (didPattern.test(authority)) return { authority, collection, rkey }
  if (authority.length > 253 || !handlePattern.test(authority)) return null
  return { authority: authority.toLowerCase(), collection, rkey }
}

/** Parse a record URI with a DID authority, without percent-decoding record keys. */
export function parseAtRecordUri(uri: string): AtRecordRef | null {
  const location = parseAtRecordLocation(uri)
  if (!location?.authority.startsWith('did:')) return null
  return { did: location.authority, collection: location.collection, rkey: location.rkey }
}

export type RepoReadAgent = Pick<Agent, 'com'>

export interface RepoReader {
  com: { atproto: { repo: Pick<Agent['com']['atproto']['repo'], 'listRecords' | 'getRecord'> } }
}

export interface RepoRecord {
  uri: string
  cid: string
  value: unknown
}

export async function* repoRecordPages(
  agent: RepoReader,
  did: string,
  collection: string,
  limit = 100,
  options: {
    maxPages?: number
    requireComplete?: boolean
    isCurrent?: () => boolean
    resume?: { cursor: string; seen: ReadonlySet<string> }
  } = {},
): AsyncGenerator<RepoRecord[]> {
  let cursor = options.resume?.cursor
  const seen = new Set(options.resume?.seen)
  for (let page = 0; page < (options.maxPages ?? Infinity); page++) {
    if (options.isCurrent && !options.isCurrent()) throw new DOMException('Read cancelled', 'AbortError')
    const { data } = await agent.com.atproto.repo.listRecords({ repo: did, collection, limit, cursor })
    yield data.records
    cursor = data.cursor
    if (!cursor) return
    if (seen.has(cursor)) {
      if (options.requireComplete) throw new Error('Repeated cursor for ' + collection)
      return
    }
    seen.add(cursor)
  }
}

export async function* repoRecords(...args: Parameters<typeof repoRecordPages>): AsyncGenerator<RepoRecord> {
  for await (const page of repoRecordPages(...args)) yield* page
}

export function httpsUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null
  } catch {
    return null
  }
}
