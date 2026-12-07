<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { defaultHomeContent } from '@/lib/lichen/default-home'
import { renderMarkdown } from '@/lib/markdown'

const auth = useAuthStore()
const lichen = useLichenStore()
const router = useRouter()

const name = ref('')
const description = ref('')
const language = ref('en')
const visibility = ref<'public' | 'private'>('public')
type StarterId = 'blank' | 'fiction' | 'community' | 'fan'
const starter = ref<StarterId>('blank')
const saving = ref(false)
const importError = ref('')
const importInput = ref<HTMLInputElement | null>(null)

const STARTERS: Record<StarterId, Array<{ slug: string; title: string; body: string }>> = {
  blank: [],
  fiction: [
    {
      slug: 'characters',
      title: 'Characters',
      body: '# Characters\n\nA cast list for your world.\n\n## Major characters\n\n- [[character-name]] — one line about them\n\n## Minor characters\n\n- \n\n[[Category:Meta]]',
    },
    {
      slug: 'locations',
      title: 'Locations',
      body: '# Locations\n\nEvery place worth a page.\n\n- [[place-name]] — one line about it\n\n[[Category:Meta]]',
    },
    {
      slug: 'timeline',
      title: 'Timeline',
      body: '# Timeline\n\nWhat happened, in order.\n\n- **Day 1** — the first event\n\n[[Category:Meta]]',
    },
  ],
  community: [
    {
      slug: 'about',
      title: 'About',
      body: '# About\n\nWhat this community is about, in a paragraph.\n\n[[Category:Meta]]',
    },
    {
      slug: 'rules',
      title: 'Rules',
      body: '# Rules\n\n1. Be kind.\n2. Cite sources where you can.\n3. Disagree with ideas, not people.\n\n[[Category:Meta]]',
    },
    {
      slug: 'news',
      title: 'News',
      body: '# News\n\nWhat changed lately — new pages, decisions, events.\n\n[[Category:Meta]]',
    },
  ],
  fan: [
    {
      slug: 'episodes',
      title: 'Episodes',
      body: '# Episodes\n\nOne page per episode or chapter.\n\n- [[episode-1]] — first airing, key moments\n\n[[Category:Meta]]',
    },
    {
      slug: 'cast',
      title: 'Cast',
      body: '# Cast\n\nEveryone on screen, minor or major.\n\n- [[character-name]] — played by, first appearance\n\n[[Category:Meta]]',
    },
    {
      slug: 'lore',
      title: 'Lore',
      body: '# Lore\n\nThe world behind the story.\n\n- [[lore-entry]] — what fans agree on, what they debate\n\n[[Category:Meta]]',
    },
  ],
}

const STARTER_OPTIONS = ([
  { id: 'blank', label: 'Blank', example: 'My Wiki' },
  { id: 'fiction', label: 'Fiction world', example: 'The Lantern Atlas' },
  { id: 'community', label: 'Community', example: 'Neighborhood Club' },
  { id: 'fan', label: 'Fan wiki', example: 'The Signal Archive' },
] as const).map((option) => {
  const pages = STARTERS[option.id]
  const preview = option.id === 'community' ? pages[1] : pages[0]
  // Use the starter text itself so changes to a template show up in its example.
  const blocks = (preview?.body ?? defaultHomeContent(option.example)).split('\n\n').slice(0, 4)
  if (option.id === 'blank' && blocks[3]) blocks[3] = blocks[3].split('\n')[0]
  return {
    ...option,
    pages: ['Home', ...pages.map((page) => page.title)],
    openPage: preview?.title ?? 'Home',
    html: renderMarkdown(blocks.join('\n\n')),
  }
})

async function createWiki() {
  if (!name.value.trim()) return
  saving.value = true
  importError.value = ''
  const starterPages = STARTERS[starter.value]
  try {
    if (!auth.agent) {
      const { createDraftWiki } = await import('@/lib/offline/draft-wiki')
      const draft = await createDraftWiki(
        name.value.trim(),
        language.value,
        starterPages.map(({ slug, title, body }) => ({ slug, title, content: body })),
      )
      router.push(`/draft/${draft.id}/home`)
      return
    }

    const wiki = await lichen.createWiki(
      auth.agent,
      name.value.trim(),
      language.value,
      visibility.value,
      description.value.trim(),
      defaultHomeContent(name.value.trim()),
    )

    // Seed the starter pages (best-effort — the wiki exists either way).
    for (const page of starterPages) {
      await lichen
        .createNoteWithSlug(
          auth.agent,
          page.slug,
          page.title,
          page.body,
          'Starter page',
        )
        .catch(() => {})
    }

    router.push(`/@${auth.handle}/${wiki.slug}`)
  } finally {
    saving.value = false
  }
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
  if (!file || !auth.agent) return
  saving.value = true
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
    saving.value = false
  }
}
</script>

