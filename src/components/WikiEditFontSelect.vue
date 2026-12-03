<script setup lang="ts">
import { computed, onUnmounted, ref } from 'vue'
import { useWikiEditMode } from '@/composables/useWikiEditMode'
import { applyContentFont, loadLocalTheme, previewContentFont } from '@/lib/theme'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { FONT_OPTIONS } from '@/types/lichen'

const auth = useAuthStore()
const lichen = useLichenStore()
const props = defineProps<{ wikiUri: string }>()
const { registerCommit, unregisterCommit, saving } = useWikiEditMode()
const commitId = `wiki-font:${props.wikiUri}`
const inheritedFont = loadLocalTheme().fontFamily || 'Lora'
const currentFont = computed(() => lichen.currentWiki?.fontFamily || inheritedFont)
const draft = ref<string | null>(null)
const selectedFont = computed(() => draft.value ?? currentFont.value)
const error = ref('')
let mounted = true

function clearPreview() {
  draft.value = null
  previewContentFont()
  unregisterCommit(commitId)
}

async function saveFont(): Promise<boolean> {
  const fontFamily = draft.value
  if (fontFamily === null) return true
  const wiki = lichen.currentWiki
  if (wiki?.uri !== props.wikiUri || !auth.agent || auth.did !== wiki.ownerDid) return false
  error.value = ''
  try {
    await lichen.setWikiTheme(auth.agent, { fontFamily })
    if (mounted) {
      if (lichen.currentWiki?.uri === props.wikiUri) applyContentFont(fontFamily)
      clearPreview()
    }
    return true
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Could not save the wiki font.'
    return false
  }
}

function selectFont(event: Event) {
  const value = (event.target as HTMLSelectElement).value
  error.value = ''
  if (value === currentFont.value) {
    clearPreview()
    return
  }
  draft.value = value
  previewContentFont(value)
  registerCommit(commitId, saveFont)
}

onUnmounted(() => {
  mounted = false
  clearPreview()
})
</script>

<template>
  <div class="wiki-edit-font">
    <select
      :value="selectedFont"
      :disabled="saving"
      aria-label="Wiki content font"
      title="Preview a wiki content font"
      @change="selectFont"
      @keydown.esc.stop
    >
      <option v-if="!FONT_OPTIONS.some((font) => font === currentFont)" :value="currentFont">
        {{ currentFont }}
      </option>
      <option v-for="font in FONT_OPTIONS" :key="font" :value="font">{{ font }}</option>
    </select>
    <p v-if="error" class="wiki-edit-font-error" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.wiki-edit-font {
  position: relative;
}

.wiki-edit-font select {
  max-width: clamp(5.5rem, 22vw, 10.5rem);
  min-height: 2rem;
  padding: 0.2rem 0.35rem;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-btn);
  background: var(--pckt-bg-elevated);
  color: var(--pckt-text);
  font-size: 0.8125rem;
}

.wiki-edit-font-error {
  position: absolute;
  right: 0;
  z-index: 5;
  width: min(17rem, 66vw);
  margin: 0.4rem 0 0;
  padding: 0.6rem;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-sm);
  background: var(--pckt-bg-elevated);
  color: var(--pckt-danger);
  font-size: 0.8125rem;
}
</style>
