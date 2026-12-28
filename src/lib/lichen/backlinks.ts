import type { LichenNoteWithContent } from '@/types/lichen'
import { extractWikilinks } from '@/lib/lichen/wikilinks'

export interface Backlink {
  sourceNoteUri: string
  sourceSlug: string
  sourceTitle: string
  targetNoteSlug: string
  wikiSlug: string
}

const index = new WeakMap<LichenNoteWithContent,
  Pick<LichenNoteWithContent, 'uri' | 'slug' | 'title' | 'content'> & { wikiSlug: string; links: Backlink[] }>()

export function computeBacklinks(
  notes: LichenNoteWithContent[],
  wikiSlug: string,
): Backlink[] {
  const backlinks: Backlink[] = []
  for (const note of notes) {
    const { uri, slug, title, content } = note
    const prior = index.get(note)
    if (prior && prior.wikiSlug === wikiSlug && prior.content === content && prior.uri === uri &&
      prior.slug === slug && prior.title === title) {
      for (const link of prior.links) backlinks.push(link)
      continue
    }
    const links = extractWikilinks(content, wikiSlug).map(target => ({
      sourceNoteUri: uri, sourceSlug: slug, sourceTitle: title,
      targetNoteSlug: target.noteSlug || 'home', wikiSlug: target.wikiSlug ?? wikiSlug,
    }))
    index.set(note, { wikiSlug, uri, slug, title, content, links })
    for (const link of links) backlinks.push(link)
  }

  return backlinks
}

export function getBacklinksForNote(backlinks: Backlink[], noteSlug: string): Backlink[] {
  return backlinks.filter((link) => link.targetNoteSlug === noteSlug)
}
