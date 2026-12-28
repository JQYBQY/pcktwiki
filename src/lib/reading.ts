export interface Reading {
  path: string
  title: string
  wiki: string
  y: number
  articleOffset?: number
}
export interface Bookmark extends Reading { list: string }
export interface Shelf { recent: Reading[]; saved: Bookmark[]; paused: boolean }

export function publicPath(handle: string, wiki: string, slug: string) {
  return '/@' + [handle, wiki, slug].map(encodeURIComponent).join('/')
}

function valid(value: Reading) {
  return value && typeof value.path === 'string' && /^\/@[^/?#]+\/[^/?#]+\/[^/?#]+$/.test(value.path)
    && typeof value.title === 'string' && typeof value.wiki === 'string' && Number.isFinite(value.y)
}

export function shelfFor(did?: string | null) {
  const key = 'pckt.reading.v1.' + (did || 'guest')
  const storage = () => did ? localStorage : sessionStorage
  function read(): Shelf {
    try {
      const data = JSON.parse(storage().getItem(key) || '{}')
      return {
        recent: Array.isArray(data.recent) ? data.recent.filter(valid).slice(0, 30) : [],
        saved: Array.isArray(data.saved) ? data.saved.filter((row: Bookmark) => valid(row) && typeof row.list === 'string') : [],
        paused: data.paused === true,
      }
    } catch {
      return { recent: [], saved: [], paused: true }
    }
  }
  function update(edit: (s: Shelf) => void) {
    const data = read()
    edit(data)
    try {
      storage().setItem(key, JSON.stringify(data))
      return true
    } catch { return false }
  }
  return { read, update }
}

export function recordVisit(shelf: Shelf, item: Reading) {
  if (shelf.paused || !valid(item)) return
  shelf.recent = [item, ...shelf.recent.filter(row => row.path !== item.path)].slice(0, 30)
}
