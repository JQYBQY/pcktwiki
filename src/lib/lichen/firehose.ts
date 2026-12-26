import { COLLECTIONS } from '@/lib/lichen/collections'
import { replayNoteHead } from '@/lib/lichen/revisions'
import type { LichenRevisionRecord } from '@/types/lichen'

export interface FirehoseCommit {
  did: string
  collection: string
  rkey: string
  operation: 'create' | 'update' | 'delete'
  record?: Record<string, unknown>
}

export type FirehoseHandler = (commit: FirehoseCommit) => void | Promise<void>

const JETSTREAM_URL = 'wss://jetstream2.us-east.bsky.network/subscribe'

export function subscribeFirehose(ownerDid: string, onCommit: FirehoseHandler) {
  const params = new URLSearchParams({
    wantedCollections: COLLECTIONS.noteRevision,
    wantedDids: ownerDid,
  })
  const url = `${JETSTREAM_URL}?${params}`

  let ws: WebSocket | null = null
  let reconnectTimer: ReturnType<typeof setTimeout> | undefined
  let closed = false
  let retryMs = 1000
  // A patch must wait for its parent snapshot's PDS check. Bound the backlog
  // during a bulk import or an outage; a normal refresh reloads the history.
  const pending = new Set<FirehoseCommit>()
  let tail = Promise.resolve()

  function connect() {
    if (closed) return
    ws = new WebSocket(url)

    ws.onmessage = (event) => {
      try {
        const payload = JSON.parse(String(event.data)) as {
          kind?: string
          did?: string
          commit?: {
            collection?: string
            rkey?: string
            operation?: 'create' | 'update' | 'delete'
            record?: Record<string, unknown>
          }
        }

        if (payload.kind !== 'commit' || payload.did !== ownerDid
          || payload.commit?.collection !== COLLECTIONS.noteRevision) return

        if (closed || pending.size >= 64) return
        const commit: FirehoseCommit = {
          did: payload.did,
          collection: payload.commit.collection,
          rkey: payload.commit.rkey ?? '',
          operation: payload.commit.operation ?? 'update',
          record: payload.commit.operation !== 'delete' ? payload.commit.record : undefined,
        }
        pending.add(commit)
        tail = tail.then(() => closed ? undefined : onCommit(commit))
          .catch(() => {}) // A failed verification must not stop later events.
          .finally(() => { pending.delete(commit) })
      } catch {
        // Ignore malformed events
      }
    }

    ws.onclose = () => {
      if (closed) return
      reconnectTimer = setTimeout(connect, retryMs)
      retryMs = Math.min(retryMs * 2, 30000)
    }

    ws.onerror = () => {
      ws?.close()
    }

    ws.onopen = () => {
      retryMs = 1000
    }
  }

  connect()

  function stop() {
    closed = true
    clearTimeout(reconnectTimer)
    ws?.close()
  }

  stop.hasPending = (uri: string) => {
    for (const commit of pending) if (commit.record?.noteRef === uri) return true
    return false
  }
  return stop
}

export function carriesSnapshot(record: Record<string, unknown>) {
  return record.diffFormat === 'full-text' || typeof record.snapshot === 'string'
}

export function applyFirehoseRevision(
  revisions: LichenRevisionRecord[],
  commit: FirehoseCommit,
  verified?: LichenRevisionRecord,
): {
  revisions: LichenRevisionRecord[]
  content: string
  latestRevisionUri: string | null
  damagedRevisions: number
  damagedRevisionUris: string[]
} | null {
  if (commit.collection !== COLLECTIONS.noteRevision || commit.operation === 'delete') {
    return null
  }

  const record = commit.record
  if (!record) return null

  const uri = `at://${commit.did}/${commit.collection}/${commit.rkey}`
  if (revisions.some((revision) => revision.uri === uri)) {
    return null
  }

  const diffFormat = String(record.diffFormat ?? 'diff-match-patch')
  const noteRef = String(record.noteRef ?? '')
  if (diffFormat !== 'full-text' && diffFormat !== 'diff-match-patch') return null
  if (carriesSnapshot(record)) {
    const parent = revisions.find((item) => item.uri === record.parentRevision)
    if (!verified || verified.uri !== uri || verified.noteRef !== noteRef || verified.status === 'deleted' ||
      verified.diffFormat !== diffFormat || verified.diff !== (record.diff ?? '') || verified.snapshot !== record.snapshot ||
      !parent || parent.noteRef !== noteRef ||
      verified.parentRevision !== parent.uri || !(Date.parse(verified.createdAt) >= Date.parse(parent.createdAt))) return null
  } else if (verified) return null

  const revision: LichenRevisionRecord = verified ?? {
    uri,
    cid: '',
    noteRef,
    parentRevision: record.parentRevision as string | undefined,
    diff: String(record.diff ?? ''),
    diffFormat,
    message: record.message as string | undefined,
    createdAt: String(record.createdAt ?? new Date().toISOString()),
  }

  const nextRevisions = [...revisions, revision]
  const rebuilt = replayNoteHead(noteRef, nextRevisions)
  if (verified && rebuilt.latestRevisionUri !== verified.uri) return null

  return {
    revisions: nextRevisions,
    content: rebuilt.content,
    latestRevisionUri: rebuilt.latestRevisionUri,
    damagedRevisions: rebuilt.damaged.length,
    damagedRevisionUris: rebuilt.damaged.map((item) => item.uri),
  }
}
