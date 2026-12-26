#!/usr/bin/env node
import { mkdir, rename, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { loadWikiReader } from './wiki-reader.mjs'

const output = fileURLToPath(new URL('../public/mirrors/', import.meta.url))
const targets = [
  { handle: 'juprodh.me', slug: 'welcome-to-lichen' },
  { handle: 'mfzx.net', slug: 'at-protocol-paper-errata-and-details' },
]

const reader = await loadWikiReader()
try {
  const { resolveHandleToDid, getRepoReadAgent, publicMirror } = reader.module
  const entries = await Promise.all(targets.map(async ({ handle, slug }) => {
    const did = await resolveHandleToDid(handle)
    return publicMirror(await getRepoReadAgent(did), handle, did, slug)
  }))
  for (const entry of entries) {
    const dir = join(output, entry.handle)
    const file = join(dir, entry.slug + '.json')
    await mkdir(dir, { recursive: true })
    await writeFile(file + '.tmp', JSON.stringify(entry))
    await rename(file + '.tmp', file)
    console.log(file)
  }
} finally {
  await reader.close()
}
