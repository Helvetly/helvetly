import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, test } from './fixtures'

test('two profiles with restored keys initialize one private settings revision', async ({ api, page, browser, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private workspace build')
  await api.settings()
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/expenses/snapshot/')
  const identity = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Recipient public key' }) })
  await identity.locator('summary').click()
  await identity.getByLabel('Unlock file').setInputFiles(key)
  await expect(identity.locator('input[readonly]').first()).not.toHaveValue('')
  const backup = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Encrypted key backup' }) })
  await backup.locator('summary').click()
  await backup.getByLabel('Unlock file').setInputFiles(key)
  const download = page.waitForEvent('download')
  await backup.getByRole('button', { name: 'Download' }).click()
  const bytes = await readFile((await (await download).path())!)
  const fresh = await browser.newContext({ baseURL, storageState: { cookies: await page.context().cookies(), origins: [] } })
  const ready = Promise.withResolvers<void>()
  const writes: string[] = []
  const statuses: number[] = []
  try {
    const other = await fresh.newPage()
    await other.goto('/expenses/snapshot/')
    const recovery = other.locator('details').filter({ has: other.locator('summary', { hasText: 'Encrypted key backup' }) })
    await recovery.locator('summary').click()
    await recovery.getByLabel('Unlock file').setInputFiles(key)
    await recovery.getByLabel('Encrypted key backup', { exact: true }).setInputFiles({ ...key, buffer: bytes })
    await recovery.getByRole('button', { name: 'Restore' }).click()
    await expect(recovery.getByRole('status')).toHaveText('Done')
    const profiles = [page, other]
    for (const profile of profiles) {
      await profile.goto('/settings/documents/?privateTexts=1')
      await profile.context().route('**/api/v1/private-records/**', async route => {
        if (route.request().method() !== 'PUT') return route.continue()
        writes.push(route.request().url())
        if (writes.length === 2) ready.resolve()
        await ready.promise
        const response = await route.fetch()
        statuses.push(response.status())
        await route.fulfill({ response })
      })
    }
    await Promise.all(profiles.map(profile => profile.getByLabel(/Select your unlock file/).setInputFiles(key)))
    for (const profile of profiles) await expect(profile.locator('textarea').first()).toBeVisible()
    expect(writes).toHaveLength(2)
    expect(new Set(writes).size).toBe(1)
    expect(statuses.sort()).toEqual([201, 409])
    const footer = 'Private footer ' + randomBytes(8).toString('hex')
    await page.getByRole('textbox', { name: 'Footer', exact: true }).fill(footer)
    const saved = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes('/private-records/'))
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    expect((await saved).status()).toBe(201)
    await other.reload()
    await other.getByLabel(/Select your unlock file/).setInputFiles(key)
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveValue(footer)
    expect((await api.read('/invoice-settings')).footer).not.toBe(footer)
  } finally {
    ready.resolve()
    await fresh.close()
  }
})
