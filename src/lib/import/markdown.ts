import { parseNoteMarkdown } from '@/lib/export/bundle-frontmatter'
import type { WikiBundleData, WikiBundleNote } from '@/lib/export/wiki-bundle'
import { joinFrontmatter, splitFrontmatter } from '@/lib/lichen/frontmatter'
import { slugifyHeading } from '@/lib/lichen/wikilinks'

export function readMarkdownNote(source: string, filename: string) {
  const normalized = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const { raw, body } = splitFrontmatter(normalized)
  const originalSlug = /^wiki_slug:[ \t]*(.+)$/m.exec(raw ?? '')?.[1]
  const scalarSlug = originalSlug?.replace(/^["']|["']$/g, '')
  const heading = /^\s*#\s+([^\r\n]+)\s*(?:\n|$)/.exec(body)?.[1]?.trim()
  const fallback = filename.split('/').at(-1)?.replace(/\.(?:md|markdown)$/i, '').replace(/[-_]+/g, ' ').trim()
  const parsed = parseNoteMarkdown(normalized)
  const title = parsed.title || heading || fallback || 'Imported page'
  const slug = scalarSlug && /^[\w:-]+$/u.test(scalarSlug) ? scalarSlug
    : slugifyHeading(parsed.slug ?? title) || 'imported-page'
  const content = splitFrontmatter(parsed.content)
  const userMetadata = content.raw?.replace(/^wiki_slug:[^\n]*(?:\n|$)/m, '') ?? null
  const text = heading === title ? content.body.replace(/^\s*#\s+[^\r\n]+\n?/, '').trimStart() : content.body
  return { ...parsed, title, slug, content: joinFrontmatter(userMetadata, text) }
}

function safePath(path: string): boolean {
  return path.split('/').every((segment) => segment && !segment.startsWith('.') && !/[\\\u0000]/.test(segment))
}

export function parseMarkdownVault(
  entries: Record<string, Uint8Array>,
  name: string,
): WikiBundleData {
  const utf8 = new TextDecoder()
  const paths = Object.keys(entries).filter(safePath)
  const portable = paths.some((path) => path.endsWith('Start Here.md')) &&
    paths.some((path) => /(?:^|\/)Pages\/[^/]+\.md$/i.test(path) && /^wiki_slug:/m.test(utf8.decode(entries[path])))
  const candidates = paths.filter((path) => /\.(?:md|markdown)$/i.test(path) &&
    (!portable || /(?:^|\/)Pages\/[^/]+\.md$/i.test(path)))
  const used = new Set<string>()
  const nextSuffix = new Map<string, number>()
  const notes: Array<WikiBundleNote & { path: string }> = []
  const keys = new Map<string, string | null>()

  function register(label: string, slug: string) {
    const key = label.toLowerCase()
    keys.set(key, keys.has(key) && keys.get(key) !== slug ? null : slug)
  }

  for (const path of candidates) {
    const note = readMarkdownNote(utf8.decode(entries[path]), path)
    let slug = note.slug
    if (used.has(slug)) {
      let suffix = nextSuffix.get(note.slug) ?? 2
      while (used.has(slug)) slug = `${note.slug}-${suffix++}`
      nextSuffix.set(note.slug, suffix)
    }
    used.add(slug)
    notes.push({ ...note, path, slug })
    const withoutExtension = path.replace(/\.(?:md|markdown)$/i, '')
    register(withoutExtension, slug)
    register(withoutExtension.split('/').at(-1)!, slug)
    register(note.title, slug)
  }

  const mediaFiles: Record<string, Uint8Array> = {}
  const media = new Map<string, string>()
  const mediaNames = new Map<string, string | null>()
  for (const path of paths) {
    const image = /\.((?:jpe?g|png|webp|gif|svg))$/i.exec(path)
    if (!image) continue
    const mediaPath = `media/image-${media.size + 1}.${image[1].toLowerCase()}`
    media.set(path, mediaPath)
    const filename = path.split('/').at(-1)!.toLowerCase()
    mediaNames.set(filename, mediaNames.has(filename) ? null : mediaPath)
    mediaFiles[mediaPath] = entries[path]
  }

  function resolvePath(filePath: string, relative: string): string {
    try {
      const decoded = decodeURIComponent(relative).replace(/^<|>$/g, '')
      const url = new URL(decoded, `https://vault.invalid/${filePath.split('/').map(encodeURIComponent).join('/')}`)
      return url.origin === 'https://vault.invalid' ? decodeURIComponent(url.pathname.slice(1)) : ''
    } catch {
      return ''
    }
  }

  const pages = notes.map(({ path, ...note }) => ({
    ...note,
    content: note.content.replace(
      /(```[^\n]*\n[\s\S]*?\n```|~~~[^\n]*\n[\s\S]*?\n~~~|`[^`\n]*`)|(!?)\[\[([^|\]#]+)(#[^|\]]+)?(?:\|([^\]]+))?\]\]|(!?)\[([^\]\n]*)\]\(([^)\n]+)\)/g,
      (match, code: string | undefined, embed: string | undefined, wikiLink: string | undefined,
        anchor: string | undefined, wikiLabel: string | undefined, image: string | undefined,
        markdownLabel: string | undefined, markdownTarget: string | undefined) => {
        if (code) return code
        if (wikiLink) {
          const asset = media.get(resolvePath(path, wikiLink)) ?? media.get(wikiLink) ??
            mediaNames.get(wikiLink.split('/').at(-1)!.toLowerCase())
          if (embed && asset) return `![${wikiLabel || ''}](${asset})`
          if (portable && wikiLink.startsWith('Categories/')) return `[[Category:${wikiLabel || wikiLink.slice(11)}]]`
          const key = wikiLink.replace(/\.(?:md|markdown)$/i, '')
          const slug = keys.get(key.toLowerCase()) ?? keys.get(key.split('/').at(-1)!.toLowerCase())
          if (!slug) return match
          return embed ? `{{embed:${slug}}}` : `[[${slug}${anchor || ''}|${wikiLabel || key.split('/').at(-1)}]]`
        }
        if (!markdownTarget) return match
        const target = resolvePath(path, markdownTarget)
        const asset = media.get(target)
        if (image && asset) return `![${markdownLabel}](${asset})`
        const key = target.replace(/\.(?:md|markdown)$/i, '').toLowerCase()
        const slug = !image && keys.get(key)
        const fragment = markdownTarget.includes('#') ? `#${markdownTarget.split('#').at(-1)}` : ''
        return slug ? `[[${slug}${fragment}|${markdownLabel || slug}]]` : match
      },
    ),
  }))
  if (!pages.length) throw new Error('This ZIP contains no Markdown pages.')
  return {
    manifest: {
      version: 3, exportedAt: new Date().toISOString(), noteCount: pages.length,
      wiki: { name, slug: slugifyHeading(name) || 'imported-wiki', language: 'en', visibility: 'public' },
      includesMedia: media.size > 0,
    },
    notes: pages,
    mediaFiles,
  }
}
