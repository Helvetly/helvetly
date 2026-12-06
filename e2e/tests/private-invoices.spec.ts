import { createHash, randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'

import type { Request } from '@playwright/test'

import { runSequentially, expect, join, test, today } from './fixtures'

test('device PIN opens the private invoice directory and saves a draft', async ({ api, page }) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const authenticator = await page.context().newCDPSession(page)
  await authenticator.send('WebAuthn.enable')
  await authenticator.send('WebAuthn.addVirtualAuthenticator', {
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
  const wrongPin = '99999999'
  const key = randomBytes(32)
  const buyer = 'PIN buyer ' + randomBytes(8).toString('hex')
  const description = 'PIN service ' + randomBytes(8).toString('hex')
  const secrets = [
    key,
    Buffer.from(pin),
    Buffer.from(wrongPin),
    Buffer.from(buyer),
    Buffer.from(description),
  ]
  const exposed: string[] = []
  page.on('request', (request) => {
    const body = request.postDataBuffer()
    if (body && secrets.some((value) => body.includes(value)))
      exposed.push(new URL(request.url()).pathname)
  })

  await page.goto('/documents')
  const policy = { name: 'Require encrypted document uploads' }
  await page.getByRole('button', policy).click()
  await page.getByRole('dialog').getByRole('button', policy).click()
  await page.getByLabel(/32-byte unlock file/).setInputFiles({
    name: 'local.key',
    mimeType: 'application/octet-stream',
    buffer: key,
  })
  const devicePin = page.getByLabel('Device PIN (8–32 digits)', { exact: true })
  await devicePin.fill(pin)
  await page.getByLabel('Confirm device PIN').fill(pin)
  await page.getByRole('button', { name: 'Set PIN with passkey' }).click()
  await expect(page.getByText('Device PIN saved.', { exact: false })).toBeVisible()

  await page.goto('/invoices/snapshot/')
  await expect(devicePin).toBeVisible()
  const unlock = page.getByRole('button', { name: 'Unlock with PIN and passkey' })
  const open = page.getByRole('button', { name: 'Open', exact: true })
  await page.getByText('New invoice', { exact: true }).click()
  await devicePin.fill(wrongPin)
  await unlock.click()
  await expect(
    page.getByText('Could not unlock or set up this device.', { exact: false }),
  ).toBeVisible()
  await expect(page.locator('input[name=key]')).toHaveAttribute('required', '')
  await expect(open).toHaveCount(0)

  await devicePin.fill(pin)
  await unlock.click()
  await expect(page.locator('input[name=key]')).not.toHaveAttribute('required', '')
  await expect(page.locator('input[name=key]')).toHaveValue('')
  await page.getByRole('group', { name: 'Bill to' }).getByLabel('Name', { exact: true }).fill(buyer)
  await page.getByLabel('Description', { exact: true }).fill(description)
  await page.getByLabel('Unit price', { exact: true }).fill('100')
  await page.getByRole('button', { name: 'Save draft', exact: true }).click()
  await expect(page).toHaveURL(/\/invoices\/snapshot\/?#.+/)

  const record = new URL(page.url()).hash.slice(1)
  await page.goto('/invoices/snapshot/')
  await page.reload()
  await expect(devicePin).toBeVisible()
  await expect(open).toHaveCount(0)
  await devicePin.fill(pin)
  await unlock.click()
  await open.click()
  await page.getByRole('combobox', { name: 'Invoices', exact: true }).selectOption(record)
  await open.click()
  await expect(page.getByText(buyer, { exact: true })).toBeVisible()
  await expect(page.getByText(description, { exact: true })).toBeVisible()
  expect(exposed).toEqual([])
})

test('create and unlock a private invoice without sending clear invoice requests or buyer details', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private workspace build',
  )
  await api.settings()
  const buyer = 'Private buyer ' + randomBytes(8).toString('hex')
  const description = 'Private service ' + randomBytes(8).toString('hex')
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const leaks: string[] = []
  const readerKey = { ...key, buffer: randomBytes(32) }
  const origin = new URL(baseURL!).origin
  function checkRequest(request: Request) {
    const url = new URL(request.url())
    const body = request.postDataBuffer()
    const headers = JSON.stringify(request.headers())
    if (
      (['http:', 'https:'].includes(url.protocol) && url.origin !== origin) ||
      /^\/api\/v1\/invoices(?:\/|$)/.test(url.pathname) ||
      [key.buffer, readerKey.buffer].some((secret) => body?.includes(secret)) ||
      [buyer, description].some(
        (text) =>
          decodeURI(url.href).includes(text) ||
          headers.includes(text) ||
          body?.includes(Buffer.from(text)),
      )
    ) {
      leaks.push(url.origin + url.pathname)
    }
  }
  page.context().on('request', checkRequest)
  await page.goto('/account/')
  await page.getByRole('link', { name: 'Private invoices', exact: true }).click()
  await page.getByText('New invoice', { exact: true }).click()
  await page.getByRole('group', { name: 'Bill to' }).getByLabel('Name', { exact: true }).fill(buyer)
  await page.getByLabel('Description', { exact: true }).fill(description)
  await page.getByLabel('Quantity', { exact: true }).fill('10')
  await page.getByLabel('Unit price', { exact: true }).fill('100')
  await page.getByLabel('VAT rate', { exact: true }).fill('8.1')
  await page.getByLabel(/Select your unlock file to create/).setInputFiles(key)
  const writeResponse = page
    .context()
    .waitForEvent(
      'response',
      (response) =>
        response.request().method() === 'PUT' &&
        new URL(response.url()).pathname.endsWith('/invoice-draft'),
    )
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
  const invoice = JSON.parse((await page.locator('pre').textContent()) ?? '')
  expect(invoice.vat_total).toBe('81.00')
  expect(invoice.total).toBe('1081.00')
  const backupCard = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^Encrypted key backup$/ }) })
  await backupCard.locator('summary').click()
  await backupCard.getByLabel('Unlock file').setInputFiles(key)
  const downloading = page.waitForEvent('download')
  await backupCard.getByRole('button', { name: 'Download' }).click()
  const backup = await downloading
  const backupBytes = await readFile((await backup.path())!)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    fresh.on('request', checkRequest)
    const restored = await fresh.newPage()
    await restored.goto('/invoices/snapshot/')
    const card = restored
      .locator('details')
      .filter({ has: restored.locator('summary', { hasText: /^Encrypted key backup$/ }) })
    await card.locator('summary').click()
    await card.getByLabel('Unlock file').setInputFiles(readerKey)
    await card.getByLabel('Encrypted key backup', { exact: true }).setInputFiles({
      name: backup.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: backupBytes,
    })
    await card.getByRole('button', { name: 'Restore' }).click()
    await expect(card.getByRole('status')).toHaveText('Key backup operation failed.')
    await expect(restored.getByText(buyer, { exact: true })).toHaveCount(0)
    await card.getByLabel('Unlock file').setInputFiles(key)
    await card.getByRole('button', { name: 'Restore' }).click()
    await expect(card.getByRole('status')).toHaveText('Draft revisions verified: 1.')
    await restored.goto('/invoices/snapshot/#' + recordId)
    await restored.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
    await expect(restored.getByText(buyer, { exact: true })).toBeVisible()
    await expect(restored.getByText(description, { exact: true })).toBeVisible()
  } finally {
    await fresh.close()
  }
  const member = await join(api, browser, baseURL, 'Private invoice reader')
  try {
    member.context.on('request', checkRequest)
    const reader = member.page
    await reader.goto('/invoices/snapshot/')
    const recipient = reader
      .locator('details')
      .filter({ has: reader.locator('summary', { hasText: 'Recipient public key' }) })
    await recipient.locator('summary').click()
    await recipient.getByLabel('Unlock file', { exact: true }).setInputFiles(readerKey)
    const publicKey = recipient.getByLabel('Recipient public key', { exact: true })
    await expect(publicKey).toBeVisible()
    const share = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: /^Share$/ }) })
    await share.locator('summary').click()
    await share.getByLabel('Recipient public key').fill(await publicKey.inputValue())
    await share.getByLabel(/Recipient fingerprint/).fill('0'.repeat(64))
    await share.getByLabel('Unlock file').setInputFiles(key)
    let grants = 0
    page.context().on('request', (r) => {
      if (r.method() === 'PUT' && r.url().includes('/invoice-grants/')) grants++
    })
    await share.getByRole('button', { name: 'Share' }).click()
    await expect(share.getByRole('alert')).toBeVisible()
    expect(grants).toBe(0)
    await share
      .getByLabel(/Recipient fingerprint/)
      .fill(
        await recipient
          .getByLabel('Confirm this fingerprint with the sender through a separate channel.')
          .inputValue(),
      )
    await share.getByRole('button', { name: 'Share' }).click()
    await expect(share.getByLabel('Shared invoice link', { exact: true })).toBeVisible()
    await reader.goto(await share.getByLabel('Shared invoice link', { exact: true }).inputValue())
    await reader.getByLabel(/Sender fingerprint confirmed/).fill('0'.repeat(64))
    await reader.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(readerKey)
    await expect(reader.getByRole('alert')).toBeVisible()
    await expect(reader.getByText(buyer, { exact: true })).toHaveCount(0)
    await reader
      .getByLabel(/Sender fingerprint confirmed/)
      .fill(await share.getByLabel(/Give this fingerprint/).inputValue())
    await reader.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(readerKey)
    await expect(reader.getByText(description, { exact: true })).toBeVisible()
    await expect(reader.getByText(buyer, { exact: true })).toBeVisible()
    expect(grants).toBe(1)
    await share.getByRole('button', { name: 'Revoke', exact: true }).click()
    await expect(share.getByRole('status')).toHaveText('Access to this revision has been revoked.')
    await reader.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(readerKey)
    await expect(reader.getByRole('alert')).toBeVisible()
    await expect(reader.getByText(buyer, { exact: true })).toHaveCount(0)
  } finally {
    await member.context.close()
  }
  let extraWrites = 0
  page.context().on('request', (request) => {
    if (request.method() === 'PUT' && new URL(request.url()).pathname.endsWith('/invoice-draft'))
      extraWrites++
  })
  await page.getByText('New invoice', { exact: true }).click()
  await page.getByLabel('Description', { exact: true }).fill('Second draft')
  await page.getByLabel('Unit price', { exact: true }).fill('99')
  await page
    .getByLabel(/Select your unlock file to create/)
    .setInputFiles({ ...key, buffer: randomBytes(32) })
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(
    page
      .locator('form')
      .filter({ has: page.getByRole('button', { name: 'Save draft' }) })
      .getByRole('alert'),
  ).toBeVisible()
  expect(extraWrites).toBe(0)
  await page.getByLabel(/Select your unlock file to create/).setInputFiles(key)
  await page.getByRole('button', { name: 'Save draft' }).click()
  await expect(page).not.toHaveURL(new RegExp(recordId + '$'))
  expect(extraWrites).toBe(1)
  expect(leaks).toEqual([])
})

