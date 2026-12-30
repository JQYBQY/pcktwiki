<script setup lang="ts">
import { shallowRef, watch } from 'vue'
import {
  resolveApprovedReferences,
  type NetworkReference,
} from '@/lib/constellation/references'

const props = defineProps<{ uris: string[] }>()
const approved = shallowRef<NetworkReference[]>([])
watch(() => props.uris, async (uris, _previous, onCleanup) => {
  let current = true
  onCleanup(() => { current = false })
  const references = uris.length ? await resolveApprovedReferences(uris) : []
  if (current) approved.value = references
}, { immediate: true })
</script>

<template>
  <!-- Reader-facing: exists only once an admin has published something. -->
  <section v-if="approved.length" class="referenced-by card">
    <h2>Referenced across the network</h2>
    <p class="referenced-by-lead muted">
      Bookmarks and posts elsewhere on AT Protocol that link here, via
      <a href="https://constellation.microcosm.blue/" target="_blank" rel="noopener noreferrer">
        Constellation
      </a>.
    </p>
    <ul>
      <li v-for="reference in approved" :key="reference.id">
        <a
          v-if="reference.href"
          :href="reference.href"
          target="_blank"
          rel="noopener noreferrer"
        >
          {{ reference.label }}
        </a>
        <span v-else>{{ reference.label }}</span>
      </li>
    </ul>
  </section>

</template>

<style scoped>
.referenced-by {
  margin-top: 1rem;
  padding: 1rem 1.25rem;
}

h2 {
  margin: 0 0 0.375rem;
  font-size: 0.875rem;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--pckt-text-muted);
}

.referenced-by-lead {
  margin: 0 0 0.75rem;
  font-size: 0.8125rem;
  line-height: 1.45;
}

.referenced-by-lead a {
  color: var(--pckt-blue);
}

ul {
  margin: 0;
  padding-left: 1.25rem;
}

li {
  margin: 0.375rem 0;
  font-size: 0.875rem;
}

a {
  color: inherit;
  font-weight: 600;
}

a:hover {
  color: var(--pckt-red);
}

</style>
