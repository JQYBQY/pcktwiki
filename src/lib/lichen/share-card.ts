import { extractFirstFullImageUrl } from './note-images'
import { stripFrontmatter } from './frontmatter'

export function cardSegment(value: string) {
  return /^[a-z0-9][a-z0-9._~-]{0,119}$/i.test(value) && !value.endsWith('.')
}

export function previewImage(content: string, did: string) {
  const image = extractFirstFullImageUrl(content) ?? ''
  const blob = /^blob:([a-z0-9]{20,120})$/i.exec(image)
  if (blob) return 'https://cdn.bsky.app/img/feed_fullsize/plain/' + did + '/' + blob[1] + '@jpeg'
  if (/^https:\/\/cdn\.bsky\.app\/img\/[a-z_]+\/plain\//i.test(image)) return image
  return null
}

export function excerpt(content: string) {
  return stripFrontmatter(content)
    .replace(/\x60\x60\x60[\s\S]*?\x60\x60\x60|!\[[^\]]*\]\([^)]*\)|<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/\[\[(?:[^\]|]*\|)?([^\]]+)\]\]/g, '$1')
    .replace(/[#*_\x60>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 200)
}

function escape(value: string) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}

export function socialShell(shell: string, info: {
  title: string; description: string; image?: string | null; url: string; handle: string
}) {
  const title = escape(info.title.slice(0, 160))
  const description = escape(info.description.slice(0, 220))
  const url = escape(info.url)
  const author = escape('@' + info.handle)
  // Use callbacks so a title containing replacement patterns stays literal.
  return shell
    .replace(/<title>[^<]*<\/title>/, () => '<title>' + title + '</title>')
    .replace(/(<meta property="og:title" content=")[^"]*/, (_, prefix) => prefix + title)
    .replace(/(<meta (?:name|property)="(?:og:)?description" content=")[^"]*/g, (_, prefix) => prefix + description)
    .replace(/(<meta property="og:image" content=")[^"]*/, (match, prefix) => info.image ? prefix + escape(info.image) : match)
    .replace('</head>', () => '<link rel="canonical" href="' + url + '"><meta property="og:url" content="' + url +
      '"><meta property="og:site_name" content="pckt.wiki"><meta name="author" content="' + author + '"></head>')
}
