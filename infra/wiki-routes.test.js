import { afterEach, describe, expect, it, vi } from 'vitest'
import site from './allour-site/worker.js'
import subdomains from './allour-subdomains/worker.js'

afterEach(() => vi.unstubAllGlobals())

describe('hosted wiki deep links', () => {
  it('serves the shell for canonical routes and preserves missing asset responses', async () => {
    const env = {
      ASSETS: { fetch: (request) => {
        const path = new URL(request.url).pathname
        return path === '/' ? new Response('Wiki app') : new Response(null, { status: 404 })
      } },
    }
    for (const path of ['/@oseanstudio.bsky.social/demo/home', '/by/oseanstudio/demo/home']) {
      const result = await site.fetch(new Request(`https://allour.wiki${path}`), env)
      expect(result.status).toBe(200)
      expect(await result.text()).toBe('Wiki app')
    }
    const asset = await site.fetch(new Request('https://allour.wiki/assets/missing.css'), env)
    expect(asset.status).toBe(404)
    const metadata = await site.fetch(new Request('https://allour.wiki/client-metadata.json'), env)
    expect(metadata.headers.get('Access-Control-Allow-Origin')).toBe('*')
  })

  it('serves the upstream shell on handle domains and leaves asset errors alone', async () => {
    vi.stubGlobal('fetch', () => Promise.resolve(new Response('Wiki app', {
      status: 404, headers: { 'Content-Type': 'text/html; charset=utf-8' },
    })))
    const wiki = await subdomains.fetch(new Request('https://joyboy.wiki/guide/start'))
    expect(wiki.status).toBe(200)
    expect(await wiki.text()).toBe('Wiki app')
    const asset = await subdomains.fetch(new Request('https://joyboy.wiki/fonts/missing.woff2'))
    expect(asset.status).toBe(404)
  })
})
