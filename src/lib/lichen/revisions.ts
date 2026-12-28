import type { LichenNoteRecord, LichenNoteWithContent, LichenRevisionRecord } from '@/types/lichen'
import { normalizeLF, tryApplyDiff } from '@/lib/lichen/diff'

export interface NoteContentState {
  content: string
  latestRevisionUri: string | null
  title?: string
  status?: LichenRevisionRecord['status']
  /**
   * Revisions whose diff would not apply. Their edits are missing from
   * `content`, so it is not a faithful reconstruction — surface this rather
   * than presenting the result as intact.
   */
  damaged: LichenRevisionRecord[]
}

/** Written every Nth revision so a broken diff cannot invalidate the rest. */
export const SNAPSHOT_INTERVAL = 5

/**
 * Whether a note's next revision should carry a full-text snapshot, given how
 * many revisions it already has.
 */
export function shouldSnapshot(existingRevisionCount: number): boolean {
  return (existingRevisionCount + 1) % SNAPSHOT_INTERVAL === 0
}

export interface RevisionState {
  revision: LichenRevisionRecord
  content: string
}

export interface ReplayResult {
  /** Content after each revision that took part, in apply order. */
  states: RevisionState[]
  content: string
  latestRevisionUri: string | null
  damaged: LichenRevisionRecord[]
  title?: string
  status?: LichenRevisionRecord['status']
}

interface ReplayOptions {
  /** Stop once this revision has been applied. */
  stopAt?: string
  /** Skip revisions that do not chain onto the last applied one. */
  enforceParentChain?: boolean
  /** Only compute the current content, not every historical version. */
  headOnly?: boolean
}

/**
 * Replay an ordered revision chain into content.
 *
 * A diff that will not apply is recorded in `damaged` instead of being dropped
 * in silence: the edit is lost either way, but the caller can say so. Content
 * carries on from the last good state rather than aborting, so one bad link does
 * not blank the page.
 *
 * A revision carrying a `snapshot` re-anchors content to that exact text and
 * clears earlier damage — the live page matches the snapshot, so past apply
 * failures no longer mean the current text is incomplete. That also makes
 * "Keep this version" stick across reloads. Damage after the latest snapshot
 * still surfaces.
 */
function replayChain(
  ordered: LichenRevisionRecord[],
  options: ReplayOptions = {},
): ReplayResult {
  const states: RevisionState[] = []
  const damaged: LichenRevisionRecord[] = []
  let content = ''
  let latestRevisionUri: string | null = null
  let title: string | undefined
  let status: LichenRevisionRecord['status']

  let start = 0
  if (options.headOnly) {
    for (let index = ordered.length - 1; index > 0; index--) {
      if (typeof ordered[index].snapshot !== 'string') continue
      start = index
      break
    }
  }
  for (let index = 0; index < start; index++) {
    title = ordered[index].title ?? title
    status = ordered[index].status ?? status
  }
  for (let index = start; index < ordered.length; index++) {
    const revision = ordered[index]
    const parentMismatch = options.enforceParentChain &&
      revision.parentRevision &&
      latestRevisionUri &&
      revision.parentRevision !== latestRevisionUri
    if (typeof revision.snapshot === 'string') {
      content = normalizeLF(revision.snapshot)
      damaged.length = 0
    } else if (revision.diffFormat === 'full-text' && !parentMismatch) {
      content = normalizeLF(revision.diff)
      damaged.length = 0
    } else if (revision.diffFormat !== 'diff-match-patch' || parentMismatch) {
      damaged.push(revision)
      continue
    } else {
      const next = tryApplyDiff(content, revision.diff)
      if (next === null) damaged.push(revision)
      else content = normalizeLF(next)
    }

    title = revision.title ?? title
    status = revision.status ?? status
    if (!options.headOnly) states.push({ revision, content })
    latestRevisionUri = revision.uri
    if (options.stopAt && revision.uri === options.stopAt) break
  }

  return { states, content, latestRevisionUri, damaged, title, status }
}

/** Replay one note's revisions, reporting anything that would not apply. */
export function replayNote(
  noteRef: string,
  revisions: LichenRevisionRecord[],
  options: ReplayOptions = {},
): ReplayResult {
  const ordered = orderRevisions(revisions.filter((revision) => revision.noteRef === noteRef))
  return replayChain(ordered, options)
}

