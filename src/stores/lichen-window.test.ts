import type { Agent } from '@atproto/api'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { useLichenStore } from './lichen'

vi.mock('@/lib/atproto/auth', () => ({
  getReadAgentForRepo: async (_did: string, agent: Agent) => agent,
  getPublicAgent: async () => ({ getProfile: async () => ({ data: {} }) }),
}))
vi.mock('@/lib/atproto/pds', () => ({ resolvePdsUrl: async () => 'https://example.test' }))
vi.mock('@/lib/lichen/firehose', () => ({ subscribeFirehose: () => Object.assign(() => {}, { hasPending: () => false }) }))

const owner = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const member = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
const wiki = `at://${owner}/wiki.lichen.wiki/atlas`

function fixture(count: number, options: { failNotes?: boolean; fail?: boolean; private?: boolean; unrelated?: boolean; blog?: boolean; deep?: boolean } = {}) {
  const notes = Array.from({ length: count }, (_, i) => ({
    uri: `at://${owner}/wiki.lichen.note/n${i}`,
    value: { slug: options.blog && i === 1 ? 'blog' : `n${i}`, title: `Note ${i}`, wikiRef: options.unrelated && !i ? wiki + '-other' : wiki },
  }))
  const revisions = notes.map(({ uri }, i) => ({
    uri: `at://${owner}/wiki.lichen.noteRevision/r${i}`,
    value: { noteRef: uri, diffFormat: 'full-text', diff: `Content ${i}` },
  })).reverse()
  if (options.deep) {
    revisions.push(...revisions.map(({ uri, value }) => ({
      uri: uri + '-older', value: { ...value, diff: 'Previous' },
    })))
  }
  const collections: string[] = []
  const cursors: Array<string | undefined> = []
  const agent = { com: { atproto: { repo: {
    getRecord: async () => ({ data: { uri: wiki, value: { visibility: options.private ? 'private' : 'public' } } }),
    listRecords: async ({ collection, cursor }: { collection: string; cursor?: string }) => {
      collections.push(collection)
      if (collection === 'wiki.lichen.membership' && options.private) {
        return { data: { records: [{
          uri: `at://${owner}/wiki.lichen.membership/m`, value: { wikiRef: wiki, memberDid: member, role: 'viewer' },
        }] } }
      }
      if (collection !== 'wiki.lichen.noteRevision' && collection !== 'wiki.lichen.note') return { data: { records: [] } }
      const history = collection === 'wiki.lichen.noteRevision'
      if (!history && cursor === 'page+400' && options.failNotes) throw new Error('Metadata interrupted')
      if (history) {
        cursors.push(cursor)
        if (cursor && options.fail) throw new Error('Disconnected')
      }
      const start = cursor ? Number(cursor.slice(5)) : 0
      const records = (history ? revisions : notes).slice(start, start + 100)
      return { data: { records, cursor: records.length ? `page+${start + records.length}` : undefined } }
    },
  } } } } as unknown as Agent
  return { agent, cursors, collections }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('localStorage', undefined)
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
})
afterEach(() => vi.unstubAllGlobals())

it('refreshes reader labels, backlinks and text after an in-place edit', async () => {
  const { agent } = fixture(2)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.getBacklinksFor('n1')).toEqual([])
  const original = store.readerNotes
  Object.assign(store.notes[0], { content: 'See [[n1]]', slug: 'map', title: 'Map', navTitle: 'Overview' })
  expect(store.readerNotes).not.toBe(original)
  expect(store.readerNotes[0]).toMatchObject({ content: 'See [[n1]]', navTitle: 'Overview' })
  expect(store.getBacklinksFor('n1')).toMatchObject([{ sourceSlug: 'map', sourceTitle: 'Map' }])
  store.notes[0].navTitle = 'Start'
  expect(store.readerNotes[0].navTitle).toBe('Start')
  store.notes[0].content = 'No links'
  expect(store.getBacklinksFor('n1')).toEqual([])
})

it('starts a necessary continuation before the final note page without losing reversed revisions', async () => {
  const { agent, cursors, collections } = fixture(501)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  const reads = collections.filter((name) => name === 'wiki.lichen.note' || name === 'wiki.lichen.noteRevision')
  const secondRevision = reads.indexOf('wiki.lichen.noteRevision', reads.indexOf('wiki.lichen.noteRevision') + 1)
  expect(secondRevision).toBeGreaterThan(0)
  expect(secondRevision).toBeLessThan(reads.lastIndexOf('wiki.lichen.note'))
  expect(cursors).toHaveLength(6)
  expect(store.notes.every((note, i) => note.content === 'Content ' + i)).toBe(true)
})

