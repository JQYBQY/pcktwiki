import { expect, it, vi } from 'vitest'
import { strToU8, zipSync } from 'fflate'
import { verifyBackup } from '@/lib/export/verify-backup'
import { exportWikiZip, type WikiBundleData } from '@/lib/export/wiki-bundle'

vi.mock('@/lib/markdown', () => ({ renderMarkdown: (content: string) => content }))

const createdAt = '2026-12-01T04:05:06Z'
const revision = {
  uri: 'at://old/revision/1', noteRef: 'at://old/note/home', cid: 'old', createdAt,
  diff: 'First', diffFormat: 'full-text',
}
const bundle: WikiBundleData = {
  manifest: {
    version: 3, exportedAt: createdAt, noteCount: 1,
    wiki: { name: 'Atlas', slug: 'atlas', language: 'en', visibility: 'public' },
  },
  notes: [{ slug: 'home', title: 'Home', content: 'First' }],
  revisions: { home: [revision] },
}

function archive(fields = {}, files = {}) {
  return new Blob([zipSync({
    'manifest.json': strToU8(JSON.stringify({ ...bundle.manifest, ...fields })),
    'notes/home.md': strToU8('First'),
    ...files,
  })])
}

it('counts the actual pages and revisions written by a new backup', async () => {
  const file = await exportWikiZip(bundle)
  expect(await verifyBackup(file)).toEqual({ name: 'Atlas', count: 1, revisions: 1, media: 0, countedHistory: true })
})

it('flags unknown revision coverage on a valid legacy backup', async () => {
  expect(await verifyBackup(archive({ version: 1 }))).toMatchObject({ count: 1, countedHistory: false })
})

it('detects missing pages, media, settings, static site and missing history files', async () => {
  await expect(verifyBackup(archive({ noteCount: 2 }))).rejects.toThrow(/page count/)
  await expect(verifyBackup(archive({ mediaCount: 2 }))).rejects.toThrow(/media count/)
  await expect(verifyBackup(archive({ includesChrome: true }))).rejects.toThrow(/settings/)
  const missing = strToU8(JSON.stringify({ headerImage: { path: 'media/missing.png' } }))
  await expect(verifyBackup(archive({}, { 'wiki.json': missing }))).rejects.toThrow(/image is missing/)
  await expect(verifyBackup(archive({ includesStaticSite: true }))).rejects.toThrow(/homepage/)
  await expect(verifyBackup(archive({ revisionCount: 3 }))).rejects.toThrow(/revision count/)
})

it('rejects orphaned, corrupt and incomplete history instead of skipping it as a best effort import would', async () => {
  const key = 'revisions/home.json'
  await expect(verifyBackup(archive({}, { 'revisions/other.json': strToU8('[]') }))).rejects.toThrow(/corresponding/)
  await expect(verifyBackup(archive({}, { [key]: strToU8('{') }))).rejects.toThrow()
  const chain = strToU8(JSON.stringify([{ ...revision, parentRevision: 'at://missing' }]))
  await expect(verifyBackup(archive({}, { [key]: chain }))).rejects.toThrow(/earlier/)
  const self = strToU8(JSON.stringify([{ ...revision, parentRevision: revision.uri }]))
  await expect(verifyBackup(archive({}, { [key]: self }))).rejects.toThrow(/itself/)
})

it('rejects unsafe paths and oversized files before opening their contents', async () => {
  await expect(verifyBackup(archive({}, { '../bad.md': strToU8('') }))).rejects.toThrow(/unsafe/)
  const arrayBuffer = vi.fn()
  await expect(verifyBackup({ size: 129 * 1024 * 1024, arrayBuffer } as unknown as Blob)).rejects.toThrow(/limit/)
  expect(arrayBuffer).not.toHaveBeenCalled()
})

it('prevents silent overwrite of same-address pages during backup', async () => {
  await expect(exportWikiZip({ ...bundle, notes: [...bundle.notes, ...bundle.notes] })).rejects.toThrow(/duplicate/)
})
