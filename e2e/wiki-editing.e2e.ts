import { deepEqual, equal } from 'node:assert/strict'
import { test, type Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, guideKey, handle, mockServices, signInFixtureOwner } from './fixtures'

// Font and toolbar loads can switch the visible navbar control to the collapsed menu.
async function waitForEditLayout(browser: Browser) {
  await browser.locator('.wiki-editor-surface').waitFor()
  await browser.locator('select[aria-label="Wiki content font"]').waitFor()
  await browser.evaluate(async () => {
    await document.fonts.ready
    return true
  })
}

test.describe('Wiki editing', () => {
  const wikiPath = `/@${handle}/atlas`

  test('saves reordered and removed links after switching edit areas', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await browser.locator('.app-header .header-edit-mode-btn').tap()
    await waitForEditLayout(browser)
    await screen.getByRole('button', 'Edit top navbar links').tap()
    const navbarName = (index: number) => browser.locator(`.header-wiki-nav input[aria-label="Link ${index} name"]`)

    await navbarName(2).tap()
    await screen.getByRole('button', 'Move left').tap()
    await screen.getByRole('button', 'Remove link').waitFor()
    await navbarName(3).tap()
    await screen.getByRole('button', 'Remove link').tap()
    await browser.locator('[data-wiki-edit-target="headerLinks"] input[aria-label="Link 2 name"]').tap()
    await screen.getByRole('button', 'Remove link').tap()
    await screen.getByRole('button', 'Edit header logo').tap()
    await screen.getByRole('button', 'Save every open editor and leave edit mode').tap()
    await browser.locator('.app-header .header-edit-mode-btn[aria-pressed="false"]').waitFor()
    await browser.reload()
    await screen.getByRole('heading', 'Map Room').waitFor()

    await expect(browser.locator('.header-wiki-nav .header-link:nth-child(1)')).toHaveText(/^Trail guide$/i)
    await expect(browser.locator('.header-wiki-nav .header-link:nth-child(2)')).toHaveText(/^Wiki home$/i)
    await expect(browser.locator('.header-wiki-nav .header-link')).toHaveCount(2)
    await expect(screen.getByRole('link', 'North pass')).toBeVisible()
    await expect(screen.getByRole('link', 'Field map')).toHaveCount(0)
    deepEqual(repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)?.value.navbarLinks, [
      { label: 'Trail guide', url: 'guide' },
      { label: 'Wiki home', url: 'home' },
    ])
  })

  test('saves the removal of every top link', async ({ app, browser, screen }) => {
    await browser.setViewport({ width: 1600, height: 900 })
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await browser.locator('.app-header .header-edit-mode-btn').tap()
    await waitForEditLayout(browser)
    await screen.getByRole('button', 'Edit top navbar links').tap()

    for (const index of [2, 2, 1]) {
      await browser.locator(`.header-wiki-nav input[aria-label="Link ${index} name"]`).tap()
      await screen.getByRole('button', 'Remove link').tap()
    }
    await expect(browser.locator('.header-wiki-nav input[aria-label*="name"]')).toHaveCount(0)
    await browser.locator('.wiki-editor-bar .wiki-publish').tap()
    await browser.locator('.app-header .header-edit-mode-btn[aria-pressed="false"]').waitFor()
    await browser.reload()
    await screen.getByRole('heading', 'Map Room').waitFor()

    await expect(browser.locator('.header-wiki-nav')).toHaveCount(0)
    equal(repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)?.value.navbarLinks, undefined)
  })

  test('keeps the compact formatting toolbar beside the article text', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await browser.setViewport({ width: 390, height: 844 })
    await app.open(`${wikiPath}/guide`)
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await signInFixtureOwner(browser)
    await browser.locator('.app-header .header-edit-mode-btn').tap()
    await screen.getByRole('button', 'More formatting tools').tap()

    await expect(screen.getByRole('button', 'Edit top navbar links')).toBeVisible()
    await expect(screen.getByRole('menuitem', /^Upload image/)).toBeVisible()
    await expect(screen.getByRole('menuitem', /^Card grid/)).toBeVisible()
    await expect(browser.locator('.wiki-editor-tools-shell + .wiki-editor-surface')).toBeVisible()
    await expect(browser.locator('.wet button')).toHaveCount(8)
    equal(await browser.evaluate(() => getComputedStyle(document.querySelector('.wiki-editor-tools-shell')!).position), 'static')
  })

  test('deletes the confirmed article and its records from the editor', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/guide`)
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await signInFixtureOwner(browser)
    await browser.locator('.app-header .header-edit-mode-btn').tap()
    let confirmation = ''
    await browser.onDialog(async (dialog) => {
      confirmation = dialog.message
      await dialog.accept()
    })

    await screen.getByRole('button', 'Delete article').tap()
    await screen.getByRole('heading', 'Map Room').waitFor()

    expect(confirmation).toContain('delete article “Trail Guide” and its revision history')
    const deleted = `at://${did}/wiki.lichen.note/${guideKey}`
    equal([...repoRecords.values()].some(({ uri, value }) => uri === deleted || value.noteRef === deleted), false)
    await expect(browser).toHaveURL(new RegExp(`${wikiPath}$`))
  })
})
