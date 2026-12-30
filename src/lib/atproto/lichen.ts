import type { Agent } from '@atproto/api'
import * as TID from '@atcute/tid'
import { parseAtRecordUri, repoRecordPages, type RepoReader } from '@pocket-app/atproto'
import { blobRefToJson } from '@/lib/atproto/blobs'
import { COLLECTIONS } from '@/lib/lichen/collections'
import { createDiff } from '@/lib/lichen/diff'
import type {
  LichenHeaderLink,
  LichenMemberRequestRecord,
  LichenMembershipRecord,
  LichenNavLink,
  LichenNoteRecord,
  LichenRevisionRecord,
  LichenWikiRecord,
  MemberRole,
  WikiVisibility,
} from '@/types/lichen'

type RecordValue = Record<string, unknown>

function typedRecord(collection: string, fields: RecordValue): RecordValue {
  return { $type: collection, ...fields }
}

function resolveRepoDid(agent: Agent, repoDid?: string): string {
  return repoDid ?? agent.accountDid
}

function repoDidFromUri(uri: string, fallback: string): string {
  return parseAtUri(uri)?.did ?? fallback
}

export function parseAtUri(uri: string): { did: string; collection: string; rkey: string } | null {
  const match = uri.match(/^at:\/\/([^/]+)\/([^/]+)\/(.+)$/)
  if (!match) return null
  return { did: match[1], collection: match[2], rkey: match[3] }
}

function mapHeaderLinks(value: unknown): LichenHeaderLink[] | undefined {
  if (!Array.isArray(value)) return undefined
  const links = value
    .map((raw) => {
      const item = raw as RecordValue
      return {
        label: String(item?.label ?? '').trim(),
        url: String(item?.url ?? '').trim(),
        image: item?.image,
      }
    })
    // A label is the minimum; url may be empty because a link can be created as
    // a label and image before its destination is decided.
    .filter((link) => link.label)
  return links.length ? links : undefined
}

function mapNavLinks(value: unknown): LichenNavLink[] | undefined {
  if (!Array.isArray(value)) return undefined
  const links = value
    .map((raw) => {
      const item = raw as RecordValue
      return {
        label: String(item?.label ?? '').trim(),
        url: String(item?.url ?? '').trim(),
      }
    })
    .filter((link) => link.label)
  return links.length ? links : undefined
}

function mapSidebarOrder(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  const seen = new Set<string>()
  const slugs: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') continue
    const slug = raw.trim()
    if (!slug || seen.has(slug)) continue
    seen.add(slug)
    slugs.push(slug)
  }
  // Empty array is meaningful: customized sidebar with nothing listed.
  return slugs
}

function headerLinksToRecord(links: LichenHeaderLink[] | undefined): RecordValue[] | undefined {
  if (!links?.length) return undefined
  const mapped = links
    .filter((link) => link.label.trim())
    .map((link) => {
      const image = link.image ? blobRefToJson(link.image) : null
      const url = link.url.trim()
      return {
        label: link.label.trim(),
        // Omit rather than store "" — an absent url reads as "no destination
        // yet", where an empty string would look like a link to nowhere.
        ...(url ? { url } : {}),
        ...(image ? { image } : {}),
      }
    })
  return mapped.length ? mapped : undefined
}

function navLinksToRecord(links: LichenNavLink[] | undefined): RecordValue[] | undefined {
  if (!links?.length) return undefined
  const mapped = links
    .filter((link) => link.label.trim())
    .map((link) => {
      const url = link.url.trim()
      return {
        label: link.label.trim(),
        ...(url ? { url } : {}),
      }
    })
  return mapped.length ? mapped : undefined
}

function mapWikiRecordFields(
  uri: string,
  cid: string,
  slug: string,
  ownerDid: string,
  value: RecordValue,
): LichenWikiRecord {
  return {
    uri,
    cid,
    slug,
    ownerDid,
    name: String(value.name ?? slug),
    visibility: (value.visibility as WikiVisibility) ?? 'public',
    language: String(value.language ?? 'en'),
    description: value.description as string | undefined,
    theme: value.theme as LichenWikiRecord['theme'],
    accentColor: value.accentColor as string | undefined,
    bgColor: value.bgColor as string | undefined,
    cardColor: value.cardColor as string | undefined,
    sidebarColor: value.sidebarColor as string | undefined,
    headerColor: value.headerColor as string | undefined,
    fontFamily: value.fontFamily as string | undefined,
    layoutWidth: value.layoutWidth as LichenWikiRecord['layoutWidth'],
    createdAt: String(value.createdAt ?? new Date().toISOString()),
    homeSlug: typeof value.homeSlug === 'string' ? value.homeSlug : undefined,
    translations: Array.isArray(value.translations) ? value.translations.filter((item): item is string =>
      typeof item === 'string' && parseAtRecordUri(item)?.collection === COLLECTIONS.wiki) : undefined,
    forkedFrom: value.forkedFrom as string | undefined,
    forkedAt: value.forkedAt as string | undefined,
    headerLinks: mapHeaderLinks(value.headerLinks),
    navbarLinks: mapNavLinks(value.navbarLinks),
    sidebarOrder: mapSidebarOrder(value.sidebarOrder),
    headerImage: value.headerImage,
    deletedAt: value.deletedAt as string | undefined,
    deletedFromVisibility: value.deletedFromVisibility as WikiVisibility | undefined,
    redirectSlug: value.redirectSlug as string | undefined,
  }
}

