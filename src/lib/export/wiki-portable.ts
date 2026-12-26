import { createZim, type ZimFile } from '@pocket-app/wiki/zim-writer'
import { assetUrl } from '@/lib/base-url'
import { downloadBlob } from '@/lib/export/download'
import { createContentUrlRewriter, packWikiMedia } from '@/lib/export/wiki-bundle-media'
import { buildStaticWikiSite } from '@/lib/export/wiki-static-site'
import { parseNoteContent } from '@/lib/lichen/content-meta'
import { joinFrontmatter, splitFrontmatter } from '@/lib/lichen/frontmatter'
import { orderNotesForSidebar } from '@/lib/lichen/sidebar-order'
import { parseWikilinkTarget, slugifyHeading } from '@/lib/lichen/wikilinks'
import type { LichenNoteWithContent, LichenWikiRecord } from '@/types/lichen'

function safeFilename(value: string): string {
  const safe = value.normalize('NFC').replace(/[\u0000-\u001f<>:"/\\|?*#^[\]]/g, '-').replace(/^[. ]+|[. ]+$/g, '')
  const stem = Array.from(safe).slice(0, 96).join('') || 'page'
  return /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(stem) ? `_${stem}` : stem
}

function claimPath(value: string, occupied: Set<string>) {
  const base = safeFilename(value)
  let name = base
  for (let count = 2; occupied.has(name.toLowerCase()); count++) name = `${base}-${count}`
  occupied.add(name.toLowerCase())
  return name
}

function label(value: string) {
  return value.replace(/[\[\]|\r\n]/g, ' ').trim()
}

export function buildObsidianVault(
  wiki: LichenWikiRecord,
  notes: LichenNoteWithContent[],
  media: Awaited<ReturnType<typeof packWikiMedia>>,
): Record<string, Uint8Array> {
  const encode = new TextEncoder()
  const files: Record<string, Uint8Array> = Object.create(null)
  const paths = new Map<string, string>()
  const occupied = new Set<string>()
  const categories = new Map<string, { title: string; notes: Map<string, LichenNoteWithContent> }>()
  for (const note of notes) {
    if (!paths.has(note.slug)) paths.set(note.slug, `Pages/${claimPath(note.slug, occupied)}`)
    for (const category of parseNoteContent(note.content).categories) {
      const key = category.toLocaleLowerCase()
      const group = categories.get(key) ?? { title: category, notes: new Map<string, LichenNoteWithContent>() }
      if (!group.notes.has(note.slug)) group.notes.set(note.slug, note)
      categories.set(key, group)
    }
  }
  const categoryPaths = new Set<string>()
  const categoryIndex = new Map([...categories].map(([key, group]) =>
    [key, `Categories/${claimPath(slugifyHeading(group.title) || group.title, categoryPaths)}`],
  ))
  const noteLink = (note: LichenNoteWithContent) => `[[${paths.get(note.slug)}|${label(note.title) || note.slug}]]`
  const mediaPaths = new Map([...media.urlMap].map(([url, path]) =>
    [url, `../Attachments/${encodeURIComponent(path.slice('media/'.length))}`],
  ))
  const rewriteUrls = createContentUrlRewriter(mediaPaths)
  const exported = new Set<string>()
  for (const note of notes) {
    if (exported.has(note.slug)) continue
    exported.add(note.slug)
    const { raw, body } = splitFrontmatter(note.content)
    const parsed = parseNoteContent(note.content)
    const metadata = [raw, `wiki_slug: ${JSON.stringify(note.slug)}`].filter(Boolean)
    if (!/^aliases\s*:/m.test(raw ?? '')) metadata.push(`aliases: [${JSON.stringify(note.title)}]`)
    if (note.createdAt && !/^createdAt\s*:/m.test(raw ?? '')) metadata.push(`createdAt: ${JSON.stringify(note.createdAt)}`)
    let markdown = rewriteUrls(body).replace(
      /(```[^\n]*\n[\s\S]*?\n```|~~~[^\n]*\n[\s\S]*?\n~~~|`[^`\n]*`)|\[\[([^\]\n]+)\]\]|\{\{embed:([^}\n]+)\}\}/g,
      (match, code: string | undefined, link: string | undefined, embed: string | undefined) => {
        if (code) return code
        if (embed) {
          const target = paths.get(embed.trim())
          return target ? `![[${target}]]` : match
        }
        const category = /^category:([^|#]+)/i.exec(link ?? '')
        if (category) {
          const name = category[1].trim()
          const target = categoryIndex.get(name.toLocaleLowerCase())
          return target ? `[[${target}|${label(name)}]]` : match
        }
        const target = parseWikilinkTarget(link ?? '')
        if (!target || target.ownerHandle || target.wikiSlug) return match
        const path = paths.get(target.noteSlug) ?? paths.get(slugifyHeading(target.noteSlug))
        const anchor = target.section ? `#${label(target.section)}` : ''
        return path || (!target.noteSlug && anchor)
          ? `[[${path ?? ''}${anchor}|${label(target.label)}]]` : match
      },
    )
    if (parsed.redirect && paths.has(parsed.redirect)) {
      markdown = `Redirects to [[${paths.get(parsed.redirect)}]].\n\n${markdown}`
    }
    files[`${paths.get(note.slug)}.md`] = encode.encode(joinFrontmatter(
      metadata.join('\n'),
      `# ${note.title.replace(/[\r\n]+/g, ' ')}\n\n${markdown.trim()}\n`,
    ))
  }
  for (const [path, data] of Object.entries(media.files)) {
    files[`Attachments/${path.slice('media/'.length)}`] = data
  }
  const categoryLinks: string[] = []
  for (const [key, category] of [...categories].sort((a, b) => a[1].title.localeCompare(b[1].title))) {
    const path = categoryIndex.get(key)!
    categoryLinks.push(`- [[${path}|${label(category.title)}]]`)
    const links = [...category.notes.values()]
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((note) => `- ${noteLink(note)}`)
    files[`${path}.md`] = encode.encode(`# ${category.title}\n\n[[Start Here]]\n\n${links.join('\n')}\n`)
  }
  const ordered = orderNotesForSidebar(notes, wiki.sidebarOrder)
  const all = new Map([...ordered, ...notes].map((note) => [note.slug, note]))
  const home = all.get(wiki.homeSlug || 'home')
  const blocks = [`# ${wiki.name}`, wiki.description, home ? `Open ${noteLink(home)}.` : '']
  if (categoryLinks.length) blocks.push(`## Categories\n\n${categoryLinks.join('\n')}`)
  blocks.push(`## All pages\n\n${[...all.values()].map((note) => `- ${noteLink(note)}`).join('\n')}`)
  files['Start Here.md'] = encode.encode(`${blocks.filter(Boolean).join('\n\n')}\n`)
  return files
}

export async function downloadObsidianVault(wiki: LichenWikiRecord, notes: LichenNoteWithContent[]) {
  const [{ zipSync }, media] = await Promise.all([import('fflate'), packWikiMedia(wiki, notes)])
  const bytes = zipSync(buildObsidianVault(wiki, notes, media))
  downloadBlob(new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/zip' }), `${safeFilename(wiki.slug)}.obsidian.zip`)
}

const MIME: Record<string, string> = {
  html: 'text/html', css: 'text/css', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  png: 'image/png', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml',
  woff2: 'font/woff2', txt: 'text/plain',
}
const ZIM_LANGUAGES: Record<string, string> = {
  en: 'eng', es: 'spa', fr: 'fra', de: 'deu', it: 'ita', ja: 'jpn', ko: 'kor',
  zh: 'zho', pt: 'por', ru: 'rus', ar: 'ara', nl: 'nld', pl: 'pol', uk: 'ukr',
}

export async function downloadZimWiki(wiki: LichenWikiRecord, notes: LichenNoteWithContent[], ownerHandle: string) {
  const [{ files }, icon] = await Promise.all([
    buildStaticWikiSite(wiki, notes, { ownerHandle }),
    fetch(assetUrl('favicon-32x32.png')).then(async (response) =>
      response.ok ? new Uint8Array(await response.arrayBuffer()) : null).catch(() => null),
  ])
  const titles = new Map(notes.map((note) => [note.slug === 'home' ? 'index.html' : `${note.slug}.html`, note.title]))
  const archiveFiles: ZimFile[] = Object.entries(files)
    .filter(([path]) => path !== 'README.txt')
    .map(([path, data]) => ({
      path, data, title: titles.get(path),
      mimeType: MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream',
    }))
  const lang = wiki.language.toLowerCase().split('-')[0]
  const home = wiki.homeSlug && wiki.homeSlug !== 'home' ? `${wiki.homeSlug}.html` : 'index.html'
  const zim = createZim(archiveFiles, {
    name: wiki.slug,
    title: wiki.name,
    description: wiki.description || wiki.name,
    language: ZIM_LANGUAGES[lang] ?? (/^[a-z]{3}$/.test(lang) ? lang : 'mul'),
    creator: ownerHandle,
    publisher: 'pckt.wiki',
    date: new Date().toISOString().slice(0, 10),
  }, files[home] ? home : 'index.html', icon ? { pixels: 32, png: icon } : undefined)
  downloadBlob(zim, `${safeFilename(wiki.slug)}.zim`)
}
