import { describe, expect, it } from 'vitest'
import { buildYouTubeEmbedHtml, parseYouTubeId } from '@/lib/youtube'

describe('parseYouTubeId', () => {
  it.each([
    ['accepts a bare 11-character id', 'dQw4w9WgXcQ'],
    ['accepts a watch URL with extra query params', 'https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=43s'],
    ['accepts a scheme-less watch URL', 'youtube.com/watch?v=dQw4w9WgXcQ'],
    ['accepts a youtu.be short URL', 'https://youtu.be/dQw4w9WgXcQ'],
    ['accepts a youtu.be URL with a query string', 'https://youtu.be/dQw4w9WgXcQ?si=abc'],
    ['accepts an embed URL', 'https://www.youtube.com/embed/dQw4w9WgXcQ'],
    ['accepts a shorts URL', 'https://www.youtube.com/shorts/dQw4w9WgXcQ'],
    ['accepts a live URL', 'https://www.youtube.com/live/dQw4w9WgXcQ'],
    ['trims surrounding whitespace', '  dQw4w9WgXcQ \n'],
  ])('%s', (_, input) => {
    expect(parseYouTubeId(input)).toBe('dQw4w9WgXcQ')
  })

  it('returns null for empty input', () => {
    expect(parseYouTubeId('')).toBeNull()
    expect(parseYouTubeId('   ')).toBeNull()
  })

  it.each([
    ['returns null for a too-short id', 'short'],
    ['returns null for unrelated text', 'not a video link'],
    ['returns null for a watch URL without a v param', 'https://youtube.com/watch?list=PLabc'],
  ])('%s', (_, input) => {
    expect(parseYouTubeId(input)).toBeNull()
  })
})

describe('buildYouTubeEmbedHtml', () => {
  it('emits a nocookie iframe for a valid id', () => {
    const html = buildYouTubeEmbedHtml('dQw4w9WgXcQ')
    expect(html).toContain('youtube-nocookie.com/embed/dQw4w9WgXcQ')
    expect(html).toContain('allowfullscreen')
    expect(html).toContain('class="yt-iframe"')
  })

  it('extracts the id from a pasted URL', () => {
    expect(buildYouTubeEmbedHtml('https://youtu.be/dQw4w9WgXcQ')).toContain(
      'embed/dQw4w9WgXcQ',
    )
  })

  it('returns an empty string for garbage so the shortcode is left intact', () => {
    expect(buildYouTubeEmbedHtml('not a video')).toBe('')
  })
})
