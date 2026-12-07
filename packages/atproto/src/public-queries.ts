const MAX_ACTIVE_PER_ORIGIN = 4
const MAX_ATTEMPTS = 3
const MAX_RETRY_WAIT = 30_000

class OriginQueue {
  active = 0
  retryAt = 0
  private waiting = new Set<() => void>()

  async run<T>(operation: () => Promise<T>, signal?: AbortSignal | null): Promise<T> {
    signal?.throwIfAborted()
    if (this.active < MAX_ACTIVE_PER_ORIGIN) {
      this.active++
    } else {
      await new Promise<void>((resolve, reject) => {
        const start = () => {
          signal?.removeEventListener('abort', abort)
          resolve()
        }
        const abort = () => {
          this.waiting.delete(start)
          reject(signal?.reason)
        }
        this.waiting.add(start)
        signal?.addEventListener('abort', abort, { once: true })
      })
    }

    try {
      signal?.throwIfAborted()
      return await operation()
    } finally {
      const next = this.waiting.values().next().value
      if (next) {
        this.waiting.delete(next)
        next()
      } else {
        this.active--
      }
    }
  }
}

const origins = new Map<string, OriginQueue>()

function delay(ms: number, signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', abort)
      resolve()
    }, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}

function retryDelay(header: string | null, attempt: number): number {
  if (header && /^\d+$/.test(header.trim())) return Number(header) * 1000
  const date = header ? Date.parse(header) : NaN
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return 1000 * 2 ** attempt + Math.random() * 200
}

/** Shared budget for public queries. Procedures never enter the retry loop. */
export async function fetchPublicQuery(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const request = input instanceof Request ? input : null
  const method = (init?.method ?? request?.method ?? 'GET').toUpperCase()
  if (method !== 'GET') return fetch(input, init)

  const url = new URL(request?.url ?? String(input), globalThis.location?.href)
  const signal = init?.signal ?? request?.signal
  const queue = origins.get(url.origin) ?? new OriginQueue()
  origins.set(url.origin, queue)
  try {
    return await queue.run(async () => {
      for (let attempt = 0; ; attempt++) {
        let wait = queue.retryAt - Date.now()
        while (wait > 0 && wait <= MAX_RETRY_WAIT) {
          await delay(wait, signal)
          wait = queue.retryAt - Date.now()
        }
        if (wait > MAX_RETRY_WAIT) {
          return Response.json({ error: 'RateLimitExceeded' }, {
            status: 429, headers: { 'Retry-After': String(Math.ceil(wait / 1000)) },
          })
        }

        const response = await fetch(input, init)
        if (response.status !== 429) return response
        const retryIn = retryDelay(response.headers.get('Retry-After'), attempt)
        queue.retryAt = Math.max(queue.retryAt, Date.now() + retryIn)
        if (retryIn > MAX_RETRY_WAIT || attempt + 1 === MAX_ATTEMPTS) return response
        void response.body?.cancel().catch(() => {})
      }
    }, signal)
  } finally {
    if (queue.active === 0 && queue.retryAt <= Date.now()) origins.delete(url.origin)
  }
}

/** Cache only successful public reads and share a single pending lookup per key. */
export function createPublicReadCache<K, V>(ttlMs: number, maxEntries = 256) {
  const entries = new Map<K, { promise: Promise<V>; expiresAt: number }>()

  return (key: K, load: () => Promise<V>): Promise<V> => {
    const current = entries.get(key)
    if (current && current.expiresAt > Date.now()) return current.promise

    const entry = { promise: Promise.resolve().then(load), expiresAt: Infinity }
    entries.set(key, entry)
    void entry.promise.then(() => {
      entry.expiresAt = Date.now() + ttlMs
      if (entries.size <= maxEntries) return
      for (const [cachedKey, cached] of entries) {
        if (cached.expiresAt !== Infinity) entries.delete(cachedKey)
        if (entries.size <= maxEntries) break
      }
    }, () => {
      if (entries.get(key) === entry) entries.delete(key)
    })
    return entry.promise
  }
}
