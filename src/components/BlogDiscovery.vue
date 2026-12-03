<script setup lang="ts">
import { computed, onUnmounted, ref, watch } from 'vue'
import { parseAtRecordUri } from '@pocket-app/atproto'
import {
  discoverBlogPosts, documentUrl, followPublication, listPublicationFollows,
  listStandardDocuments, readDocument, readPublication, STANDARD_PUBLICATION,
  unfollowPublication, type IndexedBlogPost, type PublicationFollow,
} from '@pocket-app/publishing'
import { getRepoReadAgent } from '@/lib/atproto/pds'
import { runSettledWithConcurrency } from '@/lib/concurrency'
import { useAuthStore } from '@/stores/auth'

const props = defineProps<{ mode: 'preview' | 'discover' | 'following' }>()
const auth = useAuthStore()
const search = ref('')
const pcktOnly = ref(false)
const posts = ref<IndexedBlogPost[]>([])
const follows = ref<PublicationFollow[]>([])
const publications = ref<Record<string, string>>({})
const loading = ref(false)
const busy = ref('')
const error = ref('')
const actionError = ref('')
const visiblePosts = computed(() => props.mode === 'preview' ? posts.value.slice(0, 3) : posts.value)
let request: AbortController | undefined
let run = 0

async function load() {
  const id = ++run
  request?.abort()
  request = new AbortController()
  const signal = request.signal
  const mode = props.mode
  loading.value = true
  error.value = ''
  posts.value = []
  try {
    if (mode !== 'following') {
      const result = await discoverBlogPosts({
        query: mode === 'discover' ? search.value.trim() : '',
        platform: mode === 'discover' && pcktOnly.value ? 'pckt' : undefined,
        signal,
      })
      if (id === run) posts.value = result
      return
    }
    const agent = auth.agent
    if (!agent) return
    const subscriptions = await listPublicationFollows(agent)
    const targets = [...new Set(subscriptions.map((item) => item.publication))]
    const results = await runSettledWithConcurrency(targets, 4, async (target) => {
      const ref = parseAtRecordUri(target)!
      const publicAgent = await getRepoReadAgent(ref.did)
      const [publication, documents] = await Promise.all([
        readPublication(publicAgent, target),
        listStandardDocuments(publicAgent, ref.did, { site: target, maxPages: 2 }),
      ])
      return documents.slice(0, 10).flatMap((document) => {
        const url = documentUrl(document, publication?.url)
        if (!document.title || !url) return []
        return [{
          uri: document.uri,
          title: document.title,
          url,
          publicationName: publication?.name || new URL(url).hostname,
          platform: 'standard.site',
          description: document.description ?? '',
          publishedAt: document.publishedAt ?? '',
        }]
      })
    })
    if (id !== run) return
    follows.value = subscriptions
    const collected: IndexedBlogPost[] = []
    results.forEach((result, index) => {
      if (result.status !== 'fulfilled') return
      for (const post of result.value) publications.value[post.uri] = targets[index]
      collected.push(...result.value)
    })
    posts.value = collected.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 40)
    if (results.some((result) => result.status === 'rejected')) error.value = 'Some followed blogs could not be loaded.'
  } catch {
    if (id === run && !signal.aborted) error.value = 'Could not load blogs. Try again.'
  } finally {
    if (id === run) loading.value = false
  }
}

watch(() => [props.mode, auth.agent] as const, async ([mode, agent], previous) => {
  const accountChanged = !previous || agent !== previous[1]
  if (accountChanged) {
    follows.value = []
    actionError.value = ''
  }
  void load()
  if (mode === 'following' || !agent || !accountChanged) return
  try {
    const subscriptions = await listPublicationFollows(agent)
    if (auth.agent === agent) follows.value = subscriptions
  } catch {
    // Public discovery can still load. The follow action retries the lookup.
  }
}, { immediate: true })
onUnmounted(() => {
  run++
  request?.abort()
})

function isFollowing(post: IndexedBlogPost) {
  return follows.value.some((row) => row.publication === publications.value[post.uri])
}

async function toggleFollow(post: IndexedBlogPost) {
  const agent = auth.agent
  if (!agent || busy.value) return
  busy.value = post.uri
  const remove = isFollowing(post)
  actionError.value = ''
  try {
    let target = publications.value[post.uri]
    if (!target) {
      const ref = parseAtRecordUri(post.uri)!
      const entry = await readDocument(await getRepoReadAgent(ref.did), post.uri)
      target = entry?.site ?? ''
      if (parseAtRecordUri(target)?.collection !== STANDARD_PUBLICATION) {
        throw new Error('This post is published independently and has no blog to follow.')
      }
      publications.value[post.uri] = target
    }
    const existing = await listPublicationFollows(agent)
    if (auth.agent !== agent) return
    const matching = existing.filter((row) => row.publication === target)
    if (matching.length) {
      if (!remove) {
        follows.value = existing
        return
      }
      await unfollowPublication(agent, matching)
      if (auth.agent !== agent) return
      follows.value = existing.filter((row) => row.publication !== target)
      if (props.mode === 'following') {
        posts.value = posts.value.filter((item) => publications.value[item.uri] !== target)
      }
    } else {
      const next = await followPublication(agent, target)
      if (auth.agent === agent) follows.value = [...existing, next]
    }
  } catch (cause) {
    if (auth.agent === agent) actionError.value = cause instanceof Error ? cause.message : 'Could not update this follow.'
  } finally {
    busy.value = ''
  }
}
</script>