export async function listRecords<T>(
  agent: RepoReader,
  did: string,
  collection: string,
  map: (uri: string, cid: string, rkey: string, value: RecordValue) => T,
  options?: Parameters<typeof repoRecordPages>[4],
  onPage?: (rows: T[]) => void,
): Promise<T[]> {
  const items: T[] = []
  for await (const page of repoRecordPages(agent, did, collection, 100, { ...options, requireComplete: true })) {
    const start = items.length
    for (const record of page) {
      items.push(map(record.uri, record.cid ?? '', record.uri.slice(record.uri.lastIndexOf('/') + 1), record.value as RecordValue))
    }
    onPage?.(items.slice(start))
  }

  return items
}

export async function listWikis(agent: RepoReader, did: string): Promise<LichenWikiRecord[]> {
  return listRecords(agent, did, COLLECTIONS.wiki, (uri, cid, slug, value) =>
    mapWikiRecordFields(uri, cid, slug, did, value),
  )
}

export async function getWikiBySlug(
  agent: RepoReader,
  did: string,
  slug: string,
  requirePublic = false,
): Promise<LichenWikiRecord | null> {
  try {
    const response = await agent.com.atproto.repo.getRecord({
      repo: did,
      collection: COLLECTIONS.wiki,
      rkey: slug,
    })
    const value = response.data.value as RecordValue
    if (requirePublic && value.visibility !== 'public') return null
    return mapWikiRecordFields(response.data.uri, response.data.cid ?? '', slug, did, value)
  } catch {
    return null
  }
}

export async function listNotes(
  agent: RepoReader,
  did: string,
  isCurrent?: () => boolean,
  onNote?: (note: LichenNoteRecord) => void,
): Promise<LichenNoteRecord[]> {
  return listRecords(agent, did, COLLECTIONS.note, (uri, cid, _rkey, value) => {
    const note = mapNote(uri, cid, value)
    onNote?.(note)
    return note
  }, { isCurrent })
}

function mapNote(uri: string, cid: string, value: RecordValue): LichenNoteRecord {
  return {
    uri,
    cid,
    slug: String(value.slug ?? ''),
    title: String(value.title ?? 'Untitled'),
    ...(typeof value.navTitle === 'string' && value.navTitle.trim()
      ? { navTitle: value.navTitle.trim() }
      : {}),
    wikiRef: String(value.wikiRef ?? ''),
    createdAt: String(value.createdAt ?? new Date().toISOString()),
    // Prefer subheaderLinks; fall back to briefly-used headerLinks on notes.
    subheaderLinks: mapHeaderLinks(value.subheaderLinks ?? value.headerLinks),
  }
}

export async function readNoteRecord(agent: RepoReader, uri: string): Promise<LichenNoteRecord | null> {
  const ref = parseAtRecordUri(uri)
  if (ref?.collection !== COLLECTIONS.note) return null
  const { data } = await agent.com.atproto.repo.getRecord({ repo: ref.did, collection: ref.collection, rkey: ref.rkey })
  return mapNote(data.uri, data.cid ?? '', data.value as RecordValue)
}

/** Only a direct history visit keeps all owner rows across its two read phases. */
export interface RevisionScan {
  records: LichenRevisionRecord[]
  seen: Set<string>
  cursor?: string
  complete?: boolean
}

export async function listRevisions(
  agent: RepoReader, did: string, isCurrent?: () => boolean, scan?: RevisionScan,
  onPage?: (rows: LichenRevisionRecord[]) => void,
): Promise<LichenRevisionRecord[]> {
  const resume = scan?.cursor ? { cursor: scan.cursor, seen: scan.seen } : undefined
  const [older, snapshots] = await Promise.all([
    scan?.complete ? [] : listRecords(agent, did, COLLECTIONS.noteRevision,
      (uri, cid, _rkey, value) => mapRevision(uri, cid, value), { isCurrent, resume }, onPage),
    listRecords(agent, did, COLLECTIONS.noteSnapshot, (_uri, _cid, _rkey, value) => value, { isCurrent }).catch(() => []),
  ])
  const revisions = scan && (resume || scan.complete) ? [...scan.records.map((record) => ({ ...record })), ...older] : older
  const byRevision = new Map(revisions.map((revision) => [revision.uri, revision]))
  for (const entry of snapshots) {
    if (typeof entry.atRevision !== 'string' || typeof entry.content !== 'string') continue
    const revision = byRevision.get(entry.atRevision)
    if (revision && revision.noteRef === entry.noteRef) revision.snapshot ??= entry.content
  }
  return revisions
}

