import { createPublicReadCache, fetchPublicQuery } from '@pocket-app/atproto'
import { toUserFacingNetworkError } from '@/lib/http-retry'

export const CONSTELLATION_BASE_URL = 'https://constellation.microcosm.blue'
export const CONSTELLATION_USER_AGENT = 'pckt.wiki (https://pckt.wiki)'

const CACHE_TTL_MS = 5 * 60 * 1000
const linksAll = createPublicReadCache<string, ConstellationLinksAllResponse>(CACHE_TTL_MS)
const backlinks = createPublicReadCache<string, ConstellationBacklinksResponse>(CACHE_TTL_MS)

export interface ConstellationLinkingRecord {
  did: string
  collection: string
  rkey: string
}

export interface ConstellationBacklinksResponse {
  total: number
  linking_records: ConstellationLinkingRecord[]
  cursor: string | null
}

export interface ConstellationLinkSourceStats {
  records: number
  distinct_dids: number
}

export interface ConstellationLinksAllResponse {
  links: Record<string, Record<string, ConstellationLinkSourceStats>>
}

async function constellationFetch<T>(path: string): Promise<T> {
  const response = await fetchPublicQuery(`${CONSTELLATION_BASE_URL}${path}`, {
    signal: AbortSignal.timeout(12_000),
    headers: {
      Accept: 'application/json',
      ...(typeof window === 'undefined' ? { 'User-Agent': CONSTELLATION_USER_AGENT } : {}),
    },
  })
  if (!response.ok) {
    throw new Error(response.status === 429
      ? toUserFacingNetworkError(response)
      : `Constellation request failed (${response.status})`)
  }
  return response.json() as Promise<T>
}

export function fetchLinksAll(target: string): Promise<ConstellationLinksAllResponse> {
  return linksAll(target, () => constellationFetch(`/links/all?${new URLSearchParams({ target })}`))
}

export function fetchBacklinks(options: {
  target: string
  collection: string
  path: string
  limit?: number
  cursor?: string
}): Promise<ConstellationBacklinksResponse> {
  const path = options.path === '.' ? '.' : options.path.replace(/^\./, '')
  const query = new URLSearchParams({
    subject: options.target,
    source: `${options.collection}:${path}`,
    limit: String(options.limit ?? 16),
  })
  if (options.cursor) query.set('cursor', options.cursor)
  return backlinks(query.toString(), async () => {
    const response = await constellationFetch<{
      total: number
      records: ConstellationLinkingRecord[]
      cursor?: string | null
    }>(`/xrpc/blue.microcosm.links.getBacklinks?${query}`)
    return { total: response.total, linking_records: response.records, cursor: response.cursor ?? null }
  })
}

export function buildAtUri(did: string, collection: string, rkey: string): string {
  return `at://${did}/${collection}/${rkey}`
}
