import { it, expect } from 'vitest'
import { articleText } from './article-text'
import { publicPath, recordVisit, type Shelf } from './reading'
import type { LichenNoteWithContent } from '@/types/lichen'
import { canShareArticle } from './lichen/public-article'
import { cardSegment, excerpt, socialShell } from './lichen/share-card'
import { computeBacklinks } from './lichen/backlinks'
import { computeWikiCategories } from './lichen/categories'
import { collectWikiRelations } from './lichen/relations'

it('keeps 30 distinct public paths, including after revisits and pause', () => {
  const shelf: Shelf = { recent: [], saved: [], paused: false }
  const page = (i: number) => ({ title: 'Page', wiki: 'Atlas', path: publicPath('atlas.test','a','note'+i), y: i })
  for (let i = 0; i < 31; i++) recordVisit(shelf, page(i))
  recordVisit(shelf, page(2))
  shelf.paused = true
  recordVisit(shelf, page(0))
  expect(shelf.recent[0]).toEqual(page(2))
  expect(new Set(shelf.recent.map(row => row.path)).size).toBe(30)
  expect(shelf.recent).not.toContainEqual(page(0))
})

it.each(['---\nstatus: draft\n---\n', '---\nmap-locked: true\n---\n', '---\ncanon: spoilers\n---\n', 'redirect: hidden'])(
  'excludes restricted content from sharing and history (%s)', content => {
    expect(canShareArticle({ content, slug: 'home' } as LichenNoteWithContent)).toBe(false)
  })

it('keeps untrusted metadata inside its attributes and strips frontmatter', () => {
  const output = socialShell('<title>Wiki</title><meta property="og:title" content="Wiki"></head>', {
    title: '" /><script>$&', description: '', handle: 'example.test', url: 'https://allour.wiki/',
  })
  expect(output).not.toContain('<script>')
  expect(output).toContain('&quot; /&gt;&lt;script&gt;$&amp;')
  expect(excerpt('---\nstatus: stub\n---\n# [[guide|Guide]]')).toBe('Guide')
  for (const bad of ['..','../wiki','x/y','%2f','.git','a\\b','']) expect(cardSegment(bad)).toBe(false)
})

it('refreshes derived indexes after text, title, slug and wiki changes', () => {
  const n = { uri:'at://test', title:'A', slug:'home', content:'[[rel:see:one]] [[Category:One]]' } as LichenNoteWithContent
  const index = (wiki: string) => [computeBacklinks([n], wiki), computeWikiCategories([n]), collectWikiRelations([n])]
  const first = index('a')
  expect(index('a')).toEqual(first)
  Object.assign(n, { title:'B', slug:'new', content:'[[rel:see:two]] [[Category:Two]]' })
  const [links, categories, edges] = index('b')
  expect(links[0]).toMatchObject({ sourceTitle: 'B', sourceSlug: 'new', wikiSlug:'b' })
  expect(categories[0]).toMatchObject({ name: 'Two' })
  expect(edges[0]).toMatchObject({ sourceSlug:'new', targetSlug:'two' })
})

it('renders reading comparisons and embeds without links, active HTML or remote media', () => {
  const html = articleText('**North** [go](https://example.org) ![photo](https://example.org/image) <img src=x> <script>alert(1)</script>')
  expect(html).toContain('<strong>North</strong>')
  expect(html).not.toMatch(/<(?:img|a|script)\b/i)
})
