import type { RepoReader } from '@pocket-app/atproto'
import { isDiscoverableWiki } from '@pocket-app/wiki'
import { listNotes, listRevisions } from '@/lib/atproto/lichen'
import { listPolicies } from '@/lib/atproto/collab'
import { COLLECTIONS } from './collections'
import { attachContentToNotes, buildNoteContents } from './revisions'
import { isSearchableNote } from './search'
import type { PublicWikiCacheEntry } from './wiki-cache'

export { resolveHandleToDid } from '@/lib/atproto/auth'
export { getRepoReadAgent } from '@/lib/atproto/pds'

async function readPages(agent: RepoReader, did: string, wikiUri: string) {
  const [notes, revisions] = await Promise.all([listNotes(agent, did), listRevisions(agent, did)])
  const records = notes.filter((note) => note.wikiRef === wikiUri)
  const uris = new Set(records.map((note) => note.uri))
  const scoped = revisions.filter((rev) => uris.has(rev.noteRef))
  return { pages: attachContentToNotes(records, buildNoteContents(scoped)), revisions: scoped }
}

export async function readArticle(agent: RepoReader, did: string, rkey: string, slug: string) {
  const { pages } = await readPages(agent, did, 'at://' + did + '/' + COLLECTIONS.wiki + '/' + rkey)
  const note = pages.find((item) => item.slug === slug)
  if (!note || note.status === 'deleted') throw new Error('No live note with slug ' + slug)
  if (!note.latestRevisionUri || note.damagedRevisions) throw new Error('Incomplete history for ' + slug)
  return note.content
}

export async function publicMirror(
  agent: RepoReader, handle: string, did: string, slug: string,
): Promise<PublicWikiCacheEntry> {
  const { data } = await agent.com.atproto.repo.getRecord({ repo: did, collection: COLLECTIONS.wiki, rkey: slug })
  const value = data.value as Record<string, unknown>
  if (data.uri !== 'at://' + did + '/' + COLLECTIONS.wiki + '/' + slug ||
    value.visibility !== 'public' || !isDiscoverableWiki(value)) {
    throw new Error('Cannot mirror a nonpublic or redirected wiki: ' + slug)
  }
  const policies = await listPolicies(agent, did)
  const archived = new Set(policies.filter((policy) => policy.wikiRef === data.uri)
    .flatMap((policy) => policy.archivedSlugs ?? []))
  const { pages, revisions } = await readPages(agent, did, data.uri)
  const heads = new Map(revisions.map((revision) => [revision.uri, revision]))
  const notesWithContent = pages.filter((note) => !archived.has(note.slug) && isSearchableNote(note))
  // A public fallback is a rendering snapshot. Never embed earlier versions or edit messages.
  const revisionRecords = notesWithContent.map((note) => {
    const head = note.latestRevisionUri && heads.get(note.latestRevisionUri)
    if (!head || note.damagedRevisions) throw new Error('Incomplete history for ' + note.slug)
    return { uri: head.uri, cid: '', noteRef: note.uri, createdAt: head.createdAt,
      diffFormat: 'full-text', diff: note.content }
  })
  const noteRecords = notesWithContent.map(({ content, latestRevisionUri, ...note }) => note)
  return {
    handle, slug, did, noteRecords, revisionRecords, notesWithContent, fetchedAt: Date.now(),
    wiki: {
      uri: data.uri, cid: data.cid ?? '', slug, name: String(value.name ?? slug), visibility: 'public',
      ownerDid: did, language: String(value.language ?? 'en'), createdAt: String(value.createdAt ?? ''),
      headerImage: value.headerImage,
      theme: value.theme === 'light' || value.theme === 'dark' ? value.theme : undefined,
    },
  }
}

export { createBulkReader } from './bulk-reader-server'
