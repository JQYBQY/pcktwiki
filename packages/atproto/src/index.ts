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

export interface RepoRecord {
  uri: string
  cid: string
  value: unknown
}

export async function* repoRecords(
  agent: RepoReadAgent,
  did: string,
  collection: string,
  limit = 100,
): AsyncGenerator<RepoRecord> {
  let cursor: string | undefined
  const seen = new Set<string>()
  do {
    const { data } = await agent.com.atproto.repo.listRecords({ repo: did, collection, limit, cursor })
    yield* data.records
    cursor = data.cursor
    if (!cursor || seen.has(cursor)) return
    seen.add(cursor)
  } while (cursor)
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
