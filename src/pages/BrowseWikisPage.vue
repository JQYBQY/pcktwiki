<script setup lang="ts">
import { computed, defineAsyncComponent, ref, watch } from 'vue'
import { RouterLink, useRoute, useRouter } from 'vue-router'
import WikiAvatar from '@/components/WikiAvatar.vue'
import { GUEST_FEED_TOPICS, getTopicById } from '@/data/guest-feed'
import { recentWikis, topicsForWiki } from '@/lib/lichen/browse-topics'
import { listFeaturedWikiReferences, loadFeaturedWikis, sortWikisByNoteCount, wikiPath } from '@/data/featured-wikis'
import { useWatchlist } from '@/composables/useWatchlist'
import {
  directoryKey,
  getCachedWikiDirectory,
  loadIndexedLichenWikis,
  loadDirectoryStats,
  loadWikiDirectory,
  mergeWikiDiscoveries,
  type DirectoryWiki,
} from '@/lib/lichen/wiki-directory'
import { fetchWikiDirectorySnapshot } from '@/lib/lichen/wiki-directory-snapshot'
import { listBookmarks } from '@/lib/lichen/bookmarks'
import { remixWiki } from '@/lib/lichen/fork-wiki'
import { useAuthStore } from '@/stores/auth'

type ExploreChip = 'explore' | 'hot' | 'fresh' | 'featured' | 'collections' | 'blogs' | 'following'
const BlogDiscovery = defineAsyncComponent(() => import('@/components/BlogDiscovery.vue'))

const auth = useAuthStore()
const router = useRouter()
const route = useRoute()
const chip = computed<ExploreChip>(() =>
  CHIPS.find((item) => item.id === route.query.tab)?.id ?? 'explore',
)
const blogTab = computed(() => chip.value === 'blogs' || chip.value === 'following')
const visibleCount = ref(18)
const topic = computed({
  get: () => typeof route.query.topic === 'string' ? getTopicById(route.query.topic)?.id ?? '' : '',
  set: (value: string) => {
    void router.replace({ query: { ...route.query, topic: value || undefined } })
  },
})
watch(topic, () => { visibleCount.value = 18 })

const { wikis: subscribedWikis, sync: syncWatchlist } = useWatchlist()

const directWikis = ref<DirectoryWiki[]>(getCachedWikiDirectory() ?? [])
const indexedWikis = ref<DirectoryWiki[]>([])
const searchedWikis = ref<DirectoryWiki[]>([])
const directory = computed(() => mergeWikiDiscoveries(indexedWikis.value, directWikis.value))
const directoryStats = ref<Record<string, { notes: number; lastActivity: string | null }>>({})
const directoryLoading = ref(false)
const directoryError = ref(false)
let directoryRequested = false
const search = ref('')
const remixing = ref('')
const remixDone = ref('')
const remixError = ref('')
const starred = ref<Array<{ uri: string; wikiRef: string }>>([])

void syncWatchlist()
watch(() => auth.agent, async (agent) => {
  starred.value = []
  if (!agent) return
  const rows = await listBookmarks(agent, agent.assertDid).catch(() => [])
  if (auth.agent === agent) starred.value = rows
}, { immediate: true })

async function loadDirectory(refresh = false) {
  if (directoryLoading.value) return
  directoryLoading.value = true
  directoryError.value = false
  try {
    const snapshot = !refresh && await fetchWikiDirectorySnapshot()
    if (snapshot) directWikis.value = snapshot.wikis
    else await loadLiveDirectory(refresh)
  } finally {
    directoryLoading.value = false
  }
}

async function loadLiveDirectory(force: boolean) {
  const index = loadIndexedLichenWikis().then((wikis) => {
    indexedWikis.value = wikis
    return true
  }).catch(() => false)
  try {
    const wikis = await loadWikiDirectory({ force })
    directWikis.value = wikis
    await index
    const dids = [...new Set(directory.value.filter((wiki) => !wiki.lastActivity).map((wiki) => wiki.did).filter(Boolean))]
    directoryStats.value = await loadDirectoryStats(dids)
  } catch {
    directoryError.value = !await index
  }
}

function wikiActivity(wiki: DirectoryWiki) {
  return wiki.lastActivity ?? directoryStats.value[wiki.did]?.lastActivity ?? ''
}

function relativeTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  const diff = Date.now() - Date.parse(iso)
  if (Number.isNaN(diff)) return '—'
  const days = Math.floor(diff / 86_400_000)
  if (days <= 0) return 'today'
  if (days === 1) return 'yesterday'
  if (days < 30) return `${days}d ago`
  const months = Math.floor(days / 30)
  if (months < 12) return `${months}mo ago`
  return `${Math.floor(months / 12)}y ago`
}

