<script setup lang="ts">
import { computed, defineAsyncComponent, onBeforeUnmount, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { publicPath, recordVisit, shelfFor } from '@/lib/reading'
import { canShareArticle } from '@/lib/lichen/public-article'
import { loadMarkdown, plainParagraph } from '@/lib/reader-markdown'
import type { LichenNoteWithContent } from '@/types/lichen'

const RelatedArticles = defineAsyncComponent(() => import('./RelatedArticles.vue'))
const props = defineProps<{
  handle: string; wikiSlug: string; wikiName: string; note: LichenNoteWithContent; notes: LichenNoteWithContent[]
}>()
const route = useRoute()
const auth = useAuthStore()
const storage = shelfFor(auth.did)
const path = publicPath(props.handle, props.wikiSlug, props.note.slug)
const entry = () => ({ path, title: props.note.title, wiki: props.wikiName, y: window.scrollY })
const shelf = ref(storage.read())
const lists = computed(() => [...new Set(shelf.value.saved.map(b => b.list))])
const saved = computed(() => shelf.value.saved.find(b => b.path === path))
const list = ref(saved.value?.list ?? 'Read later')
const status = ref('')
const compare = ref<HTMLDialogElement>()
const comparing = ref(false)
const articleText = ref<typeof import('@/lib/article-text').articleText>()
async function openComparison() {
  try {
    articleText.value = (await import('@/lib/article-text')).articleText
    comparing.value = true
    compare.value?.showModal()
  } catch { status.value = 'Could not load comparison. Try again.' }
}
const second = ref('')
const explore = ref(false)
const embed = computed(() => {
  const src = new URL('embed.html', __SITE_URL__)
  src.hash = path
  return '<iframe src="' + src.href + '" title="Wiki article" loading="lazy" width="100%" height="480" sandbox="allow-scripts" referrerpolicy="no-referrer"></iframe>'
})
const candidates = computed(() => props.notes.filter(n => n.uri !== props.note.uri && canShareArticle(n)))
const other = computed(() => candidates.value.find(n => n.uri === second.value))
function save(remove = false) {
  const ok = storage.update(s => {
    s.saved = s.saved.filter(b => b.path !== path)
    if (!remove) s.saved.unshift({ ...entry(), list: list.value.trim() || 'Read later' })
  })
  shelf.value = storage.read()
  status.value = ok ? (remove ? 'Removed' : 'Bookmark saved') : 'Could not save to this browser.'
}
let frame = 0
function remember() {
  const y = window.scrollY
  storage.update(s => {
    const item = s.recent.find(row => row.path === path)
    if (!item || s.paused) return
    item.y = y
    const article = document.querySelector('article.page-content')
    item.articleOffset = article && y > 0 ? -article.getBoundingClientRect().top : undefined
  })
}
let disposed = false
onMounted(async () => {
  const prior = shelf.value.recent.find(r => r.path === path)
  if (shelf.value.paused) return
  storage.update(s => recordVisit(s, { ...entry(), y: prior?.y || 0 }))
  window.addEventListener('pagehide', remember)
  if (route.query.resume === '1' && !route.hash && prior?.y) {
    // The toolbar and fork list above the article can change height.
    if (!plainParagraph(props.note.content)) await loadMarkdown().catch(() => {})
    if (disposed) return
    frame = requestAnimationFrame(() => {
      const article = document.querySelector('article.page-content')
      const y = article && typeof prior.articleOffset === 'number' && Number.isFinite(prior.articleOffset)
        ? window.scrollY + article.getBoundingClientRect().top + prior.articleOffset
        : prior.y
      window.scrollTo(0, y)
    })
  }
})
onBeforeUnmount(() => {
  disposed = true
  cancelAnimationFrame(frame)
  if (!shelf.value.paused) remember()
  window.removeEventListener('pagehide', remember)
})
</script>
<template>
  <details class="reading-tools">
    <summary>Reading tools · {{ saved ? 'Bookmarked' : 'Bookmark' }}, compare and embed</summary>
    <p class="muted">{{ auth.did ? 'Saved on this device.' : 'Saved for this tab while signed out.' }}</p>
    <form @submit.prevent="save()">
      <label>Reading list <input v-model="list" maxlength="60" list="reading-lists" /></label>
      <datalist id="reading-lists"><option v-for="name in lists" :key="name">{{ name }}</option></datalist>
      <button class="btn btn-sm">{{ saved ? 'Move bookmark' : 'Bookmark article' }}</button>
      <button v-if="saved" type="button" class="btn btn-sm" @click="save(true)">Remove bookmark</button>
      <span role="status">{{ status }}</span>
    </form>
    <RouterLink to="/library">View reading lists and history</RouterLink>
    <button class="btn btn-sm" @click="openComparison">Read side by side</button>
    <details>
      <summary>Embed this article</summary>
      <textarea aria-label="Embed code" rows="4" readonly :value="embed" @focus="($event.target as HTMLTextAreaElement).select()" />
    </details>
    <dialog ref="compare" @close="comparing = false" aria-label="Read side by side">
      <button class="btn btn-sm" @click="compare?.close()">Close</button>
      <select v-if="comparing" v-model="second" aria-label="Second article">
        <option value="">Choose another article</option>
        <option v-for="n in candidates" :key="n.uri" :value="n.uri">{{ n.title }}</option>
      </select>
      <div v-if="comparing && articleText" class="columns">
        <section v-for="item in [note, other]" :key="item?.uri" tabindex="0">
          <template v-if="item"><h2>{{ item.title }}</h2><div v-html="articleText(item.content)" /></template>
          <p v-else>Choose a published article to compare its text.</p>
        </section>
      </div>
    </dialog>
  </details>
  <button v-if="!explore" class="btn btn-sm" @click="explore = true">Continue exploring</button>
  <RelatedArticles v-else :handle="handle" :wiki-slug="wikiSlug" :wiki-name="wikiName" :title="note.title" />
</template>
<style scoped>
.reading-tools { padding-block: .85rem; border-top: 1px solid var(--pckt-border); margin-top: 1rem; }
summary { cursor: pointer; }
input, select, textarea { padding: .5rem; max-width: 100%; }
textarea { width: 100%; }
button { margin: .4rem; }
dialog { width: 94vw; background: var(--pckt-bg); color: var(--pckt-text); border: 1px solid var(--pckt-border); }
dialog::backdrop { background: #15151588; }
.columns { display: grid; grid-template-columns: repeat(2,minmax(0,1fr)); gap: 1rem; }
.columns section { overflow-wrap: anywhere; overflow: auto; height: 70vh; line-height: 1.65; padding: .75rem; background: var(--pckt-bg-muted); }
</style>
