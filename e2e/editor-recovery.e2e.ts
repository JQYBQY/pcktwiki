import { test } from '@e2e-dev/web'
import { expect } from 'e2e'
import { handle, mockServices, signInFixtureOwner } from './fixtures'

test('recovers an inline title draft with the simplified editor', async ({ app, browser, screen }) => {
  await mockServices(browser, app.baseUrl, { editableWiki: true })
  // Load the editor runtime before attaching the synthetic, in-memory account.
  await app.open('/wiki/new')
  await screen.getByRole('textbox', 'Home page').waitFor()
  await app.open('/@' + handle + '/atlas/guide')
  await screen.getByRole('heading', 'Trail Guide').waitFor()
  await signInFixtureOwner(browser)
  const edit = screen.getByRole('button', 'Edit', { exact: true })
  await edit.tap()
  const title = browser.locator('.wiki-editor-title')
  await browser.locator('.wiki-editor-surface .cm-content').waitFor()
  await title.fill('Unpublished title')
  await expect(browser.locator('.wiki-save-label')).toHaveText('Saved on this device')
  await browser.reload()
  await screen.getByRole('heading', 'Trail Guide').waitFor()
  await signInFixtureOwner(browser)
  await edit.tap()
  await screen.getByRole('button', 'Restore', { exact: true }).tap()
  await expect(title).toHaveValue('Unpublished title')
})
