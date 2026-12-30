import { beforeEach, expect, it, vi } from 'vitest'
import type { Router } from 'vue-router'
import { useUnifiedNotifications } from './useUnifiedNotifications'

const mocks = vi.hoisted(() => ({
  auth: { agent: { accountDid: 'did:a' }, did: 'did:a', handle: 'a.test' },
  watch: { loadNotifications: vi.fn(), notifications: { value: [] as unknown[] }, isRead: () => false, markAllRead: vi.fn() },
  forum: { load: vi.fn(), rows: { value: [] as unknown[] }, markAllRead: vi.fn() },
  listRequests: vi.fn(),
  approveRequest: vi.fn(),
  denyRequest: vi.fn(),
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('@/stores/lichen', () => ({
  useLichenStore: () => ({ activeWikis: [{ ownerDid: 'did:a', uri: 'atlas', name: 'Atlas', slug: 'atlas' }] }),
}))
vi.mock('./useWatchNotifications', () => ({ useWatchNotifications: () => mocks.watch }))
vi.mock('./useForumNotifications', () => ({ useForumNotifications: () => mocks.forum }))
vi.mock('@/lib/lichen/member-requests', () => ({
  listIncomingMemberRequests: mocks.listRequests,
  approveMemberRequest: mocks.approveRequest,
  denyMemberRequest: mocks.denyRequest,
}))
vi.mock('@/lib/lichen/suggestions-remote', () => ({ listIncomingSuggestions: async () => [] }))
vi.mock('@/lib/notifications', () => ({ notificationHeadline: () => 'Edit', notificationPath: () => '/atlas' }))
beforeEach(() => {
  mocks.watch.notifications.value = []
  mocks.forum.rows.value = []
  mocks.listRequests.mockResolvedValue([])
  mocks.auth.agent = { accountDid: 'did:a' }
  mocks.auth.did = 'did:a'
})

it('shows newly fetched rows on the first open and keeps a slow forum from blocking the rest', async () => {
  const state = useUnifiedNotifications({} as Router)
  const listNotifications = vi.fn()
  const getFollows = vi.fn()
  const updateSeen = vi.fn()
  Object.assign(mocks.auth.agent, { app: { bsky: { notification: { listNotifications, updateSeen }, graph: { getFollows } } } })
  let reply!: () => void
  mocks.forum.load.mockImplementationOnce(() => new Promise<void>((resolve) => {
    reply = () => {
      mocks.forum.rows.value = [{ rootPost: 'post', bskyUrl: 'https://example.test/post/1', replies: 2, seen: 1 }]
      resolve()
    }
  }))
  mocks.watch.loadNotifications.mockImplementationOnce(async () => {
    await Promise.resolve()
    mocks.watch.notifications.value = [{ id: 'edit', wikiName: 'Atlas', createdAt: '2026-01-01' }]
  })
  mocks.listRequests.mockResolvedValueOnce([{ uri: 'request', wikiRef: 'atlas' }])
  const done = state.load()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(state.rows.value.map((row) => row.id)).toEqual(['edit'])
  expect(state.joinRequests.totalPending.value).toBe(1)
  expect(state.joinRequests.groups.value[0]?.wiki.name).toBe('Atlas')
  state.markAllRead()
  reply()
  await done
  expect(listNotifications).not.toHaveBeenCalled()
  expect(getFollows).not.toHaveBeenCalled()
  expect(updateSeen).not.toHaveBeenCalled()
  expect(state.rows.value.find((row) => row.id === 'edit')?.read).toBe(true)
  expect(state.rows.value.find((row) => row.id === 'forum:post')?.read).toBe(false)
  expect(state.loading.value).toBe(false)
})

it('drops a delayed result from an earlier account after reopening', async () => {
  const state = useUnifiedNotifications({} as Router)
  let finish!: () => void
  mocks.forum.load.mockImplementationOnce(() => new Promise<void>((resolve) => {
    finish = () => {
      mocks.forum.rows.value = [{ rootPost: 'old', bskyUrl: 'https://example.test/old', replies: 1, seen: 0 }]
      resolve()
    }
  }))
  const old = state.load()
  await new Promise((resolve) => setTimeout(resolve, 0))
  mocks.auth.agent = { accountDid: 'did:b' }
  mocks.auth.did = 'did:b'
  mocks.watch.notifications.value = [{ id: 'current', wikiName: 'Atlas', createdAt: '2026-01-02' }]
  await state.load()
  finish()
  await old
  expect(state.rows.value.map((row) => row.id)).toEqual(['current'])
})

it('keeps other sources usable after a watch request fails', async () => {
  const state = useUnifiedNotifications({} as Router)
  mocks.watch.loadNotifications.mockRejectedValueOnce(new Error('unreachable'))
  mocks.forum.rows.value = [{ rootPost: 'thread', bskyUrl: 'https://example.test/thread', replies: 1, seen: 0 }]
  await state.load()
  expect(state.rows.value.map((row) => row.id)).toEqual(['forum:thread'])
  expect(state.loading.value).toBe(false)
})