<template>
  <section class="blog-discovery" aria-labelledby="blog-discovery-title">
    <div class="blog-toolbar">
      <h2 id="blog-discovery-title">{{ mode === 'following' ? 'Blogs you follow' : 'From the blogs' }}</h2>
      <RouterLink v-if="mode === 'preview'" :to="{ name: 'browse-wikis', query: { tab: 'blogs' } }">Explore blogs →</RouterLink>
      <RouterLink v-else class="btn btn-primary btn-sm" :to="{ name: 'write-blog' }">Write a post</RouterLink>
    </div>
    <form v-if="mode === 'discover'" class="blog-search" role="search" @submit.prevent="load">
      <input v-model="search" class="input" type="search" aria-label="Search blog posts" placeholder="Search blog posts" maxlength="200" />
      <button class="btn btn-secondary btn-sm" type="submit">Search</button>
      <label class="blog-source"><input v-model="pcktOnly" type="checkbox" @change="load" /> Pckt blogs only</label>
    </form>

    <p v-if="mode === 'following' && !auth.agent && !auth.loading" class="muted">Sign in with your handle to see the blogs you follow.</p>
    <p v-else-if="loading" class="muted" role="status">Loading blog posts…</p>
    <p v-if="error" class="muted" role="status">{{ error }} <button class="btn btn-secondary btn-sm" type="button" @click="load">Retry</button></p>
    <p v-if="actionError" class="error-text" role="alert">{{ actionError }}</p>
    <p v-if="!loading && !error && !visiblePosts.length && (mode !== 'following' || auth.agent)" class="muted">
      {{ mode === 'following' ? 'No recent posts from your followed blogs.' : 'No blog posts found.' }}
    </p>
    <ul v-if="visiblePosts.length" class="blog-posts">
      <li v-for="post in visiblePosts" :key="post.uri" class="blog-post">
        <img v-if="post.coverImage" :src="post.coverImage" alt="" loading="lazy" class="blog-cover" />
        <div class="blog-post-body">
          <div class="blog-meta">
            <span>{{ post.publicationName }}<template v-if="post.platform === 'pckt'"> · Pckt</template></span>
            <time v-if="post.publishedAt" :datetime="post.publishedAt">{{ post.publishedAt.slice(0, 10) }}</time>
          </div>
          <h3><a :href="post.url" rel="noopener noreferrer" target="_blank">{{ post.title }}</a></h3>
          <p v-if="post.description">{{ post.description }}</p>
          <button
            v-if="auth.agent" class="btn btn-secondary btn-sm"
            type="button" :disabled="!!busy" @click="toggleFollow(post)"
          >{{ busy === post.uri ? 'Saving…' : isFollowing(post) ? 'Unfollow' : 'Follow blog' }}</button>
        </div>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.blog-toolbar, .blog-meta, .blog-search {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}
.blog-toolbar, .blog-meta { justify-content: space-between; }
.blog-toolbar { margin-bottom: 1rem; }
.blog-toolbar h2 {
  margin: 0;
  font: 700 1.55rem var(--pckt-font-content);
}
.blog-search { margin-bottom: 1rem; }
.blog-search .input { flex: 1 1 12rem; min-width: 0; }
.blog-source { color: var(--pckt-text-muted); font: 0.85rem var(--pckt-font-ui); }
.blog-posts { display: grid; gap: 0.75rem; padding: 0; margin: 0; list-style: none; }
.blog-post {
  overflow: hidden;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-lg, 14px);
  background: var(--pckt-bg-elevated);
}
.blog-cover { aspect-ratio: 3 / 1; display: block; object-fit: cover; width: 100%; }
.blog-post-body { padding: 0.9rem 1rem; }
.blog-post h3 { margin: 0.25rem 0 0.5rem; font: 700 1.2rem var(--pckt-font-content); }
.blog-post h3 a { color: var(--pckt-text); }
.blog-meta, .blog-post p { color: var(--pckt-text-muted); font: 0.875rem var(--pckt-font-ui); }
.blog-post p { margin: 0 0 0.7rem; overflow-wrap: anywhere; }
</style>