/* ------------------------------ Wiki of the day ---------------------------- */

/** Deterministic daily rotation so the pick changes at midnight, not per load. */
const dayIndex = computed(() => {
  const now = new Date()
  const start = Date.UTC(now.getUTCFullYear(), 0, 0)
  return Math.floor((Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - start) / 86_400_000)
})

// The daily card needs only metadata. Fetching complete histories for every
// featured author is reserved for the explicit Featured tab.
const featuredKeys = new Set(listFeaturedWikiReferences().map(({ handle, slug }) => directoryKey(handle, slug)))
const featured = ref<DirectoryWiki[]>([])
const featuredLoading = ref(false)
const featuredError = ref(false)
async function loadFeatured() {
  if (featuredLoading.value) return
  featuredLoading.value = true
  featuredError.value = false
  try {
    featured.value = sortWikisByNoteCount(await loadFeaturedWikis({ force: true })).map((wiki) => ({
      ...wiki, did: '', pdsHost: '', createdAt: wiki.createdAt ?? '', lastActivity: wiki.updatedAt,
    }))
  } catch {
    featuredError.value = true
  } finally {
    featuredLoading.value = false
  }
}
const wikiOfTheDay = computed(() => {
  const selected = directory.value.filter((wiki) => wiki.did && featuredKeys.has(directoryKey(wiki.handle, wiki.slug)))
  const withArticles = selected.filter((wiki) => (wiki.noteCount ?? 0) > 0)
  const pool = withArticles.length ? withArticles : selected
  return pool[dayIndex.value % pool.length] ?? null
})
const showDailyPick = computed(() => chip.value === 'explore' && !!wikiOfTheDay.value)
const showRail = computed(() => !blogTab.value && (showDailyPick.value || !!subscribedWikis.value.length || !!starred.value.length))

const dailyIntro = computed(() => {
  const wiki = wikiOfTheDay.value
  if (!wiki) return ''
  const sentences = wiki.description.split(/(?<=[.!?])\s+/).filter(Boolean)
  return sentences[0] ?? wiki.description
})

const CHIPS: Array<{ id: ExploreChip; label: string }> = [
  { id: 'explore', label: 'All wikis' },
  { id: 'hot', label: 'Active' },
  { id: 'fresh', label: 'New' },
  { id: 'featured', label: 'Featured' },
  { id: 'collections', label: 'Collections' },
  { id: 'blogs', label: 'Blogs' },
  { id: 'following', label: 'Following blogs' },
]

watch(chip, (tab) => {
  visibleCount.value = 18
  if (tab === 'featured' && !featured.value.length) void loadFeatured()
  if (!blogTab.value && tab !== 'featured' && !directoryRequested) {
    directoryRequested = true
    void loadDirectory()
  }
}, { immediate: true })
watch([search, chip], ([value, tab], _, onCleanup) => {
  visibleCount.value = 18
  searchedWikis.value = []
  const query = value.trim()
  if (tab !== 'explore' || query.length < 2) return
  const controller = new AbortController()
  const timer = setTimeout(() => {
    void loadIndexedLichenWikis(query, controller.signal).then((wikis) => {
      if (!controller.signal.aborted) searchedWikis.value = wikis
    }).catch(() => {})
  }, 250)
  onCleanup(() => { clearTimeout(timer); controller.abort() })
})

function selectTab(id: ExploreChip) {
  void router.replace({ query: { ...route.query, tab: id === 'explore' ? undefined : id } })
}

/* -------------------------------- Directory ------------------------------- */

const allWikis = computed(() => {
  const query = search.value.trim().toLowerCase()
  const source = chip.value === 'featured' ? featured.value
    : searchedWikis.value.length ? mergeWikiDiscoveries([...indexedWikis.value, ...searchedWikis.value], directWikis.value)
    : directory.value
  const rows = source.filter((wiki) => {
    const curated = chip.value === 'collections'
    if (curated || topic.value) {
      if (curated && !wiki.did) return false
      const topics = topicsForWiki(wiki, curated)
      if (!topics.length || (topic.value && !topics.includes(topic.value))) return false
    }
    if (!query) return true
    return (
      wiki.name.toLowerCase().includes(query) ||
      wiki.slug.toLowerCase().includes(query) ||
      wiki.handle.toLowerCase().includes(query) ||
      wiki.description.toLowerCase().includes(query)
    )
  })
  if (chip.value === 'hot') return recentWikis(rows, (wiki) => wiki.lastActivity ?? '', 7)
  if (chip.value === 'fresh') return recentWikis(rows, (wiki) => wiki.createdAt, 30)
  if (chip.value === 'explore') {
    rows.sort((a, b) => {
      const aAt = wikiActivity(a)
      const bAt = wikiActivity(b)
      return bAt.localeCompare(aAt) || a.name.localeCompare(b.name)
    })
  }
  return rows
})

