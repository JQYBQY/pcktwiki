import { unzipSync } from 'fflate'
import { afterEach, expect, it, vi } from 'vitest'
import { exportWikiZip, wikiToBundleData } from '@/lib/export/wiki-bundle'
import { buildStaticWikiSite } from '@/lib/export/wiki-static-site'
import { mediaNameAllocator } from '@/lib/export/wiki-bundle-media'
import { getMediaBlob } from '@/lib/offline/wiki-store'
import type { LichenNoteWithContent, LichenWikiRecord } from '@/types/lichen'

vi.mock('@/lib/offline/wiki-store', () => ({ getMediaBlob: vi.fn() }))
// Inspect the rewritten Markdown passed to the browser renderer.
vi.mock('@/lib/markdown', () => ({ renderMarkdown: (content: string) => content }))

const wiki: LichenWikiRecord = {
  uri: 'at://did:plc:x/wiki.lichen.wiki/atlas', cid: 'wiki', ownerDid: 'did:plc:x',
  name: 'Atlas', slug: 'atlas', language: 'en', visibility: 'public', createdAt: '2026-01-01T00:00:00Z',
}
const image = 'https://images.example/fox'
const note: LichenNoteWithContent = {
  uri: 'at://did:plc:x/wiki.lichen.note/home', cid: 'note', wikiRef: wiki.uri,
  title: 'Home', slug: 'home', content: `![Fox](${image})`, createdAt: wiki.createdAt, latestRevisionUri: null,
}
const decode = (bytes: Uint8Array) => new TextDecoder().decode(bytes)
const missing = () => new Response(null, { status: 404 })

async function backup() {
  const zip = await exportWikiZip(wikiToBundleData(wiki, [note]), { wiki, notesWithContent: [note] })
  return unzipSync(new Uint8Array(await zip.arrayBuffer()))
}

afterEach(() => {
  vi.mocked(getMediaBlob).mockReset()
  vi.unstubAllGlobals()
})

it('reuses a successful image within each ZIP while preserving both media path conventions', async () => {
  let requests = 0
  vi.stubGlobal('fetch', async (url: string) => url === image
    ? new Response(String(++requests), { headers: { 'Content-Type': 'image/png' } })
    : missing())
  for (const version of ['1', '2']) {
    const files = await backup()
    expect(decode(files['media/httpsimagesexamplefox.png'])).toBe(version)
    expect(decode(files['site/media/fox.png'])).toBe(version)
    expect(decode(files['notes/home.md'])).toContain('![Fox](media/httpsimagesexamplefox.png)')
    expect(decode(files['site/index.html'])).toContain('![Fox](media/fox.png)')
  }
  expect(requests).toBe(2)
})

it('uses the offline blob before contacting the image host', async () => {
  vi.mocked(getMediaBlob).mockResolvedValueOnce(new Blob(['saved'], { type: 'image/gif' }))
  const fetcher = vi.fn(missing)
  vi.stubGlobal('fetch', fetcher)
  const files = await backup()
  expect(decode(files['media/httpsimagesexamplefox.gif'])).toBe('saved')
  expect(decode(files['site/media/fox.gif'])).toBe('saved')
  expect(fetcher).not.toHaveBeenCalledWith(image)
})

it('retries a missing image for the static copy without changing the earlier Markdown', async () => {
  let requests = 0
  vi.stubGlobal('fetch', async (url: string) => url === image && ++requests === 2
    ? new Response('retry', { headers: { 'Content-Type': 'image/webp' } })
    : missing())
  const files = await backup()
  expect(decode(files['notes/home.md'])).toContain(image)
  expect(decode(files['site/media/fox.webp'])).toBe('retry')
  expect(requests).toBe(2)
})

it('keeps sidebar order and marks only the current page or category active', async () => {
  vi.stubGlobal('fetch', missing)
  const topic = { ...note, slug: 'sea', navTitle: 'Sea & <sky>', content: '[[Category:Ocean]]' }
  const { files } = await buildStaticWikiSite(
    { ...wiki, sidebarOrder: ['sea', 'home', 'sea'] }, [{ ...note, content: '' }, topic],
  )
  const nav = (path: string) => decode(files[path]).match(/<nav[\s\S]*?<\/nav>/)?.[0]
  expect(nav('index.html')).toContain(
    '<a href="sea.html" class="">Sea &amp; &lt;sky&gt;</a>\n<a href="index.html" class="active">Home</a>',
  )
  expect(nav('sea.html')).toContain('<a href="sea.html" class="active">')
  expect(nav('category-ocean.html')).toContain('<a href="category-ocean.html" class="active">Ocean <span>(1)</span></a>')
  for (const path of ['index.html', 'sea.html', 'category-ocean.html']) {
    expect(nav(path)?.match(/class="active"/g)).toHaveLength(1)
  }
})

it('reserves natural and numbered names separately for each extension and archive', () => {
  const allocate = mediaNameAllocator()
  expect(['a.png', 'a-2.png', 'a.png', 'a.png', 'a-2.png', 'a.jpg'].map(allocate)).toEqual([
    'a.png', 'a-2.png', 'a-3.png', 'a-4.png', 'a-2-2.png', 'a.jpg',
  ])
  expect(['a.png', 'a.png', 'a-2.png'].map(mediaNameAllocator())).toEqual(['a.png', 'a-2.png', 'a-2-2.png'])
})

it('lists each article once per normalized category, in source order, excluding drafts', async () => {
  vi.stubGlobal('fetch', missing)
  const entries = [
    { ...note, content: '[[Category:Sea Sky]] [[Category:sea sky]]' },
    { ...note, slug: 'secret', content: '---\nstatus: draft\n---\n[[Category:Sea Sky]]' },
    { ...note, slug: 'day', title: 'Day', content: '---\ncategories: [Sea Sky]\n---' },
  ]
  const { files } = await buildStaticWikiSite(wiki, entries)
  const list = decode(files['category-sea-sky.html']).match(/<ul class="category-list">([\s\S]*?)<\/ul>/)?.[1]
  expect(list).toBe('<li><a href="index.html">Home</a></li>\n<li><a href="day.html">Day</a></li>')
})
