import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'
import { setTimeout as sleep } from 'node:timers/promises'
import { preview } from 'vite'
import { mockServices, handle } from '../e2e/fixtures.ts'

// Use the same Chromium binary installed by the e2e runner.
const { chromium } = createRequire(import.meta.resolve('@e2e-dev/web'))('playwright-core')
const articleCount = 1500
const limits = { startupMs: 5000, navigationMs: 160, heapMB: 17.82, scriptBytes: 315000, requests: 55 }

async function visit(browser, origin, directory) {
  const context = await browser.newContext({
    serviceWorkers: 'block', viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
  })
  try {
    const page = await context.newPage()
    const errors = []
    page.on('pageerror', error => errors.push(error.message))
    const cdp = await context.newCDPSession(page)
    await cdp.send('Performance.enable')
    await cdp.send('Network.enable')
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false, latency: 100, downloadThroughput: 600000, uploadThroughput: 500000,
    })
    const heads = []
    const { repoRecords, requests } = await mockServices({
      route: (glob, handler) => context.route(glob, async route => {
        const url = new URL(route.request().url())
        if (url.protocol === 'https:') await sleep(100)
        await handler({
          request: { url: url.href },
          abort: () => route.abort(),
          continue: () => route.continue(),
          fulfill: response => {
            const start = Number(url.searchParams.get('cursor') || 0)
            const items = url.pathname.endsWith('wiki.lichen.listNotes') ? heads : response.json?.records
            if (items && (items === heads || url.pathname.endsWith('repo.listRecords'))) {
              response.json = {
                [items === heads ? 'notes' : 'records']: items.slice(start, start + 100),
                cursor: start + 100 < items.length ? String(start + 100) : undefined,
              }
            }
            return route.fulfill(response)
          },
        })
      }),
    }, origin, { editableWiki: true })
    const source = [...repoRecords.values()].find(row => row.value.slug === 'home')
    const revision = [...repoRecords.values()].find(row => row.value.noteRef === source.uri)
    for (let i = 2; i < articleCount; i++) {
      const slug = 'chapter-' + i
      const uri = source.uri.replace(/[^/]+$/, slug)
      const key = revision.uri.replace(/[^/]+$/, slug)
      repoRecords.set(uri, { ...source, uri, value: { ...source.value, slug, title: 'Chapter ' + i } })
      const diff = 'Chapter ' + i + ' [[guide]] [[Missing]] ' + 'A trail goes around the river bend to the next station. '.repeat(10) + '\n[[Category:Trails]]'
      repoRecords.set(key, { ...revision, uri: key, value: { ...revision.value, noteRef: uri, diff } })
    }
    for (const row of repoRecords.values()) {
      if (row.value.$type !== 'wiki.lichen.noteRevision') continue
      const note = repoRecords.get(row.value.noteRef)
      heads.push({ uri: note.uri, title: note.value.title, slug: note.value.slug, latestRevisionUri: row.uri, status: 'live' })
    }
    await page.addInitScript(() => {
      const watch = new MutationObserver(() => {
        if (!document.querySelector('article.page-content')?.textContent.includes('The atlas records')) return
        watch.disconnect()
        window.firstArticle = performance.now()
        requestAnimationFrame(() => requestAnimationFrame(() => { window.painted = true }))
      })
      watch.observe(document, { childList: true, subtree: true, characterData: true })
    })
    await page.goto(origin + '/@' + handle + '/atlas/home', { waitUntil: 'domcontentloaded' })
    await page.waitForFunction(() => window.painted)
    const metrics = await cdp.send('Performance.getMetrics')
    const calls = requests.length
    const { startupMs, scripts } = await page.evaluate(() => ({
      startupMs: window.firstArticle,
      scripts: performance.getEntriesByType('resource')
        .filter(r => r.startTime < window.firstArticle && r.name.startsWith(location.origin + '/assets/') && r.name.endsWith('.js'))
        .map(r => new URL(r.name).pathname.slice(1)),
    }))
    assert.ok(scripts.length > 0)
    const scriptBytes = scripts.reduce((total, file) => total + gzipSync(readFileSync(join(directory, file))).length, 0)
    assert.equal(await page.locator('.wiki-nav-link').count(), articleCount)
    const navigationMs = await page.evaluate(() => new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('Reader navigation timed out')), 5000)
      const start = performance.now()
      const watch = new MutationObserver(() => {
        if (!document.querySelector('article.page-content')?.textContent.includes('Follow the old trail')) return
        watch.disconnect()
        requestAnimationFrame(() => requestAnimationFrame(() => {
          clearTimeout(timeout)
          resolve(performance.now() - start)
        }))
      })
      watch.observe(document.querySelector('main'), { childList: true, subtree: true, characterData: true })
      document.querySelector('.wiki-nav-link[href$="/atlas/guide"]').click()
    }))
    assert.equal(await page.locator('.backlinks a').count(), articleCount - 2)
    assert.deepEqual(errors, [])
    return { startupMs, navigationMs, heapMB: metrics.metrics.find(m => m.name === 'JSHeapUsedSize').value / 1e6, scriptBytes, requests: calls }
  } finally { await context.close() }
}

export async function checkReader(directory) {
  const server = await preview({ configFile: false, build: { outDir: directory }, preview: { host: '127.0.0.1', port: 0 } })
  let browser
  try {
    browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] })
    const samples = []
    for (let i = 0; i < 3; i++) samples.push(await visit(browser, server.resolvedUrls.local[0].replace(/\/$/, ''), directory))
    console.table(samples)
    const exceeded = Object.entries(limits).filter(([key, max]) => {
      const median = samples.map(s => s[key]).sort((a, b) => a - b)[1]
      return !Number.isFinite(median) || median > max
    })
    assert.deepEqual(exceeded, [], 'Reader exceeded median budgets ' + JSON.stringify(exceeded))
  } finally {
    await browser?.close()
    await server.close()
  }
}