function mapRevision(uri: string, cid: string, value: RecordValue): LichenRevisionRecord {
  return {
    uri,
    cid,
    noteRef: String(value.noteRef ?? ''),
    parentRevision: value.parentRevision as string | undefined,
    diff: String(value.diff ?? ''),
    diffFormat: String(value.diffFormat ?? 'diff-match-patch'),
    message: value.message as string | undefined,
    title: typeof value.title === 'string' ? value.title : undefined,
    status: value.status === 'live' || value.status === 'deleted' ? value.status : undefined,
    snapshot: typeof value.snapshot === 'string' ? value.snapshot : undefined,
    createdAt: String(value.createdAt ?? new Date().toISOString()),
    blobs: Array.isArray(value.blobs)
      ? (value.blobs as Array<Record<string, unknown>>)
      : undefined,
  }
}

export async function readRevisionRecord(agent: RepoReader, uri: string): Promise<LichenRevisionRecord | null> {
  const ref = parseAtRecordUri(uri)
  if (ref?.collection !== COLLECTIONS.noteRevision) return null
  const { data } = await agent.com.atproto.repo.getRecord({ repo: ref.did, collection: ref.collection, rkey: ref.rkey })
  return mapRevision(data.uri, data.cid ?? '', data.value as RecordValue)
}

async function readRevisionPage(agent: RepoReader, did: string, cursor?: string, scan?: RevisionScan) {
  // The PDS returns newest TIDs first unless reverse is requested.
  const { data } = await agent.com.atproto.repo.listRecords({
    repo: did, collection: COLLECTIONS.noteRevision, limit: 100, cursor,
  })
  const records = data.records.map(({ uri, cid, value }) => mapRevision(uri, cid ?? '', value as RecordValue))
  if (scan) {
    scan.records.push(...records)
    scan.complete = !data.cursor
    scan.cursor = data.cursor && records.length && !scan.seen.has(data.cursor) ? data.cursor : undefined
    if (scan.cursor) scan.seen.add(scan.cursor)
  }
  return { cursor: data.cursor, records }
}

function isReplayAnchor(revision: LichenRevisionRecord) {
  return revision.snapshot !== undefined || revision.diffFormat === 'full-text' || !revision.parentRevision
}

/** Load the latest revision window while the wiki's note list is still in flight. */
export async function listRecentRevisions(
  agent: RepoReader,
  did: string,
  options: { max?: number; isCurrent?: () => boolean; scan?: RevisionScan } = {},
): Promise<{ records: LichenRevisionRecord[]; complete: boolean; cursor?: string }> {
  const max = options.max ?? 400
  const records: LichenRevisionRecord[] = []
  const notesSeen = new Set<string>()
  const snapshotSeen = new Set<string>()
  const cursors = new Set<string>()
  let cursor: string | undefined

  while (records.length < max) {
    if (cursor && options.isCurrent && !options.isCurrent()) return { records, complete: false }
    const page = await readRevisionPage(agent, did, cursor, options.scan)
    for (const revision of page.records) {
      records.push(revision)
      notesSeen.add(revision.noteRef)
      if (isReplayAnchor(revision)) snapshotSeen.add(revision.noteRef)
    }
    cursor = page.cursor
    if (!cursor) return { records, complete: true }
    if (!page.records.length || cursors.has(cursor)) return { records, complete: false }
    cursors.add(cursor)
    if (notesSeen.size > 0 && notesSeen.size === snapshotSeen.size) break
  }
  return { records, complete: false, cursor }
}

