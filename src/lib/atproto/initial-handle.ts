import { fetchPublicQuery } from '@pocket-app/atproto'
import { boundedAtprotoFetch } from './bounded-fetch'
import { getCachedDid } from './handle-cache'

declare const __HANDLE_QUERY__: { method: string; labelers: string }

const appView = 'https://public.api.bsky.app'
let lookup: { url: string; response: Promise<Response> } | undefined

// Start only the transport while the SDK downloads. The SDK still validates
// the exact response, and normal two-way verification precedes any PDS reads.
export function startHandleLookup(handle: string) {
  if (getCachedDid(handle)) return
  const { method, labelers } = __HANDLE_QUERY__
  const url = appView + '/xrpc/' + method + '?handle=' + encodeURIComponent(handle.toLowerCase())
  const response = boundedAtprotoFetch(fetchPublicQuery)(url, {
    headers: { 'atproto-accept-labelers': labelers },
  })
  lookup = { url, response }
  void response.catch(() => {})
  return () => { if (lookup?.response === response) lookup = undefined }
}

export function reuseHandleLookup(service: string, fetch: typeof globalThis.fetch): typeof globalThis.fetch {
  if (service !== appView || !lookup) return fetch
  return (input, init) => {
    const url = input instanceof Request ? input.url : String(input)
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET')
    if (lookup?.url !== url || method.toUpperCase() !== 'GET' || init?.signal) return fetch(input, init)
    const { response } = lookup
    lookup = undefined
    return response
  }
}
