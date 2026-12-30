import type { Agent } from '@atproto/api'
import { expect, it, vi } from 'vitest'
import { updatePolicyRecord } from './collab'

it('updates forum rules without dropping other policy fields or overwriting a newer version', async () => {
  const repo = 'did:plc:owner'
  const uri = `at://${repo}/wiki.pckt.policy/policy`
  const wikiRef = `at://${repo}/wiki.lichen.wiki/atlas`
  const createdAt = '2026-01-01T00:00:00.000Z'
  const putRecord = vi.fn().mockResolvedValue({ data: { uri, cid: 'next-cid' } })
  const agent = { com: { atproto: { repo: { putRecord } } } } as unknown as Agent
  const policy = {
    uri, cid: 'current-cid', wikiRef, createdAt,
    editAccess: 'members' as const, imageMode: 'approved' as const, forumEnabled: true,
    archivedSlugs: ['old-page'], forumHiddenPosts: ['hidden-post'],
  }

  const result = await updatePolicyRecord(agent, policy, { forumEnabled: false })

  expect(putRecord).toHaveBeenCalledWith({
    repo, rkey: 'policy', collection: 'wiki.pckt.policy', swapRecord: 'current-cid',
    record: {
      $type: 'wiki.pckt.policy', wikiRef, createdAt,
      editAccess: 'members', imageMode: 'approved', forumEnabled: false,
      archivedSlugs: ['old-page'], forumHiddenPosts: ['hidden-post'],
    },
  })
  expect(result.cid).toBe('next-cid')
})
