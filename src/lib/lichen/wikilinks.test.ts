import { expect, it } from 'vitest'
import { extractRelations } from '@/lib/lichen/relations'
import { extractWikilinks, parseWikilinkTarget, wikilinkHref } from '@/lib/lichen/wikilinks'

it('deduplicates backlink targets while retaining repeated typed relationships in order', () => {
  const text = 'A [bracket] [[North Shore]][[rel:near:lake#View|Shore]][[rel:near:lake]] [[unfinished'
  expect(extractWikilinks(text, 'atlas').map(({ noteSlug, label }) => [noteSlug, label])).toEqual([
    ['north-shore', 'North Shore'], ['lake', 'Shore'],
  ])
  expect(extractRelations(text, 'here')).toEqual([
    { type: 'near', sourceSlug: 'here', targetSlug: 'lake', label: 'Shore' },
    { type: 'near', sourceSlug: 'here', targetSlug: 'lake', label: 'lake' },
  ])
})

it('routes cross-wiki articles and local headings with the correct owner and section', () => {
  const target = parseWikilinkTarget('@other.example/maps/North Pass#Old Trail|Go')!
  expect(target.label).toBe('Go')
  expect(wikilinkHref(target, 'mine.example', 'atlas')).toBe('/@other.example/maps/north-pass#old-trail')
  expect(wikilinkHref(parseWikilinkTarget('#Local Heading')!, 'mine.example', 'atlas')).toBe('#local-heading')
  expect(extractWikilinks('[[@other.example/maps]] [[\u6771\u4eac]]').map((link) => link.noteSlug)).toEqual(['home', '\u6771\u4eac'])
})
