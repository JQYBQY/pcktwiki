import type { Agent } from '@atproto/api'
import { getReadAgentForRepo, HandleMismatchError, resolveHandleToDid } from '@/lib/atproto/auth'
import { getCachedDid } from '@/lib/atproto/handle-cache'
import { normalizeHandle } from '@/lib/config'
import { loadPublicWikiCache } from '@/lib/lichen/wiki-cache'
import { isOnline } from '@/lib/offline-queue'
import { toUserFacingNetworkError } from '@/lib/http-retry'
import router from '@/router'
import type { useLichenStore } from '@/stores/lichen'

type LichenStore = ReturnType<typeof useLichenStore>
const latestLoad = new WeakMap<LichenStore, symbol>()

async function resolveDidOfflineAware(handle: string, wikiSlug: string): Promise<string | null> {
  const cached = getCachedDid(handle)
  if (cached) return cached

  if (!isOnline()) {
    const stored = await loadPublicWikiCache(handle, wikiSlug, { allowStale: true })
    return stored?.did ?? null
  }

  try {
    return await resolveHandleToDid(handle)
  } catch (error) {
    if (error instanceof HandleMismatchError) throw error
    const stored = await loadPublicWikiCache(handle, wikiSlug, { allowStale: true })
    if (stored?.did) return stored.did
    throw error
  }
}

async function followWikiRedirect(
  lichen: LichenStore,
  agent: Agent,
  did: string,
  opts: {
    handle: string
    viewerDid: string | null
  },
  isCurrent: (slug?: string) => boolean,
): Promise<void> {
  const redirectSlug = lichen.consumeWikiRedirectSlug()
  if (!redirectSlug) return

  const route = router.currentRoute.value
  await router.replace({
    name: route.name ?? undefined,
    params: { ...route.params, wikiSlug: redirectSlug },
    query: route.query,
    hash: route.hash,
  })
  if (!isCurrent(redirectSlug)) return
  await lichen.loadWiki(agent, did, redirectSlug, opts.viewerDid, opts.handle, () => isCurrent(redirectSlug))
  if (!isCurrent(redirectSlug)) return
  // Nested redirects (A→B→C) are unlikely; follow one more hop if needed.
  const nested = lichen.consumeWikiRedirectSlug()
  if (nested && nested !== redirectSlug) {
    await router.replace({
      name: route.name ?? undefined,
      params: { ...router.currentRoute.value.params, wikiSlug: nested },
      query: router.currentRoute.value.query,
      hash: router.currentRoute.value.hash,
    })
    if (isCurrent(nested)) {
      await lichen.loadWiki(agent, did, nested, opts.viewerDid, opts.handle, () => isCurrent(nested))
    }
  }
}

export async function loadWikiByHandle(
  lichen: LichenStore,
  opts: {
    handle: string
    wikiSlug: string
    viewerDid: string | null
    authAgent: Agent | null
  },
): Promise<string | null> {
  const matchesRoute = (slug: string) => {
    const { params } = router.currentRoute.value
    return normalizeHandle(String(params.handle ?? '')) === opts.handle && params.wikiSlug === slug
  }
  if (!matchesRoute(opts.wikiSlug)) return null
  const request = Symbol()
  latestLoad.set(lichen, request)
  const isCurrent = (slug = opts.wikiSlug) => latestLoad.get(lichen) === request && matchesRoute(slug)

  lichen.prepareWikiLookup(opts.handle, opts.wikiSlug, opts.viewerDid)
  try {
    const did = await resolveDidOfflineAware(opts.handle, opts.wikiSlug)
    if (!isCurrent()) return null
    if (!did) {
      lichen.failLoad('Could not resolve wiki owner offline')
      return null
    }

    let agent: Agent
    if (!isOnline()) {
      const stored = await loadPublicWikiCache(opts.handle, opts.wikiSlug, { allowStale: true })
      if (stored?.pdsUrl) {
        const { Agent: AtAgent } = await import('@atproto/api')
        agent = new AtAgent({ service: stored.pdsUrl })
      } else if (opts.authAgent && opts.viewerDid === did) {
        agent = opts.authAgent
      } else {
        agent = await getReadAgentForRepo(did, opts.authAgent, opts.viewerDid)
      }
    } else {
      agent = await getReadAgentForRepo(did, opts.authAgent, opts.viewerDid)
    }

    if (!isCurrent()) return null
    await lichen.loadWiki(agent, did, opts.wikiSlug, opts.viewerDid, opts.handle, isCurrent)
    if (!isCurrent()) return null
    await followWikiRedirect(lichen, agent, did, {
      handle: opts.handle,
      viewerDid: opts.viewerDid,
    }, isCurrent)
    return did
  } catch (err) {
    if (isCurrent()) lichen.failLoad(toUserFacingNetworkError(err))
    return null
  }
}
