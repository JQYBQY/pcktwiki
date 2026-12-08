import type { Agent } from '@atproto/api'
import { describe, expect, it, vi } from 'vitest'
import { loadWikiByHandle } from '@/lib/atproto/wiki-loader'
import { getReadAgentForRepo, resolveHandleToDid } from '@/lib/atproto/auth'
import type { useLichenStore } from '@/stores/lichen'

const { route } = vi.hoisted(() => ({ route: { value: { params: { handle: '', wikiSlug: '' } } } }))

vi.mock('@/router', () => ({ default: { currentRoute: route } }))
vi.mock('@/lib/offline-queue', () => ({ isOnline: () => true }))
vi.mock('@/lib/atproto/auth', () => ({
  getReadAgentForRepo: vi.fn(),
  resolveHandleToDid: vi.fn(),
  HandleMismatchError: class extends Error {},
}))

describe('Wiki route identity', () => {
  it('drops an older owner lookup that finishes after a navigation', async () => {
    let resolveFormerOwner!: (did: string) => void
    const formerOwner = new Promise<string>((resolve) => { resolveFormerOwner = resolve })
    vi.mocked(resolveHandleToDid).mockReturnValueOnce(formerOwner).mockResolvedValueOnce('did:plc:new')
    const readAgent = {} as Agent
    vi.mocked(getReadAgentForRepo).mockResolvedValue(readAgent)
    const loadWiki = vi.fn()
    const failLoad = vi.fn()
    const lichen = {
      prepareWikiLookup: vi.fn(), loadWiki, failLoad, consumeWikiRedirectSlug: () => null,
    } as unknown as ReturnType<typeof useLichenStore>
    const openWiki = (handle: string) => {
      route.value.params = { handle, wikiSlug: 'atlas' }
      return loadWikiByHandle(lichen, { handle, wikiSlug: 'atlas', viewerDid: null, authAgent: null })
    }

    const former = openWiki('former.example')
    await openWiki('current.example')
    resolveFormerOwner('did:plc:old')
    const discarded = await former

    expect(discarded).toBeNull()
    expect(failLoad).not.toHaveBeenCalled()
    expect(loadWiki).toHaveBeenCalledExactlyOnceWith(
      readAgent, 'did:plc:new', 'atlas', null, 'current.example', expect.any(Function),
    )
  })
})
