import type { Agent } from '@atproto/api'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { getPendingEdits, queueEdit } from '@/lib/offline-queue'
import { getPublicWikiCache, loadPublicWikiCache, warmPinnedReader, clearPublicWikiCache } from '@/lib/lichen/wiki-cache'
import { getWiki, isPinned, putWiki, setPinned, withdrawPublicCopy, wikiStoreKey, type StoredWikiEntry } from '@/lib/offline/wiki-store'
import { useLichenStore } from './lichen'

const rows = vi.hoisted(() => new Map<string, StoredWikiEntry>())
vi.mock('idb', () => {
  const store = {
    delete: async (key: string) => rows.delete(key),
    get: async (key: string) => structuredClone(rows.get(key)),
    put: async (entry: StoredWikiEntry & { key: string }) => rows.set(entry.key, structuredClone(entry)),
  }
  return {
    openDB: async () => ({
      get: (_table: string, key: string) => store.get(key),
      transaction: () => ({ store, done: Promise.resolve() }),
    }),
  }
})
const getProfile = vi.hoisted(() => vi.fn(async () => ({ data: {} as Record<string, string> })))
vi.mock('@/lib/atproto/auth', () => ({
  getPublicAgent: async () => ({ getProfile }),
}))
vi.mock('@/lib/atproto/pds', () => ({ resolvePdsUrl: async () => 'https://pds.example' }))
const hasPending = vi.hoisted(() => vi.fn((_uri: string) => false))
vi.mock('@/lib/lichen/firehose', () => ({ subscribeFirehose: () => Object.assign(() => {}, { hasPending }) }))

const owner = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const wiki = 'at://' + owner + '/wiki.lichen.wiki/atlas'
const home = 'at://' + owner + '/wiki.lichen.note/home'
const other = 'at://' + owner + '/wiki.lichen.note/other'
const contributor = 'at://did:plc:bbbbbbbbbbbbbbbbbbbbbbbb/wiki.lichen.note/member'
let handle: string
let count = 0

function fixture(mode = 'public') {
  const repo = {
    getRecord: async ({ collection }: { collection: string }) => {
      if (collection === 'wiki.lichen.noteRevision') throw Object.assign(new Error('Missing'), { error: 'RecordNotFound' })
      return { data: { uri: wiki, value: { visibility: mode === 'private' ? 'private' : 'public' } } }
    },
    listRecords: async ({ collection }: { collection: string }) => {
      if (collection === 'wiki.pckt.policy') {
        if (mode === 'unknown') throw new Error('Disconnected')
        if (mode === 'archived') return { data: { records: [{ uri: 'policy', value: { wikiRef: wiki, archivedSlugs: ['home'] } }] } }
      }
      const notes = [home, other]
      if (collection === 'wiki.lichen.note') {
        return { data: { records: notes.map((uri) => ({ uri, value: { wikiRef: wiki, slug: uri.split('/').pop(), title: 'Maps' } })) } }
      }
      if (collection === 'wiki.lichen.noteRevision') {
        const records = notes.slice(mode === 'missing' ? 1 : 0).map((uri) => ({
          uri: uri + (mode === 'changed' ? '-different' : '-rev'),
          value: {
            noteRef: uri, diffFormat: mode === 'unanchored' ? 'diff-match-patch' : 'full-text',
            parentRevision: uri + '-prior', diff: mode === 'draft' ? '---\nstatus: draft\n---\nHidden' : 'Maps',
          },
        }))
        return { data: { records, cursor: mode === 'window' ? 'older' : undefined } }
      }
      return { data: { records: [] } }
    },
    applyWrites: vi.fn(async () => ({})),
    putRecord: vi.fn(async ({ rkey, swapRecord }: { rkey: string; swapRecord?: string | null }) => ({
      data: { uri: swapRecord === null ? 'at://' + owner + '/wiki.lichen.noteRevision/' + rkey : home + '-new', cid: 'cid' },
    })),
  }
  return { agent: { accountDid: owner, com: { atproto: { repo } } } as unknown as Agent, repo }
}

async function load(mode?: string) {
  const { agent, repo } = fixture(mode)
  const store = useLichenStore()
  await store.loadWiki(agent, owner, 'atlas', owner, handle)
  expect(store.error).toBeNull()
  return { store, agent, repo }
}

