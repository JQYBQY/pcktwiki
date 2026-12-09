import { ref } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useWikiEditMode } from '@/composables/useWikiEditMode'
import { listBranches, parentSlugFromBranch } from '@/lib/lichen/branches'
import { noteKind, subjectSlugFromTalk } from '@/lib/lichen/content-meta'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import type { LichenNoteWithContent } from '@/types/lichen'

export function useDeleteWikiArticle() {
  const auth = useAuthStore()
  const lichen = useLichenStore()
  const editMode = useWikiEditMode()
  const route = useRoute()
  const router = useRouter()
  const deleting = ref(false)
  const deleteError = ref('')

  function canDelete(note: LichenNoteWithContent | null | undefined): boolean {
    const wiki = lichen.currentWiki
    return !!note && !!wiki && !!auth.agent && auth.did === wiki.ownerDid && note.wikiRef === wiki.uri
  }

  async function deleteArticle(note: LichenNoteWithContent, wikiPath: string) {
    if (!auth.agent || !canDelete(note) || deleting.value || lichen.saving || editMode.saving.value) return
    const kind = noteKind(note.slug)
    const branches = listBranches(lichen.notes, note.slug).length
    const orphaned = branches ? `\n\n${branches} associated ${branches === 1 ? 'branch will' : 'branches will'} lose their parent.` : ''
    if (!window.confirm(
      `Permanently delete ${kind} “${note.title}” and its revision history?${orphaned}`,
    )) return

    const currentPath = route.fullPath
    deleteError.value = ''
    deleting.value = true
    try {
      await lichen.removeNote(auth.agent, note)
    } catch (err) {
      deleteError.value = err instanceof Error ? err.message : `Failed to delete the ${kind}`
      return
    } finally {
      deleting.value = false
    }

    if (route.fullPath !== currentPath) return
    editMode.exit()
    const parent = parentSlugFromBranch(note.slug) ?? subjectSlugFromTalk(note.slug)
    await router.push(parent ? `${wikiPath}/${parent}` : wikiPath)
  }

  return { canDelete, deleteArticle, deleting, deleteError }
}
