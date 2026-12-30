<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { useCreateWiki } from '@/composables/useCreateWiki'
import WikiCreateFields from '@/components/WikiCreateFields.vue'

const auth = useAuthStore()
const lichen = useLichenStore()
const router = useRouter()

const { name, content, error, saving, canCreate, create } = useCreateWiki()
const description = ref('')
const language = ref('en')
const visibility = ref<'public' | 'private'>('public')
const importing = ref(false)
const busy = computed(() => saving.value || importing.value)
const importError = ref('')
const importInput = ref<HTMLInputElement | null>(null)

async function createWiki() {
  if (busy.value) return
  importError.value = ''
  await create({
    language: language.value,
    visibility: visibility.value,
    description: description.value,
  })
}

/**
 * Track the imported wiki as a fork of the one the bundle came from. Off by
 * default so restoring your own backup does not gain an upstream.
 */
const trackAsFork = ref(false)

function pickImportFile() {
  importError.value = ''
  importInput.value?.click()
}

async function importWiki(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file || !auth.agent || busy.value) return
  importing.value = true
  importError.value = ''
  try {
    await lichen.loadOwnerWikis(auth.agent)
    const { parseWikiZip } = await import('@/lib/export/wiki-bundle')
    const { importWikiBundle } = await import('@/lib/export/wiki-import')
    const bundle = await parseWikiZip(file)
    const result = await importWikiBundle(
      auth.agent,
      bundle,
      lichen.wikis.map((w) => w.slug),
      { trackAsFork: trackAsFork.value },
    )
    router.push(`/@${auth.handle}/${result.slug}`)
  } catch (err) {
    importError.value = err instanceof Error ? err.message : 'Could not import wiki'
  } finally {
    importing.value = false
  }
}
</script>

<template>
  <div class="create-page">
    <div class="create-inner">
      <header class="create-header">
        <h1>Create wiki</h1>
        <p v-if="!auth.isAuthenticated" class="muted">
          Start locally without signing in, or sign in to publish directly to your PDS.
        </p>
      </header>

      <form class="create-workspace card" @submit.prevent="createWiki">
        <WikiCreateFields
          v-model:name="name"
          v-model:content="content"
          :inert="busy"
          id-prefix="new-wiki"
          class="create-fields"
        />
        <div class="create-meta" :inert="busy">
          <div class="field create-meta-description">
            <label class="label" for="description">Description</label>
            <textarea id="description" v-model="description" class="textarea" rows="2" />
          </div>

          <div class="field">
            <label class="label" for="language">Language</label>
            <select id="language" v-model="language" class="select">
              <option value="en">English</option>
              <option value="fr">Français</option>
              <option value="ja">日本語</option>
            </select>
          </div>

          <div class="field">
            <label class="label" for="visibility">Visibility</label>
            <select id="visibility" v-model="visibility" class="select">
              <option value="public">Public</option>
              <option value="private">Unlisted</option>
            </select>
            <p class="muted field-note">
              Unlisted hides a wiki in the app but does not encrypt it — its records stay
              readable in your PDS repo. Don't put anything secret in a wiki.
            </p>
          </div>
        </div>

        <footer class="create-workspace-footer">
          <p v-if="error" class="error-text create-error" role="alert">{{ error }}</p>
          <button type="submit" class="btn btn-primary" :disabled="!canCreate || importing">
            {{
              saving
                ? 'Creating…'
                : auth.isAuthenticated
                  ? 'Create wiki'
                  : 'Start locally'
            }}
          </button>
        </footer>
      </form>

      <section v-if="auth.isAuthenticated" class="import-card card">
        <div class="import-copy">
          <h2>Restore from export</h2>
          <p class="muted">
            Import a full <code>.pcktwiki.zip</code> backup (pages, images, and navigation)
            from this or another account.
          </p>
          <label class="import-fork">
            <input v-model="trackAsFork" type="checkbox" :disabled="busy" />
            <span>
              Track as a fork of the original
              <small class="muted">
                Keeps a link to the wiki this backup came from so you can pull in its
                later changes. Leave off when restoring your own backup.
              </small>
            </span>
          </label>
          <p v-if="importError" class="error-text">{{ importError }}</p>
        </div>
        <div class="import-actions">
          <input
            ref="importInput"
            type="file"
            accept=".zip,.pcktwiki.zip,application/zip"
            hidden
            @change="importWiki"
          />
          <button
            type="button"
            class="btn btn-secondary"
            :disabled="busy"
            @click="pickImportFile"
          >
            {{ importing ? 'Importing…' : 'Import full backup' }}
          </button>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped>
.field-note {
  margin: 0.375rem 0 0;
  font-size: 0.75rem;
  line-height: 1.5;
}

.create-page {
  padding: 2rem 1.25rem 4rem;
}

.create-inner {
  max-width: 1100px;
  margin: 0 auto;
  display: grid;
  gap: 1rem;
}

.create-header {
  margin-bottom: 0.25rem;
}

.create-header h1 {
  margin: 0 0 0.25rem;
  font-family: var(--pckt-font-content);
}

.create-header p {
  margin: 0;
}

.create-workspace {
  display: grid;
  gap: 0;
  padding: 0;
  overflow: hidden;
}

.create-fields {
  padding: 1.125rem 1.25rem;
}

.create-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem 1rem;
  padding: 1.125rem 1.25rem;
  background: var(--pckt-bg-muted);
  border-bottom: 1px solid var(--pckt-border);
}

.create-meta-description {
  grid-column: 1 / -1;
}

@media (max-width: 560px) {
  .create-meta {
    grid-template-columns: 1fr;
  }
}

.create-workspace-footer {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 1rem;
  padding: 1rem 1.25rem 1.25rem;
}

.create-error {
  margin: 0 auto 0 0;
}

.import-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  padding: 1.125rem 1.25rem;
  flex-wrap: wrap;
}

.import-copy h2 {
  margin: 0 0 0.25rem;
  font-size: 1rem;
}

.import-copy p {
  margin: 0;
}

.import-fork {
  display: flex;
  gap: 0.5rem;
  align-items: flex-start;
  margin-top: 0.625rem;
  font-size: 0.875rem;
  line-height: 1.4;
}

.import-fork small {
  display: block;
}

.import-copy .error-text {
  margin-top: 0.5rem;
}

.import-actions {
  flex-shrink: 0;
}
</style>
