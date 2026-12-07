import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { link, mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { syncWiki } from './tangled-sync/bridge.mjs'
import { createGitRepository } from './tangled-sync/git.mjs'
import { createLichenClient } from './tangled-sync/lichen.mjs'
import { parseTangledPush } from './tangled-sync/webhook.mjs'

const [command, configFile] = process.argv.slice(2)
if (!configFile || !['plan', 'sync', 'serve', 'status'].includes(command)) {
  console.log('Usage: npm run tangled:sync -- <plan|sync|serve|status> <connection.json>')
  process.exitCode = configFile || (command && command !== '--help') ? 2 : 0
} else {
  await run().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}

async function readJson(file) { return JSON.parse(await readFile(file, 'utf8')) }

async function lockDirectory(path) {
  const lock = join(path, 'lock')
  try { await writeFile(lock, String(process.pid), { flag: 'wx', mode: 0o600 }) } catch (error) {
    if (error.code !== 'EEXIST') throw error
    const pid = Number(await readFile(lock, 'utf8'))
    if (!Number.isInteger(pid) || pid <= 0) throw new Error(`Check the stale bridge lock at ${lock}.`)
    try { process.kill(pid, 0) } catch (cause) {
      if (cause.code !== 'ESRCH') throw cause
      throw new Error(`The previous bridge process is gone. Remove its lock at ${lock} and retry.`)
    }
    throw new Error('Another process is using this sync connection.')
  }
  return () => rm(lock, { force: true })
}

async function run() {
  const configPath = resolve(configFile)
  const config = await readJson(configPath)
  const { repoDid, wiki, branch, directory = '', stateDir, pushRemote } = config
  const did = /^did:[a-z]+:[A-Za-z0-9._:%-]+$/
  if (!did.test(repoDid ?? '') || !/^at:\/\/did:[a-z]+:[a-zA-Z0-9._:%-]+\/wiki\.lichen\.wiki\/[\w~.:-]+$/.test(wiki ?? '') ||
    typeof branch !== 'string' || !branch || typeof stateDir !== 'string' || !stateDir ||
    typeof directory !== 'string' || (pushRemote && !/^(?:ssh:\/\/git@|git@)[A-Za-z0-9.:-]+(?::|\/)\S+$/.test(pushRemote))) {
    throw new Error('Configure repoDid, a public Lichen wiki AT-URI, branch, and stateDir. pushRemote must be a Tangled Git SSH URL.')
  }
  const location = resolve(dirname(configPath), stateDir)
  const stateFile = join(location, 'state.json')
  const connection = { repoDid, wiki, branch, directory }
  async function load() {
    const state = await readJson(stateFile).catch((error) => {
      if (error.code !== 'ENOENT') throw error
      return { version: 1, connection, gitCommit: null, pages: [], pending: null }
    })
    if (state.version !== 1 || Object.keys(connection).some((key) => state.connection?.[key] !== connection[key])) {
      throw new Error('This state directory belongs to another sync connection.')
    }
    return state
  }
  if (command === 'status') {
    const state = await load()
    console.log(JSON.stringify({ connection, commit: state.gitCommit, pages: state.pages.length, pending: state.pending?.id ?? null }, null, 2))
    return
  }

  const index = await fetch(`https://api.tangled.org/xrpc/org.tangled.repo.getRepoByRepoDid?${new URLSearchParams({ repoDid })}`, {
    signal: AbortSignal.timeout(10_000),
  })
  if (!index.ok) throw new Error(`Tangled could not resolve the configured repository (${index.status}).`)
  const { uri, value } = await index.json()
  const legacy = uri?.includes('/sh.tangled.repo/')
  const owner = value?.declaration?.owner ?? (legacy ? uri.split('/')[2] : null)
  const repoName = value?.declaration?.name ?? (legacy ? (value?.name ?? uri.split('/').at(-1)) : null)
  if (!did.test(owner ?? '') || !/^[\w.-]+$/.test(repoName ?? '') || value?.visibility === 'private' ||
    (legacy ? value?.repoDid !== repoDid : uri !== `at://${repoDid}/org.tangled.repo.manifest/self`)) {
    throw new Error('The configuration must identify a public Tangled repository.')
  }
  const webhookRepo = config.webhookRepo ?? (legacy ? uri.slice('at://'.length).replace('/sh.tangled.repo/', '/') : undefined)
  if (webhookRepo !== undefined && (typeof webhookRepo !== 'string' || !webhookRepo.startsWith(`${owner}/`) ||
    !/^[\w~.:-]+$/.test(webhookRepo.slice(owner.length + 1)))) throw new Error('webhookRepo must be the signed owner DID and repository record key.')
  await mkdir(location, { recursive: true, mode: 0o700 })
  const unlock = await lockDirectory(location)
  try {
    const state = await load()
    async function save() {
      const temporary = join(location, `state-${randomUUID()}.tmp`)
      await writeFile(temporary, JSON.stringify(state, null, 2), { mode: 0o600 })
      await rename(temporary, stateFile)
    }
    const git = await createGitRepository(join(location, 'repo.git'), {
      remote: `https://tangled.org/${repoDid}`,
      pushRemote: pushRemote ?? `git@tangled.org:${owner}/${repoName}`, branch, directory,
    })
    const lichen = createLichenClient(wiki, {
      service: process.env.POCKET_SYNC_PDS, handle: process.env.POCKET_SYNC_HANDLE,
      password: process.env.POCKET_SYNC_APP_PASSWORD,
    })
    const sync = (apply, commit) => syncWiki({ state, save, git, lichen, apply, commit })
    if (command !== 'serve') {
      const result = await sync(command === 'sync')
      console.log(JSON.stringify(result, null, 2))
      if (result.conflicts?.length) process.exitCode = 2
      return
    }
    const secret = process.env.POCKET_SYNC_WEBHOOK_SECRET
    if (!secret) throw new Error('Set POCKET_SYNC_WEBHOOK_SECRET before enabling the signed webhook listener.')
    await serve({ config, secret, repoDid, repoName, owner, webhookRepo, branch, sync, location, state })
  } finally {
    await unlock()
  }
}

async function serve({ config, secret, repoDid, repoName, owner, webhookRepo, branch, sync, location, state }) {
  const inbox = join(location, 'deliveries')
  const completed = join(location, 'complete')
  await Promise.all([mkdir(inbox, { recursive: true }), mkdir(completed, { recursive: true })])
  let applying
  const done = (file) => stat(join(completed, file)).then(() => true, (error) => {
    if (error.code === 'ENOENT') return false
    throw error
  })

  function drain() {
    if (applying) return
    applying = (async () => {
      const queued = []
      for (const file of await readdir(inbox)) {
        if (!/^[\w-]+\.json$/.test(file)) continue
        if (await done(file)) {
          await rm(join(inbox, file), { force: true })
          continue
        }
        queued.push({ file, ...await readJson(join(inbox, file)) })
      }
      queued.sort((a, b) => a.receivedAt - b.receivedAt)
      // Pushes can arrive out of order. Read the current branch with the
      // queued operation in hand and confirm that its anchor is in history.
      const result = await sync(true, state.pending ? undefined : queued.at(-1)?.commit)
      if (result.conflicts?.length) {
        console.error(JSON.stringify({ conflicts: result.conflicts }))
        return
      }
      for (const delivery of queued) {
        await rename(join(inbox, delivery.file), join(completed, delivery.file))
      }
    })().catch((error) => { console.error(error.message) }).finally(() => { applying = undefined })
  }

  const server = createServer(async (request, response) => {
    if (request.method !== 'POST' || request.url !== '/tangled/push') {
      response.writeHead(404).end()
      return
    }
    try {
      const chunks = []
      let bytes = 0
      for await (const chunk of request) {
        bytes += chunk.length
        if (bytes > 128 * 1024) {
          response.writeHead(413).end()
          return
        }
        chunks.push(chunk)
      }
      const result = parseTangledPush(request.headers, Buffer.concat(chunks), { secret, repoDid, repoName, owner, webhookRepo, branch })
      if (!result.id) {
        response.writeHead(result.status).end()
        return
      }
      const file = `${result.id}.json`
      if (!await done(file)) {
        const temporary = join(location, `delivery-${randomUUID()}.tmp`)
        await writeFile(temporary, JSON.stringify({ commit: result.commit, receivedAt: Date.now() }), { mode: 0o600 })
        try {
          // A hard link publishes the fully written delivery and refuses to
          // replace an existing delivery with the same identifier.
          await link(temporary, join(inbox, file))
        } catch (error) {
          if (error.code !== 'EEXIST') throw error
        } finally { await rm(temporary, { force: true }) }
      }
      response.writeHead(202).end()
      drain()
    } catch (error) {
      console.error(error.message)
      response.writeHead(503).end()
    }
  })
  const poll = config.pollSeconds ?? 60
  if (!Number.isInteger(poll) || poll <= 0) throw new Error('pollSeconds must be a positive integer.')
  const interval = setInterval(drain, poll * 1000)
  try {
    await new Promise((accept, reject) => {
      server.once('error', reject)
      server.listen(config.port ?? 8789, '127.0.0.1', accept)
    })
    console.log(`Listening for signed Tangled pushes on http://127.0.0.1:${server.address().port}/tangled/push`)
    drain()
    await new Promise((accept) => {
      const shutdown = () => server.close(accept)
      process.once('SIGINT', shutdown)
      process.once('SIGTERM', shutdown)
    })
  } finally {
    clearInterval(interval)
    await applying
  }
}
