import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { syncWiki } from './bridge.mjs'
import { createGitRepository, gitCommand } from './git.mjs'
import { createMediaSync } from './media.mjs'
import { digest, mergeText, planSync } from './plan.mjs'
import { parseTangledPush } from './webhook.mjs'

test('merges separate edits and stops overlapping edits and delete/edit races', () => {
  assert.deepEqual(mergeText('red\ngreen\nblue\n', 'RED\ngreen\nblue\n', 'red\ngreen\nBLUE\n'), {
    text: 'RED\ngreen\nBLUE\n',
  })
  assert.ok(mergeText('red', 'blue', 'green').conflict)
  assert.ok(mergeText('red', null, 'green').conflict)
  assert.ok(mergeText(null, 'Git', 'Lichen').conflict)
})

test('keeps the note identity through Git renames and refuses duplicate slugs', () => {
  const note = { uri: 'at://did:plc:example/wiki.lichen.note/3abc', slug: 'home', head: 'r1', content: 'same' }
  const previous = { pages: [{ path: 'home.md', slug: note.slug, noteUri: note.uri, text: 'same' }] }
  const renamed = { files: new Map([['guide/start.md', 'same']]), renames: new Map([['home.md', 'guide/start.md']]) }
  const { pages, conflicts } = planSync(previous, renamed, [note])
  assert.deepEqual(conflicts, [])
  assert.equal(pages[0].path, 'guide/start.md')
  assert.equal(pages[0].noteUri, note.uri)
  assert.equal(pages[0].wikiWrite, false)
  assert.ok(planSync({ pages: [] }, {
    files: new Map([['a/home.md', 'same'], ['b/Home.md', 'same']]), renames: new Map(),
  }, [note]).conflicts.length)
})

test('only accepts authentic pushes for the configured repository and branch', () => {
  const config = { secret: 'test secret', repoDid: 'did:plc:repo', owner: 'did:plc:owner', repoName: 'wiki', branch: 'sync' }
  const commit = 'ab'.repeat(20)
  function deliver(payload, overrides = {}, append = '') {
    const raw = Buffer.from(JSON.stringify(payload))
    const signature = createHmac('sha256', config.secret).update(raw).digest('hex')
    return parseTangledPush({
      'x-tangled-signature-256': `sha256=${signature}`, 'x-tangled-event': 'push', 'x-tangled-delivery': 'test-123', ...overrides,
    }, Buffer.concat([raw, Buffer.from(append)]), config)
  }
  const payload = { after: commit, ref: 'refs/heads/sync', repository: { full_name: 'did:plc:owner/wiki' } }
  assert.deepEqual(deliver(payload), { status: 202, id: 'test-123', commit })
  const current = { ...payload, repository: { full_name: 'did:plc:owner/3reporKey', name: 'wiki', owner: { did: 'did:plc:owner' } } }
  assert.equal(deliver(current).status, 202)
  assert.equal(deliver({ ...current, repository: { ...current.repository, name: 'other' } }).status, 403)
  assert.equal(deliver(payload, {}, ' ').status, 401)
  assert.equal(deliver({ ...payload, ref: 'refs/heads/main' }).status, 204)
  assert.equal(deliver({ ...payload, repository: { did: 'did:plc:other' } }).status, 403)
  assert.equal(deliver(payload, { 'x-tangled-delivery': '../state' }).status, 400)
})

async function temporaryDirectory(t) {
  const temporaryRoot = await realpath(tmpdir())
  const root = await mkdtemp(join(temporaryRoot, 'pckt-sync-test-'))
  t.after(async () => {
    const path = await realpath(root)
    assert.equal(dirname(path), temporaryRoot)
    await rm(path, { recursive: true })
  })
  return root
}

test('snapshots repeated, empty and Unicode blobs across the Git output limit', async (t) => {
  const root = await temporaryDirectory(t)
  const git = (args, input) => gitCommand(['-C', root, ...args], { input }).then((result) => result.toString().trim())
  await git(['init', '--bare', '--quiet', '--object-format=sha1'])
  const repo = await createGitRepository(root, { branch: 'wiki' })
  const blob = (data) => git(['hash-object', '-w', '--stdin'], data)
  const tree = (entries) => git(['mktree'], entries.map(([name, oid]) => `100644 blob ${oid}\t${name}\n`).join(''))
  const large = 'x'.repeat(900_000)
  const text = 'Caf\u00e9\n\u{1f30a}\nwithout trailing LF'
  const oid = await blob(large)
  const repeated = Array.from({ length: 10 }, (_, i) => [`${i}.md`, oid])
  const entries = [...repeated, ['empty.md', await blob('')], ['note.md', await blob(text)]]
  const { files } = await repo.snapshot(await tree(entries))
  assert.deepEqual([...files.keys()], entries.map(([name]) => name))
  for (const [name] of repeated) assert.equal(files.get(name), large)
  assert.equal(files.get('empty.md'), '')
  assert.equal(files.get('note.md'), text)

  const invalid = await tree([['invalid.md', await blob(Buffer.from([0xff]))]])
  await assert.rejects(repo.snapshot(invalid), /encoded data|utf-8/i)
  const oversized = await tree([['large.md', await blob(large + '!')]])
  await assert.rejects(repo.snapshot(oversized), /exceeds the Lichen record limit/)
})

