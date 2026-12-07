export { fetchPublicQuery as fetchWithRetry } from '@pocket-app/atproto'

export const NETWORK_BUSY_MESSAGE =
  'The network is busy — too many requests. Wait a moment and try again.'

export const SIGN_IN_RATE_LIMIT_HINT =
  'Signing in loads your wiki through your PDS instead of shared public relays, which can help avoid rate limits.'

export function isRateLimitError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false
  const { status, statusCode } = err as { status?: number; statusCode?: number }
  return (status ?? statusCode) === 429
}

export function toUserFacingNetworkError(err: unknown): string {
  if (isRateLimitError(err)) return NETWORK_BUSY_MESSAGE
  if (err instanceof Error && err.message) return err.message
  return 'Request failed'
}

export function isRateLimitUserMessage(message: string | null | undefined): boolean {
  if (!message) return false
  if (message === NETWORK_BUSY_MESSAGE) return true
  return message.toLowerCase().includes('network is busy')
}

export function guestFeedNetworkWarning(options: {
  failedWikiCount: number
  totalWikiCount: number
  sawRateLimit: boolean
  hasItems: boolean
  constellationDegraded: boolean
}): { message: string | null; rateLimited: boolean } {
  const {
    failedWikiCount,
    totalWikiCount,
    sawRateLimit,
    hasItems,
    constellationDegraded,
  } = options

  if (failedWikiCount === 0 && !constellationDegraded) {
    return { message: null, rateLimited: false }
  }

  if (sawRateLimit) {
    if (failedWikiCount === totalWikiCount && !hasItems) {
      return { message: NETWORK_BUSY_MESSAGE, rateLimited: true }
    }
    return {
      message: 'Some wikis could not be loaded — the network is busy. Showing partial results.',
      rateLimited: true,
    }
  }

  if (constellationDegraded) {
    return {
      message: 'Cross-wiki links are temporarily unavailable — the network is busy.',
      rateLimited: true,
    }
  }

  if (failedWikiCount > 0 && !hasItems) {
    return { message: 'Could not load recent updates right now.', rateLimited: false }
  }

  if (failedWikiCount > 0) {
    return {
      message: 'Some wikis could not be loaded. Showing partial results.',
      rateLimited: false,
    }
  }

  return { message: null, rateLimited: false }
}
