import { createRouter, createWebHistory } from 'vue-router'
import { pinia } from '@/pinia'
import { useAuthStore } from '@/stores/auth'
import { resolveHandleToDid } from '@/lib/atproto/auth'
import { warmPinnedReader } from '@/lib/lichen/wiki-cache'
import { isOnline } from '@/lib/offline-queue'
import { applyHostRouting } from '@/lib/host-routing'
import { resolveAtPermalink } from './permalink'
import { routes } from './routes'

// Rewrite handle domains before Vue Router snapshots the initial location.
applyHostRouting()

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
  scrollBehavior(to, _from, savedPosition) {
    if (savedPosition) return savedPosition
    if (to.hash) return { el: to.hash, top: 80, behavior: 'smooth' }
    return { top: 0 }
  },
})

router.beforeEach(async (to) => {
  if (typeof to.query.at === 'string') {
    const target = await resolveAtPermalink(to.query.at)
    if (target) return { ...target, replace: true }
  }
  const auth = useAuthStore(pinia)
  if ((to.meta.domainWiki || to.name === 'wiki-home' || to.name === 'wiki-note' || to.name === 'note-history') && isOnline()) {
    // Share the verified identity lookup with the loader while the route downloads.
    const handle = String(to.meta.domainWiki?.handle ?? to.params.handle)
    const identity = resolveHandleToDid(handle)
    void identity.catch(() => {})
    if (to.name !== 'note-history' && !auth.isAuthenticated) {
      void warmPinnedReader(handle, String(to.meta.domainWiki?.wikiSlug ?? to.params.wikiSlug), identity).catch(() => {})
    }
  }
  if (to.meta.requiresAuth) {
    if (auth.loading) await auth.initialize()
    if (!auth.isAuthenticated) return { name: 'home', query: { redirect: to.fullPath } }
  }
  return true
})

export default router
