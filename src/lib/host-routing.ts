import { NON_CUSTOM_WIKI_HOST, SUBDOMAIN_ROOTS } from './wiki-hosts'

/**
 * Username subdomains and custom-domain handles.
 *
 * `oseanstudio.allour.wiki` is the same app, scoped to the wikis of
 * `oseanstudio.bsky.social`. A handle can also be a domain the user owns
 * (`joyboy.wiki`), proxied to this app by `infra/allour-subdomains`. Either way
 * the browser keeps the original host, so the rewrite has to happen here: a
 * proxy cannot change the path the SPA router sees in `location`.
 */

/** Infrastructure labels that must keep their normal meaning. */
const RESERVED_LABELS = new Set(['www', 'app', 'api', 'assets', 'static', 'cdn'])

/** App routes that are not wiki slugs when they appear first in the path. */
const TOP_LEVEL_ROUTES = new Set([
  'learn',
  'wikis',
  'explore',
  'repos',
  'blogs',
  'faq',
  'donate',
  'store',
  'privacy',
  'search',
  'library',
  'feed',
  'draft',
  'dashboard',
  'wiki',
  'dock-button',
])

/** The hostname this build was made for (`allour.wiki`, `user.github.io`, …). */
function siteHost(): string {
  try {
    return new URL(__SITE_URL__).hostname.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

/** The wiki explicitly assigned to a custom-domain homepage. */
export function primaryWikiForHost(hostname: string): { handle: string; wikiSlug: string } | undefined {
  if (customWikiHandle(hostname) === 'joyboy.wiki') return { handle: 'joyboy.wiki', wikiSlug: 'joyboy' }
}

/** The verified handle lookup starts with the custom host, without `www`. */
export function customWikiHandle(hostname: string): string | null {
  const host = hostname.toLowerCase().replace(/^www\./, '')
  return host === siteHost() || NON_CUSTOM_WIKI_HOST.test(host) ? null : host
}

/**
 * The `/by/...` path for one handle host, or `null` when the path is an app
 * route or already canonical.
 */
function rewriteForHandle(handle: string, pathname: string): string | null {
  const path = pathname || '/'
  if (path === '/') return `/by/${handle}`
  if (path.startsWith('/@') || path.startsWith('/by/')) return null

  const first = path.split('/')[1]?.toLowerCase() ?? ''
  if (!first || TOP_LEVEL_ROUTES.has(first)) return null

  // `/my-wiki/article` is that user's wiki, not an app page. Keep the handle:
  // the router resolves it through the async hop to /@handle/...
  return `/by/${handle}${path}`
}

/**
 * The path to rewrite to for a username-subdomain or custom-domain request, or
 * `null` when the host is an apex/infrastructure host or the path needs no
 * change.
 */
export function resolveHostRedirect(hostname: string, pathname: string): string | null {
  // Match the router's literal /@ prefix before applying any host shorthand.
  if (pathname.startsWith('/%40')) return `/@${pathname.slice(4)}`
  const host = hostname.toLowerCase()

  const root = SUBDOMAIN_ROOTS.find((domain) => host.endsWith(`.${domain}`))
  if (root) {
    const label = host.slice(0, -(root.length + 1))
    if (!label || label.includes('.') || RESERVED_LABELS.has(label)) return null
    return rewriteForHandle(label, pathname)
  }

  // The router serves the custom-domain homepage directly. Only rewrite deep links.
  const handleHost = customWikiHandle(host)
  if (!handleHost || !pathname || pathname === '/') return null
  return rewriteForHandle(handleHost, pathname)
}

/** Rewrite the address bar before the router reads the initial location. */
export function applyHostRouting(): void {
  if (typeof window === 'undefined') return
  const target = resolveHostRedirect(window.location.hostname, window.location.pathname)
  if (!target) return
  window.history.replaceState(
    null,
    '',
    `${target}${window.location.search}${window.location.hash}`,
  )
}
