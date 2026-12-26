import { afterEach, expect, it, vi } from 'vitest'
import { tangledTextFile } from './tangled'

const repo = { did: 'did:plc:repo', owner: 'did:plc:writer', name: 'atlas', description: '', knot: 'knot.example' }

afterEach(() => vi.unstubAllGlobals())

it('decodes a Tangled preview when a UTF-8 character spans chunks', async () => {
  const bytes = new TextEncoder().encode('a\u2603b')
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, 2))
      controller.enqueue(bytes.slice(2))
      controller.close()
    },
  })
  vi.stubGlobal('fetch', async () => new Response(stream))
  await expect(tangledTextFile(repo, 'main', 'README.md')).resolves.toBe('a\u2603b')
})

it('reports invalid UTF-8 instead of displaying corrupted repository text', async () => {
  vi.stubGlobal('fetch', async () => new Response(Uint8Array.of(0xff)))
  await expect(tangledTextFile(repo, 'main', 'binary.dat')).rejects.toThrow('This file is not UTF-8 text.')
})
