<script setup lang="ts">
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, watchEffect } from 'vue'
import { RouterView, useRoute } from 'vue-router'
import AppHeader from '@/components/AppHeader.vue'
import KeyboardShortcutsHelp from '@/components/KeyboardShortcutsHelp.vue'
import { useDynamicFavicon } from '@/composables/useDynamicFavicon'
import { provideKeyboardNav } from '@/composables/useKeyboardNavProvider'
import { useKeyboardBrowse } from '@/composables/useKeyboardBrowse'
import { useAuthStore } from '@/stores/auth'
import { isOseanWorldWiki } from '@/lib/osean-world-wiki'
import { resetAppTheme } from '@/lib/theme'
import './styles/osean-world-wiki.css'

const CommandPalette = defineAsyncComponent(() => import('@/components/CommandPalette.vue'))
const commands = ref(false)
function openCommands() { commands.value = true }
function shortcut(event: KeyboardEvent) {
  if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k') return
  if (event.defaultPrevented || event.isComposing || (event.target instanceof Element &&
    event.target.closest('input,textarea,[contenteditable],dialog'))) return
  event.preventDefault()
  openCommands()
}
onMounted(() => {
  window.addEventListener('keydown', shortcut)
  window.addEventListener('pckt:commands', openCommands)
})
onUnmounted(() => {
  window.removeEventListener('keydown', shortcut)
  window.removeEventListener('pckt:commands', openCommands)
})

const auth = useAuthStore()
const OseanWorldEffects = defineAsyncComponent(() => import('@/components/OseanWorldEffects.vue'))
const appShellRef = ref<HTMLElement | null>(null)
const route = useRoute()
const oseanWorldWiki = computed(() => isOseanWorldWiki(route.params.handle, route.params.wikiSlug))

watchEffect((onCleanup) => {
  if (!oseanWorldWiki.value) return
  const root = document.documentElement
  root.setAttribute('data-osean-world-wiki', '')
  onCleanup(() => {
    root.removeAttribute('data-osean-world-wiki')
    resetAppTheme()
  })
})

useDynamicFavicon()
const keyboardNav = provideKeyboardNav()

async function publishQueuedEdits() {
  if (!auth.agent) return
  const { useLichenStore } = await import('@/stores/lichen')
  if (auth.agent) await useLichenStore().processOfflineQueue(auth.agent)
}

onMounted(() => window.addEventListener('online', publishQueuedEdits))
onUnmounted(() => window.removeEventListener('online', publishQueuedEdits))

useKeyboardBrowse({
  id: 'app',
  label: 'Page',
  containerRef: appShellRef,
  nav: keyboardNav,
  priority: 0,
})
</script>

<template>
  <div ref="appShellRef" class="app-shell">
    <AppHeader />
    <main class="app-main">
      <OseanWorldEffects v-if="oseanWorldWiki" />
      <RouterView />
    </main>
    <KeyboardShortcutsHelp />
    <CommandPalette v-if="commands" @close="commands = false" />
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  font-family: var(--pckt-font-serif);
  letter-spacing: var(--pckt-tracking-wide);
}

.app-main {
  flex: 1;
  font-family: var(--pckt-font-ui);
  letter-spacing: normal;
}
</style>
