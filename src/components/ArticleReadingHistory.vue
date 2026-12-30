<script setup lang="ts">
import { onBeforeUnmount, onMounted } from 'vue'
import { useRoute } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { publicPath, recordVisit, shelfFor } from '@/lib/reading'
import { loadMarkdown, plainParagraph } from '@/lib/reader-markdown'
import type { LichenNoteWithContent } from '@/types/lichen'

const props = defineProps<{
  handle: string; wikiSlug: string; wikiName: string; note: LichenNoteWithContent
}>()
const route = useRoute()
const auth = useAuthStore()
const storage = shelfFor(auth.did)
const path = publicPath(props.handle, props.wikiSlug, props.note.slug)
const entry = () => ({ path, title: props.note.title, wiki: props.wikiName, y: window.scrollY })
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
let recording = false
onMounted(async () => {
  const shelf = storage.read()
  const prior = shelf.recent.find(r => r.path === path)
  if (shelf.paused) return
  storage.update(s => recordVisit(s, { ...entry(), y: prior?.y || 0 }))
  recording = true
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
  if (recording) remember()
  window.removeEventListener('pagehide', remember)
})
</script>

<template></template>
