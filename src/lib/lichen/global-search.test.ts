import { computed } from 'vue'
import { describe, expect, it } from 'vitest'
import {
  indexArticlesFor,
  searchGlobalIndex,
  selectArticleTargets,
  wikiKey,
  type GlobalSearchIndex,
  type GlobalSearchWiki,
} from '@/lib/lichen/global-search'
import { clearPublicWikiCache, setPublicWikiCache } from '@/lib/lichen/wiki-cache'
import { searchWikiNotes } from '@/lib/lichen/search'
import { pdsHostFromHandle } from '@/lib/lichen/wiki-directory'
import type { LichenNoteWithContent } from '@/types/lichen'

function wiki(handle: string, slug: string, name: string, description = ''): GlobalSearchWiki {
  return {
    handle,
    slug,
    name,
    description,
    pdsHost: pdsHostFromHandle(handle),
    accentColor: '#58a7ff',
    did: handle.startsWith('did:') ? handle : `did:plc:${slug}`,
  }
}

function note(slug: string, title: string, body: string): LichenNoteWithContent {
  return {
    uri: `at://did:plc:test/wiki.lichen.note/${slug}`,
    cid: 'cid',
    slug,
    title,
    wikiRef: 'at://did:plc:test/wiki.lichen.wiki/foxes',
    createdAt: '2026-01-01T00:00:00.000Z',
    content: body,
    latestRevisionUri: null,
  }
}

function makeIndex(wikis: GlobalSearchWiki[]): GlobalSearchIndex {
  return {
    wikis,
    notesByWiki: new Map(),
    indexedWikis: new Set(),
    noteThumbnails: new Map(),
    wikiThumbnails: new Map(),
    authorAvatars: new Map(),
    loadedAt: '2026-01-01T00:00:00.000Z',
  }
}

describe('pdsHostFromHandle', () => {
  it('keeps both labels of a two-label handle', () => {
    expect(pdsHostFromHandle('j3s.sh')).toBe('j3s.sh')
    expect(pdsHostFromHandle('kyefox.com')).toBe('kyefox.com')
  })

  it('drops the subdomain of a longer handle', () => {
    expect(pdsHostFromHandle('oseanstudio.bsky.social')).toBe('bsky.social')
    expect(pdsHostFromHandle('theriveroflight.sayitditto.net')).toBe('sayitditto.net')
  })
})

describe('searchGlobalIndex', () => {
  const index = makeIndex([
    wiki('oseanstudio.bsky.social', 'oseanworld', 'OSEAN WORLD'),
    wiki('kyefox.com', 'foxes', 'Foxes'),
  ])

  it('matches a wiki before any of its articles have been indexed', () => {
    const results = searchGlobalIndex(index, 'osean')
    expect(results).toHaveLength(1)
    expect(results[0]!.kind).toBe('wiki')
    expect(results[0]!.wiki.slug).toBe('oseanworld')
  })

  it('matches on handle so a wiki is findable by its account', () => {
    const results = searchGlobalIndex(index, 'kyefox.com')
    expect(results.map((result) => result.wiki.slug)).toContain('foxes')
  })

  it.each([['', 1], ['did:plc:different', 0]])('checks the directory DID when available (%s)', async (did, count) => {
    const row = { ...wiki('wild.example', 'foxes', 'Foxes'), did }
    const article = note('home', 'Fennec', 'Large ears')
    const ownerDid = 'did:plc:test'
    setPublicWikiCache({
      did: ownerDid, handle: row.handle, slug: row.slug, fetchedAt: Date.now(),
      wiki: { uri: article.wikiRef, cid: 'cid', ownerDid, name: row.name, slug: row.slug,
        language: 'en', createdAt: article.createdAt, visibility: 'public' },
      notesWithContent: [article], noteRecords: [article], revisionRecords: [],
    })
    try {
      const indexed = await indexArticlesFor(makeIndex([row]), [row])
      expect(searchGlobalIndex(indexed, 'fennec')).toHaveLength(count)
    } finally {
      clearPublicWikiCache(row.handle, row.slug)
    }
  })

  it('includes articles once their wiki has been indexed', async () => {
    const row = index.wikis[1]!
    const article = note('fennec-fox', 'Fennec Fox', 'Large ears.')
    setPublicWikiCache({
      did: row.did, handle: row.handle, slug: row.slug, fetchedAt: Date.now(),
      wiki: { uri: article.wikiRef, cid: 'cid', ownerDid: row.did, name: row.name, slug: row.slug,
        language: 'en', createdAt: article.createdAt, visibility: 'public' },
      noteRecords: [article], revisionRecords: [], notesWithContent: [article],
    })
    try {
      const withNotes = { ...index, notesByWiki: new Map([[wikiKey(row.handle, row.slug), [article]]]) }
      const results = searchGlobalIndex(withNotes, 'fennec')
      expect(results).toHaveLength(1)
      expect(results[0]!.kind).toBe('note')
    } finally {
      clearPublicWikiCache(row.handle, row.slug)
    }
  })
})

