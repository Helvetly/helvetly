import { randomBytes } from 'node:crypto'
import { expect, test } from './fixtures'

test('resume an encrypted expense after reloading a failed save', async ({ page, api }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private workspace build')
  await api.settings()
  const supplier = 'Private supplier ' + randomBytes(8).toString('hex')
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const clearRequests: string[] = []
  const context = page.context()
  context.on('request', request => {
    const path = new URL(request.url()).pathname
    if (/^\/api\/v1\/expenses(?:\/|$)/.test(path) || request.postDataBuffer()?.includes(supplier))
      clearRequests.push(path)
  })

  await page.goto('/expenses/snapshot/')
  await page.locator('input[name=supplier]').fill(supplier)
  await page.locator('input[name=amount]').fill('108.10')
  await page.locator('input[type=file]').setInputFiles(key)
  await context.route('**/expense-draft', route => route.abort('internetdisconnected'))
  await page.locator('form button[type=submit]').click()
  await expect(page.locator('form [role=alert]')).toBeVisible()
  const address = new URLSearchParams(new URL(page.url()).hash.slice(1))
  expect(address.get('record')).toBeTruthy()
  expect(address.get('revision')).toBeTruthy()

  await context.unroute('**/expense-draft')
  await page.reload()
  await page.locator('input[type=file]').setInputFiles(key)
  const written = context.waitForEvent('response', response =>
    response.request().method() === 'PUT' && response.url().endsWith('/expense-draft'))
  await page.locator('form button[type=submit]').click()
  const response = await written
  expect(response.status()).toBe(201)
  const revision = new URL(response.url()).pathname.replace(/\/expense-draft$/, '')
  expect(revision.endsWith('/' + address.get('record') + '/' + address.get('revision'))).toBe(true)
  await expect(page.locator('pre')).toContainText(supplier)
  const draft = JSON.parse(await page.locator('pre').innerText())
  expect(draft.lines[0].amount).toBe('108.10')
  const stored = await api.request.get(revision)
  await expect(stored).toBeOK()
  const bytes = await stored.body()
  expect(bytes[0]).toBe(2)
  expect(bytes.includes(supplier)).toBe(false)
  expect(bytes.includes(key.buffer)).toBe(false)
  expect(clearRequests).toEqual([])
})
