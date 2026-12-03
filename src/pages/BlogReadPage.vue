<script setup lang="ts">
import { computed, watch, ref } from 'vue'
import { useRoute } from 'vue-router'
import { parseAtRecordUri } from '@pocket-app/atproto'
import {
  listStandardDocuments, readDocument, readPublication, STANDARD_DOCUMENT, STANDARD_PUBLICATION,
  type StandardSiteDocument, type StandardSitePublication,
} from '@pocket-app/publishing'
import { getRepoReadAgent } from '@/lib/atproto/pds'

const route = useRoute()
const publication = ref<StandardSitePublication | null>(null)
const entries = ref<StandardSiteDocument[]>([])
const post = ref<StandardSiteDocument | null>(null)
const loading = ref(false)
const error = ref('')
const root = computed(() => `/blogs/${route.params.did}/${route.params.publication}`)

watch(() => route.path, async (_, __, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  publication.value = null
  entries.value = []
  post.value = null
  error.value = ''
  loading.value = true
  const { did, publication: key, post: postKey } = route.params
  const uri = `at://${did}/${STANDARD_PUBLICATION}/${key}`
  try {
    if (!parseAtRecordUri(uri)) throw new Error('Blog not found.')
    const agent = await getRepoReadAgent(String(did))
    const documentUri = `at://${did}/${STANDARD_DOCUMENT}/${postKey}`
    const [blog, result] = await Promise.all([
      readPublication(agent, uri),
      postKey ? readDocument(agent, documentUri) : listStandardDocuments(agent, String(did), { site: uri }),
    ])
    if (!current) return
    if (!blog || (!Array.isArray(result) && result?.site !== uri)) throw new Error('Blog or post not found.')
    publication.value = blog
    if (Array.isArray(result)) entries.value = result
    else post.value = result
  } catch {
    if (current) error.value = 'This blog or post could not be loaded.'
  } finally {
    if (current) loading.value = false
  }
}, { immediate: true })

function entryPath(entry: StandardSiteDocument) {
  return `${root.value}/${parseAtRecordUri(entry.uri)?.rkey ?? ''}`
}
</script>

<template>
  <main class="blog-reader">
    <RouterLink v-if="post" :to="root">← {{ publication?.name }}</RouterLink>
    <RouterLink v-else :to="{ name: 'browse-wikis', query: { tab: 'blogs' } }">← Explore blogs</RouterLink>
    <p v-if="loading" class="muted" role="status">Loading…</p>
    <p v-else-if="error" class="error-text" role="alert">{{ error }}</p>
    <article v-else-if="post">
      <h1>{{ post.title }}</h1>
      <time v-if="post.publishedAt" :datetime="post.publishedAt">{{ post.publishedAt.slice(0, 10) }}</time>
      <div class="blog-body">{{ post.content }}</div>
    </article>
    <section v-else-if="publication">
      <h1>{{ publication.name }}</h1>
      <p v-if="publication.description">{{ publication.description }}</p>
      <ul v-if="entries.length">
        <li v-for="entry in entries" :key="entry.uri">
          <RouterLink :to="entryPath(entry)">{{ entry.title }}</RouterLink>
        </li>
      </ul>
      <p v-else class="muted">No posts yet.</p>
    </section>
  </main>
</template>

<style scoped>
.blog-reader { width: min(100% - 2rem, 43rem); margin: 2.5rem auto 5rem; }
h1 { margin: 0.65rem 0 0.5rem; font-family: var(--pckt-font-content); }
time { color: var(--pckt-text-muted); }
.blog-body { margin-top: 1.5rem; white-space: pre-wrap; overflow-wrap: anywhere; font: 1.1rem/1.75 var(--pckt-font-content); }
li { margin: 0.6rem 0; }
</style>
