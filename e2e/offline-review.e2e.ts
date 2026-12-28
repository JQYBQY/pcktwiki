import { equal } from 'node:assert/strict'
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, handle, mockServices, noteKey, signInFixtureOwner } from './fixtures'

test('shows the owner an offline conflict, excludes other wikis and leaves both copies intact on retry', async ({ app, browser, screen }) => {
  await mockServices(browser, app.baseUrl, { editableWiki: true })
  await app.open('/@' + handle + '/atlas/home')
  await screen.getByRole('heading', 'Map Room').waitFor()
  const queued = await browser.evaluate(({ did, handle, noteKey }) => {
    const noteUri = 'at://' + did + '/wiki.lichen.note/' + noteKey
    const edit = {
      id: 'one', handle, wikiUri: 'at://' + did + '/wiki.lichen.wiki/atlas', wikiSlug: 'atlas',
      noteSlug: 'home', noteUri, content: 'A private pending note', title: 'Map Room',
      latestRevisionUri: 'earlier-head', createdAt: '2026-08-08T00:00:00.000Z',
    }
    const json = JSON.stringify([edit, { ...edit, id: 'two', wikiUri: edit.wikiUri + '2', title: 'Other wiki' }])
    localStorage.setItem('pckt.wiki.offline-queue', json)
    return json
  }, { did, handle, noteKey })
  await expect(browser.locator('.offline-banner')).toHaveCount(0)
  await signInFixtureOwner(browser)
  await expect(browser.locator('.offline-banner > [role="status"]')).toHaveText(/Needs attention/)
  await browser.locator('.offline-banner summary').tap()
  await expect(browser.locator('.offline-banner .entry')).toHaveCount(1)
  await screen.getByRole('button', 'Compare and recover').tap()
  await expect(browser.locator('.offline-banner .revision-diff')).toBeVisible()
  await screen.getByRole('button', 'Retry sync').tap()
  await expect(browser.locator('.offline-banner .entry p')).toHaveText(/Page changed/)
  equal(await browser.evaluate(() => localStorage.getItem('pckt.wiki.offline-queue')), queued)
})
