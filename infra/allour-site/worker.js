import { isCanonicalWikiPath } from '../wiki-routes.js'

const blogRoute = /^\/blogs\/(did:[a-z]+:[A-Za-z0-9._:%-]+)\/([234567abcdefghijklmnopqrstuvwxyz]{13})(?:\/([234567abcdefghijklmnopqrstuvwxyz]{13}))?\/?$/
const publicationVerification = '/.well-known/site.standard.publication'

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
    if (request.method === 'GET' || request.method === 'HEAD') {
      const verification = url.pathname.startsWith(`${publicationVerification}/`)
      const path = verification ? url.pathname.slice(publicationVerification.length) : url.pathname
      const blog = blogRoute.exec(path)
      if (blog) {
        const [, did, publication, post] = blog
        if (verification && !post) {
          return new Response(request.method === 'HEAD' ? null : `at://${did}/site.standard.publication/${publication}\n`, {
            headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=300' },
          })
        }
        if (!verification) {
          const type = post ? 'site.standard.document' : 'site.standard.publication'
          const uri = `at://${did}/${type}/${post || publication}`
          const shell = await env.ASSETS.fetch(new Request(new URL('/', url), request))
          return new HTMLRewriter().on('head', { element(head) {
            head.append(`<link rel="${type}" href="${uri}">`, { html: true })
          } }).transform(shell)
        }
      }
      if (url.pathname === '/blogs/write') {
        return env.ASSETS.fetch(new Request(new URL('/', url), request))
      }
    }
    if ((request.method === 'GET' || request.method === 'HEAD') && isCanonicalWikiPath(url.pathname)) {
      return env.ASSETS.fetch(new Request(new URL('/', url), request))
    }
    return env.ASSETS.fetch(request)
  },
}
