import { createHash, randomBytes } from 'node:crypto'

import { expect, join, test } from './fixtures'

test('create and unlock a private invoice without sending clear invoice requests or buyer details', async ({ page, api }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires the private workspace build')
  await api.settings()
  const buyer = 'Private buyer ' + randomBytes(8).toString('hex')
  const description = 'Private service ' + randomBytes(8).toString('hex')
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const leaks: string[] = []
  page.context().on('request', (request) => {
    const url = new URL(request.url())
    if (request.postDataBuffer()?.includes(key.buffer) || /^\/api\/v1\/invoices(?:\/|$)/.test(url.pathname) ||
        [buyer, description].some((text) => decodeURI(url.href).includes(text) || request.postDataBuffer()?.includes(Buffer.from(text)))) {
      leaks.push(url.pathname)
    }
  })
  await page.goto('/account/')
  await page.getByRole('link', { name: 'Private invoices', exact: true }).click()
  await page.getByText('New invoice', { exact: true }).click()
  await page.getByRole('group', { name: 'Bill to' }).getByLabel('Name', { exact: true }).fill(buyer)
  await page.getByLabel('Description', { exact: true }).fill(description)
  await page.getByLabel('Quantity', { exact: true }).fill('10')
  await page.getByLabel('Unit price', { exact: true }).fill('100')
  await page.getByLabel('VAT rate', { exact: true }).fill('8.1')
  await page.locator('form input[type=file]').setInputFiles(key)
  const writeResponse = page.context().waitForEvent('response', (response) =>
    response.request().method() === 'PUT' && new URL(response.url()).pathname.endsWith('/invoice-draft'))
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).toHaveURL(/\/invoices\/snapshot\/?#.+/)
  const write = await writeResponse
  expect(write.status()).toBe(201)
  const revisionPath = new URL(write.url()).pathname.replace(/\/invoice-draft$/, '')
  const recordId = new URL(page.url()).hash.slice(1)
  expect(revisionPath.split('/').at(-2)).toBe(recordId)
  const stored = await api.request.get(revisionPath)
  await expect(stored).toBeOK()
  const envelope = await stored.body()
  expect(envelope.length).toBeGreaterThan(1 + 3309 + 1088 + 12 + 16)
  expect(envelope[0]).toBe(2)
  for (const secret of [Buffer.from(buyer), Buffer.from(description), key.buffer]) {
    expect(envelope.includes(secret)).toBe(false)
  }
  expect((await api.request.get('/api/v1/invoices/' + recordId)).status()).toBe(404)
  await page.reload()
  await page.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
  await expect(page.getByText(buyer, { exact: true })).toBeVisible()
  await expect(page.getByText(description, { exact: true })).toBeVisible()
  const invoice = JSON.parse(await page.locator('pre').textContent() ?? '')
  expect(invoice.vat_total).toBe('81.00')
  expect(invoice.total).toBe('1081.00')
  let extraWrites = 0
  page.context().on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/invoice-draft')) extraWrites++
  })
  await page.getByText('New invoice', { exact: true }).click()
  await page.getByLabel('Description', { exact: true }).fill('Second draft')
  await page.getByLabel('Unit price', { exact: true }).fill('99')
  await page.locator('form input[type=file]').setInputFiles({ ...key, buffer: randomBytes(32) })
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page.locator('form').getByRole('alert')).toBeVisible()
  expect(extraWrites).toBe(0)
  await page.locator('form input[type=file]').setInputFiles(key)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).not.toHaveURL(new RegExp(recordId + '$'))
  expect(extraWrites).toBe(1)
  expect(leaks).toEqual([])
})

test('workspace invoice permissions control the private navigation and creation form', async ({ api, browser, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires the private workspace build')
  const member = await join(api, browser, baseURL, 'Invoice collaborator')
  try {
    const { page } = member
    const navigation = page.getByRole('link', { name: 'Private invoices', exact: true })
    const creation = page.getByText('New invoice', { exact: true })
    async function setScope(scope: string) {
      await expect(await api.write('/members/' + member.id, { role: 'member', scopes: [scope] }, 'PATCH')).toBeOK()
      await page.goto('/account/')
      await expect(page.getByRole('link', { name: 'Private invoices', exact: true })).toHaveCount(scope === 'read:expenses' ? 0 : 1)
    }
    await setScope('read:invoices')
    await navigation.click()
    await expect(page.getByLabel('Open encrypted snapshot', { exact: true })).toBeVisible()
    await expect(creation).toHaveCount(0)
    const recipient = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Recipient public key' }) })
    await recipient.locator('summary').click()
    await recipient.getByLabel('Unlock file', { exact: true }).setInputFiles({
      name: 'member.key', mimeType: 'application/octet-stream', buffer: randomBytes(32),
    })
    const encoded = recipient.getByLabel('Recipient public key', { exact: true })
    await expect(encoded).toBeVisible()
    const identity = JSON.parse(await encoded.inputValue())
    expect(identity.member).toBe(member.id)
    const key = Buffer.from(identity.publicKey, 'base64')
    await expect(recipient.getByLabel(/Recipient fingerprint/)).toHaveValue(createHash('sha256').update(key).digest('hex'))
    await setScope('write:invoices')
    await navigation.click()
    await expect(creation).toBeVisible()
    await setScope('read:expenses')
    await page.goto('/invoices/snapshot/')
    await expect(page.getByRole('link', { name: 'Expenses', exact: true })).toBeVisible()
    await expect(navigation).toHaveCount(0)
    await expect(creation).toHaveCount(0)
    await expect(page.getByLabel('Open encrypted snapshot', { exact: true })).toHaveCount(0)
  } finally {
    await member.context.close()
  }
})
