import { expect, it } from 'vitest'
import { recommendArticles, relatedCandidates } from './related-articles'
import type { DirectoryWiki } from './wiki-directory'
import type { PublicWikiCacheEntry } from './wiki-cache'

const context = {
  handle: 'author.test', wikiSlug: 'garden', wikiName: 'Digital garden', title: 'Flowers',
}

const garden: DirectoryWiki = {
  handle: 'windfreaker.dev', slug: 'digital-garden', did: 'did:plc:garden', name: 'Garden',
  createdAt: '', pdsHost: '', accentColor: '', description: '',
}
const wiki = {
  ownerDid: garden.did, slug: garden.slug, name: garden.name, language: 'en', visibility: 'public',
  uri: 'at://did:plc:garden/wiki.lichen.wiki/digital-garden', cid: '', createdAt: '',
} as const
const note = {
  slug: 'flowers', title: 'Flowers', content: 'About blooms', status: 'live', wikiRef: wiki.uri,
  uri: 'at://did:plc:garden/wiki.lichen.note/flowers', cid: '', createdAt: '',
  latestRevisionUri: 'at://did:plc:garden/wiki.lichen.noteRevision/1',
} as const
const entry: PublicWikiCacheEntry = {
  ...garden, wiki, notesWithContent: [note], noteRecords: [note], revisionRecords: [], fetchedAt: Date.now(),
}
const candidate = relatedCandidates(context, [garden])[0]!

it('ranks shared topics ahead of other curated wikis and limits live reads to two', () => {
  const others = [
    { ...garden, handle: 'stellapent.wiki', slug: 'stellapent-cier-community-wiki' },
    { ...garden, handle: 'mfzx.net', slug: 'at-protocol-paper-errata-and-details' },
  ]
  const picks = relatedCandidates(context, [{ ...garden, handle: 'unknown.test' }, ...others, garden])
  expect(picks).toHaveLength(2)
  expect(picks[0]?.wiki).toBe(garden)
  expect(relatedCandidates({ ...context, handle: garden.handle, wikiSlug: garden.slug }, [garden])).toEqual([])
})

it('explains related articles by shared title words and categories', () => {
  const notesWithContent = [
    { ...note, title: 'Rain', slug: 'rain' },
    note,
    { ...note, title: 'Tulips', slug: 'tulips', content: '[[Category:Flowers]]' },
  ]
  const results = recommendArticles(context, candidate, { ...entry, notesWithContent })
  expect(results.map((item) => item.title)).toEqual(['Flowers', 'Tulips'])
  expect(results.every((item) => item.reason.includes('flowers'))).toBe(true)
})

it('excludes stale, unpublished, mismatched, private and withdrawn results', () => {
  const blocked: PublicWikiCacheEntry[] = [
    { ...entry, sessionOnly: true },
    { ...entry, fetchedAt: 1 },
    { ...entry, did: 'did:plc:someone-else' },
    { ...entry, wiki: null },
    { ...entry, wiki: { ...wiki, deletedAt: '2026-12-26' } },
    { ...entry, wiki: { ...wiki, visibility: 'private' } },
    { ...entry, wiki: { ...wiki, redirectSlug: 'new-garden' } },
    { ...entry, notesWithContent: [
      { ...note, content: '---\nstatus: draft\n---\nPrivate' },
      { ...note, content: '---\nmap-locked: true\n---\nLocked' },
      { ...note, content: '---\ncanon: spoilers\n---\nHidden' },
      { ...note, status: 'deleted' },
      { ...note, wikiRef: 'other-wiki' },
      { ...note, slug: 'branch:flowers:alternate' },
      { ...note, damagedRevisions: 1 },
      { ...note, latestRevisionUri: null },
    ] },
  ]
  for (const row of blocked) expect(recommendArticles(context, candidate, row)).toEqual([])
})
