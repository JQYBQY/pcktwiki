<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, shallowRef, watch } from 'vue'
import { onOfflineQueueChange, type PendingEdit } from '@/lib/offline-queue'
import { downloadBlob } from '@/lib/export/download'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import RevisionDiff from '@/components/RevisionDiff.vue'

defineProps<{ cachedFrom?: number | null }>()
const auth = useAuthStore()
const wiki = useLichenStore()
const online = ref(navigator.onLine)
const pending = shallowRef<PendingEdit[]>([])
const failed = ref(false)
const storageError = ref(false)
const selected = ref('')
const copyResult = ref('')
const owner = computed(() => !!auth.did && auth.did === wiki.currentWiki?.ownerDid)
const edit = computed(() => pending.value.find(item => item.id === selected.value))
const comparison = computed(() => edit.value ? wiki.confirmedText(edit.value.noteUri, auth.did) : null)
const published = computed(() => owner.value && wiki.lastSync?.wiki === wiki.currentWiki?.uri ? wiki.lastSync?.count : 0)
const messages = {
  conflict: 'Page changed. Compare your edit before continuing.',
  failed: 'Upload unconfirmed. Retry to check the saved revision.',
  missing: 'Page unavailable. Save a copy before leaving.',
}

function refresh() {
  online.value = navigator.onLine
  storageError.value = false
  try {
    pending.value = wiki.pendingForOwner(auth.did)
  } catch {
    pending.value = []
    storageError.value = true
  }
}

watch([() => auth.did, () => wiki.currentWiki?.uri, () => wiki.activeWikiScope, () => wiki.syncingOffline], () => {
  selected.value = ''
  failed.value = false
  refresh()
}, { flush: 'sync' })
watch(selected, () => { copyResult.value = '' })

async function retry() {
  if (!auth.agent || !owner.value || wiki.syncingOffline) return
  const uri = wiki.currentWiki?.uri
  failed.value = false
  try {
    await wiki.processOfflineQueue(auth.agent)
  } catch {
    if (wiki.currentWiki?.uri === uri) failed.value = true
  } finally {
    refresh()
  }
}

async function copy(item: PendingEdit) {
  try {
    await navigator.clipboard.writeText(item.content)
    copyResult.value = 'Copied'
  } catch {
    copyResult.value = 'Clipboard unavailable. Download the file instead.'
  }
}

function download(item: PendingEdit) {
  const file = item.noteSlug.replace(/[^a-z0-9_-]/gi, '-') || 'page'
  downloadBlob(new Blob([item.content], { type: 'text/markdown;charset=utf-8' }), file + '-local.md')
}

let unsubscribe: (() => void) | undefined
onMounted(() => {
  refresh()
  window.addEventListener('online', refresh)
  window.addEventListener('offline', refresh)
  window.addEventListener('storage', refresh)
  unsubscribe = onOfflineQueueChange(refresh)
})
onUnmounted(() => {
  window.removeEventListener('online', refresh)
  window.removeEventListener('offline', refresh)
  window.removeEventListener('storage', refresh)
  unsubscribe?.()
})
</script>

<template>
  <section v-if="!online || storageError || pending.length || published" class="offline-banner" :class="{ offline: !online }" aria-label="Offline edits">
    <div role="status">
      <template v-if="!online">
        Offline. Changes to existing pages can wait on this device.
        <span v-if="cachedFrom">Cached {{ new Date(cachedFrom).toLocaleString() }}.</span>
      </template>
      <template v-if="storageError">Cannot read saved edits. Check browser storage before closing this tab.</template>
      <template v-else-if="pending.length">
        {{ wiki.syncingOffline ? 'Syncing' : 'Saved locally' }} · {{ pending.length }} queued
        {{ pending.length === 1 ? 'edit' : 'edits' }}
        <span v-if="online && !wiki.syncingOffline">
          · {{ failed || pending.some(item => wiki.offlineIssues.has(item.id)) ? 'Needs attention' : 'Waiting to sync' }}
        </span>
      </template>
      <template v-else-if="published">
        Published {{ published }} offline {{ published === 1 ? 'edit' : 'edits' }}.
        <button type="button" class="btn btn-sm btn-ghost" @click="wiki.lastSync = null">Dismiss</button>
      </template>
    </div>
    <details v-if="owner && pending.length">
      <summary>Review saved edits</summary>
      <button class="btn btn-sm btn-ghost" type="button" :disabled="!online || wiki.syncingOffline || !auth.agent" @click="retry">Retry sync</button>
      <div v-for="item in pending" :key="item.id" class="entry">
        <strong>{{ item.title || item.noteSlug }}</strong> · {{ new Date(item.createdAt).toLocaleString() }}
        <p v-if="wiki.offlineIssues.get(item.id)">{{ messages[wiki.offlineIssues.get(item.id)!] }}</p>
        <button type="button" class="btn btn-sm btn-ghost" :aria-expanded="selected === item.id" @click="selected = selected === item.id ? '' : item.id">
          {{ selected === item.id ? 'Hide' : 'Compare and recover' }}
        </button>
        <template v-if="selected === item.id">
          <p v-if="comparison !== null">
            {{ !online || wiki.cachedFrom ? 'Cached revision' : 'Last loaded revision' }} compared with your local Markdown
          </p>
          <RevisionDiff v-if="comparison !== null" :old-text="comparison" :new-text="item.content" />
          <pre v-else>{{ item.content }}</pre>
          <button type="button" class="btn btn-sm btn-ghost" @click="copy(item)">Copy local text</button>
          <button type="button" class="btn btn-sm btn-ghost" @click="download(item)">Download Markdown</button>
          <span role="status">{{ copyResult }}</span>
        </template>
      </div>
    </details>
  </section>
</template>

<style scoped>
summary { cursor: pointer; margin-block: .5rem; }
.entry { border-top: 1px solid var(--pckt-border); padding-block: .5rem; overflow-wrap: anywhere; }
.entry :deep(.revision-diff), pre { max-height: 20rem; overflow: auto; }

.offline-banner {
  padding: 0.625rem 1rem;
  font-size: 0.875rem;
  background: color-mix(in srgb, var(--pckt-yellow) 25%, var(--pckt-bg-elevated));
  border: 1px solid color-mix(in srgb, var(--pckt-yellow) 50%, transparent);
  border-radius: var(--pckt-radius-sm);
  margin-bottom: 1rem;
}

.offline-banner.offline {
  background: color-mix(in srgb, var(--pckt-red) 12%, var(--pckt-bg-elevated));
  border-color: color-mix(in srgb, var(--pckt-red) 30%, transparent);
}

</style>
