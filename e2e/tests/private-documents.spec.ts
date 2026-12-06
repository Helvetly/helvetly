import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { BrowserContext, Request } from '@playwright/test'

import {
  runSequentially,
  type FinancialAPI,
  expect,
  join,
  portalPath,
  portalURL,
  signInToPortal,
  test,
  text,
} from './fixtures'

async function requirePrivateUploads(api: FinancialAPI) {
  const session = async () => {
    const res = await api.request.get('/api/v1/session')
    await expect(res).toBeOK()
    return res.json()
  }
  const before = await session()
  expect(before.workspace.require_private_document_uploads).toBe(false)
  await expect(
    await api.request.put(
      '/api/v1/private-records/' + before.workspace.id + '/document-upload-policy',
      {
        headers: { 'X-CSRF-Token': api.csrf, 'X-Helvetly-User': before.user.id },
      },
    ),
  ).toBeOK()
  expect((await session()).workspace.require_private_document_uploads).toBe(true)
}

test('private client attachment is stored encrypted and linked to the selected client', async ({
  api,
  browser,
  baseURL,
  page: ownerPage,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private Documents build',
  )
  await requirePrivateUploads(api)
  const client = await api.client()
  const member = await join(api, browser, baseURL, 'Client attachment author')
  const role = (scopes: string[]) =>
    api.write('/members/' + member.id, { role: 'member', scopes }, 'PATCH')
  const { page } = member
  try {
    await expect(await role(['read:clients', 'write:clients'])).toBeOK()
    await page.goto('/clients?id=' + client.id)
    await page.getByRole('tab', { name: /^Files/ }).click()
    const file = {
      name: 'private-engagement.txt',
      mimeType: 'text/plain',
      buffer: Buffer.alloc(25 * 1024 * 1024, 'private client attachment content'),
    }
    const key = {
      name: 'unlock.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    }
    await page.getByLabel('Select your 32-byte unlock file for private uploads').setInputFiles(key)
    const path = '/api/v1/clients/' + client.id + '/files'
    const plain = await member.api.request.post(path, {
      headers: { 'X-CSRF-Token': member.api.csrf },
      multipart: {
        'files[]': {
          name: 'plain.txt',
          mimeType: 'text/plain',
          buffer: Buffer.from('unencrypted client attachment'),
        },
      },
    })
    expect(plain.status()).toBe(409)
    expect((await plain.json()).error.code).toBe('private_upload_required')
    const upload = page.waitForResponse(
      (r) => r.url().endsWith(path) && r.request().method() === 'POST',
    )
    await page.getByLabel('Upload files', { exact: true }).setInputFiles(file)
    const response = await upload
    expect(response.status()).toBe(201)
    const listing = await api.request.get(path)
    await expect(listing).toBeOK()
    const [stored] = (await listing.json()).data
    const content = await api.request.get('/api/v1/documents/' + stored.id + '/content')
    await expect(content).toBeOK()
    const ciphertext = Buffer.from((await content.json()).envelope, 'base64')
    expect(ciphertext.length).toBeGreaterThan(file.buffer.length)
    expect(ciphertext.includes(file.name)).toBe(false)
    expect(ciphertext.includes(file.buffer.subarray(0, 64))).toBe(false)
    expect(stored.name).toMatch(/^[0-9a-f-]{36}\.[0-9a-f-]{36}\.json$/)
    expect((await api.read('/documents/' + stored.id)).tags).toEqual([])
    await expect(page.getByText(stored.name, { exact: true }).first()).toBeVisible()
    await expect(await role(['read:clients'])).toBeOK()
    expect(
      (await member.api.request.get('/api/v1/documents/' + stored.id + '/content')).status(),
    ).toBe(403)
    const attachment = path + '/' + stored.id
    expect(
      (
        await member.api.request.delete(attachment, {
          headers: { 'X-CSRF-Token': member.api.csrf },
        })
      ).status(),
    ).toBe(403)
    expect(
      (
        await member.api.request.get(attachment, {
          headers: { 'X-Helvetly-User': member.id, 'X-Helvetly-Workspace': 'different-workspace' },
        })
      ).status(),
    ).toBe(403)
    await page.reload()
    await page.getByRole('tab', { name: /^Files/ }).click()
    await expect(page.getByLabel('Upload files', { exact: true })).toHaveCount(0)
    await page.getByLabel('Select your 32-byte unlock file for private uploads').setInputFiles(key)
    const downloaded = page.waitForEvent('download')
    await page.getByRole('button', { name: stored.name, exact: true }).click()
    const result = await downloaded
    expect(result.suggestedFilename()).toBe(file.name)
    expect((await readFile((await result.path())!)).equals(file.buffer)).toBe(true)

    await ownerPage.goto('/clients?id=' + client.id)
    await ownerPage.getByRole('tab', { name: /^Files/ }).click()
    await ownerPage
      .getByLabel('Select your 32-byte unlock file for private uploads')
      .setInputFiles({
        ...key,
        buffer: randomBytes(32),
      })
    const ownerDownloads: string[] = []
    ownerPage.on('download', (item) => ownerDownloads.push(item.suggestedFilename()))
    await ownerPage.getByRole('button', { name: stored.name, exact: true }).click()
    await expect(
      ownerPage.getByText('Private file operation failed', { exact: true }),
    ).toBeVisible()
    expect(ownerDownloads).toEqual([])
    const owner = await (await api.request.get('/api/v1/session')).json()
    const endpoint = '/api/v1/documents/' + stored.id + '/member-grant'
    const headers = {
      'X-Helvetly-User': member.id,
      'X-Helvetly-Workspace': owner.workspace.id,
      'X-CSRF-Token': member.api.csrf,
      'Content-Type': 'application/octet-stream',
    }
    const ownerHeaders = { ...headers, 'X-Helvetly-User': owner.user.id, 'X-CSRF-Token': api.csrf }
    const grant = randomBytes(6432)
    grant[0] = 2
    const target = endpoint + '?recipient=' + owner.user.id
    expect((await member.api.request.put(target, { headers, data: grant })).status()).toBe(403)
    await expect(await role(['read:clients', 'read:documents', 'write:documents'])).toBeOK()
    expect(
      (
        await api.request.put(endpoint + '?recipient=' + member.id, {
          headers: ownerHeaders,
          data: grant,
        })
      ).status(),
    ).toBe(403)
    await ownerPage.getByRole('button', { name: 'Share ' + stored.name, exact: true }).click()
    const receiver = ownerPage
      .getByRole('dialog')
      .locator('details')
      .filter({ has: ownerPage.locator('summary', { hasText: /^Member$/ }) })
    await receiver.locator('summary').first().click()
    await receiver.getByText('Recipient public key', { exact: true }).first().click()
    const receiverKey = { ...key, buffer: randomBytes(32) }
    await receiver.locator('details input[type=file]').setInputFiles(receiverKey)
    const identity = receiver.locator('details input[readonly]')
    await expect(identity).toHaveCount(2)
    await page.reload()
    await page.getByRole('tab', { name: /^Files/ }).click()
    await page.getByRole('button', { name: 'Share ' + stored.name, exact: true }).click()
    const sender = page
      .getByRole('dialog')
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /^Member$/ }) })
    await sender.locator('summary').click()
    await sender.locator('[name=recipient]').fill(await identity.nth(0).inputValue())
    await sender.locator('[name=fingerprint]').fill(await identity.nth(1).inputValue())
    await sender.locator('[name=key]').setInputFiles(key)
    const grantRequest = page.waitForRequest(
      (r) => r.method() === 'PUT' && new URL(r.url()).pathname === endpoint,
    )
    await sender.getByRole('button', { name: 'Share', exact: true }).click()
    expect((await grantRequest).headers()['if-match']).toBe(content.headers().etag)
    const senderPin = sender.locator('input[readonly]')
    await expect(senderPin).toBeVisible()
    await receiver.locator('[name=fingerprint]').fill(await senderPin.inputValue())
    await receiver.locator('[name=key]').setInputFiles(receiverKey)
    const sharedDownload = ownerPage.waitForEvent('download')
    await receiver.getByRole('button', { name: 'Download', exact: true }).click()
    const sharedFile = await sharedDownload
    expect(sharedFile.suggestedFilename()).toBe(file.name)
    expect((await readFile((await sharedFile.path())!)).equals(file.buffer)).toBe(true)
    expect((await member.api.request.get(target, { headers })).status()).toBe(404)
    await sender.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect(sender.getByRole('status')).toBeVisible()
    test.info().annotations.push({ type: 'expected-api-404', description: endpoint })
    expect((await api.request.get(endpoint, { headers: ownerHeaders })).status()).toBe(404)
    await receiver.getByRole('button', { name: 'Download', exact: true }).click()
    await expect(receiver.getByRole('alert')).toBeVisible()
    expect(ownerDownloads).toEqual([file.name])
  } finally {
    await member.context.close()
  }
})

