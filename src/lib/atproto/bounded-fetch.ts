const MAX_JSON_BYTES = 16 * 1024 * 1024
const MAX_JSON_VALUES = 100_000
const MAX_COLLECTION_ENTRIES = 4096
const MAX_JSON_DEPTH = 64
const TOO_LARGE = 'This AT Protocol server returned too much data in one response.'

/** Bound input before SDK schema validation, keeping binary downloads streaming. */
export async function checkAtprotoResponse(response: Response, countBytes?: (bytes: number) => void): Promise<Response> {
  const mime = response.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() ?? ''
  if (!response.body || (mime !== 'application/json' && !mime.endsWith('+json'))) return response

  if (Number(response.headers.get('Content-Length')) > MAX_JSON_BYTES) {
    void response.body.cancel().catch(() => {})
    throw new Error(TOO_LARGE)
  }

  // Keep the original response's URL and redirect metadata for the OAuth SDK.
  const reader = response.clone().body!.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      countBytes?.(value.byteLength)
      size += value.byteLength
      if (size > MAX_JSON_BYTES) throw new Error(TOO_LARGE)
      text += decoder.decode(value, { stream: true })
    }
    text += decoder.decode()
    if (text) checkStructure(JSON.parse(text))
  } catch (error) {
    void reader.cancel().catch(() => {})
    void response.body.cancel().catch(() => {})
    throw error
  } finally {
    reader.releaseLock()
  }
  return response
}

function checkStructure(root: unknown): void {
  let remaining = MAX_JSON_VALUES
  function visit(value: unknown, depth: number) {
    if (--remaining < 0 || depth > MAX_JSON_DEPTH) throw new Error(TOO_LARGE)
    if (typeof value !== 'object' || value === null) return
    const children = Array.isArray(value) ? value : Object.values(value)
    if (children.length > MAX_COLLECTION_ENTRIES) throw new Error(TOO_LARGE)
    for (const child of children) visit(child, depth + 1)
  }
  visit(root, 0)
}

export function boundedAtprotoFetch(
  fetcher: typeof fetch = (...args) => fetch(...args),
  countBytes?: (bytes: number) => void,
): typeof fetch {
  return async (...args) => checkAtprotoResponse(await fetcher(...args), countBytes)
}
