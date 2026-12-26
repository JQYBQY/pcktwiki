import { create } from '@atcute/tid'
import type { Agent } from '@atproto/api'
import { afterEach, expect, it, vi } from 'vitest'
import { listMissingNoteRevisions, listRecentRevisions } from './lichen'
import { getRepoReadAgent } from './pds'
import { buildNoteContents } from '@/lib/lichen/revisions'
import { loadDirectoryStats } from '@/lib/lichen/wiki-directory'

vi.mock('./pds', () => ({ getRepoReadAgent: vi.fn() }))

afterEach(() => vi.unstubAllGlobals())

const did = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const note = `at://${did}/wiki.lichen.note/3lv6scxggrh2a`
const timestamp = (index: number) => Date.UTC(2026, 0, 1, 0, 0, index)
const uri = (index: number) => `at://${did}/wiki.lichen.noteRevision/${create(timestamp(index) * 1000, 1)}`

function history(anchor: number, length = 201) {
  const records = Array.from({ length }, (_, index) => ({
    uri: uri(index),
    value: {
      noteRef: note,
      parentRevision: index ? uri(index - 1) : undefined,
      diffFormat: index <= anchor ? 'full-text' : 'diff-match-patch',
      diff: index <= anchor ? String(index) : '',
      createdAt: new Date(timestamp(index)).toISOString(),
    },
  }))
  // A PDS orders by decreasing record key unless reverse is requested.
  const listRecords = vi.fn(async ({ collection, cursor, limit, reverse }: {
    collection: string; cursor?: string; limit: number; reverse?: boolean
  }) => {
    if (collection !== 'wiki.lichen.noteRevision') return { data: { records: [] } }
    const start = cursor ? Number(cursor.slice(5)) : 0
    const page = (reverse ? records : [...records].reverse()).slice(start, start + limit)
    return { data: { records: page, cursor: page.length ? `next+${start + page.length}` : undefined } }
  })
  const agent = { com: { atproto: { repo: { listRecords } } } } as unknown as Agent
  return { agent, listRecords }
}

it('waits for the complete metadata list when the initial anchors can cover every known URI', async () => {
  const { agent, listRecords } = history(0)
  const existing = Array.from({ length: 300 }, (_, i) => ({
    uri: uri(i), noteRef: note + i, diffFormat: 'full-text', diff: 'Body', cid: '', createdAt: '',
  }))
  const known = new Set(existing.slice(0, 201).map((row) => row.noteRef))
  const notesDone = Promise.resolve().then(() => {
    for (const row of existing) known.add(row.noteRef)
  })
  const result = await listMissingNoteRevisions(agent, did, 'next+300', known, existing, () => true, undefined, { notesDone })
  expect(result).toEqual([])
  expect(listRecords).not.toHaveBeenCalled()
})

it('renders the newest full text when the revision history spans several pages', async () => {
  const { agent, listRecords } = history(200)
  const { records, complete } = await listRecentRevisions(agent, did)
  expect(buildNoteContents(records).get(note)?.content).toBe('200')
  expect(complete).toBe(false)
  expect(listRecords).toHaveBeenCalledOnce()
})

it('follows the older page cursor when the newest page has no replay anchor', async () => {
  const { agent, listRecords } = history(50)
  const { records, complete } = await listRecentRevisions(agent, did)
  expect(listRecords).toHaveBeenCalledTimes(2)
  expect(buildNoteContents(records).get(note)).toMatchObject({ content: '50', latestRevisionUri: uri(200) })
  expect(complete).toBe(false)
})

it('dates live directory activity from the newest revision', async () => {
  vi.stubGlobal('localStorage', undefined)
  vi.mocked(getRepoReadAgent).mockResolvedValue(history(200).agent)
  const stats = await loadDirectoryStats([did])
  expect(stats[did].lastActivity).toBe(new Date(timestamp(200)).toISOString())
})

it('stops at a repeated cursor without claiming to have the full history', async () => {
  const diff = { uri: uri(3), value: { noteRef: note, parentRevision: uri(2) } }
  const listRecords = vi.fn()
    .mockResolvedValueOnce({ data: { records: [diff], cursor: 'stuck' } })
    .mockResolvedValueOnce({ data: { records: [diff], cursor: 'stuck' } })
    .mockRejectedValue(new Error('Unbounded reads'))
  const agent = { com: { atproto: { repo: { listRecords } } } } as unknown as Agent
  const result = await listRecentRevisions(agent, did)
  expect(listRecords).toHaveBeenCalledTimes(2)
  expect(result.complete).toBe(false)
  expect(result.cursor).toBeUndefined()
})

it('does not follow changing cursors through empty pages', async () => {
  const listRecords = vi.fn()
    .mockResolvedValueOnce({ data: { records: [], cursor: 'empty-1' } })
    .mockResolvedValueOnce({ data: { records: [], cursor: 'empty-2' } })
    .mockRejectedValue(new Error('Unbounded reads'))
  const agent = { com: { atproto: { repo: { listRecords } } } } as unknown as Agent
  expect(await listRecentRevisions(agent, did)).toEqual({ records: [], complete: false })
  expect(listRecords).toHaveBeenCalledOnce()
  listRecords.mockClear()
  const older = await listMissingNoteRevisions(agent, did, 'next', new Set([note]), [], () => true)
  expect(older).toEqual([])
  expect(listRecords).toHaveBeenCalledOnce()
})

it('reaches an anchor beyond the initial 400 unanchored revisions', async () => {
  const { agent, listRecords } = history(50, 501)
  const recent = await listRecentRevisions(agent, did)
  const older = await listMissingNoteRevisions(agent, did, recent.cursor, new Set([note]), recent.records, () => true)
  expect(listRecords).toHaveBeenCalledTimes(5)
  const current = buildNoteContents([...recent.records, ...older]).get(note)
  expect(current).toMatchObject({ content: '50', latestRevisionUri: uri(500), damaged: [] })
})

it('does not resume a history scan when a cursor crosses the initial page boundary twice', async () => {
  const patch = { uri: uri(3), value: { noteRef: note, parentRevision: uri(2) } }
  const root = { uri: uri(2), value: { noteRef: note, diffFormat: 'full-text', diff: 'Initial' } }
  const listRecords = vi.fn()
    .mockResolvedValueOnce({ data: { records: [patch], cursor: 'a' } })
    .mockResolvedValueOnce({ data: { records: [root], cursor: 'b' } })
    .mockResolvedValueOnce({ data: { records: [root], cursor: 'a' } })
    .mockRejectedValue(new Error('Repeated read'))
  const agent = { com: { atproto: { repo: { listRecords } } } } as unknown as Agent
  const scan = { records: [], seen: new Set<string>(), cursor: undefined }
  const recent = await listRecentRevisions(agent, did, { scan })
  await listMissingNoteRevisions(agent, did, recent.cursor, new Set([note, note + '-other']), recent.records, () => true, scan)
  expect(listRecords).toHaveBeenCalledTimes(3)
  expect(scan.cursor).toBeUndefined()
})
