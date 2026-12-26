import { createPublicReadCache } from '@pocket-app/atproto'
import { getPublicAgent } from '@/lib/atproto/auth'
import { BROWSE_CACHE_TTL_MS } from '@/lib/cache-constants'

const readHandle = createPublicReadCache<string, string>(BROWSE_CACHE_TTL_MS)

/** Public display labels only. Failed lookups fall back to the DID and can be retried. */
export function resolveAuthorHandle(actor: string): Promise<string | null> {
  return readHandle(actor, async () => {
    const agent = await getPublicAgent()
    const { data } = await agent.getProfile({ actor })
    if (actor.startsWith('did:') && data.did !== actor) throw new Error('Profile DID mismatch')
    return data.handle
  }).catch(() => null)
}
