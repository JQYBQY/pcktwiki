import { assetUrl } from '@/lib/base-url'
import type { DirectoryWiki } from './wiki-directory'

export const DIRECTORY_SNAPSHOT_FILE = 'wiki-directory-snapshot.json'

interface WikiDirectorySnapshot {
  version: 1
  generatedAt: string
  wikis: DirectoryWiki[]
}

const did = /^did:[a-z]+:[A-Za-z0-9._:%-]+$/
const handle = /^[a-z0-9.-]+$/i
const slug = /^[a-z0-9_~.:-]{1,512}$/i

function readWiki(value: unknown): value is DirectoryWiki {
  if (!value || typeof value !== 'object') return false
  const row = value as Record<string, unknown>
  return typeof row.did === 'string' && did.test(row.did) &&
    typeof row.handle === 'string' && (handle.test(row.handle) || row.handle === row.did) &&
    typeof row.slug === 'string' && slug.test(row.slug) &&
    typeof row.name === 'string' && typeof row.description === 'string' &&
    typeof row.pdsHost === 'string' && typeof row.accentColor === 'string' &&
    typeof row.createdAt === 'string' &&
    (row.lastActivity === undefined || typeof row.lastActivity === 'string') &&
    (row.noteCount === undefined || (typeof row.noteCount === 'number' && Number.isSafeInteger(row.noteCount) && row.noteCount >= 0))
}

export function readWikiDirectorySnapshot(value: unknown): WikiDirectorySnapshot | null {
  if (!value || typeof value !== 'object') return null
  const snapshot = value as Partial<WikiDirectorySnapshot>
  if (snapshot.version !== 1 || typeof snapshot.generatedAt !== 'string' ||
    !Number.isFinite(Date.parse(snapshot.generatedAt)) ||
    !Array.isArray(snapshot.wikis) || !snapshot.wikis.length || !snapshot.wikis.every(readWiki)) return null
  return { version: 1, generatedAt: snapshot.generatedAt, wikis: snapshot.wikis }
}

export async function fetchWikiDirectorySnapshot(url = assetUrl(DIRECTORY_SNAPSHOT_FILE)) {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(4000) })
    return response.ok ? readWikiDirectorySnapshot(await response.json()) : null
  } catch {
    return null
  }
}
