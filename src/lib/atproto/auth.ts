import type { BrowserOAuthClient, OAuthSession } from '@atproto/oauth-client-browser'
import type { Agent } from '@atproto/api'
import type { PublicAgent } from './public-agent'
import { createPublicReadCache, fetchPublicQuery, type RepoReader } from '@pocket-app/atproto'
import { getDevLoopbackClientMetadata, getOAuthConfig } from '@/lib/config'
import { getRepoReadAgent, resolveDidDoc } from '@/lib/atproto/pds'
import { getCachedDid, setCachedDid } from '@/lib/atproto/handle-cache'
import { readOAuthCallbackParams, stripOAuthCallbackParams } from '@/lib/atproto/oauth-callback'
import { boundedAtprotoFetch } from '@/lib/atproto/bounded-fetch'
import { toUserFacingNetworkError } from '@/lib/http-retry'
import { HANDLE_CACHE_TTL_MS } from '@/lib/cache-constants'

const SESSION_SUB_KEY = 'pckt.wiki.sessionSub'
const SDK_SESSION_SUB_KEY = '@@atproto/oauth-client-browser(sub)'

/** Loopback or https URI — the shapes `initCallback` accepts. */
type RedirectUri = `https://${string}` | `http://127.0.0.1:${string}`

let oauthClient: Promise<BrowserOAuthClient> | null = null
let activeSession: OAuthSession | null = null
let initPromise: ReturnType<typeof initializeAuth> | null = null

async function loadOAuthClient(): Promise<BrowserOAuthClient> {
  const { BrowserOAuthClient, AtprotoDohHandleResolver } = await import('@atproto/oauth-client-browser')
  const config = getOAuthConfig()
  const handleResolver = new AtprotoDohHandleResolver({ dohEndpoint: 'https://dns.google/resolve' })
  const fetch = boundedAtprotoFetch()

  if (import.meta.env.DEV) {
    return new BrowserOAuthClient({
      handleResolver,
      fetch,
      clientMetadata: await getDevLoopbackClientMetadata(),
    })
  }
  return BrowserOAuthClient.load({ clientId: config.clientId, handleResolver, fetch })
}

export function getOAuthClient(): Promise<BrowserOAuthClient> {
  return oauthClient ??= loadOAuthClient().catch((error) => {
    oauthClient = null
    throw error
  })
}

function hasStoredSession(): boolean {
  try {
    return Boolean(localStorage.getItem(SESSION_SUB_KEY) || localStorage.getItem(SDK_SESSION_SUB_KEY))
  } catch {
    // Storage can be blocked by browser policy.
    return false
  }
}

async function authenticatedAgent(session: OAuthSession): Promise<Agent> {
  const { Agent } = await import('@atproto/api')
  return new Agent(session)
}

/** Drop OAuth params once the code is exchanged, so a reload cannot replay a
 * spent authorization code or leave `#code=…` in the address bar. */
function clearCallbackParams(): void {
  if (typeof window === 'undefined') return
  const cleaned = stripOAuthCallbackParams(window.location.href)
  if (cleaned) window.history.replaceState(null, '', cleaned)
}

export async function initializeAuth(): Promise<{
  session: OAuthSession
  agent: Agent
  did: string
  handle: string | null
} | null> {
  if (initPromise) return initPromise

  const callback = typeof window === 'undefined'
    ? null
    : readOAuthCallbackParams(window.location.search, window.location.hash)
  if (!callback && !hasStoredSession()) return null

  initPromise = (async () => {
    const client = await getOAuthClient()

    // `client.init()` only treats the URL as a login callback when
    // `location.pathname` matches a redirect URI exactly. Host routing rewrites
    // `/` to `/by/<handle>` on username subdomains and custom domains before
    // this runs, so on those hosts the lookup fails and the code exchange is
    // skipped — the visitor approves on Bluesky and comes back signed out.
    // Hand the callback over explicitly instead.
    const result = callback
      ? await client.initCallback(callback, getOAuthConfig().redirectUri as RedirectUri)
      : await client.init()
    if (callback) clearCallbackParams()

    if (result?.session) {
      activeSession = result.session
      localStorage.setItem(SESSION_SUB_KEY, result.session.sub)
      const agent = await authenticatedAgent(result.session)
      const handle = await fetchHandle(agent)
      return {
        session: result.session,
        agent,
        did: agent.accountDid,
        handle,
      }
    }

    return null
  })()

  try {
    return await initPromise
  } catch (err) {
    initPromise = null
    throw err
  }
}

