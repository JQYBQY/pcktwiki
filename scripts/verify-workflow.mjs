import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const tool = fileURLToPath(new URL('./review-changes.mjs', import.meta.url))
const temp = mkdtempSync(join(tmpdir(), 'pckt-review-'))
const repo = join(temp, 'repo')
const snapshot = join(temp, 'snapshot.json')
const output = join(temp, 'review.html')
function review(...args) {
  execFileSync(process.execPath, [tool, ...args], { cwd: repo })
}
function reject(message, ...args) {
  const result = spawnSync(process.execPath, [tool, ...args], { cwd: repo, encoding: 'utf8' })
  assert.equal(result.status, 1)
  assert.match(result.stderr, message)
}
function write(file, body) {
  writeFileSync(join(repo, file), body)
}

try {
  // A hook may pass through the developer's working tree or index.
  for (const key of execFileSync('git', ['rev-parse', '--local-env-vars'], { encoding: 'utf8' }).trim().split('\n')) {
    delete process.env[key]
  }
  // A local clone exercises real Git discovery without altering the developer's tree.
  execFileSync('git', ['clone', '--quiet', '--local', '--no-checkout', resolve('.'), repo])
  mkdirSync(join(repo, 'src/assets'), { recursive: true })
  write('src/main.ts', 'existing edit')
  write('src/assets/icon.png', Buffer.from([255, 0, 1]))
  write('src/assets/retired.svg', '<svg/>')
  const origin = execFileSync('git', ['remote', 'get-url', 'origin'], { cwd: repo, encoding: 'utf8' }).trim()
  for (const field of ['host', 'root', 'origin']) {
    reject(new RegExp('Unexpected ' + field), '--' + field, 'wrong', '--capture', snapshot)
    assert(!existsSync(snapshot))
  }
  const nested = spawnSync(process.execPath, [tool, '--root', realpathSync(repo), '--capture', snapshot],
    { cwd: join(repo, 'src'), encoding: 'utf8' })
  assert.match(nested.stderr, /Unexpected root/)
  reject(/Empty --capture/, '--capture', '')
  reject(/Empty --snapshot/, '--snapshot', '')
  review('--host', hostname(), '--root', realpathSync(repo), '--origin', origin, '--capture', snapshot)
  const original = readFileSync(snapshot)
  write('src/assets/icon.png', Buffer.from([255, 0, 2]))
  rmSync(join(repo, 'src/assets/retired.svg'))
  write('src/assets/new.webp', Buffer.from([0, 1]))
  write('src/a&b.ts', 'export {}')
  reject(/Snapshot exists/, '--capture', snapshot)
  reject(/Choose just one/, '--capture', snapshot, '--snapshot', snapshot)
  reject(/Choose just one/, '--base', 'HEAD', '--capture', snapshot)
  const alias = join(temp, 'alias')
  linkSync(snapshot, alias)
  for (const option of ['--output', '--summary']) {
    reject(/separate input/, '--snapshot', snapshot, option, alias)
    reject(/separate input/, '--metrics', snapshot, option, snapshot)
  }
  reject(/separate input/, '--summary', output, '--output', output)
  assert.deepEqual(readFileSync(snapshot), original)
  const later = join(temp, 'later.json')
  review('--capture', later)
  review('--snapshot', later, '--output', output)
  assert.match(readFileSync(output, 'utf8'), /0 changed files/)
  review('--base', 'HEAD', '--output', output)
  assert.match(readFileSync(output, 'utf8'), /Git base/)
  review('--snapshot', snapshot, '--output', output, '--expect', 'shell', '--actor', 'A&B')
  const html = readFileSync(output, 'utf8')
  assert.doesNotMatch(html, /src\/main\.ts/)
  assert.match(html, /A&amp;B/)
  assert.match(html, /a&amp;b/)
  assert.match(html, /Outside declared scope/)
  for (const [status, file] of [['Modified', 'icon.png'], ['Deleted', 'retired.svg'], ['Added', 'new.webp']]) {
    assert(html.includes(status + '</span><code>src/assets/' + file + '</code>'), file)
  }
  const legacy = JSON.parse(readFileSync(snapshot, 'utf8'))
  delete legacy.version
  for (const path in legacy.files) if (path.startsWith('src/assets/')) delete legacy.files[path]
  writeFileSync(snapshot, JSON.stringify(legacy))
  review('--snapshot', snapshot, '--output', output)
  assert.doesNotMatch(readFileSync(output, 'utf8'), /src\/assets\//)
  console.log('Checked target, output collisions, independent captures, existing edits, assets, scope, escaping and legacy snapshots.')
} finally {
  rmSync(temp, { recursive: true, force: true })
}
