// A standalone, anonymous reader. No application router, sign-in, media or local drafts.
import { articleText } from './lib/article-text'
import { resolveHandleToDid, getRepoReadAgent, publicMirror } from './lib/lichen/wiki-reader'
import { canShareArticle } from './lib/lichen/public-article'

const article = document.querySelector('article')!
async function show() {
  const match = /^#\/@([^/]+)\/([^/]+)\/([^/]+)$/.exec(location.hash)
  if (!match) throw new Error('Missing article')
  const [handle, wiki, slug] = match.slice(1).map(decodeURIComponent)
  if (![handle, wiki, slug].every(s => /^[a-z0-9][a-z0-9._~:-]{0,511}$/i.test(s))) throw new Error('Invalid article')
  const did = await resolveHandleToDid(handle)
  const entry = await publicMirror(await getRepoReadAgent(did), handle, did, wiki)
  const note = entry.notesWithContent.find(n => n.slug === slug)
  if (!note || !entry.wiki || !canShareArticle(note)) throw new Error('Unavailable')
  const title = document.createElement('h1')
  title.textContent = document.title = note.title
  const author = document.createElement('small')
  author.textContent = entry.wiki.name + ' · @' + handle
  const body = document.createElement('div')
  body.innerHTML = articleText(note.content)
  article.replaceChildren(author, title, body)
}
show().catch(() => { article.textContent = 'This public article is unavailable.' })
