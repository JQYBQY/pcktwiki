import { Agent } from '@atproto/api'
import { expect, it } from 'vitest'
import { publicReadAgent, type PublicAgent } from './public-agent'

const service = 'https://example.test'
const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const handle = 'atlas.example'
const actor = { did, handle }
const record = { repo: did, collection: 'wiki.lichen.note', rkey: 'home' }
const uri = 'at://' + did + '/wiki.lichen.note/home'
const cid = 'bafyreicjclx66vstawgvawlzrk5sdbjemxmhfheq7guvenfcf7h6kfope4'

it('matches SDK GET requests, moderation headers and decoded results on every public query', async () => {
  async function run(create: (fetch: typeof globalThis.fetch) => PublicAgent) {
    const calls: string[] = []
    const outputs = [
      { did }, actor, { actors: [actor] }, { subject: actor, follows: [actor] },
      { uri, cid, value: { image: { $type: 'blob', ref: { $link: cid }, mimeType: 'image/png', size: 4 } } },
      { records: [{ uri, cid, value: { title: 'Home' } }], cursor: 'opaque+cursor' },
    ]
    const agent = create(async (input, init) => {
      const request = new Request(input, init)
      expect(request.method).toBe('GET')
      expect(request.headers.has('authorization')).toBe(false)
      expect(request.headers.get('atproto-accept-labelers')).toContain(';redact')
      calls.push(request.url, request.headers.get('atproto-accept-labelers')!)
      return Response.json(outputs.shift())
    })
    const results = [
      await agent.resolveHandle({ handle }),
      await agent.getProfile({ actor: did }),
      await agent.searchActorsTypeahead({ q: 'atlas', limit: 8 }),
      await agent.getFollows({ actor: did, limit: 100 }),
      await agent.com.atproto.repo.getRecord(record),
      await agent.com.atproto.repo.listRecords({ repo: did, collection: record.collection, cursor: 'a+b/=' }),
    ]
    return { calls, data: results.map((response) => response.data) }
  }
  const sdk = await run((fetch) => new Agent({ service, fetch }))
  expect(await run((fetch) => publicReadAgent(service, fetch))).toEqual(sdk)
})

it('rejects invalid record lists and preserves rate-limit response metadata', async () => {
  const invalid = publicReadAgent(service, async () => Response.json({ records: [{ value: {} }] }))
  await expect(invalid.com.atproto.repo.listRecords(record)).rejects.toThrow()
  const limited = publicReadAgent(service, async () =>
    Response.json({ error: 'RateLimitExceeded' }, { status: 429, headers: { 'Retry-After': '5' } }))
  await expect(limited.resolveHandle({ handle })).rejects.toMatchObject({
    status: 429, error: 'RateLimitExceeded', headers: { 'retry-after': '5' },
  })
})
