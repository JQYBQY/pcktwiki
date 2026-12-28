// A single ordinary paragraph needs neither parsing nor HTML. Anything that
// could be a link, list, heading, entity or inline token uses the full renderer.
export function plainParagraph(source: string) {
  return /^\p{L}[\p{L}\p{N} ,!?;’'.]*$/u.test(source) && !/\.(?! |$)/.test(source)
}

type Renderer = typeof import('./markdown').renderMarkdown
let pending: Promise<Renderer> | undefined
export function loadMarkdown() {
  return pending ??= import('./markdown').then(m => m.renderMarkdown).catch(error => {
    pending = undefined
    throw error
  })
}
