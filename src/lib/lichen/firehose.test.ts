import type { Agent } from '@atproto/api'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useLichenStore } from '@/stores/lichen'
import { getReadAgentForRepo } from '@/lib/atproto/auth'
import { getPendingEdits } from '@/lib/offline-queue'
import { getPublicWikiCache, clearPublicWikiCache } from '@/lib/lichen/wiki-cache'
import { createDiff } from '@/lib/lichen/diff'
import { COLLECTIONS } from '@/lib/lichen/collections'
import { applyFirehoseRevision, subscribeFirehose } from '@/lib/lichen/firehose'
import { buildNoteContents } from '@/lib/lichen/revisions'
import type { LichenRevisionRecord } from '@/types/lichen'

describe('wiki live updates', () => {
  it('subscribes for just the owner and revision collection', () => {
    const close = vi.fn()
    const connect = vi.fn(function (this: { close: () => void }, _url: string) { this.close = close })
    vi.stubGlobal('WebSocket', connect)
    try {
      const stop = subscribeFirehose('did:plc:owner', vi.fn())
      const url = new URL(connect.mock.calls[0][0])
      expect(url.searchParams.getAll('wantedCollections')).toEqual([COLLECTIONS.noteRevision])
      expect(url.searchParams.getAll('wantedDids')).toEqual(['did:plc:owner'])
      stop()
      expect(close).toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('matches the full rebuild for the changed note and preserves the revision list', () => {
    const revisions: LichenRevisionRecord[] = ['changed', 'other'].map((noteRef) => ({
      uri: `at://did:plc:owner/${COLLECTIONS.noteRevision}/${noteRef}`,
      cid: '',
      noteRef,
      diff: '',
      diffFormat: 'diff-match-patch',
      snapshot: 'Original',
      createdAt: '2026-01-01T00:00:00Z',
    }))
    const result = applyFirehoseRevision(revisions, {
      did: 'did:plc:owner',
      collection: COLLECTIONS.noteRevision,
      rkey: 'latest',
      operation: 'create',
      record: {
        noteRef: 'changed',
        parentRevision: revisions[0].uri,
        snapshot: 'Updated',
        createdAt: '2026-01-02T00:00:00Z',
      },
    }, {
      ...revisions[0], uri: 'at://did:plc:owner/' + COLLECTIONS.noteRevision + '/latest',
      parentRevision: revisions[0].uri, snapshot: 'Updated', createdAt: '2026-01-02T00:00:00Z',
    })!
    const expected = buildNoteContents(result.revisions).get('changed')!
    expect(result.content).toBe('Updated')
    expect(result.content).toBe(expected.content)
    expect(result.latestRevisionUri).toBe(expected.latestRevisionUri)
    expect(result.revisions.slice(0, 2)).toEqual(revisions)
    expect(applyFirehoseRevision(result.revisions, {
      did: 'did:plc:owner', collection: COLLECTIONS.noteRevision, rkey: 'latest',
      operation: 'create', record: { noteRef: 'changed', diff: 'duplicate' },
    })).toBeNull()
  })
})

vi.mock('@/lib/atproto/auth', () => ({ getPublicAgent: async () => ({}), getReadAgentForRepo: vi.fn() }))

const did = 'did:plc:owner'
const collection = COLLECTIONS.noteRevision
const wiki = 'at://' + did + '/wiki.lichen.wiki/atlas'
const noteRef = 'at://' + did + '/wiki.lichen.note/home'
const uri = (key: string) => 'at://' + did + '/' + collection + '/' + key
const original = { noteRef, diff: 'Initial', diffFormat: 'full-text', createdAt: '2026-01-01T00:00:00Z' }
const snapshot = { ...original, diff: 'Second', parentRevision: uri('first'), createdAt: '2026-01-02T00:00:00Z' }
const confirmed = { data: { uri: uri('second'), value: { ...snapshot, title: 'New title' } } }

function mockSocket() {
  const socket = { onmessage: (_event: { data: string }) => {}, onclose: () => {}, close: vi.fn() }
  const connect = vi.fn(function () { return socket })
  vi.stubGlobal('WebSocket', connect)
  function send(rkey = 'second', record: Record<string, unknown> = snapshot, owner = did, type: string = collection) {
    const commit = { operation: 'create', collection: type, rkey, record }
    socket.onmessage({ data: JSON.stringify({ kind: 'commit', did: owner, commit }) })
  }
  return { socket, connect, send }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('ignores unrelated messages and cancels reconnects when leaving the wiki', async () => {
  vi.useFakeTimers()
  const { socket, send, connect } = mockSocket()
  const changed = vi.fn()
  const stop = subscribeFirehose(did, changed)
  send('second', snapshot, 'did:plc:other')
  send('second', snapshot, did, 'wiki.lichen.note')
  send()
  await vi.advanceTimersByTimeAsync(0)
  expect(changed).toHaveBeenCalledOnce()
  socket.onclose()
  await vi.advanceTimersByTimeAsync(1000)
  expect(connect).toHaveBeenCalledTimes(2)
  socket.onclose()
  stop()
  await vi.runAllTimersAsync()
  expect(connect).toHaveBeenCalledTimes(2)
})

async function loadLiveWiki(viewerDid: string | null = null, missingPolicy = false) {
  setActivePinia(createPinia())
  const { send } = mockSocket()
  vi.stubGlobal('localStorage', undefined)
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async () => Response.json({ notes: [] }))
  const records: Record<string, unknown[]> = {
    [COLLECTIONS.note]: [{ uri: noteRef, value: { wikiRef: wiki, slug: 'home', title: 'Home' } }],
    [collection]: [{ uri: uri('first'), value: original }],
  }
  const agent = { com: { atproto: { repo: {
    getRecord: async () => ({ data: { uri: wiki, value: { visibility: 'public' } } }),
    listRecords: async ({ collection }: { collection: string }) => {
      if (missingPolicy && collection === COLLECTIONS.policy) throw new Error('policy unavailable')
      return { data: { records: records[collection] ?? [] } }
    },
  } } } } as unknown as Agent
  const getRecord = vi.fn(async () => confirmed)
  vi.mocked(getReadAgentForRepo).mockResolvedValue({ com: { atproto: { repo: { getRecord } } } } as unknown as Agent)
  const store = useLichenStore()
  clearPublicWikiCache('owner.test', 'atlas')
  await store.loadWiki(agent, did, 'atlas', viewerDid, viewerDid ? 'owner.test' : undefined)
  expect(store.notes[0].content).toBe('Initial')
  return { store, send, getRecord }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

it('checks a full-text replacement once at the PDS before replaying the next patch', async () => {
  const { store, send, getRecord } = await loadLiveWiki()
  send('second', { ...snapshot, title: 'Unverified relay title' })
  send()
  send('third', { noteRef, parentRevision: uri('second'), createdAt: '2026-01-03T00:00:00Z', diff: createDiff('Second', 'Third') })
  await flush()
  expect(getRecord).toHaveBeenCalledExactlyOnceWith({ repo: did, collection, rkey: 'second' })
  expect(store.notes[0]).toMatchObject({ content: 'Third', title: 'New title', latestRevisionUri: uri('third') })
  expect(store.notes[0].damagedRevisions).toBeUndefined()
})

it('keeps a wiki out of public search when a live update follows a policy failure', async () => {
  const { store, send } = await loadLiveWiki(did, true)
  expect(getPublicWikiCache('owner.test', 'atlas')?.sessionOnly).toBe(true)
  send()
  await flush()
  expect(store.notes[0].content).toBe('Second')
  expect(getPublicWikiCache('owner.test', 'atlas')?.sessionOnly).toBe(true)
})

it.each([false, true])('records an echoed owner save once, with a later child %s', async (withChild) => {
  const { store, send } = await loadLiveWiki(did)
  const putRecord = vi.fn(async ({ rkey, record }) => {
    send(rkey, record)
    await flush()
    expect(store.revisions.some((revision) => revision.uri === uri(rkey))).toBe(true)
    if (withChild) {
      send('child', { noteRef, parentRevision: uri(rkey), createdAt: '2099-01-01T00:00:00Z', diff: createDiff('Edited', 'Later') })
      await flush()
      expect(store.notes[0].content).toBe('Later')
    }
    return { data: { uri: uri(rkey), cid: 'saved' } }
  })
  const owner = { accountDid: did, assertDid: did, com: { atproto: { repo: { putRecord } } } } as unknown as Agent
  await store.saveNoteEdit(owner, store.notes[0], 'Home', 'Edited')
  expect(store.notes[0].content).toBe(withChild ? 'Later' : 'Edited')
  expect(store.revisions).toHaveLength(withChild ? 3 : 2)
  expect(store.revisions[1].cid).toBe('saved')
})

it('rejects missing, mismatched and stale heads but accepts a later confirmed notification', async () => {
  const { store, send, getRecord } = await loadLiveWiki()
  getRecord.mockRejectedValueOnce(new Error('offline'))
  send()
  getRecord.mockResolvedValueOnce({ data: { ...confirmed.data, uri: uri('other') } })
  send()
  for (const change of [{ noteRef: 'other' }, { diff: 'Mismatch' }, { parentRevision: 'other' },
    { createdAt: '2025-01-01T00:00:00Z' }, { status: 'deleted' }]) {
    getRecord.mockResolvedValueOnce({ data: { uri: uri('second'), value: { ...confirmed.data.value, ...change } } })
    send()
  }
  await flush()
  expect(store.notes[0].content).toBe('Initial')
  send()
  await flush()
  expect(store.notes[0].content).toBe('Second')
})

it.each(['navigation', 'edit'])('discards a delayed snapshot after %s', async (mode) => {
  const { store, send, getRecord } = await loadLiveWiki()
  let finish!: (value: typeof confirmed) => void
  getRecord.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  send()
  await flush()
  expect(getRecord).toHaveBeenCalledOnce()
  if (mode === 'navigation') store.reset()
  if (mode === 'edit') store.notes[0].latestRevisionUri = uri('local')
  finish(confirmed)
  await flush()
  expect(store.notes[0]?.content).toBe(mode === 'navigation' ? undefined : 'Initial')
  expect(store.revisions.some((item) => item.uri === uri('second'))).toBe(false)
})

it.each(['snapshot', 'patch', 'inline'])('keeps a queued draft when a remote %s arrives', async (mode) => {
  const { store, send, getRecord } = await loadLiveWiki(did)
  let finish!: (value: typeof confirmed) => void
  getRecord.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  const local = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
  })
  const putRecord = vi.fn()
  const owner = { accountDid: did, assertDid: did, com: { atproto: { repo: { putRecord } } } } as unknown as Agent
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(owner, store.notes[0], 'Local title', 'Local text')
  const update = mode === 'snapshot' ? snapshot : {
    ...snapshot, diffFormat: 'diff-match-patch', diff: createDiff('Initial', 'Second'),
    ...(mode === 'inline' ? { snapshot: 'Second' } : {}),
  }
  send('second', update)
  vi.stubGlobal('navigator', { onLine: true })
  expect(await store.processOfflineQueue(owner)).toBe(0)
  expect(putRecord).not.toHaveBeenCalled()
  await flush()
  expect(getRecord).toHaveBeenCalledTimes(mode === 'patch' ? 0 : 1)
  finish({ data: { ...confirmed.data, value: { ...confirmed.data.value, ...update } } })
  await flush()
  expect(store.notes[0]).toMatchObject({ title: 'Local title', content: 'Local text', latestRevisionUri: uri('first') })
  const cached = getPublicWikiCache('owner.test', 'atlas')
  expect(cached?.sessionOnly).toBe(true)
  expect(cached?.revisionRecords.some((item) => item.uri === uri('second'))).toBe(true)
  expect(buildNoteContents(store.revisions).get(noteRef)?.latestRevisionUri).toBe(uri('second'))
  expect(await store.processOfflineQueue(owner)).toBe(0)
  expect(putRecord).not.toHaveBeenCalled()
  expect(getPendingEdits()).toMatchObject([{ latestRevisionUri: uri('first'), content: 'Local text' }])
})
