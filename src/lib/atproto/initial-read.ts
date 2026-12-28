import { readBulkSnapshot } from './bulk-reader'
import { matchesBulkReader, type BulkReaderSnapshot } from '@/lib/lichen/bulk-reader'
import { startHandleLookup } from './initial-handle'
import type { RepoReader } from '@pocket-app/atproto'
import { publicNoteHeads } from '@/lib/lichen/appview-notes'
import { COLLECTIONS } from '@/lib/lichen/collections'
import { isWikiTrashed } from '@/lib/lichen/wiki-trash'
import { getWikiBySlug, listNotes, listRecentRevisions, type RevisionScan } from './lichen'
import { listPolicies } from './collab'
import { resolveHandleToDid } from './auth'
import { getRepoReadAgent } from './pds'

// Anonymous first navigation only. Transfer the live requests once, by
// verified account, same PDS reader, route and read mode. Never cache results
// across navigations or pass these reads to an authenticated session.
function start(agent: RepoReader, did: string, slug: string, history: boolean, current: () => boolean,
  bulk?: Promise<BulkReaderSnapshot | null>) {
  const expected = 'at://' + did + '/' + COLLECTIONS.wiki + '/' + slug
  const scan: RevisionScan | undefined = history ? { records: [], seen: new Set() } : undefined
  const known = new Set<string>()
  let ready!: () => void
  const large = new Promise<void>(resolve => { ready = resolve })
  const wiki = bulk
    ? bulk.then(snapshot => snapshot?.wiki ?? getWikiBySlug(agent, did, slug))
    : getWikiBySlug(agent, did, slug)
  const readPolicies = () => listPolicies(agent, did).catch(() => null)
  const policies = bulk ? bulk.then(snapshot => snapshot?.policies ?? readPolicies()) : readPolicies()
  function readNotes() {
    return listNotes(agent, did, current, note => {
      if (note.wikiRef !== expected) return
      known.add(note.uri)
      if (known.size === 101) ready()
    })
  }
  const notes = bulk ? bulk.then(snapshot => {
    if (!snapshot) return readNotes()
    for (const note of snapshot.notes) known.add(note.uri)
    return snapshot.notes
  }) : readNotes()
  const readRevisions = () => listRecentRevisions(agent, did, { isCurrent: current, scan })
  const revisions = bulk
    ? bulk.then(snapshot => snapshot ? { records: snapshot.revisions, complete: false, cursor: undefined } : readRevisions())
    : readRevisions()
  const heads = Promise.all([wiki, policies, bulk]).then(([w, policy, snapshot]) => {
    if (!current() || !policy || w?.visibility !== 'public' || w.uri !== expected ||
        w.redirectSlug || isWikiTrashed(w)) return
    return snapshot ? [] : publicNoteHeads(expected, current)
  })
  // A navigation may be abandoned before the owner of these promises mounts.
  void Promise.all([notes, revisions, heads]).catch(() => {})
  return { agent, did, slug, history, scan, known, large, notes, wiki, revisions, policies, heads, bulk }
}

let pending: { read: ReturnType<typeof start>; bind: (active: () => boolean) => void; valid: () => boolean } | undefined
let claimed = false

export async function warmReader(handle: string, slug: string, history: boolean) {
  if (claimed || !navigator.onLine) return
  const read = !history && import.meta.env.VITE_WIKI_BULK === '1'
    ? readBulkSnapshot(handle.toLowerCase(), slug) : undefined
  const release = startHandleLookup(handle)
  const path = location.pathname
  const did = await resolveHandleToDid(handle).finally(release)
  const agent = await getRepoReadAgent(did)
  if (claimed || path !== location.pathname || !navigator.onLine) return
  let active = () => path === location.pathname && navigator.onLine
  const bulk = read?.then(snapshot =>
    snapshot && matchesBulkReader(snapshot, handle.toLowerCase(), did, slug) ? snapshot : null,
  ).catch(() => null)
  const initial = start(agent, did, slug, history, () => active(), bulk)
  const timer = setTimeout(() => { active = () => false; pending = undefined }, 5000)
  pending = { read: initial, valid: active, bind(check) { clearTimeout(timer); active = check } }
}

export function takeInitialRead(agent: RepoReader, did: string, slug: string, history: boolean,
  guest: boolean, current: () => boolean) {
  claimed = true
  const slot = pending
  pending = undefined
  if (!slot) return
  const { read } = slot
  if (!guest || !slot.valid() || read.agent !== agent || read.did !== did ||
      read.slug !== slug || read.history !== history) {
    slot.bind(() => false)
    return
  }
  slot.bind(current)
  return read
}
