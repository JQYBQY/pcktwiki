import * as TID from '@atcute/tid'
import type { Agent } from '@atproto/api'
import { httpsUrl, parseAtRecordUri, repoRecords, type RepoReadAgent } from '@pocket-app/atproto'

export const STANDARD_PUBLICATION = 'site.standard.publication'
export const STANDARD_DOCUMENT = 'site.standard.document'
export const STANDARD_SUBSCRIPTION = 'site.standard.graph.subscription'

export interface StandardSitePublication {
  uri: string
  name?: string
  description?: string
  url?: string
}

export interface StandardSiteDocument {
  uri: string
  cid: string
  site?: string
  title?: string
  path?: string
  description?: string
  content?: string
  publishedAt?: string
  updatedAt?: string
}

export interface PublicationFollow {
  uri: string
  publication: string
}

interface RecordEntry {
  uri: string
  cid?: string
  value: unknown
}

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {}
}

function string(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function publication({ uri, value }: RecordEntry): StandardSitePublication {
  const fields = object(value)
  return {
    uri,
    name: string(fields.name),
    description: string(fields.description),
    url: httpsUrl(fields.url) ?? undefined,
  }
}

function document({ uri, cid, value }: RecordEntry): StandardSiteDocument {
  const fields = object(value)
  return {
    uri,
    cid: cid ?? '',
    site: string(fields.site),
    title: string(fields.title),
    path: string(fields.path),
    description: string(fields.description),
    content: string(fields.content) ?? string(fields.textContent),
    publishedAt: string(fields.publishedAt),
    updatedAt: string(fields.updatedAt),
  }
}

async function getRecord(agent: RepoReadAgent, uri: string, collection: string) {
  const ref = parseAtRecordUri(uri)
  if (ref?.collection !== collection) return null
  const { data } = await agent.com.atproto.repo.getRecord({ repo: ref.did, collection, rkey: ref.rkey })
  return data
}

export async function listStandardPublications(agent: RepoReadAgent, did: string) {
  const rows: StandardSitePublication[] = []
  for await (const record of repoRecords(agent, did, STANDARD_PUBLICATION)) {
    rows.push(publication(record))
  }
  return rows
}

export async function listStandardDocuments(
  agent: RepoReadAgent,
  did: string,
  options: { site?: string; maxPages?: number } = {},
) {
  const rows: StandardSiteDocument[] = []
  let read = 0
  for await (const record of repoRecords(agent, did, STANDARD_DOCUMENT)) {
    const entry = document(record)
    if (!options.site || options.site === entry.site) rows.push(entry)
    if (++read >= (options.maxPages ?? Infinity) * 100) break
  }
  return rows.sort((a, b) => (b.publishedAt ?? b.updatedAt ?? '').localeCompare(a.publishedAt ?? a.updatedAt ?? ''))
}

export async function readDocument(agent: RepoReadAgent, uri: string) {
  const record = await getRecord(agent, uri, STANDARD_DOCUMENT)
  return record ? document(record) : null
}

export async function readPublication(agent: RepoReadAgent, uri: string) {
  const record = await getRecord(agent, uri, STANDARD_PUBLICATION)
  return record ? publication(record) : null
}

export function documentUrl(entry: StandardSiteDocument, publicationUrl?: string): string | null {
  const base = httpsUrl(publicationUrl ?? entry.site)
  if (!base || !entry.path) return null
  const path = entry.path.startsWith('/') ? entry.path : `/${entry.path}`
  if (/^\/[/\\]/.test(path)) return null
  const result = httpsUrl(`${base.replace(/\/$/, '')}${path}`)
  return result && new URL(result).origin === new URL(base).origin ? result : null
}

export async function listPublicationFollows(agent: Agent): Promise<PublicationFollow[]> {
  const rows: PublicationFollow[] = []
  for await (const record of repoRecords(agent, agent.assertDid, STANDARD_SUBSCRIPTION)) {
    const target = string(object(record.value).publication)
    if (target && parseAtRecordUri(target)?.collection === STANDARD_PUBLICATION) {
      rows.push({ uri: record.uri, publication: target })
    }
  }
  return rows
}

export async function followPublication(agent: Agent, target: string): Promise<PublicationFollow> {
  if (parseAtRecordUri(target)?.collection !== STANDARD_PUBLICATION) {
    throw new Error('This post has no Standard.site publication to follow.')
  }
  const { data } = await agent.com.atproto.repo.createRecord({
    repo: agent.assertDid,
    collection: STANDARD_SUBSCRIPTION,
    rkey: TID.now().toString(),
    validate: false,
    record: { $type: STANDARD_SUBSCRIPTION, publication: target, createdAt: new Date().toISOString() },
  })
  return { uri: data.uri, publication: target }
}

export async function unfollowPublication(agent: Agent, records: PublicationFollow[]) {
  for (const { uri } of records) {
    const ref = parseAtRecordUri(uri)
    if (ref?.did !== agent.assertDid || ref.collection !== STANDARD_SUBSCRIPTION) continue
    await agent.com.atproto.repo.deleteRecord({ repo: ref.did, collection: ref.collection, rkey: ref.rkey })
  }
}

export async function createPublication(agent: Agent, input: { name: string; url: string; rkey: string }) {
  const name = input.name.trim()
  const url = httpsUrl(input.url)
  if (!name || !url) throw new Error('A blog needs a name and a public HTTPS address.')
  const { data } = await agent.com.atproto.repo.createRecord({
    repo: agent.assertDid,
    collection: STANDARD_PUBLICATION,
    rkey: input.rkey,
    validate: false,
    record: { $type: STANDARD_PUBLICATION, name, url: url.replace(/\/$/, '') },
  })
  return { uri: data.uri, name, url }
}

export async function publishPost(
  agent: Agent,
  input: { publication: string; rkey: string; title: string; body: string },
) {
  const target = parseAtRecordUri(input.publication)
  const title = input.title.trim()
  const body = input.body.trim()
  if (target?.did !== agent.assertDid || target.collection !== STANDARD_PUBLICATION) {
    throw new Error('Choose a publication in your own account.')
  }
  if (!title || !body || title.length > 300 || body.length > 50_000) {
    throw new Error('Use a title up to 300 characters and a post up to 50,000 characters.')
  }
  const record = {
    $type: STANDARD_DOCUMENT,
    site: input.publication,
    path: `/${input.rkey}`,
    title,
    description: Array.from(body.replace(/\s+/g, ' ')).slice(0, 240).join(''),
    publishedAt: new Date().toISOString(),
    textContent: body,
    content: {
      $type: 'blog.pckt.content',
      items: body.split(/\n[\t ]*\n+/).map((plaintext) => ({
        $type: 'blog.pckt.block.text',
        plaintext,
      })),
    },
  }
  try {
    const { data } = await agent.com.atproto.repo.createRecord({
      repo: agent.assertDid,
      collection: STANDARD_DOCUMENT,
      rkey: input.rkey,
      validate: false,
      record,
    })
    return data.uri
  } catch (error) {
    const uri = `at://${agent.assertDid}/${STANDARD_DOCUMENT}/${input.rkey}`
    const previous = await readDocument(agent, uri).catch(() => null)
    if (previous?.site === input.publication && previous.title === title && previous.content === body) return uri
    throw error
  }
}

export interface IndexedBlogPost {
  uri: string
  title: string
  url: string
  publicationName: string
  platform: string
  description: string
  publishedAt: string
  coverImage?: string
}

export async function discoverBlogPosts(options: {
  query?: string
  platform?: 'pckt'
  signal?: AbortSignal
} = {}): Promise<IndexedBlogPost[]> {
  const url = new URL(options.query ? '/search' : '/recommended', 'https://api.pub-search.waow.tech')
  url.searchParams.set('limit', '40')
  if (options.query) {
    url.searchParams.set('q', options.query)
    url.searchParams.set('format', 'v2')
    if (options.platform) url.searchParams.set('platform', options.platform)
  } else {
    url.searchParams.set('since', '7d')
  }
  const response = await fetch(url, { signal: options.signal, headers: { accept: 'application/json' } })
  if (!response.ok) throw new Error('The blog index is temporarily unavailable.')
  const payload: unknown = await response.json()
  const results = Array.isArray(payload) ? payload : object(payload).results
  if (!Array.isArray(results)) throw new Error('The blog index returned an unexpected response.')
  const posts = new Map<string, IndexedBlogPost>()
  for (const result of results) {
    const row = object(result)
    if (options.platform && row.platform !== options.platform) continue
    const uri = string(row.uri)
    const title = string(row.title)
    const url = httpsUrl(row.url)
    if (!uri || parseAtRecordUri(uri)?.collection !== STANDARD_DOCUMENT || !title || !url) continue
    posts.set(uri, {
      uri,
      title,
      url,
      publicationName: string(row.publicationName) || new URL(url).hostname,
      platform: string(row.platform) ?? 'other',
      description: string(row.snippet) ?? '',
      publishedAt: string(row.createdAt) ?? '',
      coverImage: httpsUrl(row.coverImage) ?? undefined,
    })
  }
  return [...posts.values()]
}
