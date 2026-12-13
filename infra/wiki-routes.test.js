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

  it('normalizes GitHub Pages wiki shell responses on the apex', async () => {
    const upstream = vi.fn(async () => new Response(null, {
      status: 404, headers: { 'Content-Type': 'text/html' },
    }))
    vi.stubGlobal('fetch', upstream)
    for (const path of ['/@author.example/demo', '/%40author.example/demo', '/by/author/demo/home']) {
      const url = `https://allour.wiki${path}`
      const request = new Request(url, { method: 'HEAD' })
      const wiki = await subdomains.fetch(request)
      expect(wiki.status).toBe(200)
      expect(wiki.headers.get('Cache-Control')).toBe('no-cache')
      expect(upstream).toHaveBeenLastCalledWith(request, { redirect: 'manual' })
    }
    const missing = await subdomains.fetch(new Request('https://allour.wiki/@author.example/demo/missing.png', {
      headers: { 'Sec-Fetch-Dest': 'image' },
    }))
    expect(missing.status).toBe(404)
    const unrelated = await subdomains.fetch(new Request('https://allour.wiki/fonts/missing.woff2'))
    expect(unrelated.status).toBe(404)
  })

  it('supports switching the legacy handle domains to pckt.wiki', async () => {
    const upstream = vi.fn(async () => new Response(null, {
      status: 301, headers: { location: 'https://pckt.wiki/repos/' },
    }))
    vi.stubGlobal('fetch', upstream)
    for (const host of ['joyboy.wiki', 'oseanstudio.allour.wiki', 'oseanstudio.pckt.wiki']) {
      const result = await subdomains.fetch(new Request(`https://${host}/repos`), { SITE_ORIGIN: 'https://pckt.wiki' })
      expect(upstream.mock.lastCall[0].url).toBe('https://pckt.wiki/repos')
      expect(result.headers.get('location')).toBe(`https://${host}/repos/`)
    }
  })
})