it('does not publish a partial wiki if a later metadata page fails', async () => {
  const { agent, cursors } = fixture(501, { failNotes: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(cursors.length).toBeGreaterThan(1)
  expect(store.currentWiki).toBeNull()
  expect(store.notes).toEqual([])
  expect(store.error).toBeTruthy()
})

it('skips viewer-only and unrelated publishing reads for guests, then refreshes them on sign-in', async () => {
  const { agent, collections } = fixture(1)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.notes[0].content).toBe('Content 0')
  expect(collections).toContain('wiki.pckt.policy')
  const viewerReads = [
    'wiki.lichen.membership', 'wiki.pckt.pageGrant', 'wiki.pckt.approvedMedia',
    'site.standard.publication', 'site.standard.document',
  ]
  expect(collections.filter((name) => viewerReads.includes(name))).toEqual([])

  collections.length = 0
  await store.loadWiki(agent, owner, 'atlas', owner)
  expect(collections).toEqual(expect.arrayContaining(viewerReads))
  expect(store.capabilities.canPublish).toBe(true)
})

it('loads Standard.site for a guest who can navigate to a blog in the same wiki', async () => {
  const { agent, collections } = fixture(2, { blog: true })
  let beforeAppView: string[] = []
  vi.stubGlobal('fetch', vi.fn(async () => {
    beforeAppView = [...collections]
    return Response.json({ notes: [] })
  }))
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.notes.some((note) => note.slug === 'blog')).toBe(true)
  expect(beforeAppView).toEqual(expect.arrayContaining(['site.standard.publication', 'site.standard.document']))
  expect(collections.filter((name) => name.startsWith('site.standard.'))).toHaveLength(2)
})

it('keeps private articles and publishing data hidden from guests', async () => {
  const { agent, collections } = fixture(2, { private: true, blog: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.access).toBe('none')
  expect(store.notes).toEqual([])
  expect(collections).not.toContain('site.standard.document')
})

it.each([201, 1200])('reaches dormant articles among %i notes during an AppView outage', async (count) => {
  const { agent, cursors } = fixture(count)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.error).toBeNull()
  expect(store.notes[0].content).toBe('Content 0')
  expect(store.notes.filter((note) => !!note.content)).toHaveLength(count)
  expect(cursors).toHaveLength(Math.ceil(count / 100))
  expect(cursors[1]).toBe('page+100')
})

