import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { expect, join, test } from './fixtures'

test('two profiles with restored keys initialize one private settings revision', async ({ api, page, browser, baseURL }) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private workspace build')
  await api.settings()
  const logo = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAA5UlEQVR42u3PhUECAAAAQea0u7u727d7BJDuThHGcgQX+NvgAj10e+n20emnM8DvIL9DtIdpj/Azys8YrXFaEzQnaU7RmKYxQ32W+hy1eWoLVBepLlFZprJCeZXyGqV1ShsUNyluUdimsEN+l/weuX1yB2QPyR6ROSZzQvqU9Bmpc1IXJC9JXpG4JnFD/JY4xO6I3RN9IPpI5InIM+EXwq98v/H9TuiD0CfBL4IBAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwIABAwYMGDBgwMB/gT+jseGWU2gTOAAAAABJRU5ErkJggg==', 'base64')
  await expect(await api.request.put('/api/v1/invoice-settings/logo', {
    headers: { 'X-CSRF-Token': api.csrf },
    multipart: { file: { name: 'logo.png', mimeType: 'image/png', buffer: logo } },
  })).toBeOK()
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
    expect(writes).toHaveLength(4)
    expect(new Set(writes).size).toBe(2)
    expect(statuses.sort()).toEqual([201, 201, 409, 409])
    const footer = 'Private footer ' + randomBytes(8).toString('hex')
    await page.getByRole('textbox', { name: 'Footer', exact: true }).fill(footer)
    const saved = page.waitForResponse(response => response.request().method() === 'PUT' && response.url().includes('/private-records/'))
    await page.getByRole('button', { name: 'Save', exact: true }).click()
    expect((await saved).status()).toBe(201)
    await fresh.route('**/api/v1/invoice-settings**', route => route.abort())
    await other.reload()
    await other.getByLabel(/Select your unlock file/).setInputFiles(key)
    await expect(other.getByRole('textbox', { name: 'Footer', exact: true })).toHaveValue(footer)
    const restoredLogo = other.getByRole('img', { name: 'Document logo' })
    await expect(restoredLogo).toHaveAttribute('src', /^blob:/)
    const restoredBytes = await restoredLogo.evaluate(async image =>
      Array.from(new Uint8Array(await (await fetch((image as HTMLImageElement).src)).arrayBuffer())),
    )
    expect(Buffer.from(restoredBytes)).toEqual(logo)
    expect((await api.read('/invoice-settings')).footer).not.toBe(footer)
    const reader = await join(api, browser, baseURL, 'Settings reader')
    try {
      await expect(await api.write('/members/' + reader.id, { role: 'member', scopes: ['read:invoice-settings'] }, 'PATCH')).toBeOK()
      await reader.page.goto('/settings/documents/?privateTexts=1')
      const recipient = reader.page.locator('details').filter({ has: reader.page.getByText('Recipient public key', { exact: true }) })
      await recipient.locator('summary').click()
      const readerKey = { ...key, buffer: randomBytes(32) }
      await recipient.getByLabel('Unlock file').setInputFiles(readerKey)
      const share = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Share invoice settings' }) })
      await share.locator('summary').click()
      await share.getByLabel('Recipient public key').fill(await recipient.getByLabel('Recipient public key', { exact: true }).inputValue())
      await share.getByLabel(/Recipient fingerprint/).fill(await recipient.getByLabel(/Confirm this fingerprint/).inputValue())
      await share.getByLabel('Unlock file').setInputFiles(key)
      await share.getByRole('button', { name: 'Share', exact: true }).click()
      await reader.page.goto(await share.getByLabel('Shared settings link').inputValue())
      const open = reader.page.locator('form').filter({ has: reader.page.getByLabel(/Sender fingerprint confirmed/) })
      await open.getByLabel(/Sender fingerprint confirmed/).fill(await share.getByLabel(/Give this fingerprint/).inputValue())
      await open.getByLabel('Unlock file').setInputFiles(readerKey)
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toContainText(footer)
      const fingerprintField = open.getByLabel(/Sender fingerprint confirmed/)
      const verifiedFingerprint = await fingerprintField.inputValue()
      await fingerprintField.fill('')
      await expect(open.locator('pre')).toHaveCount(0)
      await fingerprintField.fill(verifiedFingerprint)
      await expect(await api.write('/members/' + reader.id, { role: 'member', scopes: ['read:invoices'] }, 'PATCH')).toBeOK()
      const denied = reader.page.waitForResponse(response => response.url().endsWith('/invoice-settings-grant'))
      await open.getByRole('button', { name: 'Open' }).click()
      expect((await denied).status()).toBe(403)
      await expect(open.getByRole('alert')).toBeVisible()
      await expect(open.locator('pre')).toHaveCount(0)
      await expect(await api.write('/members/' + reader.id, { role: 'member', scopes: ['read:invoice-settings'] }, 'PATCH')).toBeOK()
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.locator('pre')).toContainText(footer)
      await share.getByRole('button', { name: 'Revoke' }).click()
      await expect(share.getByRole('status')).toBeVisible()
      await open.getByRole('button', { name: 'Open' }).click()
      await expect(open.getByRole('alert')).toBeVisible()
      await expect(open.locator('pre')).toHaveCount(0)
    } finally { await reader.context.close() }

  } finally {
    ready.resolve()
    await fresh.close()
  }
})
