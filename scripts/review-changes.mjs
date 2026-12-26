import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { hostname } from 'node:os'
import { appendFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { dirname, posix, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { reviewAreas } from './review-areas.mjs'

const { values } = parseArgs({ options: {
  base: { type: 'string' },
  host: { type: 'string' },
  root: { type: 'string' },
  origin: { type: 'string' },
  capture: { type: 'string' },
  snapshot: { type: 'string' },
  expect: { type: 'string' },
  actor: { type: 'string' },
  metrics: { type: 'string' },
  output: { type: 'string', default: '.e2e/code-changes.html' },
  summary: { type: 'string' },
} })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
const paths = (output) => output.split('\0').filter(Boolean)
function fail(message) {
  console.error(message)
  process.exit(1)
}

for (const [key, value] of Object.entries(values)) {
  if (value === '') fail('Empty --' + key + ' argument.')
}
if ([values.base, values.capture, values.snapshot].filter((v) => v !== undefined).length > 1) {
  fail('Choose just one of --base, --capture and --snapshot.')
}
if (values.host !== undefined && values.host !== hostname()) fail('Unexpected host.')
if (values.root !== undefined && (resolve(values.root) !== realpathSync(process.cwd()) ||
  resolve(values.root) !== realpathSync(git('rev-parse', '--show-toplevel').trim()))) {
  fail('Unexpected root.')
}
if (values.origin !== undefined && values.origin !== git('remote', 'get-url', 'origin').trim()) {
  fail('Unexpected origin.')
}

const files = [...new Set(paths(git('ls-files', '--cached', '--others', '--exclude-standard', '-z')))]
  .filter((file) => !file.split('/').some((part) => /^(?:\._|\.wrangler$|node_modules$)/.test(part)))
const isTextSource = (file) => /\.(?:[cm]?[jt]sx?|vue|css|html|sql|jsonc?|toml|ya?ml|md)$/.test(file)
const isReviewFile = (file) => isTextSource(file) || file.startsWith('src/assets/')
const sha = (body) => createHash('sha256').update(body).digest('hex')
const head = git('rev-parse', 'HEAD').trim()

function takeSnapshot() {
  return Object.fromEntries(files.filter(isReviewFile).flatMap((file) => {
    try {
      if (!lstatSync(file).isFile()) return []
      const body = readFileSync(file)
      if (!isTextSource(file)) return [[file, { sha: sha(body) }]]
      return [[file, { sha: sha(body), lines: body.toString('utf8').split(/\r?\n/).filter((line) => line.trim()).length }]]
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
      return []
    }
  }))
}

function save(file, body) {
  const path = resolve(file)
  mkdirSync(dirname(path), { recursive: true })
  try {
    writeFileSync(path, body, { flag: values.capture ? 'wx' : 'w' })
  } catch (error) {
    if (values.capture && error.code === 'EEXIST') fail('Snapshot exists. Choose a fresh --capture path.')
    throw error
  }
  console.log(path)
}

if (values.capture) {
  console.log(hostname(), process.cwd(), head, process.version)
  save(values.capture, JSON.stringify({ version: 2, commit: head, files: takeSnapshot() }, null, 2))
  process.exit(0)
}

// Protect inputs even when a path is spelled differently or hard-linked.
function sameFile(a, b) {
  if (resolve(a) === resolve(b)) return true
  const left = statSync(a, { throwIfNoEntry: false })
  const right = statSync(b, { throwIfNoEntry: false })
  return left && right && left.dev === right.dev && left.ino === right.ino
}

const inputs = [values.snapshot, values.metrics].filter(Boolean)
for (const file of [values.output, values.summary].filter(Boolean)) {
  if (inputs.some((input) => sameFile(file, input))) fail('Choose separate input and output files.')
  inputs.push(file)
}

let baseLabel
let changes
if (values.snapshot) {
  const baseline = JSON.parse(readFileSync(values.snapshot, 'utf8'))
  const current = takeSnapshot()
  baseLabel = `Workspace snapshot at ${baseline.commit.slice(0, 8)}`
  changes = [...new Set([...Object.keys(baseline.files), ...Object.keys(current)])]
    // Original snapshots omitted binary assets, so their changes cannot be inferred.
    .filter(baseline.version >= 2 ? isReviewFile : isTextSource)
    .filter((file) => baseline.files[file]?.sha !== current[file]?.sha)
    .map((file) => ({ path: file, status: !baseline.files[file] ? 'Added' : current[file] ? 'Modified' : 'Deleted' }))
} else {
  const base = git('rev-parse', '--verify', '--end-of-options', `${values.base ?? 'HEAD'}^{commit}`).trim()
  baseLabel = `Git base ${base.slice(0, 8)}`
  const fields = paths(git('diff', '--name-status', '-z', '--no-renames', base, '--'))
  changes = []
  for (let index = 0; index < fields.length; index += 2) {
    const [status, path] = fields.slice(index, index + 2)
    changes.push({ path, status: ({ A: 'Added', D: 'Deleted' })[status] ?? 'Modified' })
  }
  for (const path of paths(git('ls-files', '--others', '--exclude-standard', '-z'))) {
    changes.push({ path, status: 'Added' })
  }
}

const expected = new Set(values.expect?.split(',').map((id) => id.trim()).filter(Boolean))
const areas = reviewAreas.map((area) => ({
  ...area,
  changes: changes.filter(({ path }) => area.paths.some((pattern) => posix.matchesGlob(path, pattern))),
}))
areas.push({
  id: 'other', name: 'Other source and assets', verify: 'Review the affected files in context',
  changes: changes.filter(({ path }) => areas.every((area) => area.changes.every((change) => change.path !== path))),
})

const status = (area) => {
  if (!area.changes.length) return 'Unchanged'
  if (expected.size && !expected.has(area.id)) return 'Outside declared scope'
  return area.protected ? 'Protected area changed' : 'Changed'
}
const escape = (value) => String(value).replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char])
const attribution = values.actor ? `Declared author: ${values.actor}` : 'Author attribution not supplied'
const ordered = [...areas].sort((a, b) => Number(Boolean(b.changes.length)) - Number(Boolean(a.changes.length)))
const number = new Intl.NumberFormat('en', { maximumFractionDigits: 1 })
const comparisons = values.metrics ? JSON.parse(readFileSync(values.metrics, 'utf8')) : []
const benchmark = comparisons.filter(({ before, after }) => Number.isFinite(before) && Number.isFinite(after))
  .map(({ label, before, after, unit, sample }) => {
    const max = Math.max(before, after, 1)
    const row = (caption, value, className) => `<div class="measure ${className}">
      <span>${caption}</span><div class="track"><i style="width:${Math.max(0, value) / max * 100}%"></i></div>
      <code>${number.format(value)} ${escape(value === 1 && unit === 'requests' ? 'request' : unit)}</code></div>`
    return `<figure><figcaption>${escape(label)}</figcaption>${row('Before', before, 'before')}
      ${row('After', after, 'after')}<small>${escape(sample)}</small></figure>`
  }).join('\n')
