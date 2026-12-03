import { describe, expect, it, vi } from 'vitest'
import { mergePrivateWikiNotes } from '@/lib/lichen/appview-notes'
import { getRepoReadAgent } from '@/lib/atproto/pds'
import { listNotes, listRecentRevisions } from '@/lib/atproto/lichen'
import type { LichenMembershipRecord, LichenWikiRecord } from '@/types/lichen'

vi.mock('@/lib/atproto/pds', () => ({ getRepoReadAgent: vi.fn() }))
vi.mock('@/lib/atproto/lichen', () => ({ listNotes: vi.fn(), listRecentRevisions: vi.fn() }))

const wiki: LichenWikiRecord = {
  uri: 'at://did:plc:owner/wiki.lichen.wiki/wiki', cid: '', ownerDid: 'did:plc:owner',
  slug: 'wiki', name: 'Members wiki', visibility: 'private', language: 'en', createdAt: '',
}
const memberships: LichenMembershipRecord[] = [{
  uri: 'at://did:plc:owner/wiki.lichen.membership/m', cid: '', wikiRef: wiki.uri,
  memberDid: 'did:plc:writer', role: 'contributor', createdAt: '',
}]

describe('private Lichen wiki records', () => {
  it('does not read member repos for an unknown viewer', async () => {
    vi.mocked(getRepoReadAgent).mockClear()
    await mergePrivateWikiNotes(wiki, [], [], memberships, 'did:plc:stranger')
    expect(getRepoReadAgent).not.toHaveBeenCalled()
  })

  it('includes contributor records for an authorized viewer and keeps other wikis out', async () => {
    const note = {
      uri: 'at://did:plc:writer/wiki.lichen.note/n', cid: '', slug: 'new', title: 'New page',
      wikiRef: wiki.uri, createdAt: '',
    }
    vi.mocked(listNotes).mockResolvedValue([note, { ...note, wikiRef: 'other' }])
    vi.mocked(listRecentRevisions).mockResolvedValue({ complete: true, records: [] })
    const result = await mergePrivateWikiNotes(wiki, [], [], memberships, wiki.ownerDid)
    expect(getRepoReadAgent).toHaveBeenCalledWith('did:plc:writer')
    expect(result.noteRecords).toEqual([note])
  })
})