describe('public search with a stale directory entry', () => {
  it.each(['public', 'private', 'deleted', 'redirected', 'removed article', 'draft', 'branch'])(
    'only indexes public content for a %s cache entry',
    async (state) => {
      const did = 'did:plc:test'
      const row = wiki(did, 'foxes', 'Foxes')
      const article = note('home', 'Fennec', 'Desert <img src="https://images.example/fox.jpg">')
      if (state === 'removed article') article.status = 'deleted'
      if (state === 'draft') article.content = '---\nstatus: draft\n---\n' + article.content
      if (state === 'branch') article.slug = 'branch:home:test'
      setPublicWikiCache({
        did, handle: did, slug: row.slug, fetchedAt: Date.now(),
        wiki: {
          uri: article.wikiRef, cid: 'cid', ownerDid: did, name: row.name, slug: row.slug, language: 'en',
          createdAt: article.createdAt, visibility: state === 'private' ? 'private' : 'public',
          deletedAt: state === 'deleted' ? article.createdAt : undefined,
          redirectSlug: state === 'redirected' ? 'elsewhere' : undefined,
        },
        noteRecords: [article], revisionRecords: [], notesWithContent: [article],
      })
      try {
        const result = await indexArticlesFor(makeIndex([row]), [row])
        const count = state === 'public' ? 1 : 0
        expect(searchGlobalIndex(result, 'desert')).toHaveLength(count)
        expect(result.noteThumbnails.size).toBe(count)
        expect(result.wikiThumbnails.size).toBe(count)
      } finally {
        clearPublicWikiCache(did, row.slug)
      }
    },
  )
})

describe('searchWikiNotes', () => {
  it('rechecks body, categories and draft status after in-place edits', () => {
    const article = note('field', 'Field', '---\ncategories: [Forest]\n---\nBirch')
    expect(searchWikiNotes([article], 'forest')[0]).toMatchObject({ score: 20, snippet: 'Birch' })
    article.content = '---\nstatus: draft\n---\nOak'
    expect(searchWikiNotes([article], 'field oak')).toEqual([])
    article.content = 'Oak'
    expect(searchWikiNotes([article], 'forest birch')).toEqual([])
    expect(searchWikiNotes([article], 'oak')[0]).toMatchObject({ score: 10, snippet: 'Oak' })
  })

  it('keeps stable ties and ranks changed titles and slugs before limiting snippets', () => {
    const first = note('a', 'A', 'Forest trails')
    const second = note('b', 'B', 'Forest lakes')
    const articles = [first, second]
    expect(searchWikiNotes(articles, 'forest', 1)[0].snippet).toBe('Forest trails')
    second.title = 'Forest'
    expect(searchWikiNotes(articles, 'forest', 1)[0].snippet).toBe('Forest lakes')
    second.slug = 'branch:b:test'
    expect(searchWikiNotes(articles, 'forest', 1)[0].snippet).toBe('Forest trails')
  })
})