test('workspace invoice permissions control the private navigation and creation form', async ({
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires the private workspace build',
  )
  const member = await join(api, browser, baseURL, 'Invoice collaborator')
  try {
    const { page } = member
    const navigation = page.getByRole('link', { name: 'Private invoices', exact: true })
    const creation = page.getByText('New invoice', { exact: true })
    async function setScope(scope: string) {
      await expect(
        await api.write('/members/' + member.id, { role: 'member', scopes: [scope] }, 'PATCH'),
      ).toBeOK()
      await page.goto('/account/')
      await expect(page.getByRole('link', { name: 'Private invoices', exact: true })).toHaveCount(
        scope === 'read:expenses' ? 0 : 1,
      )
    }
    await setScope('read:invoices')
    await navigation.click()
    await expect(page.getByLabel('Open encrypted snapshot', { exact: true })).toBeVisible()
    await expect(creation).toHaveCount(0)
    const recipient = page
      .locator('details')
      .filter({ has: page.locator('summary', { hasText: 'Recipient public key' }) })
    await recipient.locator('summary').click()
    await recipient.getByLabel('Unlock file', { exact: true }).setInputFiles({
      name: 'member.key',
      mimeType: 'application/octet-stream',
      buffer: randomBytes(32),
    })
    const encoded = recipient.getByLabel('Recipient public key', { exact: true })
    await expect(encoded).toBeVisible()
    const identity = JSON.parse(await encoded.inputValue())
    expect(identity.member).toBe(member.id)
    const key = Buffer.from(identity.publicKey, 'base64')
    await expect(
      recipient.getByLabel('Confirm this fingerprint with the sender through a separate channel.'),
    ).toHaveValue(createHash('sha256').update(key).digest('hex'))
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

test('retrying a copied draft after lost acknowledgements keeps its original private revision', async ({
  page,
  api,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const draft = await api.draft(await api.client())
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const pattern = '**/api/v1/private-records/**'
  const addresses: string[] = []
  await page.context().route(pattern, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    addresses.push(route.request().url())
    await route.abort('internetdisconnected')
  })
  await page.goto('/invoices?id=' + draft.id)
  const picker = page.getByLabel(/Select your unlock file to create or verify/)
  await picker.setInputFiles(key)
  await expect(page.getByText('Could not create or verify the encrypted snapshot.')).toBeVisible()
  expect(addresses).toHaveLength(2)
  await page.context().unroute(pattern)
  page.context().on('request', (r) => {
    if (r.method() === 'PUT' && r.url().includes('/private-records/')) addresses.push(r.url())
  })
  await page.reload()
  await picker.setInputFiles(key)
  await expect(page.getByText('Encrypted snapshot verified.')).toBeVisible()
  expect(addresses).toHaveLength(3)
  expect(new Set(addresses).size).toBe(1)
  const session = await (await api.request.get('/api/v1/session')).json()
  const pointer = JSON.stringify([
    'helvetly.private-draft-copy',
    session.workspace.id,
    session.user.id,
    draft.id,
  ])
  const [record, revision] = new URL(addresses[0]!).pathname.split('/').slice(-2)
  await page.evaluate(([requestKey, value]) => localStorage.setItem(requestKey, value), [
    pointer,
    JSON.stringify({ workspace: session.workspace.id, record, revision }),
  ] as const)
  await picker.setInputFiles(key)
  await expect
    .poll(() => page.evaluate((requestKey) => localStorage.getItem(requestKey), pointer))
    .toBeNull()
  expect(addresses).toHaveLength(3)
  await page.getByRole('link', { name: 'Open encrypted snapshot' }).click()
  const backupCard = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: /^Encrypted key backup$/ }) })
  await backupCard.locator('summary').click()
  await backupCard.getByLabel('Unlock file').setInputFiles(key)
  const download = page.waitForEvent('download')
  await backupCard.getByRole('button', { name: 'Download' }).click()
  const backup = await download
  const backupBytes = await readFile((await backup.path())!)
  const backupFile = { ...key, name: backup.suggestedFilename(), buffer: backupBytes }
  await page.goto('/invoices?id=' + draft.id)
  const recoveryInput = page.getByLabel('Encrypted key backup to verify (optional)')
  const recoveryStatus = page.getByRole('dialog', { name: 'Draft invoice' }).getByRole('status')
  const corrupted = Buffer.from(backupBytes)
  corrupted[corrupted.length - 1] = corrupted.readUInt8(corrupted.length - 1) ^ 1
  await recoveryInput.setInputFiles({ ...backupFile, buffer: corrupted })
  await picker.setInputFiles(key)
  await expect(recoveryStatus).toHaveText('Could not create or verify the encrypted snapshot.')
  await recoveryInput.setInputFiles(backupFile)
  await picker.setInputFiles(key)
  await expect(recoveryStatus).toHaveText('Encrypted snapshot and recovery backup verified.')
  await page.getByRole('button', { name: 'Finish private migration' }).click()
  await api.save('/invoices/' + draft.id, { reference: 'Edited after private copy' }, 'PATCH')
  await page.getByRole('button', { name: 'Delete the original draft' }).click()
  await expect(recoveryStatus).toHaveText(
    'Could not confirm migration. Check the original draft and encrypted snapshot before trying again.',
  )
  expect((await api.request.get('/api/v1/invoices/' + draft.id)).status()).toBe(200)
  await picker.setInputFiles(key)
  await expect(recoveryStatus).toHaveText('Could not create or verify the encrypted snapshot.')
  expect(addresses).toHaveLength(3)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    const restored = await fresh.newPage()
    await restored.goto('/invoices/snapshot/')
    const card = restored
      .locator('details')
      .filter({ has: restored.locator('summary', { hasText: /^Encrypted key backup$/ }) })
    await card.locator('summary').click()
    await card.getByLabel('Unlock file').setInputFiles(key)
    await card.getByLabel('Encrypted key backup', { exact: true }).setInputFiles({
      name: backup.suggestedFilename(),
      mimeType: 'application/octet-stream',
      buffer: backupBytes,
    })
    await card.getByRole('button', { name: 'Restore' }).click()
    await expect(card.getByRole('status')).toHaveText('Draft revisions verified: 1.')
    await restored.goto('/invoices/snapshot/#' + draft.id)
    await restored.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
    await restored
      .locator('summary')
      .filter({ hasText: /^Details$/ })
      .click()
    await expect(restored.locator('pre')).toBeVisible()
    expect(JSON.parse(await restored.locator('pre').innerText()).id).toBe(draft.id)
  } finally {
    await fresh.close()
  }
})

