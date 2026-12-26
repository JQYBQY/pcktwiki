import { spawn } from 'node:child_process'
import { access, mkdtemp, mkdir, rm, rmdir } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { safeRepoPath } from './plan.mjs'

const shaPattern = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/
const gitTimeout = 60_000
const byteLimit = 8 * 1024 * 1024
const credentialsPattern = /https:\/\/[^\s/@]+@/gi

export function gitCommand(args, { input, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const { POCKET_SYNC_APP_PASSWORD: _password, POCKET_SYNC_WEBHOOK_SECRET: _secret, ...gitEnv } = env
    const child = spawn('git', args, {
      env: { ...gitEnv, GIT_TERMINAL_PROMPT: '0', GIT_LITERAL_PATHSPECS: '1' },
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    })
    const stdout = []
    const stderr = []
    let outputBytes = 0
    let exceeded = false
    const timer = setTimeout(() => child.kill(), gitTimeout)
    child.stdout.on('data', (chunk) => {
      outputBytes += chunk.length
      if (outputBytes > byteLimit) {
        exceeded = true
        child.kill()
        return
      }
      stdout.push(chunk)
    })
    child.stderr.on('data', (chunk) => { if (stderr.length < 16) stderr.push(chunk) })
    child.stdin.on('error', (error) => { if (error.code !== 'EPIPE') reject(error) })
    child.on('error', (error) => { clearTimeout(timer); reject(error) })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0 && !exceeded) resolve(Buffer.concat(stdout))
      else {
        const message = Buffer.concat(stderr).toString('utf8').trim().replace(credentialsPattern, 'https://[redacted]@')
        reject(new Error(exceeded ? 'Git output exceeded the bridge limit.' : message || 'Git did not finish successfully.'))
      }
    })
    child.stdin.end(input)
  })
}

// Git frames each --batch response as a header, the exact blob bytes, then LF.
// Count bytes before decoding so embedded newlines and Unicode stay intact.
async function readMarkdownBatch(git, batch, files) {
  if (!batch.length) return
  const input = batch.map(({ oid }) => oid).join('\n') + '\n'
  const output = await git(['cat-file', '--batch'], { input })
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let offset = 0
  for (const { file, header, size } of batch) {
    const start = offset + header.length
    const end = start + size
    if (output.toString('utf8', offset, start) !== header || output[end] !== 10) {
      throw new Error(`Unexpected Git blob response for ${file}.`)
    }
    files.set(file, decoder.decode(output.subarray(start, end)))
    offset = end + 1
  }
  if (offset !== output.length) throw new Error('Unexpected trailing Git blob data.')
}

