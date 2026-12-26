import { createPublicReadCache, fetchPublicQuery, httpsUrl, type RepoReader } from '@pocket-app/atproto'
import { getCachedPdsUrl, setCachedHandle, setCachedPdsUrl } from '@/lib/atproto/handle-cache'
import { boundedAtprotoFetch } from '@/lib/atproto/bounded-fetch'
import { HANDLE_CACHE_TTL_MS } from '@/lib/cache-constants'
import { toUserFacingNetworkError } from '@/lib/http-retry'

const readIdentity = createPublicReadCache<string, ResolvedDidDoc>(HANDLE_CACHE_TTL_MS)
const readAgent = createPublicReadCache<string, RepoReader>(HANDLE_CACHE_TTL_MS)
const fetchAtproto = boundedAtprotoFetch(fetchPublicQuery)

/** An invalid identity response must not be treated as an offline transport failure. */
export class InvalidDidDocumentError extends Error {}

export interface ResolvedDidDoc {
  pdsUrl: string
  handle: string | null
}

interface DidDocument {
  id: string
  alsoKnownAs?: string[]
  service?: Array<{ id: string; serviceEndpoint: string }>
}

function didDocUrl(did: string): URL {
  if (!did.startsWith('did:web:')) return new URL(encodeURIComponent(did), 'https://plc.directory')
  // Split before decoding so an encoded port stays in the authority.
  const [authority, ...path] = did.slice('did:web:'.length).split(':').map(decodeURIComponent)
  if (!/^[a-z0-9.-]+(?::\d+)?$/i.test(authority)) throw new InvalidDidDocumentError('Invalid did:web authority.')
  const directory = path.length ? path.map(encodeURIComponent).join('/') : '.well-known'
  return new URL(`https://${authority}/${directory}/did.json`)
}

export function resolveDidDoc(did: string): Promise<ResolvedDidDoc> {
  return readIdentity(did, async () => {
    const response = await fetchAtproto(didDocUrl(did), { headers: { accept: 'application/json' } })
    if (!response.ok) {
      throw new Error(response.status === 429
        ? toUserFacingNetworkError(response)
        : `Failed to resolve DID document for ${did}`)
    }

    const doc = await response.json() as DidDocument
    if (doc.id !== did) throw new InvalidDidDocumentError('The DID document identifies a different account.')
    const service = doc.service?.find(({ id }) => id === '#atproto_pds' || id === `${did}#atproto_pds`)
    const pdsUrl = httpsUrl(service?.serviceEndpoint)?.replace(/\/$/, '')
    if (!pdsUrl) throw new InvalidDidDocumentError(`No PDS endpoint found for ${did}`)

    const alias = doc.alsoKnownAs?.find((entry) => entry.startsWith('at://'))
    const handle = alias?.slice('at://'.length).toLowerCase() ?? null
    setCachedPdsUrl(did, pdsUrl)
    if (handle) setCachedHandle(did, handle)
    return { pdsUrl, handle }
  })
}

export async function resolvePdsUrl(did: string): Promise<string> {
  return getCachedPdsUrl(did) ?? (await resolveDidDoc(did)).pdsUrl
}

/** Public agents hold no account session and can be shared by repos on a PDS. */
export async function getRepoReadAgent(did: string): Promise<RepoReader> {
  const pdsUrl = await resolvePdsUrl(did)
  return readAgent(pdsUrl, async () => {
    const { publicReadAgent } = await import('./public-agent')
    return publicReadAgent(pdsUrl, fetchAtproto)
  })
}