async function remix(target: DirectoryWiki) {
  if (!auth.agent) {
    router.push({ name: 'home', query: { redirect: '/wikis' } })
    return
  }
  const key = `${target.handle}/${target.slug}`
  remixing.value = key
  remixError.value = ''
  try {
    const wiki = await remixWiki(auth.agent, target.handle, target.slug, {
      forkHandle: auth.handle ?? '',
    })
    remixDone.value = `Remixed as ${wiki.slug} — opening it…`
    await router.push(`/@${auth.handle}/${wiki.slug}`)
  } catch (err) {
    remixError.value = err instanceof Error ? err.message : 'Could not remix that wiki'
  } finally {
    remixing.value = ''
  }
}

function bookmarkTarget(ref: string): { handle: string; slug: string } | null {
  const withoutAt = ref.replace(/^at:\/\//, '')
  const slash = withoutAt.indexOf('/')
  if (slash <= 0) return null
  const slugPart = withoutAt.slice(slash + 1)
  const slug = slugPart.split('/').pop() ?? ''
  return { handle: withoutAt.slice(0, slash), slug }
}

</script>

<template>
  <div class="explore">
    <div class="explore-inner" :class="{ 'has-rail': showRail }">
      <header class="explore-heading">
        <h1>Explore</h1>
        <div class="explore-actions">
          <RouterLink to="/learn" class="btn btn-ghost btn-sm">Recent wiki edits</RouterLink>
          <RouterLink to="/wiki/new" class="btn btn-primary btn-sm">Create a wiki</RouterLink>
        </div>
      </header>
        <nav class="explore-chip-row" aria-label="Explore sections">
          <div class="explore-chips">
            <button
              v-for="item in CHIPS"
              :key="item.id"
              type="button"
              class="explore-chip"
              :class="{ active: chip === item.id }"
              :aria-pressed="chip === item.id"
              @click="selectTab(item.id)"
            >
              {{ item.label }}
            </button>
          </div>
        </nav>
      <div class="explore-main" data-kb-section aria-label="Explore wikis and blogs">
        <BlogDiscovery v-if="blogTab" :mode="chip === 'following' ? 'following' : 'discover'" />
        <template v-else>

        <!-- Directory -->
        <section class="directory" aria-labelledby="directory-title">
          <h2 id="directory-title" class="section-title">
            <template v-if="chip === 'hot'">Updated in the last 7 days</template>
            <template v-else-if="chip === 'fresh'">Created in the last 30 days</template>
            <template v-else-if="chip === 'featured'">Featured wikis</template>
            <template v-else-if="chip === 'collections'">Community collections</template>
            <template v-else>All public wikis</template>
          </h2>
          <p v-if="chip === 'collections'" class="muted">
            Public wikis picked by the team. Choose a topic to narrow the collection.
          </p>
          <p v-else-if="topic" class="muted">
            Topic matches use selected collections and the words in wiki names, addresses and descriptions.
          </p>
          <div class="directory-tools" role="search" aria-label="Wiki directory">
            <input
              v-model="search"
              class="input directory-search"
              type="search"
              placeholder="Wiki name, author or keyword"
              aria-label="Search the wiki directory"
            />
            <select v-model="topic" class="input topic-select" aria-label="Filter by topic">
              <option value="">All topics</option>
              <option v-for="item in GUEST_FEED_TOPICS" :key="item.id" :value="item.id">{{ item.label }}</option>
            </select>
            <button v-if="chip !== 'featured'" class="btn btn-ghost btn-sm" type="button"
              :disabled="directoryLoading" @click="loadDirectory(true)">Refresh directory</button>
            <RouterLink :to="{ name: 'global-search', query: search.trim() ? { q: search.trim() } : {} }">
              Search articles →
            </RouterLink>
          </div>
          <p v-if="directoryError && chip !== 'featured'" class="muted" role="status">
            The live wiki directory could not be loaded.
            <button class="btn btn-secondary btn-sm" type="button" @click="loadDirectory(true)">Retry</button>
          </p>
          <p v-if="chip === 'featured' && featuredError" class="muted" role="status">
            Could not load the featured wikis.
            <button class="btn btn-secondary btn-sm" type="button" @click="loadFeatured">Retry</button>
          </p>
          <div v-else-if="chip === 'featured' ? featuredLoading : directoryLoading && !allWikis.length" class="muted section-loading" role="status">Loading public wikis…</div>
          <template v-else>
            <p v-if="remixDone" class="muted">{{ remixDone }}</p>
            <p v-if="remixError" class="error-text">{{ remixError }}</p>
            <ul class="directory-grid">
              <li v-for="wiki in allWikis.slice(0, visibleCount)" :key="`${wiki.handle}-${wiki.slug}`">
                <div class="directory-item">
                  <RouterLink :to="wikiPath(wiki.handle, wiki.slug)" class="directory-item-main">
                    <WikiAvatar
                      :handle="wiki.handle"
                      :name="wiki.name"
                      :seed="wiki.slug"
                      :accent-color="wiki.accentColor"
                      :size="40"
                    />
                    <span class="directory-item-copy">
                      <span class="directory-item-name">{{ wiki.name }}</span>
                      <span class="directory-item-meta">
                        @{{ wiki.handle }}
                        <template v-if="chip === 'fresh'"> · Created {{ relativeTime(wiki.createdAt) }}</template>
                        <template v-else-if="wikiActivity(wiki)">
                          · {{ wiki.lastActivity ? 'Updated' : 'Author active' }} {{ relativeTime(wikiActivity(wiki)) }}
                        </template>
                      </span>
                      <span v-if="chip === 'collections'" class="directory-item-meta">
                        {{ topicsForWiki(wiki, true).map((id) => getTopicById(id)?.label).join(' · ') }}
                      </span>
                      <span v-if="wiki.description" class="directory-item-desc">{{ wiki.description }}</span>
                    </span>
                  </RouterLink>
                  <button
                    type="button"
                    class="btn btn-secondary btn-sm"
                    :disabled="remixing === `${wiki.handle}/${wiki.slug}`"
                    :title="`Fork @${wiki.handle}/${wiki.slug} into your own editable wiki`"
                    @click="remix(wiki)"
                  >
                    {{ remixing === `${wiki.handle}/${wiki.slug}` ? 'Remixing…' : 'Remix' }}
                  </button>
                </div>
              </li>
            </ul>
            <p v-if="!allWikis.length" class="muted">
              {{ search ? `No wikis match “${search}”.` : 'No wikis here yet.' }}
            </p>
            <button v-if="visibleCount < allWikis.length" class="btn btn-secondary btn-sm more-wikis" type="button" @click="visibleCount += 18">Show more wikis</button>
          </template>
        </section>
        </template>
      </div>

      <!-- Right rail -->
      <aside v-if="showRail" class="explore-rail" aria-label="Featured and saved wikis">
        <section v-if="showDailyPick && wikiOfTheDay" class="daily-card card" aria-labelledby="daily-title">
          <h2 id="daily-title" class="rail-title">Wiki of the day</h2>
          <RouterLink :to="wikiPath(wikiOfTheDay.handle, wikiOfTheDay.slug)" class="daily-name">
            <WikiAvatar
              :handle="wikiOfTheDay.handle"
              :name="wikiOfTheDay.name"
              :seed="wikiOfTheDay.slug"
              :accent-color="wikiOfTheDay.accentColor"
              :size="36"
            />
            {{ wikiOfTheDay.name }}
          </RouterLink>
          <p v-if="dailyIntro" class="daily-desc">{{ dailyIntro }}</p>
          <button
            type="button"
            class="btn btn-secondary btn-sm"
            :disabled="remixing === `${wikiOfTheDay.handle}/${wikiOfTheDay.slug}`"
            @click="remix(wikiOfTheDay)"
          >{{ remixing === `${wikiOfTheDay.handle}/${wikiOfTheDay.slug}` ? 'Remixing…' : 'Remix' }}</button>
        </section>

        <section v-if="subscribedWikis.length" class="rail-box">
          <h3 class="rail-title">Watched wikis</h3>
          <ul class="rail-list">
            <li v-for="wiki in subscribedWikis.slice(0, 6)" :key="wiki.wikiUri">
              <RouterLink
                :to="wikiPath(wiki.handle, wiki.wikiSlug)"
                class="rail-item"
              >
                {{ wiki.wikiName }}
              </RouterLink>
            </li>
          </ul>
        </section>

        <section v-if="starred.length" class="rail-box">
          <h3 class="rail-title">Starred</h3>
          <ul class="rail-list">
            <li v-for="bookmark in starred.slice(0, 6)" :key="bookmark.uri">
              <RouterLink
                v-if="bookmarkTarget(bookmark.wikiRef)"
                :to="wikiPath(bookmarkTarget(bookmark.wikiRef)!.handle, bookmarkTarget(bookmark.wikiRef)!.slug)"
                class="rail-item"
              >
                {{ bookmarkTarget(bookmark.wikiRef)!.slug }}
              </RouterLink>
            </li>
          </ul>
        </section>
      </aside>
    </div>
  </div>
</template>

<style scoped>
.explore {
  min-height: calc(100dvh - 3rem);
  padding: clamp(1rem, 3vw, 2rem) clamp(0.875rem, 3vw, 1.5rem) 4rem;
  background: #fbf4e3;
}

[data-theme='dark'] .explore {
  background: #1d1a15;
}

.explore-inner {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'heading' 'tabs' 'main';
  gap: 1.25rem 2rem;
  align-items: start;
  max-width: 70rem;
  margin: 0 auto;
}

.explore-inner.has-rail {
  grid-template-areas: 'heading' 'tabs' 'main' 'rail';
}

.explore-heading,
.explore-actions,
.explore-chips,
.directory-tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem;
}