async function fetchHandle(agent: Agent): Promise<string | null> {
  try {
    const profile = await agent.getProfile({ actor: agent.accountDid })
    return profile.data.did === agent.accountDid ? profile.data.handle : null
  } catch {
    return null
  }
}

export async function signIn(handle: string): Promise<void> {
  // The library otherwise uses the first metadata redirect URI, which would
  // finish a custom-domain sign-in on the canonical origin instead of this one.
  const { redirectUri } = getOAuthConfig()
  const callback = new URL(redirectUri)
  if (callback.origin !== window.location.origin) {
    // OAuth state is stored on the origin that starts the exchange. Begin
    // again from the primary site when this host has no registered callback.
    callback.searchParams.set('sign-in', handle)
    window.location.assign(callback.href)
    return
  }
  await initializeAuth()
  const client = await getOAuthClient()
  await client.signInRedirect(handle, {
    redirect_uri: redirectUri as RedirectUri,
  })
}

export async function signOut(): Promise<void> {
  if (activeSession) {
    await activeSession.signOut()
    activeSession = null
  }
  localStorage.removeItem(SESSION_SUB_KEY)
}

export async function getAuthenticatedAgent(): Promise<Agent | null> {
  if (activeSession) {
    return authenticatedAgent(activeSession)
  }

  const storedSub = localStorage.getItem(SESSION_SUB_KEY)
  if (!storedSub) return null

  try {
    const client = await getOAuthClient()
    const session = await client.restore(storedSub)
    activeSession = session
    return await authenticatedAgent(session)
  } catch {
    localStorage.removeItem(SESSION_SUB_KEY)
    return null
  }
}

let publicAgent: Promise<PublicAgent> | null = null
const lookupHandle = createPublicReadCache<string, string>(HANDLE_CACHE_TTL_MS)

export class HandleMismatchError extends Error {}

export async function resolveHandleToDid(handle: string): Promise<string> {
  const normalized = handle.trim().replace(/^@/, '')
  // A repo discovered through the relay may have no handle in its DID document,
  // so its wiki is addressed by DID. Those are already resolved.
  if (normalized.startsWith('did:')) return normalized

  const canonical = normalized.toLowerCase()
  const cached = getCachedDid(canonical)
  if (cached) return cached

  try {
    return await lookupHandle(canonical, async () => {
      const agent = await getPublicAgent()
      const { data: { did } } = await agent.resolveHandle({ handle: canonical })
      const identity = await resolveDidDoc(did)
      if (identity.handle !== canonical) {
        throw new HandleMismatchError(`The DID document does not claim @${canonical}.`)
      }
      setCachedDid(canonical, did)
      return did
    })
  } catch (err) {
    if (err instanceof HandleMismatchError) throw err
    throw new Error(toUserFacingNetworkError(err))
  }
}

export function getPublicAgent(): Promise<PublicAgent> {
  return publicAgent ??= import('./public-agent').then(({ publicReadAgent }) =>
    publicReadAgent('https://public.api.bsky.app', boundedAtprotoFetch(fetchPublicQuery)),
  ).catch((error) => {
    publicAgent = null
    throw error
  })
}

/** AppView for profiles/handles; repo lexicon reads use the account PDS instead. */
export async function getReadAgentForRepo(
  repoDid: string,
  authenticatedAgent: Agent | null = null,
  viewerDid: string | null = null,
): Promise<RepoReader> {
  if (authenticatedAgent && viewerDid === repoDid) {
    return authenticatedAgent
  }
  return getRepoReadAgent(repoDid)
}
