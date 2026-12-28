import { mkdir, rename, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = fileURLToPath(new URL('../', import.meta.url))
const [outDir = 'dist', priorSite] = process.argv.slice(2)
const server = await createServer({
  root,
  configFile: resolve(root, 'vite.snapshot.config.ts'),
  server: { middlewareMode: true, watch: null, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
  logLevel: 'error',
})

// A wedged provider must not consume the whole release, including fallback.
const timeout = setTimeout(() => {
  console.error('[directory] snapshot refresh timed out')
  process.exit(1)
}, 100_000)
try {
  const { DIRECTORY_SNAPSHOT_FILE, fetchWikiDirectorySnapshot, readWikiDirectorySnapshot } =
    await server.ssrLoadModule('/src/lib/lichen/wiki-directory-snapshot.ts')
  const output = resolve(root, outDir, DIRECTORY_SNAPSHOT_FILE)
  const write = async (snapshot) => {
    await mkdir(dirname(output), { recursive: true })
    await writeFile(`${output}.tmp`, `${JSON.stringify(snapshot)}\n`)
    await rename(`${output}.tmp`, output)
  }
  const previous = priorSite && await fetchWikiDirectorySnapshot(new URL(
    DIRECTORY_SNAPSHOT_FILE, `${priorSite.replace(/\/$/, '')}/`,
  ).href)
  if (previous) await write(previous)

  try {
    const { crawlWikiDirectory, loadIndexedDirectory, mergeWikiDiscoveries } =
      await server.ssrLoadModule('/src/lib/lichen/wiki-directory.ts')
    const indexed = await loadIndexedDirectory().catch((error) => {
      console.warn('[directory] Lichen search unavailable:', error.message)
      return null
    })
    // Recheck published owners and include owners missing from the relay.
    const additionalDids = [...(indexed ?? []), ...(previous?.wikis ?? [])].map((row) => row.did)
    const { wikis, failedRepos, repoCount } = await crawlWikiDirectory(additionalDids)
    // Avoid replacing a usable release with a substantially incomplete crawl.
    if (failedRepos.length > Math.floor(repoCount / 10) || !wikis.length) {
      throw new Error(`Incomplete crawl (${failedRepos.length} of ${repoCount} repositories unavailable)`)
    }
    // Use indexed activity only for wikis verified as public by their PDS.
    const activityByWiki = new Map(
      (indexed ?? previous?.wikis ?? []).map((row) => [`${row.did}/${row.slug}`, row]),
    )
    const published = mergeWikiDiscoveries([], wikis).map((row) => {
      const activity = activityByWiki.get(`${row.did}/${row.slug}`)
      return { ...row, lastActivity: activity?.lastActivity, noteCount: activity?.noteCount }
    }).sort((a, b) => a.did.localeCompare(b.did) || a.slug.localeCompare(b.slug))
    const snapshot = readWikiDirectorySnapshot({
      version: 1, generatedAt: new Date().toISOString(), wikis: published,
    })
    if (!snapshot) throw new Error('Directory data did not match the snapshot format')
    await write(snapshot)
    if (priorSite) {
      const { socialPages } = await import('./social-pages.mjs')
      await socialPages(server, outDir, priorSite, published).catch(error => console.warn('[social]', error.message))
    }
    console.log(`[directory] refreshed ${published.length} public wikis from ${repoCount - failedRepos.length} repositories`)
  } catch (error) {
    if (previous) {
      console.warn(`::warning::[directory] kept the snapshot from ${previous.generatedAt}: ${error.message}`)
    } else {
      throw error
    }
  }
} finally {
  clearTimeout(timeout)
  await server.close()
}
