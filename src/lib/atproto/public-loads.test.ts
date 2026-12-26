import { afterEach, expect, it, vi } from 'vitest'
import { resolveApprovedReferences } from '@/lib/constellation/references'
import { loadPublicWikiData } from '@/lib/lichen/load-public-wiki'
import { clearPublicWikiCache, peekWikiCache } from '@/lib/lichen/wiki-cache'

const { getProfile, getRecord, listRecords } = vi.hoisted(() => ({
  getProfile: vi.fn(),
  getRecord: vi.fn(async ({ repo, collection, rkey }) => ({
    data: { uri: `at://${repo}/${collection}/${rkey}`, value: { visibility: 'public' } },
  })),
  listRecords: vi.fn(async (_params: { collection: string }) => ({ data: { records: [] as unknown[] } })),
}))

vi.mock('@/lib/atproto/auth', () => ({
  getPublicAgent: async () => ({ getProfile }),
  resolveHandleToDid: async (handle: string) => handle,
  getReadAgentForRepo: async () => ({ com: { atproto: { repo: { getRecord, listRecords } } } }),
}))

function signal() {
  let resolve!: () => void
  const promise = new Promise<void>((done) => { resolve = done })
  return { promise, resolve }
}

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
})

it('shares only pending ordinary wiki reads for the same owner and slug', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  const fetcher = vi.fn(async () => Response.json({ notes: [] }))
  vi.stubGlobal('fetch', fetcher)
  const load = () => loadPublicWikiData('did:plc:one', 'atlas')
  const results = await Promise.all([
    load(), load(),
    loadPublicWikiData('did:plc:two', 'atlas'),
    loadPublicWikiData('did:plc:one', 'other'),
    loadPublicWikiData('did:plc:one', 'atlas', { force: true }),
    loadPublicWikiData('did:plc:one', 'atlas', { includeAppView: true }),
  ])
  expect(results.map((entry) => entry.wiki?.slug)).toEqual(['atlas', 'atlas', 'atlas', 'other', 'atlas', 'atlas'])
  expect(getRecord).toHaveBeenCalledTimes(5)
  expect(listRecords).toHaveBeenCalledTimes(16) // Notes, revisions, snapshots and archive policy.
  expect(fetcher).toHaveBeenCalledOnce()
  clearPublicWikiCache('did:plc:one', 'atlas')
  await load()
  expect(getRecord).toHaveBeenCalledTimes(6)
})

it('shares a profile per author and retries interrupted or mismatched display lookups', async () => {
  const references = ['one/a', 'one/b', 'two/c'].map((item) => {
    const [did, key] = item.split('/')
    return `at://did:plc:${did}/app.bsky.feed.post/${key}`
  })
  getProfile.mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({ data: { did: 'did:plc:other', handle: 'other.example' } })
    .mockImplementation(async ({ actor }) => ({ data: { did: actor, handle: actor.slice(8) + '.example' } }))
  const first = await resolveApprovedReferences(references)
  expect(first.map((row) => row.authorHandle)).toEqual([null, null, null])
  expect(getProfile).toHaveBeenCalledTimes(2)
  const recovered = await resolveApprovedReferences(references)
  expect(recovered.map((row) => row.authorHandle)).toEqual(['one.example', 'one.example', 'two.example'])
  expect(getProfile).toHaveBeenCalledTimes(4)
})

it('keeps a late public response from repopulating a cleared cache', async () => {
  const did = 'did:plc:withdrawn'
  vi.stubGlobal('navigator', { onLine: true })
  const pending = signal()
  const started = signal()
  listRecords.mockImplementationOnce(async () => {
    started.resolve()
    await pending.promise
    return { data: { records: [] } }
  })
  const read = loadPublicWikiData(did, 'old')
  await started.promise
  clearPublicWikiCache(did, 'old')
  pending.resolve()
  await expect(read).rejects.toThrow(/cleared/)
  expect(peekWikiCache(did, 'old')).toBeFalsy()
})

