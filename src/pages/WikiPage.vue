<script setup lang="ts">
import { appUrl } from '@/lib/base-url'
import { computed, defineAsyncComponent, onMounted, onUnmounted, ref, shallowReactive, toRaw, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { loadWikiByHandle } from '@/lib/atproto/wiki-loader'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { canManage } from '@/lib/lichen/collections'
import { applyWikiTheme, loadLocalTheme, resetAppTheme, themeFromWiki, wikiHasCustomTheme } from '@/lib/theme'
import { normalizeHandle } from '@/lib/config'
import { normalizeArticleSlug } from '@/lib/atproto/lichen'
import { listRecentChanges } from '@/lib/lichen/recent-changes'
import { useShareMeta } from '@/composables/useShareMeta'
import { useWikiEditMode } from '@/composables/useWikiEditMode'
import { useWikiThemeMode } from '@/composables/useWikiThemeMode'
import { useMapProgress } from '@/composables/useMapProgress'
import { isDraftArticle, parseFrontmatter } from '@/lib/lichen/frontmatter'
import { collectWikiRelations } from '@/lib/lichen/relations'
import { isCanonUnlocked } from '@/lib/lichen/map-fog'
import WikiHero from '@/components/WikiHero.vue'
import WikiHeaderLinks from '@/components/WikiHeaderLinks.vue'
import WikiNav from '@/components/WikiNav.vue'
import { canShareArticle } from '@/lib/lichen/public-article'
import { peekWikiCache } from '@/lib/lichen/wiki-cache'
import ArticleReadingHistory from '@/components/ArticleReadingHistory.vue'
import NoteContent from '@/components/NoteContent.vue'
import WikiPortal from '@/components/WikiPortal.vue'
import WikiToolbar from '@/components/WikiToolbar.vue'
import WikiSearch from '@/components/WikiSearch.vue'
import ForkSyncPanel from '@/components/ForkSyncPanel.vue'
import ForksOfWikiPanel from '@/components/ForksOfWikiPanel.vue'
import JoinRequestBanner from '@/components/JoinRequestBanner.vue'
import RateLimitSignInHint from '@/components/RateLimitSignInHint.vue'
import { resolveBlobDisplayUrl } from '@/lib/atproto/blobs'
import { getPublicAgent } from '@/lib/atproto/auth'
import {
  getDockButton,
  listDockItems,
  resolveDockButtonArt,
} from '@/lib/pckt-records'
import { DOCK_ENABLED, type DockLink } from '@/lib/wiki-dock'
import WikiEditable from '@/components/WikiEditable.vue'
import WikiInlineNoteEditor from '@/components/WikiInlineNoteEditor.vue'
import { isRateLimitUserMessage } from '@/lib/http-retry'
import { useKeyboardNav } from '@/composables/useKeyboardNavProvider'

const WikiMediaLibrary = defineAsyncComponent(() => import('@/components/WikiMediaLibrary.vue'))
const CollaborationSettings = defineAsyncComponent(() => import('@/components/settings/CollaborationSettings.vue'))
const WikiThemeRegionOverlay = defineAsyncComponent(() => import('@/components/WikiThemeRegionOverlay.vue'))
const PhotoSubmitCard = defineAsyncComponent(() => import('@/components/PhotoSubmitCard.vue'))
const BlogSyncPanel = defineAsyncComponent(() => import('@/components/BlogSyncPanel.vue'))
const OfflineBanner = defineAsyncComponent(() => import('@/components/OfflineBanner.vue'))
const WikiDock = defineAsyncComponent(() => import('@/components/WikiDock.vue'))

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const returnPath = route.query.redirect
if (route.meta.domainWiki && auth.isAuthenticated && typeof returnPath === 'string' &&
    /^\/(?![\/\\])/.test(returnPath) && router.resolve(returnPath).path !== '/') {
  void router.replace(returnPath)
}

const lichen = useLichenStore()
const {
  active: editModeActive,
  openTarget,
  createSlug,
  exit: exitEditMode,
  openCreate,
} = useWikiEditMode()
const { active: themeModeActive, discard: discardTheme } = useWikiThemeMode()

const handle = computed(() => normalizeHandle(String(route.meta.domainWiki?.handle ?? route.params.handle ?? '')))
const wikiSlug = computed(() => String(route.meta.domainWiki?.wikiSlug ?? route.params.wikiSlug ?? ''))
const noteSlug = computed(() => route.params.noteSlug as string | undefined)

const creatingStubs = ref(false)
const openingWiki = ref(false)

const wikiScope = computed(() => `${handle.value}/${wikiSlug.value}`)

function applyWikiRedirect() {
  if (route.meta.domainWiki) return
  const slug = noteSlug.value ?? 'home'
  const resolved = lichen.getResolvedNote(slug)
  if (resolved && resolved.slug !== slug) {
    router.replace(`/@${handle.value}/${wikiSlug.value}/${resolved.slug}`)
  }
}

async function loadWikiData() {
  const scope = wikiScope.value
  const viewer = auth.did
  const did = await loadWikiByHandle(lichen, {
    handle: handle.value,
    wikiSlug: wikiSlug.value,
    viewerDid: viewer,
    authAgent: auth.agent,
  })
  if (!did || scope !== wikiScope.value || viewer !== auth.did) return

  if (auth.agent) {
    void lichen.processOfflineQueue(auth.agent)
  }

  const wiki = lichen.currentWiki
  if (wiki && wikiHasCustomTheme(wiki)) {
    // Fall back to the viewer's own preference for anything the wiki leaves unset.
    // Explicit light/dark from the viewer wins over a wiki-forced theme.
    const local = loadLocalTheme()
    const localMode = local.mode ?? 'auto'
    const fromWiki = themeFromWiki(wiki)
    applyWikiTheme({
      ...local,
      ...fromWiki,
      mode: localMode === 'auto' ? (fromWiki.mode ?? localMode) : localMode,
    })
  } else {
    resetAppTheme()
  }
}

function isSameWikiLoaded(): boolean {
  return (
    lichen.activeWikiScope === wikiScope.value &&
    lichen.currentWiki?.slug === wikiSlug.value
  )
}

watch(
  [wikiScope, noteSlug, () => auth.did],
  async ([, , viewer], previous, onCleanup) => {
    let current = true
    onCleanup(() => { current = false })
    openingWiki.value = !isSameWikiLoaded() || viewer !== previous?.[2]
    if (openingWiki.value) {
      await loadWikiData()
      if (!current) return
      openingWiki.value = false
    }
    if (isSameWikiLoaded()) applyWikiRedirect()
  },
  { immediate: true },
)

const wikiHomeSlug = computed(() => lichen.currentWiki?.homeSlug || 'home')
const requestedSlug = computed(() => noteSlug.value ?? wikiHomeSlug.value)

async function startCreatePage() {
  const normalized = normalizeArticleSlug(requestedSlug.value)
  if (!normalized) return
  if (normalized !== requestedSlug.value) {
    await router.replace(`/@${handle.value}/${wikiSlug.value}/${normalized}`)
  }
  openCreate(normalized)
}

const currentNote = computed(() => {
  if (!isSameWikiLoaded()) return null
  const slug = requestedSlug.value
  // Touch notes so this recomputes when pages are created/updated in the store.
  void lichen.notes.length
  return lichen.getResolvedNote(slug) ?? lichen.getNoteBySlug(slug) ?? null
})

/** Forks are a property of the wiki, so they belong on its front page only. */
const isWikiHome = computed(() => currentNote.value?.slug === wikiHomeSlug.value)

const noteNotFound = computed(
  () =>
    !lichen.loading &&
    !!lichen.currentWiki &&
    !lichen.error &&
    !currentNote.value,
)

const activeSlug = computed(() => currentNote.value?.slug)

/**
 * Reading a place's page is what discovers it on the world map. Unreleased
 * places are skipped: canon has to open before a visit can count, otherwise
 * anyone who found a staged page early would carry the reveal past its release.
 */
const { discover: discoverMapPlace } = useMapProgress({
  wikiUri: computed(() => lichen.currentWiki?.uri ?? null),
  agent: computed(() => auth.agent ?? null),
})

watch(
  currentNote,
  (note) => {
    if (!note) return
    const meta = parseFrontmatter(note.content).frontmatter
    // Unpublished drafts never reveal places, not even for their author.
    if (meta.status === 'draft') return
    if (meta.mapX == null || meta.mapY == null) return
    if (!isCanonUnlocked(meta)) return
    discoverMapPlace(note.slug)
  },
  { immediate: true },
)

/**
 * Collaboration capabilities for the open page: the wiki-wide picture layered
 * with the viewer's per-article grant, if one exists. "Can edit" here spans
 * publishing (owner) and proposing (everyone else) — the editor page sorts
 * out which one applies.
 */
const noteCaps = computed(() =>
  lichen.currentWiki ? lichen.capabilitiesForNote(requestedSlug.value) : lichen.capabilities,
)
const canEditWiki = computed(() => noteCaps.value.canPublish || noteCaps.value.canSuggest)
const canPublishWiki = computed(() => noteCaps.value.canPublish)
const canManageWiki = computed(() => isSameWikiLoaded() && canManage(lichen.access))

/**
 * Draft pages are working copies: only people who can actually publish this
 * wiki (owner/admins) see them. Proposers and readers get the public wiki.
 * The records still live in the owner's public repo — this is an app-level
 * "not published yet" gate, not encryption.
 */
const canViewDrafts = computed(() => canManageWiki.value || canPublishWiki.value)

const visibleNotes = computed(() => {
  if (!isSameWikiLoaded()) return []
  if (canViewDrafts.value) return lichen.notes
  return lichen.readerNotes.filter((note) => !isDraftArticle(note.content))
})

/** A draft opened by someone who may not see it reads as a missing page. */
const draftPageHidden = computed(() => {
  const note = currentNote.value
  if (!note || canViewDrafts.value) return false
  return isDraftArticle(note.content)
})

// Never add unsent titles or an unconfirmed archive view to the reading shelf.
const canRecordReadingHistory = computed(() => {
  const wiki = lichen.currentWiki
  const note = currentNote.value
  if (!wiki || !note?.latestRevisionUri || wiki.visibility !== 'public' || lichen.error || openingWiki.value) return false
  const cached = peekWikiCache(handle.value, wiki.slug)
  return !cached?.sessionOnly && canShareArticle(note)
})

const draftPageBlocked = computed(
  () => !lichen.loading && !!lichen.currentWiki && !lichen.error && draftPageHidden.value,
)

/**
 * The OS-style bottom dock mirrors the wiki's own editable navbar links — the
 * same list the site topbar renders, from the live wiki record or the public
 * cache while metadata is still loading — plus shared buttons other creators
 * have linked to this wiki. Bubble art resolves from blob refs where present.
 */
const dockLinks = ref<DockLink[]>([])
let dockLoadSeq = 0

watch(
  () => [lichen.currentWiki?.uri, lichen.currentWiki?.ownerDid, lichen.currentWiki?.navbarLinks] as const,
  async ([wikiUri, wikiOwnerDid, navbarLinks]) => {
    const seq = ++dockLoadSeq
    if (!DOCK_ENABLED || !wikiUri || !wikiOwnerDid) {
      dockLinks.value = []
      return
    }

    const links: DockLink[] = (navbarLinks ?? []).map((link) => ({
      label: link.label,
      url: link.url ?? '',
    }))
    // Static rows render instantly; shared buttons fill in async.
    dockLinks.value = links

    void (async () => {
      try {
        const items = await listDockItems(wikiOwnerDid)
        const agent = auth.agent ?? await getPublicAgent()
        const extra: DockLink[] = []
        for (const item of items) {
          if (item.wikiRef !== wikiUri) continue
          if (item.buttonRef) {
            // Linked shape — label and art stay live from the creator's repo.
            const button = await getDockButton(agent, item.buttonRef)
            if (!button) continue
            const resolved = await resolveDockButtonArt(button)
            extra.push({
              label: resolved.label,
              url: resolved.href,
              artUrl: resolved.artUrl ?? undefined,
            })
          } else if (item.label && item.href) {
            // Forked shape — a self-contained copy this wiki owns.
            const artUrl = item.art
              ? await resolveBlobDisplayUrl(wikiOwnerDid, item.art).catch(() => null)
              : null
            extra.push({ label: item.label, url: item.href, artUrl: artUrl ?? undefined })
          }
        }
        if (seq === dockLoadSeq && extra.length) {
          dockLinks.value = [...dockLinks.value, ...extra]
        }
      } catch {
        // shared buttons are additive; failures leave the dock as-is
      }
    })()
  },
  { immediate: true },
)
const showRateLimitSignInHint = computed(
  () => !auth.isAuthenticated && isRateLimitUserMessage(lichen.error),
)

const relationEdges = computed(() => collectWikiRelations(visibleNotes.value))
// On narrow screens, defer recent changes until the sidebar approaches the viewport.
const tools = ref<HTMLElement>()
const showTools = ref(typeof IntersectionObserver === 'undefined' || matchMedia('(min-width: 1101px)').matches)
watch(tools, (el, _, cleanup) => {
  if (!el || showTools.value) return
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return
    showTools.value = true
    observer.disconnect()
  }, { rootMargin: '240px' })
  observer.observe(el)
  cleanup(() => observer.disconnect())
})

