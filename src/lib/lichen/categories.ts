import type { LichenNoteWithContent } from '@/types/lichen'
import { categorySlug, parseNoteCategories } from '@/lib/lichen/content-meta'

export interface WikiCategory {
  name: string
  slug: string
  count: number
}

export function computeWikiCategories(notes: LichenNoteWithContent[]): WikiCategory[] {
  const counts = new Map<string, number>()

  for (const note of notes) {
    const { categories, frontmatter } = parseNoteCategories(note.content)
    if (frontmatter.status === 'draft') continue
    for (const name of categories) {
      counts.set(name, (counts.get(name) ?? 0) + 1)
    }
  }

  return [...counts.entries()]
    .map(([name, count]) => ({ name, slug: categorySlug(name), count }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

/** Group once when exporting every category. A note can spell the same slug several ways. */
export function groupNotesByCategory(notes: LichenNoteWithContent[]) {
  const groups = new Map<string, LichenNoteWithContent[]>()
  for (const note of notes) {
    const parsed = parseNoteCategories(note.content)
    if (parsed.frontmatter.status === 'draft') continue
    for (const slug of new Set([...parsed.categories].map(categorySlug))) {
      const group = groups.get(slug)
      if (group) group.push(note)
      else groups.set(slug, [note])
    }
  }
  return groups
}

export function getNotesInCategory(
  notes: LichenNoteWithContent[],
  categorySlugValue: string,
): LichenNoteWithContent[] {
  return notes.filter((note) => {
    const parsed = parseNoteCategories(note.content)
    if (parsed.frontmatter.status === 'draft') return false
    return [...parsed.categories].some((name) => categorySlug(name) === categorySlugValue)
  })
}

export function findCategoryBySlug(
  categories: WikiCategory[],
  slug: string,
): WikiCategory | undefined {
  return categories.find((cat) => cat.slug === slug)
}
