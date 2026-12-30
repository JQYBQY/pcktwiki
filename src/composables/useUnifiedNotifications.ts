import { computed, ref } from 'vue'
import type { Router } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { useWatchNotifications } from '@/composables/useWatchNotifications'
import { useForumNotifications } from '@/composables/useForumNotifications'
import { useMemberRequestNotifications } from '@/composables/useMemberRequestNotifications'
import { listIncomingSuggestions } from '@/lib/lichen/suggestions-remote'
import { notificationHeadline, notificationPath } from '@/lib/notifications'
import { stackWikiChangeRows, type UnifiedNotification } from '@/lib/notifications-unified'

export function useUnifiedNotifications(router: Router) {
  const auth = useAuthStore()
  const lichen = useLichenStore()

  const watch = useWatchNotifications()
  const forum = useForumNotifications()
  const reviews = useMemberRequestNotifications()

  const rows = ref<UnifiedNotification[]>([])
  const loading = ref(false)
  const unreadCount = computed(() => rows.value.filter((row) => !row.read).length)

  let loadVersion = 0
  let account: string | null | undefined

  async function load() {
    const version = ++loadVersion
    const { agent, did } = auth
    if (account !== did) rows.value = []
    account = did
    const current = () => loadVersion === version && auth.agent === agent && auth.did === did
    loading.value = true
    let published = false

    // Each source publishes once. Keep any read actions made while another source was loading.
    function publish(items: UnifiedNotification[]) {
      if (!current() || !items.length) return
      rows.value = stackWikiChangeRows(published ? [...rows.value, ...items] : items)
      published = true
    }

    async function loadWatched() {
      await watch.loadNotifications()
      publish(watch.notifications.value.map((notification): UnifiedNotification => ({
        id: notification.id,
        source: 'wiki',
        kind: 'wiki-change',
        createdAt: notification.createdAt,
        headline: notificationHeadline(notification),
        detail: notification.detail,
        meta: notification.wikiName,
        href: notificationPath(notification),
        read: watch.isRead(notification.id),
      })))
    }

    async function loadForum() {
      if (!agent) return
      await forum.load(agent)
      publish(forum.rows.value.map((row) => ({
        id: `forum:${row.rootPost}`,
        source: 'forum',
        kind: 'forum-reply',
        createdAt: '',
        headline: `${row.replies} repl${row.replies === 1 ? 'y' : 'ies'}${
          row.replies > row.seen ? ` (${row.replies - row.seen} new)` : ''
        }`,
        detail: `${row.excerpt}…`,
        meta: `on Bluesky · @${row.author}`,
        href: null,
        externalHref: row.bskyUrl,
        read: row.replies <= row.seen,
      })))
    }

    async function loadReviews() {
      if (!agent) return
      if (!lichen.activeWikis.length) await lichen.loadOwnerWikis(agent)
      if (!current()) return
      const owned = lichen.activeWikis.filter((wiki) => wiki.ownerDid === did)
      if (!owned.length) return
      await reviews.loadForWikis(agent, owned)
      if (!current()) return
      const items: UnifiedNotification[] = []
      for (const wiki of owned) {
        if (!current()) return
        const pending = reviews.pendingByWiki.value[wiki.uri]?.length ?? 0
        if (pending) {
          items.push({
            id: `review:join:${wiki.slug}`,
            source: 'review',
            kind: 'review',
            createdAt: new Date().toISOString(),
            headline: `${pending} join request${pending === 1 ? '' : 's'}`,
            meta: wiki.name,
            href: auth.handle ? `/@${auth.handle}/${wiki.slug}/settings` : null,
            read: false,
          })
        }
        try {
          const suggestions = await listIncomingSuggestions(agent, wiki.uri)
          if (!current()) return
          if (suggestions.length) {
            items.push({
              id: `review:sugg:${wiki.slug}`,
              source: 'review',
              kind: 'review',
              createdAt: new Date().toISOString(),
              headline: `${suggestions.length} suggested edit${suggestions.length === 1 ? '' : 's'}`,
              meta: wiki.name,
              href: auth.handle ? `/@${auth.handle}/${wiki.slug}/suggestions` : null,
              read: false,
            })
          }
        } catch {
          // skip unreachable wikis
        }
      }
      publish(items)
    }

    await Promise.allSettled([loadWatched(), loadForum(), loadReviews()])
    if (current() && !published) rows.value = []
    if (version === loadVersion) loading.value = false
  }

  function markAllRead() {
    watch.markAllRead()
    forum.markAllRead()
    rows.value = rows.value.map(row => ({ ...row, read: true }))
  }

  function openRow(row: UnifiedNotification): void {
    if (row.externalHref) {
      window.open(row.externalHref, '_blank', 'noopener,noreferrer')
      return
    }
    if (row.href) {
      void router.push(row.href)
    }
  }

  return { rows, loading, unreadCount, load, markAllRead, openRow }
}
