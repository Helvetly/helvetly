import { randomBytes } from 'node:crypto'

import { expect, test } from './fixtures'

test('private Documents upload requires an unlock file and downloads the original bytes', async ({
  page,
  api,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private Documents build',
  )
  await api.settings()
  await page.goto('/documents')
  const key = page.getByLabel('Select your 32-byte unlock file for private uploads')
  await expect(key).toBeVisible()
  const file = {
    name: 'private-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nprivate-content-742\n%%EOF'),
  }
  const picker = page.locator('input[type=file][multiple]').first()
  let writes = 0
  page.context().on('request', (r) => {
    if (r.method() === 'POST' && new URL(r.url()).pathname === '/api/v1/documents') writes++
  })
  await picker.setInputFiles(file)
  await expect(
    page
      .locator('[data-sonner-toast]')
      .getByText('Select your 32-byte unlock file for private uploads', { exact: true }),
  ).toBeVisible()
  expect(writes).toBe(0)
  const keyFile = {
    name: 'unlock.key',
    mimeType: 'application/octet-stream',
    buffer: randomBytes(32),
  }
  await key.setInputFiles(keyFile)
  const uploaded = page
    .context()
    .waitForEvent(
      'response',
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/documents',
    )
  await picker.setInputFiles(file)
  const response = await uploaded
  expect(response.status()).toBe(201)
  expect(writes).toBe(1)
  const listing = await api.request.get('/api/v1/documents')
  await expect(listing).toBeOK()
  const records = (await listing.json()).data as { id: string; name: string }[]
  const entries = records.filter((entry) => /^[0-9a-f-]{36}\.[0-9a-f-]{36}\.json$/.test(entry.name))
  expect(entries).toHaveLength(1)
  const id = entries[0]!.id
  const stored = await api.request.get('/api/v1/documents/' + id + '/content')
  await expect(stored).toBeOK()
  const encoded = await stored.json()
  expect(Object.keys(encoded)).toEqual(['record', 'revision', 'envelope'])
  const ciphertext = Buffer.from(encoded.envelope, 'base64')
  expect(ciphertext.length).toBeGreaterThan(file.buffer.length)
  expect(ciphertext.includes(file.name)).toBe(false)
  expect(ciphertext.includes(file.buffer)).toBe(false)
  // Plaintext metadata updates cannot disclose the private filename.
  expect((await api.write('/documents/' + id, { name: 'renamed.json' }, 'PATCH')).status()).toBe(409)
  let source = id
  for (let generation = 0; generation < 2; generation++) {
    const copied = await api.write('/documents/' + source + '/copy')
    expect(copied.status()).toBe(201)
    source = (await copied.json()).data.id
    const renamed = await api.write('/documents/' + source, { name: 'private-copy.json' }, 'PATCH')
    expect(renamed.status()).toBe(409)
  }
  await page.reload()
  await key.setInputFiles(keyFile)
  await page.getByText(entries[0]!.name, { exact: true }).first().click({ button: 'right' })
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /Download/ }).click()
  const item = await download
  expect(item.suggestedFilename()).toBe(file.name)
  const stream = await item.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  expect(Buffer.concat(chunks)).toEqual(file.buffer)
})