/** Sidebar teaser — the “All recent changes” page shows the fuller list. */
const recentChanges = computed(() => {
  if (lichen.bulkRecentChanges) return lichen.bulkRecentChanges
  // Revisions are immutable. Track appends and replacements on the array.
  const history = shallowReactive(toRaw(lichen.revisions))
  return listRecentChanges(history, visibleNotes.value, 4)
})
const blogSuggestions = computed(() => lichen.getBlogStubSuggestions())

const shareTitle = computed(() => {
  if (!lichen.currentWiki || !currentNote.value) return 'pckt.wiki'
  return `${currentNote.value.title} · ${lichen.currentWiki.name}`
})

const shareDescription = computed(() => {
  if (!lichen.currentWiki) return 'Your personal wiki on the open social web.'
  return lichen.currentWiki.description ?? `@${handle.value}'s wiki on pckt.wiki`
})

const shareUrl = computed(() => {
  if (!currentNote.value || typeof window === 'undefined') return ''
  return appUrl(`/@${handle.value}/${wikiSlug.value}/${currentNote.value.slug}`)
})

useShareMeta({
  title: shareTitle,
  description: shareDescription,
  url: shareUrl,
})

async function createAllStubs() {
  if (!auth.agent) return
  creatingStubs.value = true
  try {
    await lichen.createAllBlogStubs(auth.agent)
  } finally {
    creatingStubs.value = false
  }
}

