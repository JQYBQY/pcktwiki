import { describe, expect, it } from 'vitest'
import type { LichenNoteWithContent } from '@/types/lichen'
import { hiddenNotesForSidebar, noteNavLabel, orderNotesForSidebar } from '@/lib/lichen/sidebar-order'

describe('noteNavLabel', () => {
  it('prefers a custom navTitle when set', () => {
    expect(noteNavLabel({ title: 'Osean World', navTitle: 'Home' })).toBe('Home')
  })

  it('falls back to title when navTitle is blank', () => {
    expect(noteNavLabel({ title: 'Osean World', navTitle: '  ' })).toBe('Osean World')
    expect(noteNavLabel({ title: 'Osean World' })).toBe('Osean World')
  })
})

it('distinguishes the default sidebar from a saved whitelist, including an empty one', () => {
  const article = (slug: string, title = slug, navTitle?: string): LichenNoteWithContent => ({
    slug, title, navTitle, uri: 'at://notes/' + title, cid: '', wikiRef: 'atlas',
    createdAt: '', content: '', latestRevisionUri: null,
  })
  const home = article('home', 'Welcome', 'Atlas')
  const guide = article('guide', 'Guide')
  const pages = [guide, article('talk:guide'), home, article('home', 'Duplicate'), article('branch:home:new'), article('_sidebar')]
  expect(orderNotesForSidebar(pages)).toEqual([home, guide])
  expect(hiddenNotesForSidebar(pages)).toEqual([])
  expect(orderNotesForSidebar(pages, [])).toEqual([])
  expect(hiddenNotesForSidebar(pages, [])).toEqual([home, guide])
  expect(orderNotesForSidebar(pages, ['guide', 'missing', 'guide', 'home'])).toEqual([guide, home])
  expect(hiddenNotesForSidebar(pages, ['guide'])).toEqual([home])
})
