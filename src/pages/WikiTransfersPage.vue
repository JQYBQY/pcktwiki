<script setup lang="ts">
import { computed, ref } from 'vue'
import { RouterLink } from 'vue-router'
import WikiImportButton from '@/components/WikiImportButton.vue'
import BackupCheck from '@/components/BackupCheck.vue'
import { useWikiRoute } from '@/composables/useWikiRoute'
import { downloadWikiExport } from '@/lib/export/wiki-bundle'
import { canManage } from '@/lib/lichen/collections'
import { readQueue, sameQueuedWiki } from '@/lib/offline-queue'

const { auth, lichen, handle, wikiSlug } = useWikiRoute()
const canManageWiki = computed(() => lichen.currentWiki?.slug === wikiSlug.value &&
  lichen.ownerHandle === handle.value && canManage(lichen.access))

const exporting = ref<'backup' | 'zim' | 'obsidian' | null>(null)
const exportError = ref('')

async function exportWiki(format: 'backup' | 'zim' | 'obsidian' = 'backup') {
  const wiki = lichen.currentWiki
  const viewer = auth.did
  if (!wiki || !viewer || !canManageWiki.value || exporting.value) return
  exporting.value = format
  exportError.value = ''
  try {
    if (format === 'backup') {
      await lichen.ensureFullHistory(auth.agent)
      const current = lichen.currentWiki
      if (current?.uri !== wiki.uri || current.slug !== wikiSlug.value || lichen.ownerHandle !== handle.value ||
          viewer !== auth.did || !canManageWiki.value) throw new Error('The wiki or account changed. Try again.')
      if (!lichen.fullHistoryLoaded || lichen.cachedFrom !== null || lichen.error ||
          lichen.notes.some((note) => note.damagedRevisions)) {
        throw new Error('The complete edit history is unavailable. Reconnect and retry, or export the available pages as an Obsidian vault.')
      }
      if (viewer === current.ownerDid && readQueue().some((edit) => sameQueuedWiki(edit, current.uri, current.slug, handle.value))) {
        throw new Error('Resolve queued edits before backing up. You can still save the current text as an Obsidian vault.')
      }
      // The ZIP builder awaits media requests. Keep pages paired with the revisions captured now.
      const pages = lichen.notes.map((note) => ({ ...note }))
      await downloadWikiExport({ ...current }, pages, [...lichen.revisions], { ownerHandle: handle.value })
    } else {
      const notes = [...lichen.notes]
      const { downloadObsidianVault, downloadZimWiki } = await import('@/lib/export/wiki-portable')
      if (format === 'obsidian') await downloadObsidianVault(wiki, notes)
      else await downloadZimWiki(wiki, notes, handle.value)
    }
  } catch (error) {
    exportError.value = error instanceof Error ? error.message : 'Could not export this wiki.'
  } finally {
    exporting.value = null
  }
}
</script>

<template>
  <div class="transfers">
    <header>
      <RouterLink to="/library">← Wiki Library</RouterLink>
      <h1>Wiki transfers</h1>
      <p v-if="canManageWiki" class="muted">{{ lichen.currentWiki?.name }}</p>
    </header>
    <p v-if="lichen.loading" role="status">Loading wiki…</p>
    <p v-else-if="!canManageWiki" class="muted">{{ lichen.error || 'Wiki managers can make backups and transfer articles.' }}</p>
    <section v-if="canManageWiki" class="card section">
      <h2>Import and export</h2>
      <p class="muted">
        Full backups include page history and may contain text removed in earlier edits. Store them privately.
      </p>
      <div class="backup-actions">
        <button type="button" class="btn btn-secondary" :disabled="!!exporting" @click="exportWiki('backup')">
          {{ exporting === 'backup' ? 'Exporting…' : 'Export full backup' }}
        </button>
        <button type="button" class="btn btn-secondary" :disabled="!!exporting" @click="exportWiki('obsidian')">
          {{ exporting === 'obsidian' ? 'Exporting…' : 'Export Obsidian vault' }}
        </button>
        <button type="button" class="btn btn-secondary" :disabled="!!exporting" @click="exportWiki('zim')">
          {{ exporting === 'zim' ? 'Exporting…' : 'Export Kiwix ZIM' }}
        </button>
        <WikiImportButton />
      </div>
      <p v-if="exportError" class="error-text" role="alert">{{ exportError }}</p>
      <BackupCheck />
    </section>
  </div>
</template>

<style scoped>
.transfers {
  display: grid;
  gap: 1rem;
  max-width: 640px;
  padding: 2rem 1.25rem 4rem;
  margin-inline: auto;
}

h1,
.section h2 {
  margin-block: 0.5rem;
}

.section {
  padding: 1.25rem;
}

.backup-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
}
</style>