async function createOneStub(suggestion: typeof blogSuggestions.value[number]) {
  if (!auth.agent) return
  creatingStubs.value = true
  try {
    await lichen.createBlogStub(auth.agent, suggestion)
  } finally {
    creatingStubs.value = false
  }
}

async function saveTalkContent(content: string) {
  if (!auth.agent || !currentNote.value) return
  await lichen.queueOrSaveNoteEdit(
    auth.agent,
    currentNote.value,
    currentNote.value.title,
    content,
    'Talk comment',
    handle.value,
    wikiSlug.value,
  )
}

const toolbarRef = ref<InstanceType<typeof WikiToolbar> | null>(null)
const nav = useKeyboardNav()

function handleWikiShortcut(key: string, e: KeyboardEvent): boolean {
  if (!currentNote.value) return false

  if (e.code === 'Space') {
    toolbarRef.value?.toggleWatch()
    return true
  }

  switch (key) {
    case 'r':
      toolbarRef.value?.openDiscussion()
      return true
    case 'c':
      toolbarRef.value?.toggleWatch()
      return true
    case 'f':
      window.open(`https://bsky.app/profile/${encodeURIComponent(handle.value)}`, '_blank', 'noopener,noreferrer')
      return true
    case 'm':
    case '`':
      toolbarRef.value?.focusToolbar()
      return true
    default:
      return false
  }
}