test('a read-only member sees the workspace upload policy and cannot enable it', async ({
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private Documents build',
  )
  const reader = await join(api, browser, baseURL, 'Document reader')
  try {
    const session = await (await reader.api.request.get('/api/v1/session')).json()
    const policy = '/api/v1/private-records/' + session.workspace.id + '/document-upload-policy'
    const refused = await reader.api.request.put(policy, {
      headers: { 'X-CSRF-Token': reader.api.csrf, 'X-Helvetly-User': reader.id },
    })
    expect(refused.status()).toBe(403)
    await reader.page.goto('/documents')
    await expect(reader.page.getByRole('button', { name: 'All files', exact: true })).toBeVisible()
    await expect(
      reader.page.getByRole('button', { name: 'Require encrypted document uploads' }),
    ).toHaveCount(0)
    await requirePrivateUploads(api)
    const after = await reader.api.request.get('/api/v1/session')
    expect((await after.json()).workspace.require_private_document_uploads).toBe(true)
    const role = (scopes: string[]) =>
      api.write('/members/' + reader.id, { role: 'member', scopes }, 'PATCH')
    await expect(await role(['read:documents', 'write:documents'])).toBeOK()
    await reader.page.reload()
    const key = {
      name: 'unlock.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    }
    const file = { name: 'notes.txt', mimeType: 'text/plain', buffer: randomBytes(64) }
    await reader.page
      .getByLabel('Select your 32-byte unlock file for private uploads')
      .setInputFiles(key)
    await reader.page.locator('input[type=file][multiple]').first().setInputFiles(file)
    const uploaded = reader.page.waitForResponse(
      (r) => r.url().endsWith('/api/v1/documents') && r.request().method() === 'POST',
    )
    await reader.page
      .getByRole('dialog')
      .getByRole('button', { name: 'Upload', exact: true })
      .click()
    expect((await uploaded).status()).toBe(201)
    await expect(await role(['read:documents'])).toBeOK()
    await reader.page.reload()
    const backup = reader.page
      .locator('details')
      .filter({ has: reader.page.locator('summary', { hasText: 'Encrypted key backup' }) })
    await backup.locator('summary').click()
    await backup.getByLabel('Unlock file', { exact: true }).setInputFiles(key)
    const exported = reader.page.waitForEvent('download')
    await backup.getByRole('button', { name: 'Download' }).click()
    const keyBackup = await readFile((await (await exported).path())!)
    await backup.locator('summary').click()
    await reader.page.getByLabel('Unlock file', { exact: true }).first().setInputFiles(key)
    const listing = await reader.api.request.get('/api/v1/documents')
    const [saved] = (await listing.json()).data
    await reader.page.getByText(saved.name, { exact: true }).first().click({ button: 'right' })
    const downloaded = reader.page.waitForEvent('download')
    await reader.page.getByRole('menuitem', { name: /Download/ }).click()
    const item = await downloaded
    expect(item.suggestedFilename()).toBe(file.name)
    expect(await readFile((await item.path())!)).toEqual(file.buffer)
    const fresh = await browser.newContext({
      baseURL,
      storageState: { cookies: await reader.context.cookies(), origins: [] },
    })
    try {
      const restoredPage = await fresh.newPage()
      await restoredPage.goto('/documents')
      const restore = restoredPage
        .locator('details')
        .filter({ has: restoredPage.locator('summary', { hasText: 'Encrypted key backup' }) })
      await restore.locator('summary').click()
      await restore.getByLabel('Unlock file', { exact: true }).setInputFiles(key)
      await restore
        .getByLabel('Encrypted key backup', { exact: true })
        .setInputFiles({ ...key, buffer: keyBackup })
      await restore.getByRole('button', { name: 'Restore' }).click()
      await expect(restore.getByRole('status')).toHaveText('Done')
      await restoredPage.getByLabel('Unlock file', { exact: true }).first().setInputFiles(key)
      await restoredPage.getByText(saved.name, { exact: true }).first().click({ button: 'right' })
      const recovered = restoredPage.waitForEvent('download')
      await restoredPage.getByRole('menuitem', { name: /Download/ }).click()
      expect(await readFile((await (await recovered).path())!)).toEqual(file.buffer)
    } finally {
      await fresh.close()
    }
    const document = '/api/v1/documents/' + saved.id
    await Promise.all(
      [document + '/download', document + '/content'].map(async (path) => {
        const allowed = await reader.api.request.get(path, { maxRedirects: 0 })
        expect(allowed.status()).toBe(200)
        expect(allowed.headers()['cache-control']).toContain('no-store')
        expect(allowed.headers().location).toBeUndefined()
      }),
    )
    await expect(await role(['read:clients'])).toBeOK()
    await Promise.all(
      [document + '?file_format=1', document + '/download', document + '/content'].map(
        async (path) => {
          const denied = await reader.api.request.get(path, { maxRedirects: 0 })
          expect(denied.status()).toBe(403)
          expect(denied.headers().location).toBeUndefined()
        },
      ),
    )
    await reader.page.getByText(saved.name, { exact: true }).first().click({ button: 'right' })
    const deniedRead = reader.page.waitForResponse((r) =>
      r.url().includes(saved.id + '?file_format=1'),
    )
    await reader.page.getByRole('menuitem', { name: /Download/ }).click()
    expect((await deniedRead).status()).toBe(403)
  } finally {
    await reader.context.close()
  }
})

test('private Documents upload requires an unlock file and downloads the original bytes', async ({
  page,
  api,
  browser,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private Documents build',
  )
  await api.settings()
  const legacy = {
    name: 'existing.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('existing document'),
  }
  await expect(
    await api.request.post('/api/v1/documents', {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { file: legacy },
    }),
  ).toBeOK()
  await page.goto('/documents')
  const key = page.getByLabel('Select your 32-byte unlock file for private uploads')
  await expect(page.locator('input[type=file][multiple]').first()).toBeAttached()
  await expect(key).toHaveCount(0)
  const ownerTab = await page.context().newPage()
  await ownerTab.goto('/documents')
  const action = 'Require encrypted document uploads'
  await ownerTab.getByRole('button', { name: action }).click()
  await ownerTab.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click()
  await ownerTab.getByRole('button', { name: action }).click()
  await ownerTab.getByRole('dialog').getByRole('button', { name: action }).click()
  await expect(
    ownerTab.getByLabel('Select your 32-byte unlock file for private uploads'),
  ).toBeVisible()
  await ownerTab.close()
  const file = {
    name: 'private-receipt.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nprivate-content-742\n%%EOF'),
  }
  const picker = page.locator('input[type=file][multiple]').first()
  let writes = 0
  page.context().on('request', (r) => {
    if (
      r.method() === 'POST' &&
      ['/api/v1/documents', '/api/v1/documents/staged'].includes(new URL(r.url()).pathname)
    )
      writes++
  })
  await picker.setInputFiles(file)
  await expect(
    page
      .locator('[data-sonner-toast]')
      .getByText('Select your 32-byte unlock file for private uploads', { exact: true }),
  ).toBeVisible()
  expect(writes).toBe(0)
  const [unlockDownload] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: 'Generate a new unlock file' }).click(),
  ])
  expect(unlockDownload.suggestedFilename()).toBe('helvetly-recovery.key')
  const keyFile = {
    name: unlockDownload.suggestedFilename(),
    mimeType: 'application/octet-stream',
    buffer: await readFile((await unlockDownload.path())!),
  }
  expect(keyFile.buffer).toHaveLength(32)
  expect(writes).toBe(0)
  await page.getByText(legacy.name, { exact: true }).first().click({ button: 'right' })
  const legacyDownload = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /Download/ }).click()
  const legacyItem = await legacyDownload
  expect(legacyItem.suggestedFilename()).toBe(legacy.name)
  expect(await readFile((await legacyItem.path())!)).toEqual(legacy.buffer)
  const device = await page.context().newCDPSession(page)
  await device.send('WebAuthn.enable')
  await device.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      protocol: 'ctap2',
      ctap2Version: 'ctap2_1',
      transport: 'internal',
      hasResidentKey: true,
      hasUserVerification: true,
      hasPrf: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  })
  const pin = '62540791'
  const devicePIN = page.getByLabel('Device PIN (8–32 digits)', { exact: true })
  await key.setInputFiles(keyFile)
  await devicePIN.fill(pin)
  await page.getByLabel('Confirm device PIN').fill(pin)
  await page.getByRole('button', { name: 'Set PIN with passkey' }).click()
  await expect(page.getByText('Device PIN saved.', { exact: false })).toBeVisible()
  const review = page.getByRole('dialog', { name: 'Upload files' })
  await picker.setInputFiles(file)
  await expect(review.getByText(file.name, { exact: true })).toBeVisible()
  await review.getByRole('button', { name: 'Cancel' }).click()
  expect(writes).toBe(0)
  expect(
    (await (await api.request.get('/api/v1/documents')).json()).data.map(
      (d: { name: string }) => d.name,
    ),
  ).toEqual([legacy.name])
  const uploaded = page
    .context()
    .waitForEvent(
      'response',
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/documents',
    )
  await picker.setInputFiles(file)
  await review.getByRole('button', { name: 'Upload', exact: true }).click()
  const response = await uploaded
  expect(response.status()).toBe(201)
  const uploadHeaders = response.request().headers()
  expect(uploadHeaders['x-helvetly-user']).toBeTruthy()
  const wrongAccount = {
    'X-CSRF-Token': api.csrf,
    'X-Helvetly-Workspace': uploadHeaders['x-helvetly-workspace']!,
    'X-Helvetly-User': 'another-member',
  }
  expect(
    (
      await api.request.post('/api/v1/documents', {
        headers: wrongAccount,
        multipart: {
          file: {
            name: 'wrong-account.txt',
            mimeType: 'text/plain',
            buffer: Buffer.from('different account'),
          },
        },
      })
    ).status(),
  ).toBe(403)
  const scoped = { ...wrongAccount, 'X-Helvetly-User': uploadHeaders['x-helvetly-user']! }
  const invalid = await api.request.post('/api/v1/documents', {
    headers: scoped,
    multipart: {
      file: { name: 'plain.txt', mimeType: 'text/plain', buffer: Buffer.from('ordinary content') },
    },
  })
  expect(invalid.status()).toBe(400)
  expect(writes).toBe(1)
  const listing = await api.request.get('/api/v1/documents')
  await expect(listing).toBeOK()
  const records = (await listing.json()).data as { id: string; name: string }[]
  const entries = records.filter((entry) => /^[0-9a-f-]{36}\.[0-9a-f-]{36}\.json$/.test(entry.name))
  expect(entries).toHaveLength(1)
  const id = entries[0]!.id
  expect(
    (
      await api.request.get('/api/v1/documents/' + id + '/content', { headers: wrongAccount })
    ).status(),
  ).toBe(403)
  const stored = await api.request.get('/api/v1/documents/' + id + '/content')
  await expect(stored).toBeOK()
  const encoded = await stored.json()
  expect(Object.keys(encoded)).toEqual(['record', 'revision', 'envelope'])
  const ciphertext = Buffer.from(encoded.envelope, 'base64')
  expect(ciphertext.length).toBeGreaterThan(file.buffer.length)
  expect(ciphertext.includes(file.name)).toBe(false)
  expect(ciphertext.includes(file.buffer)).toBe(false)
  // Plaintext metadata updates cannot disclose the private filename.
  expect((await api.write('/documents/' + id, { name: 'renamed.json' }, 'PATCH')).status()).toBe(
    409,
  )
  const tagsPanel = page.locator('[data-slot=panel]').filter({
    has: page.getByRole('heading', { name: 'Tags', exact: true }),
  })
  await page.goto('/documents?file=' + id)
  await expect(tagsPanel).toBeVisible()
  await expect(tagsPanel.getByRole('button', { name: 'Edit' })).toHaveCount(0)
  const legacyID = records.find((entry) => entry.name === legacy.name)!.id
  const refusedCopy = await api.write('/documents/' + legacyID + '/copy')
  expect(refusedCopy.status()).toBe(409)
  expect((await refusedCopy.json()).error.code).toBe('private_upload_required')
  await page.goto('/documents?file=' + legacyID)
  await expect(tagsPanel.getByRole('button', { name: 'Edit' })).toBeVisible()
  let source = id
  await runSequentially([0, 1], async () => {
    const copied = await api.write('/documents/' + source + '/copy')
    expect(copied.status()).toBe(201)
    source = (await copied.json()).data.id
    const renamed = await api.write('/documents/' + source, { name: 'private-copy.json' }, 'PATCH')
    expect(renamed.status()).toBe(409)
  })
  await page.goto('/documents')
  await devicePIN.fill('99999999')
  await page.getByRole('button', { name: 'Unlock with PIN and passkey' }).click()
  await expect(page.getByRole('alert').filter({ hasText: 'Could not unlock' })).toBeVisible()
  await devicePIN.fill(pin)
  await page.getByRole('button', { name: 'Unlock with PIN and passkey' }).click()
  await expect(page.getByText('Private data unlocked on this page.')).toBeVisible()
  await page.getByText(entries[0]!.name, { exact: true }).first().click({ button: 'right' })
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: /Download/ }).click()
  const item = await download
  expect(item.suggestedFilename()).toBe(file.name)
  const stream = await item.createReadStream()
  const chunks: Buffer[] = []
  for await (const chunk of stream!) chunks.push(Buffer.from(chunk))
  expect(Buffer.concat(chunks)).toEqual(file.buffer)

  await page.getByRole('button', { name: 'Share ' + entries[0]!.name, exact: true }).click()
  const sharing = page.getByRole('dialog', { name: 'Share document' })
  await sharing.getByRole('radio', { name: 'Share by link' }).check()
  await sharing
    .getByRole('form', { name: 'Create link' })
    .getByLabel('Unlock file')
    .setInputFiles(keyFile)
  await sharing.getByRole('switch', { name: 'One-time download' }).click()
  const [issued] = await Promise.all([
    page.waitForResponse(
      (linkResponse) =>
        linkResponse.request().method() === 'POST' && linkResponse.url().endsWith('/share-links'),
    ),
    sharing.getByRole('button', { name: 'Create link' }).click(),
  ])
  expect(issued.status()).toBe(201)
  const link = sharing.getByRole('textbox', { name: 'Share by link' })
  await expect(link).toHaveValue(/#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)
  const address = new URL(await link.inputValue())
  const [token, secret] = address.hash.slice(1).split('.') as [string, string]
  expect(issued.request().postData()).not.toContain(secret)
  const recipient = await browser.newContext()
  try {
    const sharedPage = await recipient.newPage()
    await sharedPage.goto(address.href)
    const [sharedResponse, downloaded] = await Promise.all([
      sharedPage.waitForResponse((r) => r.url().endsWith('/public/document-share/download')),
      sharedPage.waitForEvent('download'),
      sharedPage.getByRole('button', { name: 'Download' }).click(),
    ])
    expect(sharedResponse.status()).toBe(200)
    expect(sharedResponse.request().postData()).toBe('token=' + token + '&private=1')
    expect(downloaded.suggestedFilename()).toBe(file.name)
    expect(await readFile((await downloaded.path())!)).toEqual(file.buffer)
  } finally {
    await recipient.close()
  }
  await page.keyboard.press('Escape')
  const plainUpload = (path: string) =>
    api.request.post('/api/v1/documents' + path, {
      headers: { 'X-CSRF-Token': api.csrf },
      multipart: { file },
    })
  expect((await plainUpload('')).status()).toBe(409)
  expect((await plainUpload('/staged')).status()).toBe(409)
  const created = await api.write('/workspaces', {
    name: 'Standard uploads',
    timezone: 'Europe/Zurich',
  })
  await expect(created).toBeOK()
  api.csrf = (await created.json()).csrf_token
  const standardWorkspace = (await (await api.request.get('/api/v1/session')).json()).workspace
  expect(standardWorkspace.id).not.toBe(scoped['X-Helvetly-Workspace'])
  expect(standardWorkspace.require_private_document_uploads).toBe(false)
  await api.settings()
  await api.finishOnboarding()
  const beforeSwitch = writes
  await Promise.all([page.waitForEvent('domcontentloaded'), picker.setInputFiles(file)])
  await expect(picker).toBeAttached()
  await expect(key).toHaveCount(0)
  expect(writes).toBe(beforeSwitch)
  await expect(await plainUpload('')).toBeOK()
})

