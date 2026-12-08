import { computed, ref, watch } from 'vue'
import { useRouter, type RouteLocationRaw } from 'vue-router'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import { toUserFacingNetworkError } from '@/lib/http-retry'
import type { DraftNote } from '@/lib/offline/draft-wiki'
import type { WikiVisibility } from '@/types/lichen'

const DRAFT_KEY = 'pckt.wiki.new-wiki'

interface WikiOptions {
  language?: string
  visibility?: WikiVisibility
  description?: string
  starterPages?: readonly Omit<DraftNote, 'updatedAt'>[]
}

function readDraft(): { name: string; content: string } {
  try {
    const draft = JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? 'null')
    if (typeof draft?.name === 'string' && typeof draft?.content === 'string') return draft
  } catch {
    // The form still works when browser storage is unavailable.
  }
  return { name: '', content: '' }
}

export function useCreateWiki() {
  const router = useRouter()
  const auth = useAuthStore()
  const lichen = useLichenStore()
  const draft = readDraft()
  const name = ref(draft.name)
  const content = ref(draft.content)
  const error = ref('')
  const saving = ref(false)
  const canCreate = computed(() => Boolean(name.value.trim()) && !saving.value)

  watch([name, content], ([title, body]) => {
    try {
      if (title || body) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({ name: title, content: body }))
      else sessionStorage.removeItem(DRAFT_KEY)
    } catch {
      // An unavailable draft buffer must not prevent creation.
    }
  })

  async function create({ language = 'en', visibility = 'public', description = '', starterPages = [] }: WikiOptions = {}) {
    if (!canCreate.value) return
    const title = name.value.trim()
    const body = content.value
    const agent = auth.agent
    saving.value = true
    error.value = ''

    try {
      let target: RouteLocationRaw
      if (agent) {
        const handle = auth.handle ?? agent.accountDid
        const wiki = await lichen.createWiki(
          agent, title, language, visibility, description.trim(), body, undefined, starterPages,
        )
        target = { name: 'edit-note', params: { handle, wikiSlug: wiki.slug, noteSlug: 'home' } }
      } else {
        const { createDraftWiki } = await import('@/lib/offline/draft-wiki')
        const draft = await createDraftWiki(title, language, starterPages, body)
        target = {
          name: 'draft-wiki',
          params: { draftId: draft.id, noteSlug: 'home' },
          query: { edit: '1' },
        }
      }

      name.value = ''
      content.value = ''
      await router.push(target)
    } catch (err) {
      error.value = toUserFacingNetworkError(err)
    } finally {
      saving.value = false
    }
  }

  return { name, content, error, saving, canCreate, create }
}