onMounted(() => {
  nav.setPageShortcutHandler(handleWikiShortcut)
})
onUnmounted(() => {
  nav.setPageShortcutHandler(null)
  exitEditMode()
  if (themeModeActive.value) discardTheme()
})
</script>

<template>
  <div class="wiki-view" :class="{ 'wiki-view--has-dock': DOCK_ENABLED && dockLinks.length }">
    <WikiThemeRegionOverlay v-if="themeModeActive && canManageWiki" />
    <div
      class="wiki-layout"
      :class="{ 'has-sidebars': visibleNotes.length > 0 }"
    >
      <div class="wiki-main" data-kb-section aria-label="Wiki content">
        <OfflineBanner v-if="lichen.currentWiki && auth.did === lichen.currentWiki.ownerDid" :cached-from="lichen.cachedFrom" />
        <div v-if="openingWiki || lichen.loading" class="state muted">Loading wiki…</div>
        <div v-else-if="lichen.error" class="state">
          <WikiHero :wiki="lichen.currentWiki" :profile="lichen.profile" :handle="handle" />
          <JoinRequestBanner
            v-if="lichen.currentWiki"
            :wiki-uri="lichen.currentWiki.uri"
            :wiki-name="lichen.currentWiki.name"
          />
          <p class="error-text">{{ lichen.error }}</p>
          <RateLimitSignInHint v-if="showRateLimitSignInHint" />
        </div>
        <div v-else-if="draftPageBlocked" class="state not-found draft-hidden">
          <h1 class="draft-hidden-title">This page isn’t published yet</h1>
          <p class="muted">
            The author is still working on it. Try the
            <RouterLink :to="`/@${handle}/${wikiSlug}`">wiki home</RouterLink>
            instead.
          </p>
        </div>
        <div v-else-if="noteNotFound" class="state" :class="{ 'not-found': openTarget !== 'createNote' }">
          <WikiEditable
            v-if="lichen.currentWiki?.headerLinks?.length || (editModeActive && canManageWiki)"
            target="headerLinks"
            auto-open
            :allowed="canManageWiki"
            label="Edit header links"
            seamless
          >
            <WikiHeaderLinks
              v-if="lichen.currentWiki?.headerLinks?.length"
              :links="lichen.currentWiki.headerLinks"
              :owner-did="lichen.currentWiki.ownerDid"
              :owner-handle="handle"
              :wiki-slug="wikiSlug"
              kind="header"
            />
            <p v-else class="edit-empty muted">Add illustrated header links</p>
            <template #editor>
              <WikiHeaderLinks
                editing
                :links="lichen.currentWiki?.headerLinks ?? []"
                :owner-did="lichen.currentWiki?.ownerDid"
                :owner-handle="handle"
                :wiki-slug="wikiSlug"
                kind="header"
              />
            </template>
          </WikiEditable>

          <WikiInlineNoteEditor
            v-if="openTarget === 'createNote' && canPublishWiki"
            mode="create"
            :create-slug="createSlug"
            :owner-handle="handle"
            :wiki-slug="wikiSlug"
          />
          <template v-else-if="!openTarget">
            <p class="muted not-found-copy">
              This page doesn’t exist yet.
              <template v-if="canPublishWiki"> You can create it.</template>
            </p>
            <div class="not-found-actions">
              <button
                v-if="canPublishWiki"
                type="button"
                class="btn btn-primary"
                @click="startCreatePage"
              >
                Create this page
              </button>
              <RouterLink
                v-else-if="noteCaps.canSuggest"
                :to="`/@${handle}/${wikiSlug}/edit/${requestedSlug}`"
                class="btn btn-primary"
              >
                Propose this page
              </RouterLink>
              <RouterLink
                :to="`/@${handle}/${wikiSlug}/forum?note=${encodeURIComponent(requestedSlug)}`"
                class="btn btn-secondary"
              >
                Discuss it instead
              </RouterLink>
            </div>
            <p v-if="!canEditWiki && !noteCaps.canSuggest" class="muted not-found-copy">
              Or start a discussion about what this page should be.
            </p>
          </template>
        </div>
        <template v-else-if="lichen.currentWiki && currentNote">
          <WikiEditable
            v-if="lichen.currentWiki.headerLinks?.length || (editModeActive && canManageWiki)"
            target="headerLinks"
            auto-open
            :allowed="canManageWiki"
            label="Edit header links"
            seamless
          >
            <WikiHeaderLinks
              v-if="lichen.currentWiki.headerLinks?.length"
              :links="lichen.currentWiki.headerLinks"
              :owner-did="lichen.currentWiki.ownerDid"
              :owner-handle="handle"
              :wiki-slug="wikiSlug"
              kind="header"
            />
            <p v-else class="edit-empty muted">Add illustrated header links</p>
            <template #editor>
              <WikiHeaderLinks
                editing
                :links="lichen.currentWiki.headerLinks ?? []"
                :owner-did="lichen.currentWiki.ownerDid"
                :owner-handle="handle"
                :wiki-slug="wikiSlug"
                kind="header"
              />
            </template>
          </WikiEditable>

          <JoinRequestBanner
            v-if="lichen.currentWiki"
            :wiki-uri="lichen.currentWiki.uri"
            :wiki-name="lichen.currentWiki.name"
          />

          <BlogSyncPanel
            v-if="canPublishWiki && blogSuggestions.length"
            :suggestions="blogSuggestions"
            :owner-handle="handle"
            :wiki-slug="wikiSlug"
            :publications="lichen.publications"
            :creating="creatingStubs"
            @create-all="createAllStubs"
            @create-one="createOneStub"
          />

          <PhotoSubmitCard
            v-if="noteCaps.canSubmitImages && !noteCaps.canPublish && currentNote"
            :note-slug="currentNote.slug"
          />

          <WikiToolbar
            ref="toolbarRef"
            :note="currentNote"
            :owner-handle="handle"
            :wiki-slug="wikiSlug"
            :wiki-uri="lichen.currentWiki.uri"
            :wiki-name="lichen.currentWiki.name"
            :notes="visibleNotes"
            :can-edit="canEditWiki"
            :can-manage="canManageWiki"
          />

          <div v-if="editModeActive && openTarget === 'media' && canManageWiki" class="wiki-edit-media">
            <WikiMediaLibrary :notes="lichen.notes" can-edit />
            <CollaborationSettings section="media" />
          </div>

          <ForkSyncPanel />

          <ForksOfWikiPanel
            v-if="isWikiHome"
            :wiki-uri="lichen.currentWiki.uri"
          />

          <NoteContent
            :key="currentNote.uri"
            :note="currentNote"
            :owner-handle="handle"
            :wiki-slug="wikiSlug"
            :backlinks="lichen.getBacklinksFor(currentNote.slug)"
            :relation-edges="relationEdges"
            :blog-posts="lichen.blogPosts"
            :publications="lichen.publications"
            :wiki-notes="visibleNotes"
            :subheader-links="currentNote.subheaderLinks"
            :owner-did="lichen.currentWiki.ownerDid"
            :can-edit="canEditWiki"
            :can-manage="canManageWiki"
            @save-talk="saveTalkContent"
          />
          <ArticleReadingHistory
            v-if="!editModeActive && canRecordReadingHistory"
            :key="currentNote.uri + ':' + auth.did"
            :handle="handle" :wiki-slug="wikiSlug" :wiki-name="lichen.currentWiki.name"
            :note="currentNote"
          />
        </template>
      </div>

      <!-- Pages rail sits after the article: on desktop it is still the left
           column (grid areas), while on narrow viewports it flows below the
           article instead of above it. -->
      <aside
        v-if="visibleNotes.length"
        id="wiki-sidebar-start"
        class="wiki-sidebar wiki-sidebar-start"
        data-kb-section
        aria-label="Wiki sidebar"
      >
        <WikiSearch
          :notes="visibleNotes"
          :owner-handle="handle"
          :wiki-slug="wikiSlug"
        />
        <WikiNav
          :notes="visibleNotes"
          :owner-handle="handle"
          :wiki-slug="wikiSlug"
          :active-slug="activeSlug"
          :can-manage="canManageWiki"
          :sidebar-order="lichen.currentWiki?.sidebarOrder"
        />
      </aside>

      <aside
        v-if="visibleNotes.length"
        ref="tools"
        @focusin="showTools = true"
        class="wiki-sidebar wiki-sidebar-end"
        data-kb-section
        aria-label="Wiki tools"
      >
        <WikiHero
          :wiki="lichen.currentWiki"
          :profile="lichen.profile"
          :handle="handle"
          sidebar
        />
        <WikiPortal
          v-if="showTools"
          :owner-handle="handle"
          :wiki-slug="wikiSlug"
          :recent-changes="recentChanges"
        />
      </aside>
    </div>
    <WikiDock
      v-if="DOCK_ENABLED && isSameWikiLoaded() && dockLinks.length"
      :links="dockLinks"
      :owner-handle="handle"
      :wiki-slug="wikiSlug"
      :active-slug="noteSlug"
    />

  </div>
