import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { availableParallelism } from 'node:os'
import pkg from '../package.json' with { type: 'json' }

async function run(...args) {
  try {
    const child = spawn(process.execPath, [process.env.npm_execpath, ...args], { stdio: 'inherit' })
    const [code, signal] = await once(child, 'close')
    if (code === 0) return true
    console.error('npm', ...args, 'failed with', signal ?? code)
  } catch (error) {
    console.error('npm', ...args, error)
  }
  process.exitCode = 1
  return false
}

const checks = [run('run', 'test:tangled'), run('run', 'typecheck', '--prefix', 'worker')]

// Both hooks write the same Pocket outputs. Prepare once before concurrent readers.
const { prebuild, pretest, postbuild, posttest } = pkg.scripts
if (!prebuild || prebuild !== pretest || postbuild || posttest) {
  console.error('Build or test hooks changed. Review verify:core before sharing preparation.')
  process.exitCode = 1
} else if (await run('run', 'prebuild')) {
  const workers = Math.max(1, Math.min(4, availableParallelism() - 2))
  checks.push(
    run('--ignore-scripts', 'test', '--', '--maxWorkers=' + workers),
    run('--ignore-scripts', 'run', 'build'),
  )
}
await Promise.all(checks)
