import { consumeDownload, findDownload } from './db'
import type { Env } from './types'

const privateHeaders = {
  'Cache-Control': 'private, no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
}

function unavailable(message: string, status: number): Response {
  return new Response(message, { status, headers: privateHeaders })
}

export async function serveDownload(env: Env, token: string): Promise<Response> {
  const download = await findDownload(env, token)
  if (!download) return unavailable('This download link has expired.', 404)

  if (!download.object_key) {
    const legacy = URL.parse(download.file)
    if (!download.session_id.startsWith('cs_test_') || legacy?.protocol !== 'https:') {
      return unavailable('This file is unavailable. Contact store support for help.', 404)
    }
    if (!await consumeDownload(env, token)) return unavailable('This download link has expired.', 404)
    return new Response(null, { status: 302, headers: { ...privateHeaders, Location: legacy.href } })
  }

  const object = await env.DOWNLOADS?.get(download.object_key)
  if (!object) return unavailable('This file is temporarily unavailable.', 503)
  if (!await consumeDownload(env, token)) {
    await object.body.cancel()
    return unavailable('This download link has expired.', 404)
  }

  const filename = download.object_key.split('/').pop()?.replace(/[^a-zA-Z0-9._-]/g, '_') || 'download'
  return new Response(object.body, {
    headers: {
      ...privateHeaders,
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Content-Length': String(object.size),
    },
  })
}
