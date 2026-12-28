<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useRouter } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { useWikiEditMode } from '@/composables/useWikiEditMode'
import { useDeleteWikiArticle } from '@/composables/useDeleteWikiArticle'
import { isBranchSlug } from '@/lib/lichen/branches'
import {
  isTalkSlug,
  noteKind,
  parseNoteContent,
  subjectSlugFromTalk,
  titleFromSlug,
} from '@/lib/lichen/content-meta'
import { appUrl } from '@/lib/base-url'
import { postWikiPageToBluesky } from '@/lib/atproto/bluesky-post'
import { readPostToBlueskyPref } from '@/lib/bluesky-prefs'
import type Editor from '@/components/WikiEditor.vue'
import type { LichenNoteWithContent } from '@/types/lichen'

const props = defineProps<{
  mode: 'create' | 'edit'
  note?: LichenNoteWithContent | null
  createSlug?: string | null
  ownerHandle: string
  wikiSlug: string
}>()

const auth = useAuthStore()
const lichen = useLichenStore()
const router = useRouter()
const {
  active: editModeActive,
  closeModal,
  exit,
  registerCommit,
  unregisterCommit,
  commitAndExit,
  setSessionSaveHandler,
  saving: editSaving,
} = useWikiEditMode()
const { canDelete, deleteArticle, deleting, deleteError } = useDeleteWikiArticle()

const deleteLabel = computed(() =>
  props.mode === 'edit' && props.note && canDelete(props.note)
    ? `Delete ${noteKind(props.note.slug)}`
    : undefined,
)

const title = ref('')
const body = ref('')
const message = ref('')
const publishing = ref(false)
const error = ref('')
const editorRef = ref<InstanceType<typeof Editor> | null>(null)
const WikiEditor = shallowRef<typeof Editor>()
const loadFailed = ref(false)

// Keep registration synchronous while readers skip the editor and CodeMirror.
async function loadEditor() {
  loadFailed.value = false
  try {
    WikiEditor.value = (await import('@/components/WikiEditor.vue')).default
  } catch {
    loadFailed.value = true
  }
}
void loadEditor()

function defaultsForCreate(slug: string): { title: string; body: string } {
  if (isTalkSlug(slug)) {
    const subject = subjectSlugFromTalk(slug) ?? 'note'
    return {
      title: `Talk: ${subject}`,
      body: `Discussion for [[${subject}]].\n\nShare feedback and suggested edits here.`,
    }
  }
  return { title: titleFromSlug(slug), body: '' }
}

const noteSlug = computed(() =>
  props.mode === 'create' ? (props.createSlug ?? '') : (props.note?.slug ?? ''),
)

watch(
  () => [props.mode, props.note?.uri, props.note?.cid, props.createSlug] as const,
  () => {
    error.value = ''
    message.value = ''
    if (props.mode === 'create' && props.createSlug) {
      const defaults = defaultsForCreate(props.createSlug)
      title.value = defaults.title
      body.value = defaults.body
      return
    }
    if (props.mode === 'edit' && props.note) {
      title.value = props.note.title
      body.value = props.note.content
    }
  },
  { immediate: true },
)

/** Returns false so a caller committing several editors can stop on failure. */
/** Auto-post rule shared with the full editor: public wikis, owner only. */
async function maybePostToBluesky(
  previousContent: string,
  nextContent: string,
  slug: string,
  title: string,
): Promise<void> {
  if (!auth.agent || !readPostToBlueskyPref()) return
  if (!lichen.currentWiki || lichen.currentWiki.visibility !== 'public') return
  if (lichen.currentWiki.ownerDid !== auth.did) return
  if (isTalkSlug(slug) || isBranchSlug(slug)) return
  const parsed = parseNoteContent(nextContent)
  if (parsed.status === 'draft') return
  try {
    await postWikiPageToBluesky(auth.agent, {
      title,
      noteUrl: appUrl(`/@${props.ownerHandle}/${props.wikiSlug}/${slug}`),
      wikiSlug: props.wikiSlug,
      categories: parsed.categories,
      previousContent,
      nextContent,
      sessionBlobs: editorRef.value?.getSessionBlobs() ?? new Map(),
    })
  } catch {
    // The save already succeeded; a failed share should not block the page.
  }
}

