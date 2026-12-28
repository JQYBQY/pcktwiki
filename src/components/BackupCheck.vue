<script setup lang="ts">
import { ref } from 'vue'

const busy = ref(false)
const result = ref('')
const error = ref('')

async function check(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || busy.value) return
  busy.value = true
  result.value = error.value = ''
  try {
    const { verifyBackup } = await import('@/lib/export/verify-backup')
    const info = await verifyBackup(file)
    result.value = `${info.name} · ${info.count} pages · ${info.revisions} revisions · ${info.media} media files. Structure checked.`
    if (!info.countedHistory) result.value += ' This older backup has no revision total to compare.'
  } catch (err) {
    error.value = err instanceof Error ? err.message : 'Could not check the file. Keep the original wiki.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <details>
    <summary>Check, restore or move a backup</summary>
    <p>Check the page list, edit references and file counts in this browser. Nothing is uploaded. This cannot confirm the contents of images or replay every edit.</p>
    <label>Check backup ZIP
      <input type="file" accept=".zip,application/zip" :disabled="busy" @change="check" />
    </label>
    <p v-if="busy || result" role="status">{{ busy ? 'Checking…' : result }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
    <ol>
      <li>Sign in to the destination account and open <RouterLink to="/wiki/new">Create wiki</RouterLink>.</li>
      <li>Use “Restore from export” and leave the fork option off for your own backup. A new account gets new addresses.</li>
      <li>Check the restored pages, history, access and images before changing the original. To merge into an existing wiki, use its Import button and review conflicts first.</li>
    </ol>
  </details>
</template>

<style scoped>
details { margin-top: 1rem; overflow-wrap: anywhere; }
summary { cursor: pointer; font-weight: 600; }
input { display: block; max-width: 100%; margin-top: 0.5rem; }
li { margin-bottom: 0.4rem; }
</style>