export function groupRevisionsByNote(revisions: readonly LichenRevisionRecord[]) {
  const byNote = new Map<string, LichenRevisionRecord[]>()
  for (const revision of revisions) {
    const history = byNote.get(revision.noteRef)
    if (history) history.push(revision)
    else byNote.set(revision.noteRef, [revision])
  }
  return byNote
}

export function buildNoteContents(revisions: LichenRevisionRecord[]): Map<string, NoteContentState> {
  const result = new Map<string, NoteContentState>()

  const byNote = new Map<string, LichenRevisionRecord | LichenRevisionRecord[]>()
  for (const revision of revisions) {
    const existing = byNote.get(revision.noteRef)
    if (Array.isArray(existing)) existing.push(revision)
    else byNote.set(revision.noteRef, existing ? [existing, revision] : revision)
  }
  for (const [noteRef, records] of byNote) {
    const only = Array.isArray(records) ? undefined : records
    if (only && (typeof only.snapshot === 'string' || only.diffFormat === 'full-text')) {
      result.set(noteRef, {
        content: normalizeLF(typeof only.snapshot === 'string' ? only.snapshot : only.diff),
        latestRevisionUri: only.uri, damaged: [], title: only.title, status: only.status,
      })
      continue
    }
    const ordered = Array.isArray(records) ? orderRevisions(records) : [records]
    const replay = replayChain(ordered, { enforceParentChain: true, headOnly: true })
    result.set(noteRef, {
      content: replay.content,
      latestRevisionUri: replay.latestRevisionUri,
      damaged: replay.damaged,
      title: replay.title,
      status: replay.status,
    })
  }

  return result
}

export function replayNoteHead(noteRef: string, revisions: LichenRevisionRecord[]): NoteContentState {
  const { content, latestRevisionUri, damaged, title, status } = replayNote(noteRef, revisions, {
    enforceParentChain: true,
    headOnly: true,
  })
  return { content, latestRevisionUri, damaged, title, status }
}

export function orderRevisions(revisions: LichenRevisionRecord[]): LichenRevisionRecord[] {
  const roots = revisions.filter((revision) => !revision.parentRevision)
  if (roots.length === 0) {
    return [...revisions].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  }

  const byUri = new Map(revisions.map((revision) => [revision.uri, revision]))
  const firstChild = new Map<string, LichenRevisionRecord>()
  for (const revision of byUri.values()) {
    const parent = revision.parentRevision
    if (parent !== undefined && !firstChild.has(parent)) firstChild.set(parent, revision)
  }
  const ordered: LichenRevisionRecord[] = []
  const visited = new Set<string>()
  let current: LichenRevisionRecord | undefined = roots.sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  )[0]

  while (current && !visited.has(current.uri)) {
    ordered.push(current)
    visited.add(current.uri)
    current = firstChild.get(current.uri)
  }

  for (const revision of revisions) {
    if (!visited.has(revision.uri)) ordered.push(revision)
  }

  return ordered.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
}

export function attachContentToNotes(
  notes: LichenNoteRecord[],
  contents: Map<string, NoteContentState>,
): LichenNoteWithContent[] {
  return notes.map((note) => {
    const state = contents.get(note.uri)
    const damage = state?.damaged
    return {
      ...note,
      title: state?.title ?? note.title,
      ...(state?.status ? { status: state.status } : {}),
      content: state?.content ?? '',
      latestRevisionUri: state?.latestRevisionUri ?? null,
      ...(damage?.length
        ? { damagedRevisions: damage.length, damagedRevisionUris: damage.map(revision => revision.uri) }
        : {}),
    }
  })
}

/** Drop incomplete-rebuild markers after the live text is treated as authoritative. */
export function clearNoteDamage(note: LichenNoteWithContent): void {
  delete note.damagedRevisions
  delete note.damagedRevisionUris
}

export function listRevisionHistory(
  noteRef: string,
  revisions: LichenRevisionRecord[],
): LichenRevisionRecord[] {
  return revisions
    .filter((revision) => revision.noteRef === noteRef)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/** The note's content after each of its revisions, in the order they apply. */
export function replayRevisions(
  noteRef: string,
  revisions: LichenRevisionRecord[],
): RevisionState[] {
  return replayNote(noteRef, revisions).states
}

export function reconstructAtRevision(
  noteRef: string,
  targetRevisionUri: string,
  revisions: LichenRevisionRecord[],
): string {
  return replayNote(noteRef, revisions, { stopAt: targetRevisionUri }).content
}