async function publish(): Promise<boolean> {
  if (!editorRef.value || deleting.value || publishing.value || editorRef.value.uploading) return false
  const editor = editorRef.value
  const submittedBody = body.value
  const submittedTitle = title.value
  if (!auth.agent) {
    error.value = 'Sign in to save this page'
    return false
  }
  if (!noteSlug.value) {
    error.value = 'Missing page address — try Create this page again'
    return false
  }
  error.value = ''
  publishing.value = true
  try {
    const publishTitle = title.value.trim() || titleFromSlug(noteSlug.value) || noteSlug.value
    if (props.mode === 'create') {
      const created = await lichen.createNoteWithSlug(
        auth.agent,
        noteSlug.value,
        publishTitle,
        body.value,
        message.value || 'Initial revision',
        editorRef.value?.getContentBlobs(),
      )
      editor.markDraftSaved(submittedTitle, submittedBody)
      const stagedLinks = editor.getSubheaderLinks()
      if (stagedLinks.length) {
        await lichen.setNoteSubheaderLinks(auth.agent, created, stagedLinks)
      }
      await maybePostToBluesky('', submittedBody, created.slug, publishTitle)
      closeModal()
      // Always land on the canonical slug — the URL may still be mixed-case,
      // spaced, or otherwise un-normalized from the missing-page link.
      await router.replace(`/@${props.ownerHandle}/${props.wikiSlug}/${created.slug}`)
      return true
    } else if (props.note) {
      const previousContent = props.note.content
      if (publishTitle === props.note.title && body.value === previousContent) return true
      const result = await lichen.queueOrSaveNoteEdit(
        auth.agent,
        props.note,
        publishTitle,
        body.value,
        message.value || undefined,
        props.ownerHandle,
        props.wikiSlug,
        editorRef.value?.getContentBlobs(),
      )
      editor.markDraftSaved(submittedTitle, submittedBody)
      if (result === 'saved') await maybePostToBluesky(previousContent, submittedBody, props.note.slug, publishTitle)
    } else {
      throw new Error('Nothing to save')
    }
    // Edit-mode saveAll may still have logo/links committers after this note.
    // closeModal would unmount them; commitAndExit calls exit() once all succeed.
    if (!editModeActive.value) closeModal()
    return true
  } catch (err) {
    error.value =
      err instanceof Error
        ? err.message
        : props.mode === 'create'
          ? 'Failed to create page'
          : 'Failed to save page'
    return false
  } finally {
    publishing.value = false
  }
}

/**
 * Join the edit-mode commit set so any Save in the app writes this page too.
 * Registered per note so switching pages replaces the entry rather than stacking.
 */
const commitId = 'inline-note-editor'

watch(
  () => noteSlug.value,
  () => registerCommit(commitId, publish),
  { immediate: true },
)

onUnmounted(() => {
  unregisterCommit(commitId)
  setSessionSaveHandler(null)
})

/**
 * Header Save reuses this editor's publish prep (summary popover + CM flush)
 * so every Save control runs the same path.
 */
watch(
  () => [props.mode, editModeActive.value] as const,
  ([mode, active]) => {
    if (mode === 'edit' && active) {
      setSessionSaveHandler(() => {
        editorRef.value?.requestPublish()
      })
    } else {
      setSessionSaveHandler(null)
    }
  },
  { immediate: true },
)

function cancel() {
  // Edit mode keeps the article editor open — Cancel leaves edit mode.
  if (editModeActive.value) exit()
  else closeModal()
}

/**
 * Create publishes this page directly. Edit mode uses commitAndExit so chrome
 * (links, logo) and the note body share one Save gesture that leaves edit mode.
 */
async function onEditorPublish() {
  if (props.mode === 'create') {
    await publish()
    return
  }
  await commitAndExit()
}
</script>

<template>
  <div class="inline-note-editor">
    <p v-if="!WikiEditor" role="status" class="muted">
      <template v-if="loadFailed">
        Could not load the editor. Try again or reload the page.
        <button type="button" class="btn btn-ghost btn-sm" @click="loadEditor">Retry</button>
      </template>
      <template v-else>Loading editor...</template>
      <button type="button" class="btn btn-ghost btn-sm" @click="cancel">Cancel</button>
    </p>
    <WikiEditor
      v-else-if="noteSlug"
      :key="`${mode}-${noteSlug}`"
      ref="editorRef"
      inline
      :immediate-publish="mode === 'create'"
      :hide-cancel="editModeActive"
      :draft-key="auth.did && lichen.currentWiki ? [auth.did, lichen.currentWiki.uri, noteSlug].join('/') : null"
      :model-value="body"
      :title="title"
      :edit-summary="message"
      :owner-handle="ownerHandle"
      :wiki-slug="wikiSlug"
      :note-slug="noteSlug"
      :note="mode === 'edit' ? note : null"
      :owner-did="lichen.currentWiki?.ownerDid"
      :can-publish="!!auth.agent"
      :publishing="publishing || editSaving"
      :delete-label="deleteLabel"
      :deleting="deleting"
      @update:model-value="body = $event"
      @update:title="title = $event"
      @update:edit-summary="message = $event"
      @publish="onEditorPublish"
      @cancel="cancel"
      @delete="note && deleteArticle(note, `/@${ownerHandle}/${wikiSlug}`)"
    />

    <p v-if="deleteError || error" class="error-text" role="alert">{{ deleteError || error }}</p>
  </div>
</template>

<style scoped>
.inline-note-editor {
  min-width: 0;
  overflow: visible;
}

.error-text {
  margin: 0.75rem 0 0;
}
</style>
