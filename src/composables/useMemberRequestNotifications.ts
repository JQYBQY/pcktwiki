import { computed, ref } from 'vue'
import type { Agent } from '@atproto/api'
import { approveMemberRequest, denyMemberRequest, listIncomingMemberRequests } from '@/lib/lichen/member-requests'
import { canManage } from '@/lib/lichen/collections'
import { useAuthStore } from '@/stores/auth'
import { useLichenStore } from '@/stores/lichen'
import type { LichenMemberRequestRecord, LichenWikiRecord, MemberRole } from '@/types/lichen'

interface RequestGroup {
  wiki: LichenWikiRecord
  requests: LichenMemberRequestRecord[]
}

export function useMemberRequestNotifications() {
  const auth = useAuthStore()
  const lichen = useLichenStore()
  const groups = ref<RequestGroup[]>([])
  const loading = ref(false)
  const deciding = ref<string>()
  const error = ref('')
  const handled = new Set<string>()
  let version = 0
  let loadedFor: string | null = null
  const totalPending = computed(() => groups.value.reduce((sum, group) => sum + group.requests.length, 0))

  function clear() {
    version++
    groups.value = []
    handled.clear()
    loadedFor = null
    loading.value = false
    error.value = ''
  }

  async function loadForWikis(agent: Agent, wikis: LichenWikiRecord[]) {
    const viewer = auth.did
    if (loadedFor !== viewer) clear()
    loadedFor = viewer
    const id = ++version
    loading.value = true
    error.value = ''
    try {
      const results = await Promise.all(wikis.map(async wiki => ({
        wiki, requests: await listIncomingMemberRequests(agent, wiki.uri),
      })))
      if (id !== version || auth.did !== viewer || auth.agent !== agent) return
      groups.value = results.map(group => ({
        ...group, requests: group.requests.filter(request => !handled.has(request.uri)),
      })).filter(group => group.requests.length)
    } catch (err) {
      if (id === version && auth.did === viewer && auth.agent === agent) {
        error.value = err instanceof Error ? err.message : 'Could not load join requests.'
      }
    } finally {
      if (id === version) loading.value = false
    }
  }

  async function decide(request: LichenMemberRequestRecord, role: MemberRole | null) {
    const { agent, did } = auth
    const group = groups.value.find(({ wiki, requests }) =>
      wiki.uri === request.wikiRef && requests.some(row => row.uri === request.uri),
    )
    if (!agent || !did || loadedFor !== did || !group || deciding.value) return
    const wiki = group.wiki
    if (wiki.ownerDid !== did && (lichen.currentWiki?.uri !== wiki.uri || !canManage(lichen.access))) return
    deciding.value = request.uri
    error.value = ''
    try {
      if (role) {
        const membership = await approveMemberRequest(agent, request, role, wiki.ownerDid)
        if (auth.did === did && auth.agent === agent && lichen.currentWiki?.uri === wiki.uri &&
            !lichen.memberships.some(row => row.uri === membership.uri)) lichen.memberships.push(membership)
      } else {
        await denyMemberRequest(request)
      }
      if (auth.did !== did || auth.agent !== agent) return
      handled.add(request.uri)
      groups.value = groups.value.map(row => ({
        ...row, requests: row.requests.filter(item => item.uri !== request.uri),
      })).filter(row => row.requests.length)
    } catch (err) {
      if (auth.did === did && auth.agent === agent) {
        error.value = err instanceof Error ? err.message : 'Could not update the join request.'
      }
    } finally {
      deciding.value = undefined
    }
  }

  return { groups, loading, deciding, error, totalPending, clear, loadForWikis, decide }
}
