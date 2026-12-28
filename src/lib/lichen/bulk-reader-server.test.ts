import type { LichenNoteHead } from '@pocket-app/wiki/discovery'
import { expect, it } from 'vitest'
import { createBulkReader } from './bulk-reader-server'
import { bulkReaderPath, matchesBulkReader } from './bulk-reader'

const owner = 'did:plc:aaaaaaaaaaaaaaaaaaaaaaaa'
const writer = 'did:plc:bbbbbbbbbbbbbbbbbbbbbbbb'
const ownerPds = 'https://owner.pds.example'
const writerPds = 'https://writer.pds.example'
const handle = 'atlas.example'
const slug = 'atlas'
const root = `at://${owner}/wiki.lichen.wiki/${slug}`
const date = '2026-08-01T12:00:00Z'
const cid = 'bafyreicjclx66vstawgvawlzrk5sdbjemxmhfheq7guvenfcf7h6kfope4'

function stub(options: { private?: boolean; blocked?: boolean; partial?: boolean } = {}) {
  const rows = new Map<string, { uri: string; cid: string; value: object }>()
  function add(did: string, collection: string, segment: string, value: object) {
    const uri = `at://${did}/wiki.lichen.${collection}/${segment}`
    rows.set(uri, { uri, cid, value: { createdAt: date, ...value } })
    return uri
  }

  const heads: Array<LichenNoteHead & { wiki: string; content: string }> = []
  for (const [page, body] of [
    ['home', 'Welcome'],
    ['staged', '---\nstatus: draft\n---\nUnpublished'],
    ['archived', 'Archived text'],
    ['removed', 'Deleted text'],
    ['member', 'Contributor text'],
  ]) {
    const did = page === 'member' ? writer : owner
    const note = add(did, 'note', page, { wikiRef: root, slug: page, title: page })
    const head = add(did, 'noteRevision', page, {
      noteRef: note, diff: body, diffFormat: 'full-text', status: page === 'removed' ? 'deleted' : 'live',
    })
    heads.push({ uri: note, wiki: root, title: page, slug: page, latestRevisionUri: head, updatedAt: date,
      content: body, status: page === 'removed' ? 'deleted' : 'live' })
  }
  add(owner, 'wiki', slug, { visibility: options.private ? 'private' : 'public', name: 'Atlas' })
  const policy = `at://${owner}/wiki.pckt.policy/atlas`
  rows.set(policy, { uri: policy, cid, value: { wikiRef: root, archivedSlugs: ['archived'], createdAt: date } })

  let ownerHead = cid
  let indexTime = date
  const seen: string[] = []
  const service = createBulkReader([{
    handle, did: owner, slug, repos: { [owner]: ownerPds, ...(options.blocked ? {} : { [writer]: writerPds }) },
  }], async (input, init) => {
    const req = new Request(input, init)
    const { hostname, pathname, searchParams } = new URL(req.url)
    expect(req.headers.has('authorization')).toBe(false)
    expect(req.redirect).toBe('error')
    seen.push(hostname + pathname)
    if (hostname === 'plc.directory') {
      const did = decodeURIComponent(pathname.slice(1))
      return Response.json({ id: did, alsoKnownAs: ['at://' + handle],
        service: [{ id: '#atproto_pds', serviceEndpoint: did === owner ? ownerPds : writerPds }] })
    }
    if (pathname.endsWith('sync.getLatestCommit')) {
      return Response.json({ cid: searchParams.get('did') === owner ? ownerHead : cid, rev: '3lw5nnb4xdj2h' })
    }
    if (pathname.endsWith('lichen.getWiki')) {
      return Response.json({ uri: root, did: owner, slug, noteCount: 4, updatedAt: indexTime })
    }
    if (pathname.endsWith('lichen.listNotes')) return Response.json({ notes: options.partial ? heads.slice(0, -1) : heads })
    if (pathname.endsWith('lichen.getNote')) return Response.json(heads.find(head => head.uri === searchParams.get('uri')))
    const scope = `at://${searchParams.get('repo')}/${searchParams.get('collection')}/`
    if (pathname.endsWith('repo.listRecords')) {
      return Response.json({ records: [...rows.values()].filter(row => row.uri.startsWith(scope)) })
    }
    const row = rows.get(scope + searchParams.get('rkey'))
    return row ? Response.json(row) : new Response(null, { status: 404 })
  })

  return {
    service, seen,
    entry: service.lookup(bulkReaderPath(handle, slug))!,
    changeOwner() { ownerHead = cid.replace(/4$/, '5') },
    changeIndex() { indexTime = '2026-08-01T12:00:10Z' },
  }
}

it('indexes contributor content, omits hidden bodies, and checks freshness without rescanning on warm visits', async () => {
  const { service, entry, seen, changeOwner } = stub()
  expect(service.lookup(bulkReaderPath('unlisted.example', slug))).toBeUndefined()
  await service.warm()
  seen.length = 0
  const [first, second] = await Promise.all([entry.read(), entry.read()])
  expect(first).toBe(second)
  expect(first && matchesBulkReader(first, handle, owner, slug)).toBe(true)
  expect(first?.notes.map(note => note.slug)).toEqual(['home', 'member'])
  expect(first?.revisions.map(row => row.snapshot)).toEqual(['Welcome', 'Contributor text'])
  expect(first?.recentChanges.map(row => row.note.slug)).toEqual(['home', 'member'])
  expect(seen).toHaveLength(5)
  expect(seen.some(path => path.endsWith('listNotes') || path.endsWith('repo.listRecords'))).toBe(false)
  changeOwner()
  expect(await entry.read()).toBeNull()
  await entry.warm()
})

it('withdraws the cached response when the Lichen update stamp changes', async () => {
  const { service, entry, changeIndex } = stub()
  await service.warm()
  expect((await entry.read())?.wiki.uri).toBe(root)
  changeIndex()
  expect(await entry.read()).toBeNull()
  await entry.warm()
})

it.each([{ private: true }, { blocked: true }, { partial: true }])('uses the paginated fallback for %j', async options => {
  const { service, entry, seen } = stub(options)
  await service.warm()
  expect(await entry.read()).toBeNull()
  expect(seen.some(path => path.startsWith('writer.pds.example/'))).toBe(false)
})