/** Continue the PDS read for older notes before attempting individual AppView reads. */
export async function listMissingNoteRevisions(
  agent: RepoReader,
  did: string,
  cursor: string | undefined,
  noteUris: ReadonlySet<string>,
  existing: LichenRevisionRecord[],
  isCurrent: () => boolean,
  scan?: RevisionScan,
  options: {
    notesDone?: Promise<unknown>
    onContinue?: () => void
    extraBudget?: (missing: ReadonlySet<string>) => Promise<number>
  } = {},
): Promise<LichenRevisionRecord[]> {
  const anchored = new Set<string>()
  for (const revision of existing) {
    if (isReplayAnchor(revision)) anchored.add(revision.noteRef)
  }
  const records: LichenRevisionRecord[] = []
  const cursors = new Set<string>()
  // Missing records can belong to a contributor or have no revision at all.
  let { extraBudget } = options
  let budget = 12
  let missing: Set<string> | undefined
  while (cursor && !cursors.has(cursor) && isCurrent()) {
    // Note and revision pages can arrive in opposite orders. While metadata
    // streams in, only advance when even ALL anchors cannot cover known notes.
    if (!missing && (!options.notesDone || noteUris.size <= anchored.size || cursors.size >= budget)) {
      if (options.notesDone) await options.notesDone
      if (!isCurrent()) break
      missing = new Set(noteUris)
      for (const uri of anchored) missing.delete(uri)
    }
    if (missing?.size === 0) break
    if (cursors.size === 1) options.onContinue?.()
    if (cursors.size >= budget) {
      if (!extraBudget || !missing) break
      const extra = await extraBudget(missing)
      if (!extra || !isCurrent()) break
      budget += extra
      extraBudget = undefined
    }
    cursors.add(cursor)
    const page = await readRevisionPage(agent, did, cursor, scan).catch(() => null)
    if (!page?.records.length) break
    for (const revision of page.records) {
      if (missing ? !missing.has(revision.noteRef) : anchored.has(revision.noteRef)) continue
      records.push(revision)
      if (isReplayAnchor(revision)) {
        anchored.add(revision.noteRef)
        missing?.delete(revision.noteRef)
      }
    }
    cursor = scan ? scan.cursor : page.cursor
  }
  // Keep complete chains if a later page fails. An unanchored patch cannot stand alone.
  if (!missing && options.notesDone) await options.notesDone
  return records.filter((revision) => noteUris.has(revision.noteRef) && anchored.has(revision.noteRef))
}

export async function listMemberships(agent: RepoReader, did: string): Promise<LichenMembershipRecord[]> {
  return listRecords(agent, did, COLLECTIONS.membership, (uri, cid, _rkey, value) => ({
    uri,
    cid,
    memberDid: String(value.memberDid ?? ''),
    wikiRef: String(value.wikiRef ?? ''),
    role: (value.role as MemberRole) ?? 'contributor',
    createdAt: String(value.createdAt ?? new Date().toISOString()),
  }))
}

export async function listMemberRequests(
  agent: RepoReader,
  did: string,
): Promise<LichenMemberRequestRecord[]> {
  return listRecords(agent, did, COLLECTIONS.memberRequest, (uri, cid, _rkey, value) => ({
    uri,
    cid,
    requesterDid: did,
    wikiRef: String(value.wikiRef ?? ''),
    createdAt: String(value.createdAt ?? new Date().toISOString()),
  }))
}

export async function getRecord(
  agent: RepoReader,
  did: string,
  collection: string,
  rkey: string,
): Promise<RecordValue | null> {
  try {
    const response = await agent.com.atproto.repo.getRecord({
      repo: did,
      collection,
      rkey,
    })
    return (response.data.value ?? null) as RecordValue | null
  } catch {
    return null
  }
}

export async function writeMemberRequestRecord(
  agent: Agent,
  wikiRef: string,
  rkey = TID.now().toString(),
): Promise<LichenMemberRequestRecord> {
  const createdAt = new Date().toISOString()
  const record = typedRecord(COLLECTIONS.memberRequest, {
    wikiRef,
    createdAt,
  })

  const response = await agent.com.atproto.repo.putRecord({
    repo: agent.accountDid,
    collection: COLLECTIONS.memberRequest,
    rkey,
    record: record as RecordValue,
  })

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    requesterDid: agent.accountDid,
    wikiRef,
    createdAt,
  }
}

export async function deleteMemberRequestRecord(
  agent: Agent,
  requestUri: string,
): Promise<void> {
  const parsed = parseAtUri(requestUri)
  if (!parsed) return
  await agent.com.atproto.repo.deleteRecord({
    repo: parsed.did,
    collection: COLLECTIONS.memberRequest,
    rkey: parsed.rkey,
  })
}

export async function writeWikiRecord(
  agent: Agent,
  slug: string,
  name: string,
  visibility: WikiVisibility,
  language: string,
  description?: string,
  forkedFrom?: string,
  forkedAt?: string,
): Promise<LichenWikiRecord> {
  const createdAt = new Date().toISOString()
  const record = typedRecord(COLLECTIONS.wiki, {
    name,
    visibility,
    language,
    createdAt,
    ...(description ? { description } : {}),
    ...(forkedFrom ? { forkedFrom } : {}),
    ...(forkedAt ? { forkedAt } : {}),
  })

  const response = await agent.com.atproto.repo.createRecord({
    repo: agent.accountDid,
    collection: COLLECTIONS.wiki,
    rkey: slug,
    record: record as RecordValue,
  })

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    slug,
    ownerDid: agent.accountDid,
    name,
    visibility,
    language,
    description,
    createdAt,
    forkedFrom,
    forkedAt,
  }
}

