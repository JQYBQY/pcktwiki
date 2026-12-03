import { describe, expect, it, vi } from 'vitest'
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
    })!
    const expected = buildNoteContents(result.revisions).get('changed')!
    expect(result.content).toBe('Updated')
    expect(result.content).toBe(expected.content)
    expect(result.latestRevisionUri).toBe(expected.latestRevisionUri)
    expect(result.revisions.slice(0, 2)).toEqual(revisions)
  })
})