.explore-heading {
  grid-area: heading;
  justify-content: space-between;
}

.explore-heading h1,
.section-title {
  margin: 0;
  font-family: var(--pckt-font-content);
}

.explore-heading h1 {
  font-size: clamp(1.85rem, 4vw, 2.5rem);
}

.explore-chip-row {
  grid-area: tabs;
}

.explore-chip {
  padding: 0.45rem 0.85rem;
  border: 1px solid var(--pckt-border);
  border-radius: 999px;
  background: var(--pckt-bg-elevated);
  color: var(--pckt-text);
  font: 700 0.875rem/1.4 var(--pckt-font-ui);
  cursor: pointer;
}

.explore-chip:hover {
  border-color: var(--pckt-accent);
}

.explore-chip.active {
  border-color: var(--pckt-text);
  background: var(--pckt-text);
  color: var(--pckt-bg-elevated);
}

.explore-main {
  grid-area: main;
  min-width: 0;
}

.section-title {
  font-size: 1.5rem;
}

.directory-tools {
  margin: 0.75rem 0 1rem;
}

.directory-search {
  flex: 1 1 16rem;
  min-width: 0;
}

.topic-select {
  width: auto;
  max-width: 100%;
}

.directory-tools a {
  font-size: 0.875rem;
  font-weight: 600;
}

