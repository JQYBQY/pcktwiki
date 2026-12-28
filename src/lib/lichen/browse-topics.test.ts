import { expect, it } from 'vitest'
import { topicsForWiki, recentWikis } from './browse-topics'

it('matches directory topics by words without treating them as editorial picks', () => {
  const personal = { handle: 'author.test', slug: 'my-garden', name: 'Notes', description: 'World building' }
  expect(topicsForWiki(personal)).toEqual(['lore', 'garden', 'personal'])
  expect(topicsForWiki(personal, true)).toEqual([])
  expect(topicsForWiki({ handle: 'other.test', slug: 'explore', name: 'Explore' })).toEqual([])
})

it('matches curated collections by handle and slug together', () => {
  const garden = { handle: 'Windfreaker.dev', slug: 'digital-garden', name: 'Notes' }
  expect(topicsForWiki(garden, true)).toContain('garden')
  expect(topicsForWiki({ ...garden, handle: 'someone.test' }, true)).toEqual([])
  expect(topicsForWiki({ ...garden, slug: 'another-wiki' }, true)).toEqual([])
})

it('ranks recent updates by actual instant and excludes missing, future and out-of-window timestamps', () => {
  const dates = ['2026-01-06T04:00:00+05:00', '2026-01-05T23:30:00Z', '2026-01-01', '2026-01-09', '']
  const now = Date.parse('2026-01-08T00:00:00Z')
  expect(recentWikis(dates, String, 7, now)).toEqual([dates[1], dates[0]])
  expect(recentWikis(dates, String, 30, now)).toEqual([dates[1], dates[0], dates[2]])
})