describe('selectArticleTargets', () => {
  const wikis = [
    wiki('a.example', 'alpha', 'Alpha'),
    wiki('b.example', 'quantum-notes', 'Quantum Notes'),
    wiki('c.example', 'gamma', 'Gamma'),
  ]

  it('puts wikis whose own metadata matches first', () => {
    const targets = selectArticleTargets(makeIndex(wikis), 'quantum')
    expect(targets[0]!.slug).toBe('quantum-notes')
  })

  it('still returns non-matching wikis so article-only terms are reachable', () => {
    const targets = selectArticleTargets(makeIndex(wikis), 'fennec')
    expect(targets).toHaveLength(3)
  })

  it('skips wikis that are already indexed', () => {
    const index = makeIndex(wikis)
    index.indexedWikis.add(wikiKey('b.example', 'quantum-notes'))

    const targets = selectArticleTargets(index, 'quantum')
    expect(targets.map((target) => target.slug)).not.toContain('quantum-notes')
  })

  it('respects the per-round budget', () => {
    const many = Array.from({ length: 40 }, (_, i) =>
      wiki(`w${i}.example`, `wiki-${i}`, `Wiki ${i}`),
    )
    expect(selectArticleTargets(makeIndex(many), 'anything', 12)).toHaveLength(12)
  })
})

it('uses the home thumbnail ahead of earlier images and keeps Markdown priority', async () => {
  const did = 'did:plc:test'
  const row = wiki(did, 'foxes', 'Foxes')
  const other = note('other', 'Trail', '![map](https://images.example/map.jpg)')
  const home = note('home', 'Home', '<img src="https://images.example/html"> ![cover](https://images.example/full "thumb:https://images.example/thumb") ![last](https://images.example/last)')
  setPublicWikiCache({
    did, handle: did, slug: row.slug, fetchedAt: Date.now(),
    wiki: { uri: home.wikiRef, cid: 'cid', ownerDid: did, name: row.name, slug: row.slug, language: 'en',
      createdAt: home.createdAt, visibility: 'public' },
    noteRecords: [other, home], revisionRecords: [], notesWithContent: [other, home],
  })
  try {
    const result = await indexArticlesFor(makeIndex([row]), [row])
    expect(result.noteThumbnails.get(other.uri)).toBe('https://images.example/map.jpg')
    expect(result.noteThumbnails.get(home.uri)).toBe('https://images.example/thumb')
    expect(result.wikiThumbnails.get(wikiKey(did, row.slug))).toBe('https://images.example/thumb')
  } finally {
    clearPublicWikiCache(did, row.slug)
  }
})

it('withdraws results and images when the same cache key changes or clears mid-query', async () => {
  const did = 'did:plc:test'
  const row = wiki(did, 'foxes', 'Foxes')
  const home = note('home', 'Fennec', 'Desert ![cover](https://images.example/old.jpg)')
  const entry = {
    did, handle: did, slug: row.slug, fetchedAt: Date.now(),
    wiki: { uri: home.wikiRef, cid: 'cid', ownerDid: did, name: row.name, slug: row.slug, language: 'en',
      createdAt: home.createdAt, visibility: 'public' as const },
    noteRecords: [home], revisionRecords: [], notesWithContent: [home],
  }
  setPublicWikiCache(entry)
  try {
    const result = await indexArticlesFor(makeIndex([row]), [row])
    const hits = computed(() => searchGlobalIndex(result, 'desert foxes'))
    expect(hits.value).toHaveLength(2)
    setPublicWikiCache({ ...entry, wiki: { ...entry.wiki, visibility: 'private' } })
    expect(hits.value).toHaveLength(0)
    setPublicWikiCache({ ...entry, notesWithContent: [{ ...home, content: 'A forest' }] })
    expect(hits.value).toHaveLength(1)
    expect(hits.value[0]?.thumbnailUrl).toBeUndefined()
    expect(searchGlobalIndex(result, 'forest')).toHaveLength(1)
    clearPublicWikiCache(did, row.slug)
    expect(hits.value).toHaveLength(0)
  } finally {
    clearPublicWikiCache(did, row.slug)
  }
})