export async function writeMembershipRecord(
  agent: Agent,
  memberDid: string,
  wikiRef: string,
  role: MemberRole,
  rkey = TID.now().toString(),
  repoDid?: string,
): Promise<LichenMembershipRecord> {
  const createdAt = new Date().toISOString()
  const record = typedRecord(COLLECTIONS.membership, {
    memberDid,
    wikiRef,
    role,
    createdAt,
  })

  const response = await agent.com.atproto.repo.putRecord({
    repo: resolveRepoDid(agent, repoDid),
    collection: COLLECTIONS.membership,
    rkey,
    record: record as RecordValue,
  })

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    memberDid,
    wikiRef,
    role,
    createdAt,
  }
}

export async function writeNoteRecord(
  agent: Agent,
  slug: string,
  title: string,
  wikiRef: string,
  rkey = TID.now().toString(),
  repoDid?: string,
  /** Preserve the original creation time when restoring from a backup. */
  createdAtOverride?: string,
): Promise<LichenNoteRecord> {
  const createdAt = createdAtOverride ?? new Date().toISOString()
  const record = typedRecord(COLLECTIONS.note, {
    slug,
    title,
    wikiRef,
    createdAt,
  })

  const response = await agent.com.atproto.repo.putRecord({
    repo: resolveRepoDid(agent, repoDid),
    collection: COLLECTIONS.note,
    rkey,
    record: record as RecordValue,
  })

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    slug,
    title,
    wikiRef,
    createdAt,
  }
}

export async function writeRevisionRecord(
  agent: Agent,
  noteRef: string,
  oldContent: string,
  newContent: string,
  parentRevision: string | null,
  message?: string,
  rkey = TID.now().toString(),
  repoDid?: string,
  /** Store `newContent` verbatim so replay can re-anchor here. */
  withSnapshot = false,
  /** Blobs referenced by this revision's markdown (keeps getBlob working). */
  blobs?: Array<Record<string, unknown>>,
  title?: string,
  queued = false,
): Promise<LichenRevisionRecord> {
  const createdAt = queued ? new Date(TID.parse(rkey).timestamp / 1000).toISOString() : new Date().toISOString()
  const diff = withSnapshot ? newContent : createDiff(oldContent, newContent)
  const diffFormat = withSnapshot ? 'full-text' : 'diff-match-patch'
  const snapshot = withSnapshot ? newContent : undefined
  const blobRecords = (blobs ?? [])
    .map((item) => blobRefToJson(item))
    .filter((item): item is Record<string, unknown> => !!item)
  const record = typedRecord(COLLECTIONS.noteRevision, {
    noteRef,
    diff,
    diffFormat,
    createdAt,
    ...(parentRevision ? { parentRevision } : {}),
    ...(message ? { message } : {}),
    ...(title ? { title } : {}),
    ...(blobRecords.length ? { blobs: blobRecords } : {}),
  })

  const response = await agent.com.atproto.repo.putRecord({
    repo: resolveRepoDid(agent, repoDid),
    collection: COLLECTIONS.noteRevision,
    rkey,
    ...(queued ? { swapRecord: null } : {}),
    record: record as RecordValue,
  })
  if (queued && response.data.uri !== 'at://' + resolveRepoDid(agent, repoDid) + '/' + COLLECTIONS.noteRevision + '/' + rkey) {
    throw new Error('Unexpected revision URI after offline upload')
  }

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    noteRef,
    parentRevision: parentRevision ?? undefined,
    diff,
    diffFormat,
    message,
    title,
    snapshot,
    createdAt,
  }
}

/**
 * Write a revision exactly as it was captured, rather than deriving a fresh
 * diff and timestamp. Used when restoring history from a backup so the replayed
 * chain reproduces the original edits instead of collapsing to a single import.
 */
export async function writeVerbatimRevision(
  agent: Agent,
  revision: Pick<
    LichenRevisionRecord,
    'noteRef' | 'diff' | 'diffFormat' | 'createdAt'
  > &
    Partial<Pick<LichenRevisionRecord, 'parentRevision' | 'message' | 'snapshot' | 'title' | 'status'>>,
  rkey = TID.now().toString(),
  repoDid?: string,
): Promise<LichenRevisionRecord> {
  const record = typedRecord(COLLECTIONS.noteRevision, {
    noteRef: revision.noteRef,
    diff: revision.diff,
    diffFormat: revision.diffFormat,
    createdAt: revision.createdAt,
    ...(revision.parentRevision ? { parentRevision: revision.parentRevision } : {}),
    ...(revision.message ? { message: revision.message } : {}),
    ...(revision.snapshot !== undefined ? { snapshot: revision.snapshot } : {}),
    ...(revision.title ? { title: revision.title } : {}),
    ...(revision.status ? { status: revision.status } : {}),
  })

  const response = await agent.com.atproto.repo.putRecord({
    repo: resolveRepoDid(agent, repoDid),
    collection: COLLECTIONS.noteRevision,
    rkey,
    record: record as RecordValue,
  })

  return {
    uri: response.data.uri,
    cid: response.data.cid,
    noteRef: revision.noteRef,
    parentRevision: revision.parentRevision,
    diff: revision.diff,
    diffFormat: revision.diffFormat,
    message: revision.message,
    snapshot: revision.snapshot,
    title: revision.title,
    status: revision.status,
    createdAt: revision.createdAt,
  }
}

