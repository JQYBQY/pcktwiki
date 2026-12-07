const OWNER_HANDLE = 'oseanstudio.bsky.social'
const OWNER_DID = 'did:plc:gfbcbu2lji3nwv7vemc6f5yc'
const WIKI_SLUG = 'oseanworld'

export const OSEAN_WORLD_WIKI_URI = `at://${OWNER_DID}/wiki.lichen.wiki/${WIKI_SLUG}`

export function isOseanWorldWiki(handle: unknown, slug: unknown): boolean {
  if (typeof handle !== 'string' || slug !== WIKI_SLUG) return false
  const owner = handle.toLowerCase()
  return owner === OWNER_HANDLE || owner === OWNER_DID
}
