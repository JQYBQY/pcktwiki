import { parseAtRecordUri, type RepoReader } from '@pocket-app/atproto'
import { LICHEN_COLLECTIONS } from '@pocket-app/wiki'
import { listLichenNoteHeads, readLichenNote, type LichenNoteHead } from '@pocket-app/wiki/discovery'
import { listNotes, listRecentRevisions, readNoteRecord, readRevisionRecord } from '@/lib/atproto/lichen'
import { getRepoReadAgent } from '@/lib/atproto/pds'
import { runSettledWithConcurrency } from '@/lib/concurrency'
import type { LichenMembershipRecord, LichenNoteRecord, LichenRevisionRecord, LichenWikiRecord } from '@/types/lichen'
import { buildNoteContents } from '@/lib/lichen/revisions'

export function publicNoteHeads(wikiUri: string, isCurrent: () => boolean) {
  return listLichenNoteHeads(wikiUri, AbortSignal.timeout(4000), isCurrent).catch(() => [])
}

/** More owner pages only pay off when they can replace many individual lookups. */
export function ownerPageBudget(did: string, missing: ReadonlySet<string>, heads: LichenNoteHead[]): number {
  const matches = new Set<string>()
  for (const head of heads) {
    if (!head || !missing.has(head.uri) || typeof head.latestRevisionUri !== 'string') continue
    const ref = parseAtRecordUri(head.latestRevisionUri)
    if (ref?.did === did && ref.collection === LICHEN_COLLECTIONS.noteRevision) matches.add(head.uri)
  }
  return matches.size < 10 ? 0 : Math.min(48, Math.ceil(matches.size / 100))
}

/**
 * The Lichen AppView can see contributor-owned records that an owner PDS
 * listing cannot. Use its heads to find those records, and verify the note
 * and revision against the repos that actually contain them.
 */
export async function mergeLichenAppViewNotes(
  wiki: LichenWikiRecord,
  noteRecords: LichenNoteRecord[],
  revisionRecords: LichenRevisionRecord[],
  knownHeads?: LichenNoteHead[],
  isCurrent: () => boolean = () => true,
  readers?: {
    repo: (did: string) => Promise<RepoReader>
    indexed: typeof readLichenNote
  },
) {
  if (wiki.visibility !== 'public') return { noteRecords, revisionRecords }
  const signal = AbortSignal.timeout(4000)
  const heads = knownHeads ?? await listLichenNoteHeads(wiki.uri, signal, isCurrent).catch(() => [])
  if (!isCurrent() || !heads.length) return { noteRecords, revisionRecords }
  const notes = new Map(noteRecords.map((note) => [note.uri, note]))
  const revisions = new Map(revisionRecords.map((revision) => [revision.uri, revision]))
  const content = buildNoteContents(revisionRecords)
  const pending = heads.filter((head) => {
    if (!head || typeof head.latestRevisionUri !== 'string') return false
    const direct = content.get(head.uri)
    const directTitle = direct?.title ?? notes.get(head.uri)?.title
    const statusMatches = (direct?.status ?? 'live') === (head.status ?? 'live')
    return direct?.latestRevisionUri !== head.latestRevisionUri || direct.damaged.length > 0 ||
      directTitle !== head.title || !statusMatches
  })
  if (!pending.length && notes.size === noteRecords.length && revisions.size === revisionRecords.length) {
    return { noteRecords, revisionRecords, content }
  }
  const results = await runSettledWithConcurrency(pending, 6, async (head) => {
    if (!isCurrent()) return null
    const ref = parseAtRecordUri(head.uri)
    const target = parseAtRecordUri(head.latestRevisionUri)
    if (!ref || !target) return null
    const direct = content.get(head.uri)
    const directHead = direct?.latestRevisionUri && revisions.get(direct.latestRevisionUri)
    if (directHead && Date.parse(directHead.createdAt) > Date.parse(head.updatedAt)) return null
    const [note, revision, indexed] = await Promise.all([
      notes.get(head.uri) ?? (readers?.repo ?? getRepoReadAgent)(ref.did).then((agent) => readNoteRecord(agent, head.uri)),
      revisions.get(head.latestRevisionUri) ?? (readers?.repo ?? getRepoReadAgent)(target.did).then((agent) => readRevisionRecord(agent, head.latestRevisionUri)),
      head.status === 'deleted' ? null : (readers?.indexed ?? readLichenNote)(head.uri, signal),
    ])
    if (!note || note.wikiRef !== wiki.uri || !revision || revision.noteRef !== note.uri) return null
    if (head.status === 'deleted') {
      if (revision.status !== 'deleted') return null
      return { note, revision: { ...revision, snapshot: direct?.content ?? '' } }
    }
    if (!indexed || indexed.uri !== note.uri || indexed.wiki !== wiki.uri ||
      indexed.latestRevisionUri !== revision.uri || typeof indexed.content !== 'string') return null
    return { note, revision: { ...revision, title: indexed.title || revision.title, snapshot: indexed.content } }
  })
  for (const result of results) {
    if (result.status !== 'fulfilled' || !result.value) continue
    notes.set(result.value.note.uri, result.value.note)
    revisions.set(result.value.revision.uri, result.value.revision)
  }
  return { noteRecords: [...notes.values()], revisionRecords: [...revisions.values()] }
}

