import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, handle, mockServices, noteKey } from './fixtures'

test.describe('Wikis', () => {
  test.beforeEach(async ({ app, browser }) => {
    await mockServices(browser, app.baseUrl)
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
