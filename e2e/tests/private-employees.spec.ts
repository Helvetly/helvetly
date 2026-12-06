import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import { expect, join, object, test, text } from './fixtures'

test('private HR files use employee permissions and recipient grants', async ({
  api,
  baseURL,
  browser,
  page,
}) => {
  test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private file uploads')
  const session = object(await (await api.request.get('/api/v1/session')).json())
  const user = text(object(session.user).id)
  const workspace = text(object(session.workspace).id)
  await expect(
    await api.request.put('/api/v1/private-records/' + workspace + '/document-upload-policy', {
      headers: { 'X-CSRF-Token': api.csrf, 'X-Helvetly-User': user },
    }),
  ).toBeOK()
  const employee = await api.save('/employees', {
    first_name: 'Anna',
    last_name: 'HR',
    employment_start: '2024-01-01',
    employing_entity: 'E2E Zürich GmbH',
    employer_country: 'CH',
    work_country: 'CH',
    work_region: 'ZH',
  })
  const id = text(employee.id)
  const route = '/api/v1/employees/' + id + '/documents'
  const original = {
    name: 'confidential-payslip.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.concat([Buffer.from('%PDF-1.4\n'), randomBytes(128)]),
  }
  const authorKey = {
    name: 'author.key',
    mimeType: 'application/octet-stream',
    buffer: randomBytes(32),
  }
  const readerKey = { ...authorKey, name: 'reader.key', buffer: randomBytes(32) }

  await page.goto('/employees?id=' + id)
  const drawer = page.getByRole('dialog')
  await drawer.getByRole('tab', { name: 'Documents' }).click()
  const form = drawer.locator('form[aria-label="Add a document"]')
  const upload = form.locator('button[type=submit]')
  await expect(upload).toBeDisabled()
  await drawer.getByLabel('Unlock file', { exact: true }).first().setInputFiles(authorKey)
  await form.locator('#employee-doc-file').setInputFiles(original)
  await form.locator('#employee-doc-type').selectOption('payroll_record')
  await form.locator('#employee-doc-date').fill('2025-03-31')
  const uploaded = page.waitForResponse(
    (res) => res.url().endsWith(route) && res.request().method() === 'POST',
  )
  await upload.click()
  expect((await uploaded).status()).toBe(201)
  const listing = await api.request.get(route)
  await expect(listing).toBeOK()
  const [stored] = (await listing.json()).data as {
    id: string
    name: string
    sealed: boolean
    private_author: string
    retain_until: string
  }[]
  expect(stored).toMatchObject({ sealed: true, private_author: user, retain_until: '2035-12-31' })
  expect(stored!.name).not.toBe(original.name)
  const scoped = { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': user }
  const source = route + '/' + stored!.id + '/download'
  expect((await api.request.get(source)).status()).toBe(404)
  const cipher = await api.request.get(source, { headers: scoped })
  await expect(cipher).toBeOK()
  const ciphertext = await cipher.body()
  for (const data of [
    original.buffer,
    authorKey.buffer,
    Buffer.from(original.name),
    Buffer.from(original.mimeType),
  ]) {
    expect(ciphertext.includes(data)).toBe(false)
    expect(ciphertext.includes(data.toString('base64'))).toBe(false)
  }
  expect(
    (
      await api.request.get('/api/v1/documents/' + stored!.id + '/content', { headers: scoped })
    ).status(),
  ).toBe(404)
  const ownDownload = page.waitForEvent('download')
  await drawer.getByRole('button', { name: 'Download ' + stored!.name }).click()
  expect(await readFile((await (await ownDownload).path())!)).toEqual(original.buffer)

  const reader = await join(api, browser, baseURL, 'Employees reader')
  try {
    const role = (scopes: string[]) =>
      api.write('/members/' + reader.id, { role: 'member', scopes }, 'PATCH')
    await expect(await role(['read:documents', 'read:payroll'])).toBeOK()
    expect((await reader.api.request.get(source)).status()).toBe(403)
    await expect(await role(['read:employees'])).toBeOK()
    await reader.page.goto('/employees?id=' + id)
    const recipient = reader.page.getByRole('dialog')
    await recipient.getByRole('tab', { name: 'Documents' }).click()
    const receive = recipient.locator('details').filter({
      has: reader.page.locator('summary', { hasText: /^Member$/ }),
    })
    await receive.locator('summary').first().click()
    await receive.getByText('Recipient public key', { exact: true }).first().click()
    await receive.locator('details input[type=file]').setInputFiles(readerKey)
    const keys = receive.locator('details input[readonly]')
    await expect(keys).toHaveCount(2)

    const share = drawer.locator('details').filter({
      has: page.locator('summary', { hasText: /^Member$/ }),
    })
    await share.locator('summary').first().click()
    await share.locator('[name=recipient]').fill(await keys.nth(0).inputValue())
    await share.locator('[name=fingerprint]').fill(await keys.nth(1).inputValue())
    await share.locator('[name=key]').setInputFiles(authorKey)
    await share.getByRole('button', { name: 'Share', exact: true }).click()
    const sender = share.locator('input[readonly]')
    await expect(sender).toBeVisible()

    await receive.locator('[name=fingerprint]').fill('0'.repeat(64))
    await receive.locator('[name=key]').setInputFiles(readerKey)
    const download = receive.getByRole('button', { name: 'Download', exact: true })
    await download.click()
    await expect(receive.getByRole('alert')).toBeVisible()
    const senderPin = await sender.inputValue()
    // The uploader ID is nullable when their account is erased.
    await reader.page.route(
      (url) => url.pathname === route,
      async (request) => {
        const response = await request.fetch()
        const { data } = await response.json()
        for (const row of data) delete row.private_author
        await request.fulfill({ response, json: { data } })
      },
    )
    await reader.page.reload()
    await recipient.getByRole('tab', { name: 'Documents' }).click()
    await receive.locator('summary').first().click()
    await receive.locator('[name=key]').setInputFiles(readerKey)
    await receive.locator('[name=fingerprint]').fill(senderPin)
    const transferred = reader.page.waitForEvent('download')
    await download.click()
    const result = await transferred
    expect(result.suggestedFilename()).toBe(original.name)
    expect(await readFile((await result.path())!)).toEqual(original.buffer)

    await share.getByRole('button', { name: /Revoke/ }).click()
    await expect(share.getByRole('status')).toBeVisible()
    await download.click()
    await expect(receive.getByRole('alert')).toBeVisible()
  } finally {
    await reader.context.close()
  }
})
