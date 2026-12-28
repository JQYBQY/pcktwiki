#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { loadWikiReader } from './wiki-reader.mjs'

const zip = promisify(gzip)

export function bulkHandler(service) {
  const encoded = new WeakMap()

  async function prepare(snapshot) {
    const body = Buffer.from(JSON.stringify(snapshot))
    return { body, compressed: await zip(body) }
  }

  return async (req, res) => {
    // Strip the query without interpreting user input as another URL.
    const path = req.url.split('?', 1)[0].slice(1)
    const target = service.lookup(path)
    res.setHeader('Cache-Control', 'no-store')
    if (!target || req.method !== 'GET') {
      res.writeHead(target ? 405 : 404).end()
      return
    }
    try {
      const snapshot = await target.read()
      if (!snapshot) {
        res.writeHead(503).end()
        return
      }
      if (!encoded.has(snapshot)) encoded.set(snapshot, prepare(snapshot))
      const { body, compressed } = await encoded.get(snapshot)
      const acceptsGzip = req.headers['accept-encoding']?.split(',').some(value => value.trim() === 'gzip')
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('X-Wiki-Bulk-Bytes', body.length)
      res.setHeader('Vary', 'Accept-Encoding')
      if (acceptsGzip) res.setHeader('Content-Encoding', 'gzip')
      const payload = acceptsGzip ? compressed : body
      res.setHeader('Content-Length', payload.length)
      res.writeHead(200).end(payload)
    } catch {
      if (!res.headersSent) res.writeHead(503)
      res.end()
    }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [, , file, listenPort = '4329'] = process.argv
  if (!file) throw new Error('Usage: node scripts/wiki-bulk-server.mjs <targets.json> [port]')
  const targets = JSON.parse(await readFile(file, 'utf8'))
  const reader = await loadWikiReader()
  const service = reader.module.createBulkReader(targets)
  const server = createServer(bulkHandler(service))
  server.listen(Number(listenPort), '127.0.0.1', () => {
    console.log('Wiki bulk reader listening at http://127.0.0.1:' + server.address().port)
    void service.warm()
  })
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close(() => void reader.close()))
}