function noteRecordFields(
  note: Pick<
    LichenNoteRecord,
    'slug' | 'title' | 'navTitle' | 'wikiRef' | 'createdAt' | 'subheaderLinks'
  >,
): RecordValue {
  const navTitle = note.navTitle?.trim()
  const subheaderLinks = headerLinksToRecord(note.subheaderLinks)
  return typedRecord(COLLECTIONS.note, {
    slug: note.slug,
    title: note.title,
    wikiRef: note.wikiRef,
    createdAt: note.createdAt,
    ...(navTitle ? { navTitle } : {}),
    ...(subheaderLinks ? { subheaderLinks } : {}),
  })
}

async function putNoteFields(agent: Agent, note: LichenNoteRecord): Promise<void> {
  const parsed = parseAtUri(note.uri)
  if (!parsed) return
  await agent.com.atproto.repo.putRecord({
    repo: repoDidFromUri(note.uri, agent.accountDid),
    collection: COLLECTIONS.note,
    rkey: parsed.rkey,
    record: noteRecordFields(note),
  })
}

/**
 * Restore a note's original creation time. Used when a backup is imported onto
 * a note the create flow already made, so the restore is not backdated to now.
 */
export async function updateNoteCreatedAt(
  agent: Agent,
  note: LichenNoteRecord,
  createdAt: string,
): Promise<void> {
  await putNoteFields(agent, { ...note, createdAt })
}

export async function updateNoteTitle(
  agent: Agent,
  note: LichenNoteRecord,
  title: string,
): Promise<void> {
  await putNoteFields(agent, { ...note, title })
}

/** Set or clear the sidebar/quick-nav label (`navTitle`). Empty clears it. */
export async function updateNoteNavTitle(
  agent: Agent,
  note: LichenNoteRecord,
  navTitle: string | undefined,
): Promise<void> {
  await putNoteFields(agent, { ...note, navTitle })
}

/**
 * Rewrite a note's slug on the existing record. Unlike the rename flow, which
 * creates a new note and leaves a redirect behind, this keeps the record — and
 * so the revision history hanging off its URI — exactly where it is.
 */
export async function updateNoteSlug(
  agent: Agent,
  note: LichenNoteRecord,
  slug: string,
): Promise<void> {
  await putNoteFields(agent, { ...note, slug })
}

export async function updateNoteSubheaderLinks(
  agent: Agent,
  note: LichenNoteRecord,
  subheaderLinks: LichenHeaderLink[],
): Promise<void> {
  await putNoteFields(agent, { ...note, subheaderLinks })
}

export async function deleteNoteRecord(agent: Agent, noteUri: string): Promise<void> {
  const parsed = parseAtUri(noteUri)
  if (!parsed) return
  await agent.com.atproto.repo.deleteRecord({
    repo: parsed.did,
    collection: COLLECTIONS.note,
    rkey: parsed.rkey,
  })
}

export async function deleteRevisionRecord(agent: Agent, revisionUri: string): Promise<void> {
  const parsed = parseAtUri(revisionUri)
  if (!parsed) return
  await agent.com.atproto.repo.deleteRecord({
    repo: parsed.did,
    collection: COLLECTIONS.noteRevision,
    rkey: parsed.rkey,
  })
}

/**
 * PDS implementations cap how many operations one applyWrites call may carry.
 * The lexicon in this SDK version states no limit, so chunk defensively.
 */
const APPLY_WRITES_MAX = 200

type RepoDelete = {
  $type: 'com.atproto.repo.applyWrites#delete'
  collection: string
  rkey: string
}

function deleteOp(collection: string, rkey: string): RepoDelete {
  return { $type: 'com.atproto.repo.applyWrites#delete', collection, rkey }
}

/**
 * Delete a note together with its revisions and snapshots, including history
 * older than the portion loaded for the reader.
 *
 * A note record carries no body — the text exists only as diffs inside its
 * revision records — so dropping the note alone leaves the content of a
 * "deleted" page publicly readable via listRecords. Batched through applyWrites
 * so the whole set goes in one request rather than a loop that can strand half
 * the records, and the note is deleted last so a failed batch leaves a note that
 * still resolves and can be retried.
 */
