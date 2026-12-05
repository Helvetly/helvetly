import { randomBytes } from 'node:crypto'

import { expect, test } from './fixtures'

test('create and unlock a private invoice without sending clear invoice requests or buyer details', async ({ page, api }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires the private workspace build')
  await api.settings()
  const buyer = 'Private buyer ' + randomBytes(8).toString('hex')
  const description = 'Private service ' + randomBytes(8).toString('hex')
  const leaks: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (/^\/api\/v1\/invoices(?:\/|$)/.test(url.pathname) ||
        [buyer, description].some((text) => decodeURI(url.href).includes(text) || request.postDataBuffer()?.includes(Buffer.from(text)))) {
      leaks.push(url.pathname)
    }
  })
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/invoices/snapshot/')
  await page.getByText('New invoice', { exact: true }).click()
  await page.getByRole('group', { name: 'Bill to' }).getByLabel('Name', { exact: true }).fill(buyer)
  await page.getByLabel('Description', { exact: true }).fill(description)
  await page.getByLabel('Quantity', { exact: true }).fill('10')
  await page.getByLabel('Unit price', { exact: true }).fill('100')
  await page.getByLabel('VAT rate', { exact: true }).fill('8.1')
  await page.locator('form input[type=file]').setInputFiles(key)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/invoices\/snapshot\/?#.+/)
  await page.reload()
  await page.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
  await expect(page.getByText(buyer, { exact: true })).toBeVisible()
  await expect(page.getByText(description, { exact: true })).toBeVisible()
  const invoice = JSON.parse(await page.locator('pre').textContent() ?? '')
  expect(invoice.vat_total).toBe('81.00')
  expect(invoice.total).toBe('1081.00')
  expect(leaks).toEqual([])
})
