/** OAuth params that should not survive the code exchange. */
const CALLBACK_KEYS = [
  'code',
  'state',
  'iss',
  'error',
  'error_description',
  'error_uri',
]

export function readOAuthCallbackParams(search: string, hash: string): URLSearchParams | null {
  for (const query of [hash.slice(1), search]) {
    const params = new URLSearchParams(query)
    if (params.has('state') && (params.has('code') || params.has('error'))) return params
  }
  return null
}

/**
 * Remove OAuth callback params from an absolute URL, leaving every other query
 * value and the hash untouched. Returns `null` when there was nothing to remove.
 *
 * The browser OAuth client defaults to `responseMode: 'fragment'`, so the params
 * normally arrive in the hash (`#code=…&state=…`), but a query-string callback
 * is handled too. Leaving a spent `code` in the address bar means a reload tries
 * to exchange it again and fails.
 */
export function stripOAuthCallbackParams(href: string): string | null {
  const url = new URL(href)

  const strip = (params: URLSearchParams): boolean => {
    let removed = false
    for (const key of CALLBACK_KEYS) {
      if (params.has(key)) {
        params.delete(key)
        removed = true
      }
    }
    return removed
  }

  const hadSearch = strip(url.searchParams)
  const hashParams = new URLSearchParams(url.hash.slice(1))
  const hadHash = strip(hashParams)
  if (!hadSearch && !hadHash) return null

  const search = url.searchParams.toString()
  // A non-OAuth hash (e.g. `#section`) keeps its original encoding.
  const hash = hadHash ? hashParams.toString() : url.hash.slice(1)
  return `${url.origin}${url.pathname}${search ? `?${search}` : ''}${hash ? `#${hash}` : ''}`
}
