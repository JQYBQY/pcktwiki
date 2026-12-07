import { parseAtRecordLocation, parseAtRecordUri } from '@pocket-app/atproto'
import { LICHEN_COLLECTIONS } from '@pocket-app/wiki'
import { getCachedHandle } from '@/lib/atproto/handle-cache'

export async function resolveAtPermalink(input: string) {
  const ref = parseAtRecordLocation(input.startsWith('at://') ? input : `at://${input}`)
  if (!ref) return null

  if (ref.collection === LICHEN_COLLECTIONS.wiki) {
    return { name: 'wiki-home', params: { handle: getCachedHandle(ref.authority) ?? ref.authority, wikiSlug: ref.rkey } }
  }
  if (ref.collection !== LICHEN_COLLECTIONS.note) return null

  try {
    const did = ref.authority.startsWith('did:') ? ref.authority
      : await import('@/lib/atproto/auth').then(({ resolveHandleToDid }) => resolveHandleToDid(ref.authority))
    const recordUri = `at://${did}/${ref.collection}/${ref.rkey}`
    const [{ getRepoReadAgent }, { readNoteRecord }] = await Promise.all([
      import('@/lib/atproto/pds'), import('@/lib/atproto/lichen'),
    ])
    const note = await readNoteRecord(await getRepoReadAgent(did), recordUri)
    if (note?.uri !== recordUri || !note.slug) return null
    const wiki = parseAtRecordUri(note.wikiRef)
    if (wiki?.collection !== LICHEN_COLLECTIONS.wiki) return null
    return {
      name: 'wiki-note',
      params: { handle: getCachedHandle(wiki.did) ?? wiki.did, wikiSlug: wiki.rkey, noteSlug: note.slug },
    }
  } catch {
    return null
  }
}
