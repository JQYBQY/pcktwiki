import { decompress as zstdDecompress } from 'fzstd'

const MAX_CLUSTER_BYTES = 96 * 1024 * 1024
const MAX_DIRECTORY_BYTES = 24 * 1024 * 1024
const REDIRECT = 0xffff
const utf8 = new TextDecoder()

interface Entry {
  namespace: string
  path: string
  title: string
  mimeType: string
  cluster: number
  blob: number
  redirect?: number
}

export interface ZimArticle {
  index: number
  path: string
  title: string
}

export interface ZimResource {
  mimeType: string
  data: Uint8Array
}

export interface ZimArchive {
  fileName: string
  entryCount: number
  articleCount: number | null
  listArticles(query?: string, limit?: number): Promise<ZimArticle[]>
  readArticle(article: ZimArticle): Promise<string>
  readResource(path: string): Promise<ZimResource | null>
}

function view(bytes: Uint8Array) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

async function range(file: Blob, offset: number, length: number) {
  if (!Number.isSafeInteger(offset) || offset < 0 || length < 0) throw new Error('Invalid ZIM offset.')
  return new Uint8Array(await file.slice(offset, offset + length).arrayBuffer())
}

function cstring(bytes: Uint8Array, start: number): [string, number] {
  const end = bytes.indexOf(0, start)
  if (end < start) throw new Error('A ZIM directory entry is incomplete.')
  return [utf8.decode(bytes.subarray(start, end)), end + 1]
}

export function normalizeZimPath(path: string): string {
  let decoded = path.split(/[?#]/, 1)[0]
  try { decoded = decodeURIComponent(decoded) } catch { /* Keep literal percent signs. */ }
  const parts: string[] = []
  for (const part of decoded.replace(/\\/g, '/').split('/')) {
    if (!part || part === '.') continue
    if (part === '..') parts.pop()
    else parts.push(part)
  }
  return parts.join('/')
}

async function lowerBound(count: number, value: (index: number) => Promise<string>, target: string) {
  let lo = 0
  let hi = count
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2)
    if (await value(mid) < target) lo = mid + 1
    else hi = mid
  }
  return lo
}

