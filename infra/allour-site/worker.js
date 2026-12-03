import { isCanonicalWikiPath } from '../wiki-routes.js'

/** Serve the SPA shell for a wiki link on the canonical host. */
export default {
  async fetch(request, env) {
    const url = new URL(request.url)
    if (url.pathname === '/client-metadata.json') {
      const response = await env.ASSETS.fetch(request)
      const headers = new Headers(response.headers)
      headers.set('Access-Control-Allow-Origin', '*')
      return new Response(response.body, { status: response.status, statusText: response.statusText, headers })
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && isCanonicalWikiPath(url.pathname)) {
      return env.ASSETS.fetch(new Request(new URL('/', url), request))
    }
    return env.ASSETS.fetch(request)
  },
}
