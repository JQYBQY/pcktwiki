import { afterEach, expect, it, vi } from 'vitest'
import * as search from '@/lib/lichen/global-search'

function directory(name: string): search.GlobalSearchIndex {
  return {
    wikis: [{ name, slug: name, did: 'did:plc:test', handle: 'test.example', description: '', pdsHost: '', accentColor: '' }],
    indexedWikis: new Set(), notesByWiki: new Map(), noteThumbnails: new Map(),
    wikiThumbnails: new Map(), authorAvatars: new Map(), loadedAt: '',
  }
}

function pendingDirectory() {
  let resolve!: (value: search.GlobalSearchIndex) => void
  const promise = new Promise<search.GlobalSearchIndex>((done) => { resolve = done })
  return { promise, resolve }
}

afterEach(() => vi.restoreAllMocks())

it('stops after the current round when the query clears, then resumes for an active query', async () => {
  const { useGlobalWikiSearch } = await import('./useGlobalWikiSearch')
  const state = useGlobalWikiSearch()
  const initial = directory('atlas')
  const pending = pendingDirectory()
  vi.spyOn(search, 'loadGlobalSearchIndex').mockResolvedValue(initial)
  const read = vi.spyOn(search, 'indexArticlesFor')
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValue({ ...initial, indexedWikis: new Set(['test.example:atlas']) })
  state.query.value = 'atlas'
  await state.ensureIndex(true)
  state.query.value = ''
  pending.resolve(initial)
  await pending.promise
  expect(read).toHaveBeenCalledOnce()
  expect(state.indexingArticles.value).toBe(false)
  state.query.value = 'map'
  await state.ensureIndex()
  expect(state.articlesComplete.value).toBe(true)
})

it('keeps the latest directory when an older refresh finishes late', async () => {
  const { useGlobalWikiSearch } = await import('./useGlobalWikiSearch')
  const state = useGlobalWikiSearch()
  state.query.value = ''
  const pending = pendingDirectory()
  vi.spyOn(search, 'loadGlobalSearchIndex').mockReturnValueOnce(pending.promise).mockResolvedValue(directory('new'))
  const first = state.ensureIndex(true)
  await state.ensureIndex(true)
  pending.resolve(directory('old'))
  await first
  expect(state.index.value?.wikis[0].name).toBe('new')
})

it('reports a shared directory failure to both callers and allows retry', async () => {
  const { useGlobalWikiSearch } = await import('./useGlobalWikiSearch')
  const state = useGlobalWikiSearch()
  state.query.value = ''
  vi.spyOn(search, 'loadGlobalSearchIndex').mockRejectedValueOnce(new Error('offline')).mockResolvedValue(directory('retry'))
  expect(await Promise.all([state.ensureIndex(true), state.ensureIndex()])).toEqual([null, null])
  expect(state.error.value).toBe('offline')
  expect((await state.ensureIndex(true))?.wikis[0].name).toBe('retry')
})

it('discards delayed article batches even if the same query is typed again', async () => {
  const { useGlobalWikiSearch } = await import('./useGlobalWikiSearch')
  const state = useGlobalWikiSearch()
  const first = pendingDirectory()
  const second = pendingDirectory()
  const last = pendingDirectory()
  vi.spyOn(search, 'loadGlobalSearchIndex').mockResolvedValue(directory('atlas'))
  vi.spyOn(search, 'indexArticlesFor')
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
    .mockReturnValueOnce(last.promise)
  state.query.value = 'atlas'
  await state.ensureIndex(true)
  state.query.value = 'map'
  await state.ensureIndex()
  state.query.value = 'atlas'
  await state.ensureIndex()
  first.resolve(directory('stale'))
  second.resolve(directory('stale'))
  await Promise.all([first.promise, second.promise])
  expect(state.index.value?.wikis[0].name).toBe('atlas')
  expect(state.indexingArticles.value).toBe(true)
  last.resolve({ ...directory('atlas'), indexedWikis: new Set(['test.example:atlas']) })
  await last.promise
  expect(state.articlesComplete.value).toBe(true)
})

it('finishes the search even when a handle is listed twice with different casing', async () => {
  const { useGlobalWikiSearch } = await import('./useGlobalWikiSearch')
  const state = useGlobalWikiSearch()
  const initial = directory('atlas')
  const row = initial.wikis[0]!
  initial.wikis = Array.from({ length: 25 }, (_, i) => ({ ...row, slug: String(i) }))
  initial.wikis.push({ ...row, handle: 'TEST.EXAMPLE', slug: '0' })
  vi.spyOn(search, 'loadGlobalSearchIndex').mockResolvedValue(initial)
  const batches: string[][] = []
  vi.spyOn(search, 'indexArticlesFor').mockImplementation(async (index, targets) => {
    const keys = targets.map((wiki) => search.wikiKey(wiki.handle, wiki.slug))
    batches.push(keys)
    return { ...index, indexedWikis: new Set([...index.indexedWikis, ...keys]) }
  })
  state.query.value = 'atlas'
  await state.ensureIndex(true)
  await vi.waitFor(() => expect(state.indexingArticles.value).toBe(false))
  expect(batches.map((keys) => keys.length)).toEqual([12, 12, 1])
  expect(new Set(batches.flat()).size).toBe(25)
  expect(state.articlesComplete.value).toBe(true)
})
