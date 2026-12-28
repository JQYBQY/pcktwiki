import { expect, it } from 'vitest'
import { plainParagraph } from './reader-markdown'

it('recognizes a single plain paragraph without losing Markdown formatting or links', () => {
  for (const source of ['The atlas records old roads.', 'Café 2, open today!', '東京の散歩']) {
    expect(plainParagraph(source)).toBe(true)
  }
  for (const source of [
    '', '1. First', '  indented', 'Text\nnext', 'Title\n====', '---\nstatus: draft\n---\nText',
    'See example.org', 'name@example.org', '[[Guide]]', 'a &amp; b', '<b>text</b>',
    'Use `code`', 'a *word*', '{{youtube abc}}', '# Heading', 'redirect: other',
  ]) expect(plainParagraph(source), source).toBe(false)
})