test('shares Lichen images per sync and fails closed on conflicts and unavailable files', async (t) => {
  const url = '/blob/did:plc:example/abc123'
  const image = Buffer.from('image')
  const path = `attachments/${digest(image)}.png`
  const request = t.mock.method(globalThis, 'fetch', async () => new Response(image, {
    headers: { 'content-type': 'image/png' },
  }))
  const git = { assets: new Map(), reserved: new Set() }
  const start = () => createMediaSync({}, git, {})
  const normalize = (media) => Promise.all([
    media.normalizeNote({ uri: 'one', content: `![one](${url})` }, 'one.md'),
    media.normalizeNote({ uri: 'two', content: `![two](https://lichen.wiki${url})` }, 'guide/two.md'),
  ])
  const media = start()
  const [one, two] = await normalize(media)
  assert.equal(request.mock.callCount(), 1)
  assert.equal(one.content, `![one](${path})`)
  assert.equal(two.content, `![two](../${path})`)
  assert.deepEqual([...media.exports], [[path, image]])
  git.reserved.add(path)
  await assert.rejects(normalize(start()), /conflicts with Lichen attachment/)
  git.reserved.clear()
  request.mock.mockImplementationOnce(async () => new Response(null, { status: 503 }))
  await assert.rejects(normalize(start()), /Could not read an image/)
  await normalize(start())
  assert.equal(request.mock.callCount(), 4)
})

test('syncs in both directions and resumes a failed push without publishing again', async (t) => {
  const root = await temporaryDirectory(t)
  const remote = join(root, 'remote.git')
  const repo = join(root, 'author')
  const author = (...args) => gitCommand(['-C', repo, '-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args])
  await gitCommand(['init', '--quiet', '--bare', '--object-format=sha256', remote])
  await gitCommand(['init', '--quiet', '--object-format=sha256', '--initial-branch=wiki-sync', repo])
  await mkdir(join(repo, 'pages'))
  await writeFile(join(repo, 'pages', 'home.md'), 'Git start\n')
  await writeFile(join(repo, 'README.md'), 'Outside the content folder\n')
  await author('add', '.')
  await author('commit', '--quiet', '-m', 'Seed wiki')
  await author('push', '--quiet', remote, 'wiki-sync')

  const git = await createGitRepository(join(root, 'bridge.git'), { remote, branch: 'wiki-sync', directory: 'pages' })
  let state = { gitCommit: null, pages: [], pending: null }
  let saved
  let writes = 0
  let reserves = 0
  const records = new Map()
  const lichen = {
    snapshot: async () => structuredClone([...records.values()]),
    reserve: async (page) => ({ noteUri: page.noteUri ?? `note-${++reserves}`, actor: 'did:plc:editor' }),
    apply: async (page) => {
      const head = `revision-${++writes}`
      records.set(page.write.noteUri, { uri: page.write.noteUri, head, slug: page.slug, content: page.wikiText, rawContent: page.wikiText, deleted: page.text === null })
      return head
    },
    upload: async () => { throw new Error('Unexpected upload') },
  }
  const run = (apply, adapter = git) => syncWiki({ state, save: async () => { saved = structuredClone(state) }, git: adapter, lichen, apply })
  assert.deepEqual((await run(false)).wikiChanges, ['home.md'])
  assert.equal(writes, 0)
  await run(true)
  assert.equal(state.gitCommit.length, 64)
  const note = records.get('note-1')
  assert.equal(note.content, 'Git start\n')
  await rename(join(repo, 'pages', 'home.md'), join(repo, 'pages', 'guide.md'))
  await writeFile(join(repo, 'pages', 'new.md'), 'New note\n')
  await author('add', '.')
  await author('commit', '--quiet', '-m', 'Rename page and add a note')
  await author('push', '--quiet', remote, 'wiki-sync')
  note.content = note.rawContent = 'Wiki edit\n'
  note.head = 'wiki-revision'

  const failing = { ...git, push: async (oid, dryRun) => {
    if (dryRun) return git.push(oid, true)
    throw new Error('Connection interrupted')
  } }
  await assert.rejects(run(true, failing), /Connection interrupted/)
  assert.equal(writes, 2)
  state = saved
  assert.ok((await run(false)).pending)
  await run(true)
  assert.equal(writes, 2)
  assert.equal(state.pending, null)
  assert.equal(state.pages.find((page) => page.path === 'guide.md').noteUri, 'note-1')
  assert.equal((await git.snapshot(state.gitCommit)).files.get('guide.md'), 'Wiki edit\n')
  assert.equal((await gitCommand(['--git-dir', remote, 'show', 'wiki-sync:README.md'])).toString(), 'Outside the content folder\n')
  await run(true)
  assert.equal(writes, 2)
})
