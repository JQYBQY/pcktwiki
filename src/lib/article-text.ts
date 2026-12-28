import MarkdownIt from 'markdown-it'
import { stripFrontmatter } from './lichen/frontmatter'

// Plain reading surfaces should neither navigate the parent nor fetch media.
let markdown: MarkdownIt | undefined
export function articleText(content: string) {
  markdown ??= new MarkdownIt({ html: false, linkify: false }).disable(['image', 'link', 'autolink'])
  return markdown.render(stripFrontmatter(content))
}
