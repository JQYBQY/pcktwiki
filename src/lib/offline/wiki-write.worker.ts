import { putWiki, type WikiWriteOptions } from './wiki-store'
import type { PublicWikiCacheEntry } from '@/lib/lichen/wiki-cache'

self.onmessage = async ({ data }: MessageEvent<{ serialized: string; options: WikiWriteOptions }>) => {
  const entry: PublicWikiCacheEntry = JSON.parse(data.serialized)
  self.postMessage(await putWiki(entry, data.options))
}
