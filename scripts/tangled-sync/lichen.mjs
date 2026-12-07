import { AtpAgent } from '@atproto/api'
import * as TID from '@atcute/tid'
import { setTimeout as delay } from 'node:timers/promises'

const VIEW = 'https://lichen.wiki'
const NOTE = 'wiki.lichen.note'
const REVISION = 'wiki.lichen.noteRevision'

export async function lichenQuery(method, params) {
  const response = await fetch(`${VIEW}/xrpc/wiki.lichen.${method}?${new URLSearchParams(params)}`, {
    signal: AbortSignal.timeout(12_000), redirect: 'error',
  })
  if (!response.ok) throw new Error(`Lichen ${method} failed (${response.status}).`)
  return response.json()
}

export function createLichenClient(wiki, credentials = {}) {
  let agent
  async function editor() {
    if (agent) return agent
    if (!credentials.service || !credentials.handle || !credentials.password) {
      throw new Error('Set the sync editor’s PDS, handle and app password before applying wiki changes.')
    }
    const service = new URL(credentials.service)
    if (service.protocol !== 'https:' || service.username || service.password) throw new Error('The editor’s PDS must use HTTPS.')
    const candidate = new AtpAgent({ service })
    await candidate.login({ identifier: credentials.handle, password: credentials.password })
    const access = await lichenQuery('getWiki', { uri: wiki, viewer: candidate.assertDid })
    if (access.uri !== wiki || !access.viewer?.canWrite) throw new Error('The sync account cannot edit this public Lichen wiki.')
    agent = candidate
    return agent
  }

  async function heads() {
    const notes = []
    const cursors = new Set()
    let cursor
    do {
      const page = await lichenQuery('listNotes', { wiki, includeDeleted: 'true', limit: '100', ...(cursor ? { cursor } : {}) })
      notes.push(...page.notes)
      cursor = page.cursor
      if (cursor && cursors.has(cursor)) throw new Error('Lichen repeated a note-list cursor.')
      if (cursor) cursors.add(cursor)
    } while (cursor)
    return notes
  }

  async function snapshot(previous) {
    const cached = new Map((previous.pages ?? []).filter((page) => page.noteUri).map((page) => [page.noteUri, page]))
    const index = await heads()
    const result = []
    // Reuse a page body when the public head is unchanged.
    for (let offset = 0; offset < index.length; offset += 6) {
      const batch = await Promise.all(index.slice(offset, offset + 6).map(async (head) => {
        const deleted = head.status === 'deleted'
        const known = cached.get(head.uri)
        let content = null
        if (!deleted) {
          if (known?.head === head.latestRevisionUri && typeof known.wikiText === 'string') content = known.wikiText
          else {
            const note = await lichenQuery('getNote', { uri: head.uri })
            if (note.wiki !== wiki || note.latestRevisionUri !== head.latestRevisionUri) {
              throw new Error('A wiki note changed while it was being read. Retry the sync.')
            }
            content = note.content
          }
        }
        return { uri: head.uri, slug: head.slug, title: head.title, head: head.latestRevisionUri, deleted, content, rawContent: content }
      }))
      result.push(...batch)
    }
    return result
  }

  async function reserve(page) {
    const session = await editor()
    const noteKey = page.noteUri ? null : TID.now().toString()
    return {
      noteKey, revisionKey: TID.now().toString(), actor: session.assertDid,
      noteUri: page.noteUri ?? `at://${session.assertDid}/${NOTE}/${noteKey}`,
      createdAt: new Date().toISOString(),
    }
  }

  async function apply(page, operation) {
    const session = await editor()
    if (session.assertDid !== page.write.actor) throw new Error('The pending sync belongs to a different wiki editor.')
    const { noteUri, noteKey, revisionKey, createdAt, actor } = page.write
    const expected = `at://${actor}/${REVISION}/${revisionKey}`
    const current = await heads()
    const row = current.find((note) => note.uri === noteUri)
    if (row?.latestRevisionUri === expected) return expected
    const revision = {
      $type: REVISION, noteRef: noteUri,
      ...(page.head ? { parentRevision: page.head } : {}),
      diff: page.wikiText ?? '', diffFormat: 'full-text',
      status: page.text === null ? 'deleted' : 'live',
      ...(page.blobs?.length ? { blobs: page.blobs } : {}),
      createdAt, message: `Tangled sync ${operation}`,
    }
    let existing
    try {
      existing = (await session.com.atproto.repo.getRecord({ repo: actor, collection: REVISION, rkey: revisionKey })).data.value
    } catch (error) {
      if (error.error !== 'RecordNotFound' && error.status !== 404) throw error
    }
    if (existing) {
      if (existing.noteRef !== revision.noteRef || existing.diff !== revision.diff ||
        existing.parentRevision !== revision.parentRevision || existing.status !== revision.status || existing.message !== revision.message) {
        throw new Error('The reserved Lichen revision already contains different content.')
      }
    } else {
      if ((row?.latestRevisionUri ?? null) !== page.head ||
        (noteKey && current.some((note) => note.slug === page.slug && note.status !== 'deleted'))) {
        throw new Error(`The wiki changed while syncing ${page.path}. Review the pending operation.`)
      }
      const writes = []
      const create = (collection, rkey, value) => ({ $type: 'com.atproto.repo.applyWrites#create', collection, rkey, value })
      if (noteKey) writes.push(create(NOTE, noteKey, { $type: NOTE, wikiRef: wiki, slug: page.slug, title: page.title, createdAt }))
      writes.push(create(REVISION, revisionKey, revision))
      await session.com.atproto.repo.applyWrites({ repo: actor, writes, validate: false })
    }
    // A successful PDS write can still be rejected by Lichen if another
    // editor advanced the head, or the index may still be catching up.
    for (let i = 0; i < 4; i++) {
      const indexed = (await heads()).find((note) => note.uri === noteUri)?.latestRevisionUri
      if (indexed === expected) return expected
      if (indexed && indexed !== page.head) throw new Error(`Lichen chose a different head for ${page.path}. Review the pending operation.`)
      if (i < 3) await delay(1000)
    }
    throw new Error(`Lichen has not indexed the revision for ${page.path} yet. Retry to verify it.`)
  }

  async function upload(data, type) {
    const session = await editor()
    const { data: result } = await session.com.atproto.repo.uploadBlob(new Uint8Array(data), { encoding: type })
    const blob = result.blob.toJSON()
    return { url: `/blob/${session.assertDid}/${result.blob.ref}`, blob }
  }

  return { snapshot, reserve, apply, upload }
}