export async function openZim(file: Blob, fileName = 'archive.zim'): Promise<ZimArchive> {
  const header = view(await range(file, 0, 80))
  if (header.byteLength !== 80 || header.getUint32(0, true) !== 0x044d495a) {
    throw new Error('That file is not a ZIM archive.')
  }
  const version = header.getUint16(4, true)
  if (version !== 5 && version !== 6) throw new Error(`ZIM version ${version} is unsupported.`)
  const entryCount = header.getUint32(24, true)
  const clusterCount = header.getUint32(28, true)
  const urlTable = Number(header.getBigUint64(32, true))
  const titleTable = Number(header.getBigUint64(40, true))
  const clusterTable = Number(header.getBigUint64(48, true))
  const mimeStart = Number(header.getBigUint64(56, true))
  const storedChecksum = Number(header.getBigUint64(72, true))
  const endOfData = storedChecksum > 0 && storedChecksum <= file.size ? storedChecksum : file.size
  if (!entryCount || !clusterCount || urlTable < 80 || clusterTable < 80
    || urlTable + entryCount * 8 > file.size || clusterTable + clusterCount * 8 > file.size) {
    throw new Error('This ZIM is empty or its directory is incomplete.')
  }
  const mimeBytes = await range(file, mimeStart, 64 * 1024)
  const mimeTypes: string[] = []
  for (let offset = 0; offset < mimeBytes.length && mimeBytes[offset] !== 0;) {
    const [mime, next] = cstring(mimeBytes, offset)
    mimeTypes.push(mime)
    offset = next
  }

  const pointer = async (table: number, index: number) =>
    Number(view(await range(file, table + index * 8, 8)).getBigUint64(0, true))

  const parseEntry = (bytes: Uint8Array): Entry => {
    const info = view(bytes)
    const mime = info.getUint16(0, true)
    const namespace = String.fromCharCode(info.getUint8(3))
    const redirect = mime === REDIRECT ? info.getUint32(8, true) : undefined
    const [path, next] = cstring(bytes, redirect === undefined ? 16 : 12)
    const [title] = cstring(bytes, next)
    return {
      namespace, path, title: title || path, mimeType: mimeTypes[mime] ?? '',
      cluster: redirect === undefined ? info.getUint32(8, true) : 0,
      blob: redirect === undefined ? info.getUint32(12, true) : 0,
      redirect,
    }
  }
  const firstDirectoryEntry = await pointer(urlTable, 0)
  const entries = new Map<number, Entry>()
  const key = (entry: Entry) => `${entry.namespace}/${entry.path}`
  const isArticle = (entry: Entry) =>
    (entry.namespace === 'A' || entry.namespace === 'C') && entry.redirect === undefined &&
    !entry.path.startsWith('_assets_/') && /^(?:text\/html|text\/plain)\b/.test(entry.mimeType)
  const toArticle = (entry: Entry, index: number): ZimArticle =>
    ({ index, path: key(entry), title: entry.title })

  async function entryAt(index: number): Promise<Entry> {
    if (index < 0 || index >= entryCount) throw new Error('ZIM entry is out of bounds.')
    const cached = entries.get(index)
    if (cached) return cached
    const offset = await pointer(urlTable, index)
    if (offset < 80 || offset >= endOfData) throw new Error('Invalid ZIM directory pointer.')
    const entry = parseEntry(await range(file, offset, 16 * 1024))
    if (entries.size >= 256) entries.delete(entries.keys().next().value!)
    entries.set(index, entry)
    return entry
  }

  const byPath = new Map<string, Entry>()
  async function findPath(path: string): Promise<Entry | null> {
    const cached = byPath.get(path)
    if (cached) return cached
    const index = await lowerBound(entryCount, async (i) => key(await entryAt(i)), path)
    if (index >= entryCount) return null
    const entry = await entryAt(index)
    return key(entry) === path ? entry : null
  }

  async function resolveEntry(entry: Entry | null): Promise<Entry | null> {
    const seen = new Set<number>()
    for (let depth = 0; entry && depth < 32; depth++) {
      if (entry.redirect === undefined) return entry
      if (seen.has(entry.redirect)) return null
      seen.add(entry.redirect)
      entry = await entryAt(entry.redirect)
    }
    return null
  }

  const clusters = new Map<number, { data: Uint8Array; width: 4 | 8 }>()
  async function readCluster(index: number) {
    const cached = clusters.get(index)
    if (cached) return cached
    if (index >= clusterCount) throw new Error('ZIM cluster is out of bounds.')
    const start = await pointer(clusterTable, index)
    const end = index + 1 < clusterCount ? await pointer(clusterTable, index + 1) :
      Math.min(...[firstDirectoryEntry, urlTable, titleTable, clusterTable, endOfData].filter((item) => item > start))
    if (start < 80 || end <= start || end > endOfData || end - start > MAX_CLUSTER_BYTES) {
      throw new Error('This ZIM cluster is too large or truncated.')
    }
    const raw = await range(file, start, end - start)
    const compression = raw[0] & 15
    const width = raw[0] & 16 ? 8 : 4
    let data: Uint8Array
    if (compression === 0 || compression === 1) data = raw.subarray(1)
    else if (compression === 2) {
      const stream = new Blob([raw.subarray(1)]).stream().pipeThrough(new DecompressionStream('deflate'))
      data = new Uint8Array(await new Response(stream).arrayBuffer())
    } else if (compression === 5) data = zstdDecompress(raw.subarray(1))
    else throw new Error(`This ZIM uses compression ${compression}. Use an uncompressed, zlib or Zstandard archive.`)
    if (data.length > MAX_CLUSTER_BYTES) throw new Error('The expanded ZIM cluster is too large.')
    const cluster = { data, width } as const
    if (clusters.size >= 2) clusters.delete(clusters.keys().next().value!)
    clusters.set(index, cluster)
    return cluster
  }

  async function resource(entry: Entry): Promise<ZimResource> {
    const { data, width } = await readCluster(entry.cluster)
    const offsets = view(data)
    const offset = (i: number) => width === 8
      ? Number(offsets.getBigUint64(i * width, true))
      : offsets.getUint32(i * width, true)
    const tableSize = offset(0)
    if (!Number.isSafeInteger(tableSize) || tableSize > data.length ||
      (entry.blob + 2) * width > tableSize) throw new Error('ZIM blob is out of bounds.')
    const start = offset(entry.blob)
    const end = offset(entry.blob + 1)
    if (start < tableSize || end < start || end > data.length) throw new Error('Invalid ZIM blob offsets.')
    return { data: data.subarray(start, end), mimeType: entry.mimeType }
  }

  // Small archives can offer substring matching. For large ones, consult the
  // on-disk title index so opening a full Wikipedia keeps memory bounded.
  let articles: ZimArticle[] | null = null
  if (entryCount <= 80_000) {
    const pointers = view(await range(file, urlTable, entryCount * 8))
    const start = Array.from({ length: entryCount }, (_, index) => Number(pointers.getBigUint64(index * 8, true)))
    const min = start.reduce((a, b) => Math.min(a, b), Infinity)
    const max = start.reduce((a, b) => Math.max(a, b), 0)
    if (min >= 80 && max < endOfData && max - min < MAX_DIRECTORY_BYTES) {
      const directory = await range(file, min, Math.min(endOfData - min, max - min + 16 * 1024))
      articles = []
      for (const [index, offset] of start.entries()) {
        const entry = parseEntry(directory.subarray(offset - min))
        byPath.set(key(entry), entry)
        if (isArticle(entry)) articles.push(toArticle(entry, index))
      }
      articles.sort((a, b) => a.title.localeCompare(b.title))
    }
  }

  let titleIndex: DataView | undefined
  if (!articles) {
    const listing = await findPath('X/listing/titleOrdered/v1')
    if (listing) {
      const listingData = await resource(listing).catch(() => null)
      if (listingData && listingData.data.length % 4 === 0) titleIndex = view(listingData.data)
    }
  }
  const titleCount = titleIndex ? titleIndex.byteLength / 4 :
    titleTable >= 80 && titleTable + entryCount * 4 <= file.size ? entryCount : 0

  async function titleEntry(index: number) {
    const id = titleIndex ? titleIndex.getUint32(index * 4, true)
      : view(await range(file, titleTable + index * 4, 4)).getUint32(0, true)
    return { entry: await entryAt(id), id }
  }

  return {
    fileName,
    entryCount,
    articleCount: articles?.length ?? (titleIndex ? titleCount : null),
    async listArticles(query = '', limit = 40) {
      const search = query.trim()
      if (articles) {
        const q = search.toLowerCase()
        if (!q) return articles.slice(0, limit)
        return articles.flatMap((article) => {
          const title = article.title.toLowerCase()
          const rank = title === q ? 0 : title.startsWith(q) ? 1 :
            title.includes(q) ? 2 : article.path.toLowerCase().includes(q) ? 3 : -1
          return rank < 0 ? [] : [{ article, rank }]
        }).sort((a, b) => a.rank - b.rank).slice(0, limit).map((item) => item.article)
      }
      const found = new Map<number, ZimArticle>()
      const queries = [...new Set([search, search[0]?.toUpperCase() + search.slice(1), search.toLowerCase()])]
      for (const prefix of search ? queries : ['']) {
        // The v1 listing sorts by title without namespaces. The legacy
        // listing is sorted by namespace first.
        for (const namespace of titleIndex ? [''] : ['A', 'C']) {
          const titleKey = async (index: number) => {
            const { entry } = await titleEntry(index)
            return titleIndex ? entry.title : `${entry.namespace}/${entry.title}`
          }
          const target = titleIndex ? prefix : `${namespace}/${prefix}`
          if (!titleCount) continue
          const first = await lowerBound(titleCount, titleKey, target)
          for (let i = first; i < titleCount && i < first + limit * 4 && found.size < limit; i++) {
            const { entry, id } = await titleEntry(i)
            if (!titleIndex && entry.namespace !== namespace || !entry.title.startsWith(prefix)) break
            if (isArticle(entry)) found.set(id, toArticle(entry, id))
          }
        }
      }
      if (!found.size) {
        const prefix = search.replace(/ /g, '_')
        for (const namespace of ['A', 'C']) {
          const first = await lowerBound(entryCount, async (i) => key(await entryAt(i)), `${namespace}/${prefix}`)
          for (let i = first; i < entryCount && i < first + limit * 4 && found.size < limit; i++) {
            const entry = await entryAt(i)
            if (entry.namespace !== namespace || !entry.path.startsWith(prefix)) break
            if (isArticle(entry)) found.set(i, toArticle(entry, i))
          }
        }
      }
      return [...found.values()]
    },
    async readArticle(article) {
      const entry = await resolveEntry(await entryAt(article.index))
      if (!entry) throw new Error('That article is missing from the archive.')
      return utf8.decode((await resource(entry)).data)
    },
    async readResource(path) {
      const normalized = normalizeZimPath(path)
      const bare = normalized.replace(/^[ACIJ]\//, '')
      for (const candidate of new Set([normalized, `C/${bare}`, `I/${bare}`, `A/${bare}`, `J/${bare}`])) {
        const entry = await resolveEntry(await findPath(candidate))
        if (entry) return resource(entry)
      }
      return null
    },
  }
}