for (const recipient of ['client', 'participant'])
  test(`a portal ${recipient} restores their keys and downloads the shared original in a fresh profile`, async ({
    api,
    browser,
    page: owner,
  }) => {
    test.skip(
      process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
      'Requires the experimental private records API',
    )
    await api.settings()
    await requirePrivateUploads(api)
    const client = await api.client()
    const email = 'recovery-' + randomBytes(8).toString('hex') + '@example.test'
    const participant = recipient === 'participant'
    const person = 'Portal participant'
    await api.save(
      '/clients/' + text(client.id),
      {
        email: participant ? 'office-' + email : email,
        is_company: participant,
        portal_enabled: true,
      },
      'PATCH',
    )
    if (participant)
      await api.save('/clients/' + text(client.id) + '/contacts', {
        name: person,
        email,
        roles: ['participant'],
        portal_enabled: true,
      })
    const path = await portalPath(api.request)
    const key = {
      name: 'unlock.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    }
    const original = {
      name: 'private-original.txt',
      mimeType: 'text/plain',
      buffer: randomBytes(1024),
    }
    const ownerKey = { ...key, buffer: randomBytes(32) }
    const secrets = [
      Buffer.from(original.name),
      original.buffer,
      ownerKey.buffer,
      key.buffer,
    ].flatMap((bytes) => [
      bytes,
      Buffer.from(bytes.toString('base64')),
      Buffer.from(bytes.toString('hex')),
    ])
    const leaked: string[] = []
    function checkRequest(request: Request) {
      const url = new URL(request.url())
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return
      const metadata = Buffer.from(decodeURI(url.href) + JSON.stringify(request.headers()))
      const body = request.postDataBuffer()
      if (secrets.some((secret) => metadata.includes(secret) || body?.includes(secret)))
        leaked.push(request.method())
    }
    owner.context().on('request', checkRequest)
    await owner.goto('/documents')
    await owner
      .getByLabel('Select your 32-byte unlock file for private uploads')
      .setInputFiles(ownerKey)
    const uploaded = owner.waitForResponse(
      (r) => r.request().method() === 'POST' && new URL(r.url()).pathname === '/api/v1/documents',
    )
    await owner.locator('input[type=file][multiple]').first().setInputFiles(original)
    await owner
      .getByRole('dialog', { name: 'Upload files' })
      .getByRole('button', { name: 'Upload', exact: true })
      .click()
    const response = await uploaded
    expect(response.status()).toBe(201)
    const listing = await api.request.get('/api/v1/documents')
    await expect(listing).toBeOK()
    const [document] = (await listing.json()).data as { id: string; name: string }[]
    expect(document).toBeDefined()
    let sender = ''
    let fingerprint = ''
    let backup: Buffer | undefined
    let cookies: Awaited<ReturnType<BrowserContext['cookies']>> = []
    const openPortal = async (restore: boolean) => {
      const context = await browser.newContext({
        baseURL: portalURL,
        storageState: { cookies, origins: [] },
      })
      context.on('request', checkRequest)
      try {
        const page = restore ? await context.newPage() : await signInToPortal(context, path, email)
        cookies = await context.cookies()
        await page.goto(path + 'documents')
        const card = page
          .locator('details')
          .filter({ has: page.locator('summary', { hasText: /^Encrypted key backup$/ }) })
        await card.locator('summary').click()
        await card.getByLabel('Select your 32-byte unlock file').setInputFiles(key)
        if (restore) {
          await card.getByLabel('Encrypted key backup', { exact: true }).setInputFiles({
            name: 'portal.backup',
            mimeType: 'application/octet-stream',
            buffer: backup!,
          })
          await card.getByRole('button', { name: 'Restore' }).click()
          await expect(card.getByRole('status')).toHaveText('Done')
        }
        const identity = page
          .locator('details')
          .filter({ has: page.locator('summary', { hasText: /^Recipient public key$/ }) })
        await identity.locator('summary').click()
        await identity.getByLabel('Select your 32-byte unlock file').setInputFiles(key)
        await expect(identity.locator('code')).toHaveText(/^[0-9a-f]{64}$/)
        if (restore) {
          await expect(identity.locator('code')).toHaveText(fingerprint)
          const decrypt = page
            .locator('details')
            .filter({ has: page.locator('summary', { hasText: /^Decrypt file$/ }) })
          await decrypt.locator('summary').click()
          await decrypt.getByLabel('Select your 32-byte unlock file').setInputFiles(key)
          await decrypt.getByLabel(/Sender fingerprint confirmed/).fill(sender)
          const downloading = page.waitForEvent('download')
          await decrypt.getByRole('button', { name: 'Download' }).click()
          const downloaded = await downloading
          expect(downloaded.suggestedFilename()).toBe(original.name)
          expect(await readFile((await downloaded.path())!)).toEqual(original.buffer)
          const stop = owner.getByRole('button', {
            name: 'Stop sharing with ' + (participant ? person + ' · ' : '') + text(client.name),
          })
          await stop.click()
          await expect(stop).toHaveCount(0)
          const downloadPath = path + 'api/v1/public/portal/documents/' + document!.id + '/download'
          await Promise.all(
            ['?private_grant=1', '?private_content=1', ''].map(async (query) => {
              expect(
                (await context.request.get(downloadPath + query, { maxRedirects: 0 })).status(),
              ).toBe(404)
            }),
          )
          await decrypt.getByRole('button', { name: 'Download' }).click()
          await expect(decrypt.getByRole('alert')).toBeVisible()
          await page.reload()
          await expect(page.getByRole('heading', { name: 'Documents', exact: true })).toBeVisible()
          await expect(decrypt).toHaveCount(0)
        } else {
          fingerprint = await identity.locator('code').innerText()
          await owner.getByText(document!.name, { exact: true }).first().click({ button: 'right' })
          await owner.getByRole('menuitem', { name: /Share/ }).click()
          const dialog = owner.getByRole('dialog')
          const share = dialog
            .locator('form')
            .filter({ has: owner.getByRole('button', { name: /^Client/ }) })
          await share.getByRole('button', { name: /^Client/ }).click()
          await owner.getByRole('option', { name: new RegExp(text(client.name)) }).click()
          if (participant) {
            await share.getByRole('button', { name: /^Participant/ }).click()
            await owner.getByRole('option', { name: person }).click()
          }
          await share
            .getByLabel('Select your 32-byte unlock file for private uploads')
            .setInputFiles(ownerKey)
          await share
            .getByLabel('Recipient public key')
            .fill(await identity.getByRole('textbox').inputValue())
          await share.getByLabel(/Recipient fingerprint/).fill(fingerprint)
          await share.getByRole('button', { name: 'Share', exact: true }).click()
          await expect(dialog.locator('code')).toHaveText(/^[0-9a-f]{64}$/)
          sender = await dialog.locator('code').innerText()

          const downloading = page.waitForEvent('download')
          await card.getByRole('button', { name: 'Download' }).click()
          backup = await readFile((await (await downloading).path())!)
        }
      } finally {
        await context.close()
      }
    }
    await openPortal(false)
    await openPortal(true)
    expect(leaked).toEqual([])
  })

test('a public private folder link decrypts its granted revision in a fresh browser', async ({
  api,
  browser,
  page,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private Documents build',
  )
  await api.settings()
  await requirePrivateUploads(api)
  const { id: folderId } = await api.save('/documents/folders', { name: 'Private handover' })
  const original = {
    name: 'handover.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('%PDF-1.4\nprivate folder handover\n%%EOF'),
  }
  const unlock = randomBytes(32)
  await page.goto('/documents?folder=' + folderId)
  await page.getByLabel('Select your 32-byte unlock file for private uploads').setInputFiles({
    name: 'unlock.key',
    mimeType: 'application/octet-stream',
    buffer: unlock,
  })
  const [uploaded] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        new URL(response.url()).pathname === '/api/v1/documents',
    ),
    (async () => {
      await page.locator('input[type=file][multiple]').first().setInputFiles(original)
      await page
        .getByRole('dialog', { name: 'Upload files' })
        .getByRole('button', { name: 'Upload', exact: true })
        .click()
    })(),
  ])
  expect(uploaded.status()).toBe(201)
  await page.goto('/documents')
  await page.getByText('Private handover', { exact: true }).first().click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Share…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Share folder' })
  await dialog.getByRole('radio', { name: 'Share by link' }).check()
  await dialog.getByRole('checkbox', { name: 'Share encrypted files only' }).check()
  await dialog.getByLabel('Unlock file').setInputFiles({
    name: 'unlock.key',
    mimeType: 'application/octet-stream',
    buffer: unlock,
  })
  await expect(dialog.getByRole('button', { name: 'Create link' })).toBeDisabled()
  await dialog.getByRole('button', { name: 'Review files' }).click()
  await expect(dialog.getByRole('list', { name: 'Files to share' })).toContainText(original.name)
  const [created] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/share-links'),
    ),
    dialog.getByRole('button', { name: 'Create link' }).click(),
  ])
  expect(created.status()).toBe(201)
  const link = dialog.getByRole('textbox', { name: 'Share by link' })
  await expect(link).toHaveValue(/\/share\/folder#[A-Za-z0-9_-]{43}\.[A-Za-z0-9_-]{43}$/)
  const address = new URL(await link.inputValue())
  const [token, secret] = address.hash.slice(1).split('.')
  expect(created.request().postData()).not.toContain(secret)
  expect(created.request().postData()).not.toContain(original.name)
  expect(secret).toHaveLength(43)
  const guest = await browser.newContext({ baseURL })
  try {
    const recipient = await guest.newPage()
    await recipient.goto(address.href)
    const [download, response] = await Promise.all([
      recipient.waitForEvent('download'),
      recipient.waitForResponse((r) => r.url().endsWith('/public/folder-share/download')),
      recipient.getByRole('button', { name: /^Download/ }).click(),
    ])
    expect(response.status()).toBe(200)
    expect(new URLSearchParams(response.request().postData() ?? '').get('token')).toBe(token)
    expect(response.request().postData()).not.toContain(secret)
    expect(download.suggestedFilename()).toBe(original.name)
    expect(await readFile((await download.path())!)).toEqual(original.buffer)
  } finally {
    await guest.close()
  }
})

