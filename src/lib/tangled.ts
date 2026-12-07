import { fetchPublicQuery, parseAtRecordUri } from '@pocket-app/atproto'
import { resolveHandleToDid } from '@/lib/atproto/auth'

const INDEX = 'https://api.tangled.org'
const MANIFEST = 'org.tangled.repo.manifest'
const LEGACY_REPO = 'sh.tangled.repo'
const MAX_PREVIEW_BYTES = 256 * 1024
const DID = /^did:[a-z]+:[A-Za-z0-9._:%-]+$/

export interface TangledRepo {
  did: string
  owner: string
  name: string
  description: string
  knot?: string
  defaultBranch?: string
}
export interface TangledEntry { name: string; mode: string; size: number }
export interface TangledCommit { hash: string; message: string; author?: { name?: string; when?: string } }

function xrpc(origin: string, method: string, params: Record<string, string>, signal?: AbortSignal) {
  return fetchPublicQuery(`${origin}/xrpc/${method}?${new URLSearchParams(params)}`, {
    signal, credentials: 'omit', referrerPolicy: 'no-referrer',
  }).then((response) => {
    if (!response.ok) throw new Error(`Tangled request failed (${response.status}).`)
    return response
  })
}

function normalizeRepo(row: {
  uri: string
  value: {
    declaration?: { owner?: string; name?: string }
    repoDid?: string; name?: string; description?: string; knot?: string; visibility?: string
  }
  knot?: string; defaultBranch?: string
}): TangledRepo | null {
  const ref = parseAtRecordUri(row.uri)
  const value = row.value
  if (!ref || !value || value.visibility === 'private' ||
    (ref.collection !== MANIFEST && ref.collection !== LEGACY_REPO)) return null
  const modern = ref.collection === MANIFEST
  const owner = modern ? value.declaration?.owner : ref.did
  const name = modern ? value.declaration?.name : (value.name ?? ref.rkey)
  const did = modern ? ref.did : value.repoDid
  if (!owner || !did || !DID.test(owner) || !DID.test(did) || !name || !/^[\w.-]+$/.test(name)) return null
  return { owner, did, name, description: value.description ?? '', knot: row.knot ?? value.knot, defaultBranch: row.defaultBranch }
}

export async function searchTangledRepos(query: string, signal?: AbortSignal, cursor?: string) {
  const params = { q: query, nsid: MANIFEST, limit: '24', ...(cursor ? { cursor } : {}) }
  const response = await xrpc(INDEX, 'org.tangled.search.query', params, signal)
  const data: { hits: Parameters<typeof normalizeRepo>[0][]; cursor?: string } = await response.json()
  return { repos: data.hits.map(normalizeRepo).filter((repo): repo is TangledRepo => repo !== null), cursor: data.cursor }
}

type TangledLocation = { owner: string; name: string } | { repoDid: string }

export async function getTangledRepo(location: TangledLocation, signal?: AbortSignal): Promise<TangledRepo> {
  const response = 'repoDid' in location
    ? await xrpc(INDEX, 'org.tangled.repo.getRepoByRepoDid', location, signal)
    : await xrpc(INDEX, 'org.tangled.repo.getRepoByName', {
      owner: DID.test(location.owner) ? location.owner : await resolveHandleToDid(location.owner), name: location.name,
    }, signal)
  const repo = normalizeRepo(await response.json())
  if (!repo) throw new Error('This public Tangled repository is unavailable.')
  return repo
}

export function parseTangledLocation(input: string): TangledLocation | null {
  let value = input.trim().replace(/^@/, '')
  if (/^https?:\/\//i.test(value)) {
    let url: URL
    try { url = new URL(value) } catch { return null }
    if (url.hostname !== 'tangled.org' && url.hostname !== 'tangled.sh') return null
    value = url.pathname.replace(/^\/|\/$/g, '')
  }
  if (DID.test(value)) return { repoDid: value }
  const record = parseAtRecordUri(value)
  if (record?.collection === MANIFEST && record.rkey === 'self' && DID.test(record.did)) return { repoDid: record.did }
  if (record?.collection === LEGACY_REPO && DID.test(record.did)) return { owner: record.did, name: record.rkey }
  const match = /^([A-Za-z0-9._:%-]+)\/([\w.-]+)\/?$/.exec(value)
  return match ? { owner: match[1], name: match[2] } : null
}

export function tangledRepoUrl(repo: TangledRepo) {
  return `https://tangled.org/${repo.owner}/${encodeURIComponent(repo.name)}`
}

function gitQuery(repo: TangledRepo, method: string, params: Record<string, string>, signal?: AbortSignal) {
  const knot = repo.knot?.toLowerCase()
  if (!knot || !/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/.test(knot) || /\.(?:local|localhost|internal|test)$/.test(knot)) {
    throw new Error('Tangled did not return a public host for this repository.')
  }
  return xrpc(`https://${knot}`, `org.tangled.git.${method}`, { repo: repo.did, ...params }, signal)
}

export async function tangledBranches(repo: TangledRepo, signal?: AbortSignal) {
  const branches: string[] = []
  let cursor: string | undefined
  let defaultBranch = repo.defaultBranch ?? 'HEAD'
  const seen = new Set<string>()
  do {
    const payload = await gitQuery(repo, 'listBranches', { limit: '100', ...(cursor ? { cursor } : {}) }, signal)
    const data: { branches: Array<{ name: string }>; defaultBranch?: string; cursor?: string } = await payload.json()
    branches.push(...data.branches.map((branch) => branch.name))
    defaultBranch = data.defaultBranch ?? defaultBranch
    cursor = data.cursor
    if (!cursor || seen.has(cursor)) break
    seen.add(cursor)
  } while (cursor)
  return { branches: [...new Set([defaultBranch, ...branches])], defaultBranch }
}

export async function tangledTree(repo: TangledRepo, ref: string, path: string, signal?: AbortSignal): Promise<TangledEntry[]> {
  const payload = await gitQuery(repo, 'getTree', { ref, path }, signal)
  const data: { entries: TangledEntry[] } = await payload.json()
  return data.entries.sort((a, b) => Number(b.mode === '0040000') - Number(a.mode === '0040000') || a.name.localeCompare(b.name))
}

export async function tangledCommits(repo: TangledRepo, ref: string, signal?: AbortSignal): Promise<TangledCommit[]> {
  const payload = await gitQuery(repo, 'listCommits', { ref, limit: '12' }, signal)
  const data: { commits: TangledCommit[] } = await payload.json()
  return data.commits
}

export async function tangledTextFile(repo: TangledRepo, ref: string, path: string, signal?: AbortSignal): Promise<string> {
  const payload = await gitQuery(repo, 'getBlob', { ref, path }, signal)
  const reader = payload.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > MAX_PREVIEW_BYTES) throw new Error('This file is too large for a preview.')
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    if (text.includes('\0')) throw new Error('This file is binary.')
    return text
  } catch (error) {
    await reader.cancel().catch(() => {})
    if (error instanceof TypeError) throw new Error('This file is not UTF-8 text.')
    throw error
  } finally {
    reader.releaseLock()
  }
}