export async function deleteNoteWithRevisions(
  agent: Agent,
  noteUri: string,
  repoDid?: string,
): Promise<void> {
  const note = parseAtUri(noteUri)
  if (!note) return
  const repo = repoDid ?? note.did
  const history = await Promise.all(
    [COLLECTIONS.noteRevision, COLLECTIONS.noteSnapshot].map((collection) =>
      listRecords(agent, repo, collection, (_uri, _cid, rkey, value) =>
        value.noteRef === noteUri ? deleteOp(collection, rkey) : null,
      ),
    ),
  )
  const writes = history.flat().filter((write) => write !== null)
  writes.push(deleteOp(COLLECTIONS.note, note.rkey))

  for (let i = 0; i < writes.length; i += APPLY_WRITES_MAX) {
    await agent.com.atproto.repo.applyWrites({
      repo,
      writes: writes.slice(i, i + APPLY_WRITES_MAX),
    })
  }
}

function wikiRecordFields(wiki: LichenWikiRecord): RecordValue {
  return typedRecord(COLLECTIONS.wiki, {
    name: wiki.name,
    visibility: wiki.visibility,
    language: wiki.language,
    createdAt: wiki.createdAt,
    ...(wiki.description ? { description: wiki.description } : {}),
    ...(wiki.homeSlug ? { homeSlug: wiki.homeSlug } : {}),
    ...(wiki.translations ? { translations: wiki.translations } : {}),
    ...(wiki.theme ? { theme: wiki.theme } : {}),
    ...(wiki.accentColor ? { accentColor: wiki.accentColor } : {}),
    ...(wiki.bgColor ? { bgColor: wiki.bgColor } : {}),
    ...(wiki.cardColor ? { cardColor: wiki.cardColor } : {}),
    ...(wiki.sidebarColor ? { sidebarColor: wiki.sidebarColor } : {}),
    ...(wiki.headerColor ? { headerColor: wiki.headerColor } : {}),
    ...(wiki.fontFamily ? { fontFamily: wiki.fontFamily } : {}),
    ...(wiki.layoutWidth ? { layoutWidth: wiki.layoutWidth } : {}),
    ...(wiki.forkedFrom ? { forkedFrom: wiki.forkedFrom } : {}),
    ...(wiki.forkedAt ? { forkedAt: wiki.forkedAt } : {}),
    ...(headerLinksToRecord(wiki.headerLinks)
      ? { headerLinks: headerLinksToRecord(wiki.headerLinks) }
      : {}),
    ...(navLinksToRecord(wiki.navbarLinks)
      ? { navbarLinks: navLinksToRecord(wiki.navbarLinks) }
      : {}),
    ...(wiki.sidebarOrder !== undefined ? { sidebarOrder: [...wiki.sidebarOrder] } : {}),
    ...(blobRefToJson(wiki.headerImage)
      ? { headerImage: blobRefToJson(wiki.headerImage) }
      : {}),
    ...(wiki.deletedAt ? { deletedAt: wiki.deletedAt } : {}),
    ...(wiki.deletedFromVisibility
      ? { deletedFromVisibility: wiki.deletedFromVisibility }
      : {}),
    ...(wiki.redirectSlug ? { redirectSlug: wiki.redirectSlug } : {}),
  })
}

export async function putWikiAtSlug(
  agent: Agent,
  slug: string,
  wiki: LichenWikiRecord,
): Promise<LichenWikiRecord> {
  const ownerDid = wiki.ownerDid || agent.accountDid
  const payload: LichenWikiRecord = {
    ...wiki,
    slug,
    ownerDid,
    uri: wiki.uri,
    cid: wiki.cid,
    redirectSlug: undefined,
  }
  const response = await agent.com.atproto.repo.putRecord({
    repo: ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: slug,
    record: wikiRecordFields(payload) as RecordValue,
  })
  return {
    ...payload,
    uri: response.data.uri,
    cid: response.data.cid,
    slug,
    ownerDid,
  }
}

export async function updateNoteWikiRef(
  agent: Agent,
  note: LichenNoteRecord,
  wikiRef: string,
): Promise<void> {
  await putNoteFields(agent, { ...note, wikiRef })
}

export async function updateWikiRecord(
  agent: Agent,
  wiki: LichenWikiRecord,
  swapRecord?: string,
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    ...(swapRecord ? { swapRecord } : {}),
    record: wikiRecordFields(wiki) as RecordValue,
  })
}

export async function updateWikiName(
  agent: Agent,
  wiki: LichenWikiRecord,
  name: string,
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, name }) as RecordValue,
  })
}

export async function updateWikiVisibility(
  agent: Agent,
  wiki: LichenWikiRecord,
  visibility: WikiVisibility,
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, visibility }) as RecordValue,
  })
}

/** Wiki-level presentation fields the owner controls. */
export type WikiThemeFields = Pick<
  LichenWikiRecord,
  | 'theme'
  | 'accentColor'
  | 'bgColor'
  | 'cardColor'
  | 'sidebarColor'
  | 'headerColor'
  | 'fontFamily'
  | 'layoutWidth'
>