test('finish private draft migration after recovery verification and explicit confirmation', async ({
  api,
  page,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const draft = await api.draft(await api.client())
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  const legacyPath = '/api/v1/invoices/' + draft.id
  await page.goto('/invoices?id=' + draft.id)
  const unlock = page.getByLabel(/Select your unlock file/)
  await unlock.setInputFiles(key)
  await expect(page.getByText('Encrypted snapshot verified.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Finish private migration' })).toHaveCount(0)
  await page.getByRole('link', { name: 'Open encrypted snapshot' }).click()
  const backupCard = (profile: typeof page) =>
    profile.locator('details').filter({
      has: profile.locator('summary', { hasText: /^Encrypted key backup$/ }),
    })
  const card = backupCard(page)
  await card.locator('summary').click()
  await card.getByLabel('Unlock file').setInputFiles(key)
  const downloading = page.waitForEvent('download')
  await card.getByRole('button', { name: 'Download' }).click()
  const downloaded = await downloading
  const backup = {
    ...key,
    name: downloaded.suggestedFilename(),
    buffer: await readFile((await downloaded.path())!),
  }
  await page.goto('/invoices?id=' + draft.id)
  await page.getByLabel('Encrypted key backup to verify (optional)').setInputFiles(backup)
  await unlock.setInputFiles(key)
  const finish = page.getByRole('button', { name: 'Finish private migration' })
  await finish.click()
  await page.getByRole('button', { name: 'Keep it' }).click()
  expect((await api.request.get(legacyPath)).status()).toBe(200)
  await finish.click()
  let firstSubmission: string | null = null
  await page.route(
    '**/private-migration',
    async (route) => {
      firstSubmission = route.request().postData()
      const response = await route.fetch()
      expect(response.status()).toBe(204)
      await route.abort('internetdisconnected')
    },
    { times: 1 },
  )
  const migration = page.waitForResponse((response) =>
    response.url().endsWith('/private-migration'),
  )
  await page.getByRole('button', { name: 'Delete the original draft' }).click()
  const response = await migration
  expect(response.status()).toBe(204)
  expect(firstSubmission).not.toBeNull()
  expect(response.request().postData()).toBe(firstSubmission)
  expect(Object.keys(response.request().postDataJSON()).toSorted()).toEqual([
    'digest',
    'record',
    'revision',
  ])
  await expect(page).toHaveURL(/\/invoices\/snapshot\/?#/)
  expect((await api.request.get(legacyPath)).status()).toBe(404)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    const restored = await fresh.newPage()
    await restored.goto('/invoices/snapshot/#' + draft.id)
    const restore = backupCard(restored)
    await restore.locator('summary').click()
    await restore.getByLabel('Unlock file').setInputFiles(key)
    await restore.getByLabel('Encrypted key backup', { exact: true }).setInputFiles(backup)
    await restore.getByRole('button', { name: 'Restore' }).click()
    await expect(restore.getByRole('status')).toHaveText('Draft revisions verified: 1.')
    await restored.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
    await restored
      .locator('summary')
      .filter({ hasText: /^Details$/ })
      .click()
    await expect(restored.locator('pre')).toBeVisible()
    expect(JSON.parse(await restored.locator('pre').innerText()).id).toBe(draft.id)
  } finally {
    await fresh.close()
  }
})

