<script setup lang="ts">
import { computed } from 'vue'
import { useRoute } from 'vue-router'
import { routeHref } from '@/lib/base-url'
import { useInternalLinkNavigation } from '@/composables/useInternalLinkNavigation'
import type { Backlink } from '@/lib/lichen/backlinks'

const props = defineProps<{
  backlinks: Backlink[]
  ownerHandle: string
  wikiSlug: string
}>()

const groups = computed(() => {
  const result = []
  for (let i = 0; i < props.backlinks.length; i += 50) result.push(props.backlinks.slice(i, i + 50))
  return result
})
const route = useRoute()
const currentSlug = computed(() => route.name === 'wiki-note' ? route.params.noteSlug : undefined)
const basePath = computed(() =>
  routeHref(`/@${encodeURIComponent(props.ownerHandle)}/${encodeURIComponent(props.wikiSlug)}/`),
)
const { onMarkdownClick: onLinkClick } = useInternalLinkNavigation()
</script>

<template>
  <section v-if="backlinks.length" class="backlinks card">
    <h2>Backlinks</h2>
    <ul v-for="(group, i) in groups" :key="i" @click="onLinkClick" @keydown.enter.stop>
      <li v-for="link in group" :key="link.sourceNoteUri + '/' + link.wikiSlug">
        <a
          :href="basePath + link.sourceSlug"
          :class="{ 'router-link-active router-link-exact-active': link.sourceSlug === currentSlug }"
          :aria-current="link.sourceSlug === currentSlug ? 'page' : undefined"
        >
          {{ link.sourceTitle }}
        </a>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.backlinks {
  margin-top: 2rem;
  padding: 1rem 1.25rem;
}

h2 {
  margin: 0 0 0.75rem;
  font-size: 0.875rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--pckt-text-muted);
}

ul + ul {
  content-visibility: auto;
  contain-intrinsic-block-size: auto 92rem;
}

ul {
  margin: 0;
  padding-left: 1.25rem;
}

li {
  margin: 0.375rem 0;
}
</style>
