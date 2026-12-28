import { unzipSync } from 'fflate'
import { parseNoteMarkdown } from '@/lib/export/bundle-frontmatter'
import type { BundleMediaRef, WikiBundleChrome } from '@/lib/export/wiki-bundle-media'
import type { WikiBundleManifest } from '@/lib/export/wiki-bundle'
import type { LichenRevisionRecord } from '@/types/lichen'

const MB = 1024 * 1024

function checkHistory(history: LichenRevisionRecord[]): number {
  if (!Array.isArray(history) || !history.length) throw new Error('An edit history is empty or unreadable.')
  const parents = new Map<string, string | undefined>()
  for (const revision of history) {
    if (!revision || typeof revision.uri !== 'string' || !revision.uri || parents.has(revision.uri) ||
        typeof revision.noteRef !== 'string' || !revision.noteRef || revision.noteRef !== history[0].noteRef ||
        typeof revision.createdAt !== 'string' || !Number.isFinite(Date.parse(revision.createdAt)) ||
        typeof revision.diff !== 'string' || typeof revision.diffFormat !== 'string') {
      throw new Error('An edit history contains duplicate or malformed revisions.')
    }
    parents.set(revision.uri, revision.parentRevision)
  }
  const checked = new Set<string>()
  for (const revision of history) {
    let id: string | undefined = revision.uri
    const chain = new Set<string>()
    while (id && !checked.has(id)) {
      if (!parents.has(id)) throw new Error('An edit history refers to a missing earlier revision.')
      if (chain.has(id)) throw new Error('A revision refers back to itself.')
      chain.add(id)
      id = parents.get(id)
    }
    for (const key of chain) checked.add(key)
  }
  return history.length
}

/** Check only the archive structure and references. Never render HTML, fetch media or publish. */
export async function verifyBackup(file: Blob) {
  if (file.size > 128 * MB) throw new Error('This ZIP exceeds the 128 MiB browser verification limit.')
  const entries = new Set<string>()
  let bytes = 0
  let media = 0
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()), {
    filter({ name, size, originalSize }) {
      if (entries.size >= 50000 || name.length > 1024 || entries.has(name) ||
          name.startsWith('/') || name.includes('\\') || name.split('/').includes('..')) {
        throw new Error('The ZIP contains duplicate, unsafe or excessive file paths.')
      }
      entries.add(name)
      if (name.startsWith('media/') && !name.endsWith('/')) media++
      if (name !== 'manifest.json' && name !== 'wiki.json' &&
          !/^notes\/.+\.md$|^revisions\/.+\.json$/.test(name)) return false
      // Stored ZIP entries use their compressed length. Bound both sizes before inflation.
      bytes += Math.max(size, originalSize)
      if (!Number.isSafeInteger(bytes) || bytes > 48 * MB) {
        throw new Error('This backup exceeds the 48 MiB text verification limit.')
      }
      return true
    },
  })
  const decode = new TextDecoder('utf-8', { fatal: true })
  if (!files['manifest.json']) throw new Error('Select a pckt.wiki backup with a manifest.')
  const manifest: WikiBundleManifest = JSON.parse(decode.decode(files['manifest.json']))
  if (![1, 2, 3].includes(manifest?.version) || typeof manifest.wiki?.name !== 'string' ||
      !Number.isInteger(manifest.noteCount)) throw new Error('Unknown backup format.')
  if (manifest.includesChrome && !files['wiki.json']) throw new Error('Wiki settings are missing.')
  function checkImage(ref?: BundleMediaRef | null) {
    if (ref != null && (!ref.path?.startsWith('media/') || !entries.has(ref.path))) {
      throw new Error('A navigation image is missing.')
    }
  }
  if (files['wiki.json']) {
    const chrome: WikiBundleChrome = JSON.parse(decode.decode(files['wiki.json']))
    checkImage(chrome.headerImage)
    for (const link of chrome.headerLinks ?? []) checkImage(link.image)
  }
  if ((manifest.includesMedia && !media) || (manifest.mediaCount != null && media !== manifest.mediaCount)) {
    throw new Error('The media count does not match the backup.')
  }
  if (manifest.includesStaticSite && !entries.has('site/index.html')) throw new Error('The static homepage is missing.')
  let count = 0
  let revisions = 0
  for (const [name, data] of Object.entries(files)) {
    if (name.startsWith('notes/')) {
      const slug = name.slice('notes/'.length, -3)
      const note = parseNoteMarkdown(decode.decode(data))
      if (note.slug && note.slug !== slug) throw new Error('A page address disagrees with its filename.')
      for (const link of note.subheaderLinks ?? []) checkImage(link.image)
      count++
    } else if (name.startsWith('revisions/')) {
      const slug = name.slice('revisions/'.length, -5)
      if (!files[`notes/${slug}.md`]) throw new Error('A history has no corresponding page.')
      revisions += checkHistory(JSON.parse(decode.decode(data)))
    }
  }
  if (count !== manifest.noteCount) throw new Error('The page count does not match the backup.')
  if (manifest.revisionCount != null && revisions !== manifest.revisionCount) {
    throw new Error('The revision count does not match the backup.')
  }
  return { name: manifest.wiki.name, count, revisions, media, countedHistory: manifest.revisionCount != null }
}
