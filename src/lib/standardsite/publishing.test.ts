import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Agent } from '@atproto/api'
import {
  discoverBlogPosts, followPublication, publishPost, STANDARD_DOCUMENT,
  STANDARD_PUBLICATION, STANDARD_SUBSCRIPTION,
} from '@pocket-app/publishing'

const did = 'did:plc:test'
const publication = `at://${did}/${STANDARD_PUBLICATION}/3mqugb2zoxx2s`
const uri = `at://${did}/${STANDARD_DOCUMENT}/3mqugb2zpyp2s`

afterEach(() => vi.unstubAllGlobals())

describe('Pocket publishing', () => {
  it('finds Pckt documents and rejects undiscoverable URL schemes', async () => {
    const fetch = vi.fn(async () => Response.json({ results: [
      { uri, title: 'Wiki trails', platform: 'pckt', url: 'https://example.pckt.blog/wiki-trails' },
      { uri, title: 'Invalid target', platform: 'pckt', url: 'javascript:alert(1)' },
      { uri, title: 'Other source', platform: 'leaflet', url: 'https://example.leaflet.pub/wiki-trails' },
    ] }))
    vi.stubGlobal('fetch', fetch)
    const result = await discoverBlogPosts({ query: 'wiki', platform: 'pckt' })
    expect(result.map((post) => post.title)).toEqual(['Wiki trails'])
    expect(fetch).toHaveBeenCalledWith(expect.objectContaining({
      href: expect.stringContaining('platform=pckt'),
    }), expect.anything())
  })

  it('writes public follows and Pckt content in the viewer’s repository', async () => {
    const createRecord = vi.fn(async () => ({ data: { uri } }))
    const agent = { assertDid: did, com: { atproto: { repo: { createRecord } } } } as unknown as Agent
    await followPublication(agent, publication)
    expect(createRecord).toHaveBeenNthCalledWith(1, expect.objectContaining({
      repo: did, collection: STANDARD_SUBSCRIPTION,
      record: expect.objectContaining({ publication }),
    }))
    await publishPost(agent, { publication, rkey: '3mqugb2zpyp2s', title: 'New post', body: 'One\n\nTwo' })
    expect(createRecord).toHaveBeenNthCalledWith(2, expect.objectContaining({
      repo: did, collection: STANDARD_DOCUMENT,
      record: expect.objectContaining({
        site: publication, path: '/3mqugb2zpyp2s', content: {
          $type: 'blog.pckt.content',
          items: [
            { $type: 'blog.pckt.block.text', plaintext: 'One' },
            { $type: 'blog.pckt.block.text', plaintext: 'Two' },
          ],
        },
      }),
    }))
  })
})
