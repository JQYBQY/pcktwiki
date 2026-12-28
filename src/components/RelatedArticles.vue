<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { RouterLink } from 'vue-router'
import { notePath } from '@/data/featured-wikis'
import { loadPublicWikiData } from '@/lib/lichen/load-public-wiki'
import { peekWikiCache } from '@/lib/lichen/wiki-cache'
import { fetchWikiDirectorySnapshot } from '@/lib/lichen/wiki-directory-snapshot'
import { recommendArticles, relatedCandidates, type ReadingContext } from '@/lib/lichen/related-articles'

const props = defineProps<ReadingContext>()
const candidates = shallowRef<ReturnType<typeof relatedCandidates>>([])
const loading = ref(false)
const suggestions = computed(() => candidates.value.flatMap((candidate) =>
  recommendArticles(props, candidate, peekWikiCache(candidate.wiki.handle, candidate.wiki.slug)),
).sort((a, b) => b.score - a.score))

// The directory is fetched only after the reader opens this panel. Title matching stays local.
watch(() => [props.handle, props.wikiSlug], async (_, __, onCleanup) => {
  let cancelled = false
  onCleanup(() => { cancelled = true })
  candidates.value = []
  loading.value = true
  const snapshot = await fetchWikiDirectorySnapshot()
  if (cancelled) return
  const picks = relatedCandidates(props, snapshot?.wikis ?? [])
  const results = await Promise.allSettled(picks.map(({ wiki }) => loadPublicWikiData(wiki.handle, wiki.slug)))
  if (cancelled) return
  candidates.value = picks.filter((_, i) => results[i]?.status === 'fulfilled')
  loading.value = false
}, { immediate: true })
</script>

<template>
  <section class="related" aria-label="Articles from other wikis">
    <p v-if="loading" class="muted" role="status">Checking public articles…</p>
    <template v-else-if="suggestions.length">
      <p class="muted">From community collections, with matching titles, categories and topics first.</p>
      <ul>
        <li v-for="item in suggestions" :key="notePath(item.handle, item.wikiSlug, item.slug)">
          <RouterLink :to="notePath(item.handle, item.wikiSlug, item.slug)">
            {{ item.title }} · {{ item.wikiName }}
          </RouterLink>
          <small class="muted">{{ item.reason }}</small>
        </li>
      </ul>
    </template>
    <p v-else role="status" class="muted">No public suggestions available right now.</p>
    <RouterLink to="/wikis?tab=collections">Explore all collections →</RouterLink>
  </section>
</template>

<style scoped>
.related { margin-block: 0.75rem; overflow-wrap: anywhere; }
.related p { margin: 0 0 0.5rem; }
.related ul { margin-block: 0.5rem; padding-inline-start: 1.25rem; }
.related li { margin-bottom: 0.5rem; }
.related small { display: block; }
</style>
