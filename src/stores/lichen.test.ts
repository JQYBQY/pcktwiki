import type { Agent } from '@atproto/api'
import { createPinia, setActivePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { listWikis } from '@/lib/atproto/lichen'
import { getPendingEdits, queueEdit } from '@/lib/offline-queue'
import type { LichenWikiRecord } from '@/types/lichen'
import { useLichenStore } from './lichen'

vi.mock('@/lib/atproto/lichen', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/atproto/lichen')>(),
  listWikis: vi.fn(),
}))

const owner = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const viewer = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
const ownerHandle = 'atlas.example'
const createdAt = '2026-08-01T12:00:00.000Z'

function atlasWiki(did: string): LichenWikiRecord {
  return {
    uri: `at://${did}/wiki.lichen.wiki/field-atlas`,
    cid: 'cid',
    slug: 'field-atlas',
    ownerDid: did,
    name: 'Field Atlas',
    language: 'en',
    visibility: 'public',
    createdAt,
  }
}

describe('Wiki and account state', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    vi.resetAllMocks()
  })

  afterEach(() => vi.unstubAllGlobals())

  it('keeps wiki identity and membership when a background account load completes', async () => {
    const lichen = useLichenStore()
    let resolveAccountWikis!: (wikis: LichenWikiRecord[]) => void
    const accountWikis = new Promise<LichenWikiRecord[]>((resolve) => { resolveAccountWikis = resolve })
    vi.mocked(listWikis).mockReturnValueOnce(accountWikis)
    const agent = {
      accountDid: viewer,
      getProfile: vi.fn().mockResolvedValue({ data: { did: viewer, handle: 'reader.example', displayName: 'Reader' } }),
    } as unknown as Agent

    const accountLoad = lichen.loadOwnerWikis(agent)
    const wiki = atlasWiki(owner)
    const membership = {
      uri: `at://${owner}/wiki.lichen.membership/member`, cid: 'cid', wikiRef: wiki.uri,
      memberDid: viewer, role: 'contributor' as const, createdAt,
    }
    lichen.currentWiki = wiki
    lichen.profile = { displayName: 'Atlas Author', handle: ownerHandle }
    lichen.ownerHandle = ownerHandle
    lichen.memberships = [membership]
    resolveAccountWikis([atlasWiki(viewer)])
    await accountLoad

    expect(lichen.accountProfile?.handle).toBe('reader.example')
    expect(lichen.accountProfileDid).toBe(viewer)
    expect(lichen.profile?.displayName).toBe('Atlas Author')
    expect(lichen.ownerHandle).toBe(ownerHandle)
    expect(lichen.memberships).toEqual([membership])
  })

  it('creates a unique wiki and puts its starter pages in that wiki', async () => {
    const lichen = useLichenStore()
    vi.mocked(listWikis).mockResolvedValueOnce([atlasWiki(viewer)])
    type Write = { repo: string; collection: string; rkey: string; record: Record<string, unknown> }
    const write = async ({ repo, collection, rkey }: Write) => ({
      data: { uri: `at://${repo}/${collection}/${rkey}`, cid: 'cid' },
    })
    const createRecord = vi.fn(write)
    const putRecord = vi.fn(write)
    const agent = {
      accountDid: viewer,
      com: { atproto: { repo: { createRecord, putRecord } } },
    } as unknown as Agent
    lichen.currentWiki = atlasWiki(owner)

    const wiki = await lichen.createWiki(agent, 'Field Atlas', 'en', 'public', '', 'Opening notes', undefined, [
      { slug: 'characters', title: 'Characters', content: 'The expedition team' },
    ])

    expect(wiki.slug).toBe('field-atlas-2')
    expect(createRecord).toHaveBeenCalledWith(expect.objectContaining({ repo: viewer, rkey: wiki.slug }))
    const notes = putRecord.mock.calls.map(([input]) => input).filter((input) => input.collection === 'wiki.lichen.note')
    expect(notes.map(({ record }) => [record.slug, record.wikiRef])).toEqual([
      ['home', wiki.uri], ['characters', wiki.uri],
    ])
  })

  it('keeps pending edits for another wiki in the offline queue', async () => {
    const lichen = useLichenStore()
    const data = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => data.set(key, value) })
    vi.stubGlobal('navigator', { onLine: true })
    const draft = queueEdit({
      handle: 'reader.example', wikiSlug: 'trail-maps', noteSlug: 'home',
      noteUri: `at://${viewer}/wiki.lichen.note/trails`, title: 'Trail Maps',
      content: 'Keep these offline notes.', latestRevisionUri: null,
    })
    lichen.currentWiki = atlasWiki(viewer)
    lichen.activeWikiScope = 'reader.example/field-atlas'

    await lichen.processOfflineQueue({ accountDid: viewer } as unknown as Agent)

    expect(getPendingEdits()).toEqual([draft])
  })
})
