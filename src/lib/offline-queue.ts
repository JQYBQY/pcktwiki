import * as TID from '@atcute/tid'

const QUEUE_KEY = 'pckt.wiki.offline-queue'
const QUEUE_CHANGE_EVENT = 'pckt:offline-queue-change'

function notifyQueueChange(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(QUEUE_CHANGE_EVENT))
  }
}

export interface PendingEdit {
  id: string
  handle: string
  wikiSlug: string
  wikiUri?: string
  noteSlug: string
  noteUri: string
  title: string
  content: string
  message?: string
  latestRevisionUri: string | null
  createdAt: string
  uploadKey?: string
}

// A failed read must never be mistaken for an empty queue by a writer.
export function readQueue(): PendingEdit[] {
  const raw = localStorage.getItem(QUEUE_KEY)
  if (raw === null) return []
  const parsed: unknown = JSON.parse(raw)
  if (!Array.isArray(parsed) || parsed.some((item) => !item || typeof item.id !== 'string' ||
    typeof item.handle !== 'string' || typeof item.wikiSlug !== 'string' ||
    typeof item.content !== 'string' || typeof item.title !== 'string' || typeof item.noteUri !== 'string' ||
    (item.uploadKey !== undefined && (typeof item.uploadKey !== 'string' || !TID.validate(item.uploadKey))))) {
    throw new Error('Invalid offline queue')
  }
  return parsed
}

function writeQueue(items: PendingEdit[]): void {
  localStorage.setItem(QUEUE_KEY, JSON.stringify(items))
}

export function getPendingEdits(): PendingEdit[] {
  try {
    return readQueue()
  } catch {
    return []
  }
}

export function getPendingEditsForNote(noteUri: string): PendingEdit[] {
  return getPendingEdits().filter((item) => item.noteUri === noteUri)
}

export function queueEdit(edit: Omit<PendingEdit, 'id' | 'createdAt'>): PendingEdit {
  const pending: PendingEdit = {
    ...edit,
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    createdAt: new Date().toISOString(),
  }
  const queue = readQueue()
  queue.push(pending)
  writeQueue(queue)
  notifyQueueChange()
  return pending
}

/** Assign the revision key at the first upload, before a response can be lost. */
export function reserveUpload(edit: PendingEdit): string {
  const queue = readQueue()
  const current = queue.find((entry) => entry.id === edit.id)
  if (!current || current.uploadKey || current.latestRevisionUri !== edit.latestRevisionUri) {
    throw new Error('The offline edit changed in another tab.')
  }
  current.uploadKey = TID.now()
  writeQueue(queue)
  return current.uploadKey
}

export function sameQueuedWiki(edit: PendingEdit, wikiUri: string | undefined, slug: string, handle: string): boolean {
  if (edit.wikiUri && wikiUri) return edit.wikiUri === wikiUri
  return edit.wikiSlug === slug && edit.handle.replace(/^@/, '').toLowerCase() === handle.replace(/^@/, '').toLowerCase()
}

export function completePendingEdit(edit: PendingEdit, revision: string): void {
  const remaining = readQueue().filter((item) => item.id !== edit.id)
  // Later offline saves from this tab can share the same last confirmed head.
  for (const item of remaining) {
    const sameWiki = sameQueuedWiki(item, edit.wikiUri, edit.wikiSlug, edit.handle)
    if (sameWiki && item.noteUri === edit.noteUri && item.latestRevisionUri === edit.latestRevisionUri) {
      item.latestRevisionUri = revision
    }
  }
  writeQueue(remaining)
  notifyQueueChange()
}

export function clearPendingEditsForNote(noteUri: string): void {
  writeQueue(readQueue().filter((item) => item.noteUri !== noteUri))
  notifyQueueChange()
}

export function onOfflineQueueChange(listener: () => void): () => void {
  if (typeof window === 'undefined') return () => {}
  window.addEventListener(QUEUE_CHANGE_EVENT, listener)
  return () => window.removeEventListener(QUEUE_CHANGE_EVENT, listener)
}

export function isOnline(): boolean {
  return typeof navigator !== 'undefined' ? navigator.onLine : true
}
