import { isSearchableNote } from './search'
import { isCanonUnlocked } from './map-fog'
import { isTalkSlug, parseNoteCategories } from './content-meta'
import type { LichenNoteWithContent } from '@/types/lichen'

export function canShareArticle(note: LichenNoteWithContent) {
  if (note.damagedRevisions || !isSearchableNote(note) || isTalkSlug(note.slug)) return false
  const { frontmatter, redirect } = parseNoteCategories(note.content)
  return isCanonUnlocked(frontmatter) && (!frontmatter.canon || frontmatter.canon === 'main')
    && !redirect
}