</template>

<style scoped>
.wiki-edit-media { display: grid; gap: 0.75rem; margin-block: 1rem; }

.wiki-view {
  padding: 0 0 4rem;
  background: var(--pckt-wiki-page-bg, var(--pckt-bg));
}

/* The floating dock clears the stage so scrolled content never slides
   behind the bubbles — same contract as the OS shell's dock clearance. */
.wiki-view--has-dock {
  padding-bottom: calc(96px + env(safe-area-inset-bottom, 0px));
}

.wiki-layout {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  grid-template-areas: 'main';
  align-items: start;
  width: 100%;
}

/* Equal side rails keep the article visually centered (Vector 2022) */
.wiki-layout.has-sidebars {
  grid-template-columns:
    var(--pckt-sidebar-width)
    minmax(0, 1fr)
    var(--pckt-sidebar-width);
  grid-template-areas: 'start main end';
}

.wiki-sidebar-start {
  grid-area: start;
  padding: 1.5rem 0.875rem 2rem var(--pckt-page-gutter);
}

.wiki-main {
  grid-area: main;
  box-sizing: border-box;
  justify-self: center;
  min-width: 0;
  width: 100%;
  max-width: var(--pckt-content-width);
  padding: 1.5rem 1.5rem 0;
}

.wiki-sidebar-end {
  grid-area: end;
  padding: 1.5rem var(--pckt-page-gutter) 2rem 0.875rem;
}

