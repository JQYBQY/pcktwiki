import type { LichenNoteWithContent, StandardSiteDocument } from '@/types/lichen'
import { uniqueSlug } from '@/lib/atproto/lichen'
import { parseFrontmatter } from '@/lib/lichen/frontmatter'

export function blogPathToSlug(path?: string): string | null {
  if (!path) return null
  const normalized = path.replace(/^\/+/, '').replace(/\/+$/, '')
  if (!normalized) return null
  return normalized
    .toLowerCase()
    .replace(/[^\w\s-/]/g, '')
    .replace(/[/\s_]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
}

export interface BlogStubSuggestion {
  post: StandardSiteDocument
  suggestedSlug: string
  existingNote?: LichenNoteWithContent
  linkedByBlogPath: boolean
}

function indexBlogNotes(notes: LichenNoteWithContent[]) {
  const bySlug = new Map<string, LichenNoteWithContent>()
  for (const note of notes) {
    if (!bySlug.has(note.slug)) bySlug.set(note.slug, note)
  }

  // Slugs take precedence. Only inspect frontmatter if a path needs a fallback.
  let paths: Map<string, LichenNoteWithContent> | undefined
  function byPath(path?: string) {
    if (!path) return
    if (!paths) {
      paths = new Map()
      for (const note of notes) {
        const { blogPath } = parseFrontmatter(note.content).frontmatter
        if (blogPath && !paths.has(blogPath)) paths.set(blogPath, note)
      }
    }
    return paths.get(path)
  }
  return { bySlug, byPath }
}

export function findBlogStubSuggestions(
  posts: StandardSiteDocument[],
  notes: LichenNoteWithContent[],
): BlogStubSuggestion[] {
  const suggestions: BlogStubSuggestion[] = []
  if (!posts.length) return suggestions
  const { bySlug, byPath } = indexBlogNotes(notes)

  for (const post of posts) {
    const suggestedSlug = blogPathToSlug(post.path) ?? uniqueSlug(post.title ?? 'post', bySlug)
    if (!bySlug.has(suggestedSlug) && !byPath(post.path)) {
      suggestions.push({
        post,
        suggestedSlug,
        linkedByBlogPath: false,
      })
    }
  }

  return suggestions
}

export function findBlogWikiLinks(
  posts: StandardSiteDocument[],
  notes: LichenNoteWithContent[],
): Map<string, LichenNoteWithContent> {
  const links = new Map<string, LichenNoteWithContent>()
  if (!posts.length || !notes.length) return links
  const { bySlug, byPath } = indexBlogNotes(notes)
  for (const post of posts) {
    const slug = blogPathToSlug(post.path)
    const note = (slug ? bySlug.get(slug) : undefined) ?? byPath(post.path)
    if (note) links.set(post.uri, note)
  }
  return links
}

export function defaultBlogStubContent(
  post: StandardSiteDocument,
  blogUrl?: string | null,
): string {
  const title = post.title ?? 'Blog post'
  const path = post.path ?? ''
  const description = post.description ?? ''
  const blogLine = blogUrl ? `\nRead on pckt.blog: ${blogUrl}` : ''

  return `---
blog-path: ${path}
categories:
  - Blog
---

# ${title}

${description ? `${description}\n\n` : ''}This article is linked to a pckt.blog post.${blogLine}

## Summary

Add your wiki articles about this post here. Link related articles with [[wikilinks]].`
}