test('opening a private copy of an issued invoice recovers its original PDF', async ({
  api,
  page,
  browser,
  baseURL,
}) => {
  test.skip(
    process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
    'Requires private workspace build',
  )
  await api.settings()
  const draft = await api.draft(await api.client())
  const issued = await api.save('/invoices/' + draft.id + '/issue')
  const path = '/invoices/' + draft.id
  await api.save(path + '/mark-paid')
  const credit = await api.save(path + '/credit-note', {
    reason: 'Partial refund',
    lines: [
      { description: 'One hour returned', quantity: '1', unit_price: '100', vat_rate: '8.1' },
    ],
  })
  await api.save('/invoices/' + credit.id + '/issue')
  await api.save(path + '/refunds', {
    amount: '108.10',
    refunded_on: today(),
    method: 'bank_transfer',
  })
  const invoice = await api.read(path)
  const attachments: { name: string; mimeType: string; buffer: Buffer }[] = []
  await runSequentially(['payments', 'refunds'], async (kind) => {
    const [movement] = invoice[kind] as { id: string }[]
    const file = {
      name: kind + '.pdf',
      mimeType: 'application/pdf',
      buffer: Buffer.from('%PDF-1.4\n' + kind + '\n%%EOF\n'),
    }
    await expect(
      await api.request.post('/api/v1' + path + '/' + kind + '/' + movement!.id + '/documents', {
        headers: { 'X-CSRF-Token': api.csrf },
        multipart: { file },
      }),
    ).toBeOK()
    attachments.push(file)
  })
  const pdf = await api.request.get('/api/v1/invoices/' + draft.id + '/pdf')
  await expect(pdf).toBeOK()
  const key = { name: 'unlock.key', mimeType: 'application/octet-stream', buffer: randomBytes(32) }
  await page.goto('/invoices?id=' + draft.id)
  const copy = page.getByLabel('Copy issued invoice and original to a private snapshot')
  const writes = new Set<string>()
  const revisionPath = '**/api/v1/private-records/**'
  const expectedCount = Math.ceil((await pdf.body()).length / (512 * 1024)) + attachments.length + 1
  let lostAddress = ''
  await page.context().route(revisionPath, async (route) => {
    if (route.request().method() !== 'PUT') return route.continue()
    const response = await route.fetch()
    expect(response.ok()).toBe(true)
    writes.add(route.request().url())
    if (writes.size === expectedCount) {
      lostAddress = route.request().url()
      return route.abort('internetdisconnected')
    }
    await route.fulfill({ response })
  })
  await copy.setInputFiles(key)
  await expect(copy.locator('..').locator('..').getByRole('alert')).toBeVisible()
  expect(lostAddress).not.toBe('')
  await page.context().unroute(revisionPath)
  await copy.setInputFiles(key)
  const link = copy.locator('..').locator('..').getByRole('link', { name: 'Open' })
  await expect(link).toBeVisible()
  const restored = new URLSearchParams(
    new URL((await link.getAttribute('href'))!, page.url()).hash.slice(1),
  )
  expect(lostAddress.endsWith('/' + restored.get('record') + '/' + restored.get('revision'))).toBe(
    true,
  )
  const listing = await api.request.get(
    lostAddress.split('/').slice(0, -2).join('/') + '?resource=invoices',
  )
  await expect(listing).toBeOK()
  expect((await listing.json()).data).toHaveLength(expectedCount)
  const sourceReads: string[] = []
  await page.context().route('**/api/v1/invoices/' + draft.id + '**', async (route) => {
    sourceReads.push(route.request().url())
    await route.abort()
  })
  await page.context().route('**/api/v1/documents/*/content**', async (route) => {
    sourceReads.push(route.request().url())
    await route.abort()
  })
  await link.click()
  await page
    .locator('label')
    .filter({ hasText: /^Unlock file$/ })
    .locator('input:visible')
    .setInputFiles(key)
  await expect(page.locator('details pre')).toContainText(String(issued.number))
  const downloaded = page.waitForEvent('download')
  await page.getByRole('button', { name: /Download ·/ }).click()
  expect(await readFile((await (await downloaded).path())!)).toEqual(await pdf.body())
  await page
    .getByLabel('Unlock file · payments.pdf')
    .setInputFiles({ ...key, buffer: randomBytes(32) })
  await expect(page.getByRole('alert')).toBeVisible()
  await runSequentially(attachments, async (file) => {
    const download = page.waitForEvent('download')
    await page.getByLabel('Unlock file · ' + file.name).setInputFiles(key)
    const recovered = await download
    expect(recovered.suggestedFilename()).toBe(file.name)
    expect(await readFile((await recovered.path())!)).toEqual(file.buffer)
  })
  const backup = page
    .locator('details')
    .filter({ has: page.locator('summary', { hasText: 'Encrypted key backup' }) })
  await backup.locator('summary').click()
  await backup.getByLabel('Unlock file').setInputFiles(key)
  const exported = page.waitForEvent('download')
  await backup.getByRole('button', { name: 'Download' }).click()
  const backupBytes = await readFile((await (await exported).path())!)
  const fresh = await browser.newContext({
    baseURL,
    storageState: { cookies: await page.context().cookies(), origins: [] },
  })
  try {
    const recovered = await fresh.newPage()
    await fresh.route('**/api/v1/invoices/**', (route) => {
      sourceReads.push(route.request().url())
      return route.abort()
    })
    await recovered.goto('/invoices/snapshot/')
    const restore = recovered
      .locator('details')
      .filter({ has: recovered.locator('summary', { hasText: 'Encrypted key backup' }) })
    await restore.locator('summary').click()
    await restore.getByLabel('Unlock file').setInputFiles(key)
    await restore
      .getByLabel('Encrypted key backup', { exact: true })
      .setInputFiles({ ...key, buffer: backupBytes })
    await restore.getByRole('button', { name: 'Restore' }).click()
    await expect(restore.getByRole('status')).toContainText('Draft revisions verified')
    const unlock = recovered.getByLabel('Open encrypted snapshot')
    await unlock.setInputFiles(key)
    const invoices = recovered.getByRole('combobox', { name: 'Invoices' })
    const entry = invoices.locator('option').filter({ hasText: String(issued.number) })
    await expect(entry).toHaveCount(1)
    await invoices.selectOption((await entry.getAttribute('value')) as string)
    await unlock.setInputFiles(key)
    await expect(recovered.locator('details pre')).toContainText(String(issued.number))
    const original = recovered.waitForEvent('download')
    await recovered.getByRole('button', { name: /Download ·/ }).click()
    expect(await readFile((await (await original).path())!)).toEqual(await pdf.body())
  } finally {
    await fresh.close()
  }
  expect(sourceReads).toEqual([])
})

