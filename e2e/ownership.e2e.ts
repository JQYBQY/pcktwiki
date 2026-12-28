import { deepEqual, equal } from 'node:assert/strict'
import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, handle, mockServices, signInFixtureOwner } from './fixtures'

test.describe('Wiki ownership', () => {
  test('shows the owner and takes a reader to missing pages without publishing anything', async ({ app, browser, screen }) => {
    const { repoRecords, requests } = await mockServices(browser, app.baseUrl)
    const revision = [...repoRecords.values()].find((row) => row.value.noteRef)!
    revision.value.diff = 'Look for [[missing]].'
    await app.open(`/@${handle}/atlas/special/maintenance`)
    await screen.getByRole('button', /Missing pages/).tap()
    equal(await browser.evaluate(() => document.activeElement?.id ?? ''), 'wanted')
    await browser.locator('.ownership summary').tap()
    await expect(browser.locator('.ownership dd:first-of-type')).toHaveText(did)
    await expect(browser.locator('.ownership strong')).toHaveText('https://pds.atlas.example')
    equal(requests.some((url) => /putRecord|applyWrites/.test(url.pathname)), false)
  })

  test('reorders sidebar pages with the keyboard and publishes only on save', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    const wiki = () => repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)!.value
    await app.open(`/@${handle}/atlas/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await browser.locator('.app-header .header-edit-mode-btn').tap()
    await browser.locator('.wiki-editor-surface').waitFor()
    await browser.locator('.wiki-nav-row:first-child .wiki-nav-handle').waitFor()
    await browser.evaluate(async () => {
      await document.fonts.ready
      document.querySelector<HTMLButtonElement>('.wiki-nav-handle')!.focus()
      return true
    })
    await browser.keyboard.press('ArrowDown')
    await expect(browser.locator('.wiki-nav-hint [role="status"]')).toHaveText(/Map Room moved to position 2 of 2/)
    equal(await browser.evaluate(() => document.activeElement?.closest('[data-block-index]')?.getAttribute('data-block-index') ?? ''), '1')
    equal(wiki().sidebarOrder, undefined)
    await screen.getByRole('button', 'Save every open editor and leave edit mode').tap()
    await browser.locator('.app-header .header-edit-mode-btn[aria-pressed="false"]').waitFor()
    deepEqual(wiki().sidebarOrder, ['guide', 'home'])
  })
})
