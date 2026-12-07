import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'

const { values } = parseArgs({ options: {
  'baseline-modules': { type: 'string' },
  'baseline-snapshot': { type: 'string' },
  'baseline-build': { type: 'string' },
  'current-build': { type: 'string', default: 'dist' },
  output: { type: 'string', default: '.e2e/performance.json' },
} })
const source = (file) => /^(src|packages|worker\/src|infra|scripts|lexicons)\//.test(file) &&
  /\.(?:[cm]?[jt]sx?|vue|css|html|sql|json|toml)$/.test(file) &&
  !/(?:\.test\.|\/\.wrangler\/|package-lock\.json$|^scripts\/(?:review|verify)-)/.test(file)
const nonblank = (body) => body.split(/\r?\n/).filter((line) => line.trim()).length
const measurements = []

function record(label, unit, before, after, sample) {
  measurements.push({ label, unit, before, after, sample })
}

const articles = 12_000
const target = '2026-12-07T00:00:00.000Z'
const content = 'The northern trails were surveyed and updated for the Atlas.'
const server = await createServer({
  configFile: 'vite.snapshot.config.ts', appType: 'custom', logLevel: 'error',
  server: { middlewareMode: true, watch: null, hmr: false },
  optimizeDeps: { noDiscovery: true, include: [] },
})
try {
  const { createDiff } = await server.ssrLoadModule('/src/lib/lichen/diff.ts')
  const patch = createDiff('', content)
  const notes = []
  const revisions = []
  for (let page = 0; page < articles; page++) {
    const uri = `at://did:plc:fixture/wiki.lichen.note/${page}`
    notes.push({ uri, slug: `page-${page}`, content })
    for (let index = 0; index < 6; index++) {
      revisions.push({
        uri: `${uri}/${index}`, noteRef: uri, parentRevision: index ? `${uri}/${index - 1}` : undefined,
        diff: index ? '' : patch, diffFormat: 'diff-match-patch', createdAt: target,
      })
    }
  }

  function measureRewind(plan) {
    const start = performance.now()
    const result = plan(notes, revisions, target)
    assert.equal(result.restore.length + result.remove.length, 0)
    assert.equal(result.unchanged.length, articles)
    return performance.now() - start
  }

  function medianRun(plan) {
    return Array.from({ length: 3 }, () => measureRewind(plan)).sort((a, b) => a - b)[1]
  }

  async function countReads(client, sample) {
    let calls = 0
    const fetcher = globalThis.fetch
    try {
      globalThis.fetch = async () => {
        calls++
        await new Promise((resolve) => setTimeout(resolve, 1))
        return Response.json({ records: [], linking_records: [], total: 0 })
      }
      await Promise.all(Array.from({ length: 120 }, () => client.fetchBacklinks({
        target: `at://did:plc:fixture/wiki.lichen.wiki/${sample}`, collection: 'app.bsky.feed.post', path: '.embed.external.uri',
      })))
    } finally { globalThis.fetch = fetcher }
    return calls
  }

  const current = await server.ssrLoadModule('/src/lib/lichen/wiki-versions.ts')
  const currentClient = await server.ssrLoadModule('/src/lib/constellation/client.ts')
  const baseline = values['baseline-modules']
  const previous = baseline && await server.ssrLoadModule(`/${baseline}/wiki-versions.ts`)
  const previousClient = baseline && await server.ssrLoadModule(`/${baseline}/client.ts`)
  measureRewind(current.planWikiRewind)
  const rewind = medianRun(current.planWikiRewind)
  record('Plan rewind for 12,000 articles', 'ms', previous ? medianRun(previous.planWikiRewind) : null, rewind,
    'Median of 3 runs, 72,000 valid revisions')
  record('Upstream requests for 120 identical backlink reads', 'requests', previousClient ? await countReads(previousClient, 'before') : null,
    await countReads(currentClient, 'after'), 'Concurrent reads against a controlled service fixture')
} finally { await server.close() }

const previousSource = values['baseline-snapshot'] && JSON.parse(readFileSync(values['baseline-snapshot'], 'utf8')).files
const files = new Set(execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], { encoding: 'utf8' }).split('\0'))
record('First-party production code', 'nonblank lines',
  previousSource ? Object.keys(previousSource).filter(source).reduce((sum, file) => sum + previousSource[file].lines, 0) : null,
  [...files].filter((file) => source(file) && existsSync(file)).reduce((sum, file) => sum + nonblank(readFileSync(file, 'utf8')), 0),
  'App, Pocket packages, commerce Worker, deployment code, scripts, and lexicons')

function entrySize(dir) {
  const html = readFileSync(join(dir, 'index.html'), 'utf8')
  const entry = html.match(/<script type="module"[^>]* src="\/([^\"]+)"/)?.[1]
  if (!entry) throw new Error(`A root-domain production build is required in ${dir}.`)
  return gzipSync(readFileSync(join(dir, entry))).length
}
if (existsSync(join(values['current-build'], 'index.html'))) {
  record('Production entry JavaScript', 'gzip bytes', values['baseline-build'] ? entrySize(values['baseline-build']) : null,
    entrySize(values['current-build']), 'Same build settings and compressor')
}

mkdirSync(dirname(values.output), { recursive: true })
writeFileSync(values.output, JSON.stringify(measurements, null, 2))
console.table(measurements.map(({ label, unit, before, after }) => ({
  label, unit, before: before === null ? '–' : Math.round(before), after: Math.round(after),
  improvement: before ? `${(before / after).toFixed(2)}×` : '–',
})))
