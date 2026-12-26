import { md5 } from '@noble/hashes/legacy.js'

export interface ZimFile {
  path: string
  title?: string
  mimeType: string
  data: Uint8Array
}

export interface ZimMetadata {
  name: string
  title: string
  description: string
  language: string
  creator: string
  publisher: string
  date: string
}

const utf8 = new TextEncoder()

function binary(length: number, fill: (data: DataView, bytes: Uint8Array) => void) {
  const bytes = new Uint8Array(length)
  fill(new DataView(bytes.buffer), bytes)
  return bytes
}

function byteOrder(left: Uint8Array, right: Uint8Array): number {
  for (let i = 0; i < Math.min(left.length, right.length); i++) {
    if (left[i] !== right[i]) return left[i] - right[i]
  }
  return left.length - right.length
}

// Both ZIM tables use UTF-8 byte order. Encode each key once per table.
function sortedIndices<T>(files: T[], key: (file: T) => string): number[] {
  const keys = files.map((file) => utf8.encode(key(file)))
  return files.map((_, index) => index).sort((a, b) => byteOrder(keys[a], keys[b]) || a - b)
}

/** Write a ZIM 6.0 archive with standard directory tables and uncompressed clusters. */
export function createZim(
  files: readonly ZimFile[],
  metadata: ZimMetadata,
  mainPath: string,
  illustration?: { pixels: number; png: Uint8Array },
): Blob {
  const entries = files.map((entry) => ({ ...entry, namespace: 'A' }))
  if (new Set(files.map((entry) => entry.path)).size !== files.length ||
    files.some((entry) => !entry.path || entry.path.startsWith('/') || entry.path.includes('\0') ||
      !entry.mimeType || entry.mimeType.includes('\0') || entry.data.length > 90 * 1024 * 1024)) {
    throw new Error('The wiki contains an invalid path or a file too large for this ZIM export.')
  }
  for (const [path, value] of Object.entries({
    Name: metadata.name,
    Title: metadata.title,
    Description: metadata.description,
    Language: metadata.language,
    Creator: metadata.creator,
    Publisher: metadata.publisher,
    Date: metadata.date,
  })) {
    entries.push({ namespace: 'M', path, mimeType: 'text/plain', data: utf8.encode(value) })
  }
  if (illustration) entries.push({
    namespace: 'M',
    path: `Illustration_${illustration.pixels}x${illustration.pixels}@1`,
    mimeType: 'image/png',
    data: illustration.png,
  })
  const counts = new Map<string, number>()
  for (const file of files) counts.set(file.mimeType, (counts.get(file.mimeType) ?? 0) + 1)
  entries.push({
    namespace: 'M', path: 'Counter', mimeType: 'text/plain',
    data: utf8.encode([...counts].map(([type, count]) => `${type}=${count}`).join(';')),
  })
  const dataFiles = sortedIndices(entries, (file) => `${file.namespace}/${file.path}`).map((index) => entries[index])
  const main = dataFiles.findIndex((entry) => entry.namespace === 'A' && entry.path === mainPath)
  if (main < 0) throw new Error('The wiki export has no home page.')

  const types = [...new Set(dataFiles.map((entry) => entry.mimeType))]
  const mimeList = utf8.encode(`${types.join('\0')}\0\0`)
  const mimeIndex = new Map(types.map((type, index) => [type, index]))
  const parts: Uint8Array[] = [mimeList]
  let offset = 80 + mimeList.length
  const clusters: number[] = []
  for (const file of dataFiles) {
    clusters.push(offset)
    const clusterHeader = binary(9, (view, bytes) => {
      bytes[0] = 1
      view.setUint32(1, 8, true)
      view.setUint32(5, 8 + file.data.length, true)
    })
    parts.push(clusterHeader, file.data)
    offset += clusterHeader.length + file.data.length
  }

  const dirents: number[] = []
  for (const [index, file] of dataFiles.entries()) {
    const strings = utf8.encode(`${file.path}\0${(file.title ?? '').replaceAll('\0', '')}\0`)
    const dirent = binary(16 + strings.length, (view, bytes) => {
      view.setUint16(0, mimeIndex.get(file.mimeType)!, true)
      bytes[3] = file.namespace.charCodeAt(0)
      view.setUint32(8, index, true)
      bytes.set(strings, 16)
    })
    dirents.push(offset)
    parts.push(dirent)
    offset += dirent.length
  }

  const urlTable = offset
  const titleTable = urlTable + dirents.length * 8
  const clusterTable = titleTable + dirents.length * 4
  const checksum = clusterTable + clusters.length * 8
  const titleOrder = sortedIndices(dataFiles, (file) => `${file.namespace}/${file.title || file.path}`)
  parts.push(
    binary(dirents.length * 8, (view) => dirents.forEach((position, index) => view.setBigUint64(index * 8, BigInt(position), true))),
    binary(titleOrder.length * 4, (view) => titleOrder.forEach((index, position) => view.setUint32(position * 4, index, true))),
    binary(clusters.length * 8, (view) => clusters.forEach((position, index) => view.setBigUint64(index * 8, BigInt(position), true))),
  )
  const header = binary(80, (view, bytes) => {
    view.setUint32(0, 0x044d495a, true)
    view.setUint16(4, 6, true)
    bytes.set(crypto.getRandomValues(new Uint8Array(16)), 8)
    view.setUint32(24, dataFiles.length, true)
    view.setUint32(28, clusters.length, true)
    view.setBigUint64(32, BigInt(urlTable), true)
    view.setBigUint64(40, BigInt(titleTable), true)
    view.setBigUint64(48, BigInt(clusterTable), true)
    view.setBigUint64(56, 80n, true)
    view.setUint32(64, main, true)
    view.setUint32(68, 0xffffffff, true)
    view.setBigUint64(72, BigInt(checksum), true)
  })
  const digest = md5.create().update(header)
  for (const part of parts) digest.update(part)
  const archive = [header, ...parts, digest.digest()]
  return new Blob(archive as BlobPart[], { type: 'application/x-zim' })
}
