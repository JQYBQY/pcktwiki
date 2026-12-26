import type { LichenNoteWithContent, LichenRevisionRecord } from '@/types/lichen'
import { normalizeLF, tryApplyDiff } from '@/lib/lichen/diff'
import { groupRevisionsByNote, orderRevisions } from '@/lib/lichen/revisions'

/** A single point on the wiki-wide timeline (one note revision). */
export interface WikiVersionEntry {
  revisionUri: string
  noteRef: string
  noteSlug: string
  noteTitle: string
  message?: string
  createdAt: string
}

/** State of one note when rewinding the whole wiki to a timestamp. */
export interface NoteRewindState {
  note: LichenNoteWithContent
  /** Content reconstructed as of the target time. */
  contentAtTime: string
  /** Whether the note existed (had any revision) at or before the target time. */
  existedAtTime: boolean
  /** Whether restoring would change anything for this note. */
  willChange: boolean
}

export interface WikiRewindPlan {
  targetTime: string
  /** Existing notes whose content will be rolled back. */
  restore: NoteRewindState[]
  /** Notes created after the target time that will be removed. */
  remove: NoteRewindState[]
  /** Notes already matching the target state (no-op). */
  unchanged: NoteRewindState[]
}

/**
 * Build a merged, newest-first timeline of every revision across the wiki's notes.
 */
export function buildWikiTimeline(
  notes: LichenNoteWithContent[],
  revisions: LichenRevisionRecord[],
): WikiVersionEntry[] {
  const noteByUri = new Map(notes.map((note) => [note.uri, note]))
  return revisions
    .filter((revision) => noteByUri.has(revision.noteRef))
    .map((revision) => {
      const note = noteByUri.get(revision.noteRef)!
      return {
        revisionUri: revision.uri,
        noteRef: revision.noteRef,
        noteSlug: note.slug,
        noteTitle: note.title,
        message: revision.message,
        createdAt: revision.createdAt,
      }
    })
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
}

/**
 * Reconstruct a note's content as it was at (or before) the given timestamp.
 * Returns null when the note had no revision at or before that time.
 */
export function reconstructNoteAtTime(
  noteRef: string,
  revisions: LichenRevisionRecord[],
  timeISO: string,
): string | null {
  return reconstructAtTime(revisions.filter((revision) => revision.noteRef === noteRef), timeISO)
}

function reconstructAtTime(revisions: LichenRevisionRecord[], timeISO: string): string | null {
  let content: string | null = null
  let latestRevision: string | undefined

  const ordered = orderRevisions(revisions)
  // Snapshots replace all earlier content, even across a broken parent chain.
  // A full-text revision still needs the preceding parent check.
  let start = 0
  let end = 0
  for (const revision of ordered) {
    if (revision.createdAt > timeISO) break
    if (typeof revision.snapshot === 'string') start = end
    end++
  }
  for (let i = start; i < end; i++) {
    const revision = ordered[i]
    let next: string | null
    if (typeof revision.snapshot === 'string') {
      next = revision.snapshot
    } else if (revision.diffFormat === 'full-text') {
      const parent = revision.parentRevision
      if (latestRevision && parent && parent !== latestRevision) continue
      next = revision.diff
    } else if (revision.diffFormat === 'diff-match-patch') {
      next = tryApplyDiff(content ?? '', revision.diff)
      if (next === null) continue
    } else continue
    content = normalizeLF(next)
    latestRevision = revision.uri
  }

  return content
}

/**
 * Compute what would change if the whole wiki were rewound to a timestamp.
 * Content rollbacks are written as new revisions (fully reversible); notes that
 * did not yet exist at the target time are removed.
 */
export function planWikiRewind(
  notes: LichenNoteWithContent[],
  revisions: LichenRevisionRecord[],
  targetTime: string,
): WikiRewindPlan {
  const histories = groupRevisionsByNote(revisions)
  const restore: NoteRewindState[] = []
  const remove: NoteRewindState[] = []
  const unchanged: NoteRewindState[] = []

  for (const note of notes) {
    const contentAtTime = reconstructAtTime(histories.get(note.uri) ?? [], targetTime)
    const existedAtTime = contentAtTime !== null

    if (!existedAtTime) {
      remove.push({ note, contentAtTime: '', existedAtTime: false, willChange: true })
      continue
    }

    const willChange = contentAtTime !== note.content
    const state: NoteRewindState = {
      note,
      contentAtTime,
      existedAtTime: true,
      willChange,
    }
    if (willChange) restore.push(state)
    else unchanged.push(state)
  }

  return { targetTime, restore, remove, unchanged }
}

export function rewindPlanIsNoop(plan: WikiRewindPlan): boolean {
  return plan.restore.length === 0 && plan.remove.length === 0
}
