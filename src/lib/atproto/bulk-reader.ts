import { BULK_MAX_BYTES, bulkReaderPath, type BulkReaderSnapshot } from '@/lib/lichen/bulk-reader'

export async function readBulkSnapshot(handle: string, slug: string): Promise<BulkReaderSnapshot | null> {
  // The operator configures the same-origin route. Never derive an HTTP
  // service address from a wiki record or send any account credentials.
  if (import.meta.env.VITE_WIKI_BULK !== '1') return null
  try {
    const response = await fetch(import.meta.env.BASE_URL + bulkReaderPath(handle, slug), {
      credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(900),
      redirect: 'error', headers: { Accept: 'application/json' },
    })
    const length = Number(response.headers.get('X-Wiki-Bulk-Bytes'))
    if (!response.ok || !Number.isInteger(length) || length <= 0 || length > BULK_MAX_BYTES ||
      !response.headers.get('Content-Type')?.startsWith('application/json')) return null
    return await response.json()
  } catch {
    return null
  }
}