.directory-grid,
.rail-list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.directory-grid {
  display: grid;
  gap: 0.6rem;
}

.directory-item {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.65rem 0.85rem;
  padding: 0.75rem;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-md, 12px);
  background: var(--pckt-bg-elevated);
}

.directory-item-main,
.daily-name {
  display: flex;
  align-items: center;
  gap: 0.75rem;
  color: inherit;
  text-decoration: none;
}

.directory-item-main {
  flex: 1 1 13rem;
  min-width: 0;
}

.directory-item-main > :first-child,
.daily-name > :first-child {
  flex-shrink: 0;
}

.directory-item-main:hover .directory-item-name,
.daily-name:hover {
  text-decoration: underline;
}

.directory-item-copy {
  display: grid;
  gap: 0.13rem;
  min-width: 0;
  overflow-wrap: anywhere;
}

.directory-item-name,
.daily-name {
  font-weight: 700;
}

.directory-item-meta,
.daily-desc {
  color: var(--pckt-text-muted);
  font-size: 0.8125rem;
}

.directory-item-desc {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  overflow: hidden;
  font-size: 0.875rem;
}

.more-wikis {
  display: block;
  margin: 1rem auto 0;
}

.explore-rail {
  display: grid;
  gap: 1rem;
  grid-area: rail;
  min-width: 0;
}

.daily-card,
.rail-box {
  padding: 0.9rem;
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-md, 12px);
  background: var(--pckt-bg-elevated);
}

.rail-title {
  margin: 0 0 0.55rem;
  color: var(--pckt-text-muted);
  font-size: 0.8125rem;
}

.daily-name,
.rail-item {
  overflow-wrap: anywhere;
}

.daily-desc {
  margin: 0.65rem 0;
  line-height: 1.5;
}

.daily-card button {
  margin-top: 0.5rem;
}

.rail-item {
  display: block;
  padding: 0.25rem 0;
  color: var(--pckt-text);
  font-size: 0.875rem;
}

@media (min-width: 820px) {
  .explore-inner.has-rail {
    grid-template-columns: minmax(0, 1fr) minmax(14rem, 24%);
    grid-template-areas: 'heading heading' 'tabs tabs' 'main rail';
  }
}
</style>
