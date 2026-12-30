import type { Agent } from '@atproto/api'
import { describe, expect, it, vi } from 'vitest'
import { loadWikiByHandle } from '@/lib/atproto/wiki-loader'
import { resolveDidDoc } from '@/lib/atproto/pds'
import { loadPublicWikiCache } from '@/lib/lichen/wiki-cache'
import { getReadAgentForRepo, HandleMismatchError, resolveHandleToDid } from '@/lib/atproto/auth'
import type { useLichenStore } from '@/stores/lichen'

type WikiAddress = { handle: string; wikiSlug: string }
const { route } = vi.hoisted(() => ({
  route: { value: { params: { handle: '', wikiSlug: '' }, meta: { domainWiki: undefined as WikiAddress | undefined } } },
}))

vi.mock('@/router', () => ({ default: { currentRoute: route } }))
vi.mock('@/lib/lichen/wiki-cache', () => ({ loadPublicWikiCache: vi.fn() }))
vi.mock('@/lib/offline-queue', () => ({ isOnline: () => true }))
vi.mock('@/lib/atproto/auth', () => ({
  getReadAgentForRepo: vi.fn(),
  resolveHandleToDid: vi.fn(),
  HandleMismatchError: class extends Error {},
}))

describe('Wiki route identity', () => {
  it('loads the assigned wiki at a custom-domain root with no path params', async () => {
    const address = { handle: 'joyboy.wiki', wikiSlug: 'joyboy' }
    const agent = {} as Agent
    const loadWiki = vi.fn()
    const lichen = {
      prepareWikiLookup: vi.fn(), loadWiki, failLoad: vi.fn(), consumeWikiRedirectSlug: () => null,
    } as unknown as ReturnType<typeof useLichenStore>
    route.value.params = { handle: '', wikiSlug: '' }
    route.value.meta.domainWiki = address
    vi.mocked(resolveHandleToDid).mockResolvedValueOnce('did:plc:owner')
    vi.mocked(getReadAgentForRepo).mockResolvedValueOnce(agent)
    try {
      await expect(loadWikiByHandle(lichen, { ...address, viewerDid: null, authAgent: null })).resolves.toBe('did:plc:owner')
      expect(loadWiki).toHaveBeenCalledExactlyOnceWith(
        agent, 'did:plc:owner', 'joyboy', null, 'joyboy.wiki', expect.any(Function), undefined,
      )
    } finally {
      route.value.meta.domainWiki = undefined
    }
  })

  it.each(['former.example', 'current.example'])('drops a superseded lookup of %s when it finishes last', async (previous) => {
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

    const former = openWiki(previous)
    await openWiki('current.example')
    resolveFormerOwner('did:plc:old')
    const discarded = await former

    expect(discarded).toBeNull()
    expect(failLoad).not.toHaveBeenCalled()
    expect(loadWiki).toHaveBeenCalledExactlyOnceWith(
      readAgent, 'did:plc:new', 'atlas', null, 'current.example', expect.any(Function), undefined,
    )
  })

  it.each(['success', 'failure'])('ignores a pending lookup %s after leaving the wiki route', async (result) => {
    const loadWiki = vi.fn()
    const failLoad = vi.fn()
    const lichen = { prepareWikiLookup: vi.fn(), loadWiki, failLoad } as unknown as ReturnType<typeof useLichenStore>
    const params = { handle: 'former.example', wikiSlug: 'atlas' }
    route.value.params = params
    if (result === 'success') vi.mocked(resolveHandleToDid).mockResolvedValueOnce('did:plc:old')
    else vi.mocked(resolveHandleToDid).mockRejectedValueOnce(new HandleMismatchError())

    const lookup = loadWikiByHandle(lichen, { ...params, viewerDid: null, authAgent: null })
    route.value.params = { handle: '', wikiSlug: '' }

    expect(await lookup).toBeNull()
    expect(loadWiki).not.toHaveBeenCalled()
    expect(failLoad).not.toHaveBeenCalled()
  })
})

it.each(['outage', 'mismatch', 'different owner'])('checks identity before using stored public data during a PDS %s', async (mode) => {
  const params = { handle: 'public.example', wikiSlug: 'atlas' }
  route.value.params = params
  vi.mocked(resolveHandleToDid).mockResolvedValueOnce('did:plc:owner')
  vi.mocked(getReadAgentForRepo).mockRejectedValueOnce(mode === 'mismatch' ? new HandleMismatchError() : new Error('Offline'))
  vi.mocked(loadPublicWikiCache).mockResolvedValue({
    did: mode === 'different owner' ? 'did:plc:old' : 'did:plc:owner', access: 'public',
  } as NonNullable<Awaited<ReturnType<typeof loadPublicWikiCache>>>)
  const loadWiki = vi.fn()
  const failLoad = vi.fn()
  const store = { prepareWikiLookup: vi.fn(), loadWiki, failLoad } as unknown as ReturnType<typeof useLichenStore>
  const result = await loadWikiByHandle(store, { ...params, viewerDid: null, authAgent: null })
  if (mode === 'outage') {
    expect(result).toBe('did:plc:owner')
    expect(loadWiki.mock.calls[0][0]).toBeNull()
  } else {
    expect(result).toBeNull()
    expect(loadWiki).not.toHaveBeenCalled()
    expect(failLoad).toHaveBeenCalledOnce()
  }
})

it('does not substitute cached data when a DID document identifies another repo', async () => {
  const params = { handle: 'document.example', wikiSlug: 'atlas' }
  route.value.params = params
  const did = 'did:plc:wrongdocument'
  vi.mocked(resolveHandleToDid).mockResolvedValueOnce(did)
  vi.mocked(loadPublicWikiCache).mockResolvedValueOnce({
    did, access: 'public',
  } as NonNullable<Awaited<ReturnType<typeof loadPublicWikiCache>>>)
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ id: 'did:plc:other' })))
  vi.mocked(getReadAgentForRepo).mockImplementationOnce(async () => {
    await resolveDidDoc(did)
    throw new Error('Expected mismatch')
  })
  const loadWiki = vi.fn()
  const failLoad = vi.fn()
  const store = { prepareWikiLookup: vi.fn(), loadWiki, failLoad } as unknown as ReturnType<typeof useLichenStore>
  try {
    await loadWikiByHandle(store, { ...params, viewerDid: null, authAgent: null })
    expect(failLoad).toHaveBeenCalledWith('The DID document identifies a different account.')
    expect(loadWiki).not.toHaveBeenCalled()
  } finally {
    vi.unstubAllGlobals()
  }
})
