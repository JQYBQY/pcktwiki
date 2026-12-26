import { computed, ref, shallowRef } from 'vue'
import { BROWSE_CACHE_TTL_MS } from '@/lib/cache-constants'
import {
  indexArticlesFor,
  loadGlobalSearchIndex,
  searchGlobalIndex,
  articleBatches,
  wikiKey,
  type GlobalSearchIndex,
  type GlobalSearchResult,
} from '@/lib/lichen/global-search'
import { toUserFacingNetworkError } from '@/lib/http-retry'

let cachedAt = 0
let inflight: Promise<GlobalSearchIndex | null> | null = null
const query = ref('')

// The header and results page share a single search. A repeated query can have an older round pending.
const sweep = shallowRef<{ query: string } | null>(null)
const indexingArticles = computed(() => sweep.value !== null)
const loading = ref(false)
const indexReady = ref(false)
const error = ref<string | null>(null)
const index = shallowRef<GlobalSearchIndex | null>(null)

export function useGlobalWikiSearch() {
  async function ensureIndex(force = false): Promise<GlobalSearchIndex | null> {
    if (!force && inflight) return inflight
    if (!force && index.value && Date.now() - cachedAt < BROWSE_CACHE_TTL_MS) {
      void sweepArticles()
      return index.value
    }

    loading.value = true
    error.value = null

    const request: Promise<GlobalSearchIndex | null> = loadGlobalSearchIndex()
      .then((result) => {
        if (inflight !== request) return null
        cachedAt = Date.now()
        index.value = result
        indexReady.value = true
        sweep.value = null
        void sweepArticles()
        return result
      })
      .catch((err) => {
        if (inflight === request) error.value = toUserFacingNetworkError(err)
        return null
      })
      .finally(() => {
        if (inflight === request) {
          loading.value = false
          inflight = null
        }
      })
    inflight = request
    return request
  }

  /**
   * Walks the directory a budget at a time, most promising wikis first,
   * republishing the index after each round so matches appear as they are
   * found rather than after the whole network has been read.
   */
  async function sweepArticles(): Promise<void> {
    const current = query.value.trim()
    if (!index.value || current.length < 2 || sweep.value?.query === current) return
    const run = { query: current }
    sweep.value = run

    try {
      for (const targets of articleBatches(index.value, current)) {
        const next = await indexArticlesFor(index.value, targets)
        if (sweep.value !== run || query.value.trim() !== current) return
        index.value = next
      }
    } catch {
      // The next query can retry the interrupted round.
    } finally {
      if (sweep.value === run) sweep.value = null
    }
  }

  const results = computed((): GlobalSearchResult[] => {
    const q = query.value.trim()
    if (q.length < 2 || !index.value) return []
    return searchGlobalIndex(index.value, q, 8)
  })

  const hasQuery = computed(() => query.value.trim().length >= 2)

  /** True once every wiki in the directory has had its articles read. */
  const articlesComplete = computed(() => {
    const value = index.value
    if (!value) return false
    return value.wikis.every((wiki) => value.indexedWikis.has(wikiKey(wiki.handle, wiki.slug)))
  })

  return {
    query,
    loading,
    indexReady,
    indexingArticles,
    articlesComplete,
    index,
    error,
    results,
    hasQuery,
    ensureIndex,
  }
}
