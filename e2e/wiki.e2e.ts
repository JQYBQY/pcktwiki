import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, handle, mockServices, noteKey } from './fixtures'

test.describe('Wikis', () => {
  test.beforeEach(async ({ app, browser }) => {
    await mockServices(browser, app.baseUrl)
  })

  test('opens the editor with the home page written on the landing page', async ({ app, browser, screen }) => {
    await app.open('/')
    const firstPage = 'The first survey starts at the stone bridge.'
    await screen.getByRole('textbox', 'Home page').fill(firstPage)
    await screen.getByLabel('Wiki name').fill('Field Journal')
    await screen.getByRole('button', 'Start locally').tap()

    await expect(screen.getByRole('heading', 'Field Journal')).toBeVisible()
    await expect(browser.locator('.draft-editor .cm-content')).toHaveText(firstPage)
    await expect(browser).toHaveURL(/\/draft\/[^/]+\/home\?edit=1$/)
  })

  test('keeps the homepage draft when choosing a template', async ({ app, screen }) => {
    await app.open('/')
    const firstPage = 'Our trail notes go here.'
    await screen.getByLabel('Wiki name').fill('Trail Notes')
    await screen.getByRole('textbox', 'Home page').fill(firstPage)
    await screen.getByRole('link', 'Choose a template').tap()

    await expect(screen.getByRole('heading', 'Create wiki')).toBeVisible()
    await expect(screen.getByLabel('Wiki name')).toHaveValue('Trail Notes')
    await expect(screen.getByRole('textbox', 'Home page')).toHaveText(firstPage)
  })

  test('creates a local wiki from the fiction preview', async ({ app, browser, screen }) => {
    await app.open('/wiki/new')
    await screen.getByLabel('Wiki name').fill('The Expedition')
    const fiction = screen.getByRole('radio', 'Fiction world')
    await fiction.tap()
    await screen.getByRole('button', 'Start locally').tap()

    await expect(browser.locator('.draft-header h1')).toHaveText('The Expedition')
    await expect(screen.getByRole('link', 'Characters')).toBeVisible()
    await expect(screen.getByRole('link', 'Locations')).toBeVisible()
  })

  test('puts the directory first and links separately to wiki activity', async ({ app, screen }) => {
    await app.open('/wikis')

    await expect(screen.getByRole('heading', 'All public wikis')).toBeVisible()
    await expect(screen.getByRole('searchbox', 'Search the wiki directory')).toBeVisible()
    await expect(screen.getByRole('button', 'All wikis', { exact: true })).toHaveCount(1)
    await expect(screen.getByRole('heading', 'From the community')).toHaveCount(0)
    await expect(screen.getByRole('link', 'Recent wiki edits')).toHaveAttribute('href', '/learn')
  })

  test('shows public blog recommendations in the Blogs tab', async ({ app, screen }) => {
    await app.open('/wikis')
    await screen.getByRole('button', 'Blogs', { exact: true }).tap()

    await expect(screen.getByRole('heading', 'Explore public blogs')).toBeVisible()
    await expect(screen.getByRole('link', 'Notes from the trail')).toBeVisible()
    await expect(screen.getByRole('heading', 'All public wikis')).toHaveCount(0)
  })

  test('keeps a public article pinned after reopening without the session cache', async ({ app, browser, screen }) => {
    await app.open(`/@${handle}/atlas/home`)
    await screen.getByRole('heading', 'Map Room').waitFor()
    await screen.getByRole('button', 'Tools').tap()
    await screen.getByRole('menuitem', 'Pin offline').tap()
    await screen.getByRole('menuitem', 'Pinned offline').waitFor()
    await browser.evaluate(() => {
      sessionStorage.clear()
      return true
    })
    await browser.reload()
    await screen.getByRole('heading', 'Map Room').waitFor()
    await screen.getByRole('button', 'Tools').tap()
    await screen.getByRole('menuitem', 'Pinned offline').waitFor()
  })

  test('reads a public Lichen article by handle', async ({ app, screen }) => {
    await app.open(`/@${handle}/atlas/home`)

    await expect(screen.getByRole('heading', 'Map Room')).toBeVisible()
    await expect(screen.getByText('The atlas records the northern trails and their landmarks.')).toBeVisible()
  })

  test('opens a cold AT-URI link to a public note', async ({ app, browser, screen }) => {
    const target = encodeURIComponent(`at://${did}/wiki.lichen.note/${noteKey}`)
    await app.open(`/?at=${target}`)

    await expect(screen.getByRole('heading', 'Map Room')).toBeVisible()
    await expect(browser).toHaveURL(/\/atlas\/home$/)
  })

  test('opens a handle-based AT-URI after checking its DID', async ({ app, browser, screen }) => {
    const target = encodeURIComponent(`at://${handle}/wiki.lichen.note/${noteKey}`)
    await app.open(`/?at=${target}`)

    await expect(screen.getByRole('heading', 'Map Room')).toBeVisible()
    await expect(browser).toHaveURL(/\/atlas\/home$/)
  })

  test('rejects a handle the DID document does not claim', async ({ app, screen }) => {
    await app.open('/@unclaimed.example/atlas/home')

    await expect(screen.getByText('The DID document does not claim @unclaimed.example.')).toBeVisible()
  })

  test('shows the latest meaningful edit in recent changes', async ({ app, screen }) => {
    await app.open(`/@${handle}/atlas/recent`)

    await expect(screen.getByRole('link', 'Map Room')).toBeVisible()
    await expect(screen.getByText(/^First version published/)).toBeVisible()
  })
})
