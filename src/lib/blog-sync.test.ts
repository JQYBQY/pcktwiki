import { expect, it } from 'vitest'
import { findBlogStubSuggestions, findBlogWikiLinks } from './blog-sync'
import type { LichenNoteWithContent, StandardSiteDocument } from '@/types/lichen'

function note(slug: string, path?: string): LichenNoteWithContent {
  return {
    slug, title: slug, uri: 'at://example/wiki.lichen.note/' + slug,
    cid: 'cid', wikiRef: 'at://example/wiki.lichen.wiki/wiki',
    createdAt: '2026-12-01T00:00:00Z', latestRevisionUri: null,
    content: path ? `---\nblog-path: ${path}\n---\nPost` : '',
  }
}

function post(uri: string, path?: string): StandardSiteDocument {
  return { uri, cid: uri, path, title: 'Trail report' }
}

it('links to the first matching slug before falling back to the first exact blog path', () => {
  const path = note('other', '/Trail/Report/')
  const slug = note('trail-report')
  const pages = [path, note('also', '/Trail/Report/'), slug, note('trail-report')]
  const entry = post('entry', '/Trail/Report/')
  expect(findBlogWikiLinks([entry], pages).get('entry')).toBe(slug)
  expect(findBlogWikiLinks([entry], pages.slice(0, 2)).get('entry')).toBe(path)
  expect(findBlogWikiLinks([post('entry', '/trail/report/')], pages.slice(0, 2)).size).toBe(0)
  expect(findBlogStubSuggestions([entry], pages.slice(0, 2))).toEqual([])
})

it('keeps pathless titles for stub suggestions without linking them to an unrelated note', () => {
  const pages = [note('trail-report'), note('trail-report-2'), note('root', '/')]
  const entries = [post('no-path'), post('root', '/'), post('second'), post('new', '/Reports/New')]
  expect([...findBlogWikiLinks(entries, pages).keys()]).toEqual(['root'])
  expect(findBlogStubSuggestions(entries, pages).map((item) => item.suggestedSlug))
    .toEqual(['trail-report-3', 'trail-report-3', 'reports-new'])
})

it('does not reuse links after the visible pages or their frontmatter change', () => {
  const page = note('trail', '/2026/survey')
  const entry = post('entry', '/2026/survey')
  expect(findBlogWikiLinks([entry], [page]).get('entry')).toBe(page)
  expect(findBlogWikiLinks([entry], []).size).toBe(0)
  page.content = 'Unlinked'
  expect(findBlogWikiLinks([entry], [page]).size).toBe(0)
  expect(findBlogStubSuggestions([entry], [page])[0].suggestedSlug).toBe('2026-survey')
})
