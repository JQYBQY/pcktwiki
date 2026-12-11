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
type StarterId = 'blank' | 'fiction' | 'community' | 'fan'
const starter = ref<StarterId>('blank')
const importing = ref(false)
const busy = computed(() => saving.value || importing.value)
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
  {
    id: 'blank',
    label: 'Blank',
    description: 'Start with one page for notes, docs, or a structure of your own.',
    example: 'Project Notes',
    preview: 'Home',
    entries: [],
  },
  {
    id: 'fiction',
    label: 'Fiction world',
    description: 'Build an original world for a story, game, or tabletop campaign.',
    example: 'The Lantern Atlas',
    preview: 'Timeline',
    entries: [
      { label: 'Year 0', title: 'The lantern goes dark' },
      { label: 'Year 12', title: 'The first voyage' },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    description: 'Help a club, team, or group share its rules and updates.',
    example: 'The Trail Club',
    preview: 'Club handbook',
    entries: [
      { label: 'Rules', title: 'Trail etiquette' },
      { label: 'News', title: 'Saturday hike' },
    ],
  },
  {
    id: 'fan',
    label: 'Fan wiki',
    description: 'Catalog episodes, cast, and lore for a series or game you follow.',
    example: 'The Signal Archive',
    preview: 'Episodes',
    entries: [
      { label: '01', title: 'First Contact' },
      { label: '02', title: 'Lost Frequency' },
    ],
  },
] as const).map((option) => ({
  ...option,
  pages: ['Home', ...STARTERS[option.id].map((page) => page.title)],
}))

async function createWiki() {
  if (busy.value) return
  importError.value = ''
  await create({
    language: language.value,
    visibility: visibility.value,
    description: description.value,
    starterPages: STARTERS[starter.value].map(({ slug, title, body }) => ({ slug, title, content: body })),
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

        <fieldset class="starter-field" :disabled="busy" @keydown.stop>
          <legend class="label">Start from</legend>
          <p class="starter-guide">Pick the starter pages that fit your wiki. Each card shows an example of how you could use them.</p>
          <div class="starter-grid">
            <div v-for="option in STARTER_OPTIONS" :key="option.id" class="starter-card">
              <div class="starter-choice">
                <input
                  :id="`starter-${option.id}`"
                  v-model="starter"
                  type="radio"
                  name="starter"
                  :value="option.id"
                  :aria-describedby="`starter-${option.id}-purpose starter-${option.id}-pages`"
                />
                <label :for="`starter-${option.id}`">{{ option.label }}</label>
              </div>
              <p :id="`starter-${option.id}-purpose`" class="starter-purpose">{{ option.description }}</p>
              <div class="starter-example" :data-starter="option.id" aria-hidden="true">
                <div class="starter-example-heading">
                  <span>{{ option.example }}</span>
                  <strong>{{ option.preview }}</strong>
                </div>
                <ul v-if="option.entries.length" class="starter-example-entries">
                  <li v-for="entry in option.entries" :key="entry.label">
                    <span>{{ entry.label }}</span>
                    <strong>{{ entry.title }}</strong>
                  </li>
                </ul>
                <p v-else class="starter-example-note">Ideas, links, and things to remember.</p>
              </div>
              <p :id="`starter-${option.id}-pages`" class="starter-pages">
                <strong>Starter pages</strong>
                {{ option.pages.join(' · ') }}
              </p>
            </div>
          </div>
        </fieldset>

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

.starter-field {
  min-inline-size: 0;
  margin: 1rem 1.25rem 0;
  padding: 0;
  border: 0;
}

.starter-field legend {
  margin-bottom: 0.25rem;
  padding: 0;
}

.starter-guide {
  margin: 0 0 0.75rem;
  color: var(--pckt-text-muted);
  font-size: 0.875rem;
  line-height: 1.45;
}

.starter-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 0.75rem;
}

.starter-card {
  position: relative;
  display: grid;
  grid-template-rows: auto auto 1fr auto;
  gap: 0.65rem;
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

.starter-purpose {
  min-height: 4.35em;
  margin: 0;
  color: var(--pckt-text-muted);
  font-size: 0.8125rem;
  line-height: 1.45;
}

.starter-example {
  --starter-ink: var(--pckt-text-muted);
  display: grid;
  align-content: start;
  gap: 0.65rem;
  min-height: 9.75rem;
  padding: 0.75rem;
  border: 1px solid color-mix(in srgb, var(--starter-ink) 24%, var(--pckt-border));
  border-radius: var(--pckt-radius-sm);
  background: color-mix(in srgb, var(--starter-ink) 8%, var(--pckt-bg-elevated));
  overflow-wrap: anywhere;
}

.starter-example[data-starter='blank'] {
  align-content: center;
  border-style: dashed;
  background: var(--pckt-bg-elevated);
}

.starter-example[data-starter='fiction'] {
  --starter-ink: var(--pckt-blue);
}

.starter-example[data-starter='community'] {
  --starter-ink: var(--pckt-green);
}

.starter-example[data-starter='fan'] {
  --starter-ink: var(--pckt-red);
}

.starter-example-heading {
  display: grid;
  gap: 0.15rem;
}

.starter-example-heading span,
.starter-example-entries span {
  color: var(--pckt-text-muted);
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1.25;
}

.starter-example-heading strong {
  font: 700 1rem/1.2 var(--pckt-font-content);
}

.starter-example-entries {
  display: grid;
  gap: 0.35rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.starter-example-entries li {
  display: grid;
  align-content: start;
  gap: 0.13rem;
  min-width: 0;
  font-size: 0.75rem;
  line-height: 1.3;
}

[data-starter='fiction'] .starter-example-entries {
  gap: 0;
}

[data-starter='fiction'] li {
  position: relative;
  border-inline-start: 1px solid var(--starter-ink);
  padding: 0 0 0.4rem 0.65rem;
}

[data-starter='fiction'] li::before {
  position: absolute;
  inset: 0.25rem auto auto -0.22rem;
  width: 0.375rem;
  height: 0.375rem;
  border-radius: 50%;
  background: var(--starter-ink);
  content: '';
}

[data-starter='community'] .starter-example-entries {
  grid-template-columns: repeat(2, minmax(0, 1fr));
}

[data-starter='community'] li,
[data-starter='fan'] li {
  padding: 0.4rem;
  border-radius: 0.3rem;
  background: var(--pckt-bg-elevated);
}

[data-starter='fan'] li {
  grid-template-columns: 1.5rem minmax(0, 1fr);
  align-items: center;
  column-gap: 0.45rem;
}

[data-starter='fan'] li span {
  padding: 0.2rem 0;
  border-radius: 0.2rem;
  background: color-mix(in srgb, var(--starter-ink) 13%, var(--pckt-bg-elevated));
  text-align: center;
}

.starter-example-note {
  margin: 0;
  color: var(--pckt-text-muted);
  font-size: 0.75rem;
}

.starter-pages {
  margin: 0;
  color: var(--pckt-text-muted);
  font-size: 0.75rem;
  line-height: 1.35;
}

.starter-pages strong {
  display: block;
  margin-bottom: 0.15rem;
  color: var(--pckt-text);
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

  .starter-purpose {
    min-height: 0;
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
