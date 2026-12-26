import { afterEach, expect, it, vi } from 'vitest'
import { listDraftWikis } from './draft-wiki'
import { listCached } from './wiki-store'
import { getPublicWikiCache, setPublicWikiCache } from '@/lib/lichen/wiki-cache'

const open = vi.hoisted(() => vi.fn())
vi.mock('idb', () => ({ openDB: open }))
afterEach(() => open.mockReset())

it.each([['pins', listCached], ['drafts', listDraftWikis]] as const)(
  'reopens %s after a failed open or terminated connection', async (_, list) => {
    const getAll = vi.fn().mockRejectedValueOnce(new Error('Transaction aborted')).mockResolvedValue([{ id: 'safe' }])
    open.mockRejectedValueOnce(new Error('Open failed')).mockResolvedValue({ getAll })
    expect(await list()).toEqual([])
    expect(await list()).toEqual([])
    expect(await list()).toHaveLength(1)
    open.mock.calls[1][2].terminated()
    expect(await list()).toHaveLength(1)
    expect(open).toHaveBeenCalledTimes(3)
  },
)

it('keeps the memory cache usable when the browser blocks session storage', () => {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'sessionStorage')
  Object.defineProperty(globalThis, 'sessionStorage', {
    configurable: true,
    get() { throw new DOMException('Storage blocked', 'SecurityError') },
  })
  try {
    const entry = {
      handle: 'blocked.example', slug: 'atlas', did: 'did:plc:example', wiki: null,
      noteRecords: [], revisionRecords: [], notesWithContent: [], fetchedAt: Date.now(),
    }
    expect(getPublicWikiCache(entry.handle, entry.slug)).toBeNull()
    setPublicWikiCache(entry)
    expect(getPublicWikiCache(entry.handle, entry.slug)).toBe(entry)
  } finally {
    if (descriptor) Object.defineProperty(globalThis, 'sessionStorage', descriptor)
    else Reflect.deleteProperty(globalThis, 'sessionStorage')
  }
})