const cards = ordered.map((area) => {
  const label = status(area)
  const className = label === 'Outside declared scope' ? 'outside'
    : label === 'Protected area changed' ? 'alert' : area.changes.length ? 'changed' : ''
  const rows = area.changes.sort((a, b) => a.path.localeCompare(b.path)).map(({ path, status }) =>
    `<li><span>${escape(status)}</span><code>${escape(path)}</code></li>`).join('')
  return `<details class="${className}">
    <summary><strong>${escape(area.name)}</strong><span>${label} · ${area.changes.length} ${area.changes.length === 1 ? 'file' : 'files'}</span></summary>
    <p>${escape(area.verify)}</p>${rows ? `<ul>${rows}</ul>` : ''}
  </details>`
}).join('\n')

save(values.output, `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>pckt.wiki code changes</title><style>
  body { margin: 0 auto; max-width: 60rem; padding-bottom: 2rem; font: 15px/1.5 var(--font-sans,system-ui); }
  h1 { font-size: 1.6rem; margin: .5rem 0; }
  h2 { margin: 1.25rem 0 .5rem; font-size: 1rem; }
  .summary { color: var(--muted-foreground,#667085); }
  figure { margin: .75rem 0; }
  figcaption { font-weight: 650; margin-bottom: .25rem; }
  .measure { display: grid; gap: .5rem; grid-template-columns: 3.5rem minmax(2rem, 1fr) minmax(8rem, auto); align-items: center; }
  .track { height: .6rem; border-radius: .4rem; background: var(--card,#eef2f6); }
  .track i { display: block; height: 100%; border-radius: inherit; background: var(--chart-1,#527099); }
  .after i { background: var(--chart-2,#19786d); }
  figure small { color: var(--muted-foreground,#667085); }
  details { border: 1px solid var(--border,#d0d5dd); margin: .6rem 0; border-radius: .55rem; padding: .65rem; }
  .alert { border-inline-start: .3rem solid var(--warning,#b8560c); }
  .outside { border-inline-start: .3rem solid var(--destructive,#b42318); }
  .changed { border-inline-start: .3rem solid var(--info,#2364aa); }
  summary { cursor: pointer; overflow-wrap: anywhere; }
  summary span { display: block; color: var(--muted-foreground,#667085); margin-inline-start: 1rem; }
  ul { margin: .4rem 0; padding: 0; list-style: none; }
  li { display: grid; grid-template-columns: 5rem 1fr; gap: .25rem; overflow-wrap: anywhere; padding: .15rem 0; }
  code { font: .87rem var(--font-mono,monospace); }
</style><main><h1>Code changes by feature</h1>
<p class="summary">${escape(baseLabel)} · ${escape(attribution)} · ${changes.length} changed files</p>
${benchmark ? `<section aria-label="Before and after benchmarks"><h2>Measured changes</h2>${benchmark}</section>` : ''}
<h2>Feature review</h2>
${cards}</main></html>`)

if (values.summary) {
  appendFileSync(values.summary, [
    '## Code changes by feature', '', baseLabel, '',
    '| Feature | Review | Files |', '| --- | --- | ---: |',
    ...ordered.map((area) => `| ${area.name} | ${status(area)} | ${area.changes.length} |`), '',
  ].join('\n'))
}
