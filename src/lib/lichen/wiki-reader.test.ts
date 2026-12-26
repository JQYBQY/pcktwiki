import type { Agent } from '@atproto/api'
import { expect, it, vi } from 'vitest'
import { publicMirror, readArticle } from './wiki-reader'

const did = 'did:plc:test'
const handle = 'atlas.example'
const wiki = 'at://' + did + '/wiki.lichen.wiki/atlas'

function fixture(overrides: Record<string, unknown> = {}, returnedUri = wiki) {
  const notes = ['other', 'home', 'draft', 'archived', 'branch:home:work', 'deleted']
    .map((slug, i) => ({
      uri: 'at://' + did + '/wiki.lichen.note/' + i,
      value: { slug: i ? slug : 'home', title: slug, wikiRef: i ? wiki : wiki + '-other' },
    }))
  const revisions = notes.map(({ uri, value }, i) => ({
    uri: uri + '-current',
    value: {
      noteRef: uri, diffFormat: 'full-text', createdAt: '2026-09-01T00:00:00Z',
      diff: i === 1 ? 'Current' : (i === 2 ? '---\nstatus: draft\n---\n' : '') + 'withdrawn',
      status: value.slug === 'deleted' ? 'deleted' : 'live', message: 'withdrawn',
    },
  }))
  const records: Record<string, unknown[]> = {
    'wiki.lichen.note': notes,
    'wiki.lichen.noteRevision': [...revisions, {
      uri: 'previous',
      value: { noteRef: notes[1].uri, createdAt: '2026-01-01T00:00:00Z', diffFormat: 'full-text', diff: 'withdrawn' },
    }],
    'wiki.pckt.policy': [
      { uri: 'first', value: { wikiRef: wiki, archivedSlugs: [] } },
      { uri: 'policy', value: { wikiRef: wiki, archivedSlugs: ['archived'] } },
    ],
  }
  const listRecords = vi.fn(async ({ collection }: { collection: string }) => ({ data: { records: records[collection] ?? [] } }))
  const getRecord = async () => ({ data: { uri: returnedUri, value: { name: 'Atlas', visibility: 'public', ...overrides } } })
  const agent = { com: { atproto: { repo: { getRecord, listRecords } } } } as unknown as Agent
  return { agent, listRecords, records }
}

it('reads only the requested wiki and mirrors the current public page without older text', async () => {
  const { agent } = fixture()
  expect(await readArticle(agent, did, 'atlas', 'home')).toBe('Current')
  const result = await publicMirror(agent, handle, did, 'atlas')
  expect(result.notesWithContent.map((page) => page.content)).toEqual(['Current'])
  expect(result.noteRecords).toHaveLength(1)
  expect(result.revisionRecords).toHaveLength(1)
  expect(JSON.stringify(result)).not.toContain('withdrawn')
})

it.each([{ visibility: 'private' }, { visibility: undefined }, { deletedAt: 'yesterday' }, { redirectSlug: 'new' }])(
  'rejects an ineligible mirror before fetching its articles (%o)', async (fields) => {
    const { agent, listRecords } = fixture(fields)
    await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow()
    expect(listRecords).not.toHaveBeenCalled()
  },
)

it('stops generation on an unavailable policy or incomplete article', async () => {
  const { agent, records, listRecords } = fixture()
  listRecords.mockRejectedValueOnce(new Error('offline'))
  await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow('offline')
  records['wiki.lichen.noteRevision'] = []
  await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow('Incomplete history')
})

it('does not publish when the archive policy cursor repeats', async () => {
  const { agent, listRecords } = fixture()
  const page = { data: { records: [], cursor: 'stuck' } }
  listRecords.mockResolvedValueOnce(page).mockResolvedValueOnce(page)
  await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow(/cursor/)
})

it('rejects a public record returned for a different wiki', async () => {
  const { agent, listRecords } = fixture({}, wiki + '-other')
  await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow()
  expect(listRecords).not.toHaveBeenCalled()
})

it('refuses deleted articles and incomplete replays even when an older snapshot is available', async () => {
  const { agent, records } = fixture()
  await expect(readArticle(agent, did, 'atlas', 'deleted')).rejects.toThrow('No live note')
  records['wiki.lichen.noteRevision'].push({
    uri: 'broken',
    value: { noteRef: 'at://' + did + '/wiki.lichen.note/1', diffFormat: 'diff-match-patch',
      diff: 'invalid patch', createdAt: '2026-10-01T00:00:00Z' },
  })
  await expect(readArticle(agent, did, 'atlas', 'home')).rejects.toThrow('Incomplete history')
  await expect(publicMirror(agent, handle, did, 'atlas')).rejects.toThrow('Incomplete history')
})
