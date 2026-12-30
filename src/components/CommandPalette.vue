<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { listDraftWikis } from '@/lib/offline/draft-wiki'
import { normalizeArticleSlug } from '@/lib/atproto/lichen'
import { isSearchableNote } from '@/lib/lichen/search'
import { fetchWikiDirectorySnapshot } from '@/lib/lichen/wiki-directory-snapshot'

const emit = defineEmits<{ close: [] }>()
const dialog = ref<HTMLDialogElement>()
const auth = useAuthStore()
const store = useLichenStore()
const route = useRoute()
const router = useRouter()
const editor = document.querySelector('.wiki-editor-surface')
const query = ref('')
const selected = ref(0)
type Choice = { label: string; path: string }
const drafts = ref<Choice[]>([])
const directory = ref<Choice[]>([])
const context = computed(() => {
  const { handle, wikiSlug } = route.meta.domainWiki ?? route.params
  return handle && wikiSlug && store.activeWikiScope === handle + '/' + wikiSlug && !store.error && !store.loading
    ? '/@' + encodeURIComponent(String(handle)) + '/' + encodeURIComponent(String(wikiSlug)) : ''
})
onMounted(() => {
  dialog.value?.showModal()
  void listDraftWikis().then(rows => { drafts.value = rows.map(d => ({ label: 'Draft · ' + d.name, path: '/draft/' + encodeURIComponent(d.id) + '/home' })) }).catch(() => {})
  void fetchWikiDirectorySnapshot().then(data => {
    directory.value = (data?.wikis ?? []).map(w => ({ label: 'Wiki · ' + w.name + ' @' + w.handle, path: '/@' + w.handle + '/' + w.slug }))
  })
})
const choices = computed(() => {
  const term = query.value.trim().toLowerCase()
  const base = context.value
  const list = [
    { label: 'Library, reading lists and drafts', path: '/library' },
    { label: 'Create a wiki', path: '/wiki/new' },
    { label: 'Browse wikis', path: '/wikis' },
    { label: 'Following', path: '/feed' },
    ...drafts.value,
  ]
  if (editor) list.unshift({ label: 'Insert wiki link', path: '' })
  const slug = normalizeArticleSlug(term)
  if (base && store.currentWiki) {
    const current = String(route.params.noteSlug || store.currentWiki.homeSlug || 'home')
    list.unshift({ label: 'Article history', path: base + '/' + encodeURIComponent(current) + '/history' })
    if (auth.did === store.currentWiki.ownerDid) {
      list.unshift({ label: 'Settings and exports', path: base + '/settings' },
        { label: 'Wiki health', path: base + '/special/maintenance' })
    }
    for (const note of store.readerNotes) {
      if (note.title.toLowerCase().includes(term) && isSearchableNote(note)) {
        list.push({ label: 'Article · ' + note.title, path: base + '/' + encodeURIComponent(note.slug) })
        if (list.length > drafts.value.length + 14) break
      }
    }
  }
  const matches = [...list, ...directory.value].filter(c => c.label.toLowerCase().includes(term)).slice(0, 20)
  if (term && base && slug && auth.did === store.currentWiki?.ownerDid && !store.getNoteBySlug(slug)) {
    matches.push({ label: 'Create article · ' + slug, path: base + '/edit/' + encodeURIComponent(slug) })
  }
  if (term) matches.push({ label: 'Search all wikis for “' + term + '”', path: '/search?q=' + encodeURIComponent(term) })
  return matches
})
function move(step: number) {
  selected.value = (selected.value + choices.value.length + step) % choices.value.length
  document.getElementById('choice-' + selected.value)?.scrollIntoView({ block: 'nearest' })
}
function go(item?: Choice) {
  if (!item) return
  dialog.value?.close()
  if (item.path) void router.push(item.path)
  else editor?.dispatchEvent(new Event('pckt-insert-link'))
}
</script>
<template>
  <dialog ref="dialog" aria-label="Commands" @close="emit('close')" @click.self="dialog?.close()">
    <div class="commands">
      <input v-model="query" type="search" autofocus placeholder="Find an article, wiki or command" aria-label="Find commands"
        @input="selected = 0" @keydown.down.prevent="move(1)" @keydown.up.prevent="move(-1)" @keydown.enter.prevent="go(choices[selected])" />
      <div class="choices">
        <button v-for="(choice,i) in choices" :id="'choice-' + i" :key="choice.path + i" :class="{ selected: selected === i }" @click="go(choice)">
          {{ choice.label }}
        </button>
      </div>
      <button class="btn btn-sm" @click="dialog?.close()">Close · Esc</button>
    </div>
  </dialog>
</template>
<style scoped>
dialog { color: var(--pckt-text); background: var(--pckt-bg); border: 1px solid var(--pckt-border); border-radius: 1rem; width: min(34rem,94vw); padding: 0; }
dialog::backdrop { background: #1118; }
.commands { padding: 1rem; }
input { box-sizing: border-box; width: 100%; padding: .8rem; font-size: 1rem; }
.choices { max-height: 52vh; overflow: auto; margin: .5rem 0; }
.choices button { width: 100%; text-align: left; background: transparent; color: inherit; border: 0; padding: .75rem; cursor: pointer; overflow-wrap: anywhere; }
.choices button:hover,.choices .selected { background: var(--pckt-bg-muted); text-decoration: underline; }
</style>
