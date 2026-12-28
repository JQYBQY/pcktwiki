import { afterEach, expect, it, vi } from 'vitest'
import { getRepoReadAgent } from './pds'
import { takeInitialRead, warmReader } from './initial-read'

const did = 'did:plc:aaaaaaaabbbbbbbbcccccccc'
const handle = 'reader.example'
const uri = 'at://' + did + '/wiki.lichen.wiki/atlas'

afterEach(() => vi.unstubAllGlobals())

it('validates a cold identity once and transfers only the matching guest read', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('location', { pathname: '/@reader.example/atlas/home', href: 'https://allour.wiki/@reader.example/atlas/home' })
  const calls: string[] = []
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input, init)
    const url = new URL(req.url)
    calls.push(url.pathname)
    expect(req.headers.has('authorization')).toBe(false)
    if (url.pathname.endsWith('identity.resolveHandle')) {
      expect(req.headers.get('atproto-accept-labelers')).toContain(';redact')
      return Response.json({ did })
    }
    if (url.hostname === 'plc.directory') {
      return Response.json({ id: did, alsoKnownAs: ['at://' + handle], service: [
        { id: '#atproto_pds', serviceEndpoint: 'https://reader-pds.example' },
      ] })
    }
    if (url.pathname.endsWith('repo.getRecord')) return Response.json({ uri, value: { visibility: 'public' } })
    if (url.pathname.endsWith('repo.listRecords')) return Response.json({ records: [] })
    return Response.json({ notes: [] })
  })
  await warmReader(handle, 'atlas', false)
  const agent = await getRepoReadAgent(did)
  const initial = takeInitialRead(agent, did, 'atlas', false, true, () => true)
  expect((await initial?.wiki)?.uri).toBe(uri)
  await Promise.all([initial?.heads, initial?.revisions, initial?.notes])
  expect(calls.filter(path => path.endsWith('identity.resolveHandle'))).toHaveLength(1)
  expect(calls.filter(path => path.endsWith('repo.getRecord'))).toHaveLength(1)
  expect(takeInitialRead(agent, did, 'atlas', false, true, () => true)).toBeUndefined()
})
