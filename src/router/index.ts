import { createRouter, createWebHistory } from 'vue-router'
import { pinia } from '@/pinia'
import { useAuthStore } from '@/stores/auth'
import { getPublicAgent } from '@/lib/atproto/auth'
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
  if ((to.name === 'wiki-home' || to.name === 'wiki-note') && isOnline()) {
    // Start the SDK download alongside the route. Identity checks still run in the loader.
    void getPublicAgent().catch(() => {})
  }
  if (to.meta.requiresAuth) {
    const auth = useAuthStore(pinia)
    if (auth.loading) await auth.initialize()
    if (!auth.isAuthenticated) return { name: 'home', query: { redirect: to.fullPath } }
  }
  return true
})

export default router