export async function updateWikiTheme(
  agent: Agent,
  wiki: LichenWikiRecord,
  theme: LichenWikiRecord['theme'] | WikiThemeFields,
): Promise<void> {
  const fields: WikiThemeFields =
    theme === undefined || typeof theme === 'string' ? { theme } : theme
  // Always honour keys present on `fields`, including explicit `undefined` clears.
  const merged: LichenWikiRecord = {
    ...wiki,
    ...('theme' in fields ? { theme: fields.theme } : {}),
    ...('accentColor' in fields ? { accentColor: fields.accentColor } : {}),
    ...('bgColor' in fields ? { bgColor: fields.bgColor } : {}),
    ...('cardColor' in fields ? { cardColor: fields.cardColor } : {}),
    ...('sidebarColor' in fields ? { sidebarColor: fields.sidebarColor } : {}),
    ...('headerColor' in fields ? { headerColor: fields.headerColor } : {}),
    ...('fontFamily' in fields ? { fontFamily: fields.fontFamily } : {}),
    ...('layoutWidth' in fields ? { layoutWidth: fields.layoutWidth } : {}),
  }
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields(merged) as RecordValue,
  })
}

export async function updateWikiHeaderLinks(
  agent: Agent,
  wiki: LichenWikiRecord,
  headerLinks: LichenHeaderLink[],
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, headerLinks }) as RecordValue,
  })
}

export async function updateWikiNavbarLinks(
  agent: Agent,
  wiki: LichenWikiRecord,
  navbarLinks: LichenNavLink[],
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, navbarLinks }) as RecordValue,
  })
}

export async function updateWikiSidebarOrder(
  agent: Agent,
  wiki: LichenWikiRecord,
  sidebarOrder: string[],
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, sidebarOrder }) as RecordValue,
  })
}

export async function updateWikiHeaderImage(
  agent: Agent,
  wiki: LichenWikiRecord,
  headerImage: LichenWikiRecord['headerImage'] | undefined,
): Promise<void> {
  await agent.com.atproto.repo.putRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
    record: wikiRecordFields({ ...wiki, headerImage }) as RecordValue,
  })
}

export async function deleteWikiRecord(agent: Agent, wiki: LichenWikiRecord): Promise<void> {
  await agent.com.atproto.repo.deleteRecord({
    repo: wiki.ownerDid,
    collection: COLLECTIONS.wiki,
    rkey: wiki.slug,
  })
}

export async function deleteMembershipRecord(agent: Agent, membershipUri: string): Promise<void> {
  const parsed = parseAtUri(membershipUri)
  if (!parsed) return
  await agent.com.atproto.repo.deleteRecord({
    repo: parsed.did,
    collection: COLLECTIONS.membership,
    rkey: parsed.rkey,
  })
}

export async function updateMembershipRole(
  agent: Agent,
  membership: LichenMembershipRecord,
  role: MemberRole,
): Promise<LichenMembershipRecord> {
  const parsed = parseAtUri(membership.uri)
  if (!parsed) throw new Error('Invalid membership URI')
  return writeMembershipRecord(
    agent,
    membership.memberDid,
    membership.wikiRef,
    role,
    parsed.rkey,
    parsed.did,
  )
}

export function uniqueSlug(base: string, existing: string[] | { has(slug: string): boolean }): string {
  const normalized = base
    .toLowerCase()
    .trim()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)

  let candidate = normalized || 'wiki'
  let counter = 2
  while (Array.isArray(existing) ? existing.includes(candidate) : existing.has(candidate)) {
    candidate = `${normalized || 'wiki'}-${counter}`
    counter += 1
  }
  return candidate
}

export function isValidSlug(slug: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)
}

/**
 * Turn a URL/path segment into a storable article slug.
 * Lowercases, strips punctuation, and collapses spaces/underscores to hyphens.
 * Preserves typed prefixes (`talk:`, `Category:`, `branch:`).
 */
export function normalizeArticleSlug(slug: string): string {
  const trimmed = slug.trim()
  if (!trimmed) return ''
  if (isValidSlug(trimmed)) return trimmed

  const colonIdx = trimmed.indexOf(':')
  if (colonIdx > 0) {
    const prefix = trimmed.slice(0, colonIdx)
    const rest = trimmed.slice(colonIdx + 1)
    const prefixLower = prefix.toLowerCase()
    const restSlug = rest
      .toLowerCase()
      .trim()
      .replace(/[^\w\s:-]/g, '')
      .replace(/[\s_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-+|-+$/g, '')

    if (!restSlug) return ''
    if (prefixLower === 'category') return `Category:${restSlug}`
    if (prefixLower === 'talk') return `talk:${restSlug}`
    if (prefixLower === 'branch') return `branch:${restSlug}`
    return `${prefixLower}:${restSlug}`
  }

  return trimmed
    .toLowerCase()
    .replace(/[^\w\s-]/g, '')
    .replace(/[\s_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 120)
}
