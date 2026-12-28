import { isDiscoverableWiki } from '@pocket-app/wiki'
import { getTopicById } from '@/data/guest-feed'
import { BROWSE_CACHE_TTL_MS } from '@/lib/cache-constants'
import { topicsForWiki } from './browse-topics'
import { parseNoteCategories } from './content-meta'
import { canShareArticle } from './public-article'
import type { DirectoryWiki } from './wiki-directory'
import type { PublicWikiCacheEntry } from './wiki-cache'

export interface ReadingContext {
  handle: string
  wikiSlug: string
  wikiName?: string
  title: string
}

function keywords(title: string) {
  const words = title.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? []
  return new Set(words.filter((word) => !/^(the|for|and|from|with|wiki|home|page|welcome|about)$/.test(word)))
}

function sharedTerms(terms: Set<string>, text: string) {
  return [...keywords(text)].filter((word) => terms.has(word))
}

export function relatedCandidates(context: ReadingContext, directory: DirectoryWiki[]) {
  const terms = keywords(context.title)
  const source = topicsForWiki({
    handle: context.handle, slug: context.wikiSlug, name: context.wikiName ?? '', description: context.title,
  })
  return directory.flatMap((wiki) => {
    if (wiki.handle.toLowerCase() === context.handle.toLowerCase() && wiki.slug === context.wikiSlug) return []
    const topics = topicsForWiki(wiki, true)
    if (!topics.length || wiki.noteCount === 0) return []
    const topic = topics.find((id) => source.includes(id))
    const matches = sharedTerms(terms, wiki.name + ' ' + wiki.description)
    return [{ wiki, topic, score: matches.length * 2 + Number(!!topic) }]
  }).sort((a, b) => b.score - a.score).slice(0, 2)
}

export function recommendArticles(
  context: ReadingContext,
  candidate: ReturnType<typeof relatedCandidates>[number],
  entry: PublicWikiCacheEntry | null | undefined,
) {
  const { wiki: target, topic } = candidate
  const wiki = entry?.wiki
  if (!entry || !wiki || entry.sessionOnly || !isDiscoverableWiki(wiki) ||
    entry.did !== target.did || wiki.ownerDid !== entry.did || wiki.slug !== target.slug ||
    !Number.isFinite(entry.fetchedAt) || Date.now() - entry.fetchedAt >= BROWSE_CACHE_TTL_MS) return []

  const terms = keywords(context.title)
  return entry.notesWithContent.flatMap((note) => {
    if (note.wikiRef !== wiki.uri || !note.latestRevisionUri || !note.title.trim() || !canShareArticle(note)) return []
    const { categories } = parseNoteCategories(note.content)
    const matches = sharedTerms(terms, [note.title, ...categories].join(' '))
    const reason = matches.length ? 'Shared words · ' + matches.join(', ')
      : getTopicById(topic ?? '')?.label ?? 'Community pick'
    return [{
      title: note.title, slug: note.slug, wikiName: wiki.name, handle: target.handle, wikiSlug: target.slug,
      reason, score: matches.length * 2 + Number(!!topic),
    }]
  }).sort((a, b) => b.score - a.score).slice(0, 2)
}