for (const sender of ['client', 'participant']) {
  test(`a portal ${sender} sends an encrypted file to a verified workspace member`, async ({
    api,
    browser,
    page: owner,
  }) => {
    test.skip(process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1', 'Requires private records API')
    await api.settings()
    await requirePrivateUploads(api)
    const client = await api.client()
    const email = 'upload-' + randomBytes(8).toString('hex') + '@example.test'
    await api.save(
      '/clients/' + text(client.id),
      {
        email: sender === 'participant' ? 'office-' + email : email,
        is_company: sender === 'participant',
        portal_enabled: true,
      },
      'PATCH',
    )
    if (sender === 'participant')
      await api.save('/clients/' + text(client.id) + '/contacts', {
        name: 'Portal sender',
        email,
        roles: ['participant'],
        portal_enabled: true,
      })

    const ownerKey = {
      name: 'recipient.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    }
    const senderKey = { ...ownerKey, name: 'sender.key', buffer: randomBytes(32) }
    const original = { name: 'tax-return.txt', mimeType: 'text/plain', buffer: randomBytes(1024) }
    await owner.goto('/documents')
    const identity = owner.locator('details').filter({
      has: owner.locator('summary', { hasText: /^Recipient public key$/ }),
    })
    await identity.locator('summary').click()
    await identity.locator('input[type=file]').setInputFiles(ownerKey)
    const identityInputs = identity.locator('input[readonly]')
    await expect(identityInputs).toHaveCount(2)

    const path = await portalPath(api.request)
    const context = await browser.newContext({ baseURL: portalURL })
    try {
      const page = await signInToPortal(context, path, email)
      await page.goto(path + 'documents')
      const upload = page.locator('details').filter({
        has: page.locator('summary', { hasText: /^Send encrypted file$/ }),
      })
      await upload.locator('summary').click()
      const recipientCard = await identityInputs.nth(0).inputValue()
      await upload.getByLabel('Workspace recipient card').fill(recipientCard)
      const pin = upload.getByLabel(/Recipient fingerprint confirmed/)
      await pin.fill('0'.repeat(64))
      await upload.getByLabel('Select your 32-byte unlock file').setInputFiles(senderKey)
      await upload.getByLabel('Documents', { exact: true }).setInputFiles(original)
      const requests: Request[] = []
      page.on('request', (request) => {
        if (request.url().endsWith('/documents/private-upload')) requests.push(request)
      })
      const send = upload.getByRole('button', { name: 'Send encrypted file' })
      await send.click()
      await expect(upload.getByRole('alert')).toBeVisible()
      expect(requests).toHaveLength(0)

      await pin.fill(await identityInputs.nth(1).inputValue())
      const sent = page.waitForResponse((res) => res.url().endsWith('/documents/private-upload'))
      await send.click()
      const response = await sent
      expect(response.status()).toBe(201)
      expect(requests).toHaveLength(1)
      await expect(upload.locator('code')).toHaveText(/^[0-9a-f]{64}$/)
      const listing = await api.request.get('/api/v1/documents')
      await expect(listing).toBeOK()
      const files: { id: string; name: string }[] = (await listing.json()).data
      expect(files).toHaveLength(1)
      const [stored] = files
      expect(stored!.name).not.toBe(original.name)
      const document = stored!.id
      const { workspace, member } = JSON.parse(recipientCard)
      const content = await api.request.get('/api/v1/documents/' + document + '/content', {
        headers: { 'X-Helvetly-Workspace': workspace, 'X-Helvetly-User': member },
      })
      await expect(content).toBeOK()
      const body = await content.body()
      for (const bytes of [original.buffer, ownerKey.buffer, senderKey.buffer]) {
        expect(body.includes(bytes)).toBe(false)
        expect(body.includes(bytes.toString('base64'))).toBe(false)
      }
      expect(body.includes(original.name)).toBe(false)
      expect(body.includes(original.mimeType)).toBe(false)
      const portalRead = await context.request.get(
        path + 'api/v1/public/portal/documents/' + document + '/download?private_content=1',
      )
      expect(portalRead.status()).toBe(404)

      await owner.goto('/clients?id=' + client.id)
      await owner.getByRole('tab', { name: /^Files/ }).click()
      await owner.getByRole('button', { name: 'Share ' + stored!.name, exact: true }).click()
      const receive = owner
        .getByRole('dialog')
        .locator('details')
        .filter({
          has: owner.locator('summary', { hasText: /^Member$/ }),
        })
      await receive.locator('summary').first().click()
      const senderPin = receive.locator('[name=fingerprint]')
      await senderPin.fill('0'.repeat(64))
      await receive.locator('[name=key]').setInputFiles(ownerKey)
      const download = receive.getByRole('button', { name: 'Download' })
      await download.click()
      await expect(receive.getByRole('alert')).toBeVisible()
      await senderPin.fill(await upload.locator('code').innerText())
      const received = owner.waitForEvent('download')
      await download.click()
      const file = await received
      expect(file.suggestedFilename()).toBe(original.name)
      expect(await readFile((await file.path())!)).toEqual(original.buffer)
    } finally {
      await context.close()
    }
  })
}