export async function createGitRepository(location, { remote, pushRemote = remote, branch, directory = '' }) {
  const ref = `refs/heads/${branch}`
  await gitCommand(['check-ref-format', ref])
  if (branch.startsWith('-') || (directory && !safeRepoPath(directory))) throw new Error('Invalid Git branch or content directory.')
  await mkdir(location, { recursive: true })
  const initialized = await access(join(location, 'HEAD')).then(() => true, (error) => {
    if (error.code === 'ENOENT') return false
    throw error
  })
  if (!initialized) {
    const refs = (await gitCommand(['ls-remote', '--refs', '--exit-code', '--', remote, ref])).toString()
    const oid = refs.split('\t')[0]
    if (!shaPattern.test(oid)) throw new Error('Tangled did not advertise the configured branch.')
    await gitCommand(['init', '--quiet', '--bare', `--object-format=${oid.length === 64 ? 'sha256' : 'sha1'}`, location])
  }
  const git = (args, options) => gitCommand(['--git-dir', location, ...args], options)
  const prefix = directory ? `${directory}/` : ''
  const safeCommit = (oid) => {
    if (!shaPattern.test(oid)) throw new Error('Invalid Git commit ID.')
    return oid
  }
  const targetPath = (file) => {
    if (!safeRepoPath(file)) throw new Error('Invalid file path in the sync plan.')
    return `${prefix}${file}`
  }
  const treeSelector = directory ? ['--', directory] : []

  async function fetchHead() {
    await git(['fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--', remote, `+${ref}:refs/pckt-sync/remote`])
    return safeCommit((await git(['rev-parse', 'FETCH_HEAD'])).toString().trim())
  }

  async function snapshot(commit, previous) {
    safeCommit(commit)
    const files = new Map()
    const assets = new Map()
    const reserved = new Set()
    let batch = []
    let batchBytes = 0
    const records = (await git(['ls-tree', '-r', '-l', '-z', commit, ...treeSelector])).toString('utf8').split('\0')
    for (const record of records) {
      if (!record) continue
      const tab = record.indexOf('\t')
      const [mode, type, oid, rawSize] = record.slice(0, tab).trim().split(/\s+/)
      const path = record.slice(tab + 1)
      if (!path.startsWith(prefix)) continue
      const file = path.slice(prefix.length)
      if (!safeRepoPath(file)) continue
      if (type !== 'blob' || !['100644', '100755'].includes(mode)) {
        reserved.add(file)
        continue
      }
      const size = Number(rawSize)
      if (/\.md$/i.test(file)) {
        if (size > 900_000) throw new Error(`Markdown exceeds the Lichen record limit: ${file}`)
        const header = `${oid} blob ${size}\n`
        const bytes = header.length + size + 1
        if (batchBytes + bytes > byteLimit) {
          await readMarkdownBatch(git, batch, files)
          batch = []
          batchBytes = 0
        }
        batch.push({ file, oid, header, size })
        batchBytes += bytes
      } else {
        assets.set(file, { oid, size })
      }
    }
    await readMarkdownBatch(git, batch, files)
    const renames = new Map()
    if (previous && previous !== commit) {
      const fields = (await git(['diff', '--name-status', '-z', '-M', safeCommit(previous), commit, ...treeSelector])).toString('utf8').split('\0')
      for (let index = 0; index < fields.length && fields[index];) {
        const status = fields[index++]
        const file = fields[index++].slice(prefix.length)
        if (status.startsWith('R') || status.startsWith('C')) {
          const target = fields[index++].slice(prefix.length)
          if (status.startsWith('R') && /\.md$/i.test(file) && files.has(target)) renames.set(file, target)
        }
      }
    }
    return { files, assets, reserved, renames }
  }

  async function buildCommit(parent, changes, operation) {
    if (!changes.size) return parent
    const temp = await mkdtemp(join(tmpdir(), 'pckt-tangled-index-'))
    const index = join(temp, 'index')
    const env = {
      ...process.env, GIT_INDEX_FILE: index,
      GIT_AUTHOR_NAME: 'pckt.wiki', GIT_AUTHOR_EMAIL: 'sync@pckt.wiki',
      GIT_COMMITTER_NAME: 'pckt.wiki', GIT_COMMITTER_EMAIL: 'sync@pckt.wiki',
    }
    try {
      await git(['read-tree', safeCommit(parent)], { env })
      const rows = []
      for (const [file, data] of changes) {
        const path = targetPath(file)
        if (data === null) rows.push(`0 ${'0'.repeat(parent.length)}\t${path}\0`)
        else {
          const oid = safeCommit((await git(['hash-object', '-w', '--stdin'], { input: data, env })).toString().trim())
          rows.push(`100644 ${oid}\t${path}\0`)
        }
      }
      await git(['update-index', '-z', '--index-info'], { env, input: rows.join('') })
      const tree = safeCommit((await git(['write-tree'], { env })).toString().trim())
      const oid = safeCommit((await git(['commit-tree', tree, '-p', parent, '-m', `Sync Lichen wiki\n\nPocket-Sync-Id: ${operation}`], { env })).toString().trim())
      await git(['update-ref', 'refs/pckt-sync/pending', oid])
      return oid
    } finally {
      await rm(`${index}.lock`, { force: true })
      await rm(index, { force: true })
      await rmdir(temp)
    }
  }

  return {
    fetchHead, snapshot, buildCommit,
    isAncestor: async (from, to) => git(['merge-base', '--is-ancestor', safeCommit(from), safeCommit(to)]).then(() => true, () => false),
    readBlob: (oid) => git(['cat-file', 'blob', safeCommit(oid)]),
    push: (oid, dryRun = false) => git(['push', '--no-verify', '--porcelain', ...(dryRun ? ['--dry-run'] : []), '--', pushRemote, `${safeCommit(oid)}:${ref}`]),
  }
}