beforeEach(() => {
  setActivePinia(createPinia())
  rows.clear()
  handle = 'wiki' + ++count + '.example'
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 503 })))
  const local = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => local.get(key) ?? null,
    setItem: (key: string, value: string) => local.set(key, value),
  })
})
afterEach(() => vi.unstubAllGlobals())

it('shows articles before optional profile data and ignores a late profile from an earlier visit', async () => {
  let finish!: (profile: { data: Record<string, string> }) => void
  getProfile.mockReturnValueOnce(new Promise((resolve) => { finish = resolve }))
  const { store, agent } = await load()
  expect(store.notes[0].content).toBe('Maps')
  expect(store.ownerHandle).toBe(handle)

  getProfile.mockResolvedValueOnce({ data: { did: owner, displayName: 'Current' } })
  await store.loadWiki(agent, owner, 'atlas', null, 'alias.example')
  expect(store.profile?.displayName).toBe('Current')
  finish({ data: { did: owner, displayName: 'Outdated' } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(store.profile?.displayName).toBe('Current')
  expect(store.ownerHandle).toBe('alias.example')
})

it('keeps the profile handle available to imports that load by DID', async () => {
  const store = useLichenStore()
  getProfile.mockResolvedValueOnce({ data: { did: owner, handle } })
  await store.loadWiki(fixture().agent, owner, 'atlas', owner)
  expect(store.ownerHandle).toBe(handle)
})

it.each(['public', 'window'])('stores a cloneable %s snapshot and confirms the pin for the same wiki', async (mode) => {
  await load(mode)
  expect(await setPinned(handle, 'atlas', true, wiki)).toBe(true)
  expect(await isPinned(handle, 'atlas', wiki)).toBe(true)
  expect(await isPinned(handle, 'atlas', 'different')).toBe(false)
  expect(await setPinned(handle, 'atlas', false, 'different')).toBe(false)
  expect(await getWiki(handle, 'atlas')).toMatchObject({ pinned: true, access: 'public', pdsUrl: 'https://pds.example' })
  await setPinned(handle, 'atlas', false)
  expect(await isPinned(handle, 'atlas')).toBe(false)
})

it.each(['private', 'missing', 'unanchored', 'archived', 'unknown', 'draft'])('keeps %s data session-only', async (mode) => {
  await load(mode)
  expect(getPublicWikiCache(handle, 'atlas')).not.toBeNull()
  expect(await setPinned(handle, 'atlas', true)).toBe(false)
  expect(await getWiki(handle, 'atlas')).toBeNull()
})

it('protects pinned contributors during an AppView failure, but applies a confirmed page deletion', async () => {
  const { store, agent } = await load()
  const cached = (await getWiki(handle, 'atlas'))!
  cached.noteRecords.push({ ...cached.noteRecords[0], uri: contributor })
  cached.notesWithContent.push({ ...cached.notesWithContent[0], uri: contributor, latestRevisionUri: contributor + '-rev' })
  cached.revisionRecords.push({ ...cached.revisionRecords[0], uri: contributor + '-rev', noteRef: contributor })
  await putWiki(cached, { access: 'public', pinned: true })
  await putWiki({ ...getPublicWikiCache(handle, 'atlas')!, fetchedAt: Date.now() + 1 }, { access: 'public' })
  expect((await getWiki(handle, 'atlas'))?.noteRecords).toHaveLength(3)
  expect((await loadPublicWikiCache(handle, 'atlas', { allowStale: true }))?.noteRecords).toHaveLength(3)
  await store.removeNote(agent, store.notes[0])
  const after = (await getWiki(handle, 'atlas'))!
  expect(after.pinned).toBe(true)
  expect(after.notesWithContent.map((note) => note.uri)).toEqual([other, contributor])
  expect(after.revisionRecords.map((revision) => revision.noteRef)).toEqual([other, contributor])
})

it('rejects stale updates and never relabels a private pin as public', async () => {
  await load()
  const cached = (await getWiki(handle, 'atlas'))!
  await putWiki({ ...cached, fetchedAt: cached.fetchedAt - 1 }, { access: 'public' })
  expect((await getWiki(handle, 'atlas'))?.fetchedAt).toBe(cached.fetchedAt)
  rows.set(handle + ':atlas', { ...cached, access: 'private', pinned: true })
  await putWiki({ ...cached, fetchedAt: cached.fetchedAt + 1 }, { access: 'public' })
  expect(await getWiki(handle, 'atlas')).toMatchObject({ access: 'private', pinned: true })
})

it('keeps an unsynced edit visible to its owner and out of shared wiki copies', async () => {
  const { store, agent } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Title', 'Pending', '', handle, 'atlas')
  expect(store.notes[0]).toMatchObject({ title: 'Title', content: 'Pending' })
  expect(store.pendingForOwner(owner).map(item => item.content)).toEqual(['Pending'])
  expect(store.pendingForOwner('did:plc:other')).toEqual([])
  expect(store.pendingForOwner(null)).toEqual([])
  expect(store.confirmedText(home, owner)).toBe('Maps')
  expect(store.confirmedText(home, 'did:plc:other')).toBeNull()
  const cache = await loadPublicWikiCache(handle, 'atlas')
  expect(cache?.notesWithContent[0]).toMatchObject({ title: 'Maps', content: 'Maps' })
  expect(cache?.noteRecords[0].title).toBe('Maps')
  expect(getPublicWikiCache(handle, 'atlas')?.sessionOnly).toBe(true)
  expect(getPendingEdits()[0].content).toBe('Pending')
  expect((await getWiki(handle, 'atlas'))?.notesWithContent[0].content).toBe('Maps')
})

it.each([false, true])('preserves unrelated edits after a mocked purge with navigation=%s', async (navigate) => {
  const { store, repo, agent } = await load()
  repo.listRecords = async () => {
    if (navigate) store.currentWiki = { ...store.currentWiki!, uri: wiki + '-another' }
    store.notes[1].content = 'Unsaved'
    return { data: { records: [] } }
  }
  await store.purgeNoteHistory(agent, store.notes[0])
  expect(repo.applyWrites).toHaveBeenCalledOnce()
  expect(repo.putRecord).toHaveBeenCalledOnce()
  expect(store.notes[1].content).toBe('Unsaved')
  expect(store.notes[0].latestRevisionUri).toBe(home + (navigate ? '-rev' : '-new'))
  expect(store.revisions.map((revision) => revision.uri)).toContain(other + '-rev')
})

it('orders a pin and a withdrawal after a pending background snapshot', async () => {
  await load()
  const entry = getPublicWikiCache(handle, 'atlas')!
  const stored = await getWiki(handle, 'atlas')
  expect(stored?.pinned).toBe(false)

  let commit!: () => void
  const saving = putWiki(entry, { access: 'public' }, () => new Promise(resolve => {
    commit = () => {
      rows.set(wikiStoreKey(handle, 'atlas'), { ...stored!, pinned: false })
      resolve({ uri: wiki, pinned: false })
    }
  }))
  const pin = setPinned(handle, 'atlas', true, wiki)
  commit()
  await saving
  expect(await pin).toBe(true)
  expect(await isPinned(handle, 'atlas', wiki)).toBe(true)

  const refreshing = putWiki(entry, { access: 'public' }, () => new Promise(resolve => {
    commit = () => {
      rows.set(wikiStoreKey(handle, 'atlas'), { ...stored!, pinned: true })
      resolve({ uri: wiki, pinned: true })
    }
  }))
  const withdraw = withdrawPublicCopy(handle, 'atlas', wiki)
  commit()
  await Promise.all([refreshing, withdraw])
  expect(await getWiki(handle, 'atlas')).toBeNull()
})

it('withdraws a public pin when its owner changes visibility', async () => {
  const { store, agent } = await load()
  await setPinned(handle, 'atlas', true, wiki)
  await store.setWikiVisibility(agent, 'private')
  expect(getPublicWikiCache(handle, 'atlas')?.wiki?.visibility).toBe('private')
  expect(await getWiki(handle, 'atlas', Infinity, true)).toBeNull()
})

it('keeps later edits behind a waiting parent even when another page can sync', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'One', 'First')
  await store.queueOrSaveNoteEdit(agent, store.notes[1], 'Other', 'Separate page')
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Two', 'Second')
  vi.stubGlobal('navigator', { onLine: true })
  hasPending.mockReturnValueOnce(true)
  expect(await store.processOfflineQueue(agent)).toBe(1)
  expect(repo.putRecord).toHaveBeenCalledTimes(1)
  expect(getPendingEdits().map((edit) => edit.content)).toEqual(['First', 'Second'])
})