for (const mode of ['inclusive', 'none'] as const)
  test(
    'private invoice agrees with standard preview for VAT mode ' + mode,
    async ({ page, api }) => {
      test.skip(
        process.env.NEXT_PUBLIC_PRIVATE_FILE_UPLOADS !== '1',
        'Requires private workspace build',
      )
      await api.settings()
      const client = await api.client()
      const standard = await api.save('/invoices/preview', {
        client_id: client.id,
        currency: 'CHF',
        kind: 'invoice',
        vat_mode: mode,
        discount_percent: '12.5',
        lines: [
          {
            description: 'Service',
            quantity: '1',
            unit_price: '108.10',
            discount_percent: '3.75',
            vat_category: mode === 'none' ? 'O' : 'S',
            vat_rate: mode === 'none' ? '0' : '8.1',
          },
        ],
      })
      await page.goto('/invoices/snapshot/')
      await page.getByText('New invoice', { exact: true }).click()
      await page.locator('select[name=vatMode]').selectOption(mode)
      await page.getByLabel('Description', { exact: true }).fill('Service')
      await page.getByLabel('Unit price', { exact: true }).fill('108.10')
      await page.getByLabel('Discount %', { exact: true }).fill('3.75')
      await page.getByLabel('Invoice discount (%)', { exact: true }).fill('12.5')
      if (mode === 'inclusive') await page.getByLabel('VAT rate', { exact: true }).fill('8.1')
      else await expect(page.getByLabel('VAT rate', { exact: true })).toBeDisabled()
      const key = {
        name: 'unlock.key',
        mimeType: 'application/octet-stream',
        buffer: randomBytes(32),
      }
      await page.getByLabel(/Select your unlock file to create/).setInputFiles(key)
      await page.getByRole('button', { name: 'Save draft' }).click()
      await expect(page).toHaveURL(/snapshot\/?#.+/)
      await page.getByLabel('Open encrypted snapshot', { exact: true }).setInputFiles(key)
      await expect(page.getByText('Service', { exact: true })).toBeVisible()
      const invoice = JSON.parse((await page.locator('pre').textContent()) ?? '')
      expect(invoice).toMatchObject({
        vat_mode: mode,
        discount_percent: '12.5',
        discount_amount: standard.discount_amount,
        subtotal: standard.subtotal,
        net_total: standard.net_total,
        vat_total: standard.vat_total,
        total: standard.total,
      })
    },
  )
