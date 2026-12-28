import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

// Generate from the successful crawl only. Never copy old article text from a fallback directory.
export async function socialPages(server, out, base, published) {
  const shell = await readFile(join(out, 'index.html'), 'utf8')
  const { resolveHandleToDid, getRepoReadAgent, publicMirror } = await server.ssrLoadModule('/src/lib/lichen/wiki-reader.ts')
  const { blobCid } = await server.ssrLoadModule('/src/lib/atproto/blobs.ts')
  const { canShareArticle } = await server.ssrLoadModule('/src/lib/lichen/public-article.ts')
  const { excerpt, previewImage, cardSegment, socialShell } = await server.ssrLoadModule('/src/lib/lichen/share-card.ts')
  const { FEATURED_WIKI_HANDLES } = await server.ssrLoadModule('/src/data/featured-wiki-catalog.ts')
  const { runSettledWithConcurrency } = await server.ssrLoadModule('/src/lib/concurrency.ts')
  const reserved = /^(settings|versions|recent|search|forum|suggestions|edit|special|category)$/i
  const pages = new Set()
  const results = await runSettledWithConcurrency(published, 4, async wiki => {
    const { handle, slug, did } = wiki
    if (!cardSegment(handle) || !cardSegment(slug) || await resolveHandleToDid(handle) !== did) return
    const key = handle + '/' + slug
    async function write(path, title, description, image) {
      const url = new URL(path, base.replace(/\/?$/, '/')).href
      const directory = join(out, path)
      await mkdir(directory, { recursive: true })
      await writeFile(join(directory, 'index.html'), socialShell(shell, { title, description, url, handle, image }))
      pages.add(path)
    }
    const byline = wiki.name + ' · @' + handle
    await write('@' + key, byline, wiki.description || byline)
    // A full owner history costs much more than directory metadata. Bound this
    // work to the curated catalog; never let untrusted directory rows opt in.
    if (!FEATURED_WIKI_HANDLES.includes(key)) return
    const view = await publicMirror(await getRepoReadAgent(did), handle, did, slug)
    const cid = blobCid(view.wiki?.headerImage)
    const cover = cid && /^[a-z0-9]{20,120}$/i.test(cid) ? 'https://cdn.bsky.app/img/feed_fullsize/plain/' + did + '/' + cid + '@jpeg' : null
    const seen = new Set()
    for (const note of view.notesWithContent) {
      if (seen.has(note.slug) || !cardSegment(note.slug) || reserved.test(note.slug)) continue
      seen.add(note.slug)
      if (!canShareArticle(note)) continue
      const image = previewImage(note.content, did) || cover
      const description = excerpt(note.content) || wiki.description || byline
      await write('@' + key + '/' + note.slug, note.title + ' · ' + byline, description, image)
      if (note.slug === 'home') await write('@' + key, byline, wiki.description || description, image)
      if (seen.size >= 1500) break
    }
  })
  console.log('[social] wrote', pages.size, 'pages, skipped', results.filter(x => x.status === 'rejected').length, 'failed checks')
}
