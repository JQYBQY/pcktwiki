import { parseNoteContent } from '@/lib/lichen/content-meta'
import { findMarkdownImages } from '@/lib/editor/image-align'

const HTML_IMAGE_RE = /<img[^>]+src=["']([^"']+)["']/i

/** Compact cards prefer a thumb companion. Full-size previews use the same first image. */
function firstImage(content: string, compact: boolean): string | null {
  const { body } = parseNoteContent(content)
  const [image] = findMarkdownImages(body, 0, body.length, 1)
  if (image) return compact && image.thumbUrl ? image.thumbUrl : image.url
  return body.match(HTML_IMAGE_RE)?.[1] ?? null
}

export function extractFirstImageUrl(content: string): string | null {
  return firstImage(content, true)
}

export function extractFirstFullImageUrl(content: string): string | null {
  return firstImage(content, false)
}
