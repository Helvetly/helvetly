import { randomUUID } from 'node:crypto'

import type { APIRequestContext } from '@playwright/test'

import { expect, object, openPage, test, text } from './fixtures'

const listed = async (request: APIRequestContext, query: string) => {
  const body = object(await (await request.get(`/api/v1/documents?${query}`)).json())
  return Array.isArray(body.data) ? body.data.map((row) => text(object(row).name)) : []
}

test('an upload is staged, then "Just upload" files it into the folder the person is in', async ({
  page,
  api,
}) => {
  await api.approveAI()
  const folder = object(
    object(await (await api.write('/documents/folders', { name: `Inbox ${randomUUID()}` })).json())
      .data,
  )
  const consent = Promise.withResolvers<void>()
  const readingConsent = page.waitForRequest('**/api/v1/heidi/usage')
  await page.route(
    '**/api/v1/heidi/usage',
    async (route) => {
      await consent.promise
      await route.continue()
    },
    { times: 1 },
  )
  await openPage(page, `/documents?folder=${text(folder.id)}`, 'Documents')
  const name = `staged-${randomUUID()}.txt`
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(`Notes ${randomUUID()}`) })

  await readingConsent
  expect(await listed(api.request, `search=${name}`)).toEqual([])
  consent.resolve()
  const dialog = page.getByRole('dialog', { name: 'Uploaded 1 file' })
  await expect(dialog.getByText(name)).toBeVisible()
  // staged: in no list yet
  expect(await listed(api.request, `search=${name}`)).toEqual([])
  await dialog.getByRole('button', { name: 'Just upload' }).click()
  await expect(dialog).toBeHidden()
  await expect.poll(() => listed(api.request, `folder_id=${text(folder.id)}`)).toEqual([name])
})

test('closing the staged upload deletes it: nothing is stored', async ({ page, api }) => {
  await api.approveAI()
  await openPage(page, '/documents', 'Documents')
  const name = `discarded-${randomUUID()}.txt`
  const cancelled = page.waitForResponse(
    (response) => response.url().endsWith('/cancel') && response.request().method() === 'POST',
  )
  await page
    .locator('input[type=file]')
    .first()
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(`Draft ${randomUUID()}`) })
  const dialog = page.getByRole('dialog', { name: 'Uploaded 1 file' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  expect((await cancelled).status()).toBe(204)
  await expect(dialog).toBeHidden()
  expect(await listed(api.request, `search=${name}`)).toEqual([])
})

test('a failed consent read leaves the file uncommitted and choosing it again uploads it without AI', async ({
  page,
  api,
}) => {
  await page.route(
    '**/api/v1/heidi/usage',
    (route) =>
      route.fulfill({
        status: 400,
        json: { error: { code: 'invalid_request', message: 'Could not read upload preferences.' } },
      }),
    { times: 1 },
  )
  await openPage(page, '/documents', 'Documents')
  const name = `retry-${randomUUID()}.txt`
  const file = { name, mimeType: 'text/plain', buffer: Buffer.from(name) }
  const picker = page.locator('input[type=file]').first()
  await picker.setInputFiles(file)
  await expect(page.getByText('Could not read upload preferences.', { exact: true })).toBeVisible()
  expect(await listed(api.request, `search=${name}`)).toEqual([])
  await picker.setInputFiles(file)
  await expect.poll(() => listed(api.request, `search=${name}`)).toEqual([name])
  await expect(page.getByRole('dialog', { name: 'Uploaded 1 file' })).toHaveCount(0)
})