it('does not scan for missing notes belonging to another wiki', async () => {
  const { agent, cursors } = fixture(101, { unrelated: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.notes).toHaveLength(100)
  expect(cursors).toHaveLength(1)
})

it('retains the initial window when a later read fails', async () => {
  const { agent, cursors } = fixture(101, { fail: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(cursors).toHaveLength(2)
  expect(store.error).toBeNull()
  expect(store.notes[100].content).toBe('Content 100')
})

it('does not continue reading a private wiki for an anonymous viewer', async () => {
  const { agent, cursors } = fixture(101, { private: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.notes).toHaveLength(0)
  expect(cursors).toHaveLength(1)
  expect(fetch).not.toHaveBeenCalled()
})

it('overlaps the single public listing with a long owner scan', async () => {
  const { agent, cursors } = fixture(501)
  const starts: number[] = []
  const listing = vi.fn(async () => {
    starts.push(cursors.length)
    return Response.json({ notes: [], cursor: starts.length === 1 ? 'next' : undefined })
  })
  vi.stubGlobal('fetch', listing)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(cursors).toHaveLength(6)
  expect(starts[0]).toBe(2)
  expect(listing).toHaveBeenCalledTimes(2)
  expect(store.notes[0].content).toBe('Content 0')
})

it('does not prefetch for a mismatched wiki URI', async () => {
  const { agent, cursors } = fixture(501)
  const starts: number[] = []
  vi.stubGlobal('fetch', vi.fn(async () => {
    starts.push(cursors.length)
    return Response.json({ notes: [] })
  }))
  await useLichenStore().loadWiki(agent, owner, 'other', null)
  expect(cursors).toHaveLength(6)
  expect(starts.every((start) => start === 6)).toBe(true)
})

it('stops an overlapping public listing when the route changes', async () => {
  const { agent, cursors } = fixture(501)
  const store = useLichenStore()
  let current = true
  vi.stubGlobal('fetch', vi.fn(async () => {
    current = false
    return Response.json({ notes: [], cursor: 'next' })
  }))
  await store.loadWiki(agent, owner, 'atlas', null, undefined, () => current)
  expect(fetch).toHaveBeenCalledOnce()
  expect(cursors.length).toBeLessThan(6)
  expect(store.notes).toHaveLength(0)
})

it('bounds the extra reads even if the owner has thousands of older records', async () => {
  const { agent, cursors } = fixture(1500)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(cursors).toHaveLength(13)
  expect(store.notes[1499].content).toBe('Content 1499')
  expect(fetch).toHaveBeenCalledOnce()
})

it('stops reading when the route changes during the continuation', async () => {
  const { agent, cursors } = fixture(201)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, undefined, () => cursors.length < 2)
  expect(cursors).toHaveLength(2)
  expect(store.notes).toHaveLength(0)
  expect(fetch).not.toHaveBeenCalled()
})

it.each([201, 1399, 1499, 1500])('checks %i matching heads without per-note reads', async (count) => {
  const { agent, cursors } = fixture(count)
  const heads = Array.from({ length: count }, (_, i) => ({
    uri: `at://${owner}/wiki.lichen.note/n${i}`, slug: `n${i}`, title: `Note ${i}`,
    latestRevisionUri: `at://${owner}/wiki.lichen.noteRevision/r${i}`, status: 'live',
  }))
  vi.stubGlobal('fetch', vi.fn(async (input: URL) => {
    const start = Number(input.searchParams.get('cursor') ?? 0)
    return Response.json({ notes: heads.slice(start, start + 100), cursor: start + 100 < heads.length ? String(start + 100) : undefined })
  }))
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(store.notes[0]).toMatchObject({ title: 'Note 0', content: 'Content 0' })
  expect(fetch).toHaveBeenCalledTimes(Math.ceil(count / 100))
  expect(cursors).toHaveLength(Math.ceil(count / 100))
})

it.each([owner, member])('restores older private articles for an authorized viewer without AppView', async (viewer) => {
  const { agent, cursors } = fixture(101, { private: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', viewer)
  expect(store.notes[0].content).toBe('Content 0')
  expect(cursors).toHaveLength(2)
  expect(fetch).not.toHaveBeenCalled()
})

it('stops paginating a large account after leaving the route', async () => {
  const { agent, collections } = fixture(5000)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, undefined, () => !collections.includes('wiki.lichen.note'))
  expect(collections.filter((collection) => collection === 'wiki.lichen.note')).toHaveLength(1)
  expect(store.notes).toHaveLength(0)
  expect(fetch).not.toHaveBeenCalled()
})

it('continues a direct history load from the last owner page, including its unused revisions', async () => {
  const { agent, cursors, collections } = fixture(201, { deep: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, 'history.example', undefined, true)
  const pages: string[][] = []
  await store.ensureFullHistory(agent, rows => {
    expect(store.fullHistoryLoaded).toBe(false)
    expect(store.revisions).toHaveLength(201)
    if (rows.length) pages.push(rows.map(row => row.uri))
  })
  expect(pages.map(page => page.length)).toEqual([100, 2])
  expect(pages.flat().every(uri => uri.endsWith('-older'))).toBe(true)
  expect(cursors).toEqual([undefined, 'page+100', 'page+200', 'page+300', 'page+400', 'page+402'])
  expect(collections).toContain('wiki.lichen.noteSnapshot')
  expect(store.revisions).toHaveLength(402)
})

it('waits for the same complete history while a cached page refreshes', async () => {
  const { agent, collections } = fixture(201, { deep: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, 'repeat.example')
  let finish!: () => void
  const gate = new Promise<void>((resolve) => { finish = resolve })
  vi.stubGlobal('fetch', vi.fn(async () => {
    await gate
    return Response.json({ notes: [] })
  }))
  await store.loadWiki(agent, owner, 'atlas', null, 'repeat.example')
  const pending = [1, 2].map(async () => {
    await store.ensureFullHistory(agent)
    return store.revisions.length
  })
  finish()
  expect(await Promise.all(pending)).toEqual([402, 402])
  expect(store.revisions).toHaveLength(402)
  expect(collections.filter((name) => name === 'wiki.lichen.noteSnapshot')).toHaveLength(1)
})

it('never expands the history of a private wiki for a guest', async () => {
  const { agent, cursors } = fixture(201, { private: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, undefined, undefined, true)
  await store.ensureFullHistory(agent)
  expect(cursors).toHaveLength(1)
  expect(store.notes).toHaveLength(0)
})

it('shares cancellation between callers when the history route is abandoned', async () => {
  const { agent, cursors } = fixture(201, { deep: true })
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null, undefined, () => cursors.length < 4)
  const preview = vi.fn()
  await Promise.all([store.ensureFullHistory(agent, preview), store.ensureFullHistory(agent)])
  expect(preview).not.toHaveBeenCalled()
  expect(cursors).toHaveLength(4)
  expect(store.revisions).toHaveLength(201)
})

it('ignores malformed or unrelated heads when budgeting extra owner reads', async () => {
  const { agent, cursors } = fixture(1400)
  const uri = 'at://' + owner + '/wiki.lichen.note/n0'
  const heads = [null, { uri }, ...Array(120).fill({ uri, latestRevisionUri: 'at://' + member + '/wiki.lichen.noteRevision/r0' })]
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ notes: heads })))
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', null)
  expect(cursors).toHaveLength(13)
  expect(store.notes[1399].content).toBe('Content 1399')
})