export function canReadPrivateWikiNotes(
  wiki: LichenWikiRecord,
  memberships: LichenMembershipRecord[],
  viewerDid: string | null,
): boolean {
  return !!viewerDid && (viewerDid === wiki.ownerDid ||
    memberships.some((member) => member.wikiRef === wiki.uri && member.memberDid === viewerDid))
}

export async function mergePrivateWikiNotes(
  wiki: LichenWikiRecord,
  noteRecords: LichenNoteRecord[],
  revisionRecords: LichenRevisionRecord[],
  memberships: LichenMembershipRecord[],
  viewerDid: string | null,
) {
  if (!canReadPrivateWikiNotes(wiki, memberships, viewerDid)) return { noteRecords, revisionRecords }
  const members = memberships.filter((membership) => membership.wikiRef === wiki.uri)
  const writers = [...new Set(members.filter((member) =>
    member.memberDid !== wiki.ownerDid && (member.role === 'admin' || member.role === 'contributor'),
  ).map((member) => member.memberDid))]
  const results = await runSettledWithConcurrency(writers, 4, async (did) => {
    const agent = await getRepoReadAgent(did)
    const [notes, history] = await Promise.all([listNotes(agent, did), listRecentRevisions(agent, did)])
    return {
      notes: notes.filter((note) => parseAtRecordUri(note.uri)?.did === did && note.wikiRef === wiki.uri),
      revisions: history.records.filter((revision) => parseAtRecordUri(revision.uri)?.did === did),
    }
  })
  const contributors = results.flatMap((result) => result.status === 'fulfilled' ? [result.value] : [])
  const notes = [...noteRecords, ...contributors.flatMap((repo) => repo.notes)]
  const uris = new Set(notes.map((note) => note.uri))
  const revisions = [...revisionRecords, ...contributors.flatMap((repo) =>
    repo.revisions.filter((revision) => uris.has(revision.noteRef)),
  )]
  return { noteRecords: notes, revisionRecords: revisions }
}

/** Follow the signed head's parent chain across contributor repositories. */
export async function loadLichenRevisionAncestors(
  revisions: Map<string, LichenRevisionRecord>,
  heads: Array<{ uri: string; latestRevisionUri: string | null }>,
  isCurrent: () => boolean = () => true,
): Promise<boolean> {
  const results = await runSettledWithConcurrency(heads, 4, async (note) => {
    if (!isCurrent()) return false
    let uri = note.latestRevisionUri
    const seen = new Set<string>()
    while (uri) {
      if (seen.has(uri)) return false
      seen.add(uri)
      let revision = revisions.get(uri)
      if (!revision) {
        const ref = parseAtRecordUri(uri)
        if (ref?.collection !== LICHEN_COLLECTIONS.noteRevision) return false
        if (!isCurrent()) return false
        const agent = await getRepoReadAgent(ref.did)
        if (!isCurrent()) return false
        const fetched = await readRevisionRecord(agent, uri)
        if (!fetched || fetched.uri !== uri || fetched.noteRef !== note.uri) return false
        revision = fetched
        revisions.set(uri, revision)
      }
      if (revision.noteRef !== note.uri) return false
      uri = revision.parentRevision ?? null
    }
    return true
  })
  return results.every((result) => result.status === 'fulfilled' && result.value)
}
