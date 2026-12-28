import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { did, handle, mockServices } from './fixtures'

const home = '/@' + handle + '/atlas/home'

test.describe('Reader tools', () => {
  test('saves a named bookmark, resumes reading and clears history without deleting the list', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl)
    await app.open(home)
    await browser.locator('.reading-tools > summary').tap()
    await screen.getByLabel('Reading list').fill('Next trip')
    await screen.getByRole('button', 'Bookmark article').tap()
    await screen.getByRole('link', 'View reading lists and history').tap()
    await browser.locator('.shelf a[href*="resume"]').tap()
    await browser.locator('.reading-tools > summary').tap()
    await screen.getByRole('link', 'View reading lists and history').tap()
    await screen.getByRole('button', 'Clear history').tap()
    await screen.getByRole('button', 'Pause history').tap()

    await expect(screen.getByRole('heading', 'Next trip')).toBeVisible()
    await expect(browser.locator('.shelf a[href*="resume"]')).toHaveCount(0)
    await expect(screen.getByRole('button', 'Resume history')).toBeVisible()
  })

  test('opens a shared section after loading the article and restores the saved position', async ({ app, browser }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl)
    const revision = [...repoRecords.values()].find(row => row.value.diff)!
    revision.value.diff = '## Trails\n\n' + 'Over the ridge.\n\n'.repeat(100) + '## River\n\n' + 'Downstream.\n\n'.repeat(80)
    await app.open(home + '#river')
    await browser.locator('article #river').waitFor()
    const y = await browser.evaluate(() => window.scrollY)
    expect(y > 500).toBe(true)
    await app.open('/library')
    await browser.locator('.shelf a[href*="resume"]').tap()
    await browser.locator('article #river').waitFor()
    const resumed = await browser.evaluate(() => new Promise<number>(resolve => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve(window.scrollY)))
    }))
    expect(resumed).toBe(y)
  })

  test('compares two pages and follows a keyboard command', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(home)
    await browser.locator('.reading-tools > summary').tap()
    await screen.getByRole('button', 'Read side by side').tap()
    await browser.locator('dialog[open] select').selectOption({ label: 'Trail Guide' })
    await screen.getByRole('heading', 'Trail Guide').waitFor()
    await browser.keyboard.press('Escape')
    await browser.keyboard.press('Control+k')
    await screen.getByLabel('Find commands').fill('Trail Guide')
    await browser.keyboard.press('Enter')

    await expect(browser).toHaveURL(/\/atlas\/guide$/)
    await expect(screen.getByRole('heading','Trail Guide')).toBeVisible()
  })

  test('renders an anonymous article embed without booting the signed-in app', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl)
    await app.open('/embed.html#' + home)

    await expect(screen.getByRole('heading', 'Map Room')).toBeVisible()
    await expect(browser.locator('.app-header')).toHaveCount(0)
    expect(requests.some(url => url.pathname.includes('putRecord'))).toBe(false)
  })

  test('refuses a private wiki in an embed', async ({ app, browser, screen }) => {
    const { repoRecords } = await mockServices(browser, app.baseUrl)
    repoRecords.get('at://' + did + '/wiki.lichen.wiki/atlas')!.value.visibility = 'private'
    await app.open('/embed.html#' + home)

    await expect(screen.getByText('This public article is unavailable.')).toBeVisible()
    await expect(screen.getByRole('heading','Map Room')).toHaveCount(0)
  })
})
