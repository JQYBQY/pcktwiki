import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchPublicQuery } from '@pocket-app/atproto'
import { fetchBacklinks } from '@/lib/constellation/client'

afterEach(() => vi.unstubAllGlobals())

describe('public AT Protocol requests', () => {
  it('shares a Constellation read and preserves the source selector and cursor', async () => {
    const record = { did: 'did:plc:example', collection: 'app.bsky.feed.post', rkey: '3l7abc' }
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input))
      expect(url.pathname).toBe('/xrpc/blue.microcosm.links.getBacklinks')
      expect(url.searchParams.get('source')).toBe('app.bsky.feed.post:facets[].features[app.bsky.richtext.facet#link].uri')
      expect(url.searchParams.get('cursor')).toBe('page+/2')
      return Response.json({ total: 1, records: [record], cursor: 'next-page' })
    })
    vi.stubGlobal('fetch', fetcher)
    const options = {
      target: 'at://did:plc:atlas/wiki.lichen.wiki/field-notes',
      collection: 'app.bsky.feed.post',
      path: '.facets[].features[app.bsky.richtext.facet#link].uri',
      cursor: 'page+/2',
    }
    const replies = await Promise.all(Array.from({ length: 120 }, () => fetchBacklinks(options)))
    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(replies.every((reply) => reply === replies[0])).toBe(true)
    expect(replies[0]).toEqual({ total: 1, linking_records: [record], cursor: 'next-page' })
  })

  it('holds new reads during a long cooldown while leaving other origins available', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => new URL(String(input)).hostname === 'busy.example'
      ? Response.json({ error: 'RateLimitExceeded' }, { status: 429, headers: { 'Retry-After': '120' } })
      : Response.json({ ready: true }))
    vi.stubGlobal('fetch', fetcher)

    const first = await fetchPublicQuery('https://busy.example/xrpc/example.first.query')
    const second = await fetchPublicQuery('https://busy.example/xrpc/example.second.query')
    const independent = await fetchPublicQuery('https://other.example/xrpc/example.third.query')

    expect([first.status, second.status, independent.status]).toEqual([429, 429, 200])
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(Number(second.headers.get('Retry-After'))).toBeGreaterThan(100)
  })

  it('bounds concurrency and clears queued work when navigation aborts it', async () => {
    const replies: Array<() => void> = []
    const fetcher = vi.fn(() => new Promise<Response>((resolve) => {
      replies.push(() => resolve(Response.json({ ok: true })))
    }))
    vi.stubGlobal('fetch', fetcher)
    const active = Array.from({ length: 4 }, (_, index) => fetchPublicQuery(`https://queue.example/${index}`))
    const controller = new AbortController()
    const waiting = fetchPublicQuery('https://queue.example/next', { signal: controller.signal })
    const aborted = expect(waiting).rejects.toMatchObject({ name: 'AbortError' })
    controller.abort()
    await aborted
    replies.forEach((reply) => reply())
    await Promise.all(active)

    expect(fetcher).toHaveBeenCalledTimes(4)
  })

  it('does not repeat an XRPC procedure on a 429', async () => {
    const fetcher = vi.fn(async () => Response.json({ error: 'RateLimitExceeded' }, { status: 429 }))
    vi.stubGlobal('fetch', fetcher)
    const response = await fetchPublicQuery('https://write.example/xrpc/com.atproto.repo.putRecord', { method: 'POST' })

    expect(response.status).toBe(429)
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
