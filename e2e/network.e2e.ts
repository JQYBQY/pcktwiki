import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { blogKey, did, handle, mockServices, postKey, tangledRepoDid } from './fixtures'

test.describe('Public integrations', () => {
  test('reads a public article without loading member tools, the disabled dock or unrelated blogs', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl)
    await app.open(`/@${handle}/atlas`)
    await expect(screen.getByText('The atlas records the northern trails and their landmarks.')).toBeVisible()
    const reads = requests.map((url) => url.searchParams.get('collection'))
    expect(reads).toContain('wiki.pckt.policy')
    for (const collection of [
      'wiki.lichen.membership', 'wiki.pckt.pageGrant', 'wiki.pckt.approvedMedia',
      'wiki.pckt.dockItem', 'site.standard.publication', 'site.standard.document',
    ]) expect(reads).not.toContain(collection)
  })

  test('follows backlinks in the same document and marks the current page', async ({ app, browser, screen }) => {
    const { requests, repoRecords } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    const home = [...repoRecords.values()].find((row) => row.value.slug === 'home')!
    const revision = [...repoRecords.values()].find((row) => row.value.noteRef === home.uri)!
    revision.value.diff = 'Visit [[guide]] or [[home]] and [[missing]].'
    await app.open(`/@${handle}/atlas/guide`)
    await expect(screen.getByText('Follow the old trail uphill.')).toBeVisible()
    const link = browser.locator('.backlinks a[href$="/atlas/home"]')
    await expect(link).toHaveText('Map Room')
    await link.tap()
    await expect(browser).toHaveURL(/\/atlas\/home$/)
    await expect(browser.locator('.backlinks a[aria-current="page"]')).toHaveText('Map Room')
    await expect(browser.locator('.wikilink-missing')).toHaveText('missing')
    expect(requests.filter((url) => url.searchParams.get('collection') === 'wiki.lichen.note')).toHaveLength(1)
  })

  test('opens sidebar links in the same document and updates the current article', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl, { editableWiki: true })
    await app.open(`/@${handle}/atlas/home`)
    const current = browser.locator('.wiki-nav-link[aria-current="page"]')
    await expect(current).toHaveText('Map Room')
    await browser.locator('.wiki-nav-link[href$="/atlas/guide"]').tap()
    await expect(screen.getByText('Follow the old trail uphill.')).toBeVisible()
    await expect(current).toHaveText('Trail Guide')
    await expect(browser).toHaveURL(/\/atlas\/guide$/)

    await browser.evaluate(() => {
      document.querySelector<HTMLAnchorElement>('.wiki-nav-link[href$="/atlas/home"]')!.focus()
      return true
    })
    await browser.keyboard.press('Enter')
    await expect(current).toHaveText('Map Room')
    expect(requests.filter((url) => url.searchParams.get('collection') === 'wiki.lichen.note')).toHaveLength(1)
  })

  test('loads the wiki directory snapshot before contacting live discovery', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl, { directorySnapshot: 'available' })
    await app.open('/wikis')
    await expect(screen.getByRole('link', /Atlas from snapshot/)).toBeVisible()
    expect(requests.filter((url) => /listReposByCollection|searchWikis/.test(url.pathname))).toHaveLength(0)

    await screen.getByRole('button', 'Active', { exact: true }).tap()
    await expect(screen.getByRole('link', /Atlas from snapshot/)).toBeVisible()
    await screen.getByRole('button', 'All wikis', { exact: true }).tap()
    await screen.getByRole('button', 'Refresh directory').tap()
    await expect(screen.getByRole('link', /Field Atlas/)).toBeVisible()
    expect(requests.filter((url) => url.pathname.endsWith('listReposByCollection'))).toHaveLength(1)
  })

  test('uses live discovery when the directory snapshot is missing', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl, { directorySnapshot: 'missing' })
    await app.open('/wikis')
    await expect(screen.getByRole('link', /Field Atlas/)).toBeVisible()
    expect(requests.filter((url) => url.pathname.endsWith('listReposByCollection'))).toHaveLength(1)
  })

  test('waits for Retry-After before retrying a Tangled search', async ({ app, browser, screen }) => {
    const { searchTimes } = await mockServices(browser, app.baseUrl, { rateLimitSearch: true })
    await app.open('/repos')
    await screen.getByRole('searchbox').fill('trail')
    await screen.getByRole('button', 'Search', { exact: true }).tap()

    await expect(screen.getByRole('button', /trail-maps/)).toBeVisible()
    expect(searchTimes).toHaveLength(2)
    expect(searchTimes[1] - searchTimes[0]).toBeGreaterThanOrEqual(950)
  })

  test('shows a Tangled text file from its knot', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl)
    await app.open(`/repos?repo=${tangledRepoDid}`)
    await screen.getByRole('button', /^README.md/).tap()

    await expect(screen.getByText('Trail maps from Git.')).toBeVisible()
    await expect(screen.getByRole('heading', 'Recent commits')).toBeVisible()
  })

  test('reads a Standard.site blog post from its PDS', async ({ app, browser, screen }) => {
    await mockServices(browser, app.baseUrl)
    await app.open(`/blogs/${did}/${blogKey}/${postKey}`)

    await expect(screen.getByRole('heading', 'Trail report')).toBeVisible()
    await expect(screen.getByText('The bridge is open again.')).toBeVisible()
  })

  test('keeps order help available when there are no active products', async ({ app, browser, screen }) => {
    const { requests } = await mockServices(browser, app.baseUrl)
    await app.open('/store')
    await screen.getByRole('link', 'Order help').tap()

    await expect(screen.getByRole('heading', 'Shipping and order help')).toBeVisible()
    expect(requests.some((url) => url.pathname === '/api/config')).toBe(true)
    expect(requests.some((url) => url.pathname.endsWith('/checkout'))).toBe(false)
  })
})