<template>
  <div class="create-page">
    <div class="create-inner">
      <header class="create-header">
        <h1>Create wiki</h1>
        <p class="muted">
          <template v-if="auth.isAuthenticated">
            Creates <code>wiki.lichen.wiki</code> + home article + admin membership on your PDS.
          </template>
          <template v-else>
            Start locally without signing in, or sign in to publish directly to your PDS.
          </template>
        </p>
      </header>

      <form class="create-workspace card" @submit.prevent="createWiki">
        <div class="create-meta">
          <div class="field create-meta-name">
            <label class="label" for="name">Wiki name</label>
            <input id="name" v-model="name" class="input" type="text" required />
          </div>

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

        <fieldset class="starter-field" :disabled="saving" @keydown.stop>
          <legend class="label">Start from</legend>
          <div class="starter-grid">
            <div v-for="option in STARTER_OPTIONS" :key="option.id" class="starter-card">
              <div class="starter-choice">
                <input
                  :id="`starter-${option.id}`"
                  v-model="starter"
                  type="radio"
                  name="starter"
                  :value="option.id"
                  :aria-describedby="`starter-${option.id}-pages`"
                />
                <label :for="`starter-${option.id}`">{{ option.label }}</label>
              </div>
              <div class="starter-example" inert aria-hidden="true">
                <div class="starter-example-title">{{ option.example }}</div>
                <div class="starter-example-layout">
                  <ul class="starter-example-nav">
                    <li
                      v-for="page in option.pages"
                      :key="page"
                      :class="{ 'starter-example-current': page === option.openPage }"
                    >{{ page }}</li>
                  </ul>
                  <div class="starter-example-article" v-html="option.html" />
                </div>
              </div>
              <p :id="`starter-${option.id}-pages`" class="starter-pages">{{ option.pages.join(' · ') }}</p>
            </div>
          </div>
        </fieldset>

        <footer class="create-workspace-footer">
          <div class="create-formatting-help" />
          <button type="submit" class="btn btn-primary" :disabled="saving || !name.trim()">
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
            <input v-model="trackAsFork" type="checkbox" :disabled="saving" />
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
            :disabled="saving"
            @click="pickImportFile"
          >
            {{ saving ? 'Importing…' : 'Import full backup' }}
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

.create-meta {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem 1rem;
  padding: 1.125rem 1.25rem;
  background: var(--pckt-bg-muted);
  border-bottom: 1px solid var(--pckt-border);
}

.create-meta-name,
.create-meta-description {
  grid-column: 1 / -1;
}

@media (max-width: 560px) {
  .create-meta {
    grid-template-columns: 1fr;
  }
}

.starter-field {
  min-inline-size: 0;
  margin: 1rem 1.25rem 0;
  padding: 0;
  border: 0;
}

.starter-field legend {
  margin-bottom: 0.5rem;
  padding: 0;
}

.starter-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.75rem;
}

.starter-card {
  position: relative;
  display: grid;
  grid-template-rows: auto 1fr auto;
  gap: 0.6rem;
  min-width: 0;
  padding: 0.65rem;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-sm);
  background: var(--pckt-bg-elevated);
}

.starter-card:has(input:checked) {
  border-color: var(--pckt-accent);
  background: var(--pckt-accent-soft);
}

.starter-card:has(input:focus-visible) {
  outline: 2px solid var(--pckt-accent);
  outline-offset: 2px;
}

.starter-choice {
  display: flex;
  align-items: center;
  gap: 0.45rem;
  font-weight: 700;
}

.starter-choice input {
  position: relative;
  z-index: 1;
  margin: 0;
  accent-color: var(--pckt-accent);
}

.starter-choice label::after {
  position: absolute;
  inset: 0;
  content: '';
  cursor: pointer;
}

.starter-field:disabled .starter-choice label::after {
  cursor: default;
}

.starter-example {
  overflow: hidden;
  border: 1px solid var(--pckt-border);
  border-radius: 0.375rem;
  background: var(--pckt-bg-elevated);
}

.starter-example-title {
  padding: 0.4rem 0.55rem;
  border-bottom: 1px solid var(--pckt-border);
  font: 700 0.875rem/1.3 var(--pckt-font-content);
}

.starter-example-layout {
  display: grid;
  grid-template-columns: minmax(3.75rem, 30%) minmax(0, 1fr);
  min-height: 7rem;
}

.starter-example-nav {
  margin: 0;
  padding: 0.4rem 0.25rem;
  border-right: 1px solid var(--pckt-border);
  background: var(--pckt-bg-muted);
  list-style: none;
  color: var(--pckt-text-muted);
  font-size: 0.625rem;
}

.starter-example-nav li {
  padding: 0.2rem;
}

.starter-example-current {
  border-radius: 0.25rem;
  background: var(--pckt-accent-soft);
  color: var(--pckt-text);
  font-weight: 700;
}

.starter-example-article {
  padding: 0.45rem;
  font: 0.6875rem/1.4 var(--pckt-font-content);
  overflow-wrap: anywhere;
}

.starter-example-article :deep(h1) {
  margin: 0 0 0.3rem;
  font-size: 0.875rem;
  line-height: 1.2;
}

.starter-example-article :deep(h2) {
  margin: 0.4rem 0 0.2rem;
  font-size: 0.75rem;
  line-height: 1.2;
}

.starter-example-article :deep(p),
.starter-example-article :deep(ul),
.starter-example-article :deep(ol) {
  margin: 0 0 0.3rem;
}

.starter-example-article :deep(ul),
.starter-example-article :deep(ol) {
  padding-left: 1rem;
}

.starter-pages {
  margin: 0;
  color: var(--pckt-text-muted);
  font-size: 0.75rem;
  line-height: 1.35;
}

@media (max-width: 960px) {
  .starter-grid {
    grid-template-columns: repeat(2, minmax(0, 1fr));
  }
}

@media (max-width: 520px) {
  .starter-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}

.create-workspace-footer {
  display: flex;
  align-items: flex-end;
  justify-content: flex-end;
  gap: 1rem;
  padding: 1rem 1.25rem 1.25rem;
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
