import { parseAtRecordUri } from '@pocket-app/atproto'
import { LICHEN_COLLECTIONS } from '@pocket-app/wiki'
import { listLichenNoteHeads, readLichenNote } from '@pocket-app/wiki/discovery'
import { listNotes, listRecentRevisions, readNoteRecord, readRevisionRecord } from '@/lib/atproto/lichen'
import { getRepoReadAgent } from '@/lib/atproto/pds'
import { runSettledWithConcurrency } from '@/lib/concurrency'
import type { LichenMembershipRecord, LichenNoteRecord, LichenRevisionRecord, LichenWikiRecord } from '@/types/lichen'
import { buildNoteContents } from '@/lib/lichen/revisions'

/**
 * The Lichen AppView can see contributor-owned records that an owner PDS
 * listing cannot. Use its heads to find those records, and verify the note
 * and revision against the repos that actually contain them.
 */
export async function mergeLichenAppViewNotes(
  wiki: LichenWikiRecord,
  noteRecords: LichenNoteRecord[],
  revisionRecords: LichenRevisionRecord[],
) {
  if (wiki.visibility !== 'public') return { noteRecords, revisionRecords }
  const signal = AbortSignal.timeout(4000)
  const heads = await listLichenNoteHeads(wiki.uri, signal).catch(() => [])
  if (!heads.length) return { noteRecords, revisionRecords }
  const notes = new Map(noteRecords.map((note) => [note.uri, note]))
  const revisions = new Map(revisionRecords.map((revision) => [revision.uri, revision]))
  const content = buildNoteContents(revisionRecords)
  const results = await runSettledWithConcurrency(heads, 6, async (head) => {
    const ref = parseAtRecordUri(head.uri)
    const target = parseAtRecordUri(head.latestRevisionUri)
    if (!ref || !target) return null
    const direct = content.get(head.uri)
    const directTitle = direct?.title ?? notes.get(head.uri)?.title
    const statusMatches = (direct?.status ?? 'live') === (head.status ?? 'live')
    if (direct?.latestRevisionUri === head.latestRevisionUri && !direct.damaged.length &&
      directTitle === head.title && statusMatches) return null
    const directHead = direct?.latestRevisionUri && revisions.get(direct.latestRevisionUri)
    if (directHead && Date.parse(directHead.createdAt) > Date.parse(head.updatedAt)) return null
    const [note, revision, indexed] = await Promise.all([
      notes.get(head.uri) ?? getRepoReadAgent(ref.did).then((agent) => readNoteRecord(agent, head.uri)),
      revisions.get(head.latestRevisionUri) ?? getRepoReadAgent(target.did).then((agent) => readRevisionRecord(agent, head.latestRevisionUri)),
      head.status === 'deleted' ? null : readLichenNote(head.uri, signal),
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

export async function mergePrivateWikiNotes(
  wiki: LichenWikiRecord,
  noteRecords: LichenNoteRecord[],
  revisionRecords: LichenRevisionRecord[],
  memberships: LichenMembershipRecord[],
  viewerDid: string | null,
) {
  const members = memberships.filter((membership) => membership.wikiRef === wiki.uri)
  const canRead = viewerDid && (viewerDid === wiki.ownerDid || members.some((member) => member.memberDid === viewerDid))
  if (!canRead) return { noteRecords, revisionRecords }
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
): Promise<boolean> {
  const results = await runSettledWithConcurrency(heads, 4, async (note) => {
    let uri = note.latestRevisionUri
    const seen = new Set<string>()
    while (uri) {
      if (seen.has(uri)) return false
      seen.add(uri)
      let revision = revisions.get(uri)
      if (!revision) {
        const ref = parseAtRecordUri(uri)
        if (ref?.collection !== LICHEN_COLLECTIONS.noteRevision) return false
        const fetched = await readRevisionRecord(await getRepoReadAgent(ref.did), uri)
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
