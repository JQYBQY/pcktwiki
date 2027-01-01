<script setup lang="ts">
import { warmEditor } from '@/lib/editor/preload'
import { computed, defineAsyncComponent, ref } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import type { LichenNoteWithContent } from '@/types/lichen'
import { useAuthStore } from '@/stores/auth'
import WikiQuickNav from '@/components/WikiQuickNav.vue'
import {
  watchWikiWithBookmark,
  unwatchWikiWithBookmark,
} from '@/lib/lichen/bookmark-sync'
import { useOverlayDismiss } from '@/composables/useOverlayDismiss'
import { useAnchoredPopover } from '@/composables/useAnchoredPopover'
import { useWikiEditMode } from '@/composables/useWikiEditMode'
import { useDeleteWikiArticle } from '@/composables/useDeleteWikiArticle'
import { isWikiWatched } from '@/lib/watchlist'
import { noteKind, talkSlugFor } from '@/lib/lichen/content-meta'
import { useWikiThemeMode } from '@/composables/useWikiThemeMode'
import { useLichenStore } from '@/stores/lichen'


const SettingsPage = defineAsyncComponent(() => import('@/pages/SettingsPage.vue'))
const settingsDialog = ref<HTMLDialogElement>()
const settingsOpen = ref(false)

function openSettings() {
  settingsOpen.value = true
  settingsDialog.value?.showModal()
}

function previewTheme() {
  settingsOpen.value = false
  settingsDialog.value?.close()
  enterThemeMode()
}

const props = defineProps<{
  note: LichenNoteWithContent
  ownerHandle: string
  wikiSlug: string
  wikiUri: string
  wikiName: string
  notes: LichenNoteWithContent[]
  canEdit: boolean
  canManage?: boolean
}>()

const router = useRouter()
const auth = useAuthStore()
const lichen = useLichenStore()
const {
  active: editModeActive, enter: enterEditMode, saving: editSaving, exit: exitEditMode, requestSave,
} = useWikiEditMode()
const { canDelete, deleting, deleteError, deleteArticle } = useDeleteWikiArticle()
const { active: themeModeActive, enter: enterThemeMode } = useWikiThemeMode()
const watched = ref(isWikiWatched(props.wikiUri))
const talkSlug = computed(() => talkSlugFor(props.note.slug))
const hasTalkPage = computed(() => props.notes.some(note => note.slug === talkSlug.value))
/** Below 1100px the page sidebar is hidden, so this panel is the only nav. */
const quickNavOpen = ref(false)

const menuRef = ref<HTMLElement | null>(null)
const menuOpen = ref(false)

/** Archive the current page: hides it at once; restore from Maintenance. */
async function archivePage() {
  const title = props.note.title
  const ok = window.confirm(
    `Archive "${title}"? It is hidden from the wiki immediately and can be restored or permanently deleted from the wiki's Maintenance page.`,
  )
  if (!ok) return
  try {
    await lichen.archiveNote(auth.agent!, props.note)
    closeMenu()
    router.push(`/@${props.ownerHandle}/${props.wikiSlug}`)
  } catch (err) {
    window.alert(err instanceof Error ? err.message : 'Could not archive the page')
  }
}

function closeMenu() {
  menuOpen.value = false
}

useOverlayDismiss(menuRef, menuOpen, closeMenu)
const toolsTrigger = ref<HTMLButtonElement | null>(null)
const toolsPanel = ref<HTMLElement | null>(null)
useAnchoredPopover(() => {
  if (toolsTrigger.value && toolsPanel.value) return { anchor: toolsTrigger.value, panel: toolsPanel.value }
}, 'end')

async function toggleWatch() {
  if (watched.value) {
    await unwatchWikiWithBookmark(auth.agent, props.wikiUri)
    watched.value = false
  } else {
    await watchWikiWithBookmark(auth.agent, {
      wikiUri: props.wikiUri,
      handle: props.ownerHandle,
      wikiSlug: props.wikiSlug,
      wikiName: props.wikiName,
    })
    watched.value = true
  }
}

function openDiscussion() {
  if (hasTalkPage.value) {
    void router.push(`/@${props.ownerHandle}/${props.wikiSlug}/${talkSlug.value}`)
  } else if (props.canEdit) {
    void router.push(`/@${props.ownerHandle}/${props.wikiSlug}/edit/${talkSlug.value}`)
  }
}

function focusToolbar() {
  const root = document.querySelector<HTMLElement>('.wiki-toolbar')
  const first = root?.querySelector<HTMLElement>('a[href], button:not([disabled])')
  first?.focus()
}

defineExpose({
  openDiscussion,
  toggleWatch,
  focusToolbar,
})
</script>