it('keeps archived pages out of session search and offline replay', async () => {
  const { store } = await load('archived')
  expect(store.archivedNotes.map((note) => note.uri)).toEqual([home])
  const cached = getPublicWikiCache(handle, 'atlas')!
  expect(cached.notesWithContent.map((note) => note.uri)).toEqual([other])
  expect(cached.noteRecords.map((note) => note.uri)).toEqual([other])
  expect(cached.revisionRecords.map((revision) => revision.noteRef)).toEqual([other])
})

it('replays the queued title and body after reconnecting in the same tab', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'New title', 'New body', 'Offline')
  vi.stubGlobal('navigator', { onLine: true })
  expect(await store.processOfflineQueue(agent)).toBe(1)
  expect(getPendingEdits()).toHaveLength(0)
  expect(repo.putRecord).toHaveBeenCalledWith(expect.objectContaining({
    record: expect.objectContaining({
      noteRef: home, parentRevision: home + '-rev', title: 'New title', diff: 'New body', diffFormat: 'full-text',
    }),
  }))
  expect(getPublicWikiCache(handle, 'atlas')?.sessionOnly).toBeFalsy()
})

it('retains queued edits in order when the first upload fails', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'One', 'First')
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Two', 'Second')
  vi.stubGlobal('navigator', { onLine: true })
  repo.putRecord.mockRejectedValueOnce(new Error('Interrupted'))
  expect(await store.processOfflineQueue(agent)).toBe(0)
  expect(getPendingEdits().map((edit) => edit.content)).toEqual(['First', 'Second'])
  expect(store.offlineIssues.get(getPendingEdits()[0].id)).toBe('failed')
  expect(store.syncingOffline).toBe(false)
  expect(await store.processOfflineQueue(agent)).toBe(2)
  expect(store.offlineIssues.size).toBe(0)
  expect(store.lastSync).toEqual({ wiki, count: 2 })
  expect(store.notes[0].content).toBe('Second')
  expect(getPublicWikiCache(handle, 'atlas')?.sessionOnly).toBeFalsy()
})

