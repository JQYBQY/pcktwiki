import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { createServer } from 'vite'

const { values } = parseArgs({ options: {
  reader: { type: 'boolean' },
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

  function compareRewind(label, sample, plans, run, check) {
    const times = new Map(plans.map((plan) => [plan, []]))
    for (let pass = 0; pass <= 5; pass++) {
      for (const plan of pass % 2 ? plans : [...plans].reverse()) {
        const start = performance.now()
        const result = run(plan)
        const elapsed = performance.now() - start
        check(result)
        if (pass) times.get(plan).push(elapsed)
      }
    }
    const median = (plan) => times.get(plan).sort((a, b) => a - b)[2]
    record(label, 'ms', plans.length === 2 ? median(plans[1]) : null, median(plans[0]),
      'Median of 5 runs after warmup, ' + sample)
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
  const plans = [current.planWikiRewind]
  if (previous) plans.push(previous.planWikiRewind)
  compareRewind('Plan rewind for 12,000 articles', '72,000 valid revisions', plans,
    (plan) => plan(notes, revisions, target), (result) => {
      assert.equal(result.restore.length + result.remove.length, 0)
      assert.equal(result.unchanged.length, articles)
    })

  const versions = Array.from({ length: 40 }, (_, i) => ({
    content: content + ' Version ' + i,
    createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
  }))
  const edits = versions.map((version, i) => ({
    createdAt: version.createdAt,
    diffFormat: 'diff-match-patch',
    diff: createDiff(versions[i - 1]?.content ?? '', version.content),
    snapshot: i % 5 === 4 ? version.content : undefined,
  }))
  const pages = notes.slice(0, 1500).map((note) => ({ ...note, content: versions.at(-1).content }))
  const history = pages.flatMap(({ uri }) => edits.map((edit, i) => ({
    ...edit, noteRef: uri, uri: uri + '/' + i, parentRevision: i ? uri + '/' + (i - 1) : undefined,
  })))
  const cutoff = versions[37]
  compareRewind('Rewind 1,500 articles with snapshots', '40 revisions each, snapshot every fifth edit', plans,
    (plan) => plan(pages, history, cutoff.createdAt), (result) => {
      assert.equal(result.restore.length, pages.length)
      result.restore.forEach(({ note, contentAtTime }, i) => {
        assert.equal(note.uri, pages[i].uri)
        assert.equal(contentAtTime, cutoff.content)
      })
    })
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
  // A split entry may be a tiny bootstrap. Count its static module preloads too.
  const initial = new Set([...html.matchAll(/<script type="module"[^>]* src="\/([^"]+)"/g)].map(match => match[1]))
  for (const [, file] of html.matchAll(/<link rel="modulepreload"[^>]* href="\/([^"]+)"/g)) {
    initial.add(file)
  }
  // The route preloader also describes the mandatory dynamic app shell.
  // Count its JS even when the HTML entry starts a guest lookup first.
  const shell = html.match(/"shell":(\[[^\]]*\])/)
  if (shell) {
    for (const file of JSON.parse(shell[1])) {
      if (file.endsWith('.js')) initial.add(file)
    }
  }
  return [...initial].reduce((size, file) => size + gzipSync(readFileSync(join(dir, file))).length, 0)
}
if (existsSync(join(values['current-build'], 'index.html'))) {
  record('Production entry JavaScript', 'gzip bytes', values['baseline-build'] ? entrySize(values['baseline-build']) : null,
    entrySize(values['current-build']), 'Module entry, its static preloads and required app shell, gzipped separately')
}

mkdirSync(dirname(values.output), { recursive: true })
writeFileSync(values.output, JSON.stringify(measurements, null, 2))
console.table(measurements.map(({ label, unit, before, after }) => ({
  label, unit, before: before === null ? '–' : Math.round(before), after: Math.round(after),
  improvement: before ? `${(before / after).toFixed(2)}×` : '–',
})))

if (values.reader) {
  const { checkReader } = await import('./reader-budget.mjs')
  await checkReader(values['current-build'])
}
