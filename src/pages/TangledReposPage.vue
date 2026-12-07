<script setup lang="ts">
import { onUnmounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import {
  getTangledRepo, parseTangledLocation, searchTangledRepos, tangledBranches, tangledCommits,
  tangledRepoUrl, tangledTextFile, tangledTree, type TangledCommit, type TangledEntry, type TangledRepo,
} from '@/lib/tangled'

const route = useRoute()
const router = useRouter()
const query = ref(typeof route.query.repo === 'string' ? route.query.repo : '')
const repos = ref<TangledRepo[]>([])
const cursor = ref<string>()
const selected = ref<TangledRepo>()
const branches = ref<string[]>([])
const branch = ref('')
const path = ref('')
const entries = ref<TangledEntry[]>([])
const commits = ref<TangledCommit[]>([])
const file = ref('')
const text = ref<string>()
const error = ref('')
const fileError = ref('')
const searching = ref(false)
const loadingTree = ref(false)
const loadingFile = ref(false)
let searchRequest: AbortController | undefined
let treeRequest: AbortController | undefined
let fileRequest: AbortController | undefined

async function search(more = false) {
  searchRequest?.abort()
  const request = new AbortController()
  searchRequest = request
  searching.value = true
  error.value = ''
  if (!more) {
    treeRequest?.abort()
    fileRequest?.abort()
    selected.value = undefined
    repos.value = []
    cursor.value = undefined
  }
  try {
    const needle = query.value.trim()
    const location = parseTangledLocation(needle)
    if (location) {
      const repo = await getTangledRepo(location, request.signal)
      if (!request.signal.aborted) await openRepo(repo, request.signal)
      return
    }
    const results = await searchTangledRepos(needle, request.signal, more ? cursor.value : undefined)
    if (request.signal.aborted) return
    repos.value = [...new Map([...(more ? repos.value : []), ...results.repos].map((repo) => [repo.did, repo])).values()]
    cursor.value = results.cursor
  } catch (cause) {
    if (!request.signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not load public repositories.'
  } finally {
    if (!request.signal.aborted) searching.value = false
  }
}

function selectRepo(repo: TangledRepo) {
  void router.push({ query: { repo: repo.did } })
}

function submitSearch() {
  const needle = query.value.trim()
  if (needle === (route.query.repo ?? '')) void search()
  else void router.push({ query: needle ? { repo: needle } : {} })
}

async function openRepo(repo: TangledRepo, signal: AbortSignal) {
  selected.value = repo
  path.value = ''
  branches.value = []
  entries.value = []
  commits.value = []
  const result = await tangledBranches(repo, signal)
  if (signal.aborted) return
  branches.value = result.branches
  branch.value = result.defaultBranch
  await loadTree('')
}

async function loadTree(directory: string) {
  const repo = selected.value
  if (!repo) return
  treeRequest?.abort()
  fileRequest?.abort()
  const request = new AbortController()
  treeRequest = request
  loadingTree.value = true
  loadingFile.value = false
  file.value = ''
  text.value = undefined
  fileError.value = ''
  error.value = ''
  const ref = branch.value
  try {
    const [tree, history] = await Promise.all([
      tangledTree(repo, ref, directory, request.signal),
      tangledCommits(repo, ref, request.signal).catch(() => []),
    ])
    if (request.signal.aborted) return
    path.value = directory
    entries.value = tree
    commits.value = history
  } catch (cause) {
    if (!request.signal.aborted) error.value = cause instanceof Error ? cause.message : 'Could not read the repository.'
  } finally {
    if (!request.signal.aborted) loadingTree.value = false
  }
}

async function openEntry(entry: TangledEntry) {
  const repo = selected.value
  if (!repo) return
  const target = path.value ? `${path.value}/${entry.name}` : entry.name
  if (entry.mode === '0040000') return loadTree(target)
  fileRequest?.abort()
  const request = new AbortController()
  fileRequest = request
  file.value = target
  text.value = undefined
  fileError.value = ''
  loadingFile.value = true
  try {
    if (entry.size > 256 * 1024 || !['0100644', '0100755'].includes(entry.mode)) {
      throw new Error('Open this entry on Tangled to view it.')
    }
    const value = await tangledTextFile(repo, branch.value, target, request.signal)
    if (!request.signal.aborted) text.value = value
  } catch (cause) {
    if (!request.signal.aborted) fileError.value = cause instanceof Error ? cause.message : 'Could not load the file.'
  } finally {
    if (!request.signal.aborted) loadingFile.value = false
  }
}

function goUp() { void loadTree(path.value.split('/').slice(0, -1).join('/')) }

watch(() => route.query.repo, (value) => {
  treeRequest?.abort()
  fileRequest?.abort()
  selected.value = undefined
  query.value = typeof value === 'string' ? value : ''
  void search()
}, { immediate: true })
onUnmounted(() => {
  searchRequest?.abort()
  treeRequest?.abort()
  fileRequest?.abort()
})
</script>

<template>
  <main class="repos-page">
    <h1>Tangled repositories</h1>
    <form class="repo-search" role="search" @submit.prevent="submitSearch">
      <label class="sr-only" for="repo-query">Find a public repository</label>
      <input id="repo-query" v-model="query" class="input" type="search" maxlength="1024"
        placeholder="Search repositories or paste a Tangled link" />
      <button class="btn btn-primary" type="submit" :disabled="searching">Search</button>
    </form>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <p v-if="searching" class="muted" role="status">Loading repositories…</p>
    <template v-if="selected">
      <section class="repo-detail card">
        <div class="repo-toolbar">
          <h2><a :href="tangledRepoUrl(selected)" target="_blank" rel="noopener noreferrer">{{ selected.name }} ↗</a></h2>
          <label v-if="branches.length">Branch <select v-model="branch" class="select" @change="loadTree('')">
            <option v-for="item in branches" :key="item">{{ item }}</option>
          </select></label>
        </div>
        <p v-if="selected.description">{{ selected.description }}</p>
        <p class="muted repo-did">Repository DID <code>{{ selected.did }}</code></p>
        <div class="repo-toolbar repo-path">
          <button v-if="path" type="button" class="btn btn-secondary btn-sm" @click="goUp">Up a folder</button>
          <code>/{{ path }}</code>
        </div>
        <p v-if="loadingTree" class="muted" role="status">Loading files…</p>
        <ul v-else class="repo-files">
          <li v-for="entry in entries" :key="entry.name">
            <button type="button" class="repo-entry" @click="openEntry(entry)">
              <span>{{ entry.name }}{{ entry.mode === '0040000' ? '/' : '' }}</span>
              <span v-if="entry.mode !== '0040000'" class="muted">{{ entry.size.toLocaleString() }} B</span>
            </button>
          </li>
        </ul>
      </section>
      <section v-if="file" class="card repo-detail">
        <h2>{{ file }}</h2>
        <p v-if="loadingFile" class="muted" role="status">Loading file…</p>
        <p v-if="fileError" class="error-text" role="status">{{ fileError }}</p>
        <pre v-if="text !== undefined"><code>{{ text }}</code></pre>
      </section>
      <section v-if="commits.length" class="card repo-detail">
        <h2>Recent commits</h2>
        <ul class="repo-commits">
          <li v-for="commit in commits" :key="commit.hash">
            <a :href="`${tangledRepoUrl(selected)}/commit/${commit.hash}`" target="_blank" rel="noopener noreferrer">
              {{ commit.message.split('\n')[0] }}
            </a>
            <span class="muted">{{ commit.author?.name }} · <code>{{ commit.hash.slice(0, 8) }}</code></span>
          </li>
        </ul>
      </section>
    </template>
    <ul v-else-if="repos.length" class="repo-results">
      <li v-for="repo in repos" :key="repo.did" class="card">
        <button type="button" class="repo-result" @click="selectRepo(repo)">
          <strong>{{ repo.name }}</strong>
          <span v-if="repo.description" class="muted">{{ repo.description }}</span>
        </button>
      </li>
    </ul>
    <button v-if="!selected && cursor" type="button" class="btn btn-secondary" :disabled="searching" @click="search(true)">More repositories</button>
    <p v-if="!searching && !error && !selected && !repos.length" class="muted">No matching repositories.</p>
  </main>
</template>

<style scoped>
.repos-page { width: min(100% - 2rem, 63rem); margin: 2.5rem auto 4rem; }
h1, h2 { font-family: var(--pckt-font-content); }
h2 { margin: 0; font-size: 1.2rem; }
.repo-search, .repo-toolbar { display: flex; gap: 0.75rem; align-items: center; flex-wrap: wrap; }
.repo-search .input { flex: 1 1 15rem; min-width: 0; }
.repo-search, .repo-detail { margin-bottom: 1rem; }
.repo-detail { min-width: 0; overflow-wrap: anywhere; }
.repo-toolbar { justify-content: space-between; }
.repo-toolbar label { display: flex; align-items: center; gap: 0.5rem; }
.repo-did { font-size: 0.85rem; }
.repo-path { justify-content: start; margin: 0.75rem 0; }
.repo-results, .repo-files, .repo-commits { padding: 0; margin: 0 0 1rem; list-style: none; }
.repo-results { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 16rem), 1fr)); gap: 0.75rem; }
.repo-result, .repo-entry { display: flex; width: 100%; padding: 0.6rem; gap: 0.3rem; text-align: left; border: 0; background: none; color: inherit; font: inherit; cursor: pointer; }
.repo-result { flex-direction: column; }
.repo-entry { justify-content: space-between; }
.repo-entry:hover, .repo-result:hover { background: var(--pckt-bg-muted); }
.repo-files li + li, .repo-commits li + li { border-top: 1px solid var(--pckt-border); }
.repo-commits li { display: grid; gap: 0.25rem; padding: 0.6rem 0; }
pre { overflow: auto; max-height: 65vh; padding: 0.8rem; background: var(--pckt-bg-muted); border-radius: var(--pckt-radius-sm); }
</style>