<template>
  <div class="wiki-toolbar" data-kb-toolbar>
    <div class="wiki-toolbar-search">
      <button
        type="button"
        class="btn btn-ghost btn-sm quick-nav-trigger"
        aria-label="Search and navigate this wiki"
        :aria-expanded="quickNavOpen"
        @click="quickNavOpen = true"
      >
        <svg class="quick-nav-trigger-icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
          <circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2" />
          <path d="M16.5 16.5 21 21" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
        </svg>
        Search
      </button>
    </div>

    <WikiQuickNav
      :open="quickNavOpen"
      :note="note"
      :notes="notes"
      :owner-handle="ownerHandle"
      :wiki-slug="wikiSlug"
      :sidebar-order="lichen.currentWiki?.sidebarOrder"
      @close="quickNavOpen = false"
    />

    <div class="wiki-toolbar-actions">
      <button
        v-if="canEdit && !editModeActive"
        type="button"
        class="btn btn-ghost btn-sm"
        title="Edit this page"
        @pointerenter="warmEditor"
        @focus="warmEditor"
        @click="enterEditMode"
      >
        Edit
      </button>
      <template v-if="editModeActive && !themeModeActive">
        <button type="button" class="btn btn-ghost btn-sm" :disabled="editSaving" @click="exitEditMode">
          Cancel
        </button>
        <button type="button" class="btn btn-primary btn-sm" aria-label="Save edits" :disabled="editSaving" @click="requestSave">
          {{ editSaving ? 'Saving…' : 'Save' }}
        </button>
      </template>
      <template v-if="canManage && editModeActive && !themeModeActive">
        <button type="button" class="btn btn-ghost btn-sm" @click="openSettings">
          Settings
        </button>
        <dialog ref="settingsDialog" class="edit-settings" aria-label="Wiki settings" @keydown.esc.stop @close="settingsOpen = false">
          <SettingsPage
            v-if="settingsOpen"
            embedded
            @close="settingsDialog?.close()"
            @theme="previewTheme"
          />
        </dialog>
      </template>
      <RouterLink
        v-else-if="canManage && !themeModeActive"
        :to="`/@${ownerHandle}/${wikiSlug}/settings`"
        class="btn btn-ghost btn-sm"
      >
        Settings
      </RouterLink>

      <div ref="menuRef" class="tools-menu-wrap" :class="{ open: menuOpen }">
        <button
          type="button"
          ref="toolsTrigger"
          class="btn btn-ghost btn-sm tools-trigger"
          aria-haspopup="menu"
          :aria-expanded="menuOpen"
          @click="menuOpen = !menuOpen"
        >
          Tools
          <span class="tools-caret" aria-hidden="true">▾</span>
        </button>
        <div v-if="menuOpen" ref="toolsPanel" class="tools-menu" role="menu" popover="manual">
          <button
            v-if="canEdit"
            type="button"
            class="tools-item"
            role="menuitem"
            title="Hide this page immediately — restore from Maintenance"
            @click="archivePage"
          >
            Archive page
          </button>
          <RouterLink
            v-if="canEdit"
            :to="`/@${ownerHandle}/${wikiSlug}/special/rename?from=${encodeURIComponent(note.slug)}`"
            class="tools-item"
            role="menuitem"
            @click="closeMenu"
          >
            Rename…
          </RouterLink>
          <RouterLink
            :to="`/@${ownerHandle}/${wikiSlug}/${note.slug}/history`"
            class="tools-item"
            role="menuitem"
            @click="closeMenu"
          >
            History
          </RouterLink>
          <button
            v-if="canDelete(note)"
            type="button"
            class="tools-item tools-delete"
            role="menuitem"
            :disabled="deleting || editSaving"
            @click="closeMenu(); deleteArticle(note, `/@${ownerHandle}/${wikiSlug}`)"
          >
            Delete {{ noteKind(note.slug) }}
          </button>
        </div>
      </div>
    </div>
    <p v-if="deleteError" class="error-text" role="alert">{{ deleteError }}</p>
  </div>
</template>

<style scoped>
.quick-nav-trigger {
  display: inline-flex;
  align-items: center;
  gap: 0.375rem;
}

.quick-nav-trigger-icon {
  width: 1rem;
  height: 1rem;
  flex-shrink: 0;
}

.wiki-toolbar {
  display: flex;
  align-items: flex-start;
  justify-content: flex-end;
  gap: 0.5rem;
  margin-bottom: 1.25rem;
  flex-wrap: wrap;
}

.wiki-toolbar-search {
  display: none;
  margin-right: auto;
  min-width: 0;
}

.edit-settings {
  width: min(44rem, 100%);
  max-width: 100%;
  max-height: 92dvh;
  padding: 0;
  color: var(--pckt-text);
  background: var(--pckt-bg);
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius);
  overscroll-behavior: contain;
}

.edit-settings::backdrop {
  background: rgb(0 0 0 / 45%);
}

.wiki-toolbar-actions {
  display: flex;
  justify-content: flex-end;
  gap: 0.5rem;
  flex-wrap: wrap;
}

@media (max-width: 1100px) {
  .wiki-toolbar-search {
    display: block;
  }
}

.tools-menu-wrap {
  position: relative;
}

.tools-trigger {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
}

.tools-caret {
  font-size: 0.75em;
  transition: transform 0.15s ease;
}

.tools-menu-wrap.open .tools-caret {
  transform: rotate(180deg);
}

.tools-menu {
  position: fixed;
  inset: auto;
  margin: 0;
  box-sizing: border-box;
  overflow: auto;
  overscroll-behavior: contain;
  width: min(13rem, calc(100vw - 16px));
  padding: 0.25rem;
  color: var(--pckt-text);
  background: var(--pckt-bg-elevated);
  border: 1px solid var(--pckt-border);
  border-radius: var(--pckt-radius-sm);
  box-shadow: var(--pckt-shadow-md);
}

.tools-item,
.tools-menu :deep(.btn) {
  display: block;
  width: 100%;
  padding: 0.5rem 0.75rem;
  border: none;
  border-radius: var(--pckt-radius-sm);
  background: none;
  color: var(--pckt-text);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
  font: inherit;
  font-size: 0.875rem;
}

.tools-item:hover,
.tools-item:focus-visible,
.tools-menu :deep(.btn:hover),
.tools-menu :deep(.btn:focus-visible) {
  background: var(--pckt-bg-muted);
  color: var(--pckt-text);
}

.tools-menu .tools-delete {
  color: var(--pckt-red);
}
</style>
