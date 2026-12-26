/** Yield the raw text of each complete [[...]] pair, including repeated links. */
export function* wikilinkBodies(content: string): Generator<string> {
  let pos = 0
  while (pos < content.length) {
    const start = content.indexOf('[[', pos)
    if (start === -1) return
    const end = content.indexOf(']]', start + 2)
    if (end === -1) return
    yield content.slice(start + 2, end)
    pos = end + 2
  }
}
