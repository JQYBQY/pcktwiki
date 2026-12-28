import type { LichenNoteWithContent } from '@/types/lichen'
import { parseNoteContent } from '@/lib/lichen/content-meta'
import { isBranchSlug } from '@/lib/lichen/branches'

export interface SearchResult {
  note: LichenNoteWithContent
  score: number
  snippet: string
}

interface SearchText {
  source: string
  body: string
  categories: string
  draft: boolean
  lowerBody?: string
}

// Search runs on every keystroke. Edits can mutate the same note in place.
const searchText = new WeakMap<LichenNoteWithContent, SearchText>()

function textFor(note: LichenNoteWithContent): SearchText {
  const source = note.content
  const cached = searchText.get(note)
  if (cached && cached.source === source) return cached

  const parsed = parseNoteContent(source)
  const text = {
    source,
    body: parsed.body,
    categories: parsed.categories.join(' ').toLowerCase(),
    draft: parsed.status === 'draft',
  }
  searchText.set(note, text)
  return text
}

function searchableText(note: LichenNoteWithContent) {
  if (note.status === 'deleted' || isBranchSlug(note.slug)) return
  const text = textFor(note)
  return text.draft ? undefined : text
}

export function isSearchableNote(note: LichenNoteWithContent): boolean {
  return !!searchableText(note)
}

export function searchWikiNotes(
  notes: LichenNoteWithContent[],
  query: string,
  limit = 20,
): SearchResult[] {
  const terms = query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
  if (terms.length === 0) return []

  const matches: Array<{ note: LichenNoteWithContent; score: number; body: string }> = []

  for (const note of notes) {
    const text = searchableText(note)
    if (!text) continue

    const bodyLower = text.lowerBody ??= text.body.toLowerCase()
    const titleLower = note.title.toLowerCase()
    const slugLower = note.slug.toLowerCase()

    let score = 0
    for (const term of terms) {
      if (slugLower === term) score += 100
      if (titleLower.includes(term)) score += 50
      if (slugLower.includes(term)) score += 30
      if (text.categories.includes(term)) score += 20
      if (bodyLower.includes(term)) score += 10
    }

    if (score > 0) matches.push({ note, score, body: text.body })
  }

  return matches
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ note, score, body }) => ({ note, score, snippet: extractSnippet(body, terms[0]) }))
}

function extractSnippet(body: string, term: string): string {
  const idx = body.toLowerCase().indexOf(term)
  if (idx === -1) {
    return body.slice(0, 120).trim() + (body.length > 120 ? '…' : '')
  }
  const start = Math.max(0, idx - 40)
  const end = Math.min(body.length, idx + term.length + 80)
  const prefix = start > 0 ? '…' : ''
  const suffix = end < body.length ? '…' : ''
  return prefix + body.slice(start, end).replace(/\s+/g, ' ').trim() + suffix
}
