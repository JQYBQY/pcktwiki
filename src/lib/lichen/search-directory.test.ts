import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WIKI_DIRECTORY_TTL_MS } from '@/lib/cache-constants'
import { listReposByCollection } from '@/lib/atproto/relay'

vi.mock('@/lib/atproto/relay', () => ({ listReposByCollection: vi.fn(async () => []) }))

const wiki = {
  did: 'did:plc:test', handle: 'atlas.example', slug: 'atlas', name: 'Atlas', description: '',
  createdAt: '', accentColor: '#3366cc', pdsHost: 'atlas.example',
}

function snapshot(age = 0) {
  return Response.json({ version: 1, generatedAt: new Date(Date.now() - age).toISOString(), wikis: [wiki] })
}

beforeEach(() => { vi.stubGlobal('localStorage', undefined) })

afterEach(() => {
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('uses fresh search metadata alongside featured wikis without populating the live cache', async () => {
  const { loadSearchDirectory, getCachedWikiDirectory } = await import('./wiki-directory')
  vi.stubGlobal('fetch', async () => snapshot())
  const directory = await loadSearchDirectory()
  expect(directory).toContainEqual(wiki)
  expect(directory.some((entry) => !entry.did)).toBe(true)
  expect(listReposByCollection).not.toHaveBeenCalled()
  expect(getCachedWikiDirectory()).toBeNull()
})

it.each([
  ['missing', () => new Response(null, { status: 404 })],
  ['invalid', () => Response.json({ version: 1, generatedAt: new Date().toISOString(), wikis: [{}] })],
  ['expired', () => snapshot(WIKI_DIRECTORY_TTL_MS + 1)],
  ['future', () => snapshot(-60_000)],
] as const)('falls back to the relay when the search snapshot is %s', async (_, response) => {
  const { loadSearchDirectory } = await import('./wiki-directory')
  vi.stubGlobal('fetch', response)
  await loadSearchDirectory()
  expect(listReposByCollection).toHaveBeenCalledOnce()
})

it('keeps a live refresh that finishes while a snapshot is pending', async () => {
  const { loadSearchDirectory, loadWikiDirectory } = await import('./wiki-directory')
  let finish!: (value: Response) => void
  const pending = new Promise<Response>((resolve) => { finish = resolve })
  const fetcher = vi.fn(() => pending)
  vi.stubGlobal('fetch', fetcher)
  const search = loadSearchDirectory()
  const live = await loadWikiDirectory({ force: true })
  finish(snapshot())
  expect(await search).toEqual(live)
  expect(await loadSearchDirectory()).toEqual(live)
  expect(fetcher).toHaveBeenCalledOnce()
})

it('shares the cached fallback if an overlapping live refresh fails', async () => {
  const { loadSearchDirectory, loadWikiDirectory } = await import('./wiki-directory')
  const live = await loadWikiDirectory()
  vi.mocked(listReposByCollection).mockRejectedValueOnce(new Error('offline'))
  const refresh = loadWikiDirectory({ force: true })
  const search = loadSearchDirectory()
  expect(await Promise.all([refresh, search])).toEqual([live, live])
})
