import DiffMatchPatch from 'diff-match-patch'
import { createHash } from 'node:crypto'

const differ = new DiffMatchPatch()
export const digest = (value) => value === null ? null : createHash('sha256').update(value).digest('hex')

function edits(base, value) {
  let index = 0
  const changes = []
  let change
  for (const [kind, text] of differ.diff_main(base, value)) {
    if (kind === 0) {
      if (change) changes.push(change)
      change = undefined
      index += text.length
      continue
    }
    change ??= { start: index, end: index, text: '' }
    if (kind === -1) {
      index += text.length
      change.end = index
    } else change.text += text
  }
  if (change) changes.push(change)
  return changes
}

/** Merge changes against the same base. Null is a deleted file. */
export function mergeText(base, git, wiki) {
  if (git === wiki || wiki === base) return { text: git }
  if (git === base) return { text: wiki }
  if (base === null) return { conflict: 'Both sides created different content' }
  if (git === null || wiki === null) return { conflict: 'One side edited a page the other deleted' }

  const changes = [...edits(base, git), ...edits(base, wiki)]
    .sort((a, b) => a.start - b.start || a.end - b.end)
  let position = 0
  let result = ''
  let previous
  for (const change of changes) {
    if (previous && change.start === previous.start && change.end === previous.end && change.text === previous.text) continue
    if (change.start < position || (previous && change.start === previous.start)) {
      return { conflict: 'Git and the wiki edited the same text' }
    }
    result += base.slice(position, change.start) + change.text
    position = change.end
    previous = change
  }
  return { text: result + base.slice(position) }
}

export function safeRepoPath(path) {
  return typeof path === 'string' && path.length <= 512 && path.split('/').every((part) =>
    part && !part.startsWith('.') && !/[\u0000-\u001f\\]/.test(part))
}

function slugForPath(path) {
  return path.split('/').at(-1).replace(/\.md$/i, '').toLowerCase()
    .replace(/[^a-z0-9_:]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100)
}

function pathForNote(slug) {
  return `${slug.replace(/[^\w.-]/g, '-').replace(/^\.+/, '') || 'note'}.md`
}

export function planSync(previous, git, wiki) {
  const notes = new Map(wiki.map((note) => [note.uri, note]))
  const bySlug = new Map(wiki.filter((note) => !note.deleted).map((note) => [note.slug, note]))
  const claimedPaths = new Set()
  const claimedNotes = new Set()
  const claimedSlugs = new Set()
  const conflicts = []
  const pages = []

  function queue(path, note, base, oldPath = path) {
    const slug = note?.slug ?? slugForPath(path)
    if (!slug || claimedPaths.has(path) || (note && claimedNotes.has(note.uri)) || claimedSlugs.has(slug)) {
      conflicts.push({ path, reason: 'A filename or wiki slug maps to more than one page' })
      return
    }
    claimedPaths.add(path)
    claimedSlugs.add(slug)
    if (note) claimedNotes.add(note.uri)
    const gitText = git.files.get(path) ?? null
    const wikiText = note?.deleted ? null : note?.content ?? null
    const merged = mergeText(base, gitText, wikiText)
    if (merged.conflict) {
      conflicts.push({ path, reason: merged.conflict })
      return
    }
    pages.push({
      path, oldPath, slug, text: merged.text, hash: digest(merged.text),
      noteUri: note?.uri ?? null, head: note?.head ?? null,
      title: note?.title ?? path.split('/').at(-1).replace(/\.md$/i, '').replace(/[-_]+/g, ' '),
      gitWrite: gitText !== merged.text,
      wikiWrite: wikiText !== merged.text,
      wikiText: note?.rawContent ?? wikiText,
    })
  }

  for (const saved of previous.pages ?? []) {
    const path = git.renames.get(saved.path) ?? saved.path
    const current = saved.noteUri ? notes.get(saved.noteUri) : bySlug.get(saved.slug)
    if (saved.noteUri && !current) {
      conflicts.push({ path, reason: 'The wiki index no longer lists this note or its deletion' })
      continue
    }
    queue(path, current, saved.text, saved.path)
  }
  for (const path of git.files.keys()) {
    if (claimedPaths.has(path)) continue
    queue(path, bySlug.get(slugForPath(path)), null)
  }
  for (const note of wiki) {
    if (!note.deleted && !claimedNotes.has(note.uri)) queue(pathForNote(note.slug), note, null)
  }
  return { pages, conflicts }
}
