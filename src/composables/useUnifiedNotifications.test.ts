import { beforeEach, expect, it, vi } from 'vitest'
import type { Router } from 'vue-router'
import { useUnifiedNotifications } from './useUnifiedNotifications'

const mocks = vi.hoisted(() => ({
  auth: { agent: { accountDid: 'did:a' }, did: 'did:a', handle: 'a.test' },
  watch: { loadNotifications: vi.fn(), notifications: { value: [] as unknown[] }, isRead: () => false, markAllRead: vi.fn() },
  forum: { load: vi.fn(), rows: { value: [] as unknown[] }, markAllRead: vi.fn() },
  reviews: { loadForWikis: vi.fn(), pendingByWiki: { value: {} } },
  social: vi.fn(),
}))
vi.mock('@/stores/auth', () => ({ useAuthStore: () => mocks.auth }))
vi.mock('@/stores/lichen', () => ({
  useLichenStore: () => ({ activeWikis: [{ ownerDid: 'did:a', uri: 'atlas', name: 'Atlas', slug: 'atlas' }] }),
}))
vi.mock('./useWatchNotifications', () => ({ useWatchNotifications: () => mocks.watch }))
vi.mock('./useForumNotifications', () => ({ useForumNotifications: () => mocks.forum }))
vi.mock('./useMemberRequestNotifications', () => ({ useMemberRequestNotifications: () => mocks.reviews }))
vi.mock('@/lib/lichen/suggestions-remote', () => ({ listIncomingSuggestions: async () => [] }))
vi.mock('@/lib/notifications', () => ({ notificationHeadline: () => 'Edit', notificationPath: () => '/atlas' }))
vi.mock('@/lib/notifications-unified', async (original) => ({
  ...await original<typeof import('@/lib/notifications-unified')>(), fetchBlueskyNotifications: mocks.social,
}))

beforeEach(() => {
  mocks.watch.notifications.value = []
  mocks.forum.rows.value = []
  mocks.reviews.pendingByWiki.value = {}
  mocks.auth.agent = { accountDid: 'did:a' }
  mocks.auth.did = 'did:a'
  mocks.social.mockResolvedValue({ rows: [], newestSeenAt: null })
})

it('shows newly fetched rows on the first open and keeps a slow forum from blocking the rest', async () => {
  const state = useUnifiedNotifications({} as Router)
  let seen!: () => void
  const updateSeen = vi.fn(() => new Promise<void>((resolve) => { seen = resolve }))
  Object.assign(mocks.auth.agent, { app: { bsky: { notification: { updateSeen } } } })
  mocks.social.mockResolvedValueOnce({ rows: [], newestSeenAt: '2026-01-01' })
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
  mocks.reviews.loadForWikis.mockImplementationOnce(async () => {
    await Promise.resolve()
    mocks.reviews.pendingByWiki.value = { atlas: [{ uri: 'request' }] }
  })
  const done = state.load()
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(state.rows.value.map((row) => row.id).sort()).toEqual(['edit', 'review:join:atlas'])
  const marking = state.markAllRead()
  expect(updateSeen).toHaveBeenCalledOnce()
  reply()
  await done
  seen()
  await marking
  expect(state.rows.value.find((row) => row.id === 'edit')?.read).toBe(true)
  expect(state.rows.value.find((row) => row.id === 'forum:post')?.read).toBe(false)
  expect(state.loading.value).toBe(false)
})

it('drops a delayed result from an earlier account after reopening', async () => {
  const state = useUnifiedNotifications({} as Router)
  let finish!: () => void
  mocks.social.mockImplementationOnce(() => new Promise((resolve) => {
    finish = () => resolve({ rows: [{ id: 'old', createdAt: '2026-01-01' }] })
  }))
  const old = state.load()
  await new Promise((resolve) => setTimeout(resolve, 0))
  mocks.auth.agent = { accountDid: 'did:b' }
  mocks.auth.did = 'did:b'
  mocks.social.mockResolvedValueOnce({ rows: [{ id: 'current', createdAt: '2026-01-02' }] })
  await state.load()
  finish()
  await old
  expect(state.rows.value.map((row) => row.id)).toEqual(['current'])
})

it('keeps other sources usable after a watch request fails', async () => {
  const state = useUnifiedNotifications({} as Router)
  mocks.watch.loadNotifications.mockRejectedValueOnce(new Error('unreachable'))
  mocks.social.mockResolvedValueOnce({ rows: [{ id: 'social', createdAt: '2026-01-02' }] })
  await state.load()
  expect(state.rows.value.map((row) => row.id)).toEqual(['social'])
  expect(state.loading.value).toBe(false)
})
