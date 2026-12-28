import type { LichenRevisionRecord } from '@/types/lichen'
import { computed, watch } from 'vue'
import { useRoute } from 'vue-router'
import { loadWikiByHandle } from '@/lib/atproto/wiki-loader'
import { normalizeHandle } from '@/lib/config'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'

export function useWikiRoute(includeHistory = false, onHistory?: (rows: LichenRevisionRecord[] | null) => void) {
  const route = useRoute()
  const auth = useAuthStore()
  const lichen = useLichenStore()
  const handle = computed(() => normalizeHandle(String(route.params.handle ?? '')))
  const wikiSlug = computed(() => String(route.params.wikiSlug ?? ''))

  async function load() {
    const owner = handle.value
    const slug = wikiSlug.value
    const viewer = auth.did
    if (!owner || !slug) return
    const did = await loadWikiByHandle(lichen, { handle: owner, wikiSlug: slug, viewerDid: viewer, authAgent: auth.agent, includeHistory })
    if (includeHistory && did && handle.value === owner && wikiSlug.value === slug && viewer === auth.did) {
      try {
        await lichen.ensureFullHistory(auth.agent, onHistory)
      } finally {
        if (handle.value === owner && wikiSlug.value === slug && viewer === auth.did) onHistory?.(null)
      }
    }
  }

  watch([handle, wikiSlug, () => auth.did], load, { immediate: true })

  return { route, auth, lichen, handle, wikiSlug, load }
}
