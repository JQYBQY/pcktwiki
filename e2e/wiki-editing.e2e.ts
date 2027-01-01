import { deepEqual, equal } from 'node:assert/strict'
import { test, type Browser } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, guideKey, handle, mockServices, signInFixtureOwner } from './fixtures'

// Font and toolbar loads can switch the visible navbar control to the collapsed menu.
async function waitForEditLayout(browser: Browser) {
  await browser.locator('.wiki-editor-surface').waitFor()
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
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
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
    await screen.getByRole('button', 'Save edits').tap()
    await screen.getByRole('button', 'Edit', { exact: true }).waitFor()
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
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
    await waitForEditLayout(browser)
    await screen.getByRole('button', 'Edit top navbar links').tap()

    for (const index of [2, 2, 1]) {
      await browser.locator(`.header-wiki-nav input[aria-label="Link ${index} name"]`).tap()
      await screen.getByRole('button', 'Remove link').tap()
    }
    await expect(browser.locator('.header-wiki-nav input[aria-label*="name"]')).toHaveCount(0)
    await browser.locator('.wiki-editor-bar .wiki-publish').tap()
    await screen.getByRole('button', 'Edit', { exact: true }).waitFor()
    await browser.reload()
    await screen.getByRole('heading', 'Map Room').waitFor()

    await expect(browser.locator('.header-wiki-nav')).toHaveCount(0)
    equal(repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)?.value.navbarLinks, undefined)
  })

  test('keeps the retired panels off the owner’s wiki and edit screens', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('heading', 'Recent changes', { exact: true }).waitFor()
    const sidebarSections = await browser.evaluate(() =>
      [...document.querySelectorAll('.wiki-sidebar-end .portal-box-header')].map(heading => heading.textContent?.trim()),
    )
    const visibleInArticle = await browser.evaluate(() => document.body.innerText)
    await browser.setViewport({ width: 320, height: 640 })
    await screen.getByRole('button', 'Tools').tap()
    const toolsFit = await browser.evaluate(() => {
      const menu = document.querySelector('.tools-menu:popover-open')
      if (!menu) return false
      const { left, top, right, bottom } = menu.getBoundingClientRect()
      return left >= 7 && top >= 7 && right <= innerWidth - 7 && bottom <= innerHeight - 7
    })
    const actions = await browser.evaluate(() =>
      [...document.querySelectorAll('.tools-menu [role="menuitem"]')].map(el => el.textContent?.trim()),
    )
    await browser.keyboard.press('Escape')
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
    await browser.locator('.wiki-editor-surface').waitFor()

    deepEqual(sidebarSections, ['Recent changes'])
    equal(toolsFit, true)
    deepEqual(actions, ['Archive page', 'Rename…', 'History', 'Delete article'])
    expect(visibleInArticle).not.toContain('Show what links here')
    expect(visibleInArticle).not.toContain('Reading tools')
    expect(visibleInArticle).not.toContain('New note')
    await expect(screen.getByRole('region', 'Branches')).toHaveCount(0)
    await expect(screen.getByText('Advanced save options')).toHaveCount(0)
    await expect(screen.getByRole('button', 'Focus', { exact: true })).toHaveCount(0)
    await expect(screen.getByRole('button', 'Visual', { exact: true })).toHaveCount(0)
    await expect(browser.locator('.wiki-editor button.wiki-delete')).toHaveCount(0)
    await expect(browser.locator('select[aria-label="Wiki content font"]')).toHaveCount(0)
  })

  test('keeps the illustrated link editor inside the viewport and above the wiki layout', async ({ app, browser, screen }) => {
    await browser.setViewport({ width: 360, height: 640 })
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
    await waitForEditLayout(browser)
    await browser.locator('[data-wiki-edit-target="headerLinks"] input[aria-label="Link 2 name"]').tap()
    await screen.getByRole('combobox', 'Link 2 URL').fill('guide')

    const fits = await browser.evaluate(() => {
      const panel = document.querySelector('.header-link-url-popover:popover-open')
      if (!panel) return false
      const { left, top, right, bottom } = panel.getBoundingClientRect()
      const center = document.elementFromPoint((left + right) / 2, (top + bottom) / 2)
      return left >= 7 && top >= 7 && right <= innerWidth - 7 && bottom <= innerHeight - 7 && panel.contains(center)
    })
    equal(fits, true)
    await expect(screen.getByRole('button', 'Remove link')).toBeVisible()
  })

  test('keeps the compact formatting toolbar beside the article text', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await browser.setViewport({ width: 390, height: 844 })
    await app.open(`${wikiPath}/guide`)
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
    await screen.getByRole('button', 'More formatting tools').tap()

    await expect(screen.getByRole('button', 'Edit top navbar links')).toBeVisible()
    await expect(screen.getByRole('menuitem', /^Upload image/)).toBeVisible()
    await expect(screen.getByRole('menuitem', /^Card grid/)).toBeVisible()
    await expect(browser.locator('.wiki-editor-tools-shell + .wiki-editor-surface')).toBeVisible()
    await expect(browser.locator('.wet button')).toHaveCount(8)
    equal(await browser.evaluate(() => getComputedStyle(document.querySelector('.wiki-editor-tools-shell')!).position), 'static')
  })

  test('opens theme editing from the article editor and keeps the draft on cancel', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await browser.setViewport({ width: 320, height: 700 })
    await app.open(`${wikiPath}/guide`)
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('button', 'Edit', { exact: true }).tap()
    const title = browser.locator('.wiki-editor-title')
    await title.fill('Local title draft')
    await screen.getByRole('button', 'Settings', { exact: true }).tap()
    await screen.getByRole('button', 'Theme', { exact: true }).waitFor()
    const fits = await browser.evaluate(() => {
      const dialog = document.querySelector('dialog[open]')!
      return dialog.scrollWidth <= dialog.clientWidth
    })
    await screen.getByRole('button', 'Theme', { exact: true }).tap()
    await screen.getByRole('button', 'Edit theme', { exact: true }).tap()
    await screen.getByRole('button', 'Save theme', { exact: true }).waitFor()
    await screen.getByRole('button', 'Cancel theme', { exact: true }).tap()

    equal(fits, true)
    await expect(title).toHaveValue('Local title draft')
    await expect(screen.getByRole('button', 'Edit theme', { exact: true })).toHaveCount(0)
    await expect(screen.getByRole('button', 'Save theme', { exact: true })).toHaveCount(0)
  })

  test('keeps wiki notifications visible at phone width without social filters', async ({ app, browser, screen }) => {
    const { requests, repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true, joinRequest: true })
    await browser.setViewport({ width: 320, height: 640 })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('button', 'Notifications', { exact: true }).tap()
    await screen.getByText('No wiki notifications yet.', { exact: true }).waitFor()

    const layout = await browser.evaluate(() => {
      const header = document.querySelector('.app-header')
      const panel = header?.querySelector('.notif-panel:popover-open')
      const create = header?.querySelector('.header-create-wiki')
      const profile = header?.querySelector('.account-menu-trigger')
      if (!panel || !create || !profile) return false
      const bounds = panel.getBoundingClientRect()
      return bounds.left >= 7 && bounds.right <= innerWidth - 7 && bounds.top >= 7
        && bounds.bottom <= innerHeight - 7 && create.getBoundingClientRect().right <= profile.getBoundingClientRect().left
    })
    await screen.getByRole('tab', /^Join requests(?: \d+)?$/).tap()
    await screen.getByLabel('Approve as').selectOption({ label: 'Viewer' })
    await screen.getByRole('button', 'Approve', { exact: true }).tap()

    await expect(screen.getByText('No pending join requests.', { exact: true })).toBeVisible()
    const approved = [...repoRecords.values()].find(row => row.uri.includes('/wiki.lichen.membership/'))
    equal(approved?.value.role, 'viewer')
    equal(approved?.value.memberDid, 'did:plc:cccccccccccccccccccccccc')
    equal(layout, true)
    equal(requests.some(url => url.pathname.includes('app.bsky.notification.')), false)
    await expect(screen.getByRole('tablist', 'Notification filters')).toHaveCount(0)
    await expect(browser.locator('.app-header .header-forum-btn, .app-header .header-edit-mode-btn')).toHaveCount(0)
  })

  test('keeps access and address in Settings and opens backups from the Wiki Library', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('link', 'Settings', { exact: true }).tap()
    await screen.getByRole('heading', 'Wiki settings').waitFor()
    await screen.getByRole('link', 'Address', { exact: true }).tap()
    const settings = await browser.evaluate(() =>
      [...document.querySelectorAll('.settings-nav a')].map(link => link.textContent?.trim()),
    )
    const addressPresent = await screen.getByRole('heading', 'Change URL', { exact: true }).count()

    const profileHasUsername = await browser.evaluate(() =>
      document.querySelector('.account-menu-trigger')?.textContent?.includes('atlas.example') ?? false,
    )
    await screen.getByRole('button', /Account menu for/).tap()
    const profileName = await browser.evaluate(() => document.querySelector('.account-menu-hero-handle')?.textContent ?? '')
    await screen.getByRole('menuitem', 'Wiki library', { exact: true }).tap()
    await screen.getByRole('link', 'Transfers', { exact: true }).tap()

    equal(profileHasUsername, false)
    equal(profileName, '@atlas.example')
    deepEqual(settings, ['Access', 'Theme', 'Media', 'Forum', 'Address'])
    equal(addressPresent, 1)
    await expect(screen.getByRole('heading', 'Wiki transfers', { exact: true })).toBeVisible()
    await expect(screen.getByRole('button', 'Export full backup', { exact: true })).toBeVisible()
  })

  test('switches between Media and Forum in Settings at phone width', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await browser.setViewport({ width: 390, height: 844 })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('link', 'Settings', { exact: true }).tap()
    await screen.getByRole('link', 'Media', { exact: true }).tap()
    await screen.getByRole('heading', 'Media library', { exact: true }).waitFor()
    const photoPermissions = await screen.getByRole('heading', 'Photo permissions', { exact: true }).count()
    await screen.getByRole('link', 'Forum', { exact: true }).tap()

    equal(photoPermissions, 1)
    await expect(screen.getByRole('heading', 'Forum settings', { exact: true })).toBeVisible()
    await expect(screen.getByRole('button', 'Save forum settings', { exact: true })).toBeVisible()
    await expect(screen.getByRole('heading', 'Photo permissions', { exact: true })).toHaveCount(0)
  })

  test('previews a theme on the wiki from standalone Settings', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('link', 'Settings', { exact: true }).tap()
    await screen.getByRole('link', 'Theme', { exact: true }).tap()
    await screen.getByRole('link', 'Edit theme', { exact: true }).tap()
    await screen.getByRole('button', 'Cancel theme', { exact: true }).tap()

    await expect(screen.getByRole('heading', 'Map Room')).toBeVisible()
    await expect(screen.getByRole('button', 'Save theme', { exact: true })).toHaveCount(0)
  })

  test('moves the dashboard wiki to Trash and restores it', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await signInFixtureOwner(browser)
    await screen.getByRole('button', /Account menu for/).tap()
    await screen.getByRole('menuitem', 'My wikis', { exact: true }).tap()
    await browser.onDialog(dialog => dialog.accept('Field Atlas'))
    await screen.getByRole('button', 'Move to trash', { exact: true }).tap()
    await screen.getByRole('button', 'Restore', { exact: true }).waitFor()
    const trashed = !!repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)?.value.deletedAt
    await screen.getByRole('button', 'Restore', { exact: true }).tap()

    equal(trashed, true)
    await expect(screen.getByRole('button', 'Move to trash', { exact: true })).toBeVisible()
    await expect(screen.getByRole('button', 'Delete forever', { exact: true })).toHaveCount(0)
    equal(repoRecords.get(`at://${did}/wiki.lichen.wiki/atlas`)?.value.deletedAt, undefined)
  })

  test('deletes the confirmed article and its records from Tools', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`${wikiPath}/guide`)
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await signInFixtureOwner(browser)
    let confirmation = ''
    await browser.onDialog(async (dialog) => {
      confirmation = dialog.message
      await dialog.accept()
    })

    await screen.getByRole('button', 'Tools', { exact: true }).tap()
    await screen.getByRole('menuitem', 'Delete article').tap()
    await screen.getByRole('heading', 'Map Room').waitFor()

    expect(confirmation).toContain('delete article “Trail Guide” and its revision history')
    const deleted = `at://${did}/wiki.lichen.note/${guideKey}`
    equal([...repoRecords.values()].some(({ uri, value }) => uri === deleted || value.noteRef === deleted), false)
    await expect(browser).toHaveURL(new RegExp(`${wikiPath}$`))
  })
})
