<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useAuthStore } from '@/stores/auth'
import { shelfFor, type Shelf } from '@/lib/reading'

const props = defineProps<{ compact?: boolean }>()
const auth = useAuthStore()
const storage = computed(() => shelfFor(auth.did))
const shelf = ref(storage.value.read())
const failed = ref(false)
watch(storage, value => { shelf.value = value.read(); failed.value = false })
function change(edit: (s: Shelf) => void) {
  failed.value = !storage.value.update(edit)
  shelf.value = storage.value.read()
}
const lists = computed(() => [...new Set(shelf.value.saved.map(row => row.list))])
const recent = computed(() => shelf.value.recent.slice(0, props.compact ? 3 : 30))
</script>
<template>
  <section v-if="!compact || recent.length || lists.length" class="shelf card">
    <h2>{{ recent.length ? 'Continue reading' : 'Reading lists' }}</h2>
    <p class="muted">{{ auth.did ? 'Saved on this device for your account.' : 'Saved for this tab only while signed out.' }}</p>
    <ul>
      <li v-for="row in recent" :key="row.path">
        <RouterLink :to="{ path: row.path, query: { resume: '1' } }">{{ row.title }} · {{ row.wiki }}</RouterLink>
      </li>
    </ul>
    <RouterLink v-if="compact" to="/library">Manage history and reading lists →</RouterLink>
    <template v-else>
      <button class="btn btn-sm" @click="change(s => s.paused = !s.paused)">{{ shelf.paused ? 'Resume history' : 'Pause history' }}</button>
      <button v-if="recent.length" class="btn btn-sm" @click="change(s => s.recent = [])">Clear history</button>
      <section v-for="list in lists" :key="list">
        <h3>{{ list }}</h3>
        <ul>
          <li v-for="row in shelf.saved.filter(i => i.list === list)" :key="row.path">
            <RouterLink :to="row.path">{{ row.title }} · {{ row.wiki }}</RouterLink>
            <button class="btn btn-sm" :aria-label="'Remove ' + row.title" @click="change(s => s.saved = s.saved.filter(i => i.path !== row.path))">Remove</button>
          </li>
        </ul>
      </section>
      <p v-if="!lists.length" class="muted">Use Reading tools on a public article to bookmark it.</p>
      <p v-if="failed" role="alert">This browser could not save the change.</p>
    </template>
  </section>
</template>
<style scoped>
.shelf { margin: 1rem auto; max-width: 64rem; padding: 1rem; overflow-wrap: anywhere; }
li { margin: .45rem 0; }
button { margin-inline: .35rem; }
</style>
