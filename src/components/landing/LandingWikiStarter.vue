<script setup lang="ts">
import { RouterLink } from 'vue-router'
import WikiCreateFields from '@/components/WikiCreateFields.vue'
import { useCreateWiki } from '@/composables/useCreateWiki'
import { useAuthStore } from '@/stores/auth'

const auth = useAuthStore()
const { name, content, error, saving, canCreate, create } = useCreateWiki()
</script>

<template>
  <form class="wiki-starter card" aria-labelledby="wiki-starter-title" @submit.prevent="create()">
    <h2 id="wiki-starter-title">Start a wiki</h2>
    <WikiCreateFields
      v-model:name="name"
      v-model:content="content"
      :inert="saving"
      id-prefix="landing-wiki"
    />
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <footer class="wiki-starter-actions">
      <RouterLink :to="{ name: 'create-wiki' }" class="btn btn-ghost btn-sm">
        Choose a template
      </RouterLink>
      <button type="submit" class="btn btn-primary btn-sm" :disabled="!canCreate">
        {{ saving ? 'Creating…' : auth.isAuthenticated ? 'Create wiki' : 'Start locally' }}
      </button>
    </footer>
  </form>
</template>

<style scoped>
.wiki-starter {
  display: grid;
  gap: 0.875rem;
  min-width: 0;
  padding: clamp(1rem, 2.5vw, 1.375rem);
  border-top: 3px solid var(--pckt-accent);
  box-shadow: var(--pckt-shadow);
}

.wiki-starter h2 {
  margin: 0;
  font: 800 clamp(1.125rem, 2.5vw, 1.5rem)/1.2 var(--pckt-font-ui);
  letter-spacing: -0.025em;
}

.wiki-starter-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  gap: 0.5rem;
}
</style>
