import { posix } from 'node:path'
import { digest, safeRepoPath } from './plan.mjs'

const blobPath = /^(?:https:\/\/lichen\.wiki)?(\/blob\/did:[a-z]+:[a-z0-9._:%-]+\/[a-z0-9]+)$/i
const types = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'],
  ['.gif', 'image/gif'], ['.webp', 'image/webp'],
])
const maxBytes = 2 * 1024 * 1024
const inlineImage = /(```[^\n]*\n[\s\S]*?\n```|~~~[^\n]*\n[\s\S]*?\n~~~|`[^`\n]*`)|(!\[[^\]\n]*\]\()(<[^>\n]+>|[^\s)]+)/g

async function mapImages(markdown, transform) {
  const parts = []
  let index = 0
  for (const match of markdown.matchAll(inlineImage)) {
    const [, code, start, target] = match
    if (code) continue
    parts.push(markdown.slice(index, match.index))
    const replacement = await transform(target.replace(/^<|>$/g, ''))
    parts.push(start + (replacement ?? target))
    index = match.index + match[0].length
  }
  return parts.join('') + markdown.slice(index)
}

function relativeUrl(path, file) {
  return posix.relative(posix.dirname(path), file).split('/').map(encodeURIComponent).join('/')
}

function assetPath(page, url) {
  if (/^(?:[a-z][\w+.-]*:|\/|#)/i.test(url)) return null
  let path
  try { path = posix.normalize(posix.join(posix.dirname(page), decodeURIComponent(url))) } catch { return null }
  return safeRepoPath(path) ? path : null
}

async function downloadBlob(path) {
  const response = await fetch(`https://lichen.wiki${path}`, { redirect: 'error', signal: AbortSignal.timeout(10_000) })
  const type = response.headers.get('content-type')?.split(';')[0]
  const extension = [...types].find(([, mime]) => mime === type)?.[0]
  if (!response.ok || !extension || !response.body) throw new Error('Could not read an image from Lichen.')
  const data = []
  let size = 0
  const reader = response.body.getReader()
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      size += value.length
      if (size > maxBytes) throw new Error('A Lichen attachment exceeds the 2 MB sync limit.')
      data.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
  return { data: Buffer.concat(data), extension }
}

export function createMediaSync(previous, git, adapter) {
  const existing = new Map((previous.pages ?? []).map((page) => [page.noteUri, page]))
  const reads = new Map()
  const downloads = new Map()
  const uploads = new Map()
  const exports = new Map()
  const mediaByPage = new Map()

  function read(file) {
    const data = exports.get(file) ?? reads.get(file) ?? adapter.readBlob(git.assets.get(file).oid)
    reads.set(file, data)
    return data
  }

  async function exportImage(url) {
    const { data, extension } = await downloadBlob(url)
    const hash = digest(data)
    const file = `attachments/${hash}${extension}`
    if (git.reserved.has(file) || (git.assets.has(file) && digest(await read(file)) !== hash)) {
      throw new Error(`An existing file conflicts with Lichen attachment ${file}.`)
    }
    if (!git.assets.has(file)) exports.set(file, data)
    return { file, hash, url }
  }

  async function normalizeNote(note, path) {
    if (note.deleted) return note
    const known = new Map((existing.get(note.uri)?.media ?? []).map((entry) => [entry.url, entry]))
    const media = []
    const content = await mapImages(note.content, async (url) => {
      const canonical = blobPath.exec(url)?.[1]
      if (!canonical) return
      if (!known.has(canonical) && !downloads.has(canonical)) downloads.set(canonical, exportImage(canonical))
      const item = known.get(canonical) ?? await downloads.get(canonical)
      media.push(item)
      return relativeUrl(path, item.file)
    })
    mediaByPage.set(note.uri, media)
    return { ...note, content }
  }

  async function prepare(page, upload) {
    const known = new Map((mediaByPage.get(page.noteUri) ?? []).map((entry) => [entry.file, entry]))
    const media = []
    if (page.text === null) return { media, wikiText: null, blobs: [] }
    const wikiText = await mapImages(page.text, async (url) => {
      const file = assetPath(page.path, url)
      if (!file) return
      const type = types.get(posix.extname(file).toLowerCase())
      if (!type) return
      const item = known.get(file)
      if (!git.assets.has(file) && !exports.has(file)) {
        if (!item) return
        if (git.reserved.has(file)) throw new Error(`An existing entry conflicts with Lichen attachment ${file}.`)
        const { data } = await downloadBlob(item.url)
        if (digest(data) !== item.hash) throw new Error(`Lichen attachment changed at ${file}.`)
        exports.set(file, data)
      }
      if ((git.assets.get(file)?.size ?? 0) > maxBytes) throw new Error(`Attachment exceeds 2 MB: ${file}`)
      const data = await read(file)
      const hash = digest(data)
      if (item?.hash === hash) {
        media.push(item)
        return item.url
      }
      let uploaded = uploads.get(hash)
      if (!uploaded) {
        uploaded = await upload(data, type)
        uploads.set(hash, uploaded)
      }
      media.push({ ...uploaded, file, hash })
      return uploaded.url
    })
    const blobs = [...new Map(media.filter((item) => item.blob).map((item) => [item.url, item.blob])).values()]
    return { media, wikiText, blobs }
  }

  return { normalizeNote, prepare, exports }
}