it('keeps a blank queued replacement from overwriting confirmed text', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await expect(store.queueOrSaveNoteEdit(agent, store.notes[0], 'Title', ' ')).rejects.toThrow(/blank/)
  expect(getPendingEdits()).toHaveLength(0)
  // A queued entry from an earlier client still needs the upload-time guard.
  queueEdit({ handle, wikiSlug: 'atlas', noteSlug: 'home', noteUri: home, title: 'Title',
    content: ' ', latestRevisionUri: home + '-rev' })
  vi.stubGlobal('navigator', { onLine: true })
  expect(await store.processOfflineQueue(agent)).toBe(0)
  expect(repo.putRecord).not.toHaveBeenCalled()
  expect(getPendingEdits()).toHaveLength(1)
})

it('retains a queued edit if the confirmed head changed', async () => {
  const { store, agent, repo } = await load()
  queueEdit({ handle, wikiSlug: 'atlas', noteSlug: 'home', noteUri: home, title: 'Title',
    content: 'Outdated', latestRevisionUri: 'older-head' })
  expect(await store.processOfflineQueue(agent)).toBe(0)
  expect(store.offlineIssues.get(getPendingEdits()[0].id)).toBe('conflict')
  expect(store.syncingOffline).toBe(false)
  expect(store.lastSync).toBeNull()
  expect(repo.putRecord).not.toHaveBeenCalled()
  expect(getPendingEdits()).toHaveLength(1)
})