.wiki-sidebar {
  position: sticky;
  top: 0;
  align-self: start;
  display: flex;
  flex-direction: column;
  gap: 1rem;
  box-sizing: border-box;
  width: var(--pckt-sidebar-width);
  max-height: 100dvh;
  overflow-y: auto;
  scrollbar-width: thin;
  background: var(--pckt-wiki-sidebar-bg, transparent);
}

/* Keep the page list from pushing the search box out of the rail: the list
   scrolls within itself so search stays in view. */
.wiki-sidebar-start :deep(.wiki-nav) {
  max-height: 45dvh;
  overflow-y: auto;
}

/* The end rail's cards run taller than the viewport, so capping it at 100dvh
   made it the tallest grid item — the row then matched its height exactly,
   leaving sticky no travel. It never pinned, scrolled away with the page, and
   clipped its own cards top and bottom behind a second scrollbar. Plain column
   instead; the start rail is short enough that its sticky still works. */
.wiki-sidebar-end {
  position: static;
  max-height: none;
  overflow: visible;
}

@media (max-width: 1100px) {
  .wiki-layout.has-sidebars {
    grid-template-columns: minmax(0, 1fr);
    grid-template-areas:
      'main'
      'start'
      'end';
  }

  /* Narrow viewports: article first, then the Pages rail (search + page
     list), then the tools rail — no drawer or toggle. */
  .wiki-sidebar-start {
    position: static;
    width: auto;
    max-height: none;
    overflow: visible;
    background: none;
    padding: 1.5rem var(--pckt-page-gutter) 0;
  }

  .wiki-sidebar-end {
    width: auto;
    max-height: none;
    position: static;
    padding: 0 var(--pckt-page-gutter) 1.5rem;
  }
}

@media (max-width: 768px) {
  .wiki-view {
    padding: 0 0 3rem;
  }

  .wiki-sidebar-end {
    padding: 0 var(--pckt-page-gutter) 1rem;
  }

  .wiki-main {
    max-width: none;
    padding: 1rem 0.875rem 0;
  }
}

.state {
  padding: 2rem 0;
}

.not-found {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 0.75rem;
}

.not-found-copy {
  margin: 0;
}

.edit-empty {
  margin: 0 0 1rem;
  padding: 0.75rem 1rem;
  border: 1px dashed var(--pckt-border);
  border-radius: var(--pckt-radius-btn);
  font-size: 0.875rem;
}

.not-found-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5rem;
  justify-content: center;
}
</style>
