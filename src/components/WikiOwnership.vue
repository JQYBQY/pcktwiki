<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import type { LichenWikiRecord } from '@/types/lichen'
import { getCachedPdsUrl } from '@/lib/atproto/handle-cache'
import { peekWikiCache } from '@/lib/lichen/wiki-cache'
import { getWiki } from '@/lib/offline/wiki-store'

const props = defineProps<{ wiki: LichenWikiRecord; handle: string; lastSyncedAt: number | null }>()
const open = ref(false)
const copy = ref<{ fetchedAt: number; pinned: boolean; pdsUrl: string | null } | null>()
const snapshot = computed(() => {
  const entry = peekWikiCache(props.handle, props.wiki.slug)
  return entry?.wiki?.uri === props.wiki.uri && !entry.sessionOnly ? entry : null
})
const server = computed(() => getCachedPdsUrl(props.wiki.ownerDid) ?? copy.value?.pdsUrl)
const lastRead = computed(() => Math.max(snapshot.value?.fetchedAt ?? 0, copy.value?.fetchedAt ?? 0))

// A stored wiki can be large. Read it only on demand and retain just its metadata.
watch([open, () => props.handle, () => props.wiki.uri, snapshot], async (_, __, onCleanup) => {
  copy.value = undefined
  if (!open.value) return
  let current = true
  onCleanup(() => { current = false })
  const stored = await getWiki(props.handle, props.wiki.slug, undefined, true)
  if (!current) return
  copy.value = stored?.wiki?.uri === props.wiki.uri && stored.did === props.wiki.ownerDid
    ? { pinned: stored.pinned, fetchedAt: stored.fetchedAt, pdsUrl: stored.pdsUrl }
    : null
})
</script>

<template>
  <details class="ownership card" @toggle="open = ($event.target as HTMLDetailsElement).open">
    <summary>Ownership and storage · @{{ handle }}</summary>
    <template v-if="open">
      <p>
        @{{ handle }} controls the account that publishes these pages and their revision history.
        The records live on the account’s personal data server<span v-if="server"> at <strong>{{ server }}</strong></span>.
        An unlisted wiki can still be read directly from the server.
      </p>
      <dl>
        <dt>Account ID</dt><dd>{{ wiki.ownerDid }}</dd>
        <dt>Last server refresh</dt>
        <dd>{{ lastSyncedAt ? new Date(lastSyncedAt).toLocaleString() : 'Not confirmed this session' }}</dd>
        <template v-if="!lastSyncedAt && lastRead">
          <dt>Local snapshot</dt><dd>{{ new Date(lastRead).toLocaleString() }}</dd>
        </template>
        <dt>Offline copy</dt>
        <dd v-if="copy === undefined">Checking this browser…</dd>
        <dd v-else-if="copy">
          {{ copy.pinned ? 'Pinned' : 'Cached temporarily' }} · {{ new Date(copy.fetchedAt).toLocaleString() }}
        </dd>
        <dd v-else>No saved copy found in this browser</dd>
      </dl>
      <p class="muted">A cached copy can lack images or older edits. Managers can export a backup from Wiki settings.</p>
    </template>
  </details>
</template>

<style scoped>
.ownership { padding: 1.25rem; overflow-wrap: anywhere; min-width: 0; }
summary { cursor: pointer; font-weight: 650; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 0.5rem 1rem; }
dd { margin: 0; }
dt { font-weight: 600; }
p:last-child { margin-bottom: 0; }
@media (max-width: 480px) {
  dl { grid-template-columns: 1fr; gap: 0.25rem; }
}
</style>