it('shares overlapping owner scans while keeping each wiki and its archive policy separate', async () => {
  const did = 'did:plc:multi'
  vi.stubGlobal('navigator', { onLine: true })
  const uri = (i: number) => 'at://' + did + '/wiki.lichen.wiki/m' + i
  const slugs = Array.from({ length: 12 }, (_, i) => 'm' + i)
  const records: Record<string, unknown[]> = {
    'wiki.lichen.note': slugs.map((slug, i) => ({ uri: 'note' + i, value: { slug, wikiRef: uri(i) } })),
    'wiki.pckt.policy': [{ uri: 'policy', value: { wikiRef: uri(2), archivedSlugs: ['m2'] } }],
  }
  listRecords.mockImplementation(async ({ collection }) => ({ data: { records: records[collection] ?? [] } }))
  const pages = await Promise.all(slugs.map((slug) => loadPublicWikiData(did, slug)))
  expect(pages.map((page) => page.noteRecords.map((note) => note.slug))).toEqual(slugs.map((slug, i) => i === 2 ? [] : [slug]))
  expect(getRecord).toHaveBeenCalledTimes(slugs.length)
  expect(listRecords).toHaveBeenCalledTimes(4)
  await loadPublicWikiData(did, 'different')
  expect(listRecords).toHaveBeenCalledTimes(8)
})

it('refreshes a completed policy while an earlier history read is still pending', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  const pending = signal()
  const started = signal()
  let policies = 0
  let histories = 0
  listRecords.mockImplementation(async ({ collection }) => {
    if (collection === 'wiki.pckt.policy') {
      policies++
      started.resolve()
    }
    if (collection === 'wiki.lichen.noteRevision') {
      histories++
      await pending.promise
    }
    return { data: { records: [] } }
  })
  const first = loadPublicWikiData('did:plc:late', 'first')
  await started.promise
  await new Promise((resolve) => setTimeout(resolve, 0))
  const next = loadPublicWikiData('did:plc:late', 'next')
  await new Promise((resolve) => setTimeout(resolve, 0))
  pending.resolve()
  await Promise.all([first, next])
  expect(policies).toBe(2)
  expect(histories).toBe(1)
})

it('does not replace a forced result with a concurrent owner-only read', async () => {
  const did = 'did:plc:forced'
  const pending = signal()
  const started = signal()
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async () => Response.json({ notes: [] }))
  listRecords.mockImplementation(async () => ({ data: { records: [] } }))
  listRecords.mockImplementationOnce(async () => {
    started.resolve()
    await pending.promise
    return { data: { records: [{ uri: 'page', value: { slug: 'verified', wikiRef: 'at://' + did + '/wiki.lichen.wiki/atlas' } }] } }
  })
  const forced = loadPublicWikiData(did, 'atlas', { force: true, includeAppView: true })
  await started.promise
  await loadPublicWikiData(did, 'atlas')
  pending.resolve()
  expect((await forced).noteRecords.map((note) => note.slug)).toEqual(['verified'])
})

it('withdraws the cached public result only after explicit private metadata', async () => {
  vi.stubGlobal('navigator', { onLine: true })
  const did = 'did:plc:private'
  const result = await loadPublicWikiData(did, 'atlas')
  getRecord.mockRejectedValueOnce(new Error('timeout'))
  await loadPublicWikiData(did, 'atlas', { force: true })
  expect(peekWikiCache(did, 'atlas')).toBe(result)
  getRecord.mockResolvedValueOnce({ data: { uri: result.wiki!.uri, value: { visibility: 'private' } } })
  await loadPublicWikiData(did, 'atlas', { force: true })
  expect(peekWikiCache(did, 'atlas')?.wiki).toBeNull()
})

it('does not revive a withdrawn wiki from an older public mirror', async () => {
  const did = 'did:plc:withdrawnmirror'
  vi.stubGlobal('navigator', { onLine: true })
  const entry = await loadPublicWikiData(did, 'atlas')
  getRecord.mockResolvedValueOnce({ data: { uri: entry.wiki!.uri, value: { visibility: 'private' } } })
  await loadPublicWikiData(did, 'atlas', { force: true })
  vi.stubGlobal('navigator', { onLine: false })
  const fetcher = vi.fn(async () => Response.json(entry))
  vi.stubGlobal('fetch', fetcher)
  await expect(loadPublicWikiData(did, 'atlas', { force: true })).rejects.toThrow(/offline/)
  expect(fetcher).not.toHaveBeenCalled()
  expect(peekWikiCache(did, 'atlas')?.wiki).toBeNull()
})