it('saves the first edit and retries the remaining child against its new parent', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Map', 'First')
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Map', 'Second')
  vi.stubGlobal('navigator', { onLine: true })
  repo.putRecord.mockImplementationOnce(repo.putRecord.getMockImplementation()!)
    .mockRejectedValueOnce(new Error('Interrupted'))
  expect(await store.processOfflineQueue(agent)).toBe(1)
  const first = 'at://' + owner + '/wiki.lichen.noteRevision/' + repo.putRecord.mock.calls[0][0].rkey
  expect(getPendingEdits()).toMatchObject([{ content: 'Second', latestRevisionUri: first }])
  expect(store.notes[0].content).toBe('Second')
  expect(getPublicWikiCache(handle, 'atlas')?.notesWithContent[0].content).toBe('First')
  expect(getPublicWikiCache(handle, 'atlas')?.sessionOnly).toBe(true)
  expect(await store.processOfflineQueue(agent)).toBe(1)
  expect(repo.putRecord).toHaveBeenLastCalledWith(expect.objectContaining({
    record: expect.objectContaining({ parentRevision: first, diff: 'Second' }),
  }))
  expect(getPendingEdits()).toHaveLength(0)
})

it.each([false, true])('restores queued text only to the owner after reload, expired=%s', async (expired) => {
  const { store, agent } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Title', 'Pending')
  if (expired) vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 185 * 86400000)
  try {
    for (const viewer of [null, owner]) {
      setActivePinia(createPinia())
      const fresh = useLichenStore()
      await fresh.loadWiki(agent, owner, 'atlas', viewer, handle)
      expect(fresh.notes[0]).toMatchObject(viewer ? { title: 'Title', content: 'Pending' } : { title: 'Maps', content: 'Maps' })
    }
  } finally {
    vi.restoreAllMocks()
  }
})

it.each(['read', 'quota'])('retains the previous queued edit on a storage %s failure', async (mode) => {
  const { store, agent } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'One', 'First')
  const fail = () => { throw new DOMException('Unavailable', 'QuotaExceededError') }
  const spy = mode === 'read' ? vi.spyOn(localStorage, 'getItem') : vi.spyOn(localStorage, 'setItem')
  spy.mockImplementationOnce(fail)
  try {
    await expect(store.queueOrSaveNoteEdit(agent, store.notes[0], 'Two', 'Second')).rejects.toThrow()
    expect(store.error).toMatch(/offline/i)
    expect(getPendingEdits().map((item) => item.content)).toEqual(['First'])
    expect(store.notes[0].content).toBe('First')
  } finally {
    spy.mockRestore()
  }
})

it.each(['same', 'echo', 'warm', 'different', 'unavailable'])('reconciles an interrupted PUT only with an exact match (%s)', async (mode) => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Map', 'First')
  vi.stubGlobal('navigator', { onLine: true })
  if (mode === 'warm') await store.loadWiki(agent, owner, 'atlas', owner, handle)
  repo.putRecord.mockRejectedValueOnce(new Error('Response lost'))
  expect(await store.processOfflineQueue(agent)).toBe(0)
  const request = vi.mocked(agent.com.atproto.repo.putRecord).mock.calls[0][0]!
  const uri = 'at://' + owner + '/wiki.lichen.noteRevision/' + request.rkey
  const matches = mode === 'same' || mode === 'echo' || mode === 'warm'
  expect(request.swapRecord).toBeNull()
  if (mode === 'echo') {
    store.revisions.push({
      ...store.revisions[0], uri, noteRef: home, parentRevision: home + '-rev',
      diffFormat: 'full-text', diff: 'First', createdAt: String(request.record.createdAt),
    })
  }
  const read = vi.spyOn(repo, 'getRecord').mockImplementation(async () => {
    if (mode === 'unavailable') throw new Error('Disconnected')
    const value = { ...request.record, diff: matches ? 'First' : 'Someone else', visibility: 'public' }
    return { data: { uri, cid: 'first', value } }
  })
  expect(await store.processOfflineQueue(agent)).toBe(matches ? 1 : 0)
  expect(read).toHaveBeenCalledOnce()
  expect(repo.putRecord).toHaveBeenCalledOnce()
  expect(getPendingEdits()).toHaveLength(matches ? 0 : 1)
  expect(store.notes[0].latestRevisionUri).toBe(matches ? uri : home + '-rev')
})

it('keeps pending text private if storage becomes unavailable just after queueing', async () => {
  const { store, agent } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  const spy = vi.spyOn(localStorage, 'getItem').mockReturnValueOnce(null)
    .mockImplementationOnce(() => { throw new Error('Storage blocked') })
  try {
    await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Private title', 'Private body')
    expect(getPublicWikiCache(handle, 'atlas')?.notesWithContent[0]).toMatchObject({ title: 'Maps', content: 'Maps' })
  } finally {
    spy.mockRestore()
  }
})

