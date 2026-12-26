import { describe, expect, it } from 'vitest'
import { openZim } from '@pocket-app/wiki/zim'
import { createZim } from '@pocket-app/wiki/zim-writer'
import { createContentMediaRemapper, createContentUrlRewriter } from '@/lib/export/wiki-bundle-media'
import { buildObsidianVault } from '@/lib/export/wiki-portable'
import { parseMarkdownVault, readMarkdownNote } from '@/lib/import/markdown'
import type { LichenNoteWithContent, LichenWikiRecord } from '@/types/lichen'

const wiki: LichenWikiRecord = {
  uri: 'at://did:plc:a/wiki.lichen.wiki/field-guide', cid: '', ownerDid: 'did:plc:a',
  slug: 'field-guide', name: 'Field guide', visibility: 'public', language: 'en',
  createdAt: '2026-12-01T00:00:00Z',
}
const text = new TextEncoder()

function note(slug: string, title: string, content: string): LichenNoteWithContent {
  return {
    uri: `at://did:plc:a/wiki.lichen.note/${slug}`, slug, title, cid: '',
    wikiRef: wiki.uri, content, createdAt: wiki.createdAt, latestRevisionUri: null,
  }
}

describe('portable wiki exports', () => {
  it('writes a checksummed ZIM with readable HTML and the last blob in each cluster', async () => {
    const html = '<h1>Open</h1><a href="topic.html">Topic</a>'
    const image = new Uint8Array([137, 80, 78, 71])
    const blob = createZim([
      { path: 'index.html', title: 'Open', mimeType: 'text/html', data: text.encode(html) },
      { path: 'topic.html', title: 'Topic', mimeType: 'text/html', data: text.encode('<h1>Topic</h1>') },
      { path: 'images/file.png', mimeType: 'image/png', data: image },
    ], {
      name: 'field-guide', title: 'Field guide', description: 'Archive',
      language: 'eng', creator: 'pckt.wiki', publisher: 'pckt.wiki', date: '2026-12-01',
    }, 'index.html')
    const bytes = new DataView(await blob.arrayBuffer())
    expect(Number(bytes.getBigUint64(72, true))).toBe(blob.size - 16)

    const archive = await openZim(blob)
    const articles = await archive.listArticles('Open')
    expect(articles).toHaveLength(1)
    expect(await archive.readArticle(articles[0])).toBe(html)
    expect((await archive.readResource('A/images/file.png'))?.data).toEqual(image)
  })

  it('indexes ZIM paths and titles by UTF-8 bytes, breaking title ties by path', async () => {
    // U+E000 precedes the wave in UTF-8 byte order, but follows it in UTF-16.
    const files = [
      { path: '\u{1f30a}' },
      { path: 'c', title: 'Same' },
      { path: '\ue000' },
      { path: 'b', title: 'Same' },
      { path: 'a', title: 'Zulu' },
    ].map((file) => ({ ...file, mimeType: 'text/html', data: text.encode(file.path) }))
    const blob = createZim(files, {
      name: 'field-guide', title: 'Field guide', description: 'Archive',
      language: 'eng', creator: 'pckt.wiki', publisher: 'pckt.wiki', date: '2026-12-01',
    }, '\ue000')
    const bytes = new DataView(await blob.arrayBuffer())
    expect(bytes.getUint32(64, true)).toBe(3)
    const titles = Number(bytes.getBigUint64(40, true))
    expect(files.map((_, i) => bytes.getUint32(titles + 4 * i, true))).toEqual([1, 2, 0, 3, 4])
  })

  it('keeps pages, category links, and attachments navigable after an Obsidian vault round trip', () => {
    const notes = [
      note('home', 'Home', '[[night-sky|Stars]]\n\n![Moon](blob:moon)\n\n[[Category:Space]]'),
      note('night-sky', 'Night Sky', '## Stars\n\n`[[literal]]`'),
    ]
    const files = buildObsidianVault(wiki, notes, {
      files: { 'media/moon.png': new Uint8Array([1, 2]) },
      urlMap: new Map([['blob:moon', 'media/moon.png']]),
      cidMap: new Map(),
    })
    const decode = (name: string) => new TextDecoder().decode(files[name])
    expect(decode('Start Here.md')).toContain('[[Categories/space|Space]]')
    expect(decode('Pages/home.md')).toContain('[[Pages/night-sky|Stars]]')
    expect(decode('Pages/home.md')).toContain('../Attachments/moon.png')
    expect(decode('Pages/night-sky.md')).toContain('`[[literal]]`')
    const imported = parseMarkdownVault(files, 'Field guide')
    expect(imported.notes.map((item) => item.slug)).toEqual(['home', 'night-sky'])
    expect(imported.notes[0].content).toContain('[[night-sky|Stars]]')
    expect(imported.notes[0].content).toContain('![Moon](media/image-1.png)')
    expect(imported.notes[0].content).toContain('[[Category:Space]]')
    expect(Object.keys(imported.mediaFiles ?? {})).toEqual(['media/image-1.png'])
  })

  it('lists each category member once, by title, using the first note for a slug', () => {
    const files = buildObsidianVault(wiki, [
      note('z', 'Zulu', '[[Category:Space]][[Category:space]]'),
      note('z', 'Duplicate', '[[Category:SPACE]]'),
      note('a', 'Alpha', '[[Category:Space]]'),
    ], { files: {}, urlMap: new Map(), cidMap: new Map() })
    expect(new TextDecoder().decode(files['Categories/space.md'])).toBe(
      '# Space\n\n[[Start Here]]\n\n- [[Pages/a|Alpha]]\n- [[Pages/z|Zulu]]\n',
    )
  })

  it('keeps nested suffix collisions and non-Latin headings in source order', () => {
    const headings = ['Atlas', 'Atlas-2', 'Atlas', 'Atlas-2', 'Atlas', '\u96ea', '\u6d77']
    const files = Object.fromEntries(headings.map((title, i) =>
      [`Folder-${i}/Index.md`, text.encode(`# ${title}\n\n[[Folder-2/Index|other]]`)],
    ))
    const { notes } = parseMarkdownVault(files, 'Atlas')
    expect(notes.map((page) => page.slug)).toEqual([
      'atlas', 'atlas-2', 'atlas-3', 'atlas-2-2', 'atlas-4', 'imported-page', 'imported-page-2',
    ])
    expect(notes[0].content).toContain('[[atlas-3|other]]')
    expect(notes.map((page) => page.title)).toEqual(headings)
  })

  it('rewrites longer references first and preserves literal, cascading media replacements', () => {
    const urls = new Map([
      ['blob:a', 'media/short.png'],
      ['blob:ab', 'blob:cd'],
      ['blob:cd', 'media/$&.png'],
      ['', 'ignored'],
    ])
    const rewrite = createContentUrlRewriter(urls)
    expect(rewrite('![\u96ea](blob:ab) blob:a')).toBe('![\u96ea](media/$&.png) media/short.png')
    expect(rewrite('blob:ab blob:ab')).toBe('media/$&.png media/$&.png')
    const remap = createContentMediaRemapper(new Map([
      ['media/file', { blobUrl: 'blob:short', blobJson: null }],
      ['media/file.png', { blobUrl: 'blob:long', blobJson: null }],
    ]))
    expect(remap('media/file.png media/file')).toBe('blob:long blob:short')
  })

  it('retains Markdown structure and unrelated frontmatter on direct import', () => {
    const source = '---\r\ntitle: Test\r\ntags: [test]\r\n---\r\n\r\n## Heading\r\n\r\n```js\r\ncode()\r\n```\r\n'
    const imported = readMarkdownNote(source, 'demo.md')
    expect(imported.title).toBe('Test')
    expect(imported.content).toContain('tags: [test]')
    expect(imported.content).toContain('## Heading\n\n```js\ncode()\n```')
  })
})
