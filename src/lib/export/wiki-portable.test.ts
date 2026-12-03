import { describe, expect, it } from 'vitest'
import { openZim } from '@pocket-app/wiki/zim'
import { createZim } from '@pocket-app/wiki/zim-writer'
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

  it('retains Markdown structure and unrelated frontmatter on direct import', () => {
    const source = '---\r\ntitle: Test\r\ntags: [test]\r\n---\r\n\r\n## Heading\r\n\r\n```js\r\ncode()\r\n```\r\n'
    const imported = readMarkdownNote(source, 'demo.md')
    expect(imported.title).toBe('Test')
    expect(imported.content).toContain('tags: [test]')
    expect(imported.content).toContain('## Heading\n\n```js\ncode()\n```')
  })
})
