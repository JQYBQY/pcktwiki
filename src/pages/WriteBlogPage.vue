<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import * as TID from '@atcute/tid'
import { parseAtRecordUri } from '@pocket-app/atproto'
import { createPublication, listStandardPublications, publishPost, type StandardSitePublication } from '@pocket-app/publishing'
import { routeHref } from '@/lib/base-url'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const router = useRouter()
const publications = ref<StandardSitePublication[]>([])
const publication = ref('')
const name = ref('')
const title = ref('')
const body = ref('')
const error = ref('')
const loading = ref(true)
const saving = ref(false)
const publicPath = (did: string, key: string) => `/blogs/${did}/${key}`
const canonicalUrl = (path: string) => new URL(routeHref(path), __SITE_URL__).href
const localPublications = computed(() => publications.value.filter((entry) => {
  const ref = parseAtRecordUri(entry.uri)
  return ref && entry.url?.replace(/\/$/, '') === canonicalUrl(publicPath(ref.did, ref.rkey))
}))
let postKey = TID.now().toString()

async function load() {
  const agent = auth.agent
  if (!agent) return
  loading.value = true
  error.value = ''
  try {
    const entries = await listStandardPublications(agent, agent.assertDid)
    if (auth.agent !== agent) return
    publications.value = entries
    publication.value = localPublications.value[0]?.uri ?? ''
  } catch {
    if (auth.agent === agent) error.value = 'Could not load your blogs. Try again.'
  } finally {
    if (auth.agent === agent) loading.value = false
  }
}

watch(() => auth.agent, () => { void load() }, { immediate: true })

async function save() {
  const agent = auth.agent
  if (!agent || saving.value) return
  saving.value = true
  error.value = ''
  try {
    let target = publication.value
    if (!target) {
      const rkey = TID.now().toString()
      const entry = await createPublication(agent, {
        name: name.value,
        url: canonicalUrl(publicPath(agent.assertDid, rkey)),
        rkey,
      })
      if (auth.agent !== agent) return
      publications.value.push(entry)
      publication.value = entry.uri
      target = entry.uri
    }
    await publishPost(agent, { publication: target, title: title.value, body: body.value, rkey: postKey })
    if (auth.agent !== agent) return
    const { rkey } = parseAtRecordUri(target)!
    const path = `${publicPath(agent.assertDid, rkey)}/${postKey}`
    postKey = TID.now().toString()
    await router.push(path)
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : 'Could not publish this post.'
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <main class="blog-compose">
    <RouterLink :to="{ name: 'browse-wikis', query: { tab: 'blogs' } }">← Explore blogs</RouterLink>
    <h1>Write a blog post</h1>
    <p v-if="loading" class="muted" role="status">Loading your blogs…</p>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <form v-if="!loading" @submit.prevent="save">
      <fieldset :disabled="saving">
        <label v-if="localPublications.length">Blog
          <select v-model="publication" class="input" required>
            <option v-for="entry in localPublications" :key="entry.uri" :value="entry.uri">{{ entry.name }}</option>
          </select>
        </label>
        <label v-else>Blog name <input v-model="name" class="input" required maxlength="200" /></label>
        <label>Post title <input v-model="title" class="input" required maxlength="300" /></label>
        <label>Post <textarea v-model="body" class="input" required rows="14" maxlength="50000" /></label>
        <p class="muted">Your post will be public and stored in your AT Protocol account.</p>
        <button class="btn btn-primary" type="submit">{{ saving ? 'Publishing…' : 'Publish post' }}</button>
      </fieldset>
    </form>
  </main>
</template>

<style scoped>
.blog-compose { width: min(100% - 2rem, 44rem); margin: 2.5rem auto 5rem; }
h1 { margin: 0.6rem 0 1.5rem; font-family: var(--pckt-font-content); }
fieldset { display: grid; gap: 1rem; padding: 0; margin: 0; border: 0; min-width: 0; }
label { display: grid; gap: 0.35rem; font: 600 0.95rem var(--pckt-font-ui); }
textarea { width: 100%; resize: vertical; }
p, button { margin: 0; }
button { justify-self: start; }
</style>
