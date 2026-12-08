<script setup lang="ts">
import { defineAsyncComponent } from 'vue'

defineProps<{ idPrefix: string }>()
const name = defineModel<string>('name', { required: true })
const content = defineModel<string>('content', { required: true })
const WikiMarkdownEditor = defineAsyncComponent(() => import('@/components/WikiMarkdownEditor.vue'))
</script>

<template>
  <div class="wiki-create-fields">
    <div class="field">
      <label class="label" :for="`${idPrefix}-name`">Wiki name</label>
      <input
        :id="`${idPrefix}-name`"
        v-model="name"
        class="input"
        type="text"
        placeholder="e.g. Field Notes"
        maxlength="256"
        required
      />
    </div>
    <div class="field">
      <span :id="`${idPrefix}-body`" class="label">Home page</span>
      <div class="wiki-create-surface">
        <WikiMarkdownEditor
          v-model="content"
          :aria-labelledby="`${idPrefix}-body`"
          placeholder="Write your first wiki page…"
          min-height="8rem"
          prose
          compact
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
.wiki-create-fields {
  display: grid;
  gap: 0.75rem;
  min-width: 0;
}

.wiki-create-surface {
  min-height: 10rem;
}
</style>
