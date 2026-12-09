import { createApp } from 'vue'
import App from './App.vue'
import router from './router'
import { pinia } from './pinia'
import { useAuthStore } from './stores/auth'
import { setupInternalLinkNavigation } from './lib/internal-link-navigation'
import { loadLocalTheme, applyWikiTheme, initSystemThemeListener } from './lib/theme'
import './styles/theme.css'
import './styles/wiki-visual-editor.css'

const app = createApp(App)

app.use(pinia)
app.use(router)

applyWikiTheme(loadLocalTheme())
initSystemThemeListener()

const auth = useAuthStore(pinia)

Promise.all([auth.initialize(), router.isReady()])
  .catch((err) => {
    console.error('Failed to initialize app', err)
  })
  .finally(() => {
    app.mount('#app')
    setupInternalLinkNavigation(router)
  })

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  const workers = navigator.serviceWorker
  let controller = workers.controller
  let updateReady = false
  workers.addEventListener('controllerchange', () => {
    const next = workers.controller
    if (controller && next && next !== controller) updateReady = true
    controller = next
  })
  router.beforeEach((to, from) => {
    // Keep the current editor or form open until a different page is requested.
    if (!updateReady || !from.matched.length || to.path === from.path) return
    window.location.assign(router.resolve(to.fullPath).href)
    return false
  })
  void workers.register(`${import.meta.env.BASE_URL}sw.js`).catch(() => {
    // The site is usable without offline caching.
  })
}