it('never applies a pending edit to a different wiki with the same note and revision', async () => {
  const { store, agent, repo } = await load()
  queueEdit({ handle, wikiSlug: 'atlas', wikiUri: wiki + '-other', noteSlug: 'home', noteUri: home,
    title: 'Not here', content: 'Another wiki', latestRevisionUri: home + '-rev' })
  expect(store.pendingForOwner(owner)).toEqual([])
  expect(await store.processOfflineQueue(agent)).toBe(0)
  expect(store.notes[0].content).toBe('Maps')
  expect(repo.putRecord).not.toHaveBeenCalled()
})

it('keeps the edit queued on an unexpected PUT response URI', async () => {
  const { store, agent, repo } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Maps', 'First')
  vi.stubGlobal('navigator', { onLine: true })
  repo.putRecord.mockResolvedValueOnce({ data: { uri: 'wrong', cid: 'cid' } })
  expect(await store.processOfflineQueue(agent)).toBe(0)
  expect(getPendingEdits()).toHaveLength(1)
  expect(store.notes[0].latestRevisionUri).toBe(home + '-rev')
})

it.each(['null', 'not JSON', '[null]'])('refuses to overwrite a damaged queue (%s)', (raw) => {
  const key = 'pckt.wiki.offline-queue'
  localStorage.setItem(key, raw)
  expect(() => queueEdit({ handle, wikiSlug: 'atlas', noteSlug: 'home', noteUri: home, title: 'New',
    content: 'New', latestRevisionUri: null })).toThrow()
  expect(localStorage.getItem(key)).toBe(raw)
})

it.each(['private', 'unknown', 'deleted', 'different owner'])('rejects a cache-only load for %s', async (mode) => {
  const { store } = await load(mode)
  const cached = getPublicWikiCache(handle, 'atlas')!
  if (mode === 'deleted') cached.wiki!.deletedAt = new Date().toISOString()
  if (mode === 'different owner') cached.wiki!.ownerDid = 'did:plc:another'
  store.reset()
  await store.loadWiki(null, owner, 'atlas', null, handle)
  expect(store.notes).toEqual([])
  expect(store.error).toBeTruthy()
})

it('revalidates the parent after a cold offline visit before uploading', async () => {
  const { store, agent } = await load()
  vi.stubGlobal('navigator', { onLine: false })
  await store.queueOrSaveNoteEdit(agent, store.notes[0], 'Private', 'Offline text')
  const remote = fixture('changed')
  store.reset()
  await store.loadWiki(remote.agent, owner, 'atlas', owner, handle)
  expect(store.notes[0].content).toBe('Offline text')
  vi.stubGlobal('navigator', { onLine: true })
  expect(await store.processOfflineQueue(remote.agent)).toBe(0)
  expect(store.notes[0].latestRevisionUri).toBe(home + '-different')
  expect(getPendingEdits()[0].content).toBe('Offline text')
  expect(remote.repo.putRecord).not.toHaveBeenCalled()
})

it('never replaces an existing page from a missing-page shortcut', async () => {
  const { store, agent, repo } = await load()
  await expect(store.createNoteWithSlug(agent, 'home', 'Home', 'New text', undefined, undefined, { createOnly: true }))
    .rejects.toThrow(/already exists/)
  expect(repo.putRecord).not.toHaveBeenCalled()
  expect(store.notes[0].content).toBe('Maps')
})

it('warms only a fresh public pin for the verified identity and respects invalidation', async () => {
  await load()
  const entry = (await getWiki(handle, 'atlas'))!
  const fresh = 'new-tab.example'
  await putWiki({ ...entry, handle: fresh }, { pinned: true, access: 'public' })
  await warmPinnedReader(fresh, 'atlas', Promise.resolve('did:plc:different'))
  expect(getPublicWikiCache(fresh, 'atlas')).toBeNull()
  await warmPinnedReader(fresh, 'atlas', Promise.resolve(owner))
  expect(getPublicWikiCache(fresh, 'atlas')?.wiki?.uri).toBe(wiki)
  clearPublicWikiCache(fresh, 'atlas')
  await warmPinnedReader(fresh, 'atlas', Promise.resolve(owner))
  expect(getPublicWikiCache(fresh, 'atlas')).toBeNull()
})
