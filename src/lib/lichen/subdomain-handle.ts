import { resolveHandleToDid } from '@/lib/atproto/auth'
import { loadWikiDirectory, type DirectoryWiki } from '@/lib/lichen/wiki-directory'

/**
 * One label of a username subdomain. `oseanstudio.allour.wiki` maps to
 * `oseanstudio.bsky.social`. A custom-domain host arrives as the whole label
 * (`joyboy.wiki`), so a dotted value is already the handle.
 */
export function defaultHandleForLabel(label: string): string {
  return label.includes('.') ? label : `${label}.bsky.social`
}

/** Cap on the network-wide directory crawl in profile-page fallbacks. */
export const DIRECTORY_FALLBACK_TIMEOUT_MS = 15_000

/**
 * Decides whether /by/<label> should crawl the network-wide wiki directory.
 * Only an unresolvable handle justifies the crawl: a handle that resolved but
 * owns zero public wikis is a legitimate empty profile, and the crawl can take
 * minutes on a cold cache (joyboy.wiki sat on "Looking up their wikis…").
 */
export function shouldFallbackToDirectory(resolved: boolean, primaryCount: number): boolean {
  return !resolved && primaryCount === 0
}

/**
 * Reject after `ms` so a slow caller can't hang a page. The underlying work
 * keeps running — for the directory crawl that is a feature, since it warms
 * the cache for whoever asks next.
 */
export function withTimeout<T>(promise: Promise<T>, ms: number, label = 'operation'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}

/**
 * The handle whose wikis a subdomain label should show. Prefers the default
 * Bluesky handle, then a directory handle that starts with the same label
 * (`mfzx.allour.wiki` → `mfzx.net`). Falls back to the default handle so the
 * caller can render a normal "not found" state.
 */
export async function resolveSubdomainHandle(label: string): Promise<string> {
  const primary = defaultHandleForLabel(label)

  try {
    await resolveHandleToDid(primary)
    return primary
  } catch {
    // No such bsky.social handle — look for a custom domain.
  }

  const directory = await loadWikiDirectory().catch(() => [] as DirectoryWiki[])
  const match =
    directory.find((row) => row.handle.toLowerCase() === primary) ??
    directory.find((row) => row.handle.toLowerCase().split('.')[0] === label)

  return match?.handle ?? primary
}
